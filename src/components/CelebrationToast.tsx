import { useEffect } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useActions, useSessionInfo } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import { Icon, type IconName } from './Icon';
import { T, useHaptics } from './ui';

/** Shows unlocked badges, level-ups and quest completions one at a time. */
export function CelebrationToast() {
  const { celebrations } = useSessionInfo();
  const { dismissCelebration } = useActions();
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const haptic = useHaptics();
  const current = celebrations[0];

  useEffect(() => {
    if (!current) return;
    haptic('success');
    const t = setTimeout(() => dismissCelebration(current.key), 3400);
    return () => clearTimeout(t);
  }, [current, dismissCelebration, haptic]);

  if (!current) return null;
  const icon: IconName = current.kind === 'badge' ? 'trophy' : current.kind === 'level' ? 'levelUp' : 'target';
  const tint = current.kind === 'quest' ? c.amber : c.accent;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: insets.top + 8, left: 16, right: 16 }}>
      <Animated.View key={current.key} entering={FadeInUp.duration(260)} exiting={FadeOutUp.duration(200)}>
        <Pressable
          accessibilityRole="alert"
          accessibilityLabel={`${current.title}. ${current.subtitle}`}
          onPress={() => dismissCelebration(current.key)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            padding: 12,
            borderRadius: 20,
            backgroundColor: c.scheme === 'dark' ? '#1A1530' : '#FFFFFF',
            borderWidth: 1,
            borderColor: c.scheme === 'dark' ? '#3A2E6B' : c.border,
            shadowColor: '#000',
            shadowOpacity: 0.25,
            shadowRadius: 16,
            shadowOffset: { width: 0, height: 6 },
            elevation: 8,
          }}
        >
          <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: tint, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={icon} size={22} color={c.scheme === 'dark' ? '#0A0A10' : '#FFFFFF'} strokeWidth={2.3} />
          </View>
          <View style={{ flex: 1 }}>
            <T variant="bodyStrong" numberOfLines={1}>
              {current.title}
            </T>
            <T variant="small" color={c.textSec} numberOfLines={2}>
              {current.subtitle}
            </T>
          </View>
        </Pressable>
      </Animated.View>
    </View>
  );
}
