import { describe, expect, test } from '@jest/globals';

import { levelInfo, liveStreak, touchStreak, xpToNext } from '../gamification';

describe('levels', () => {
  test('level costs grow linearly', () => {
    expect(xpToNext(1)).toBe(100);
    expect(xpToNext(2)).toBe(175);
  });
  test('levelInfo', () => {
    expect(levelInfo(0)).toMatchObject({ level: 1, into: 0, needed: 100 });
    expect(levelInfo(99).level).toBe(1);
    expect(levelInfo(100)).toMatchObject({ level: 2, into: 0, needed: 175 });
    expect(levelInfo(274)).toMatchObject({ level: 2, into: 174 });
    expect(levelInfo(275).level).toBe(3);
    expect(levelInfo(-50).level).toBe(1);
    expect(levelInfo(1e12).level).toBeLessThanOrEqual(500);
  });
});

describe('streaks', () => {
  const base = { streak: 0, bestStreak: 0, lastActiveDay: '' };
  test('starts, continues, and breaks', () => {
    const d1 = touchStreak(base, '2025-03-01');
    expect(d1).toEqual({ streak: 1, bestStreak: 1, lastActiveDay: '2025-03-01' });
    const same = touchStreak(d1, '2025-03-01');
    expect(same.streak).toBe(1);
    const d2 = touchStreak(d1, '2025-03-02');
    expect(d2.streak).toBe(2);
    const gap = touchStreak(d2, '2025-03-05');
    expect(gap).toEqual({ streak: 1, bestStreak: 2, lastActiveDay: '2025-03-05' });
  });
  test('liveStreak shows 0 once a day is missed', () => {
    const s = { streak: 4, lastActiveDay: '2025-03-02' };
    expect(liveStreak(s, '2025-03-02')).toBe(4);
    expect(liveStreak(s, '2025-03-03')).toBe(4);
    expect(liveStreak(s, '2025-03-04')).toBe(0);
    expect(liveStreak({ streak: 0, lastActiveDay: '' }, '2025-03-04')).toBe(0);
  });
});
