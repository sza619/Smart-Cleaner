import type { CompressJobItem } from './compression';
import type { Group } from './grouping';
import type { CompressLevel, LibItem } from './types';

export type CompressPlan = {
  /** Photos to compress, set after set. Each original goes to the trash once its copy is saved. */
  items: CompressJobItem[];
  /** Sets where something is compressed. */
  sets: number;
  level: CompressLevel;
};

/**
 * What compressing `groups` does: every ticked photo is compressed (its original then goes to the
 * trash), and the best shot too when `compressBest` is on. Unticked photos are left alone.
 */
export function planCompression(
  groups: Group[],
  isSel: (id: string) => boolean,
  byId: Map<string, LibItem>,
  sizeOf: (i: LibItem) => number,
  compressBest: boolean,
  level: CompressLevel
): CompressPlan {
  const items: CompressJobItem[] = [];
  let sets = 0;
  for (const g of groups) {
    let touched = false;
    for (const id of g.ids) {
      const it = byId.get(id);
      if (!it) continue;
      if (isSel(id) || (id === g.best && compressBest)) {
        items.push({ item: it, set: g.key, bytes: sizeOf(it) });
        touched = true;
      }
    }
    if (touched) sets++;
  }
  return { items, sets, level };
}
