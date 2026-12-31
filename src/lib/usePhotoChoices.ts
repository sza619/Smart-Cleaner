import { useCallback, useEffect, useState } from 'react';

import { createDebouncedWriter, readJson } from './storage';
import type { PhotoAction } from './types';

const VALID = new Set(['keep', 'compress', 'trash']);
const writer = createDebouncedWriter('choices', 600);

function load(): Map<string, PhotoAction> {
  const raw = readJson<Record<string, string>>('choices');
  const out = new Map<string, PhotoAction>();
  if (raw && typeof raw === 'object') {
    for (const [id, a] of Object.entries(raw)) if (VALID.has(a)) out.set(id, a as PhotoAction);
  }
  return out;
}

/**
 * The keep / compress / trash choice for each similar photo, saved as it's made. Going through
 * hundreds of sets takes a while; leaving the screen or losing the app must not undo that.
 */
export function usePhotoChoices() {
  const [choices, setChoices] = useState<Map<string, PhotoAction>>(load);

  useEffect(() => () => writer.flush(), []);

  const update = useCallback((fn: (m: Map<string, PhotoAction>) => void) => {
    setChoices((prev) => {
      const next = new Map(prev);
      fn(next);
      writer.schedule(Object.fromEntries(next));
      return next;
    });
  }, []);

  return { choices, update };
}
