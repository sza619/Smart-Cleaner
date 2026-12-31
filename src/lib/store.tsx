import { addListener } from 'expo-media-library';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';

import { createEtaEstimator } from './eta';
import { estimateBytes } from './estimate';
import type { Fingerprint } from './hash';
import {
  checkAccess,
  deleteAssets,
  exactSize,
  fingerprint,
  loadLibrary,
  requestAccess as requestNativeAccess,
  type Access,
} from './media';
import {
  addHistory,
  applyBulkTrash,
  applyCompressed,
  applyCompressedOutputs,
  applyDecision,
  applyDeleted,
  applyReset,
  applyRestore,
  applySessionComplete,
  applySettled,
  initialState,
  revertDecision,
  sanitizeState,
  type Celebration,
} from './state';
import { decodeLibrary, encodeLibrary, libraryChanged } from './libraryCache';
import { createDebouncedWriter, readJson } from './storage';
import type { Decision, HistoryKind, LibItem, PersistedState, Settings } from './types';

type LibraryState = {
  status: 'idle' | 'loading' | 'ready' | 'error';
  items: LibItem[];
  error?: string;
};

export type ScanState = {
  running: boolean;
  done: number;
  total: number;
  /** Estimated milliseconds left, or null while estimating. */
  etaMs: number | null;
};

type StoredPrint = Fingerprint & { m: number };

/**
 * True when a photo needs (re)scanning. Fingerprints from older app versions lack brightness
 * and contrast; they still work for duplicates and similar photos, so they are only redone
 * for a quality scan (blurry and accidental shots).
 */
export function needsPrint(p: StoredPrint | undefined, item: LibItem, quality = false): boolean {
  return !p || p.m !== item.modified || (quality && p.b === undefined);
}

export type SessionSummary = {
  deckKey: string;
  kept: number;
  trashed: number;
  favorited: number;
  bytes: number;
  xpEarned: number;
  deckFinished: boolean;
};

export type EmptyTrashResult =
  | { ok: true; count: number; bytes: number; xp: number }
  | { ok: false; reason: 'cancelled' | 'empty' | 'unavailable' };

export type Actions = {
  requestAccess: () => Promise<Access>;
  refreshAccess: () => Promise<Access>;
  reloadLibrary: () => Promise<void>;
  ensureSizes: (items: LibItem[]) => void;
  decide: (item: LibItem, decision: Decision) => number;
  undo: (id: string) => void;
  finishSession: (summary: Omit<SessionSummary, 'xpEarned'> & { xpEarned: number }) => SessionSummary;
  trashMany: (items: LibItem[], groupsCleaned?: number) => number;
  /** Like trashMany, for items that may not be in the loaded library (sizes given). */
  trashEntries: (entries: { id: string; bytes: number; copyBytes?: number }[]) => number;
  /** Records photos created by compression (XP, badges, and their sets aren't offered again). */
  recordCompressedOutputs: (newIds: string[], savedBytes?: number) => void;
  /** Photos kept on purpose or already small enough: their sets aren't offered again. */
  settle: (ids: string[]) => void;
  /**
   * Deletes items for good, skipping the trash (the system still asks on Android 11+ and iOS).
   * If that's declined, everything stays as it was.
   */
  deleteForever: (items: LibItem[]) => Promise<EmptyTrashResult>;
  /** Adds deleted files or apps to the cleanup history. */
  recordCleanup: (kind: HistoryKind, count: number, bytes: number) => void;
  /** Writes the app state to disk now. */
  flushState: () => void;
  /**
   * While held, library changes don't trigger reloads. Compression changes the library about once
   * a second, and re-reading all of it every time is what made the app run out of steam.
   */
  holdReloads: (on: boolean) => void;
  restore: (ids: string[]) => void;
  emptyTrash: (ids?: string[]) => Promise<EmptyTrashResult>;
  recordCompressed: (count?: number) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  setOnboarded: () => void;
  resetProgress: () => void;
  /** With `quality`, also redoes older fingerprints that lack brightness and contrast. */
  startScan: (opts?: { quality?: boolean }) => void;
  stopScan: () => void;
  /** While on, the scan uses a single worker so the UI (for example swiping) stays smooth. */
  setScanThrottled: (on: boolean) => void;
  dismissCelebration: (key: string) => void;
};

