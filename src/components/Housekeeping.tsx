import { Image } from 'expo-image';
import { useEffect, useRef } from 'react';

import { DeviceStorage } from '@/lib/deviceStorage';
import { expiredTrash } from '@/lib/state';
import { useActions, useLibrary, usePersisted, useSettings } from '@/lib/store';

/** Quiet upkeep when the app opens: the weekly reminder, and old trash if the user asked for it. */
export function Housekeeping() {
  const { reminders, autoEmptyTrash } = useSettings();
  const { trash } = usePersisted();
  const { library } = useLibrary();
  const { emptyTrash } = useActions();
  const done = useRef(false);

  useEffect(() => {
    try {
      DeviceStorage.setWeeklyReminder(reminders);
    } catch {
      // Reminders are a nicety; the app works without.
    }
  }, [reminders]);

  // Photos are only cached in memory; this frees what earlier versions left on disk.
  useEffect(() => {
    Image.clearDiskCache().catch(() => undefined);
  }, []);

  useEffect(() => {
    if (done.current || library.status !== 'ready' || !library.items.length) return;
    // Once per launch, and only what was already old at that point.
    done.current = true;
    if (!autoEmptyTrash) return;
    const old = expiredTrash(trash);
    if (old.length) emptyTrash(old.map((t) => t.id)).catch(() => undefined);
  }, [autoEmptyTrash, library.status, library.items.length, trash, emptyTrash]);

  return null;
}
