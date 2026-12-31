import { dayKey } from './format';
import {
  DAILY_QUEST_TARGET,
  XP,
  badgeById,
  keepEarnedBadges,
  levelInfo,
  newBadges,
  touchStreak,
  xpForDecision,
  xpForFreedBytes,
} from './gamification';
import type { Decision, HistoryEntry, HistoryKind, PersistedState, Settings, SortKey, Stats, TrashEntry } from './types';

/**
 * Pure state transitions for the persisted app state. Every function returns a new
 * state object (never mutates its input) plus any celebrations to show the user.
 */

export type Celebration = {
  key: string;
  kind: 'badge' | 'quest' | 'level';
  title: string;
  subtitle: string;
};

export const DEFAULT_SETTINGS: Settings = { theme: 'system', sessionSize: 20, haptics: true, videoMuted: true, sorts: {}, appsOptIn: false, filesOptIn: false, compressLevel: 'medium', compressBest: false, reminders: true, autoEmptyTrash: false, batteryHintSeen: false };

const SORT_KEYS = new Set(['largest', 'smallest', 'newest', 'oldest']);

export const EMPTY_STATS: Stats = {
  xp: 0,
  reviewed: 0,
  kept: 0,
  trashed: 0,
  favorited: 0,
  deleted: 0,
  bytesFreed: 0,
  sessions: 0,
  decksCompleted: 0,
  screenshotsCleared: 0,
  groupsCleaned: 0,
  compressed: 0,
  streak: 0,
  bestStreak: 0,
  lastActiveDay: null,
  todayKey: null,
  todayReviewed: 0,
  questClaimedDay: null,
};

export function initialState(): PersistedState {
  return {
    version: 1,
    decisions: {},
    trash: [],
    stats: { ...EMPTY_STATS },
    badges: {},
    settings: { ...DEFAULT_SETTINGS, sorts: {} },
    completedDecks: [],
    onboarded: false,
    compressedOutputs: [],
    history: [],
  };
}

const HISTORY_KINDS = new Set(['deleted', 'compressed', 'files', 'apps']);
export const MAX_HISTORY = 1500;

/** Adds to the cleanup history; everything of one kind on one day is a single entry. */
export function addHistory(history: HistoryEntry[], kind: HistoryKind, count: number, bytes: number, now = Date.now()): HistoryEntry[] {
  if (count <= 0) return history;
  const day = dayKey(now);
  const at = history.findIndex((h) => h.day === day && h.kind === kind);
  if (at >= 0) {
    const next = [...history];
    next[at] = { ...next[at], count: next[at].count + count, bytes: next[at].bytes + Math.max(0, bytes) };
    return next;
  }
  return [...history, { day, kind, count, bytes: Math.max(0, bytes) }].slice(-MAX_HISTORY);
}

/**
 * Space freed in the month `now` falls in. Compression isn't counted on its own: its saving is
 * only real once the originals are deleted, and that is recorded then.
 */
export function freedThisMonth(history: HistoryEntry[], now = Date.now()): number {
  const month = dayKey(now).slice(0, 7);
  return history.reduce((a, h) => a + (h.kind !== 'compressed' && h.day.startsWith(month) ? h.bytes : 0), 0);
}

/** At most this many compressed outputs are remembered (oldest are dropped). */
export const MAX_COMPRESSED_OUTPUTS = 20000;

