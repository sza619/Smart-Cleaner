import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { BackgroundWork, type FileScanStatus, type SavedFileScan } from './deviceStorage';
import { createEtaEstimator } from './eta';

/** A saved scan older than this is refreshed in the background when the screen opens. */
export const FILE_SCAN_STALE_MS = 12 * 3600000;

/** A scan result without files that were just deleted. */
export function withoutFiles(s: SavedFileScan, gone: ReadonlySet<string>): SavedFileScan {
  return {
    ...s,
    files: s.files.filter((f) => !gone.has(f.path)),
    emptyDirs: s.emptyDirs.filter((d) => !gone.has(d.path)),
    junk: s.junk?.filter((j) => !gone.has(j.path)),
    duplicates: s.duplicates
      ?.map((d) => ({ ...d, copies: d.copies.filter((x) => !gone.has(x.path)) }))
      .filter((d) => d.copies.length > 1),
  };
}

export type FileScanView = {
  /** The latest saved result (possibly from an earlier visit), or null before the first one. */
  scan: SavedFileScan | null;
  /** True until the saved result has been read. */
  loading: boolean;
  status: FileScanStatus | null;
  /** 0..1, or null while the total isn't known yet. */
  fraction: number | null;
  etaMs: number | null;
  error: string | null;
  start: () => void;
  cancel: () => void;
  /** Replaces the result in memory (for example after deleting files). */
  setScan: (fn: (s: SavedFileScan | null) => SavedFileScan | null) => void;
};

/**
 * Follows the background file scan. The scan runs natively and keeps going when this screen
 * (or the app) is closed; reopening shows the saved result at once and picks up live progress.
 */
export function useFileScan(): FileScanView {
  const [scan, setScanState] = useState<SavedFileScan | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<FileScanStatus | null>(() => BackgroundWork.fileScanStatus());
  const [etaMs, setEtaMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const eta = useRef(createEtaEstimator(0.15));
  const phase = useRef<string | null>(null);

  const reload = useCallback(async () => {
    const saved = await BackgroundWork.readFileScan();
    if (saved) setScanState(saved);
    return saved;
  }, []);

  const start = useCallback(() => {
    setError(null);
    eta.current.reset();
    BackgroundWork.askForNotifications();
    BackgroundWork.startFileScan();
    setStatus(BackgroundWork.fileScanStatus());
  }, []);

  const cancel = useCallback(() => {
    BackgroundWork.cancelFileScan();
  }, []);

  useEffect(() => {
    let alive = true;
    const unsub = BackgroundWork.subscribe((e) => {
      if (!alive || e.kind !== 'fileScan') return;
      const { kind: _k, finished, cancelled: _c, error: err, ...st } = e;
      setStatus(st);
      // Folders and file contents are read at very different speeds: measure each on its own.
      if (phase.current !== st.phase) {
        eta.current.reset();
        setEtaMs(null);
      }
      if (st.phase === 'walk' || st.phase === 'hash') {
        eta.current.update(st.checked, Date.now());
        setEtaMs(eta.current.estimate(Math.max(0, st.estimate - st.checked)));
      }
      // The quick index pass is saved before the folder walk starts: show it right away.
      if (phase.current !== st.phase && st.phase !== 'index' && st.phase !== 'idle') reload();
      phase.current = st.phase;
      if (finished) {
        if (err) setError(err);
        reload();
      }
    });

    (async () => {
      const saved = await reload();
      if (!alive) return;
      setLoading(false);
      const st = BackgroundWork.fileScanStatus();
      setStatus(st);
      phase.current = st?.phase ?? null;
      const stale = !saved || !saved.complete || Date.now() - saved.scannedAt > FILE_SCAN_STALE_MS;
      if (!st?.running && stale) start();
    })();

    // Coming back to the app: catch up on anything that happened while it was in the background.
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      setStatus(BackgroundWork.fileScanStatus());
      eta.current.reset();
      reload();
    });

    return () => {
      alive = false;
      unsub();
      sub.remove();
    };
  }, [reload, start]);

  const fraction =
    status?.running && (status.phase === 'walk' || status.phase === 'hash') && status.estimate > 0 ? Math.min(0.99, status.checked / status.estimate) : null;

  return {
    scan,
    loading,
    status,
    fraction,
    etaMs: status?.running ? etaMs : null,
    error,
    start,
    cancel,
    setScan: setScanState,
  };
}
