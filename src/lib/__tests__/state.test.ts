import { describe, expect, test } from '@jest/globals';

import { XP } from '../gamification';
import {
  applyBulkTrash,
  applyDecision,
  applyDeleted,
  applyReset,
  applyRestore,
  applySessionComplete,
  initialState,
  revertDecision,
  sanitizeState,
} from '../state';

const now = new Date(2025, 2, 10, 12).getTime();

describe('decisions', () => {
  test('keep, trash and favorite update stats and trash', () => {
    let s = initialState();
    s = applyDecision(s, 'a', 'keep', 100, now).state;
    s = applyDecision(s, 'b', 'trash', 2000, now).state;
    s = applyDecision(s, 'c', 'fav', 300, now).state;
    expect(s.stats).toMatchObject({ reviewed: 3, kept: 1, trashed: 1, favorited: 1, streak: 1 });
    expect(s.stats.xp).toBe(XP.keep + XP.trash + XP.fav);
    expect(s.trash).toEqual([{ id: 'b', bytes: 2000, addedAt: now, swiped: true }]);
    expect(s.decisions).toEqual({ a: 'keep', b: 'trash', c: 'fav' });
  });

  test('a second decision for the same item is ignored', () => {
    const s1 = applyDecision(initialState(), 'a', 'trash', 10, now).state;
    const s2 = applyDecision(s1, 'a', 'keep', 10, now).state;
    expect(s2).toBe(s1);
  });

  test('undo restores the previous counts', () => {
    const s0 = initialState();
    const s1 = applyDecision(s0, 'a', 'trash', 10, now).state;
    const s2 = revertDecision(s1, 'a', now);
    expect(s2.trash).toEqual([]);
    expect(s2.decisions).toEqual({});
    expect(s2.stats).toMatchObject({ reviewed: 0, trashed: 0, xp: 0, todayReviewed: 0 });
  });

  test('first decision earns the first badge and celebrates', () => {
    const r = applyDecision(initialState(), 'a', 'keep', 1, now);
    expect(r.state.badges.first_swipe).toBeGreaterThan(0);
    expect(r.celebrations.some((c) => c.kind === 'badge')).toBe(true);
  });

  test('daily quest pays out once', () => {
    let s = initialState();
    let quests = 0;
    for (let i = 0; i < 60; i++) {
      const r = applyDecision(s, `id${i}`, 'keep', 1, now);
      quests += r.celebrations.filter((c) => c.kind === 'quest').length;
      s = r.state;
    }
    expect(quests).toBe(1);
    expect(s.stats.questClaimedDay).toBeTruthy();
  });
});

describe('bulk trash, restore, delete', () => {
  test('bulk trash skips items already in the trash and fixes counts', () => {
    let s = applyDecision(initialState(), 'a', 'keep', 5, now).state;
    s = applyDecision(s, 'b', 'trash', 5, now).state;
    const r = applyBulkTrash(s, [{ id: 'a', bytes: 5 }, { id: 'b', bytes: 5 }, { id: 'c', bytes: 7 }], 1, now);
    expect(r.state.trash.map((t) => t.id)).toEqual(['b', 'a', 'c']);
    expect(r.state.stats.kept).toBe(0);
    expect(r.state.stats.trashed).toBe(3);
    expect(r.state.stats.groupsCleaned).toBe(1);
  });

  test('restore marks items as kept so they are not shown again', () => {
    const s = applyBulkTrash(initialState(), [{ id: 'x', bytes: 1 }], 0, now).state;
    const r = applyRestore(s, ['x']);
    expect(r.trash).toEqual([]);
    expect(r.decisions.x).toBe('keep');
  });

  test('deleting frees space and earns XP', () => {
    const s = applyBulkTrash(initialState(), [{ id: 'x', bytes: 50e6 }, { id: 'y', bytes: 1e6 }], 0, now).state;
    const r = applyDeleted(s, [{ id: 'x', bytes: 50e6, screenshot: true }], now);
    expect(r.state.trash.map((t) => t.id)).toEqual(['y']);
    expect(r.state.stats.bytesFreed).toBe(50e6);
    expect(r.state.stats.deleted).toBe(1);
    expect(r.state.stats.screenshotsCleared).toBe(1);
    expect(r.xp).toBe(50);
    expect(r.state.badges.first_empty).toBeGreaterThan(0);
  });
});

describe('sessions and reset', () => {
  test('deck bonus is paid only the first time', () => {
    const r1 = applySessionComplete(initialState(), 'month:2025-03', true);
    expect(r1.bonus).toBe(XP.sessionComplete + XP.deckComplete);
    const r2 = applySessionComplete(r1.state, 'month:2025-03', true);
    expect(r2.bonus).toBe(XP.sessionComplete);
    expect(r2.state.stats.decksCompleted).toBe(1);
  });

  test('reset keeps settings and trash', () => {
    let s = applyDecision(initialState(), 'a', 'trash', 5, now).state;
    s = { ...s, settings: { ...s.settings, theme: 'light' } };
    const r = applyReset(s);
    expect(r.stats.xp).toBe(0);
    expect(r.settings.theme).toBe('light');
    expect(r.trash).toHaveLength(1);
    expect(r.decisions).toEqual({ a: 'trash' });
    expect(r.badges).toEqual({});
  });
});

describe('sanitizeState', () => {
  test('survives garbage input', () => {
    expect(sanitizeState(null)).toEqual(initialState());
    expect(sanitizeState('x')).toEqual(initialState());
    const s = sanitizeState({ decisions: { a: 'keep', b: 'bogus' }, trash: [{ id: 'q', bytes: 'x' }, 5], settings: { theme: 'neon', sessionSize: 9999 } });
    expect(s.decisions).toEqual({ a: 'keep' });
    expect(s.settings.theme).toBe('system');
    expect(s.settings.sessionSize).toBeLessThanOrEqual(100);
  });

  test('round-trips a real state', () => {
    const s = applyDecision(initialState(), 'a', 'trash', 5, now).state;
    expect(sanitizeState(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
});
