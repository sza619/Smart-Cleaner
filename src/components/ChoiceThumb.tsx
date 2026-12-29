import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { formatBytes } from '@/lib/format';
import { useTheme, type Palette } from '@/lib/theme';
import type { LibItem, PhotoAction } from '@/lib/types';
import { Icon, type IconName } from './Icon';
import { Thumb } from './Thumb';
import { T } from './ui';

export const ACTION_META: Record<PhotoAction, { label: string; icon: IconName }> = {
  keep: { label: 'Keep', icon: 'check' },
  compress: { label: 'Compress', icon: 'compress' },
  trash: { label: 'Trash', icon: 'trash' },
};

export function actionColors(c: Palette, a: PhotoAction): { bg: string; fg: string } {
  if (a === 'trash') return { bg: c.del, fg: c.onDel };
  if (a === 'compress') return { bg: c.accent, fg: c.onAccent };
  return { bg: c.keep, fg: c.onAccent };
}

/** A similar photo with its choice underneath. Tap the photo to view it, the badge to change it. */
function ChoiceThumbImpl({
  item,
  size,
  action,
  best,
  bytes,
  onCycle,
  onOpen,
}: {
  item: LibItem;
  size: number;
  action: PhotoAction;
  best: boolean;
  bytes: number;
  onCycle: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const c = useTheme();
  const tone = actionColors(c, action);
  const meta = ACTION_META[action];
  return (
    <View style={{ width: size, borderRadius: 14, overflow: 'hidden', borderWidth: 2, borderColor: tone.bg }}>
      <Pressable accessibilityRole="imagebutton" accessibilityLabel={`View ${item.filename}${best ? ', best shot' : ''}`} onPress={() => onOpen(item.id)}>
        <Thumb item={item} style={{ width: '100%', height: size - 4 }} priority="low" />
        {action === 'trash' ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.32)' }]} /> : null}
        {best ? (
          <View pointerEvents="none" style={{ position: 'absolute', top: 6, left: 6, backgroundColor: c.keep, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}>
            <T variant="caption" color={c.onAccent} style={{ fontWeight: '800', fontSize: 10, letterSpacing: 0.6 }}>
              BEST
            </T>
          </View>
        ) : null}
        <View pointerEvents="none" style={{ position: 'absolute', left: 5, bottom: 5, backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 6 }}>
          <T variant="caption" color="#fff" style={{ fontSize: 10, fontWeight: '600' }}>
            {formatBytes(bytes)}
          </T>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${meta.label}: ${item.filename}`}
        accessibilityHint="Changes between trash, compress and keep"
        onPress={() => onCycle(item.id)}
        style={({ pressed }) => ({
          height: 34,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 5,
          backgroundColor: tone.bg,
          opacity: pressed ? 0.8 : 1,
        })}
      >
        <Icon name={meta.icon} size={13} color={tone.fg} strokeWidth={2.6} />
        <T variant="caption" color={tone.fg} style={{ fontWeight: '800' }} numberOfLines={1}>
          {meta.label}
        </T>
      </Pressable>
    </View>
  );
}

export const ChoiceThumb = memo(ChoiceThumbImpl);
