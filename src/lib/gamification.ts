import { daysBetween } from './format';
import type { Decision, Stats } from './types';

export const XP = {
  keep: 2,
  trash: 4,
  fav: 3,
  sessionComplete: 25,
  deckComplete: 50,
  dailyQuest: 100,
  groupCleaned: 3,
  /** Per item moved to the trash from a cleanup tool. */
  bulkTrash: 1,
  compress: 15,
  /** Per MB freed when the trash is emptied, capped per emptying. */
  perMbFreed: 1,
  freedCap: 300,
} as const;

export const DAILY_QUEST_TARGET = 50;

export function xpForDecision(d: Decision): number {
  return XP[d];
}

/** XP needed to go from `level` to `level + 1`. */
export function xpToNext(level: number): number {
  return 100 + 75 * (level - 1);
}

export type LevelInfo = {
  level: number;
  /** XP earned inside the current level. */
  into: number;
  /** XP required to finish the current level. */
  needed: number;
  progress: number;
  title: string;
};

const TITLES: [number, string][] = [
  [1, 'Newcomer'],
  [3, 'Tidy-upper'],
  [5, 'Organizer'],
  [7, 'Declutterer'],
  [10, 'Space Saver'],
  [15, 'Minimalist'],
  [20, 'Storage Sage'],
  [30, 'Zen Master'],
];

export function levelTitle(level: number): string {
  let t = TITLES[0][1];
  for (const [min, name] of TITLES) if (level >= min) t = name;
  return t;
}

export function levelInfo(totalXp: number): LevelInfo {
  let xp = Math.max(0, Math.floor(totalXp));
  let level = 1;
  // Bounded loop: level 200 needs ~1.5M XP.
  while (level < 500 && xp >= xpToNext(level)) {
    xp -= xpToNext(level);
    level++;
  }
  const needed = xpToNext(level);
  return { level, into: xp, needed, progress: needed > 0 ? xp / needed : 0, title: levelTitle(level) };
}

/** Updates the streak for activity on `today` (a day key). Returns the changed fields. */
export function touchStreak(
  stats: Pick<Stats, 'streak' | 'bestStreak' | 'lastActiveDay'>,
  today: string
): Pick<Stats, 'streak' | 'bestStreak' | 'lastActiveDay'> {
  const last = stats.lastActiveDay;
  let streak = stats.streak;
  if (last === today) {
    streak = Math.max(1, streak);
  } else if (last && daysBetween(last, today) === 1) {
    streak = streak + 1;
  } else {
    streak = 1;
  }
  return { streak, bestStreak: Math.max(stats.bestStreak, streak), lastActiveDay: today };
}

/** The streak as it should be displayed today: a streak whose last day is older than yesterday is broken. */
export function liveStreak(stats: Pick<Stats, 'streak' | 'lastActiveDay'>, today: string): number {
  if (!stats.lastActiveDay) return 0;
  const gap = daysBetween(stats.lastActiveDay, today);
  return gap <= 1 && gap >= 0 ? stats.streak : 0;
}

export function todayReviewed(stats: Pick<Stats, 'todayKey' | 'todayReviewed'>, today: string): number {
  return stats.todayKey === today ? stats.todayReviewed : 0;
}

export type BadgeDef = {
  id: string;
  title: string;
  description: string;
  icon: 'spark' | 'eye' | 'trash' | 'flame' | 'trophy' | 'star' | 'layers' | 'phone' | 'disk' | 'crown' | 'compress';
  test: (s: Stats) => boolean;
};

export const BADGES: BadgeDef[] = [
  { id: 'first_swipe', title: 'First Swipe', description: 'Review your first item', icon: 'spark', test: (s) => s.reviewed >= 1 },
  { id: 'reviewer_100', title: 'Sharp Eye', description: 'Review 100 items', icon: 'eye', test: (s) => s.reviewed >= 100 },
  { id: 'reviewer_1000', title: 'Thousand Glances', description: 'Review 1,000 items', icon: 'eye', test: (s) => s.reviewed >= 1000 },
  { id: 'trash_100', title: 'Clutter Crusher', description: 'Send 100 items to the trash', icon: 'trash', test: (s) => s.trashed >= 100 },
  { id: 'first_empty', title: 'Fresh Start', description: 'Empty the trash for the first time', icon: 'disk', test: (s) => s.deleted >= 1 },
  { id: 'freed_100mb', title: 'Breathing Room', description: 'Free up 100 MB', icon: 'disk', test: (s) => s.bytesFreed >= 100e6 },
  { id: 'freed_1gb', title: 'Gigabyte Gone', description: 'Free up 1 GB', icon: 'crown', test: (s) => s.bytesFreed >= 1e9 },
  { id: 'freed_10gb', title: 'Storage Hero', description: 'Free up 10 GB', icon: 'crown', test: (s) => s.bytesFreed >= 10e9 },
  { id: 'streak_3', title: 'On a Roll', description: 'Keep a 3-day streak', icon: 'flame', test: (s) => s.bestStreak >= 3 },
  { id: 'streak_7', title: 'Week Warrior', description: 'Keep a 7-day streak', icon: 'flame', test: (s) => s.bestStreak >= 7 },
  { id: 'streak_30', title: 'Unstoppable', description: 'Keep a 30-day streak', icon: 'flame', test: (s) => s.bestStreak >= 30 },
  { id: 'deck_1', title: 'Deck Master', description: 'Finish a whole deck', icon: 'trophy', test: (s) => s.decksCompleted >= 1 },
  { id: 'deck_10', title: 'Archivist', description: 'Finish 10 decks', icon: 'trophy', test: (s) => s.decksCompleted >= 10 },
  { id: 'fav_10', title: 'Curator', description: 'Favorite 10 items', icon: 'star', test: (s) => s.favorited >= 10 },
  { id: 'groups_10', title: 'Twin Spotter', description: 'Clean up 10 duplicate or similar groups', icon: 'layers', test: (s) => s.groupsCleaned >= 10 },
  { id: 'shots_50', title: 'Screenshot Slayer', description: 'Clear 50 screenshots', icon: 'phone', test: (s) => s.screenshotsCleared >= 50 },
  { id: 'compress_1', title: 'Squeezer', description: 'Compress a photo', icon: 'compress', test: (s) => s.compressed >= 1 },
];

/** Badge ids newly earned by `stats` that are not in `owned`. */
export function newBadges(stats: Stats, owned: Record<string, number>): string[] {
  return BADGES.filter((b) => !owned[b.id] && b.test(stats)).map((b) => b.id);
}

/** Drops badges whose goal `stats` no longer meets (for example after restoring from the trash). */
export function keepEarnedBadges(owned: Record<string, number>, stats: Stats): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, at] of Object.entries(owned)) {
    const def = badgeById(id);
    if (def && def.test(stats)) out[id] = at;
  }
  return out;
}

export function badgeById(id: string): BadgeDef | undefined {
  return BADGES.find((b) => b.id === id);
}

export function xpForFreedBytes(bytes: number): number {
  return Math.min(XP.freedCap, Math.round((bytes / 1e6) * XP.perMbFreed));
}