/** Accepts anything read from disk and returns a valid state, filling in defaults. */
export function sanitizeState(raw: unknown): PersistedState {
  const base = initialState();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<PersistedState>;
  const decisions: Record<string, Decision> = {};
  if (r.decisions && typeof r.decisions === 'object') {
    for (const [k, v] of Object.entries(r.decisions)) {
      if (v === 'keep' || v === 'trash' || v === 'fav') decisions[k] = v;
    }
  }
  const seen = new Set<string>();
  const trash: TrashEntry[] = [];
  if (Array.isArray(r.trash)) {
    for (const t of r.trash) {
      if (t && typeof t.id === 'string' && !seen.has(t.id)) {
        seen.add(t.id);
        const entry: TrashEntry = {
          id: t.id,
          bytes: Number.isFinite(t.bytes) ? Math.max(0, t.bytes) : 0,
          addedAt: Number.isFinite(t.addedAt) ? t.addedAt : Date.now(),
        };
        if (typeof t.xp === 'number' && Number.isFinite(t.xp)) entry.xp = Math.max(0, t.xp);
        if (typeof t.groups === 'number' && Number.isFinite(t.groups)) entry.groups = Math.max(0, t.groups);
        if (t.swiped === true) entry.swiped = true;
        if (typeof t.copyBytes === 'number' && t.copyBytes > 0) entry.copyBytes = t.copyBytes;
        trash.push(entry);
      }
    }
  }
  const stats: Stats = { ...EMPTY_STATS };
  if (r.stats && typeof r.stats === 'object') {
    for (const key of Object.keys(EMPTY_STATS) as (keyof Stats)[]) {
      const v = (r.stats as Stats)[key];
      if (typeof EMPTY_STATS[key] === 'number' && typeof v === 'number' && Number.isFinite(v)) {
        (stats as Record<string, unknown>)[key] = Math.max(0, v);
      } else if (EMPTY_STATS[key] === null && (typeof v === 'string' || v === null)) {
        (stats as Record<string, unknown>)[key] = v;
      }
    }
  }
  const s = r.settings ?? DEFAULT_SETTINGS;
  const settings: Settings = {
    theme: s.theme === 'light' || s.theme === 'dark' || s.theme === 'system' ? s.theme : 'system',
    sessionSize: [10, 20, 30, 50].includes(s.sessionSize) ? s.sessionSize : 20,
    haptics: typeof s.haptics === 'boolean' ? s.haptics : true,
    videoMuted: typeof s.videoMuted === 'boolean' ? s.videoMuted : true,
    sorts: {},
    appsOptIn: s.appsOptIn === true,
    filesOptIn: s.filesOptIn === true,
    compressLevel: s.compressLevel === 'low' || s.compressLevel === 'high' ? s.compressLevel : 'medium',
    compressBest: s.compressBest === true,
    reminders: s.reminders !== false,
    autoEmptyTrash: s.autoEmptyTrash === true,
    batteryHintSeen: s.batteryHintSeen === true,
  };
  if (s.sorts && typeof s.sorts === 'object') {
    for (const [k, v] of Object.entries(s.sorts)) if (typeof v === 'string' && SORT_KEYS.has(v)) settings.sorts[k] = v as SortKey;
  }
  const badges: Record<string, number> = {};
  if (r.badges && typeof r.badges === 'object') {
    for (const [k, v] of Object.entries(r.badges)) if (typeof v === 'number' && badgeById(k)) badges[k] = v;
  }
  return {
    version: 1,
    decisions,
    trash,
    stats,
    badges,
    settings,
    completedDecks: Array.isArray(r.completedDecks) ? r.completedDecks.filter((x) => typeof x === 'string') : [],
    onboarded: r.onboarded === true,
    compressedOutputs: Array.isArray(r.compressedOutputs)
      ? r.compressedOutputs.filter((x) => typeof x === 'string').slice(-MAX_COMPRESSED_OUTPUTS)
      : [],
    history: Array.isArray(r.history)
      ? r.history
          .filter((h) => h && typeof h.day === 'string' && HISTORY_KINDS.has(h.kind) && Number.isFinite(h.count) && Number.isFinite(h.bytes))
          .slice(-MAX_HISTORY)
      : [],
  };
}

type Result = { state: PersistedState; celebrations: Celebration[] };

/** Awards badges and detects level-ups between `before` and `after`. */
function finalize(before: PersistedState, after: PersistedState, extra: Celebration[] = []): Result {
  const celebrations = [...extra];
  const earned = newBadges(after.stats, after.badges);
  let state = after;
  if (earned.length) {
    const now = Date.now();
    const badges = { ...after.badges };
    for (const id of earned) {
      badges[id] = now;
      const def = badgeById(id)!;
      celebrations.push({ key: `badge:${id}`, kind: 'badge', title: `Badge unlocked · ${def.title}`, subtitle: def.description });
    }
    state = { ...state, badges };
  }
  const l0 = levelInfo(before.stats.xp).level;
  const l1 = levelInfo(state.stats.xp);
  if (l1.level > l0) {
    celebrations.push({ key: `level:${l1.level}`, kind: 'level', title: `Level ${l1.level} reached`, subtitle: l1.title });
  }
  return { state, celebrations };
}

function countKey(d: Decision): 'kept' | 'trashed' | 'favorited' {
  return d === 'keep' ? 'kept' : d === 'trash' ? 'trashed' : 'favorited';
}

