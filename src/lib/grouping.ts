import { hamming, type Fingerprint } from './hash';
import type { LibItem } from './types';

export type Group = {
  /** Stable key for the group (the best item's id). */
  key: string;
  /** Ids in display order, best first. */
  ids: string[];
  best: string;
};

class UnionFind {
  parent: number[];
  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
  }
  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];
      x = this.parent[x];
    }
    return x;
  }
  union(a: number, b: number) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[rb] = ra;
  }
}

function aspect(i: LibItem): number {
  const w = i.width || 1;
  const h = i.height || 1;
  return w >= h ? w / h : h / w;
}

function sameAspect(a: LibItem, b: LibItem): boolean {
  return Math.abs(aspect(a) - aspect(b)) <= 0.03 * Math.max(aspect(a), aspect(b));
}

function collect(
  members: LibItem[],
  uf: UnionFind,
  rank: (a: LibItem, b: LibItem) => number
): Group[] {
  const byRoot = new Map<number, LibItem[]>();
  members.forEach((m, idx) => {
    const r = uf.find(idx);
    const arr = byRoot.get(r);
    if (arr) arr.push(m);
    else byRoot.set(r, [m]);
  });
  const groups: Group[] = [];
  for (const arr of byRoot.values()) {
    if (arr.length < 2) continue;
    arr.sort(rank);
    groups.push({ key: arr[0].id, ids: arr.map((x) => x.id), best: arr[0].id });
  }
  return groups;
}

export const DUPLICATE_D = 3;
export const DUPLICATE_A = 5;
export const SIMILAR_D = 12;
export const SIMILAR_WINDOW_MS = 3 * 60 * 1000;
const MAX_CLUSTER = 80;

/**
 * Exact or near-exact copies anywhere in the library.
 * Uses banded hashing so only candidates sharing a 16-bit band are compared:
 * any pair within distance 3 must share at least one of the four bands.
 */
export function findDuplicates(items: LibItem[], prints: Record<string, Fingerprint>): Group[] {
  const members = items.filter((i) => i.kind === 'photo' && prints[i.id]);
  const uf = new UnionFind(members.length);
  const bands = new Map<string, number[]>();
  members.forEach((m, idx) => {
    const d = prints[m.id].d;
    for (let b = 0; b < 4; b++) {
      const k = `${b}:${d.slice(b * 4, b * 4 + 4)}`;
      const arr = bands.get(k);
      if (arr) arr.push(idx);
      else bands.set(k, [idx]);
    }
  });
  for (const arr of bands.values()) {
    if (arr.length < 2 || arr.length > 400) continue; // huge buckets are flat images (e.g. all black): skip
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        const a = members[arr[i]];
        const b = members[arr[j]];
        if (uf.find(arr[i]) === uf.find(arr[j])) continue;
        if (!sameAspect(a, b)) continue;
        const pa = prints[a.id];
        const pb = prints[b.id];
        if (hamming(pa.d, pb.d) <= DUPLICATE_D && hamming(pa.a, pb.a) <= DUPLICATE_A) uf.union(arr[i], arr[j]);
      }
    }
  }
  // Best copy: most pixels, then the oldest (likely the original).
  return collect(members, uf, (a, b) => b.width * b.height - a.width * a.height || a.created - b.created);
}

/**
 * Burst-like groups: photos taken within a few minutes of each other that look alike.
 * Screenshots are excluded because app screens naturally look similar.
 */
export function findSimilar(items: LibItem[], prints: Record<string, Fingerprint>): Group[] {
  const photos = items
    .filter((i) => i.kind === 'photo' && !i.screenshot && prints[i.id])
    .sort((a, b) => a.created - b.created);
  const groups: Group[] = [];
  let start = 0;
  for (let i = 1; i <= photos.length; i++) {
    const breaks =
      i === photos.length ||
      photos[i].created - photos[i - 1].created > SIMILAR_WINDOW_MS ||
      i - start >= MAX_CLUSTER;
    if (!breaks) continue;
    const cluster = photos.slice(start, i);
    start = i;
    if (cluster.length < 2) continue;
    const uf = new UnionFind(cluster.length);
    for (let a = 0; a < cluster.length; a++) {
      for (let b = a + 1; b < cluster.length; b++) {
        if (!sameAspect(cluster[a], cluster[b])) continue;
        if (hamming(prints[cluster[a].id].d, prints[cluster[b].id].d) <= SIMILAR_D) uf.union(a, b);
      }
    }
    // Best shot: sharpest, then most pixels.
    groups.push(
      ...collect(cluster, uf, (x, y) => prints[y.id].s - prints[x.id].s || y.width * y.height - x.width * x.height)
    );
  }
  // Clusters were built oldest first; show the newest first.
  return groups.reverse();
}
