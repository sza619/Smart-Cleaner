import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { BackgroundWork, type CompressOutcome, type CompressStatus } from './deviceStorage';
import { createEtaEstimator } from './eta';
import { COMPRESS_PRESETS, VIDEO_PRESETS, compressPhoto, discardTemp, saveToLibrary } from './media';
import { useActions } from './store';
import type { CompressLevel, LibItem } from './types';

/** A compressed copy is only kept when it's at least 10% smaller than the original. */
export const WORTH_IT = 0.9;

export type CompressJobItem = { item: LibItem; set: string; bytes: number };

export type CompressSummary = {
  compressed: number;
  skipped: number;
  failed: number;
  saved: number;
  cancelled: boolean;
};

/**
 * Why a saved job isn't running: "storage" (phone almost full), "time" (Android's daily limit),
 * "user" (paused from the notification), "closed" or "error" (the app was cut off).
 */
export type WaitingReason = string | null;

/** Changes rarely: whether a job runs, and the ways to control it. */
type Control = {
  running: boolean;
  waiting: WaitingReason;
  /** Photos and videos handed over for compression and not finished yet. */
  queued: ReadonlySet<string>;
  /**
   * Compresses `items` one after another (set after set). Each original goes to the app trash once
   * its smaller copy is saved. While a job is running, the items join its end. Returns false when
   * there is nothing to do or the job can't be extended.
   */
  start: (opts: { items: CompressJobItem[]; level: CompressLevel }) => boolean;
  resume: () => void;
  cancel: () => void;
  dismiss: () => void;
};

/** Changes with every photo. */
type Progress = {
  status: CompressStatus | null;
  /** 0..1 over the whole job, counting progress inside the current video. */
  fraction: number;
  etaMs: number | null;
  /** Set when a job has finished, until dismissed. */
  summary: CompressSummary | null;
};

const ControlCtx = createContext<Control | null>(null);
const ProgressCtx = createContext<Progress | null>(null);

/** Applying results updates the trash and everything counted from it, so do it in batches. */
const APPLY_EVERY_MS = 6000;
/** Time left is measured in twentieths of an item, so one long video still gives an estimate. */
const ETA_UNITS = 20;

const NO_TOTALS = { compressed: 0, skipped: 0, failed: 0, saved: 0 };

const unitsDone = (st: CompressStatus) => st.done * ETA_UNITS + Math.floor(((st.itemPercent ?? 0) / 100) * ETA_UNITS);

/**
 * Runs compression and applies its results: each original that got a smaller copy goes to the app
 * trash (restorable until emptied). On Android the work runs natively in a foreground service with
 * its queue on disk: it continues in the background, and picks up where it left off if the app is
 * closed. Elsewhere it runs in JS while the app is open (photos only).
 */
