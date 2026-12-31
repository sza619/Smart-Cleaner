import type { CompressJobItem } from './compression';
import type { Group } from './grouping';
import type { LibItem, PhotoAction } from './types';

export type SetPlan = {
  /** Photos to compress, set after set. Each original goes to the trash once its copy is saved. */
  compress: CompressJobItem[];
  /** Photos that go straight to the trash. */
  trash: LibItem[];
  trashBytes: number;
  /** Photos in these sets that stay exactly as they are. */
  kept: number;
  /** Sets where something happens. */
  sets: number;
  /** Sets where every photo goes to the trash, so nothing of them is kept. */
  emptied: number;
};

/** What happens in each set, from the choice made for every photo. */
export function planSets(
  groups: Group[],
  actionOf: (id: string) => PhotoAction,
  byId: Map<string, LibItem>,
  sizeOf: (i: LibItem) => number
): SetPlan {
  const plan: SetPlan = { compress: [], trash: [], trashBytes: 0, kept: 0, sets: 0, emptied: 0 };
  for (const g of groups) {
    let touched = false;
    let trashed = 0;
    let present = 0;
    for (const id of g.ids) {
      const it = byId.get(id);
      if (!it) continue;
      present++;
      const action = actionOf(id);
      if (action === 'keep') {
        plan.kept++;
        continue;
      }
      touched = true;
      if (action === 'compress') {
        plan.compress.push({ item: it, set: g.key, bytes: sizeOf(it) });
      } else {
        plan.trash.push(it);
        plan.trashBytes += sizeOf(it);
        trashed++;
      }
    }
    if (touched) plan.sets++;
    if (present > 0 && trashed === present) plan.emptied++;
  }
  return plan;
}

const NEXT: Record<PhotoAction, PhotoAction> = { trash: 'compress', compress: 'keep', keep: 'trash' };

/** The choice after a tap: trash, compress, keep, and around again. */
export function nextAction(a: PhotoAction): PhotoAction {
  return NEXT[a];
}