/** Records a swipe decision for an item that has not been decided yet. */
export function applyDecision(
  prev: PersistedState,
  id: string,
  decision: Decision,
  bytes: number,
  now = Date.now()
): Result {
  if (prev.decisions[id] !== undefined) return { state: prev, celebrations: [] };
  const today = dayKey(now);
  const s = prev.stats;
  const todayCount = (s.todayKey === today ? s.todayReviewed : 0) + 1;
  const stats: Stats = {
    ...s,
    ...touchStreak(s, today),
    reviewed: s.reviewed + 1,
    [countKey(decision)]: s[countKey(decision)] + 1,
    xp: s.xp + xpForDecision(decision),
    todayKey: today,
    todayReviewed: todayCount,
  };
  const extra: Celebration[] = [];
  if (todayCount >= DAILY_QUEST_TARGET && s.questClaimedDay !== today) {
    stats.xp += XP.dailyQuest;
    stats.questClaimedDay = today;
    extra.push({ key: `quest:${today}`, kind: 'quest', title: 'Daily quest complete', subtitle: `+${XP.dailyQuest} XP` });
  }
  const trash =
    decision === 'trash' && !prev.trash.some((t) => t.id === id)
      ? [...prev.trash, { id, bytes, addedAt: now, swiped: true }]
      : prev.trash;
  const next: PersistedState = { ...prev, stats, trash, decisions: { ...prev.decisions, [id]: decision } };
  return finalize(prev, next, extra);
}

/** Reverts a decision made with applyDecision (used by Undo). */
export function revertDecision(prev: PersistedState, id: string, now = Date.now()): PersistedState {
  const decision = prev.decisions[id];
  if (decision === undefined) return prev;
  const today = dayKey(now);
  const s = prev.stats;
  const k = countKey(decision);
  const stats: Stats = {
    ...s,
    reviewed: Math.max(0, s.reviewed - 1),
    [k]: Math.max(0, s[k] - 1),
    xp: Math.max(0, s.xp - xpForDecision(decision)),
    todayReviewed: s.todayKey === today ? Math.max(0, s.todayReviewed - 1) : s.todayReviewed,
  };
  const decisions = { ...prev.decisions };
  delete decisions[id];
  return { ...prev, stats, decisions, trash: prev.trash.filter((t) => t.id !== id) };
}

/** Puts items in the trash from a review screen (duplicates, similar, screenshots, videos). */
export function applyBulkTrash(
  prev: PersistedState,
  entries: { id: string; bytes: number; copyBytes?: number }[],
  groupsCleaned: number,
  now = Date.now()
): Result {
  const inTrash = new Set(prev.trash.map((t) => t.id));
  const fresh = entries.filter((e) => !inTrash.has(e.id));
  if (fresh.length === 0 && groupsCleaned === 0) return { state: prev, celebrations: [] };
  const decisions = { ...prev.decisions };
  const s = prev.stats;
  let kept = s.kept;
  let favorited = s.favorited;
  for (const e of fresh) {
    const was = decisions[e.id];
    if (was === 'keep') kept = Math.max(0, kept - 1);
    if (was === 'fav') favorited = Math.max(0, favorited - 1);
    decisions[e.id] = 'trash';
  }
  const stats: Stats = {
    ...s,
    ...touchStreak(s, dayKey(now)),
    kept,
    favorited,
    trashed: s.trashed + fresh.length,
    groupsCleaned: s.groupsCleaned + groupsCleaned,
    xp: s.xp + fresh.length * XP.bulkTrash + groupsCleaned * XP.groupCleaned,
  };
  // Each entry remembers its share of the XP and cleaned groups, so restoring it takes them back.
  const share = fresh.length ? 1 / fresh.length : 0;
  const trash = [
    ...prev.trash,
    ...fresh.map((e) => ({
      id: e.id,
      bytes: e.bytes,
      addedAt: now,
      xp: 1 + groupsCleaned * XP.groupCleaned * share,
      groups: groupsCleaned * share,
      ...(e.copyBytes ? { copyBytes: e.copyBytes } : null),
    })),
  ];
  return finalize(prev, { ...prev, stats, trash, decisions });
}

/**
 * Marks photos of a reviewed set as settled: kept on purpose, or already small enough. Their set
 * isn't offered again. No XP and no history: nothing was cleaned.
 */
export function applySettled(prev: PersistedState, ids: string[]): PersistedState {
  const known = new Set(prev.compressedOutputs);
  const fresh = ids.filter((id) => !known.has(id));
  if (!fresh.length) return prev;
  return { ...prev, compressedOutputs: [...prev.compressedOutputs, ...fresh].slice(-MAX_COMPRESSED_OUTPUTS) };
}

/** Items stay in the trash this long before they count as expired. */
export const TRASH_KEEP_MS = 30 * 86400000;

/** Trash entries that have been there for 30 days or more. */
export function expiredTrash(trash: PersistedState['trash'], now = Date.now()): PersistedState['trash'] {
  return trash.filter((t) => now - t.addedAt >= TRASH_KEEP_MS);
}

/**
 * Remembers photos created by compression, and counts them for XP and badges. Ids already known
 * are ignored, so results read twice (after a crash) are only counted once.
 */
