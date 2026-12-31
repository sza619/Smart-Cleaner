import { describe, expect, jest, test } from '@jest/globals';

import { nextAction, planSets } from '../compressPlan';
import type { Group } from '../grouping';
import { pruneGroups, topBySize } from '../insights';
import {
  applyBulkTrash,
  applyCompressedOutputs,
  applyDecision,
  applyReset,
  applyRestore,
  initialState,
  MAX_COMPRESSED_OUTPUTS,
  sanitizeState,
} from '../state';
import type { LibItem, PhotoAction } from '../types';
import { item } from './helpers';

jest.mock('expo-media-library', () => ({}));
jest.mock('expo-image-manipulator', () => ({}));
jest.mock('expo-file-system', () => ({ File: class {}, Paths: {} }));

function setup() {
  const a = [item({ id: 'a1' }), item({ id: 'a2' }), item({ id: 'a3' })];
  const b = [item({ id: 'b1' }), item({ id: 'b2' })];
  const byId = new Map<string, LibItem>([...a, ...b].map((i) => [i.id, i]));
  const groups: Group[] = [
    { key: 'a1', best: 'a1', ids: ['a1', 'a2', 'a3'] },
    { key: 'b1', best: 'b1', ids: ['b1', 'b2'] },
  ];
  return { byId, groups, sizeOf: () => 1000 };
}

describe('plan for similar sets', () => {
  const choose = (choices: Record<string, PhotoAction>) => (id: string) => choices[id] ?? 'keep';

  test('each photo follows its own choice: keep, compress or trash', () => {
    const { byId, groups, sizeOf } = setup();
    const plan = planSets(groups, choose({ a2: 'compress', a3: 'trash', b2: 'compress' }), byId, sizeOf);
    expect(plan.compress.map((i) => i.item.id)).toEqual(['a2', 'b2']);
    expect(plan.compress.map((i) => i.set)).toEqual(['a1', 'b1']);
    expect(plan.trash.map((i) => i.id)).toEqual(['a3']);
    expect(plan.trashBytes).toBe(1000);
    expect(plan.kept).toBe(2);
    expect(plan.sets).toBe(2);
    expect(plan.emptied).toBe(0);
  });

  test('the best shot can be compressed too', () => {
    const { byId, groups, sizeOf } = setup();
    const plan = planSets(groups, () => 'compress', byId, sizeOf);
    expect(plan.compress.map((i) => i.item.id)).toEqual(['a1', 'a2', 'a3', 'b1', 'b2']);
    expect(plan.trash).toHaveLength(0);
  });

  test('one set only touches that set, and an all-trash set is counted for the warning', () => {
    const { byId, groups, sizeOf } = setup();
    const plan = planSets([groups[1]], () => 'trash', byId, sizeOf);
    expect(plan.trash.map((i) => i.id)).toEqual(['b1', 'b2']);
    expect(plan.emptied).toBe(1);
  });

  test('keeping everything does nothing; missing photos are skipped', () => {
    const { byId, groups, sizeOf } = setup();
    expect(planSets(groups, () => 'keep', byId, sizeOf).sets).toBe(0);
    byId.delete('b2');
    expect(planSets([groups[1]], () => 'trash', byId, sizeOf).trash.map((i) => i.id)).toEqual(['b1']);
  });

  test('taps go around all three choices', () => {
    expect(nextAction('trash')).toBe('compress');
    expect(nextAction('compress')).toBe('keep');
    expect(nextAction('keep')).toBe('trash');
  });
});

describe('restoring from the trash', () => {
  test('takes back the XP, trash count, cleaned sets and badges that trashing earned', () => {
    const start = initialState();
    const many = Array.from({ length: 150 }, (_, i) => ({ id: `t${i}`, bytes: 1000 }));
    const trashed = applyBulkTrash(start, many, 12).state;
    expect(trashed.stats.xp).toBe(150 + 12 * 3);
    expect(trashed.badges.trash_100).toBeDefined();
    expect(trashed.badges.groups_10).toBeDefined();
    const back = applyRestore(trashed, many.map((m) => m.id));
    expect(back.stats.xp).toBe(0);
    expect(back.stats.trashed).toBe(0);
    expect(back.stats.groupsCleaned).toBe(0);
    expect(back.badges.trash_100).toBeUndefined();
    expect(back.badges.groups_10).toBeUndefined();
    expect(back.trash).toHaveLength(0);
  });

  test('restoring part of a batch takes back only its share', () => {
    const items = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, bytes: 1 }));
    const trashed = applyBulkTrash(initialState(), items, 2).state;
    const back = applyRestore(trashed, ['p0', 'p1', 'p2', 'p3', 'p4']);
    expect(back.stats.xp).toBe(trashed.stats.xp - (5 + 3));
    expect(back.stats.groupsCleaned).toBe(1);
  });

  test('a swiped trash becomes a keep: review XP stays, the trash bonus goes', () => {
    const swiped = applyDecision(initialState(), 'x', 'trash', 10).state;
    const back = applyRestore(swiped, ['x']);
    expect(back.stats.xp).toBe(swiped.stats.xp - 2);
    expect(back.stats.trashed).toBe(0);
    expect(back.stats.kept).toBe(1);
    expect(back.decisions.x).toBe('keep');
  });

  test('older trash entries without a record still give back a fair amount', () => {
    const s = sanitizeState({ version: 1, trash: [{ id: 'old', bytes: 5, addedAt: 1 }], stats: { xp: 50, trashed: 1 } });
    const back = applyRestore(s, ['old']);
    expect(back.stats.xp).toBe(49);
    expect(back.stats.trashed).toBe(0);
  });
});

describe('compressed sets are not offered again', () => {
  test('a set of compressed copies (plus the untouched best) is dropped', () => {
    const groups: Group[] = [{ key: 'x', best: 'x', ids: ['x', 'c1', 'c2'] }];
    expect(pruneGroups(groups, new Set(), new Set(['c1', 'c2']))).toEqual([]);
  });

  test('a set with a new, uncompressed shot is still offered', () => {
    const groups: Group[] = [{ key: 'x', best: 'x', ids: ['x', 'c1', 'new'] }];
    expect(pruneGroups(groups, new Set(), new Set(['c1']))).toHaveLength(1);
  });
});

describe('biggest items', () => {
  test('returns the k largest, largest first, skipping excluded ones', () => {
    const items = [5, 1, 9, 7, 3, 9].map((s, i) => item({ id: `s${i}`, width: s }));
    const top = topBySize(items, new Set(['s2']), (i) => i.width, 3);
    expect(top.map((i) => i.id)).toEqual(['s5', 's3', 's0']);
  });
});

describe('state', () => {
  test('older saved state gets compression defaults', () => {
    const s = sanitizeState({ version: 1, settings: { theme: 'dark' } });
    expect(s.settings.compressLevel).toBe('medium');
    expect(s.settings.compressBest).toBe(false);
    expect(s.compressedOutputs).toEqual([]);
  });

  test('compressed outputs are remembered, counted, kept on reset and capped', () => {
    const r = applyCompressedOutputs(initialState(), ['n1', 'n2']);
    expect(r.state.compressedOutputs).toEqual(['n1', 'n2']);
    expect(r.state.stats.compressed).toBe(2);
    expect(applyReset(r.state).compressedOutputs).toEqual(['n1', 'n2']);
    const many = Array.from({ length: MAX_COMPRESSED_OUTPUTS + 5 }, (_, i) => `id${i}`);
    expect(sanitizeState({ ...r.state, compressedOutputs: many }).compressedOutputs).toHaveLength(MAX_COMPRESSED_OUTPUTS);
  });
});
