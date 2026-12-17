import { createContext, useContext, useMemo, type ReactNode } from 'react';

import { findDuplicates, findSimilar, type Group } from './grouping';
import type { Fingerprint } from './hash';
import { useLibrary, usePersisted, usePrints, useSizes } from './store';
import type { LibItem } from './types';
import { useNow } from '@/lib/useNow';

export const LARGE_VIDEO_BYTES = 30e6;
export const OLD_SCREENSHOT_MS = 30 * 86400000;
export const OLD_VIDEO_MS = 365 * 86400000;
/** Sharpness (variance of the Laplacian on a 64 px thumbnail) below which a photo counts as blurry. */
export const BLUR_SHARPNESS = 45;
/** Photos with less contrast than this are flat (blank walls, pocket shots), not blurry. */
export const FLAT_CONTRAST = 7;
export const DARK_BRIGHTNESS = 22;
export const BRIGHT_BRIGHTNESS = 246;
export const BIGGEST_COUNT = 100;

/** Tool lists that are plain items (no groups). */
export type ListKind =
  | 'screenshots'
  | 'videos'
  | 'blurry'
  | 'accidental'
  | 'biggest'
  | 'chat'
  | 'downloads'
  | 'recordings'
  | 'oldVideos';

export type Insights = {
  duplicates: Group[];
  similar: Group[];
  screenshots: LibItem[];
  largeVideos: LibItem[];
  lists: Record<ListKind, LibItem[]>;
  bytes: Record<ListKind | 'duplicates' | 'similar' | 'largeVideos' | 'total' | 'trash', number>;
  counts: Record<ListKind | 'duplicates' | 'similar' | 'largeVideos' | 'trash', number>;
  /** Share of photos with a fingerprint (0..1): enough for duplicates and similar photos. */
  scannedFraction: number;
  /** Share of photos whose fingerprint includes brightness and contrast (blurry, accidental). */
  qualityFraction: number;
};

/**
 * Removes trashed items from groups and drops groups that no longer have a choice to make.
 * Groups made (almost) only of compressed copies were already dealt with, so they're dropped too.
 */
export function pruneGroups(groups: Group[], hidden: Set<string>, compressed?: Set<string>): Group[] {
  const out: Group[] = [];
  for (const g of groups) {
    const ids = g.ids.filter((id) => !hidden.has(id));
    if (ids.length < 2) continue;
    if (compressed && compressed.size && ids.filter((id) => !compressed.has(id)).length <= 1) continue;
    const best = ids.includes(g.best) ? g.best : ids[0];
    out.push({ key: g.key, best, ids: [best, ...ids.filter((x) => x !== best)] });
  }
  return out;
}

/** Near-black, blown-out or blank photos: usually taken by accident. */
export function isAccidental(p: Fingerprint | undefined): boolean {
  if (!p || p.b === undefined) return false;
  return p.b <= DARK_BRIGHTNESS || p.b >= BRIGHT_BRIGHTNESS || (p.c ?? 99) < FLAT_CONTRAST;
}

export function isBlurry(p: Fingerprint | undefined): boolean {
  if (!p || p.b === undefined) return false;
  if (isAccidental(p)) return false;
  return p.s < BLUR_SHARPNESS;
}

/**
 * The `k` largest items not in `skip`, largest first. Keeps a small sorted buffer instead of
 * sorting the whole library, which matters with tens of thousands of photos.
 */
export function topBySize(items: LibItem[], skip: Set<string>, sizeOf: (i: LibItem) => number, k: number): LibItem[] {
  const top: { i: LibItem; s: number }[] = [];
  for (const i of items) {
    if (skip.has(i.id)) continue;
    const s = sizeOf(i);
    if (top.length === k && s <= top[k - 1].s) continue;
    let lo = 0;
    let hi = top.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (top[mid].s >= s) lo = mid + 1;
      else hi = mid;
    }
    top.splice(lo, 0, { i, s });
    if (top.length > k) top.pop();
  }
  return top.map((x) => x.i);
}

type Base = {
  duplicates: Group[];
  similar: Group[];
  plain: Omit<Record<ListKind, LibItem[]>, 'biggest' | 'videos'>;
  videos: LibItem[];
  photoCount: number;
  scanned: number;
  qualityScanned: number;
};

const InsightsContext = createContext<Insights | null>(null);

/**
 * Computes everything the cleanup tools show, once for the whole app.
 * The expensive parts (look-alike grouping) only rerun when fingerprints change.
 */
