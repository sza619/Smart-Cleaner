import type { LibItem } from './types';

function ext(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

/**
 * Rough on-disk size of an item from its metadata. Used until the exact size is known.
 * Tuned against typical phone camera output.
 */
export function estimateBytes(item: Pick<LibItem, 'kind' | 'width' | 'height' | 'duration' | 'filename' | 'screenshot'>): number {
  const w = Math.max(0, item.width || 0);
  const h = Math.max(0, item.height || 0);
  if (item.kind === 'video') {
    const seconds = Math.max(1, (item.duration || 0) / 1000);
    const short = Math.min(w, h) || 1080;
    // Bytes per second for common recording bitrates.
    let bps = 0.45e6;
    if (short >= 2000) bps = 5.6e6;
    else if (short >= 1000) bps = 2.1e6;
    else if (short >= 700) bps = 1.0e6;
    return Math.round(seconds * bps);
  }
  const px = w * h || 12e6;
  const e = ext(item.filename);
  let perPx = 0.3;
  if (e === 'heic' || e === 'heif' || e === 'avif') perPx = 0.2;
  else if (e === 'png' || item.screenshot) perPx = 0.45;
  else if (e === 'webp') perPx = 0.15;
  else if (e === 'gif') perPx = 0.5;
  else if (e === 'dng' || e === 'raw') perPx = 2;
  return Math.max(20_000, Math.round(px * perPx));
}
