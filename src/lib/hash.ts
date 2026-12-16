import { unzlibSync } from 'fflate';

// ---------------------------------------------------------------------------
// Base64
// ---------------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = (() => {
  const t = new Int16Array(256).fill(-1);
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
  t['-'.charCodeAt(0)] = 62;
  t['_'.charCodeAt(0)] = 63;
  return t;
})();

export function base64ToBytes(input: string): Uint8Array {
  // Strip a data URI prefix and any whitespace.
  const comma = input.indexOf(',');
  const s = (input.startsWith('data:') && comma >= 0 ? input.slice(comma + 1) : input).replace(/[\s=]/g, '');
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let buf = 0;
  let bits = 0;
  let o = 0;
  for (let i = 0; i < s.length; i++) {
    const v = B64_LOOKUP[s.charCodeAt(i)];
    if (v < 0) throw new Error('Invalid base64');
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (buf >> bits) & 0xff;
    }
  }
  return out.subarray(0, o);
}

// ---------------------------------------------------------------------------
// Minimal PNG decoder -> grayscale
// ---------------------------------------------------------------------------

export type GrayImage = { width: number; height: number; data: Float32Array };

function readU32(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Decodes a non-interlaced PNG into luminance values in [0, 255]. */
export function decodePngGray(png: Uint8Array): GrayImage {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (png[i] !== sig[i]) throw new Error('Not a PNG');

  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  let idatLen = 0;

  let o = 8;
  while (o + 8 <= png.length) {
    const len = readU32(png, o);
    const type = String.fromCharCode(png[o + 4], png[o + 5], png[o + 6], png[o + 7]);
    const start = o + 8;
    const end = start + len;
    if (end > png.length) throw new Error('Truncated PNG');
    if (type === 'IHDR') {
      width = readU32(png, start);
      height = readU32(png, start + 4);
      depth = png[start + 8];
      colorType = png[start + 9];
      interlace = png[start + 12];
    } else if (type === 'PLTE') {
      palette = png.subarray(start, end);
    } else if (type === 'IDAT') {
      idat.push(png.subarray(start, end));
      idatLen += len;
    } else if (type === 'IEND') {
      break;
    }
    o = end + 4; // skip CRC
  }

  if (!width || !height) throw new Error('Missing IHDR');
  if (interlace !== 0) throw new Error('Interlaced PNG not supported');
  const channels = CHANNELS[colorType];
  if (!channels) throw new Error(`Unsupported color type ${colorType}`);
  if (colorType === 3 ? ![1, 2, 4, 8].includes(depth) : colorType === 0 ? ![1, 2, 4, 8, 16].includes(depth) : ![8, 16].includes(depth)) {
    throw new Error(`Unsupported bit depth ${depth}`);
  }
  if (colorType === 3 && !palette) throw new Error('Missing palette');

  const joined = new Uint8Array(idatLen);
  let p = 0;
  for (const c of idat) {
    joined.set(c, p);
    p += c.length;
  }
  const raw = unzlibSync(joined);

  const bitsPerPixel = channels * depth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const bpp = Math.max(1, bitsPerPixel >> 3);
  if (raw.length < (stride + 1) * height) throw new Error('PNG data too short');

  const pixels = new Uint8Array(stride * height);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = pixels.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      switch (filter) {
        case 0:
          break;
        case 1:
          v += a;
          break;
        case 2:
          v += b;
          break;
        case 3:
          v += (a + b) >> 1;
          break;
        case 4:
          v += paeth(a, b, c);
          break;
        default:
          throw new Error(`Bad filter ${filter}`);
      }
      cur[x] = v & 0xff;
    }
    prev = cur;
  }

  const data = new Float32Array(width * height);
  const sample = (row: Uint8Array, index: number): number => {
    // Returns the sample normalised to 0..255.
    if (depth === 8) return row[index];
    if (depth === 16) return row[index * 2];
    const perByte = 8 / depth;
    const byte = row[Math.floor(index / perByte)];
    const shift = 8 - depth * ((index % perByte) + 1);
    const v = (byte >> shift) & ((1 << depth) - 1);
    return colorType === 3 ? v : (v * 255) / ((1 << depth) - 1);
  };
  for (let y = 0; y < height; y++) {
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < width; x++) {
      let r: number;
      let g: number;
      let bl: number;
      if (colorType === 3) {
        const idx = sample(row, x) * 3;
        r = palette![idx] ?? 0;
        g = palette![idx + 1] ?? 0;
        bl = palette![idx + 2] ?? 0;
      } else if (channels <= 2) {
        r = g = bl = sample(row, x * channels);
      } else {
        r = sample(row, x * channels);
        g = sample(row, x * channels + 1);
        bl = sample(row, x * channels + 2);
      }
      data[y * width + x] = 0.299 * r + 0.587 * g + 0.114 * bl;
    }
  }
  return { width, height, data };
}

