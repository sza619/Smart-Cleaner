import { describe, expect, test } from '@jest/globals';

import { decodeLibrary, encodeLibrary, libraryChanged } from '../libraryCache';
import { item } from './helpers';

describe('library cache', () => {
  test('round-trips items', () => {
    const items = [item({ kind: 'video', duration: 5000 }), item({ screenshot: true }), item({ live: true })];
    const back = decodeLibrary(JSON.parse(JSON.stringify(encodeLibrary(items, 1))));
    expect(back).toEqual(items);
  });

  test('rejects garbage and skips bad rows', () => {
    expect(decodeLibrary(null)).toBeNull();
    expect(decodeLibrary({ v: 2, rows: [] })).toBeNull();
    expect(decodeLibrary({ v: 1, rows: [[1, 2], ['a', 0, 'x', 1, 1, 0, 5, 5], ['a', 0], 'nope'] })).toEqual([
      { id: 'a', kind: 'photo', filename: 'x', width: 1, height: 1, duration: 0, created: 5, modified: 5, screenshot: false, live: false },
    ]);
  });

  test('detects changes', () => {
    const a = [item({ id: 'x' })];
    expect(libraryChanged(a, [...a])).toBe(false);
    expect(libraryChanged(a, [{ ...a[0], modified: 9 }])).toBe(true);
    expect(libraryChanged(a, [])).toBe(true);
  });
});
