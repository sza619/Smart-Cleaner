import { useCallback, useState } from 'react';
import { Alert } from 'react-native';

import { useHaptics } from '@/components/ui';
import { formatBytes, formatCount } from './format';
import { useActions } from './store';

/**
 * Confirms with the user, then deletes the given trash items (or the whole trash).
 * The OS shows its own confirmation as well on iOS and Android 11+.
 */
export function useEmptyTrash() {
  const { emptyTrash } = useActions();
  const haptic = useHaptics();
  const [busy, setBusy] = useState(false);
  const [freed, setFreed] = useState<number | null>(null);

  const run = useCallback(
    (count: number, bytes: number, ids?: string[], onDone?: () => void) => {
      if (busy || count === 0) return;
      Alert.alert(
        `Delete ${formatCount(count)} item${count === 1 ? '' : 's'}?`,
        `This frees about ${formatBytes(bytes)}. Your phone may keep deleted items in its "Recently deleted" album for a while.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: async () => {
              setBusy(true);
              try {
                const r = await emptyTrash(ids);
                if (r.ok) {
                  haptic('success');
                  setFreed(r.bytes);
                  onDone?.();
                } else if (r.reason === 'cancelled') {
                  Alert.alert('Nothing was deleted', 'The deletion was cancelled. Your items are still in the trash.');
                } else if (r.reason === 'unavailable') {
                  Alert.alert('Try again in a moment', "Couldn't read your photo library right now. Nothing was deleted.");
                } else {
                  Alert.alert('Trash is empty', 'These items are no longer on your device.');
                }
              } finally {
                setBusy(false);
              }
            },
          },
        ]
      );
    },
    [busy, emptyTrash, haptic]
  );

  return { run, busy, freed };
}