// ---------------------------------------------------------------------------
// Perceptual hashes
// ---------------------------------------------------------------------------

/** Area-average resample of a grayscale image. */
export function resizeGray(img: GrayImage, tw: number, th: number): Float32Array {
  const out = new Float32Array(tw * th);
  const sx = img.width / tw;
  const sy = img.height / th;
  for (let ty = 0; ty < th; ty++) {
    const y0 = ty * sy;
    const y1 = y0 + sy;
    for (let tx = 0; tx < tw; tx++) {
      const x0 = tx * sx;
      const x1 = x0 + sx;
      let sum = 0;
      let area = 0;
      for (let y = Math.floor(y0); y < Math.min(img.height, Math.ceil(y1)); y++) {
        const wy = Math.min(y + 1, y1) - Math.max(y, y0);
        if (wy <= 0) continue;
        for (let x = Math.floor(x0); x < Math.min(img.width, Math.ceil(x1)); x++) {
          const wx = Math.min(x + 1, x1) - Math.max(x, x0);
          if (wx <= 0) continue;
          const w = wx * wy;
          sum += img.data[y * img.width + x] * w;
          area += w;
        }
      }
      out[ty * tw + tx] = area > 0 ? sum / area : 0;
    }
  }
  return out;
}

function bitsToHex(bits: boolean[]): string {
  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    const n = (bits[i] ? 8 : 0) | (bits[i + 1] ? 4 : 0) | (bits[i + 2] ? 2 : 0) | (bits[i + 3] ? 1 : 0);
    hex += n.toString(16);
  }
  return hex;
}

/** 64-bit difference hash as 16 hex chars. */
export function dHash(img: GrayImage): string {
  const g = resizeGray(img, 9, 8);
  const bits: boolean[] = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits.push(g[y * 9 + x] > g[y * 9 + x + 1]);
  return bitsToHex(bits);
}

/** 64-bit average hash as 16 hex chars. */
export function aHash(img: GrayImage): string {
  const g = resizeGray(img, 8, 8);
  let mean = 0;
  for (let i = 0; i < 64; i++) mean += g[i];
  mean /= 64;
  const bits: boolean[] = [];
  for (let i = 0; i < 64; i++) bits.push(g[i] > mean);
  return bitsToHex(bits);
}

/** Variance of the Laplacian: higher means sharper. */
export function sharpness(img: GrayImage): number {
  const { width: w, height: h, data } = img;
  if (w < 3 || h < 3) return 0;
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = 4 * data[i] - data[i - 1] - data[i + 1] - data[i - w] - data[i + w];
      sum += lap;
      sumSq += lap * lap;
      n++;
    }
  }
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

const POP4 = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

/** Hamming distance between two equal-length hex hashes. */
export function hamming(a: string, b: string): number {
  if (a.length !== b.length) return 64;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    d += POP4[parseInt(a[i], 16) ^ parseInt(b[i], 16)];
  }
  return d;
}

export type Fingerprint = {
  d: string;
  a: string;
  /** Sharpness score. */
  s: number;
  /** Mean brightness, 0-255. Missing in fingerprints from older app versions. */
  b?: number;
  /** Contrast (standard deviation of brightness), 0-128. Missing in older fingerprints. */
  c?: number;
};

/** Mean and standard deviation of brightness. */
export function brightness(img: GrayImage): { mean: number; std: number } {
  const { data } = img;
  if (data.length === 0) return { mean: 0, std: 0 };
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i];
    sumSq += data[i] * data[i];
  }
  const mean = sum / data.length;
  return { mean, std: Math.sqrt(Math.max(0, sumSq / data.length - mean * mean)) };
}

export function fingerprintPng(png: Uint8Array): Fingerprint {
  const img = decodePngGray(png);
  const { mean, std } = brightness(img);
  return {
    d: dHash(img),
    a: aHash(img),
    s: Math.round(sharpness(img) * 10) / 10,
    b: Math.round(mean),
    c: Math.round(std * 10) / 10,
  };
}