export function InsightsProvider({ children }: { children: ReactNode }) {
  const { library, byId } = useLibrary();
  const prints = usePrints();
  const state = usePersisted();
  const { sizeOf } = useSizes();
  const items = library.items;
  const now = useNow();
  const trash = state.trash;
  const outputs = state.compressedOutputs;

  const rawGroups = useMemo(
    () => ({ duplicates: findDuplicates(items, prints), similar: findSimilar(items, prints) }),
    [items, prints]
  );

  // Everything that doesn't depend on file sizes.
  const base = useMemo<Base>(() => {
    const inTrash = new Set(trash.map((t) => t.id));
    const plain: Base['plain'] = {
      screenshots: [],
      blurry: [],
      accidental: [],
      chat: [],
      downloads: [],
      recordings: [],
      oldVideos: [],
    };
    const videos: LibItem[] = [];
    let photoCount = 0;
    let scanned = 0;
    let qualityScanned = 0;
    for (const i of items) {
      const p = prints[i.id];
      if (i.kind === 'photo') {
        photoCount++;
        if (p) scanned++;
        if (p && p.b !== undefined) qualityScanned++;
      }
      if (inTrash.has(i.id)) continue;
      if (i.screenshot) plain.screenshots.push(i);
      if (i.kind === 'video') {
        videos.push(i);
        if (now - i.created > OLD_VIDEO_MS) plain.oldVideos.push(i);
        if (i.recording) plain.recordings.push(i);
      } else if (!i.screenshot) {
        if (isAccidental(p)) plain.accidental.push(i);
        else if (isBlurry(p)) plain.blurry.push(i);
      }
      if (i.source === 'chat') plain.chat.push(i);
      else if (i.source === 'download') plain.downloads.push(i);
    }
    const compressed = new Set(outputs);
    return {
      duplicates: pruneGroups(rawGroups.duplicates, inTrash),
      similar: pruneGroups(rawGroups.similar, inTrash, compressed),
      plain,
      videos,
      photoCount,
      scanned,
      qualityScanned,
    };
  }, [items, prints, rawGroups, trash, outputs, now]);

  const value = useMemo<Insights>(() => {
    const largeVideos = base.videos.filter((v) => sizeOf(v) >= LARGE_VIDEO_BYTES).sort((a, b) => sizeOf(b) - sizeOf(a));
    const inTrash = new Set(trash.map((t) => t.id));
    const biggest = topBySize(items, inTrash, sizeOf, BIGGEST_COUNT);
    const lists: Record<ListKind, LibItem[]> = { ...base.plain, videos: largeVideos, biggest };

    const extras = (groups: Group[]) => {
      const ids: string[] = [];
      for (const g of groups) for (const id of g.ids) if (id !== g.best) ids.push(id);
      return ids;
    };
    const sumIds = (ids: Iterable<string>) => {
      let s = 0;
      for (const id of ids) {
        const it = byId.get(id);
        if (it) s += sizeOf(it);
      }
      return s;
    };
    const sumItems = (list: LibItem[]) => list.reduce((a, i) => a + sizeOf(i), 0);
    const dupIds = extras(base.duplicates);
    const simIds = extras(base.similar);
    const oldShots = base.plain.screenshots.filter((s) => now - s.created > OLD_SCREENSHOT_MS).map((s) => s.id);
    const union = new Set<string>([
      ...dupIds,
      ...simIds,
      ...oldShots,
      ...largeVideos.map((v) => v.id),
      ...base.plain.accidental.map((i) => i.id),
    ]);

    // Items deleted outside the app are dropped from the trash on the next empty; don't count them.
    const liveTrash = library.status === 'ready' ? trash.filter((t) => byId.has(t.id)) : trash;

    const listBytes = {} as Record<ListKind, number>;
    const listCounts = {} as Record<ListKind, number>;
    for (const k of Object.keys(lists) as ListKind[]) {
      listBytes[k] = sumItems(lists[k]);
      listCounts[k] = lists[k].length;
    }

    return {
      duplicates: base.duplicates,
      similar: base.similar,
      screenshots: base.plain.screenshots,
      largeVideos,
      lists,
      bytes: {
        ...listBytes,
        duplicates: sumIds(dupIds),
        similar: sumIds(simIds),
        largeVideos: listBytes.videos,
        total: sumIds(union),
        trash: liveTrash.reduce((a, t) => {
          const it = byId.get(t.id);
          return a + (it ? sizeOf(it) : t.bytes);
        }, 0),
      },
      counts: {
        ...listCounts,
        duplicates: dupIds.length,
        similar: simIds.length,
        largeVideos: listCounts.videos,
        trash: liveTrash.length,
      },
      scannedFraction: base.photoCount ? base.scanned / base.photoCount : 1,
      qualityFraction: base.photoCount ? base.qualityScanned / base.photoCount : 1,
    };
  }, [base, items, sizeOf, trash, byId, library.status, now]);

  return <InsightsContext.Provider value={value}>{children}</InsightsContext.Provider>;
}

/** Everything the Home and Tools screens show about what can be cleaned. */
export function useInsights(): Insights {
  const v = useContext(InsightsContext);
  if (!v) throw new Error('useInsights must be used inside InsightsProvider');
  return v;
}
