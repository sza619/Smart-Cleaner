import { describe, expect, test } from '@jest/globals';

import { aHash, base64ToBytes, decodePngGray, dHash, fingerprintPng, hamming, sharpness } from '../hash';
import { makePng } from './helpers';

const gradient = (x: number, y: number) => (x * 7 + y * 3) % 256;

describe('base64', () => {
  test('decodes standard and data URIs', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253]);
    const b64 = btoa(String.fromCharCode(...bytes));
    expect(Array.from(base64ToBytes(b64))).toEqual(Array.from(bytes));
    expect(Array.from(base64ToBytes(`data:image/png;base64,${b64}`))).toEqual(Array.from(bytes));
    expect(() => base64ToBytes('@@@@')).toThrow();
  });
});

describe('PNG decoding', () => {
  test.each([0, 1, 2, 3, 4] as const)('filter %i decodes exactly (gray)', (filter) => {
    const png = makePng(32, 32, 0, (x, y) => [gradient(x, y)], filter);
    const img = decodePngGray(png);
    expect(img.width).toBe(32);
    expect(img.height).toBe(32);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) expect(img.data[y * 32 + x]).toBeCloseTo(gradient(x, y), 3);
  });

  test.each([2, 4, 6] as const)('color type %i converts to luminance', (ct) => {
    const px = (x: number, y: number) => {
      const v = gradient(x, y);
      return ct === 2 ? [v, v, v] : ct === 4 ? [v, 255] : [v, v, v, 255];
    };
    const img = decodePngGray(makePng(16, 16, ct, px, 4));
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) expect(Math.abs(img.data[y * 16 + x] - gradient(x, y))).toBeLessThan(1.5);
  });

  test('rejects non-PNG data', () => {
    expect(() => decodePngGray(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]))).toThrow();
  });
});

describe('hashes', () => {
  const img = (f: (x: number, y: number) => number) => decodePngGray(makePng(32, 32, 0, (x, y) => [f(x, y)]));
  const scene = (x: number, y: number) => Math.round(128 + 100 * Math.sin(x / 5) * Math.cos(y / 7));

  test('identical images hash identically; small noise stays close', () => {
    const a = img(scene);
    const b = img((x, y) => scene(x, y) + ((x * 31 + y * 17) % 3) - 1);
    expect(dHash(a)).toHaveLength(16);
    expect(hamming(dHash(a), dHash(a))).toBe(0);
    expect(hamming(dHash(a), dHash(b))).toBeLessThanOrEqual(3);
    expect(hamming(aHash(a), aHash(b))).toBeLessThanOrEqual(5);
  });

  test('different images are far apart', () => {
    const a = img(scene);
    const b = img((x, y) => (x < 16) !== (y < 16) ? 230 : 20);
    expect(hamming(dHash(a), dHash(b))).toBeGreaterThan(12);
  });

  test('sharper images score higher', () => {
    const sharp = img((x, y) => ((x + y) % 2 ? 255 : 0));
    const soft = img((x) => x * 8);
    expect(sharpness(sharp)).toBeGreaterThan(sharpness(soft));
  });

  test('hamming', () => {
    expect(hamming('0000000000000000', 'ffffffffffffffff')).toBe(64);
    expect(hamming('0000000000000001', '0000000000000000')).toBe(1);
    expect(hamming('00', '000')).toBe(64);
  });

  test('fingerprintPng end to end', () => {
    const fp = fingerprintPng(makePng(32, 32, 2, (x, y) => [scene(x, y), scene(x, y), scene(x, y)]));
    expect(fp.d).toMatch(/^[0-9a-f]{16}$/);
    expect(fp.a).toMatch(/^[0-9a-f]{16}$/);
    expect(fp.s).toBeGreaterThan(0);
  });
});
