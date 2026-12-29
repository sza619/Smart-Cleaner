import { monthKey, monthLabelLong } from './format';
import type { LibItem } from './types';

/** A month heading, or one line of thumbnails. `start` is the index of its first item. */
export type GalleryRow =
  | { type: 'month'; key: string; label: string; start: number; count: number }
  | { type: 'items'; key: string; start: number; items: LibItem[] };

export type GalleryLayout = {
  rows: GalleryRow[];
  /** Top of each row in points, plus the total height as the last entry. */
  offsets: number[];
  /** Indexes of month rows (they stick to the top while scrolling). */
  sticky: number[];
};

export const MONTH_HEIGHT = 48;

/** Lays out items (newest first) as months of `cols` thumbnails per line. */
export function layoutGallery(items: LibItem[], cols: number, cell: number, gap: number): GalleryLayout {
  const rows: GalleryRow[] = [];
  const offsets: number[] = [];
  const sticky: number[] = [];
  let y = 0;
  let i = 0;
  while (i < items.length) {
    const month = monthKey(items[i].created);
    let end = i + 1;
    while (end < items.length && monthKey(items[end].created) === month) end++;
    sticky.push(rows.length);
    rows.push({ type: 'month', key: `m${month}-${i}`, label: monthLabelLong(month), start: i, count: end - i });
    offsets.push(y);
    y += MONTH_HEIGHT;
    for (let s = i; s < end; s += cols) {
      const line = items.slice(s, Math.min(end, s + cols));
      rows.push({ type: 'items', key: line[0].id, start: s, items: line });
      offsets.push(y);
      y += cell + gap;
    }
    i = end;
  }
  offsets.push(y);
  return { rows, offsets, sticky };
}

/** Index of the item at a point in the content, or null over a heading or an empty cell. */
export function itemAt(l: GalleryLayout, x: number, y: number, cols: number, cell: number, gap: number): number | null {
  if (!l.rows.length || y < 0 || y >= l.offsets[l.rows.length]) return null;
  let lo = 0;
  let hi = l.rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (l.offsets[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  const row = l.rows[lo];
  if (row.type === 'month') return null;
  const col = Math.max(0, Math.min(cols - 1, Math.floor(x / (cell + gap))));
  return row.start + Math.min(col, row.items.length - 1);
}
