import { Image } from 'expo-image';
import { memo, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import { formatDuration } from '@/lib/format';
import { useTheme } from '@/lib/theme';
import type { LibItem } from '@/lib/types';
import { Icon } from './Icon';
import { T } from './ui';

/** A photo or video thumbnail straight from the device library. */
function ThumbImpl({
  item,
  style,
  contentFit = 'cover',
  showBadges = true,
  priority = 'normal',
}: {
  item: LibItem;
  style?: StyleProp<ViewStyle>;
  contentFit?: 'cover' | 'contain';
  showBadges?: boolean;
  priority?: 'low' | 'normal' | 'high';
}) {
  const c = useTheme();
  const [failed, setFailed] = useState(false);
  return (
    <View style={[{ backgroundColor: c.surfaceAlt, overflow: 'hidden' }, style]}>
      {failed ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={item.kind === 'video' ? 'video' : 'image'} size={28} color={c.muted} />
        </View>
      ) : (
        <Image
          source={{ uri: item.id }}
          style={{ width: '100%', height: '100%' }}
          contentFit={contentFit}
          recyclingKey={item.id}
          cachePolicy="memory"
          priority={priority}
          transition={120}
          onError={() => setFailed(true)}
          accessibilityIgnoresInvertColors
        />
      )}
      {showBadges && item.kind === 'video' ? (
        <View
          style={{
            position: 'absolute',
            left: 6,
            bottom: 6,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 6,
            paddingVertical: 2,
            borderRadius: 8,
            backgroundColor: 'rgba(0,0,0,0.6)',
          }}
        >
          <Icon name="play" size={10} color="#FFFFFF" />
          <T variant="caption" color="#FFFFFF" style={{ fontSize: 11 }}>
            {formatDuration(item.duration)}
          </T>
        </View>
      ) : null}
    </View>
  );
}

export const Thumb = memo(ThumbImpl);
