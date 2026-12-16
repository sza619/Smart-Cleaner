import { useMemo } from 'react';

import { findDuplicates, findSimilar, type Group } from './grouping';
import { useStore } from './store';
import type { LibItem } from './types';
import { useNow } from '@/lib/useNow';

export const LARGE_VIDEO_BYTES = 30e6;
export const OLD_SCREENSHOT_MS = 30 * 86400000;

export type Insights = {
  duplicates: Group[];
  similar: Group[];
  screenshots: LibItem[];
  largeVideos: LibItem[];
  bytes: { duplicates: number; similar: number; screenshots: number; largeVideos: number; total: number; trash: number };
  counts: { duplicates: number; similar: number; screenshots: number; largeVideos: number; trash: number };
  scannedFraction: number;
};

/** Removes trashed items from groups and drops groups that no longer have a choice to make. */
export function pruneGroups(groups: Group[], hidden: Set<string>): Group[] {
  const out: Group[] = [];
  for (const g of groups) {
    const ids = g.ids.filter((id) => !hidden.has(id));
    if (ids.length < 2) continue;
    const best = ids.includes(g.best) ? g.best : ids[0];
    out.push({ key: g.key, best, ids: [best, ...ids.filter((x) => x !== best)] });
  }
  return out;
}

/** Everything the Home and Tools screens show about what can be cleaned. */
export function useInsights(): Insights {
  const { library, prints, state, sizeOf } = useStore();
  const items = library.items;
  const now = useNow();

  const rawGroups = useMemo(
    () => ({ duplicates: findDuplicates(items, prints), similar: findSimilar(items, prints) }),
    [items, prints]
  );

  return useMemo(() => {
    const inTrash = new Set(state.trash.map((t) => t.id));
    const byId = new Map(items.map((i) => [i.id, i]));
    const duplicates = pruneGroups(rawGroups.duplicates, inTrash);
    const similar = pruneGroups(rawGroups.similar, inTrash);
    const screenshots = items.filter((i) => i.screenshot && !inTrash.has(i.id));
    const largeVideos = items
      .filter((i) => i.kind === 'video' && !inTrash.has(i.id) && sizeOf(i) >= LARGE_VIDEO_BYTES)
      .sort((a, b) => sizeOf(b) - sizeOf(a));

    const extras = (groups: Group[]) => {
      const ids: string[] = [];
      for (const g of groups) for (const id of g.ids) if (id !== g.best) ids.push(id);
      return ids;
    };
    const sum = (ids: Iterable<string>) => {
      let s = 0;
      for (const id of ids) {
        const it = byId.get(id);
        if (it) s += sizeOf(it);
      }
      return s;
    };
    const dupIds = extras(duplicates);
    const simIds = extras(similar);
    const oldShots = screenshots.filter((s) => now - s.created > OLD_SCREENSHOT_MS).map((s) => s.id);
    const union = new Set<string>([...dupIds, ...simIds, ...oldShots, ...largeVideos.map((v) => v.id)]);

    // Items deleted outside the app are dropped from the trash on the next empty; don't count them.
    const trash = library.status === 'ready' ? state.trash.filter((t) => byId.has(t.id)) : state.trash;

    const photoCount = items.reduce((a, i) => a + (i.kind === 'photo' ? 1 : 0), 0);
    let scanned = 0;
    for (const i of items) if (i.kind === 'photo' && prints[i.id]) scanned++;

    return {
      duplicates,
      similar,
      screenshots,
      largeVideos,
      bytes: {
        duplicates: sum(dupIds),
        similar: sum(simIds),
        screenshots: sum(screenshots.map((s) => s.id)),
        largeVideos: sum(largeVideos.map((v) => v.id)),
        total: sum(union),
        trash: trash.reduce((a, t) => {
          const it = byId.get(t.id);
          return a + (it ? sizeOf(it) : t.bytes);
        }, 0),
      },
      counts: {
        duplicates: dupIds.length,
        similar: simIds.length,
        screenshots: screenshots.length,
        largeVideos: largeVideos.length,
        trash: trash.length,
      },
      scannedFraction: photoCount ? scanned / photoCount : 1,
    };
  }, [items, prints, rawGroups, state.trash, sizeOf, now, library.status]);
}
