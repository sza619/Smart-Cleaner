import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, FlatList, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { Chip } from '@/components/Chip';
import { CompressionBanner } from '@/components/CompressionBanner';
import { Icon } from '@/components/Icon';
import { Thumb } from '@/components/Thumb';
import { Button, EmptyState, IconButton, Row, T, useHaptics } from '@/components/ui';
import { useCompressionControl } from '@/lib/compression';
import { BackgroundWork, DeviceStorage } from '@/lib/deviceStorage';
import { formatBytes, formatCount } from '@/lib/format';
import { itemAt, layoutGallery, MONTH_HEIGHT, type GalleryRow } from '@/lib/galleryRows';
import { useActions, useLibrary, usePersisted, useSettings, useSizes } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import type { LibItem } from '@/lib/types';
import { useFolders } from '@/lib/useFolders';
import { openViewer } from '@/lib/viewer';

const GAP = 2;
/** Dragging this close to the top or bottom edge scrolls the grid. */
const EDGE = 90;

type Filter = 'all' | 'photos' | 'videos' | 'screenshots' | { folder: string };

const same = (a: Filter, b: Filter) => (typeof a === 'object' && typeof b === 'object' ? a.folder === b.folder : a === b);

export default function Gallery() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const haptic = useHaptics();
  const { width } = useWindowDimensions();
  const { library } = useLibrary();
  const { trash } = usePersisted();
  const { sizeOf } = useSizes();
  const { trashMany, deleteForever } = useActions();
  const { compressLevel } = useSettings();
  const compression = useCompressionControl();
  const folders = useFolders();
  const [filter, setFilter] = useState<Filter>('all');
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const [selecting, setSelecting] = useState(false);
  const [busy, setBusy] = useState(false);

  const cols = Math.max(3, Math.floor(width / 105));
  const cell = (width - GAP * (cols - 1)) / cols;

  const items = useMemo(() => {
    const hidden = new Set(trash.map((t) => t.id));
    return library.items.filter((i) => {
      if (hidden.has(i.id)) return false;
      if (filter === 'all') return true;
      if (filter === 'photos') return i.kind === 'photo';
      if (filter === 'videos') return i.kind === 'video';
      if (filter === 'screenshots') return i.screenshot;
      return folders.nameOf(i) === filter.folder;
    });
  }, [library.items, trash, filter, folders]);

  const layout = useMemo(() => layoutGallery(items, cols, cell, GAP), [items, cols, cell]);

  // Items that went to the trash or were deleted leave the selection by themselves.
  const chosen = useMemo(() => (picked.size ? items.filter((i) => picked.has(i.id)) : []), [items, picked]);
  const bytes = useMemo(() => chosen.reduce((a, i) => a + sizeOf(i), 0), [chosen, sizeOf]);

  const stop = useCallback(() => {
    setSelecting(false);
    setPicked(new Set());
  }, []);

  // The back button leaves selection first.
  useEffect(() => {
    if (!selecting) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      stop();
      return true;
    });
    return () => sub.remove();
  }, [selecting, stop]);

  const list = useRef<FlatList<GalleryRow>>(null);
  const scrollY = useRef(0);
  const viewHeight = useRef(0);
  const drag = useRef<{ anchor: number; last: number; base: ReadonlySet<string>; x: number; y: number; timer: ReturnType<typeof setInterval> | null } | null>(null);
  const live = useRef({ items, layout, picked, selecting, cols, cell });
  useEffect(() => {
    live.current = { items, layout, picked, selecting, cols, cell };
  }, [items, layout, picked, selecting, cols, cell]);

  const stretchTo = useCallback((index: number) => {
    const d = drag.current;
    if (!d || index === d.last) return;
    d.last = index;
    const next = new Set(d.base);
    const all = live.current.items;
    for (let i = Math.min(d.anchor, index); i <= Math.max(d.anchor, index); i++) if (all[i]) next.add(all[i].id);
    setPicked(next);
  }, []);

  const hit = useCallback((x: number, y: number) => {
    const l = live.current;
    return itemAt(l.layout, x, y + scrollY.current, l.cols, l.cell, GAP);
  }, []);

  const dragStart = useCallback(
    (x: number, y: number) => {
      const at = hit(x, y);
      if (at === null) return;
      haptic('medium');
      setSelecting(true);
      drag.current = { anchor: at, last: -1, base: live.current.picked, x, y, timer: null };
      stretchTo(at);
    },
    [hit, haptic, stretchTo]
  );

  const dragMove = useCallback(
    (x: number, y: number) => {
      const d = drag.current;
      if (!d) return;
      d.x = x;
      d.y = y;
      const at = hit(x, y);
      if (at !== null) stretchTo(at);
      const speed = () => {
        const top = EDGE - d.y;
        const bottom = d.y - (viewHeight.current - EDGE);
        return top > 0 ? -Math.min(1, top / EDGE) : bottom > 0 ? Math.min(1, bottom / EDGE) : 0;
      };
      if (speed() !== 0 && !d.timer) {
        d.timer = setInterval(() => {
          const v = speed();
          if (v === 0) {
            if (d.timer) clearInterval(d.timer);
            d.timer = null;
            return;
          }
          const l = live.current.layout;
          const max = Math.max(0, l.offsets[l.rows.length] - viewHeight.current);
          scrollY.current = Math.max(0, Math.min(max, scrollY.current + v * 22));
          list.current?.scrollToOffset({ offset: scrollY.current, animated: false });
          const next = hit(d.x, d.y);
          if (next !== null) stretchTo(next);
        }, 16);
      }
    },
    [hit, stretchTo]
  );

  const dragEnd = useCallback(() => {
    if (drag.current?.timer) clearInterval(drag.current.timer);
    drag.current = null;
  }, []);
  useEffect(() => dragEnd, [dragEnd]);

  // Hold a photo, then slide over others to select them all.
  const pan = usePanGesture({
    activateAfterLongPress: 280,
    onActivate: (e) => {
      'worklet';
      scheduleOnRN(dragStart, e.x, e.y);
    },
    onUpdate: (e) => {
      'worklet';
      scheduleOnRN(dragMove, e.x, e.y);
    },
    onFinalize: () => {
      'worklet';
      scheduleOnRN(dragEnd);
    },
  });

  const press = useCallback(
    (index: number) => {
      const l = live.current;
      const it = l.items[index];
      if (!it) return;
      if (!l.selecting) {
        openViewer({ items: l.items, index, mode: 'browse' });
        return;
      }
      haptic('select');
      setPicked((prev) => {
        const next = new Set(prev);
        if (next.has(it.id)) next.delete(it.id);
        else next.add(it.id);
        return next;
      });
    },
    [haptic]
  );

  const toggleMonth = useCallback(
    (start: number, count: number) => {
      haptic('light');
      const ids = live.current.items.slice(start, start + count).map((i) => i.id);
      setSelecting(true);
      setPicked((prev) => {
        const next = new Set(prev);
        const all = ids.every((id) => next.has(id));
        for (const id of ids) {
          if (all) next.delete(id);
          else next.add(id);
        }
        return next;
      });
    },
    [haptic]
  );

  const renderItem = useCallback(
    ({ item: r }: { item: GalleryRow }) => {
      if (r.type === 'month') {
        const all = selecting && picked.size >= r.count && items.slice(r.start, r.start + r.count).every((i) => picked.has(i.id));
        return <MonthRow label={r.label} start={r.start} count={r.count} all={all} onToggle={toggleMonth} />;
      }
      return (
        <ItemsRow row={r} cell={cell} bits={selecting ? r.items.map((i) => (picked.has(i.id) ? '1' : '0')).join('') : ''} onPress={press} />
      );
    },
    [cell, selecting, picked, items, press, toggleMonth]
  );

  const n = chosen.length;
  const what = `${formatCount(n)} item${n === 1 ? '' : 's'}`;

  const toTrash = () => {
    trashMany(chosen);
    haptic('success');
    stop();
  };

  const forever = async () => {
    setBusy(true);
    try {
      const r = await deleteForever(chosen);
      if (r.ok) {
        haptic('success');
        stop();
      } else if (r.reason === 'cancelled') {
        Alert.alert('Nothing was deleted', 'The deletion was cancelled.');
      } else {
        Alert.alert('Try again in a moment', "Couldn't read your photo library right now. Nothing was deleted.");
      }
    } finally {
      setBusy(false);
    }
  };

  const askDelete = () => {
    haptic('warning');
    Alert.alert(`Delete ${what}?`, `${formatBytes(bytes)}. Items in the trash can be restored until you empty it. Deleting forever can't be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete forever', style: 'destructive', onPress: forever },
      { text: 'Move to trash', onPress: toTrash },
    ]);
  };

  const compressible = chosen.filter((i) => !i.live && (i.kind === 'video' ? BackgroundWork.available : !/\.(gif|webp)$/i.test(i.filename)));
  const askCompress = () => {
    const k = compressible.length;
    Alert.alert(
      `Compress ${formatCount(k)} item${k === 1 ? '' : 's'}?`,
      `Each smaller copy is saved in the same folder with the same date, and the original goes to the trash.${k < n ? ` ${formatCount(n - k)} can't be compressed and stay as they are.` : ''}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Compress',
          onPress: () => {
            compression.start({ items: compressible.map((item) => ({ item, set: item.id, bytes: sizeOf(item) })), level: compressLevel });
            haptic('success');
            stop();
          },
        },
      ]
    );
  };

  const share = () => {
    const kinds = new Set(chosen.map((i) => i.kind));
    DeviceStorage.shareMedia(
      chosen.map((i) => i.id),
      kinds.size > 1 ? '*/*' : kinds.has('video') ? 'video/*' : 'image/*'
    );
  };

  const chips: { key: string; label: string; value: Filter }[] = [
    { key: 'all', label: 'All', value: 'all' },
    { key: 'photos', label: 'Photos', value: 'photos' },
    { key: 'videos', label: 'Videos', value: 'videos' },
    { key: 'screenshots', label: 'Screenshots', value: 'screenshots' },
    ...folders.list.map((f) => ({ key: `f:${f.name}`, label: `${f.name} · ${formatCount(f.count)}`, value: { folder: f.name } })),
  ];

  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top }}>
      <Row style={{ justifyContent: 'space-between', paddingHorizontal: 20, height: 60 }}>
        {selecting ? (
          <>
            <IconButton icon="close" label="Stop selecting" onPress={stop} />
            <View style={{ flex: 1, paddingLeft: 4 }}>
              <T variant="bodyStrong">{n ? `${formatCount(n)} selected` : 'Select items'}</T>
              <T variant="caption" color={c.muted}>
                {n ? formatBytes(bytes) : 'Hold and slide to select many'}
              </T>
            </View>
          </>
        ) : (
          <>
            <View>
              <T variant="title">Gallery</T>
            </View>
            <Pressable accessibilityRole="button" onPress={() => setSelecting(true)} hitSlop={10} disabled={!items.length}>
              <T variant="small" color={c.accentText} style={{ fontWeight: '700' }}>
                Select
              </T>
            </Pressable>
          </>
        )}
      </Row>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 20, paddingBottom: 10 }}>
        {chips.map((f) => (
          <Chip
            key={f.key}
            label={f.label}
            active={same(f.value, filter)}
            onPress={() => {
              haptic('select');
              setFilter(f.value);
              setPicked(new Set());
              list.current?.scrollToOffset({ offset: 0, animated: false });
            }}
          />
        ))}
      </ScrollView>
      <View style={{ paddingHorizontal: 20 }}>
        <CompressionBanner />
      </View>

      {items.length === 0 ? (
        library.status === 'loading' || library.status === 'idle' ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={c.accent} />
          </View>
        ) : (
          <EmptyState icon="gallery" title="Nothing here" body="Photos and videos that match this filter show up here." />
        )
      ) : (
        <GestureDetector gesture={pan}>
          <View style={{ flex: 1 }} onLayout={(e) => (viewHeight.current = e.nativeEvent.layout.height)}>
            <FlatList
              ref={list}
              data={layout.rows}
              keyExtractor={(r) => r.key}
              renderItem={renderItem}
              getItemLayout={(_, i) => ({ length: layout.offsets[i + 1] - layout.offsets[i], offset: layout.offsets[i], index: i })}
              stickyHeaderIndices={layout.sticky}
              onScroll={(e) => {
                if (!drag.current?.timer) scrollY.current = e.nativeEvent.contentOffset.y;
              }}
              scrollEventThrottle={16}
              initialNumToRender={12}
              maxToRenderPerBatch={10}
              updateCellsBatchingPeriod={30}
              windowSize={9}
            />
          </View>
        </GestureDetector>
      )}

      {selecting ? (
        <Row gap={8} style={{ padding: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }}>
          {DeviceStorage.canShare ? <Button label="Share" small kind="secondary" icon="share" disabled={!n || n > 100} onPress={share} style={{ flex: 1 }} /> : null}
          <Button label="Compress" small kind="secondary" icon="compress" disabled={!compressible.length} onPress={askCompress} style={{ flex: 1.2 }} />
          <Button label="Delete" small kind="danger" icon="trash" disabled={!n} loading={busy} onPress={askDelete} style={{ flex: 1 }} />
        </Row>
      ) : null}
    </View>
  );
}