type LibraryInfo = { ready: boolean; access: Access; library: LibraryState; byId: Map<string, LibItem> };
type SizesInfo = { sizes: Record<string, number>; sizeOf: (item: LibItem) => number };
type SessionInfo = { celebrations: Celebration[]; lastSession: SessionSummary | null };

type Store = Actions &
  LibraryInfo &
  SizesInfo &
  SessionInfo & {
    state: PersistedState;
    prints: Record<string, Fingerprint>;
    scan: ScanState;
  };

// Separate contexts so a screen only re-renders when the data it reads changes
// (for example, scan progress doesn't re-render the swipe deck).
const ActionsContext = createContext<Actions | null>(null);
const StateContext = createContext<PersistedState | null>(null);
const SettingsContext = createContext<Settings | null>(null);
const OnboardedContext = createContext<boolean | null>(null);
const LibraryContext = createContext<LibraryInfo | null>(null);
const SizesContext = createContext<SizesInfo | null>(null);
const PrintsContext = createContext<Record<string, Fingerprint> | null>(null);
const ScanContext = createContext<ScanState | null>(null);
const SessionContext = createContext<SessionInfo | null>(null);

/**
 * Minimum time between publishing new fingerprints during a scan. Every publish regroups the
 * whole library, so big libraries publish less often to keep scrolling and tapping smooth.
 */
const PRINT_PUBLISH_MS = 2500;
const printPublishMs = (photos: number) => Math.max(PRINT_PUBLISH_MS, Math.min(8000, photos / 3));
/** Exact sizes arriving in a burst are applied together (each batch recomputes totals app-wide). */
const SIZE_FLUSH_MS = 700;



