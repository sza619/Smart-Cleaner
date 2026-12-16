import type { LibItem } from './types';

/**
 * Compact on-disk form of the library so the app can show the last known library
 * instantly on launch and refresh it in the background.
 *
 * Each item is a tuple: [id, flags, filename, width, height, duration, created, modified, folder?]
 * flags: bit 0 = video, bit 1 = screenshot, bit 2 = live photo, bit 3 = screen recording,
 * bit 4 = chat app folder, bit 5 = downloads folder.
 */
type Row = [string, number, string, number, number, number, number, number, string?];

export type LibraryCache = { v: 1; savedAt: number; rows: Row[] };

export function encodeLibrary(items: LibItem[], savedAt: number): LibraryCache {
  return {
    v: 1,
    savedAt,
    rows: items.map((i) => {
      const row: Row = [
        i.id,
        (i.kind === 'video' ? 1 : 0) |
          (i.screenshot ? 2 : 0) |
          (i.live ? 4 : 0) |
          (i.recording ? 8 : 0) |
          (i.source === 'chat' ? 16 : 0) |
          (i.source === 'download' ? 32 : 0),
        i.filename,
        i.width,
        i.height,
        i.duration,
        i.created,
        i.modified,
      ];
      if (i.folder) row.push(i.folder);
      return row;
    }),
  };
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Returns the cached items, or null if the cache is missing or malformed. */
export function decodeLibrary(raw: unknown): LibItem[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Partial<LibraryCache>;
  if (c.v !== 1 || !Array.isArray(c.rows)) return null;
  const out: LibItem[] = [];
  const seen = new Set<string>();
  for (const r of c.rows) {
    if (!Array.isArray(r) || typeof r[0] !== 'string' || !r[0] || seen.has(r[0])) continue;
    seen.add(r[0]);
    const flags = num(r[1]);
    const it: LibItem = {
      id: r[0],
      kind: flags & 1 ? 'video' : 'photo',
      filename: typeof r[2] === 'string' ? r[2] : '',
      width: num(r[3]),
      height: num(r[4]),
      duration: num(r[5]),
      created: num(r[6]),
      modified: num(r[7]),
      screenshot: !!(flags & 2),
      live: !!(flags & 4),
    };
    if (flags & 8) it.recording = true;
    const source = flags & 16 ? 'chat' : flags & 32 ? 'download' : undefined;
    if (source) {
      it.source = source;
      it.folder = typeof r[8] === 'string' ? r[8] : '';
    }
    out.push(it);
  }
  return out;
}

/** True if two library snapshots differ (so the cache needs rewriting). */
export function libraryChanged(a: LibItem[], b: LibItem[]): boolean {
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id ||
      x.modified !== y.modified ||
      x.screenshot !== y.screenshot ||
      x.width !== y.width ||
      !!x.recording !== !!y.recording ||
      x.source !== y.source ||
      (x.folder ?? '') !== (y.folder ?? '')
    )
      return true;
  }
  return false;
}
