import { useEvent } from 'expo';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useVideoPlayer, VideoView } from 'expo-video';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { AppState, FlatList, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, useExclusiveGestures, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, { FadeInDown, FadeOutDown, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { VideoControls } from '@/components/CardVideo';
import { ACTION_META, actionColors } from '@/components/ChoiceThumb';
import { Icon, type IconName } from '@/components/Icon';
import { Button, EmptyState, Screen, T, useHaptics } from '@/components/ui';
import { useCompressionControl } from '@/lib/compression';
import { BackgroundWork, DeviceStorage } from '@/lib/deviceStorage';
import { formatBytes, formatCount, formatDate, formatDuration } from '@/lib/format';
import { useActions, useSettings, useSizes } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import type { LibItem, PhotoAction } from '@/lib/types';
import { useEmptyTrash } from '@/lib/useEmptyTrash';
import { useFolders } from '@/lib/useFolders';
import { kindOf, openElsewhere } from '@/lib/preview';
import { currentViewer } from '@/lib/viewer';

const MAX_ZOOM = 6;
/** The sharper copy shown when zoomed in is this much larger than the screen. */
const HI_RES = 2.5;
const VIEWABILITY = { itemVisiblePercentThreshold: 60 };
const ACTIONS: PhotoAction[] = ['keep', 'compress', 'trash'];

export default function Viewer() {
  const [session] = useState(currentViewer);
  if (!session) {
    return (
      <Screen>
        <EmptyState icon="image" title="Nothing to show" body="Open a photo or video from the gallery." action={<Button label="Go home" onPress={() => router.replace('/')} />} />
      </Screen>
    );
  }
  return <ViewerPages session={session} />;
}

function ViewerPages({ session }: { session: NonNullable<ReturnType<typeof currentViewer>> }) {
  const { mode, choice, pick } = session;
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const haptic = useHaptics();
  const { width, height } = useWindowDimensions();
  const { trashMany, restore, ensureSizes } = useActions();
  const { sizeOf } = useSizes();
  const { compressLevel } = useSettings();
  const compression = useCompressionControl();
  const empty = useEmptyTrash();
  const folders = useFolders();
  const list = useRef<FlatList<LibItem>>(null);
  const [items, setItems] = useState(session.items);
  const [index, setIndex] = useState(session.index);
  const [chrome, setChrome] = useState(true);
  const [details, setDetails] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [undo, setUndo] = useState<{ item: LibItem; at: number } | null>(null);
  // Choices and ticks made here; the screen underneath is told right away as well.
  const [choices, setChoices] = useState<Record<string, PhotoAction>>({});
  const [ticks, setTicks] = useState<Record<string, boolean>>({});

  const item: LibItem | undefined = items[Math.min(index, items.length - 1)];
  const isFile = !!item && item.id.startsWith('file:');

  useEffect(() => {
    if (item && !isFile) ensureSizes([item]);
  }, [item, isFile, ensureSizes]);

  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 5000);
    return () => clearTimeout(t);
  }, [undo]);

  const close = useCallback(() => (router.canGoBack() ? router.back() : router.replace('/')), []);

  // Stay on the same item when the phone is rotated.
  const indexRef = useRef(index);
  useEffect(() => {
    indexRef.current = index;
  }, [index]);
  useEffect(() => {
    list.current?.scrollToOffset({ offset: indexRef.current * width, animated: false });
  }, [width]);

  const onViewable = useCallback(({ viewableItems }: { viewableItems: { index?: number | null }[] }) => {
    const at = viewableItems[0]?.index;
    if (typeof at === 'number') {
      setIndex(at);
      setZoomed(false);
    }
  }, []);

  /** Takes an item out of the viewer; the next one slides into its place. */
  const drop = (gone: LibItem) => {
    const next = items.filter((i) => i.id !== gone.id);
    if (!next.length) {
      close();
      return;
    }
    const at = Math.min(index, next.length - 1);
    setItems(next);
    setIndex(at);
    setZoomed(false);
    if (at !== index) list.current?.scrollToOffset({ offset: at * width, animated: false });
  };

  const trash = () => {
    if (!item) return;
    haptic('medium');
    trashMany([item]);
    setUndo({ item, at: index });
    drop(item);
  };

  const undoTrash = () => {
    if (!undo) return;
    haptic('light');
    restore([undo.item.id]);
    const next = [...items];
    next.splice(undo.at, 0, undo.item);
    setItems(next);
    setIndex(undo.at);
    setUndo(null);
    requestAnimationFrame(() => list.current?.scrollToOffset({ offset: undo.at * width, animated: false }));
  };

  const putBack = () => {
    if (!item) return;
    haptic('light');
    restore([item.id]);
    drop(item);
  };

  const compress = () => {
    if (!item) return;
    const ok = compression.start({ items: [{ item, set: item.id, bytes: sizeOf(item) }], level: compressLevel });
    haptic(ok ? 'success' : 'warning');
  };

  const toggleChrome = useCallback(() => setChrome((v) => !v), []);

  const renderItem = useCallback(
    ({ item: it, index: i }: { item: LibItem; index: number }) => (
      <View style={{ width, height }}>
        {it.kind === 'video' ? (
          <VideoPage item={it} active={i === index} chrome={chrome} onTap={toggleChrome} bottom={insets.bottom + 92} />
        ) : (
          <ZoomPhoto item={it} width={width} height={height} active={i === index} onTap={toggleChrome} onZoom={setZoomed} />
        )}
      </View>
    ),
    [width, height, index, chrome, toggleChrome, insets.bottom]
  );

  if (!item) return <View style={{ flex: 1, backgroundColor: '#000' }} />;

  const queued = compression.queued.has(item.id);
  const canCompress = !isFile && !item.live && (item.kind === 'photo' ? !/\.(gif|webp)$/i.test(item.filename) : BackgroundWork.available);
  const action = choice ? (choices[item.id] ?? choice.get(item.id)) : null;
  const ticked = pick ? (ticks[item.id] ?? pick.isOn(item.id)) : false;
  const folder = isFile ? item.folder : folders.nameOf(item);

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <StatusBar style="light" hidden={!chrome} />
      <FlatList
        ref={list}
        data={items}
        keyExtractor={(i) => i.id}
        renderItem={renderItem}
        horizontal
        pagingEnabled
        scrollEnabled={!zoomed}
        showsHorizontalScrollIndicator={false}
        initialScrollIndex={session.index}
        getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
        onViewableItemsChanged={onViewable}
        viewabilityConfig={VIEWABILITY}
        initialNumToRender={1}
        maxToRenderPerBatch={2}
        windowSize={3}
      />

      {chrome ? (
        <View style={[styles.top, { paddingTop: insets.top + 6 }]} pointerEvents="box-none">
          <RoundButton icon="close" label="Close" onPress={close} />
          <View style={{ flex: 1, alignItems: 'center' }} pointerEvents="none">
            <T variant="small" color="#fff" style={{ fontWeight: '700' }}>
              {formatDate(item.created)}
            </T>
            <T variant="caption" color="rgba(255,255,255,0.75)">
              {formatCount(index + 1)} of {formatCount(items.length)} · {formatBytes(isFile ? (item.bytes ?? 0) : sizeOf(item))}
            </T>
          </View>
          <RoundButton icon="info" label="Details" onPress={() => setDetails((v) => !v)} active={details} />
        </View>
      ) : null}

      {chrome ? (
        <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]} pointerEvents="box-none">
          {details ? (
            <Animated.View entering={FadeInDown.duration(180)} exiting={FadeOutDown.duration(140)} style={styles.panel}>
              <Detail label="Name" value={item.filename || '—'} />
              <Detail label={isFile ? 'Changed' : 'Taken'} value={`${formatDate(item.created)}, ${new Date(item.created).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`} />
              <Detail label="Size" value={formatBytes(isFile ? (item.bytes ?? 0) : sizeOf(item))} />
              {item.width > 0 ? <Detail label="Resolution" value={`${item.width} × ${item.height}`} /> : null}
              {item.kind === 'video' && item.duration > 0 ? <Detail label="Length" value={formatDuration(item.duration)} /> : null}
              {folder ? <Detail label="Folder" value={folder} /> : null}
            </Animated.View>
          ) : null}

          {undo ? (
            <Animated.View entering={FadeInDown.duration(180)} exiting={FadeOutDown.duration(140)} style={[styles.panel, styles.undo]}>
              <T variant="small" color="#fff" style={{ flex: 1 }} numberOfLines={1}>
                Moved to trash
              </T>
              <Pressable accessibilityRole="button" onPress={undoTrash} hitSlop={12}>
                <T variant="small" color={c.scheme === 'dark' ? c.accentText : '#B3A0FF'} style={{ fontWeight: '800' }}>
                  Undo
                </T>
              </Pressable>
            </Animated.View>
          ) : null}

          {choice && action ? (
            <View style={styles.bar}>
              {ACTIONS.map((a) => {
                const on = a === action;
                const tone = actionColors(c, a);
                return (
                  <Pressable
                    key={a}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={ACTION_META[a].label}
                    onPress={() => {
                      haptic('select');
                      setChoices((p) => ({ ...p, [item.id]: a }));
                      choice.set(item.id, a);
                    }}
                    style={[styles.choice, { backgroundColor: on ? tone.bg : 'transparent' }]}
                  >
                    <Icon name={ACTION_META[a].icon} size={17} color={on ? tone.fg : '#fff'} strokeWidth={2.4} />
                    <T variant="small" color={on ? tone.fg : '#fff'} style={{ fontWeight: '700' }}>
                      {ACTION_META[a].label}
                    </T>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <View style={styles.bar}>
              {pick ? (
                <BarButton
                  icon={ticked ? 'check' : 'target'}
                  label={ticked ? 'Selected' : 'Select'}
                  tint={ticked ? c.del : '#fff'}
                  onPress={() => {
                    haptic('select');
                    setTicks((p) => ({ ...p, [item.id]: !ticked }));
                    pick.toggle(item.id);
                  }}
                />
              ) : null}
              {mode === 'browse' ? <BarButton icon="trash" label="Trash" onPress={trash} tint="#FF8A9B" /> : null}
              {mode === 'browse' && canCompress ? (
                <BarButton icon="compress" label={queued ? 'In queue' : 'Compress'} onPress={compress} disabled={queued} />
              ) : null}
              {mode === 'trash' ? <BarButton icon="restore" label="Restore" onPress={putBack} /> : null}
              {mode === 'trash' ? (
                <BarButton
                  icon="trash"
                  label="Delete"
                  tint="#FF8A9B"
                  disabled={empty.busy}
                  onPress={() => empty.run(1, sizeOf(item), [item.id], () => drop(item))}
                />
              ) : null}
              {isFile ? <BarButton icon="share" label="Open with" onPress={() => openElsewhere(decodeURIComponent(item.id.slice('file://'.length)))} /> : null}
              {DeviceStorage.canShare && !isFile ? (
                <BarButton icon="share" label="Share" onPress={() => DeviceStorage.shareMedia([item.id], item.kind === 'video' ? 'video/*' : 'image/*')} />
              ) : null}
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}

/** A photo that can be pinched, dragged while zoomed, and double-tapped to zoom in or out. */
const ZoomPhoto = memo(function ZoomPhoto({
  item,
  width,
  height,
  active,
  onTap,
  onZoom,
}: {
  item: LibItem;
  width: number;
  height: number;
  active: boolean;
  onTap: () => void;
  onZoom: (z: boolean) => void;
}) {
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const start = useSharedValue({ scale: 1, x: 0, y: 0 });
  const [zoomed, setZoomed] = useState(false);
  const [failed, setFailed] = useState(false);

  const changeZoom = useCallback(
    (z: boolean) => {
      setZoomed(z);
      onZoom(z);
    },
    [onZoom]
  );

  // Back to normal when swiped away.
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (!active) setZoomed(false);
  }
  useEffect(() => {
    if (active) return;
    scale.set(1);
    x.set(0);
    y.set(0);
  }, [active, scale, x, y]);

  const clampTo = (v: number, side: number, s: number) => {
    'worklet';
    const max = Math.max(0, (side * (s - 1)) / 2);
    return Math.max(-max, Math.min(max, v));
  };

  const pinch = usePinchGesture({
    onActivate: () => {
      'worklet';
      start.set({ scale: scale.get(), x: x.get(), y: y.get() });
      scheduleOnRN(changeZoom, true);
    },
    onUpdate: (e) => {
      'worklet';
      const from = start.get();
      const s = Math.max(0.8, Math.min(MAX_ZOOM, from.scale * e.scale));
      // Keep the point between the fingers in place.
      const fx = e.focalX - width / 2;
      const fy = e.focalY - height / 2;
      const k = s / from.scale;
      scale.set(s);
      x.set(clampTo(fx - (fx - from.x) * k, width, s));
      y.set(clampTo(fy - (fy - from.y) * k, height, s));
    },
    onDeactivate: () => {
      'worklet';
      if (scale.get() < 1.05) {
        scale.set(withTiming(1));
        x.set(withTiming(0));
        y.set(withTiming(0));
        scheduleOnRN(changeZoom, false);
      }
    },
  });

  const pan = usePanGesture({
    enabled: zoomed,
    onActivate: () => {
      'worklet';
      start.set({ scale: scale.get(), x: x.get(), y: y.get() });
    },
    onUpdate: (e) => {
      'worklet';
      const from = start.get();
      x.set(clampTo(from.x + e.translationX, width, scale.get()));
      y.set(clampTo(from.y + e.translationY, height, scale.get()));
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onActivate: (e) => {
      'worklet';
      const zoomIn = scale.get() < 1.2;
      const s = zoomIn ? 2.5 : 1;
      scale.set(withTiming(s));
      x.set(withTiming(zoomIn ? clampTo((width / 2 - e.x) * (s - 1), width, s) : 0));
      y.set(withTiming(zoomIn ? clampTo((height / 2 - e.y) * (s - 1), height, s) : 0));
      scheduleOnRN(changeZoom, zoomIn);
    },
  });
  const singleTap = useTapGesture({
    onActivate: () => {
      'worklet';
      scheduleOnRN(onTap);
    },
  });
  const taps = useExclusiveGestures(doubleTap, singleTap);
  const moves = useSimultaneousGestures(pinch, pan);
  const gesture = useSimultaneousGestures(moves, taps);

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: scale.get() }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={{ width, height, overflow: 'hidden' }}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Photo ${item.filename}`}
      >
        <Animated.View style={[{ width, height }, style]}>
          {failed ? (
            <View style={styles.center}>
              <Icon name="image" size={40} color="#888" />
              <T variant="small" color="#aaa">
                Couldn&apos;t open this photo
              </T>
            </View>
          ) : (
            <Image source={{ uri: item.id }} style={{ width, height }} contentFit="contain" cachePolicy="memory" onError={() => setFailed(true)} accessibilityIgnoresInvertColors />
          )}
          {zoomed && active && !failed ? (
            // Decoded larger than the screen so details stay sharp, but never at the full 50 MP.
            <Image
              source={{ uri: item.id }}
              style={{
                position: 'absolute',
                width: width * HI_RES,
                height: height * HI_RES,
                left: (width - width * HI_RES) / 2,
                top: (height - height * HI_RES) / 2,
                transform: [{ scale: 1 / HI_RES }],
              }}
              contentFit="contain"
              cachePolicy="none"
              accessibilityIgnoresInvertColors
            />
          ) : null}
        </Animated.View>
      </View>
    </GestureDetector>
  );
});

/** A video. The player exists only while its page is on screen. */
const VideoPage = memo(function VideoPage({
  item,
  active,
  chrome,
  onTap,
  bottom,
}: {
  item: LibItem;
  active: boolean;
  chrome: boolean;
  onTap: () => void;
  bottom: number;
}) {
  return (
    <View style={{ flex: 1 }}>
      {isAudio(item) ? (
        <View style={[styles.center, { bottom: '45%' }]}>
          <Icon name="music" size={56} color="#fff" />
          <T variant="bodyStrong" color="#fff" style={{ textAlign: 'center' }} numberOfLines={3}>
            {item.filename}
          </T>
        </View>
      ) : (
        <Image source={{ uri: item.id }} style={StyleSheet.absoluteFill} contentFit="contain" cachePolicy="memory" accessibilityIgnoresInvertColors />
      )}
      {active ? <ActiveVideo item={item} chrome={chrome} onTap={onTap} bottom={bottom} /> : null}
    </View>
  );
});

/** Audio files play through the same page as videos. */
const isAudio = (item: LibItem) => kindOf(item.filename) === 'audio';

function ActiveVideo({ item, chrome, onTap, bottom }: { item: LibItem; chrome: boolean; onTap: () => void; bottom: number }) {
  const { videoMuted } = useSettings();
  const { updateSettings } = useActions();
  const audio = isAudio(item);
  const player = useVideoPlayer(item.id, (p) => {
    p.loop = !audio;
    p.muted = videoMuted && !audio;
    p.timeUpdateEventInterval = 0.25;
    p.play();
  });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const { status } = useEvent(player, 'statusChange', { status: player.status });

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') player.pause();
    });
    return () => sub.remove();
  }, [player]);

  // expo-video's player is controlled through property setters, called here from event handlers (not render).
  const setMuted = (m: boolean) => {
    // eslint-disable-next-line react-hooks/immutability
    player.muted = m;
    if (!audio) updateSettings({ videoMuted: m });
  };
  const seekTo = (seconds: number) => {
    // eslint-disable-next-line react-hooks/immutability
    player.currentTime = seconds;
  };

  return (
    <>
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="contain" nativeControls={false} surfaceType="textureView" pointerEvents="none" />
      <Pressable accessibilityRole="button" accessibilityLabel="Show or hide controls" onPress={onTap} style={StyleSheet.absoluteFill} />
      {status === 'error' ? (
        <View style={styles.center} pointerEvents="none">
          <T variant="small" color="#fff" style={{ textAlign: 'center' }}>
            Can&apos;t play this here. Try &quot;Open with&quot; below.
          </T>
        </View>
      ) : chrome || !isPlaying ? (
        <View style={styles.center} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
            onPress={() => {
              if (isPlaying) player.pause();
              // At the end of a recording, play starts it over.
              else if (audio && player.currentTime >= player.duration - 0.3) player.replay();
              else player.play();
            }}
            style={styles.play}
          >
            <Icon name={isPlaying ? 'pause' : 'play'} size={32} color="#fff" filled={!isPlaying} strokeWidth={3} />
          </Pressable>
        </View>
      ) : null}
      {chrome && status !== 'error' ? <VideoControls player={player} item={item} setMuted={setMuted} seekTo={seekTo} style={{ bottom }} /> : null}
    </>
  );
}

function RoundButton({ icon, label, onPress, active }: { icon: IconName; label: string; onPress: () => void; active?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [styles.round, { backgroundColor: active ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.45)', opacity: pressed ? 0.7 : 1 }]}
    >
      <Icon name={icon} size={20} color="#fff" strokeWidth={2.3} />
    </Pressable>
  );
}

function BarButton({ icon, label, onPress, tint = '#fff', disabled }: { icon: IconName; label: string; onPress: () => void; tint?: string; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({ flex: 1, height: 52, alignItems: 'center', justifyContent: 'center', gap: 3, opacity: disabled ? 0.45 : pressed ? 0.6 : 1 })}
    >
      <Icon name={icon} size={21} color={tint} strokeWidth={2.2} />
      <T variant="caption" color={tint} style={{ fontSize: 11, fontWeight: '600' }}>
        {label}
      </T>
    </Pressable>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 12 }}>
      <T variant="caption" color="rgba(255,255,255,0.65)" style={{ width: 78 }}>
        {label}
      </T>
      <T variant="caption" color="#fff" style={{ flex: 1, fontWeight: '600' }} selectable>
        {value}
      </T>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingBottom: 8, backgroundColor: 'rgba(0,0,0,0.35)' },
  bottom: { position: 'absolute', bottom: 0, left: 0, right: 0, paddingHorizontal: 12, gap: 8 },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  panel: { backgroundColor: 'rgba(20,20,28,0.94)', borderRadius: 18, padding: 14, gap: 7 },
  undo: { flexDirection: 'row', alignItems: 'center' },
  bar: { flexDirection: 'row', backgroundColor: 'rgba(20,20,28,0.9)', borderRadius: 20, padding: 6, gap: 4 },
  choice: { flex: 1, height: 48, borderRadius: 15, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' },
  center: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 24 },
  play: { width: 72, height: 72, borderRadius: 36, backgroundColor: 'rgba(10,10,16,0.55)', alignItems: 'center', justifyContent: 'center' },
});
