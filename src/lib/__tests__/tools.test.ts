import { describe, expect, jest, test } from '@jest/globals';

import { appTotalBytes, isUnused, UNUSED_MS, type AppInfo } from '../deviceStorage';
import { createEtaEstimator, ETA_WARMUP_ITEMS, formatEta } from '../eta';
import { brightness, type Fingerprint } from '../hash';
import { isAccidental, isBlurry } from '../insights';
import { decodeLibrary, encodeLibrary } from '../libraryCache';
import { classifyFolder } from '../media';
import { sortBy } from '../sort';
import { sanitizeState } from '../state';
import { item } from './helpers';

jest.mock('expo-media-library', () => ({}));
jest.mock('expo-image-manipulator', () => ({}));
jest.mock('expo-file-system', () => ({ File: class {}, Paths: {} }));

describe('time left estimate', () => {
  test('stays quiet until enough items are done, then follows the rate', () => {
    const eta = createEtaEstimator();
    eta.update(0, 0);
    eta.update(10, 1000);
    expect(eta.estimate(100)).toBeNull();
    eta.update(ETA_WARMUP_ITEMS, 2000); // 10 items per second
    expect(eta.estimate(100)).toBeCloseTo(10000, -2);
  });

  test('smooths a sudden stall instead of jumping', () => {
    const eta = createEtaEstimator(0.25);
    eta.update(0, 0);
    for (let i = 1; i <= 5; i++) eta.update(i * 10, i * 1000); // 10/s
    const before = eta.estimate(100)!;
    eta.update(51, 6000); // a slow second
    const after = eta.estimate(100)!;
    expect(after).toBeGreaterThan(before);
    expect(after).toBeLessThan(before * 3);
  });

  test('reset forgets the rate', () => {
    const eta = createEtaEstimator();
    eta.update(0, 0);
    eta.update(50, 1000);
    eta.reset();
    expect(eta.estimate(10)).toBeNull();
    expect(eta.estimate(0)).toBe(0);
  });

  test('formats friendly labels', () => {
    expect(formatEta(null)).toBe('Estimating time…');
    expect(formatEta(20_000)).toBe('Less than a minute left');
    expect(formatEta(4 * 60_000)).toBe('About 4 min left');
    expect(formatEta(80 * 60_000)).toBe('About 1 h 20 min left');
    expect(formatEta(120 * 60_000)).toBe('About 2 h left');
  });
});

describe('sorting', () => {
  const rows = [
    { id: 'a', s: 10, d: 3 },
    { id: 'b', s: 30, d: 1 },
    { id: 'c', s: 20, d: 2 },
    { id: 'd', s: 30, d: 5 },
  ];
  const ids = (k: Parameters<typeof sortBy>[1]) => sortBy(rows, k, (r) => r.s, (r) => r.d).map((r) => r.id);

  test('by size, ties broken by newest', () => {
    expect(ids('largest')).toEqual(['d', 'b', 'c', 'a']);
    expect(ids('smallest')).toEqual(['a', 'c', 'd', 'b']);
  });

  test('by date', () => {
    expect(ids('newest')).toEqual(['d', 'a', 'c', 'b']);
    expect(ids('oldest')).toEqual(['b', 'c', 'a', 'd']);
  });

  test('does not change the input', () => {
    const copy = [...rows];
    sortBy(rows, 'largest', (r) => r.s, (r) => r.d);
    expect(rows).toEqual(copy);
  });
});

describe('folders', () => {
  test('recognizes chat apps, downloads, screenshots and recordings', () => {
    expect(classifyFolder('WhatsApp Images')).toEqual({ source: 'chat' });
    expect(classifyFolder('Telegram Video')).toEqual({ source: 'chat' });
    expect(classifyFolder('Download')).toEqual({ source: 'download' });
    expect(classifyFolder('Screenshots')).toEqual({ screenshot: true });
    expect(classifyFolder('Screen recordings')).toEqual({ recording: true });
    expect(classifyFolder('Camera')).toBeNull();
  });
});

