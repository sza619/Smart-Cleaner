import { memo, useEffect, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { useTheme } from '@/lib/theme';
import { Icon, type IconName } from './Icon';
import { T } from './ui';

/** A progress bar that glides to each new value, with a shimmer while work is running. */
function SmoothBarImpl({
  value,
  height = 8,
  color,
  active = true,
  indeterminate = false,
}: {
  value: number;
  height?: number;
  color?: string;
  active?: boolean;
  indeterminate?: boolean;
}) {
  const c = useTheme();
  const width = useSharedValue(0);
  const shimmer = useSharedValue(0);
  const track = useSharedValue(0);
  const v = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));

  useEffect(() => {
    width.value = withTiming(v, { duration: 450, easing: Easing.out(Easing.cubic) });
  }, [v, width]);

  useEffect(() => {
    if (!active) {
      cancelAnimation(shimmer);
      shimmer.value = 0;
      return;
    }
    shimmer.value = 0;
    shimmer.value = withRepeat(withTiming(1, { duration: 1400, easing: Easing.inOut(Easing.quad) }), -1, false);
    return () => cancelAnimation(shimmer);
  }, [active, shimmer]);

  const fill = useAnimatedStyle(() => {
    const w = track.value;
    if (indeterminate) return { width: w * 0.35, transform: [{ translateX: -w * 0.35 + shimmer.value * w * 1.35 }] };
    return { width: w * width.value, transform: [{ translateX: 0 }] };
  });
  const glint = useAnimatedStyle(() => {
    const w = track.value;
    return {
      width: w * 0.3,
      opacity: indeterminate ? 0 : 0.3 * (1 - Math.abs(shimmer.value * 2 - 1)),
      transform: [{ translateX: -w * 0.3 + shimmer.value * w * 1.3 }],
    };
  });

  return (
    <View
      onLayout={(e) => {
        track.value = e.nativeEvent.layout.width;
      }}
      style={{ height, borderRadius: height / 2, backgroundColor: c.track, overflow: 'hidden' }}
    >
      <Animated.View style={[{ height, borderRadius: height / 2, backgroundColor: color ?? c.accent, overflow: 'hidden' }, fill]}>
        <Animated.View style={[{ position: 'absolute', top: 0, bottom: 0, left: 0, backgroundColor: '#FFFFFF' }, glint]} />
      </Animated.View>
    </View>
  );
}

export const SmoothBar = memo(SmoothBarImpl);

/** An icon in a softly pulsing halo: shows that work is going on even when numbers move slowly. */
function PulseOrbImpl({ icon, color, size = 64, active = true }: { icon: IconName; color?: string; size?: number; active?: boolean }) {
  const c = useTheme();
  const tint = color ?? c.accent;
  const pulse = useSharedValue(0);
  const spin = useSharedValue(0);

  useEffect(() => {
    if (!active) {
      cancelAnimation(pulse);
      cancelAnimation(spin);
      pulse.value = withTiming(0);
      return;
    }
    pulse.value = withRepeat(withSequence(withTiming(1, { duration: 1100, easing: Easing.out(Easing.quad) }), withTiming(0, { duration: 0 })), -1);
    spin.value = withRepeat(withTiming(1, { duration: 2400, easing: Easing.linear }), -1);
    return () => {
      cancelAnimation(pulse);
      cancelAnimation(spin);
    };
  }, [active, pulse, spin]);

  const halo = useAnimatedStyle(() => ({ opacity: 0.45 * (1 - pulse.value), transform: [{ scale: 1 + pulse.value * 0.55 }] }));
  const ring = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin.value * 360}deg` }] }));

  return (
    <View style={{ width: size * 1.6, height: size * 1.6, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={[{ position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: tint }, halo]} />
      {active ? (
        <Animated.View
          style={[
            {
              position: 'absolute',
              width: size + 14,
              height: size + 14,
              borderRadius: (size + 14) / 2,
              borderWidth: 2,
              borderColor: 'transparent',
              borderTopColor: tint,
              borderRightColor: tint,
            },
            ring,
          ]}
        />
      ) : null}
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: tint, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={size * 0.44} color="#FFFFFF" />
      </View>
    </View>
  );
}

export const PulseOrb = memo(PulseOrbImpl);

/** A big number with a caption, for progress screens. */
export function Stat({ value, label, color }: { value: string; label: string; color?: string }) {
  const c = useTheme();
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
      <T variant="stat" color={color} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </T>
      <T variant="caption" color={c.muted} numberOfLines={1}>
        {label}
      </T>
    </View>
  );
}

/** Line telling the user they can leave: the job continues in the background. */
export function BackgroundNote({ children }: { children?: ReactNode }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
      <Icon name="info" size={14} color={c.muted} />
      <T variant="caption" color={c.muted} style={{ flex: 1 }}>
        {children ?? 'You can leave this screen or switch apps. It keeps going and shows progress in a notification.'}
      </T>
    </View>
  );
}
