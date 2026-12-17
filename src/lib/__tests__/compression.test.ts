import { describe, expect, jest, test } from '@jest/globals';

import { planCompression } from '../compressPlan';
import type { Group } from '../grouping';
import { pruneGroups, topBySize } from '../insights';
import { applyCompressedOutputs, applyReset, initialState, MAX_COMPRESSED_OUTPUTS, sanitizeState } from '../state';
import type { LibItem } from '../types';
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

describe('compression plan', () => {
  test('ticked photos go to the trash, kept ones are compressed, the best shot stays by default', () => {
    const { byId, groups, sizeOf } = setup();
    const ticked = new Set(['a2']);
    const plan = planCompression(groups, (id) => ticked.has(id), byId, sizeOf, false, 'medium');
    expect(plan.trash.map((i) => i.id)).toEqual(['a2']);
    expect(plan.items.map((i) => i.item.id)).toEqual(['a3', 'b2']);
    expect(plan.items.map((i) => i.set)).toEqual(['a1', 'b1']);
    expect(plan.sets).toBe(2);
    expect(plan.wholeSetsTrashed).toBe(0);
  });

  test('with "compress the best shot too", best shots are included, set by set', () => {
    const { byId, groups, sizeOf } = setup();
    const plan = planCompression(groups, () => false, byId, sizeOf, true, 'high');
    expect(plan.items.map((i) => i.item.id)).toEqual(['a1', 'a2', 'a3', 'b1', 'b2']);
    expect(plan.level).toBe('high');
  });

  test('default ticks with the best kept as is leaves nothing to compress', () => {
    const { byId, groups, sizeOf } = setup();
    const plan = planCompression(groups, (id) => id !== 'a1' && id !== 'b1', byId, sizeOf, false, 'medium');
    expect(plan.items).toHaveLength(0);
    expect(plan.trash).toHaveLength(3);
  });

  test('counts sets where every photo is ticked', () => {
    const { byId, groups, sizeOf } = setup();
    const plan = planCompression(groups, (id) => id.startsWith('b'), byId, sizeOf, false, 'medium');
    expect(plan.wholeSetsTrashed).toBe(1);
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