export function applyCompressedOutputs(prev: PersistedState, ids: string[], savedBytes = 0, now = Date.now()): Result {
  const known = new Set(prev.compressedOutputs);
  const newIds = ids.filter((id) => !known.has(id));
  if (newIds.length === 0) return { state: prev, celebrations: [] };
  let r: Result = { state: prev, celebrations: [] };
  const celebrations: Celebration[] = [];
  for (let i = 0; i < newIds.length; i++) {
    r = applyCompressed(r.state);
    celebrations.push(...r.celebrations);
  }
  const outputs = [...r.state.compressedOutputs, ...newIds].slice(-MAX_COMPRESSED_OUTPUTS);
  const history = addHistory(prev.history, 'compressed', newIds.length, savedBytes, now);
  return { state: { ...r.state, compressedOutputs: outputs, history }, celebrations };
}

/**
 * Takes items back out of the trash; they count as kept so they do not show up again.
 * The XP, trash count and cleaned groups they earned are taken back, and badges whose goal is
 * no longer met are removed, so trashing and restoring can't be used to farm levels.
 */
export function applyRestore(prev: PersistedState, ids: string[]): PersistedState {
  const set = new Set(ids);
  const restored = prev.trash.filter((t) => set.has(t.id));
  const decisions = { ...prev.decisions };
  for (const id of ids) decisions[id] = 'keep';
  const s = prev.stats;
  let xp = 0;
  let groups = 0;
  let swiped = 0;
  for (const t of restored) {
    if (t.swiped) {
      // A swipe still counts as reviewed: it becomes a keep instead of a trash.
      xp += XP.trash - XP.keep;
      swiped++;
    } else {
      xp += t.xp ?? XP.bulkTrash;
      groups += t.groups ?? 0;
    }
  }
  const stats: Stats = {
    ...s,
    xp: Math.max(0, Math.round(s.xp - xp)),
    trashed: Math.max(0, s.trashed - restored.length),
    kept: s.kept + swiped,
    groupsCleaned: Math.max(0, Math.round(s.groupsCleaned - groups)),
  };
  return { ...prev, stats, decisions, trash: prev.trash.filter((t) => !set.has(t.id)), badges: keepEarnedBadges(prev.badges, stats) };
}

/** Records items that were really deleted from the device. */
export function applyDeleted(
  prev: PersistedState,
  deleted: { id: string; bytes: number; screenshot: boolean }[],
  now = Date.now()
): Result & { xp: number; bytes: number } {
  const set = new Set(deleted.map((d) => d.id));
  const bytes = deleted.reduce((a, d) => a + d.bytes, 0);
  const xp = xpForFreedBytes(bytes);
  const decisions = { ...prev.decisions };
  for (const id of set) delete decisions[id];
  const s = prev.stats;
  const stats: Stats = {
    ...s,
    ...touchStreak(s, dayKey(now)),
    deleted: s.deleted + deleted.length,
    bytesFreed: s.bytesFreed + bytes,
    screenshotsCleared: s.screenshotsCleared + deleted.filter((d) => d.screenshot).length,
    xp: s.xp + xp,
  };
  const history = addHistory(prev.history, 'deleted', deleted.length, bytes, now);
  const next = { ...prev, stats, decisions, history, trash: prev.trash.filter((t) => !set.has(t.id)) };
  return { ...finalize(prev, next), xp, bytes };
}

/** Rewards for finishing a swipe session, and for finishing a whole deck the first time. */
export function applySessionComplete(
  prev: PersistedState,
  deckKey: string,
  deckFinished: boolean
): Result & { bonus: number; deckFirstFinish: boolean } {
  const deckFirstFinish = deckFinished && !prev.completedDecks.includes(deckKey);
  const bonus = XP.sessionComplete + (deckFirstFinish ? XP.deckComplete : 0);
  const s = prev.stats;
  const stats: Stats = {
    ...s,
    sessions: s.sessions + 1,
    decksCompleted: s.decksCompleted + (deckFirstFinish ? 1 : 0),
    xp: s.xp + bonus,
  };
  const completedDecks = deckFirstFinish ? [...prev.completedDecks, deckKey] : prev.completedDecks;
  return { ...finalize(prev, { ...prev, stats, completedDecks }), bonus, deckFirstFinish };
}

export function applyCompressed(prev: PersistedState): Result {
  const s = prev.stats;
  return finalize(prev, { ...prev, stats: { ...s, compressed: s.compressed + 1, xp: s.xp + XP.compress } });
}

/** Clears progress but keeps settings and anything still waiting in the trash. */
export function applyReset(prev: PersistedState): PersistedState {
  const base = initialState();
  const decisions: Record<string, Decision> = {};
  for (const t of prev.trash) decisions[t.id] = 'trash';
  return { ...base, settings: prev.settings, onboarded: prev.onboarded, trash: prev.trash, decisions, compressedOutputs: prev.compressedOutputs, history: prev.history };
}
