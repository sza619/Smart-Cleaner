import { router } from 'expo-router';

import type { LibItem, PhotoAction } from './types';

/**
 * What the full-screen viewer shows. Passed in memory rather than as route params: a gallery can
 * hold tens of thousands of items, and the callbacks belong to the screen underneath.
 */
export type ViewerSession = {
  items: LibItem[];
  index: number;
  /** "browse": trash, compress, share. "trash": restore or delete. "view": nothing to act on. */
  mode: 'browse' | 'trash' | 'view';
  /** Similar photos: the keep / compress / trash choice of each photo. */
  choice?: { get: (id: string) => PhotoAction; set: (id: string, a: PhotoAction) => void };
  /** Selection lists: tick or untick from the viewer. */
  pick?: { isOn: (id: string) => boolean; toggle: (id: string) => void };
};

let session: ViewerSession | null = null;

export function openViewer(s: ViewerSession) {
  if (!s.items.length) return;
  session = { ...s, index: Math.max(0, Math.min(s.index, s.items.length - 1)) };
  router.push('/viewer');
}

export function currentViewer(): ViewerSession | null {
  return session;
}
