import { zlibSync } from 'fflate';

import type { LibItem } from '../types';

let n = 0;
export function item(p: Partial<LibItem> = {}): LibItem {
  n++;
  return {
    id: p.id ?? `ph://${n}`,
    kind: 'photo',
    filename: `IMG_${n}.HEIC`,
    width: 4032,
    height: 3024,
    duration: 0,
    created: Date.UTC(2025, 2, 10, 12),
    modified: Date.UTC(2025, 2, 10, 12),
    screenshot: false,
    live: false,
    ...p,
  };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * Builds an 8-bit PNG. `pixel(x, y)` returns channel values for the color type.
 * Rows use the given filter type byte; the encoder applies that filter for real.
 */
export function makePng(
  w: number,
  h: number,
  colorType: 0 | 2 | 4 | 6,
  pixel: (x: number, y: number) => number[],
  filter: 0 | 1 | 2 | 3 | 4 = 0
): Uint8Array {
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  const stride = w * ch;
  const raw: Uint8Array[] = [];
  for (let y = 0; y < h; y++) {
    const row = new Uint8Array(stride);
    for (let x = 0; x < w; x++) row.set(pixel(x, y).map((v) => v & 0xff), x * ch);
    raw.push(row);
  }
  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  const body = new Uint8Array(h * (stride + 1));
  for (let y = 0; y < h; y++) {
    const cur = raw[y];
    const prev = y > 0 ? raw[y - 1] : new Uint8Array(stride);
    body[y * (stride + 1)] = filter;
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? cur[i - ch] : 0;
      const b = prev[i];
      const c = i >= ch ? prev[i - ch] : 0;
      const pred = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : paeth(a, b, c);
      body[y * (stride + 1) + 1 + i] = (cur[i] - pred) & 0xff;
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk('IHDR', ihdr), chunk('IDAT', zlibSync(body)), chunk('IEND', new Uint8Array())];
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
