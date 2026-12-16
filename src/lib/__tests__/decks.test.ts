import { describe, expect, test } from '@jest/globals';

import { buildSession, deckItems, deckProgress, deckTitle, isValidDeckKey, monthsList, nextDeckKey, shuffle } from '../decks';
import { item } from './helpers';

const now = new Date(2025, 5, 15, 12).getTime();
const day = 86400000;

describe('decks', () => {
  const lib = [
    item({ id: 'a', created: new Date(2025, 5, 14).getTime() }),
    item({ id: 'b', created: new Date(2024, 5, 15, 9).getTime() }),
    item({ id: 'c', created: new Date(2023, 5, 15, 9).getTime(), kind: 'video', duration: 5000 }),
    item({ id: 'd', created: new Date(2025, 4, 2).getTime(), screenshot: true }),
    item({ id: 'e', created: new Date(2025, 4, 20).getTime(), live: true }),
  ];

  test('valid keys', () => {
    expect(isValidDeckKey('month:2025-05')).toBe(true);
    expect(isValidDeckKey('month:2025-5x')).toBe(false);
    expect(isValidDeckKey('random:live')).toBe(true);
    expect(isValidDeckKey('random:nope')).toBe(false);
    expect(isValidDeckKey('onthisday')).toBe(true);
    expect(isValidDeckKey('')).toBe(false);
  });

  test('month deck is oldest first', () => {
    expect(deckItems('month:2025-05', lib, now).map((i) => i.id)).toEqual(['d', 'e']);
  });

  test('on this day only includes earlier years', () => {
    expect(deckItems('onthisday', lib, now).map((i) => i.id)).toEqual(['c', 'b']);
  });

  test('recents covers the last 30 days, newest first', () => {
    const r = deckItems('recents', [...lib, item({ id: 'old', created: now - 40 * day })], now);
    expect(r.map((i) => i.id)).toEqual(['a', 'e']);
  });

  test('random filters', () => {
    expect(deckItems('random:screenshots', lib, now).map((i) => i.id)).toEqual(['d']);
    expect(deckItems('random:videos', lib, now).map((i) => i.id)).toEqual(['c']);
    expect(deckItems('random:photos', lib, now).map((i) => i.id).sort()).toEqual(['a', 'b', 'e']);
    expect(deckItems('random:live', lib, now).map((i) => i.id)).toEqual(['e']);
  });

  test('sessions skip reviewed items and respect size', () => {
    const s = buildSession('random:any', lib, { a: 'keep', b: 'trash' }, 2, () => 0.3, now);
    expect(s).toHaveLength(2);
    for (const i of s) expect(['c', 'd', 'e']).toContain(i.id);
    expect(buildSession('month:2025-05', lib, { d: 'keep', e: 'fav' }, 20, Math.random, now)).toEqual([]);
  });

  test('shuffle keeps every element', () => {
    const arr = Array.from({ length: 50 }, (_, i) => i);
    const s = shuffle(arr);
    expect(s.slice().sort((x, y) => x - y)).toEqual(arr);
    expect(arr[0]).toBe(0);
  });

  test('progress and months list', () => {
    expect(deckProgress('month:2025-05', lib, { d: 'keep' }, now)).toEqual({ total: 2, done: 1 });
    const months = monthsList(lib, { d: 'keep', e: 'trash' });
    expect(months.map((m) => m.key)).toEqual(['2025-06', '2025-05', '2024-06', '2023-06']);
    expect(months[1]).toEqual({ key: '2025-05', total: 2, done: 2 });
  });

  test('next deck skips finished months', () => {
    const months = [
      { key: '2025-06', total: 3, done: 3 },
      { key: '2025-05', total: 2, done: 1 },
      { key: '2025-04', total: 2, done: 0 },
    ];
    expect(nextDeckKey('', months)).toBe('month:2025-05');
    expect(nextDeckKey('month:2025-05', months)).toBe('month:2025-04');
    expect(nextDeckKey('', months.map((m) => ({ ...m, done: m.total })))).toBeNull();
  });

  test('titles', () => {
    expect(deckTitle('month:2025-05')).toBeTruthy();
    expect(deckTitle('random:any')).toBeTruthy();
  });
});
