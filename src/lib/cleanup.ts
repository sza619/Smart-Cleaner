import { appTotalBytes, isUnused, type AppInfo, type SavedFileScan } from './deviceStorage';

const DAY = 86400000;

/** Things that can go without a second thought: nothing personal, and apps rebuild what they need. */
export type SafeItems = {
  emptyDirs: string[];
  /** Installers whose app is already installed. */
  installers: { path: string; size: number; modified: number }[];
  /** Thumbnail caches. */
  thumbnails: { path: string; bytes: number; modified: number }[];
  bytes: number;
  count: number;
};

export function safeItems(scan: SavedFileScan | null): SafeItems {
  const emptyDirs = (scan?.emptyDirs ?? []).map((d) => d.path);
  const installers = (scan?.files ?? []).filter((f) => f.kind === 'apk' && f.installed).map((f) => ({ path: f.path, size: f.size, modified: f.modified }));
  const thumbnails = (scan?.junk ?? []).filter((j) => j.type === 'thumbnails').map((j) => ({ path: j.path, bytes: j.bytes, modified: j.modified }));
  return {
    emptyDirs,
    installers,
    thumbnails,
    bytes: installers.reduce((a, f) => a + f.size, 0) + thumbnails.reduce((a, t) => a + t.bytes, 0),
    count: emptyDirs.length + installers.length + thumbnails.length,
  };
}

export type FileTotals = Record<'chat' | 'oldDownloads' | 'installers' | 'duplicates' | 'leftovers', { count: number; bytes: number }>;

/** Sizes for the file suggestions. Old downloads are ones untouched for 90 days. */
export function fileTotals(scan: SavedFileScan | null, now: number): FileTotals {
  const t: FileTotals = {
    chat: { count: 0, bytes: 0 },
    oldDownloads: { count: 0, bytes: 0 },
    installers: { count: 0, bytes: 0 },
    duplicates: { count: 0, bytes: 0 },
    leftovers: { count: 0, bytes: 0 },
  };
  const add = (k: keyof FileTotals, bytes: number, count = 1) => {
    t[k].count += count;
    t[k].bytes += bytes;
  };
  for (const f of scan?.files ?? []) {
    if (f.chat) add('chat', f.size);
    if (f.kind === 'apk') add('installers', f.size);
    else if (f.downloads && now - f.modified > 90 * DAY) add('oldDownloads', f.size);
  }
  for (const d of scan?.duplicates ?? []) add('duplicates', d.size * (d.copies.length - 1), d.copies.length - 1);
  for (const j of scan?.junk ?? []) if (j.type === 'leftover') add('leftovers', j.bytes, j.count);
  return t;
}

export type AppTotals = {
  unused: { count: number; bytes: number };
  cache: number;
  /** Apps holding the most data and cache (not counting the app itself). */
  heavy: { app: AppInfo; bytes: number }[];
};

export function appTotals(apps: AppInfo[], now: number, usageAccess: boolean, days: number): AppTotals {
  const unused = apps.filter((a) => !a.system && isUnused(a, now, usageAccess, days));
  return {
    unused: { count: unused.length, bytes: unused.reduce((s, a) => s + Math.max(0, appTotalBytes(a)), 0) },
    cache: apps.reduce((s, a) => s + Math.max(0, a.cacheBytes), 0),
    heavy: apps
      .map((app) => ({ app, bytes: Math.max(0, app.dataBytes) }))
      .filter((x) => x.bytes >= 300e6)
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 5),
  };
}
