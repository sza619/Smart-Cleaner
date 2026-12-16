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
  applyBulkTrash,
  applyCompressed,
  applyDecision,
  applyDeleted,
  applyReset,
  applyRestore,
  applySessionComplete,
  initialState,
  revertDecision,
  sanitizeState,
  type Celebration,
} from './state';
import { decodeLibrary, encodeLibrary, libraryChanged } from './libraryCache';
import { createDebouncedWriter, readJson } from './storage';
import type { Decision, LibItem, PersistedState, Settings } from './types';

type LibraryState = {
  status: 'idle' | 'loading' | 'ready' | 'error';
  items: LibItem[];
  error?: string;
};

type ScanState = { running: boolean; done: number; total: number };

type StoredPrint = Fingerprint & { m: number };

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

type Store = {
  ready: boolean;
  state: PersistedState;
  access: Access;
  library: LibraryState;
  byId: Map<string, LibItem>;
  sizes: Record<string, number>;
  prints: Record<string, Fingerprint>;
  scan: ScanState;
  celebrations: Celebration[];
  lastSession: SessionSummary | null;

  requestAccess: () => Promise<Access>;
  refreshAccess: () => Promise<Access>;
  reloadLibrary: () => Promise<void>;
  sizeOf: (item: LibItem) => number;
  ensureSizes: (items: LibItem[]) => void;
  decide: (item: LibItem, decision: Decision) => number;
  undo: (id: string) => void;
  finishSession: (summary: Omit<SessionSummary, 'xpEarned'> & { xpEarned: number }) => SessionSummary;
  trashMany: (items: LibItem[], groupsCleaned?: number) => number;
  restore: (ids: string[]) => void;
  emptyTrash: (ids?: string[]) => Promise<EmptyTrashResult>;
  recordCompressed: () => void;
  updateSettings: (patch: Partial<Settings>) => void;
  setOnboarded: () => void;
  resetProgress: () => void;
  startScan: () => void;
  stopScan: () => void;
  dismissCelebration: (key: string) => void;
};

const StoreContext = createContext<Store | null>(null);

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
  const [scan, setScan] = useState<ScanState>({ running: false, done: 0, total: 0 });
  const scanToken = useRef(0);
  const scanRunning = useRef(false);
  const [celebrations, setCelebrations] = useState<Celebration[]>([]);
  const [lastSession, setLastSession] = useState<SessionSummary | null>(null);
  const sizeQueue = useRef<LibItem[]>([]);
  const sizeWorkers = useRef(0);
  const loadingRef = useRef<Promise<void> | null>(null);
  const reloadAgain = useRef(false);
  const libraryLoaded = useRef(false);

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
              setSizes(sizesRef.current);
              sizesWriter.schedule(sizesRef.current);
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
            bytes: sizesRef.current[c.id] ?? c.bytes,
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

  const recordCompressed = useCallback(() => {
    const r = applyCompressed(stateRef.current);
    commit(r.state, r.celebrations);
  }, [commit]);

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

  const startScan = useCallback(() => {
    if (scanRunning.current) return;
    const token = ++scanToken.current;
    const todo = libraryRef.current.filter((i) => {
      if (i.kind !== 'photo') return false;
      const p = printsRef.current[i.id];
      return !p || p.m !== i.modified;
    });
    const totalPhotos = libraryRef.current.filter((i) => i.kind === 'photo').length;
    const already = totalPhotos - todo.length;
    if (todo.length === 0) {
      setScan({ running: false, done: totalPhotos, total: totalPhotos });
      return;
    }
    scanRunning.current = true;
    setScan({ running: true, done: already, total: totalPhotos });
    let index = 0;
    let finished = 0;
    let sinceFlush = 0;
    const publish = () => {
      setPrints({ ...printsRef.current });
      printsWriter.schedule(printsRef.current);
    };
    const worker = async () => {
      while (scanToken.current === token && index < todo.length) {
        const item = todo[index++];
        const fp = await fingerprint(item);
        if (scanToken.current !== token) return;
        if (fp) {
          printsRef.current[item.id] = { ...fp, m: item.modified };
          sinceFlush++;
        }
        finished++;
        if (sinceFlush >= 40) {
          sinceFlush = 0;
          publish();
        }
        if (finished % 10 === 0 || finished === todo.length) {
          setScan({ running: true, done: already + finished, total: totalPhotos });
        }
      }
    };
    Promise.all([worker(), worker(), worker()]).finally(() => {
      if (scanToken.current !== token) return;
      scanRunning.current = false;
      publish();
      setScan({ running: false, done: already + finished, total: totalPhotos });
    });
  }, []);

  const stopScan = useCallback(() => {
    scanToken.current++;
    scanRunning.current = false;
    setPrints({ ...printsRef.current });
    printsWriter.schedule(printsRef.current);
    setScan((s) => ({ ...s, running: false }));
  }, []);

  // Stop scanning when the screen that started it goes away is handled by callers; stop on unmount here.
  useEffect(() => () => {
    scanToken.current++;
  }, []);

  const dismissCelebration = useCallback((key: string) => {
    setCelebrations((c) => c.filter((x) => x.key !== key));
  }, []);

  const value: Store = {
    ready,
    state,
    access,
    library,
    byId,
    sizes,
    prints,
    scan,
    celebrations,
    lastSession,
    requestAccess,
    refreshAccess,
    reloadLibrary,
    sizeOf,
    ensureSizes,
    decide,
    undo,
    finishSession,
    trashMany,
    restore,
    emptyTrash,
    recordCompressed,
    updateSettings,
    setOnboarded,
    resetProgress,
    startScan,
    stopScan,
    dismissCelebration,
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const s = useContext(StoreContext);
  if (!s) throw new Error('useStore must be used inside StoreProvider');
  return s;
}