describe('photo quality', () => {
  const fp = (p: Partial<Fingerprint>): Fingerprint => ({ d: '0', a: '0', s: 200, b: 120, c: 40, ...p });

  test('blurry needs a low sharpness on a normal photo', () => {
    expect(isBlurry(fp({ s: 10 }))).toBe(true);
    expect(isBlurry(fp({ s: 400 }))).toBe(false);
    // Flat or dark photos count as accidental, not blurry.
    expect(isBlurry(fp({ s: 10, c: 2 }))).toBe(false);
    expect(isBlurry(fp({ s: 10, b: 5 }))).toBe(false);
  });

  test('accidental: near-black, blown out or blank', () => {
    expect(isAccidental(fp({ b: 8 }))).toBe(true);
    expect(isAccidental(fp({ b: 252 }))).toBe(true);
    expect(isAccidental(fp({ c: 3 }))).toBe(true);
    expect(isAccidental(fp({}))).toBe(false);
  });

  test('older fingerprints without brightness are never flagged', () => {
    const old: Fingerprint = { d: '0', a: '0', s: 1 };
    expect(isBlurry(old)).toBe(false);
    expect(isAccidental(old)).toBe(false);
  });

  test('brightness of a flat gray image', () => {
    const r = brightness({ width: 2, height: 2, data: new Float32Array([100, 100, 100, 100]) });
    expect(r.mean).toBe(100);
    expect(r.std).toBe(0);
  });
});

describe('library cache', () => {
  test('keeps folder, source and recording flags', () => {
    const items = [
      item({ id: 'x', source: 'chat', folder: 'WhatsApp Images' }),
      item({ id: 'y', kind: 'video', recording: true }),
      item({ id: 'z', source: 'download', folder: 'Download' }),
    ];
    const back = decodeLibrary(JSON.parse(JSON.stringify(encodeLibrary(items, 1))))!;
    expect(back[0]).toMatchObject({ source: 'chat', folder: 'WhatsApp Images' });
    expect(back[1]).toMatchObject({ kind: 'video', recording: true });
    expect(back[1].source).toBeUndefined();
    expect(back[2]).toMatchObject({ source: 'download', folder: 'Download' });
  });
});

describe('settings', () => {
  test('new settings get defaults and bad values are dropped', () => {
    const s = sanitizeState({ settings: { sorts: { a: 'largest', b: 'sideways', c: 3 }, videoMuted: false } });
    expect(s.settings.sorts).toEqual({ a: 'largest' });
    expect(s.settings.videoMuted).toBe(false);
    expect(s.settings.appsOptIn).toBe(false);
    expect(s.settings.filesOptIn).toBe(false);
    expect(sanitizeState(null).settings.videoMuted).toBe(true);
  });
});

describe('apps', () => {
  const now = Date.UTC(2026, 11, 1);
  const app = (p: Partial<AppInfo>): AppInfo => ({
    packageName: 'p',
    label: 'P',
    system: false,
    versionName: '1',
    installed: now - 2 * UNUSED_MS,
    updated: now,
    appBytes: 100,
    dataBytes: 50,
    cacheBytes: 10,
    lastUsed: now - 86400000,
    icon: null,
    ...p,
  });

  test('total size adds data when known', () => {
    expect(appTotalBytes(app({}))).toBe(150);
    expect(appTotalBytes(app({ dataBytes: -1 }))).toBe(100);
    expect(appTotalBytes(app({ appBytes: -1 }))).toBe(-1);
  });

  test('unused needs usage access, an old install and no recent use', () => {
    expect(isUnused(app({ lastUsed: now - 2 * UNUSED_MS }), now, true)).toBe(true);
    expect(isUnused(app({ lastUsed: 0 }), now, true)).toBe(true);
    expect(isUnused(app({}), now, true)).toBe(false);
    expect(isUnused(app({ lastUsed: 0 }), now, false)).toBe(false);
    expect(isUnused(app({ lastUsed: 0, installed: now - 1000 }), now, true)).toBe(false);
  });
});
