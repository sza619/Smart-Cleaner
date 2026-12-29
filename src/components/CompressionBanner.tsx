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

/** Why a job is waiting, in the user's words. */
export const WAITING_TEXT: Record<string, string> = {
  storage: 'Your phone is almost full. Empty the trash to make room, then resume.',
  time: 'Android limits long background work. It can carry on now.',
  user: 'Everything done so far is saved.',
  closed: 'The app was closed. It can carry on where it left off.',
  error: 'Something went wrong. It can carry on where it left off.',
};

/** Compact progress of a running compression; tap to open the full progress screen. */
function CompressionBannerImpl() {
  const c = useTheme();
  const { running, status, fraction, etaMs, waiting, resume } = useCompression();
  if (!running && waiting) {
    return (
      <Animated.View entering={FadeInDown} exiting={FadeOutUp} style={{ marginBottom: 8 }}>
        <Card tone="amber" style={{ paddingVertical: 12 }}>
          <Row gap={10}>
            <Icon name="pause" size={16} color={c.amberText} />
            <Pressable accessibilityRole="button" accessibilityLabel="Open compression" onPress={() => router.push('/compressing')} style={{ flex: 1 }}>
              <T variant="small" style={{ fontWeight: '700' }}>
                Compression paused
              </T>
              <T variant="caption" color={c.textSec}>
                {WAITING_TEXT[waiting] ?? WAITING_TEXT.closed}
              </T>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={resume} hitSlop={12}>
              <T variant="small" color={c.amberText} style={{ fontWeight: '800' }}>
                Resume
              </T>
            </Pressable>
          </Row>
        </Card>
      </Animated.View>
    );
  }
  if (!running || !status) return null;
  return (
    <Animated.View entering={FadeInDown} exiting={FadeOutUp} style={{ marginBottom: 8 }}>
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
