import { describe, expect, test } from '@jest/globals';

import { findDuplicates, findSimilar } from '../grouping';
import type { Fingerprint } from '../hash';
import { item } from './helpers';

const fp = (d: string, a = d, s = 10): Fingerprint => ({ d, a, s });
const t0 = Date.UTC(2025, 0, 1, 10);

describe('duplicates', () => {
  test('groups near-identical photos and keeps the largest', () => {
    const big = item({ id: 'big', width: 4000, height: 3000, created: t0 + 5000 });
    const small = item({ id: 'small', width: 2000, height: 1500, created: t0 });
    const other = item({ id: 'other' });
    const crop = item({ id: 'crop', width: 3000, height: 3000 });
    const prints = {
      big: fp('a1b2c3d4e5f60718'),
      small: fp('a1b2c3d4e5f60719'), // 1 bit off
      other: fp('0f0f0f0f0f0f0f0f'),
      crop: fp('a1b2c3d4e5f60718'), // same hash, different aspect ratio
    };
    const groups = findDuplicates([small, big, other, crop], prints);
    expect(groups).toHaveLength(1);
    expect(groups[0].best).toBe('big');
    expect(groups[0].ids).toEqual(['big', 'small']);
  });

  test('ignores videos and unscanned items', () => {
    const a = item({ id: 'a' });
    const b = item({ id: 'b', kind: 'video' });
    const c = item({ id: 'c' });
    expect(findDuplicates([a, b, c], { a: fp('1111111111111111'), b: fp('1111111111111111') })).toEqual([]);
  });

  test('oldest wins when sizes tie', () => {
    const a = item({ id: 'a', created: t0 + 10 });
    const b = item({ id: 'b', created: t0 });
    const g = findDuplicates([a, b], { a: fp('1234123412341234'), b: fp('1234123412341234') });
    expect(g[0].best).toBe('b');
  });
});

describe('similar', () => {
  test('clusters shots taken close together, sharpest first, newest group first', () => {
    const items = [
      item({ id: 'x1', created: t0 }),
      item({ id: 'x2', created: t0 + 60_000 }),
      item({ id: 'x3', created: t0 + 120_000 }),
      item({ id: 'far', created: t0 + 3_600_000 }),
      item({ id: 'y1', created: t0 + 7_200_000 }),
      item({ id: 'y2', created: t0 + 7_210_000 }),
      item({ id: 'shot', created: t0 + 7_220_000, screenshot: true }),
    ];
    const prints = {
      x1: fp('ffff000000000000', 'ffff000000000000', 5),
      x2: fp('ffff00000000000f', 'ffff00000000000f', 50),
      x3: fp('ffff0000000000ff', 'ffff0000000000ff', 20),
      far: fp('ffff000000000000'),
      y1: fp('00000000ffffffff'),
      y2: fp('00000000fffffff0'),
      shot: fp('00000000ffffffff'),
    };
    const groups = findSimilar(items, prints);
    expect(groups.map((g) => g.ids)).toEqual([
      ['y1', 'y2'],
      ['x2', 'x3', 'x1'],
    ]);
    expect(groups[1].best).toBe('x2');
  });

  test('does not join look-alikes that are far apart visually', () => {
    const items = [item({ id: 'a', created: t0 }), item({ id: 'b', created: t0 + 1000 })];
    expect(findSimilar(items, { a: fp('0000000000000000'), b: fp('ffffffffffffffff') })).toEqual([]);
  });
});