const stateWriter = createDebouncedWriter('state', 300);
const sizesWriter = createDebouncedWriter('sizes', 1500);
const printsWriter = createDebouncedWriter('prints', 2000);
const libraryWriter = createDebouncedWriter('library', 800);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [initial] = useState<PersistedState>(initialState);
  const stateRef = useRef<PersistedState>(initial);
  const [state, setStateValue] = useState<PersistedState>(initial);
  const [access, setAccess] = useState<Access>('unknown');
  const [library, setLibrary] = useState<LibraryState>({ status: 'idle', items: [] });
  const libraryRef = useRef<LibItem[]>([]);
  const sizesRef = useRef<Record<string, number>>({});
  const [sizes, setSizes] = useState<Record<string, number>>({});
  const printsRef = useRef<Record<string, StoredPrint>>({});
  const [prints, setPrints] = useState<Record<string, Fingerprint>>({});
  const [scan, setScan] = useState<ScanState>({ running: false, done: 0, total: 0, etaMs: null });
  const scanToken = useRef(0);
  const scanRunning = useRef(false);
  const scanThrottled = useRef(false);
  const eta = useRef(createEtaEstimator());
  const sizeFlushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [celebrations, setCelebrations] = useState<Celebration[]>([]);
  const [lastSession, setLastSession] = useState<SessionSummary | null>(null);
  const sizeQueue = useRef<LibItem[]>([]);
  const sizeWorkers = useRef(0);
  const loadingRef = useRef<Promise<void> | null>(null);
  const reloadAgain = useRef(false);
  const libraryLoaded = useRef(false);
  const reloadsHeld = useRef(false);

  const commit = useCallback((next: PersistedState, cele: Celebration[] = []) => {
    stateRef.current = next;
    setStateValue(next);
    stateWriter.schedule(next);
    if (cele.length) {
      setCelebrations((c) => {
        const keys = new Set(c.map((x) => x.key));
        return [...c, ...cele.filter((x) => !keys.has(x.key))];
      });
    }
  }, []);

  // Load persisted data once.
  useEffect(() => {
    stateRef.current = sanitizeState(readJson('state'));
    setStateValue(stateRef.current);
    const storedSizes = readJson<Record<string, number>>('sizes');
    if (storedSizes && typeof storedSizes === 'object') {
      sizesRef.current = storedSizes;
      setSizes(storedSizes);
    }
    const storedPrints = readJson<Record<string, StoredPrint>>('prints');
    if (storedPrints && typeof storedPrints === 'object') {
      printsRef.current = storedPrints;
      setPrints(storedPrints);
    }
    // Show the last known library instantly; a background refresh brings it up to date.
    const cached = decodeLibrary(readJson('library'));
    if (cached && cached.length) {
      libraryRef.current = cached;
      setLibrary({ status: 'ready', items: cached });
    }
    setReady(true);
    return () => {
      stateWriter.flush();
      sizesWriter.flush();
      printsWriter.flush();
      libraryWriter.flush();
    };
  }, []);

  const reloadLibrary = useCallback(async (): Promise<void> => {
    // The first load always runs; later ones wait until whoever holds them lets go and reloads.
    if (reloadsHeld.current && libraryLoaded.current) return;
    // A reload asked for while one is running must still happen afterwards, or recent changes are missed.
    if (loadingRef.current) {
      reloadAgain.current = true;
      return loadingRef.current;
    }
    const run = (async () => {
      setLibrary((l) => ({ ...l, status: l.items.length ? l.status : 'loading', error: undefined }));
      try {
        const items = await loadLibrary();
        const changed = libraryChanged(libraryRef.current, items);
        libraryRef.current = items;
        libraryLoaded.current = true;
        if (changed) {
          setLibrary({ status: 'ready', items });
          libraryWriter.schedule(encodeLibrary(items, Date.now()));
        } else {
          // Same library: keep the same array so nothing downstream recomputes.
          setLibrary((l) => (l.status === 'ready' && !l.error ? l : { status: 'ready', items: l.items }));
        }
        // Drop cached data for items that no longer exist.
        const ids = new Set(items.map((i) => i.id));
        let pruned = false;
        for (const id of Object.keys(printsRef.current)) {
          if (!ids.has(id)) {
            delete printsRef.current[id];
            pruned = true;
          }
        }
        if (pruned) {
          setPrints({ ...printsRef.current });
          printsWriter.schedule(printsRef.current);
        }
        let prunedSizes = false;
        const nextSizes = { ...sizesRef.current };
        for (const id of Object.keys(nextSizes)) {
          if (!ids.has(id)) {
            delete nextSizes[id];
            prunedSizes = true;
          }
        }
        if (prunedSizes) {
          sizesRef.current = nextSizes;
          setSizes(nextSizes);
          sizesWriter.schedule(nextSizes);
        }
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        // With a cached library the app stays usable; only an empty library shows the error.
        setLibrary((l) => ({ ...l, status: l.items.length ? 'ready' : 'error', error }));
      } finally {
        loadingRef.current = null;
      }
      if (reloadAgain.current) {
        reloadAgain.current = false;
        await reloadLibraryRef.current();
      }
    })();
    loadingRef.current = run;
    return run;
  }, []);
  const reloadLibraryRef = useRef(reloadLibrary);

  const refreshAccess = useCallback(async () => {
    const a = await checkAccess();
    setAccess(a);
    return a;
  }, []);

  const requestAccess = useCallback(async () => {
    const a = await requestNativeAccess();
    setAccess(a);
    return a;
  }, []);

  // Initial permission check, and re-check whenever the app returns to the foreground.
  useEffect(() => {
    if (!ready) return;
    checkAccess().then(setAccess);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refreshAccess();
    });
    return () => sub.remove();
  }, [ready, refreshAccess]);

  // Load (and keep fresh) the library whenever we have access.
  useEffect(() => {
    if (access !== 'granted' && access !== 'limited') return;
    reloadLibrary();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let sub: { remove: () => void } | null = null;
    try {
      sub = addListener(() => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => reloadLibrary(), 1200);
      });
    } catch {
      sub = null;
    }
    const appSub = AppState.addEventListener('change', (s) => {
      if (s === 'active') reloadLibrary();
      else {
        // Save scan progress made since the last publish too, so nothing is redone after a restart or update.
        if (scanRunning.current) printsWriter.schedule(printsRef.current);
        stateWriter.flush();
        sizesWriter.flush();
        printsWriter.flush();
        libraryWriter.flush();
      }
    });
    return () => {
      if (timer) clearTimeout(timer);
      sub?.remove();
      appSub.remove();
    };
  }, [access, reloadLibrary]);

  const byId = useMemo(() => {
    const m = new Map<string, LibItem>();
    for (const i of library.items) m.set(i.id, i);
    return m;
  }, [library.items]);

  const sizeOf = useCallback(
    (item: LibItem) => sizes[item.id] ?? estimateBytes(item),
    [sizes]
  );

  const pumpSizes = useCallback(() => {
    const pump = () => {
      while (sizeWorkers.current < 2 && sizeQueue.current.length) {
        const item = sizeQueue.current.shift()!;
        if (sizesRef.current[item.id] !== undefined) continue;
        sizeWorkers.current++;
        exactSize(item)
          .then((bytes) => {
            if (bytes != null) {
              sizesRef.current = { ...sizesRef.current, [item.id]: bytes };
              if (!sizeFlushTimer.current) {
                sizeFlushTimer.current = setTimeout(() => {
                  sizeFlushTimer.current = null;
                  setSizes(sizesRef.current);
                  sizesWriter.schedule(sizesRef.current);
                }, SIZE_FLUSH_MS);
              }
            }
          })
          .finally(() => {
            sizeWorkers.current--;
            pump();
          });
      }
    };
    pump();
  }, []);

  const ensureSizes = useCallback(
    (items: LibItem[]) => {
      const queued = new Set(sizeQueue.current.map((i) => i.id));
      for (const i of items) {
        if (sizesRef.current[i.id] === undefined && !queued.has(i.id)) sizeQueue.current.push(i);
      }
      // Keep the queue bounded; newest requests matter most.
      if (sizeQueue.current.length > 300) sizeQueue.current = sizeQueue.current.slice(-300);
      pumpSizes();
    },
    [pumpSizes]
  );

  const bytesFor = useCallback((item: LibItem | undefined, id: string) => {
    if (sizesRef.current[id] !== undefined) return sizesRef.current[id];
    return item ? estimateBytes(item) : 0;
  }, []);

  const decide = useCallback(
    (item: LibItem, decision: Decision) => {
      const before = stateRef.current.stats.xp;
      const r = applyDecision(stateRef.current, item.id, decision, bytesFor(item, item.id));
      commit(r.state, r.celebrations);
      return r.state.stats.xp - before;
    },
    [bytesFor, commit]
  );

  const undo = useCallback(
    (id: string) => {
      commit(revertDecision(stateRef.current, id));
    },
    [commit]
  );

  const finishSession = useCallback<Store['finishSession']>(
    (summary) => {
      const r = applySessionComplete(stateRef.current, summary.deckKey, summary.deckFinished);
      commit(r.state, r.celebrations);
      const full: SessionSummary = { ...summary, xpEarned: summary.xpEarned + r.bonus };
      setLastSession(full);
      return full;
    },
    [commit]
  );

  const trashMany = useCallback(
    (items: LibItem[], groupsCleaned = 0) => {
      const before = stateRef.current.trash.length;
      const r = applyBulkTrash(
        stateRef.current,
        items.map((i) => ({ id: i.id, bytes: bytesFor(i, i.id) })),
        groupsCleaned
      );
      commit(r.state, r.celebrations);
      return r.state.trash.length - before;
    },
    [bytesFor, commit]
  );

  const trashEntries = useCallback(
    (entries: { id: string; bytes: number; copyBytes?: number }[]) => {
      const before = stateRef.current.trash.length;
      const r = applyBulkTrash(
        stateRef.current,
        entries.map((e) => ({ ...e, bytes: sizesRef.current[e.id] ?? e.bytes })),
        0
      );
      commit(r.state, r.celebrations);
      return r.state.trash.length - before;
    },
    [commit]
  );

  const recordCompressedOutputs = useCallback(
    (newIds: string[], savedBytes = 0) => {
      const r = applyCompressedOutputs(stateRef.current, newIds, savedBytes);
      commit(r.state, r.celebrations);
    },
    [commit]
  );

  const settle = useCallback((ids: string[]) => commit(applySettled(stateRef.current, ids)), [commit]);

  const recordCleanup = useCallback(
    (kind: HistoryKind, count: number, bytes: number) => {
      const s = stateRef.current;
      commit({ ...s, history: addHistory(s.history, kind, count, bytes) });
    },
    [commit]
  );

  const flushState = useCallback(() => stateWriter.flush(), []);

  const holdReloads = useCallback((on: boolean) => {
    reloadsHeld.current = on;
  }, []);

  const restore = useCallback(
    (ids: string[]) => {
      commit(applyRestore(stateRef.current, ids));
    },
    [commit]
  );

  const emptyTrash = useCallback(
    async (ids?: string[]): Promise<EmptyTrashResult> => {
      // Without a fresh library every item could look "missing" (or stale): refresh first, never guess.
      if (!libraryLoaded.current) await reloadLibrary();
      if (!libraryLoaded.current) return { ok: false, reason: 'unavailable' };
      const lib = new Map(libraryRef.current.map((i) => [i.id, i]));
      const wanted = ids ? new Set(ids) : null;
      const entries = stateRef.current.trash.filter((t) => !wanted || wanted.has(t.id));
      // Items that are no longer on the device (deleted elsewhere) are simply dropped.
      const missing = entries.filter((t) => !lib.has(t.id)).map((t) => t.id);
      const present = entries.filter((t) => lib.has(t.id));
      if (missing.length) {
        const gone = new Set(missing);
        const s = stateRef.current;
        const decisions = { ...s.decisions };
        for (const id of missing) delete decisions[id];
        commit({ ...s, decisions, trash: s.trash.filter((t) => !gone.has(t.id)) });
      }
      if (present.length === 0) return { ok: false, reason: 'empty' };

      const CHUNK = 400;
      let count = 0;
      let bytes = 0;
      let xp = 0;
      for (let i = 0; i < present.length; i += CHUNK) {
        const chunk = present.slice(i, i + CHUNK);
        const ok = await deleteAssets(chunk.map((c) => c.id));
        if (!ok) {
          if (count === 0) return { ok: false, reason: 'cancelled' };
          break;
        }
        const r = applyDeleted(
          stateRef.current,
          chunk.map((c) => ({
            id: c.id,
            // A compressed copy took its place, so only the difference is gained.
            bytes: Math.max(0, (sizesRef.current[c.id] ?? c.bytes) - (c.copyBytes ?? 0)),
            screenshot: lib.get(c.id)?.screenshot ?? false,
          }))
        );
        commit(r.state, r.celebrations);
        count += chunk.length;
        bytes += r.bytes;
        xp += r.xp;
        const removed = new Set(chunk.map((c) => c.id));
        libraryRef.current = libraryRef.current.filter((it) => !removed.has(it.id));
        setLibrary((l) => ({ ...l, items: l.items.filter((it) => !removed.has(it.id)) }));
        libraryWriter.schedule(encodeLibrary(libraryRef.current, Date.now()));
      }
      stateWriter.flush();
      return { ok: true, count, bytes, xp };
    },
    [commit, reloadLibrary]
  );

  const deleteForever = useCallback(
    async (items: LibItem[]): Promise<EmptyTrashResult> => {
      const already = new Set(stateRef.current.trash.map((t) => t.id));
      trashMany(items);
      const r = await emptyTrash(items.map((i) => i.id));
      // Declined (fully, or for later batches): put back what this call moved to the trash.
      const left = new Set(stateRef.current.trash.map((t) => t.id));
      const back = items.filter((i) => left.has(i.id) && !already.has(i.id)).map((i) => i.id);
      if (back.length) commit(applyRestore(stateRef.current, back));
      return r;
    },
    [trashMany, emptyTrash, commit]
  );

  const recordCompressed = useCallback(
    (count = 1) => {
      let next = stateRef.current;
      const cele: Celebration[] = [];
      for (let i = 0; i < count; i++) {
        const r = applyCompressed(next);
        next = r.state;
        cele.push(...r.celebrations);
      }
      commit(next, cele);
    },
    [commit]
  );

  const updateSettings = useCallback(
    (patch: Partial<Settings>) => {
      const s = stateRef.current;
      commit({ ...s, settings: { ...s.settings, ...patch } });
    },
    [commit]
  );

  const setOnboarded = useCallback(() => {
    commit({ ...stateRef.current, onboarded: true });
  }, [commit]);

  const resetProgress = useCallback(() => {
    commit(applyReset(stateRef.current));
    setLastSession(null);
  }, [commit]);

  const startScan = useCallback((opts?: { quality?: boolean }) => {
    if (scanRunning.current) return;
    const token = ++scanToken.current;
    const quality = opts?.quality === true;
    const todo = libraryRef.current.filter((i) => i.kind === 'photo' && needsPrint(printsRef.current[i.id], i, quality));
    const totalPhotos = libraryRef.current.filter((i) => i.kind === 'photo').length;
    const already = totalPhotos - todo.length;
    if (todo.length === 0) {
      setScan({ running: false, done: totalPhotos, total: totalPhotos, etaMs: 0 });
      return;
    }
    scanRunning.current = true;
    eta.current.reset();
    eta.current.update(0, Date.now());
    setScan({ running: true, done: already, total: totalPhotos, etaMs: null });
    let index = 0;
    let finished = 0;
    let pending = 0;
    let lastPublish = Date.now();
    const publishEvery = printPublishMs(totalPhotos);
    const publish = () => {
      pending = 0;
      lastPublish = Date.now();
      setPrints({ ...printsRef.current });
      printsWriter.schedule(printsRef.current);
    };
    const report = () => {
      const now = Date.now();
      eta.current.update(finished, now);
      setScan({ running: true, done: already + finished, total: totalPhotos, etaMs: eta.current.estimate(todo.length - finished) });
    };
    const worker = async (n: number) => {
      while (scanToken.current === token && index < todo.length) {
        // Extra workers sit out while the UI needs the time.
        if (n > 0 && scanThrottled.current) {
          await new Promise((r) => setTimeout(r, 400));
          continue;
        }
        const item = todo[index++];
        const fp = await fingerprint(item);
        if (scanToken.current !== token) return;
        if (fp) {
          printsRef.current[item.id] = { ...fp, m: item.modified };
          pending++;
        }
        finished++;
        if (pending >= 40 && Date.now() - lastPublish >= publishEvery) publish();
        if (finished % 10 === 0 || finished === todo.length) report();
      }
    };
    // The app's JS is paused in the background, so the measured rate restarts on return.
    const appSub = AppState.addEventListener('change', (st) => {
      if (st === 'active') {
        eta.current.reset();
        eta.current.update(finished, Date.now());
      }
    });
    Promise.all([worker(0), worker(1), worker(2)]).finally(() => {
      appSub.remove();
      if (scanToken.current !== token) return;
      scanRunning.current = false;
      publish();
      setScan({ running: false, done: already + finished, total: totalPhotos, etaMs: 0 });
    });
  }, []);

  const stopScan = useCallback(() => {
    scanToken.current++;
    scanRunning.current = false;
    setPrints({ ...printsRef.current });
    printsWriter.schedule(printsRef.current);
    setScan((s) => ({ ...s, running: false, etaMs: null }));
  }, []);

  const setScanThrottled = useCallback((on: boolean) => {
    scanThrottled.current = on;
  }, []);

  // Stop scanning and pending size updates when the provider goes away.
  useEffect(
    () => () => {
      scanToken.current++;
      if (sizeFlushTimer.current) clearTimeout(sizeFlushTimer.current);
    },
    []
  );

  const dismissCelebration = useCallback((key: string) => {
    setCelebrations((c) => c.filter((x) => x.key !== key));
  }, []);

  const actions = useMemo<Actions>(
    () => ({
      requestAccess,
      refreshAccess,
      reloadLibrary,
      ensureSizes,
      decide,
      undo,
      finishSession,
      trashMany,
      trashEntries,
      recordCompressedOutputs,
      settle,
      deleteForever,
      recordCleanup,
      flushState,
      holdReloads,
      restore,
      emptyTrash,
      recordCompressed,
      updateSettings,
      setOnboarded,
      resetProgress,
      startScan,
      stopScan,
      setScanThrottled,
      dismissCelebration,
    }),
    [
      requestAccess,
      refreshAccess,
      reloadLibrary,
      ensureSizes,
      decide,
      undo,
      finishSession,
      trashMany,
      trashEntries,
      recordCompressedOutputs,
      settle,
      deleteForever,
      recordCleanup,
      flushState,
      holdReloads,
      restore,
      emptyTrash,
      recordCompressed,
      updateSettings,
      setOnboarded,
      resetProgress,
      startScan,
      stopScan,
      setScanThrottled,
      dismissCelebration,
    ]
  );
  const libraryInfo = useMemo<LibraryInfo>(() => ({ ready, access, library, byId }), [ready, access, library, byId]);
  const sizesInfo = useMemo<SizesInfo>(() => ({ sizes, sizeOf }), [sizes, sizeOf]);
  const sessionInfo = useMemo<SessionInfo>(() => ({ celebrations, lastSession }), [celebrations, lastSession]);

  return (
    <ActionsContext.Provider value={actions}>
      <StateContext.Provider value={state}>
        <SettingsContext.Provider value={state.settings}>
          <OnboardedContext.Provider value={state.onboarded}>
            <LibraryContext.Provider value={libraryInfo}>
              <SizesContext.Provider value={sizesInfo}>
                <PrintsContext.Provider value={prints}>
                  <ScanContext.Provider value={scan}>
                    <SessionContext.Provider value={sessionInfo}>{children}</SessionContext.Provider>
                  </ScanContext.Provider>
                </PrintsContext.Provider>
              </SizesContext.Provider>
            </LibraryContext.Provider>
          </OnboardedContext.Provider>
        </SettingsContext.Provider>
      </StateContext.Provider>
    </ActionsContext.Provider>
  );
}

