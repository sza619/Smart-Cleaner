import { describe, expect, test } from '@jest/globals';

import { appTotals, fileTotals, safeItems } from '../cleanup';
import type { AppInfo, SavedFileScan } from '../deviceStorage';
import { itemAt, layoutGallery, MONTH_HEIGHT } from '../galleryRows';
import { addHistory, applyCompressedOutputs, expiredTrash, freedThisMonth, initialState, sanitizeState } from '../state';
import { withoutFiles } from '../useFileScan';
import { item } from './helpers';

const DAY = 86400000;
const NOW = new Date(2026, 5, 15, 12).getTime();

const file = (path: string, o: object = {}) => ({ path, name: path.split('/').pop()!, size: 100, modified: NOW, kind: 'other', downloads: false, ...o });

const scan = {
  files: [
    file('/s/have.apk', { kind: 'apk', installed: true, downloads: true }),
    file('/s/new.apk', { kind: 'apk', downloads: true }),
    file('/s/old.pdf', { downloads: true, modified: NOW - 100 * DAY }),
    file('/s/fresh.pdf', { downloads: true }),
    file('/s/wa.mp4', { chat: 'video', kind: 'video' }),
  ],
  emptyDirs: [{ path: '/s/empty', name: 'empty', modified: 0 }],
  junk: [
    { path: '/s/.thumbnails', type: 'thumbnails', bytes: 50, count: 3, modified: 0 },
    { path: '/s/gone', type: 'leftover', bytes: 70, count: 2, modified: 0 },
  ],
  duplicates: [{ size: 10, copies: ['/s/1', '/s/2', '/s/3'].map((path) => ({ path, modified: 0 })) }],
} as unknown as SavedFileScan;

describe('smart cleanup', () => {
  test('only installed APKs, thumbnail caches and empty folders count as safe', () => {
    const s = safeItems(scan);
    expect(s.installers.map((f) => f.path)).toEqual(['/s/have.apk']);
    expect(s.thumbnails.map((f) => f.path)).toEqual(['/s/.thumbnails']);
    expect(s.emptyDirs).toEqual(['/s/empty']);
    expect(s.bytes).toBe(150);
    expect(safeItems(null).count).toBe(0);
  });

  test('file totals: one copy of each duplicate is kept, recent downloads are left out', () => {
    const t = fileTotals(scan, NOW);
    expect(t.duplicates).toEqual({ count: 2, bytes: 20 });
    expect(t.oldDownloads).toEqual({ count: 1, bytes: 100 });
    expect(t.installers.count).toBe(2);
    expect(t.chat.count).toBe(1);
    expect(t.leftovers).toEqual({ count: 2, bytes: 70 });
  });

  test('deleted files leave every list, and a lone copy is no longer a duplicate', () => {
    const s = withoutFiles(scan, new Set(['/s/1', '/s/2', '/s/empty', '/s/gone', '/s/wa.mp4']));
    expect(s.duplicates).toEqual([]);
    expect(s.emptyDirs).toEqual([]);
    expect(s.junk).toHaveLength(1);
    expect(s.files).toHaveLength(4);
  });

  test('unknown app sizes never make a total negative', () => {
    const app = { packageName: 'x', label: 'X', system: false, appBytes: -1, dataBytes: -1, cacheBytes: -1 } as AppInfo;
    const t = appTotals([app], NOW, false, 90);
    expect(t.cache).toBe(0);
    expect(t.unused.bytes).toBe(0);
    expect(t.heavy).toEqual([]);
  });
});

describe('gallery layout', () => {
  const at = (y: number, m: number, d: number) => new Date(y, m, d).getTime();
  const items = [...Array.from({ length: 4 }, (_, i) => item({ id: `j${i}`, created: at(2026, 5, 20 - i) })), item({ id: 'm0', created: at(2026, 4, 3) })];
  const l = layoutGallery(items, 3, 100, 2);

  test('groups by month with sticky headings and exact row offsets', () => {
    expect(l.sticky).toEqual([0, 3]);
    expect(l.offsets).toEqual([0, MONTH_HEIGHT, MONTH_HEIGHT + 102, MONTH_HEIGHT + 204, 2 * MONTH_HEIGHT + 204, 2 * MONTH_HEIGHT + 306]);
  });

  test('finds the item under a finger', () => {
    const hit = (x: number, y: number) => itemAt(l, x, y, 3, 100, 2);
    expect(hit(5, 10)).toBeNull();
    expect(hit(110, MONTH_HEIGHT + 5)).toBe(1);
    expect(hit(5, MONTH_HEIGHT + 110)).toBe(3);
    // Past the end of a short row counts as its last item.
    expect(hit(290, MONTH_HEIGHT + 110)).toBe(3);
    expect(hit(5, 2 * MONTH_HEIGHT + 210)).toBe(4);
    expect(hit(5, 5000)).toBeNull();
  });
});

describe('history and old trash', () => {
  test('one entry per day and kind; compressing alone does not count as freed', () => {
    let h = addHistory([], 'deleted', 2, 100, NOW);
    h = addHistory(h, 'deleted', 1, 50, NOW);
    h = addHistory(h, 'compressed', 5, 900, NOW);
    h = addHistory(h, 'files', 1, 7, NOW - 40 * DAY);
    h = addHistory(h, 'apps', 0, 7, NOW);
    expect(h).toHaveLength(3);
    expect(h[0]).toMatchObject({ count: 3, bytes: 150 });
    expect(freedThisMonth(h, NOW)).toBe(150);
  });

  test('only trash that is 30 days old expires, and auto-empty is off unless chosen', () => {
    const t = (id: string, days: number) => ({ id, bytes: 1, addedAt: NOW - days * DAY });
    expect(expiredTrash([t('a', 29), t('b', 30), t('c', 90)], NOW).map((x) => x.id)).toEqual(['b', 'c']);
    expect(sanitizeState({ version: 1 }).settings.autoEmptyTrash).toBe(false);
  });

  test('a result delivered twice is only counted once', () => {
    const once = applyCompressedOutputs(initialState(), ['n1'], 500, NOW).state;
    const twice = applyCompressedOutputs(once, ['n1'], 500, NOW).state;
    expect(twice).toBe(once);
    expect(twice.stats.compressed).toBe(1);
    expect(twice.history).toHaveLength(1);
  });
});
