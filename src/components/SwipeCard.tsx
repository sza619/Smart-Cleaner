import { Image } from 'expo-image';
import { useImperativeHandle, useRef, type Ref } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { agoLabel, formatBytes, formatDate } from '@/lib/format';
import { fonts, useTheme } from '@/lib/theme';
import type { Decision, LibItem } from '@/lib/types';
import { CardVideo, type CardVideoHandle } from './CardVideo';
import { Icon } from './Icon';
import { Thumb } from './Thumb';
import { T } from './ui';

export type SwipeCardHandle = { fling: (d: Decision) => void };

type Props = {
  item: LibItem;
  bytes: number;
  exact: boolean;
  remaining: number;
  onDecision: (d: Decision) => void;
  onDragStart?: () => void;
  ref?: Ref<SwipeCardHandle>;
};

const DECISION_KEEP = 1;
const DECISION_TRASH = 2;
const DECISION_FAV = 3;

function decode(code: number): Decision {
  return code === DECISION_KEEP ? 'keep' : code === DECISION_TRASH ? 'trash' : 'fav';
}

/** The draggable top card of a swipe session. Right = keep, left = trash, up = favorite. */
export function SwipeCard({ item, bytes, exact, remaining, onDecision, onDragStart, ref }: Props) {
  const c = useTheme();
  const { width, height } = useWindowDimensions();
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const busy = useSharedValue(0);
  const threshold = width * 0.27;
  const flyX = width * 1.4;
  const flyY = height * 1.1;

  const finish = (code: number) => onDecision(decode(code));

  const flingTo = (code: number) => {
    'worklet';
    if (busy.value) return;
    busy.set(1);
    const done = (ok?: boolean) => {
      'worklet';
      if (ok !== false) scheduleOnRN(finish, code);
    };
    if (code === DECISION_KEEP) {
      tx.set(withTiming(flyX, { duration: 230 }, done));
      ty.set(withTiming(ty.value + 30, { duration: 230 }));
    } else if (code === DECISION_TRASH) {
      tx.set(withTiming(-flyX, { duration: 230 }, done));
      ty.set(withTiming(ty.value + 30, { duration: 230 }));
    } else {
      ty.set(withTiming(-flyY, { duration: 260 }, done));
    }
  };

  useImperativeHandle(ref, () => ({
    fling: (d: Decision) => flingTo(d === 'keep' ? DECISION_KEEP : d === 'trash' ? DECISION_TRASH : DECISION_FAV),
  }));

  const notifyStart = () => onDragStart?.();

  const pan = usePanGesture({
    minDistance: 6,
    onActivate: () => {
      'worklet';
      if (onDragStart) scheduleOnRN(notifyStart);
    },
    onUpdate: (e) => {
      'worklet';
      if (busy.value) return;
      tx.set(e.translationX);
      ty.set(e.translationY);
    },
    onDeactivate: (e) => {
      'worklet';
      if (busy.value) return;
      const x = e.translationX;
      const y = e.translationY;
      const vx = e.velocityX;
      const vy = e.velocityY;
      const horizontal = Math.abs(x) >= Math.abs(y);
      if (horizontal && (x > threshold || (vx > 900 && x > 40))) {
        flingTo(DECISION_KEEP);
      } else if (horizontal && (x < -threshold || (vx < -900 && x < -40))) {
        flingTo(DECISION_TRASH);
      } else if (!horizontal && (y < -threshold || (vy < -900 && y < -40))) {
        flingTo(DECISION_FAV);
      } else {
        tx.set(withSpring(0, { damping: 18, stiffness: 220 }));
        ty.set(withSpring(0, { damping: 18, stiffness: 220 }));
      }
    },
  });

  // Tapping a video card plays or pauses it; a drag still swipes.
  const videoRef = useRef<CardVideoHandle>(null);
  const isVideo = item.kind === 'video';
  const toggleVideo = () => videoRef.current?.toggle();
  const tap = useTapGesture({
    enabled: isVideo,
    maxDistance: 10,
    onActivate: () => {
      'worklet';
      scheduleOnRN(toggleVideo);
    },
  });
  const gesture = useCompetingGestures(pan, tap);

  const cardStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { rotate: `${interpolate(tx.value, [-width, 0, width], [-14, 0, 14], Extrapolation.CLAMP)}deg` },
    ],
  }));
  const keepStyle = useAnimatedStyle(() => ({
    opacity: interpolate(tx.value, [20, threshold], [0, 1], Extrapolation.CLAMP),
  }));
  const trashStyle = useAnimatedStyle(() => ({
    opacity: interpolate(tx.value, [-threshold, -20], [1, 0], Extrapolation.CLAMP),
  }));
  const favStyle = useAnimatedStyle(() => ({
    opacity:
      Math.abs(ty.value) > Math.abs(tx.value)
        ? interpolate(ty.value, [-threshold, -20], [1, 0], Extrapolation.CLAMP)
        : 0,
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessible
        accessibilityLabel={`${item.kind === 'video' ? 'Video' : 'Photo'} from ${formatDate(item.created)}, ${formatBytes(bytes)}`}
        accessibilityHint={`Swipe right to keep, left to delete, up to favorite${isVideo ? '. Tap to play or pause' : ''}`}
        style={[styles.card, { backgroundColor: c.surface, borderColor: c.borderStrong }, cardStyle]}
      >
        <Image source={{ uri: item.id }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={40} cachePolicy="memory" />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: c.scheme === 'dark' ? 'rgba(10,10,16,0.45)' : 'rgba(20,20,28,0.3)' }]} />
        <Thumb item={item} style={StyleSheet.absoluteFill} contentFit="contain" showBadges={false} priority="high" />
        {isVideo ? <CardVideo ref={videoRef} item={item} cardGestures={[pan, tap]} /> : null}

        <View style={styles.topRow} pointerEvents="none">
          <View style={styles.chip}>
            <T variant="caption" color="#FFFFFF" style={{ fontWeight: '700', letterSpacing: 0.6 }}>
              {agoLabel(item.created)}
            </T>
          </View>
          <View style={styles.chip}>
            <T variant="caption" color="#FFFFFF" style={{ fontWeight: '700' }}>
              {exact ? '' : '≈ '}
              {formatBytes(bytes)}
            </T>
          </View>
        </View>

        <View style={styles.footer} pointerEvents="none">
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {item.kind === 'video' ? <Icon name="video" size={16} color="#FFFFFF" /> : null}
              {item.live ? <Icon name="live" size={16} color="#FFFFFF" /> : null}
              <T variant="bodyStrong" color="#FFFFFF" numberOfLines={1} style={{ flexShrink: 1 }}>
                {item.filename || (item.kind === 'video' ? 'Video' : 'Photo')}
              </T>
            </View>
            <T variant="small" color="#D6D6E2">
              {formatDate(item.created)}
              {item.width && item.height ? ` · ${item.width}×${item.height}` : ''}
            </T>
          </View>
          <T variant="small" color="#D6D6E2">
            {remaining} left
          </T>
        </View>

        <Animated.View pointerEvents="none" style={[styles.stamp, styles.stampLeft, { borderColor: c.keep }, keepStyle]}>
          <Icon name="check" size={22} color={c.keep} strokeWidth={3} />
          <T style={[styles.stampText, { color: c.keep }]}>KEEP</T>
        </Animated.View>
        <Animated.View pointerEvents="none" style={[styles.stamp, styles.stampRight, { borderColor: c.del }, trashStyle]}>
          <Icon name="trash" size={22} color={c.del} strokeWidth={2.6} />
          <T style={[styles.stampText, { color: c.del }]}>DELETE</T>
        </Animated.View>
        <Animated.View pointerEvents="none" style={[styles.stamp, styles.stampCenter, { borderColor: c.amber }, favStyle]}>
          <Icon name="star" size={22} color={c.amber} strokeWidth={2.6} filled />
          <T style={[styles.stampText, { color: c.amber }]}>FAVORITE</T>
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

/** Static card shown behind the top card. */
export function BackCard({ item, depth }: { item: LibItem; depth: 1 | 2 }) {
  const c = useTheme();
  const inset = depth * 9;
  return (
    <View
      pointerEvents="none"
      style={[
        styles.card,
        {
          left: inset,
          right: inset,
          top: depth * 11,
          bottom: -depth * 7,
          backgroundColor: c.surfaceAlt,
          borderColor: c.border,
          opacity: depth === 1 ? 1 : 0.7,
        },
      ]}
    >
      {depth === 1 ? <Thumb item={item} style={StyleSheet.absoluteFill} showBadges={false} priority="low" /> : null}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: c.scheme === 'dark' ? 'rgba(10,10,16,0.55)' : 'rgba(255,255,255,0.45)' }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 30,
    borderWidth: 1,
    overflow: 'hidden',
  },
  topRow: {
    position: 'absolute',
    top: 14,
    left: 14,
    right: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(10,10,16,0.72)',
  },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 18,
    paddingVertical: 16,
    backgroundColor: 'rgba(10,10,16,0.78)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  stamp: {
    position: 'absolute',
    top: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: 3,
    backgroundColor: 'rgba(10,10,16,0.72)',
  },
  stampLeft: { left: 20, transform: [{ rotate: '-12deg' }] },
  stampRight: { right: 20, transform: [{ rotate: '12deg' }] },
  stampCenter: { alignSelf: 'center', left: '28%', top: '40%' },
  stampText: { fontFamily: fonts.display, fontSize: 22, letterSpacing: 1.5 },
});