export function CompressionProvider({ children }: { children: ReactNode }) {
  const { trashEntries, recordCompressedOutputs, settle, reloadLibrary, holdReloads, flushState } = useActions();
  const [status, setStatus] = useState<CompressStatus | null>(() => BackgroundWork.compressionStatus());
  const [waiting, setWaiting] = useState<WaitingReason>(null);
  const [queued, setQueued] = useState<ReadonlySet<string>>(() => new Set(BackgroundWork.pendingCompression()));
  const [etaMs, setEtaMs] = useState<number | null>(null);
  const [summary, setSummary] = useState<CompressSummary | null>(null);
  const eta = useRef(createEtaEstimator(0.1));
  const totals = useRef({ ...NO_TOTALS });
  const lastApply = useRef(0);
  const applying = useRef<Promise<void> | null>(null);
  const jsCancel = useRef(false);
  const jsRunning = useRef(false);
  const jsQueue = useRef<{ job: CompressJobItem; level: CompressLevel }[]>([]);

  const applyOutcomes = useCallback(
    (outcomes: CompressOutcome[]) => {
      const originals: { id: string; bytes: number; copyBytes: number }[] = [];
      const outputs: string[] = [];
      const small: string[] = [];
      let saved = 0;
      for (const o of outcomes) {
        if (o.status === 'ok') {
          originals.push({ id: o.id, bytes: o.before, copyBytes: o.after });
          outputs.push(o.newId);
          totals.current.compressed++;
          saved += Math.max(0, o.before - o.after);
        } else if (o.status === 'skipped') {
          totals.current.skipped++;
          small.push(o.id);
        } else {
          totals.current.failed++;
        }
      }
      totals.current.saved += saved;
      if (originals.length) trashEntries(originals);
      if (outputs.length) recordCompressedOutputs(outputs, saved);
      // Already small enough: their sets are done, so don't offer them again.
      if (small.length) settle(small);
    },
    [trashEntries, recordCompressedOutputs, settle]
  );

  /**
   * Applies whatever the native job has finished so far. Results leave the disk only after the
   * app state holding them is written, so a crash at any point loses nothing.
   */
  const pull = useCallback((): Promise<void> => {
    if (applying.current) return applying.current;
    const run = (async () => {
      try {
        const { count, results } = await BackgroundWork.readCompressionResults();
        if (count > 0) {
          applyOutcomes(results);
          flushState();
          await BackgroundWork.ackCompressionResults(count);
        }
      } finally {
        applying.current = null;
        lastApply.current = Date.now();
      }
    })();
    applying.current = run;
    return run;
  }, [applyOutcomes, flushState]);

  const release = useCallback(() => {
    holdReloads(false);
    reloadLibrary();
  }, [holdReloads, reloadLibrary]);

  const finish = useCallback(
    async (cancelled: boolean) => {
      // One pull may already be under way with older results: take what came after it, too.
      await applying.current;
      await pull();
      setSummary({ ...totals.current, cancelled });
      setQueued(new Set());
      setEtaMs(null);
      release();
    },
    [pull, release]
  );

  /** Reflects the native job's state, resuming one that was cut off. */
  const sync = useCallback(() => {
    const st = BackgroundWork.compressionStatus();
    if (st?.running) {
      holdReloads(true);
      setStatus(st);
      setWaiting(null);
      return;
    }
    const why = BackgroundWork.waitingCompression();
    // Cut off by Android: carry on right away. Paused on purpose or out of space: the user decides.
    if (why && why !== 'user' && why !== 'storage' && BackgroundWork.resumeCompression()) {
      holdReloads(true);
      setStatus(BackgroundWork.compressionStatus());
      setWaiting(null);
      return;
    }
    setWaiting(why);
    if (st) setStatus(st);
  }, [holdReloads]);

  useEffect(() => {
    if (!BackgroundWork.available) return;
    const unsub = BackgroundWork.subscribe((e) => {
      if (e.kind !== 'compress') return;
      const { kind: _k, finished, cancelled, error: _e, ...st } = e;
      setStatus(st);
      if (finished) {
        if (st.paused) {
          setWaiting(st.paused);
          setEtaMs(null);
          pull().then(release);
        } else {
          setWaiting(null);
          finish(!!cancelled);
        }
        return;
      }
      eta.current.update(unitsDone(st), Date.now());
      setEtaMs(eta.current.estimate(st.total * ETA_UNITS - unitsDone(st)));
      if (AppState.currentState === 'active' && Date.now() - lastApply.current > APPLY_EVERY_MS) pull();
    });
    // Results from work that ended while the app wasn't running, then the rest of the job.
    pull().then(() => {
      const t = totals.current;
      const running = BackgroundWork.compressionStatus()?.running;
      if (!running && t.compressed + t.failed > 0 && !BackgroundWork.waitingCompression()) {
        setSummary({ ...t, cancelled: false });
        reloadLibrary();
      }
      sync();
    });
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      eta.current.reset();
      pull().then(sync);
    });
    return () => {
      unsub();
      sub.remove();
    };
  }, [finish, pull, reloadLibrary, release, sync]);

  /** Fallback without the native module: photos only, while the app is open. */
  const runInJs = useCallback(async () => {
    jsRunning.current = true;
    jsCancel.current = false;
    holdReloads(true);
    const startedAt = Date.now();
    const queue = jsQueue.current;
    const seen = new Set<string>();
    let saved = 0;
    const report = (done: number, current: CompressJobItem | null, running = true) => {
      setStatus({
        running,
        done,
        total: queue.length,
        setsDone: running ? Math.max(0, seen.size - 1) : seen.size,
        sets: new Set(queue.map((q) => q.job.set)).size,
        saved,
        current: current?.item.id ?? null,
        currentSet: current?.set ?? null,
        startedAt,
      });
      eta.current.update(done * ETA_UNITS, Date.now());
      setEtaMs(eta.current.estimate((queue.length - done) * ETA_UNITS));
    };
    let i = 0;
    for (; i < queue.length && !jsCancel.current; i++) {
      const { job, level } = queue[i];
      seen.add(job.set);
      report(i, job);
      let outcome: CompressOutcome;
      try {
        if (job.item.kind === 'video') throw new Error('Videos can only be compressed on Android');
        const r = await compressPhoto(job.item, level);
        try {
          if (r.bytes > 0 && r.bytes < job.bytes * WORTH_IT) {
            const newId = await saveToLibrary(r.uri, job.item);
            outcome = { id: job.item.id, status: 'ok', newId, before: job.bytes, after: r.bytes, width: r.width, height: r.height };
            saved += job.bytes - r.bytes;
          } else {
            outcome = { id: job.item.id, status: 'skipped', before: job.bytes, after: r.bytes };
          }
        } finally {
          discardTemp(r.uri);
        }
      } catch (e) {
        outcome = { id: job.item.id, status: 'failed', error: e instanceof Error ? e.message : String(e) };
      }
      applyOutcomes([outcome]);
    }
    jsRunning.current = false;
    report(i, null, false);
    jsQueue.current = [];
    setQueued(new Set());
    setSummary({ ...totals.current, cancelled: jsCancel.current });
    setEtaMs(null);
    release();
  }, [applyOutcomes, holdReloads, release]);

  const start = useCallback<Control['start']>(
    ({ items, level }) => {
      if (!items.length) return false;
      setQueued((prev) => new Set([...prev, ...items.map((i) => i.item.id)]));
      const joining = jsRunning.current || !!BackgroundWork.compressionStatus()?.running;
      if (!joining) {
        totals.current = { ...NO_TOTALS };
        setSummary(null);
        eta.current.reset();
        setEtaMs(null);
      }
      if (BackgroundWork.available) {
        const photo = COMPRESS_PRESETS[level];
        const video = VIDEO_PRESETS[level];
        const work = items.map(({ item, set, bytes }) => ({
          id: item.id,
          set,
          bytes,
          video: item.kind === 'video',
          maxSide: item.kind === 'video' ? video.shortSide : photo.maxSide,
          quality: Math.round(photo.quality * 100),
          bitrate: video.bitrate,
          worthIt: WORTH_IT,
        }));
        holdReloads(true);
        if (!joining) {
          // Shown until the first real progress arrives.
          setStatus({
            running: true,
            done: 0,
            total: work.length,
            setsDone: 0,
            sets: new Set(work.map((w) => w.set)).size,
            saved: 0,
            current: work[0].id,
            currentSet: work[0].set,
            startedAt: Date.now(),
          });
        }
        BackgroundWork.askBeforeCompressing().then(() => {
          const ok = BackgroundWork.startCompression(work);
          setStatus(BackgroundWork.compressionStatus());
          setWaiting(ok ? null : BackgroundWork.waitingCompression());
          if (!ok) setQueued(new Set(BackgroundWork.pendingCompression()));
          if (!ok && !joining) release();
        });
        return true;
      }
      jsQueue.current.push(...items.map((job) => ({ job, level })));
      if (!jsRunning.current) runInJs();
      return true;
    },
    [runInJs, holdReloads, release]
  );

  const resume = useCallback(() => {
    eta.current.reset();
    if (!BackgroundWork.resumeCompression()) return;
    holdReloads(true);
    setWaiting(null);
    setStatus(BackgroundWork.compressionStatus());
  }, [holdReloads]);

  const cancel = useCallback(() => {
    jsCancel.current = true;
    const idle = !BackgroundWork.compressionStatus()?.running;
    BackgroundWork.cancelCompression();
    // A waiting job has nothing left to report back, so close it here.
    if (idle && BackgroundWork.available) {
      setWaiting(null);
      finish(true);
    }
  }, [finish]);

  const dismiss = useCallback(() => {
    totals.current = { ...NO_TOTALS };
    setSummary(null);
  }, []);

  const running = !!status?.running;
  const control = useMemo<Control>(
    () => ({ running, waiting: running ? null : waiting, queued, start, resume, cancel, dismiss }),
    [running, waiting, queued, start, resume, cancel, dismiss]
  );
  const progress = useMemo<Progress>(
    () => ({
      status,
      fraction: status?.total ? Math.min(1, unitsDone(status) / (status.total * ETA_UNITS)) : 0,
      etaMs,
      summary,
    }),
    [status, etaMs, summary]
  );

  return (
    <ControlCtx.Provider value={control}>
      <ProgressCtx.Provider value={progress}>{children}</ProgressCtx.Provider>
    </ControlCtx.Provider>
  );
}

/** Start and stop compression. Doesn't re-render as photos finish. */
export function useCompressionControl(): Control {
  const v = useContext(ControlCtx);
  if (!v) throw new Error('useCompressionControl must be used inside CompressionProvider');
  return v;
}

/** Everything including live progress: re-renders with every photo. */
export function useCompression(): Control & Progress {
  const control = useCompressionControl();
  const progress = useContext(ProgressCtx);
  if (!progress) throw new Error('useCompression must be used inside CompressionProvider');
  return useMemo(() => ({ ...control, ...progress }), [control, progress]);
}
