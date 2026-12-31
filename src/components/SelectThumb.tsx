import { memo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { formatBytes } from '@/lib/format';
import { useTheme } from '@/lib/theme';
import type { LibItem } from '@/lib/types';
import { Icon } from './Icon';
import { PeekVideo } from './PeekVideo';
import { Thumb } from './Thumb';
import { T } from './ui';

/**
 * A thumbnail that can be ticked. Ticked items get a red check (they will be removed). With
 * `onOpen`, videos get a play button and holding a photo opens it; holding a video plays it
 * silently in place.
 */
function SelectThumbImpl({
  item,
  size,
  selected,
  onToggle,
  bytes,
  best = false,
  tone = 'del',
  onOpen,
}: {
  item: LibItem;
  size: number;
  selected: boolean;
  onToggle: (id: string) => void;
  bytes?: number;
  best?: boolean;
  tone?: 'del' | 'accent';
  onOpen?: (id: string) => void;
}) {
  const c = useTheme();
  const [peek, setPeek] = useState(false);
  const video = item.kind === 'video';
  const on = tone === 'del' ? c.del : c.accent;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${item.kind === 'video' ? 'Video' : 'Photo'} ${item.filename}${best ? ', best copy' : ''}`}
      accessibilityHint={onOpen ? (video ? 'Hold to preview' : 'Hold to view full screen') : undefined}
      onPress={() => onToggle(item.id)}
      onLongPress={onOpen ? () => (video ? setPeek(true) : onOpen(item.id)) : undefined}
      delayLongPress={300}
      onPressOut={() => setPeek(false)}
      style={{ width: size, height: size, borderRadius: 14, overflow: 'hidden' }}
    >
      <Thumb item={item} style={{ width: size, height: size }} priority="low" />
      {peek ? <PeekVideo uri={item.id} /> : null}
      {selected && !peek ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.28)' }]} /> : null}
      <View
        pointerEvents="none"
        style={{
          position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
          borderRadius: 14,
          borderWidth: selected ? 2.5 : best ? 2 : 0,
          borderColor: selected ? on : c.keep,
        }}
      />
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 6,
          right: 6,
          width: 22,
          height: 22,
          borderRadius: 11,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: selected ? on : 'rgba(0,0,0,0.35)',
          borderWidth: selected ? 0 : 1.5,
          borderColor: 'rgba(255,255,255,0.9)',
        }}
      >
        {selected ? <Icon name="check" size={13} color="#fff" strokeWidth={3} /> : null}
      </View>
      {best ? (
        <View pointerEvents="none" style={{ position: 'absolute', top: 6, left: 6, backgroundColor: c.keep, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}>
          <T variant="caption" color="#fff" style={{ fontWeight: '800', fontSize: 10, letterSpacing: 0.6 }}>
            BEST
          </T>
        </View>
      ) : null}
      {video && onOpen && !peek ? (
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Play ${item.filename}`}
            onPress={() => onOpen(item.id)}
            hitSlop={4}
            style={({ pressed }) => ({
              width: 42,
              height: 42,
              borderRadius: 21,
              paddingLeft: 3,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: pressed ? 'rgba(0,0,0,0.8)' : 'rgba(0,0,0,0.55)',
            })}
          >
            <Icon name="play" size={20} color="#fff" filled />
          </Pressable>
        </View>
      ) : null}
      {bytes !== undefined && item.kind !== 'video' ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 6, bottom: 6, backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 6 }}>
          <T variant="caption" color="#fff" style={{ fontSize: 10, fontWeight: '600' }}>
            {formatBytes(bytes)}
          </T>
        </View>
      ) : null}
    </Pressable>
  );
}

export const SelectThumb = memo(SelectThumbImpl);