const MonthRow = memo(function MonthRow({
  label,
  start,
  count,
  all,
  onToggle,
}: {
  label: string;
  start: number;
  count: number;
  all: boolean;
  onToggle: (start: number, count: number) => void;
}) {
  const c = useTheme();
  return (
    <View style={{ height: MONTH_HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, backgroundColor: c.bg }}>
      <T variant="bodyStrong">
        {label}{' '}
        <T variant="caption" color={c.muted}>
          {formatCount(count)}
        </T>
      </T>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${all ? 'Unselect' : 'Select'} ${label}`}
        onPress={() => onToggle(start, count)}
        hitSlop={{ top: 12, bottom: 12, left: 16, right: 16 }}
      >
        <T variant="caption" color={c.accentText} style={{ fontWeight: '700' }}>
          {all ? 'Unselect' : 'Select month'}
        </T>
      </Pressable>
    </View>
  );
});

/** One line of thumbnails. `bits` holds which are selected ('' when not selecting). */
const ItemsRow = memo(function ItemsRow({
  row,
  cell,
  bits,
  onPress,
}: {
  row: { start: number; items: LibItem[] };
  cell: number;
  bits: string;
  onPress: (index: number) => void;
}) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: GAP, height: cell + GAP }}>
      {row.items.map((it, i) => {
        const on = bits[i] === '1';
        return (
          <Pressable
            key={it.id}
            accessibilityRole={bits ? 'checkbox' : 'imagebutton'}
            accessibilityState={bits ? { checked: on } : undefined}
            accessibilityLabel={`${it.kind === 'video' ? 'Video' : 'Photo'} ${it.filename}`}
            onPress={() => onPress(row.start + i)}
            style={{ width: cell, height: cell, backgroundColor: on ? c.accentSoft : undefined }}
          >
            <Thumb item={it} style={on ? { flex: 1, margin: 9, borderRadius: 10 } : { flex: 1 }} priority="low" />
            {bits ? (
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
                  backgroundColor: on ? c.accent : 'rgba(0,0,0,0.35)',
                  borderWidth: on ? 0 : 1.5,
                  borderColor: 'rgba(255,255,255,0.9)',
                }}
              >
                {on ? <Icon name="check" size={13} color={c.onAccent} strokeWidth={3} /> : null}
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
});
