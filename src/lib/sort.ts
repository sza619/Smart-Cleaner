import type { SortKey } from './types';

export const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'largest', label: 'Largest' },
  { key: 'smallest', label: 'Smallest' },
  { key: 'newest', label: 'Newest' },
  { key: 'oldest', label: 'Oldest' },
];

/**
 * Returns a sorted copy of `list`. Ties are broken by date (newest first) and then by
 * the original order, so the result is stable.
 */
export function sortBy<T>(list: readonly T[], key: SortKey, size: (x: T) => number, date: (x: T) => number): T[] {
  const indexed = list.map((x, i) => ({ x, i, s: size(x), d: date(x) }));
  indexed.sort((a, b) => {
    let r = 0;
    if (key === 'largest') r = b.s - a.s;
    else if (key === 'smallest') r = a.s - b.s;
    else if (key === 'newest') r = b.d - a.d;
    else r = a.d - b.d;
    if (r === 0 && (key === 'largest' || key === 'smallest')) r = b.d - a.d;
    return r || a.i - b.i;
  });
  return indexed.map((e) => e.x);
}
