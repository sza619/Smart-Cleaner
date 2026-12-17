import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { BackgroundWork, type CompressOutcome, type CompressStatus } from './deviceStorage';
import { createEtaEstimator } from './eta';
import { COMPRESS_PRESETS, compressPhoto, discardTemp, saveToLibrary } from './media';
import { useActions } from './store';
import type { CompressLevel, LibItem } from './types';

/** A compressed copy is only kept when it's at least 10% smaller than the original. */
export const WORTH_IT = 0.9;

/** Rough share of the original size left after compressing, per level (for estimates only). */
export const EXPECTED_RATIO: Record<CompressLevel, number> = { low: 0.6, medium: 0.4, high: 0.25 };

export type CompressJobItem = { item: LibItem; set: string; bytes: number };

export type CompressSummary = {
  compressed: number;
  skipped: number;
  failed: number;
  saved: number;
  /** Ticked photos moved to the trash before compressing. */
  trashedFirst: number;
  cancelled: boolean;
};

export type CompressionState = {
  running: boolean;
  status: CompressStatus | null;
  etaMs: number | null;
  /** Set when a job has finished, until dismissed. */
  summary: CompressSummary | null;
};

type CompressionApi = CompressionState & {
  /**
   * Moves `trash` to the app trash first, then compresses `items` one set after another.
   * Returns false if a job is already running or there is nothing to do.
   */
  start: (opts: { trash: LibItem[]; groupsCleaned: number; items: CompressJobItem[]; level: CompressLevel }) => boolean;
  cancel: () => void;
  dismiss: () => void;
};

const Ctx = createContext<CompressionApi | null>(null);

const APPLY_EVERY_MS = 1500;

/**
 * Runs photo compression and applies its results: each original that got a smaller copy goes to
 * the app trash (restorable until emptied). On Android the work runs natively in a foreground
 * service, so it continues in the background; results finished while the app was closed are
 * applied the next time it opens. Elsewhere it runs in JS while the app is open.
 */