function need<T>(v: T | null, name: string): T {
  if (v === null) throw new Error(`${name} must be used inside StoreProvider`);
  return v;
}

/** Stable callbacks: never cause a re-render. */
export const useActions = () => need(useContext(ActionsContext), 'useActions');
/** The persisted app state (decisions, trash, stats). Changes on every swipe. */
export const usePersisted = () => need(useContext(StateContext), 'usePersisted');
/** User settings only. */
export const useSettings = () => need(useContext(SettingsContext), 'useSettings');
export const useOnboarded = () => need(useContext(OnboardedContext), 'useOnboarded');
export const useLibrary = () => need(useContext(LibraryContext), 'useLibrary');
export const useSizes = () => need(useContext(SizesContext), 'useSizes');
export const usePrints = () => need(useContext(PrintsContext), 'usePrints');
export const useScan = () => need(useContext(ScanContext), 'useScan');
export const useSessionInfo = () => need(useContext(SessionContext), 'useSessionInfo');

/**
 * Everything at once. Re-renders on any change, so prefer the narrower hooks above
 * in screens that stay open while data changes (lists, swiping, scanning).
 */
export function useStore(): Store {
  const actions = useActions();
  const state = usePersisted();
  const lib = useLibrary();
  const sizes = useSizes();
  const prints = usePrints();
  const scan = useScan();
  const session = useSessionInfo();
  return { ...actions, ...lib, ...sizes, ...session, state, prints, scan };
}
