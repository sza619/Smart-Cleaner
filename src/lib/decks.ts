import { monthKey, monthLabelLong, monthLabelShort, parseMonthKey } from './format';
import type { Decision, LibItem } from './types';

export type RandomFilter = 'any' | 'photos' | 'videos' | 'screenshots' | 'live';

export const RANDOM_FILTERS: { key: RandomFilter; label: string }[] = [
  { key: 'any', label: 'Anything' },
  { key: 'photos', label: 'Photos' },
  { key: 'videos', label: 'Videos' },
  { key: 'screenshots', label: 'Screenshots' },
  { key: 'live', label: 'Live photos' },
];

const DAY = 86400000;

export function isReviewed(id: string, decisions: Record<string, Decision>): boolean {
  return decisions[id] !== undefined;
}

function matchesFilter(item: LibItem, f: RandomFilter): boolean {
  switch (f) {
    case 'photos':
      return item.kind === 'photo' && !item.screenshot;
    case 'videos':
      return item.kind === 'video';
    case 'screenshots':
      return item.screenshot;
    case 'live':
      return item.live;
    default:
      return true;
  }
}

export function isValidDeckKey(key: string): boolean {
  if (key === 'onthisday' || key === 'recents' || key === 'screenshots' || key === 'videos') return true;
  if (key.startsWith('month:')) return parseMonthKey(key.slice(6)) !== null;
  if (key.startsWith('random:')) return RANDOM_FILTERS.some((f) => f.key === key.slice(7));
  return false;
}

/** All library items that belong to a deck, in the order they should be shown. */
export function deckItems(key: string, items: LibItem[], now = Date.now()): LibItem[] {
  if (key.startsWith('month:')) {
    const mk = key.slice(6);
    return items.filter((i) => monthKey(i.created) === mk).sort((a, b) => a.created - b.created);
  }
  if (key.startsWith('random:')) {
    const f = key.slice(7) as RandomFilter;
    return items.filter((i) => matchesFilter(i, f));
  }
  switch (key) {
    case 'onthisday': {
      const d = new Date(now);
      const m = d.getMonth();
      const day = d.getDate();
      const y = d.getFullYear();
      return items
        .filter((i) => {
          const c = new Date(i.created);
          return c.getMonth() === m && c.getDate() === day && c.getFullYear() < y;
        })
        .sort((a, b) => a.created - b.created);
    }
    case 'recents':
      return items.filter((i) => i.created >= now - 30 * DAY).sort((a, b) => b.created - a.created);
    case 'screenshots':
      return items.filter((i) => i.screenshot).sort((a, b) => a.created - b.created);
    case 'videos':
      return items.filter((i) => i.kind === 'video').sort((a, b) => a.created - b.created);
    default:
      return [];
  }
}

export function deckProgress(
  key: string,
  items: LibItem[],
  decisions: Record<string, Decision>,
  now = Date.now()
): { total: number; done: number } {
  const all = deckItems(key, items, now);
  let done = 0;
  for (const i of all) if (isReviewed(i.id, decisions)) done++;
  return { total: all.length, done };
}

export function shuffle<T>(arr: T[], rng: () => number = Math.random): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = a[i];
    a[i] = a[j];
    a[j] = t;
  }
  return a;
}

/** The items for one swipe session: unreviewed deck items, at most `size`. */
export function buildSession(
  key: string,
  items: LibItem[],
  decisions: Record<string, Decision>,
  size: number,
  rng: () => number = Math.random,
  now = Date.now()
): LibItem[] {
  const pending = deckItems(key, items, now).filter((i) => !isReviewed(i.id, decisions));
  const ordered = key.startsWith('random:') ? shuffle(pending, rng) : pending;
  return ordered.slice(0, Math.max(1, size));
}

export type MonthEntry = { key: string; total: number; done: number };

/** Months that have media, newest first. */
export function monthsList(items: LibItem[], decisions: Record<string, Decision>): MonthEntry[] {
  const map = new Map<string, MonthEntry>();
  for (const i of items) {
    const k = monthKey(i.created);
    let e = map.get(k);
    if (!e) {
      e = { key: k, total: 0, done: 0 };
      map.set(k, e);
    }
    e.total++;
    if (isReviewed(i.id, decisions)) e.done++;
  }
  return Array.from(map.values()).sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
}

export function deckTitle(key: string, long = false): string {
  if (key.startsWith('month:')) {
    const mk = key.slice(6);
    return long ? monthLabelLong(mk) : monthLabelShort(mk);
  }
  if (key.startsWith('random:')) {
    const f = RANDOM_FILTERS.find((x) => x.key === key.slice(7));
    return f && f.key !== 'any' ? `Random · ${f.label}` : 'Random';
  }
  switch (key) {
    case 'onthisday':
      return 'On this day';
    case 'recents':
      return 'Recents';
    case 'screenshots':
      return 'Screenshots';
    case 'videos':
      return 'Videos';
    default:
      return 'Deck';
  }
}

/**
 * The deck to suggest after finishing `current`: the next older month with unreviewed items,
 * wrapping to the newest. Returns null when everything has been reviewed.
 */
export function nextDeckKey(current: string, months: MonthEntry[]): string | null {
  const pending = months.filter((m) => m.done < m.total);
  if (pending.length === 0) return null;
  if (current.startsWith('month:')) {
    const mk = current.slice(6);
    const older = pending.find((m) => m.key < mk);
    if (older) return `month:${older.key}`;
  }
  const other = pending.find((m) => `month:${m.key}` !== current);
  return other ? `month:${other.key}` : null;
}
