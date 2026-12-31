import { File, Paths } from 'expo-file-system';

/**
 * Small JSON persistence on top of the app's document directory.
 * Writes go to a temp file first and are then moved over the target, so a crash
 * mid-write never leaves a half-written file behind.
 */

function fileFor(name: string): File {
  return new File(Paths.document, `${name}.json`);
}

function tmpFor(name: string): File {
  return new File(Paths.document, `${name}.json.tmp`);
}

export function readJson<T>(name: string): T | null {
  for (const f of [fileFor(name), tmpFor(name)]) {
    try {
      if (f.exists) {
        const text = f.textSync();
        if (text) return JSON.parse(text) as T;
      }
    } catch {
      // Corrupt or unreadable: try the next candidate.
    }
  }
  return null;
}

export function writeJson(name: string, value: unknown): void {
  const tmp = tmpFor(name);
  const target = fileFor(name);
  try {
    if (tmp.exists) tmp.delete();
    tmp.create();
    // writeSync, not write: write() is async, so the move below would run before the data is
    // on disk and leave the real file empty. That silently lost the saved scan on every write.
    tmp.writeSync(JSON.stringify(value));
    tmp.moveSync(target, { overwrite: true });
  } catch (e) {
    // Fall back to a direct write; never throw from persistence.
    try {
      if (!target.exists) target.create();
      target.writeSync(JSON.stringify(value));
    } catch {
      console.warn('Failed to persist', name, e);
    }
  }
}

export function removeJson(name: string): void {
  for (const f of [fileFor(name), tmpFor(name)]) {
    try {
      if (f.exists) f.delete();
    } catch {
      // ignore
    }
  }
}

/** Debounced writer: coalesces bursts of updates (e.g. fast swiping) into one write. */
export function createDebouncedWriter(name: string, delayMs = 400) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: unknown = undefined;
  let hasPending = false;
  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (hasPending) {
      hasPending = false;
      writeJson(name, pending);
    }
  };
  const schedule = (value: unknown) => {
    pending = value;
    hasPending = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, delayMs);
  };
  return { schedule, flush };
}
