import { router } from 'expo-router';
import { memo } from 'react';
import { Pressable } from 'react-native';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';

import { useCompression } from '@/lib/compression';
import { formatEta } from '@/lib/eta';
import { formatBytes, formatCount } from '@/lib/format';
import { useTheme } from '@/lib/theme';
import { Icon } from './Icon';
import { Card, Row, T } from './ui';
import { SmoothBar } from './WorkProgress';

/** Compact progress of a running compression; tap to open the full progress screen. */
function CompressionBannerImpl() {
  const c = useTheme();
  const { running, status, etaMs } = useCompression();
  if (!running || !status) return null;
  const fraction = status.total ? status.done / status.total : 0;
  return (
    <Animated.View entering={FadeInDown} exiting={FadeOutUp}>
      <Pressable accessibilityRole="button" accessibilityLabel="Open compression progress" onPress={() => router.push('/compressing')}>
        <Card tone="keep" style={{ gap: 8, paddingVertical: 12 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Row gap={8} style={{ flex: 1 }}>
              <Icon name="compress" size={16} color={c.keepText} />
              <T variant="small" style={{ fontWeight: '700', flexShrink: 1 }} numberOfLines={1}>
                Compressing · {formatCount(status.done)} of {formatCount(status.total)}
              </T>
            </Row>
            <T variant="caption" color={c.keepText}>
              {formatBytes(status.saved)} saved
            </T>
          </Row>
          <SmoothBar value={fraction} height={5} color={c.keep} />
          <T variant="caption" color={c.textSec}>
            {formatEta(etaMs)} · tap for details
          </T>
        </Card>
      </Pressable>
    </Animated.View>
  );
}

export const CompressionBanner = memo(CompressionBannerImpl);
