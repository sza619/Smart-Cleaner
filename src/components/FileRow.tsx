import { memo } from 'react';
import { Pressable, View } from 'react-native';

import { formatBytes, formatDate } from '@/lib/format';
import type { Entry } from '@/lib/preview';
import { useTheme } from '@/lib/theme';
import { Icon, type IconName } from './Icon';
import { T } from './ui';

const KIND_ICON: Record<Entry['kind'], IconName> = {
  apk: 'package',
  document: 'file',
  archive: 'archive',
  audio: 'play',
  image: 'image',
  video: 'play',
  other: 'file',
  folder: 'folder',
};

export const ROW = 64;

/** One file: tap to see it, tick to select it (when the list can be selected from). */
export const FileRow = memo(function FileRow({
  entry,
  selected = false,
  onToggle,
  onOpen,
}: {
  entry: Entry;
  selected?: boolean;
  onToggle?: (path: string) => void;
  onOpen: (e: Entry) => void;
}) {
  const c = useTheme();
  return (
    <View style={{ height: ROW, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: c.border }}>
      {onToggle ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: selected }}
          accessibilityLabel={`Select ${entry.name}`}
          onPress={() => onToggle(entry.path)}
          style={{ width: 44, height: ROW, justifyContent: 'center' }}
        >
          <View
            style={{
              width: 24,
              height: 24,
              borderRadius: 12,
              borderWidth: selected ? 0 : 1.5,
              borderColor: c.borderStrong,
              backgroundColor: selected ? c.del : 'transparent',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {selected ? <Icon name="check" size={13} color="#fff" strokeWidth={3} /> : null}
          </View>
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${entry.name}${entry.size ? `, ${formatBytes(entry.size)}` : ''}, in ${entry.folder}`}
        disabled={entry.zipped}
        onPress={() => onOpen(entry)}
        onLongPress={onToggle ? () => onToggle(entry.path) : undefined}
        style={({ pressed }) => ({ flex: 1, height: ROW, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: pressed ? 0.7 : 1 })}
      >
        <View style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: c.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={KIND_ICON[entry.kind]} size={18} color={c.accentText} />
        </View>
        <View style={{ flex: 1 }}>
          <T variant="small" style={{ fontWeight: '600' }} numberOfLines={1}>
            {entry.name}
          </T>
          <T variant="caption" color={c.muted} numberOfLines={1}>
            {entry.copy ? `${entry.copy} · ` : ''}
            {entry.folder}
            {entry.modified > 0 ? ` · ${formatDate(entry.modified)}` : ''}
          </T>
        </View>
        {entry.size ? (
          <T variant="small" style={{ fontWeight: '700' }}>
            {formatBytes(entry.size)}
          </T>
        ) : null}
      </Pressable>
    </View>
  );
});
