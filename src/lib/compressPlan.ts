import type { CompressJobItem } from './compression';
import type { Group } from './grouping';
import type { CompressLevel, LibItem } from './types';

export type CompressPlan = {
  trash: LibItem[];
  items: CompressJobItem[];
  /** Sets where something happens. */
  sets: number;
  /** Sets where every photo is ticked, so none is kept. */
  wholeSetsTrashed: number;
  level: CompressLevel;
};

/** What compressing `groups` would do with the current ticks and options. */
export function planCompression(
  groups: Group[],
  isSel: (id: string) => boolean,
  byId: Map<string, LibItem>,
  sizeOf: (i: LibItem) => number,
  compressBest: boolean,
  level: CompressLevel
): CompressPlan {
  const trash: LibItem[] = [];
  const items: CompressJobItem[] = [];
  let sets = 0;
  let whole = 0;
  for (const g of groups) {
    let touched = false;
    let ticked = 0;
    for (const id of g.ids) {
      const it = byId.get(id);
      if (!it) continue;
      if (isSel(id)) {
        trash.push(it);
        ticked++;
        touched = true;
      } else if (id !== g.best || compressBest) {
        items.push({ item: it, set: g.key, bytes: sizeOf(it) });
        touched = true;
      }
    }
    if (ticked === g.ids.length) whole++;
    if (touched) sets++;
  }
  return { trash, items, sets, wholeSetsTrashed: whole, level };
}
