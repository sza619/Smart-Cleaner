import { useEvent } from 'expo';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { memo, useEffect, useImperativeHandle, useState, type Ref } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector, usePanGesture, useTapGesture, type SingleGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';

import { formatDuration } from '@/lib/format';
import { useActions, useSettings } from '@/lib/store';
import type { LibItem } from '@/lib/types';
import { Icon } from './Icon';
import { T } from './ui';

const NO_GESTURES: SingleGesture[] = [];

export type CardVideoHandle = { toggle: () => void };

type Props = {
  item: LibItem;
  /** Card gestures the video controls take precedence over. */
  cardGestures: SingleGesture[];
  ref?: Ref<CardVideoHandle>;
};

/**
 * Video playback for the top swipe card. Nothing is loaded until the first tap,
 * so swiping past videos costs nothing. Tap the card to play or pause.
 * The player is released as soon as the card goes away.
 */
function CardVideoImpl({ item, cardGestures, ref }: Props) {
  const [started, setStarted] = useState(false);
  const [player, setPlayer] = useState<VideoPlayer | null>(null);

  useImperativeHandle(ref, () => ({
    toggle: () => {
      if (!started) {
        setStarted(true);
        return;
      }
      if (!player) return;
      if (player.playing) player.pause();
      else player.play();
    },
  }));

  if (!started) {
    return (
      <View pointerEvents="none" style={styles.center}>
        <View style={styles.bigPlay}>
          <Icon name="play" size={34} color="#FFFFFF" filled />
        </View>
        <T variant="caption" color="#FFFFFF" style={styles.hint}>
          Tap to play
        </T>
      </View>
    );
  }
  return <Player item={item} cardGestures={cardGestures} onPlayer={setPlayer} />;
}

function Player({
  item,
  cardGestures,
  onPlayer,
}: {
  item: LibItem;
  cardGestures: SingleGesture[];
  onPlayer: (p: VideoPlayer) => void;
}) {
  const { videoMuted } = useSettings();
  const player = useVideoPlayer(item.id, (p) => {
    p.loop = true;
    p.muted = videoMuted;
    p.timeUpdateEventInterval = 0.25;
    p.play();
  });
  useEffect(() => {
    onPlayer(player);
  }, [player, onPlayer]);
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const { updateSettings } = useActions();
  // expo-video's player is controlled through property setters, called here from event handlers (not render).
  const setMuted = (m: boolean) => {
    // eslint-disable-next-line react-hooks/immutability
    player.muted = m;
    updateSettings({ videoMuted: m });
  };
  const seekTo = (seconds: number) => {
    // eslint-disable-next-line react-hooks/immutability
    player.currentTime = seconds;
  };

  return (
    <>
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="contain"
        nativeControls={false}
        surfaceType="textureView"
        pointerEvents="none"
      />
      {!isPlaying ? (
        <View pointerEvents="none" style={styles.center}>
          <View style={styles.bigPlay}>
            <Icon name="play" size={34} color="#FFFFFF" filled />
          </View>
        </View>
      ) : null}
      <VideoControls player={player} item={item} cardGestures={cardGestures} setMuted={setMuted} seekTo={seekTo} />
    </>
  );
}

/** Seek bar, time and sound button. */
export function VideoControls({
  player,
  item,
  cardGestures = NO_GESTURES,
  setMuted,
  seekTo,
  style,
}: {
  player: VideoPlayer;
  item: LibItem;
  cardGestures?: SingleGesture[];
  style?: StyleProp<ViewStyle>;
  setMuted: (m: boolean) => void;
  seekTo: (seconds: number) => void;
}) {
  const { muted } = useEvent(player, 'mutedChange', { muted: player.muted });
  const { currentTime } = useEvent(player, 'timeUpdate', {
    currentTime: player.currentTime,
    currentLiveTimestamp: null,
    currentOffsetFromLive: null,
    bufferedPosition: 0,
  });
  const [barWidth, setBarWidth] = useState(1);
  const [dragFraction, setDragFraction] = useState<number | null>(null);
  const duration = player.duration > 0 ? player.duration : item.duration / 1000;

  const toggleMute = () => setMuted(!player.muted);
  const seek = (fraction: number, final: boolean) => {
    const f = Math.max(0, Math.min(1, fraction));
    if (final) {
      setDragFraction(null);
      if (duration > 0) seekTo(f * duration);
    } else {
      setDragFraction(f);
    }
  };

  const muteTap = useTapGesture({
    block: cardGestures,
    onActivate: () => {
      'worklet';
      scheduleOnRN(toggleMute);
    },
  });
  const scrub = usePanGesture({
    minDistance: 0,
    block: cardGestures,
    onActivate: (e) => {
      'worklet';
      scheduleOnRN(seek, e.x / barWidth, false);
    },
    onUpdate: (e) => {
      'worklet';
      scheduleOnRN(seek, e.x / barWidth, false);
    },
    onDeactivate: (e) => {
      'worklet';
      scheduleOnRN(seek, e.x / barWidth, true);
    },
  });

  const progress = dragFraction ?? (duration > 0 ? Math.min(1, currentTime / duration) : 0);

  return (
    <View style={[styles.controls, style]}>
      <T variant="caption" color="#FFFFFF" style={styles.time}>
        {formatDuration(progress * duration * 1000)}
      </T>
      <GestureDetector gesture={scrub}>
        <View
          style={styles.barHit}
          onLayout={(e) => setBarWidth(Math.max(1, e.nativeEvent.layout.width))}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Video position"
          accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
        >
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${progress * 100}%` }]} />
          </View>
          <View style={[styles.knob, { left: `${progress * 100}%` }]} />
        </View>
      </GestureDetector>
      <T variant="caption" color="#FFFFFF" style={styles.time}>
        {formatDuration(duration * 1000)}
      </T>
      <GestureDetector gesture={muteTap}>
        <View style={styles.mute} accessible accessibilityRole="button" accessibilityLabel={muted ? 'Unmute' : 'Mute'}>
          <Icon name={muted ? 'volumeOff' : 'volume'} size={18} color="#FFFFFF" />
        </View>
      </GestureDetector>
    </View>
  );
}

export const CardVideo = memo(CardVideoImpl);

const styles = StyleSheet.create({
  center: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 8 },
  bigPlay: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: 'rgba(10,10,16,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 4,
  },
  hint: { fontWeight: '700', textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 },
  controls: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 84,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: 'rgba(10,10,16,0.72)',
  },
  time: { fontVariant: ['tabular-nums'], fontWeight: '600', minWidth: 34, textAlign: 'center' },
  barHit: { flex: 1, height: 32, justifyContent: 'center' },
  track: { height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.3)', overflow: 'hidden' },
  fill: { height: 4, backgroundColor: '#FFFFFF' },
  knob: { position: 'absolute', width: 14, height: 14, borderRadius: 7, marginLeft: -7, backgroundColor: '#FFFFFF' },
  mute: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
});