export function CompressionProvider({ children }: { children: ReactNode }) {
  const { trashMany, trashEntries, recordCompressedOutputs, reloadLibrary } = useActions();
  const [status, setStatus] = useState<CompressStatus | null>(() => BackgroundWork.compressionStatus());
  const [etaMs, setEtaMs] = useState<number | null>(null);
  const [summary, setSummary] = useState<CompressSummary | null>(null);
  const eta = useRef(createEtaEstimator(0.2));
  const totals = useRef({ compressed: 0, skipped: 0, failed: 0, saved: 0, trashedFirst: 0 });
  const lastApply = useRef(0);
  const applying = useRef<Promise<void> | null>(null);
  const jsCancel = useRef(false);
  const jsRunning = useRef(false);

  const applyOutcomes = useCallback(
    (outcomes: CompressOutcome[]) => {
      const originals: { id: string; bytes: number }[] = [];
      const outputs: string[] = [];
      for (const o of outcomes) {
        if (o.status === 'ok') {
          originals.push({ id: o.id, bytes: o.before });
          outputs.push(o.newId);
          totals.current.compressed++;
          totals.current.saved += Math.max(0, o.before - o.after);
        } else if (o.status === 'skipped') {
          totals.current.skipped++;
        } else {
          totals.current.failed++;
        }
      }
      if (originals.length) trashEntries(originals);
      if (outputs.length) recordCompressedOutputs(outputs);
      return outputs.length;
    },
    [trashEntries, recordCompressedOutputs]
  );

  /** Applies whatever the native job has finished so far (each result exactly once). */
  const pull = useCallback(() => {
    if (applying.current) return applying.current;
    const run = (async () => {
      try {
        const outcomes = await BackgroundWork.takeCompressionResults();
        if (outcomes.length) applyOutcomes(outcomes);
      } finally {
        applying.current = null;
        lastApply.current = Date.now();
      }
    })();
    applying.current = run;
    return run;
  }, [applyOutcomes]);

  const finish = useCallback(
    async (cancelled: boolean) => {
      await pull();
      const t = totals.current;
      setSummary({ ...t, cancelled });
      setEtaMs(null);
      reloadLibrary();
    },
    [pull, reloadLibrary]
  );

  // Native progress events, and results left over from a run that finished while the app was closed.
  useEffect(() => {
    if (!BackgroundWork.available) return;
    const unsub = BackgroundWork.subscribe((e) => {
      if (e.kind !== 'compress') return;
      const { kind: _k, finished, cancelled, error: _e, ...st } = e;
      setStatus(st);
      eta.current.update(st.done, Date.now());
      setEtaMs(eta.current.estimate(st.total - st.done));
      if (finished) finish(!!cancelled);
      else if (Date.now() - lastApply.current > APPLY_EVERY_MS) pull();
    });
    const st = BackgroundWork.compressionStatus();
    if (!st?.running) {
      // Leftovers from a job that ended while the app wasn't running.
      BackgroundWork.takeCompressionResults().then((outcomes) => {
        if (!outcomes.length) return;
        totals.current = { compressed: 0, skipped: 0, failed: 0, saved: 0, trashedFirst: 0 };
        const added = applyOutcomes(outcomes);
        if (added) {
          setSummary({ ...totals.current, cancelled: false });
          reloadLibrary();
        }
      });
    }
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      eta.current.reset();
      const now = BackgroundWork.compressionStatus();
      if (now) setStatus(now);
      pull();
    });
    return () => {
      unsub();
      sub.remove();
    };
  }, [applyOutcomes, finish, pull, reloadLibrary]);

  const runInJs = useCallback(
    async (items: CompressJobItem[], level: CompressLevel) => {
      jsRunning.current = true;
      jsCancel.current = false;
      const startedAt = Date.now();
      const sets = new Set(items.map((i) => i.set)).size;
      let setsDone = 0;
      let saved = 0;
      let lastSet: string | null = null;
      const report = (done: number, current: CompressJobItem | null) => {
        setStatus({
          running: true,
          done,
          total: items.length,
          setsDone,
          sets,
          saved,
          current: current?.item.id ?? null,
          currentSet: current?.set ?? null,
          startedAt,
        });
        eta.current.update(done, Date.now());
        setEtaMs(eta.current.estimate(items.length - done));
      };
      for (let i = 0; i < items.length; i++) {
        if (jsCancel.current) break;
        const job = items[i];
        if (lastSet !== null && job.set !== lastSet) setsDone++;
        lastSet = job.set;
        report(i, job);
        let outcome: CompressOutcome;
        try {
          const r = await compressPhoto(job.item, level);
          try {
            if (r.bytes > 0 && r.bytes < job.bytes * WORTH_IT) {
              const newId = await saveToLibrary(r.uri);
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
      setsDone = sets;
      jsRunning.current = false;
      setStatus((s) => (s ? { ...s, running: false, done: jsCancel.current ? s.done : items.length, setsDone, saved } : s));
      await finish(jsCancel.current);
    },
    [applyOutcomes, finish]
  );

  const start = useCallback<CompressionApi['start']>(
    ({ trash, groupsCleaned, items, level }) => {
      if (status?.running || jsRunning.current) return false;
      if (!items.length && !trash.length) return false;
      totals.current = { compressed: 0, skipped: 0, failed: 0, saved: 0, trashedFirst: 0 };
      setSummary(null);
      eta.current.reset();
      setEtaMs(null);
      // Step 1: what's ticked goes to the trash before any heavy work starts.
      if (trash.length) totals.current.trashedFirst = trashMany(trash, groupsCleaned);
      if (!items.length) {
        setSummary({ ...totals.current, cancelled: false });
        return true;
      }
      // Step 2: compress, one set after another.
      const preset = COMPRESS_PRESETS[level];
      if (BackgroundWork.available) {
        BackgroundWork.askForNotifications();
        const ok = BackgroundWork.startCompression(
          items.map((i) => ({ id: i.item.id, set: i.set, bytes: i.bytes })),
          preset.maxSide,
          Math.round(preset.quality * 100),
          WORTH_IT
        );
        if (ok) {
          setStatus(BackgroundWork.compressionStatus());
          return true;
        }
      }
      runInJs(items, level);
      return true;
    },
    [status?.running, trashMany, runInJs]
  );

  const cancel = useCallback(() => {
    jsCancel.current = true;
    BackgroundWork.cancelCompression();
  }, []);

  const dismiss = useCallback(() => setSummary(null), []);

  const value = useMemo<CompressionApi>(
    () => ({ running: !!status?.running, status, etaMs, summary, start, cancel, dismiss }),
    [status, etaMs, summary, start, cancel, dismiss]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCompression(): CompressionApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useCompression must be used inside CompressionProvider');
  return v;
}
