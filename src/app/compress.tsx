import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, useWindowDimensions, View } from 'react-native';

import { CompressionBanner } from '@/components/CompressionBanner';
import { Icon } from '@/components/Icon';
import { SelectThumb } from '@/components/SelectThumb';
import { SortBar, useSort } from '@/components/SortBar';
import { Thumb } from '@/components/Thumb';
import { Button, Card, EmptyState, Header, Row, Screen, Segmented, T, useHaptics } from '@/components/ui';
import { useCompressionControl, WORTH_IT } from '@/lib/compression';
import { BackgroundWork } from '@/lib/deviceStorage';
import { formatBytes, formatCount } from '@/lib/format';
import { COMPRESS_PRESETS, compressPhoto, discardTemp, expectedBytes, saveToLibrary, VIDEO_PRESETS, type CompressLevel, type CompressResult } from '@/lib/media';
import { sortBy } from '@/lib/sort';
import { useActions, useLibrary, usePersisted, useSizes } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import type { LibItem, MediaKind } from '@/lib/types';
import { openViewer } from '@/lib/viewer';

const COLS = 3;
const GAP = 6;
const MAX_CANDIDATES = 120;

type Preview = CompressResult & { id: string; level: CompressLevel };

function compressible(i: LibItem, kind: MediaKind): boolean {
  if (i.kind !== kind) return false;
  if (kind === 'video') return i.duration > 0;
  if (i.live || i.screenshot) return false;
  return !/\.(gif|webp)$/i.test(i.filename);
}

export default function Compress() {
  const c = useTheme();
  const { library } = useLibrary();
  const state = usePersisted();
  const { sizes, sizeOf } = useSizes();
  const { ensureSizes, trashEntries, recordCompressedOutputs, trashMany, reloadLibrary } = useActions();
  const compression = useCompressionControl();
  const [kind, setKind] = useState<MediaKind>('photo');
  const [sort, setSort] = useSort('compress', 'largest');
  const [selectMode, setSelecting] = useState(false);
  // Videos take minutes each, so there's no preview: pick them and compress in the background.
  const selecting = selectMode || kind === 'video';
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const haptic = useHaptics();
  const { width } = useWindowDimensions();
  const [selected, setSelected] = useState<LibItem | null>(null);
  const [level, setLevel] = useState<CompressLevel>('medium');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [working, setWorking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previewRef = useRef<Preview | null>(null);
  const reqId = useRef(0);

  const inTrash = useMemo(() => new Set(state.trash.map((t) => t.id)), [state.trash]);

  // Largest photos by estimate first; exact sizes refine the order as they arrive.
  const pool = useMemo(() => {
    const list = library.items.filter((i) => compressible(i, kind) && !inTrash.has(i.id) && !compression.queued.has(i.id));
    const weight = (i: LibItem) => i.width * i.height * (kind === 'video' ? i.duration : 1);
    list.sort((a, b) => weight(b) - weight(a));
    return list.slice(0, 250);
  }, [library.items, inTrash, kind, compression.queued]);

  useEffect(() => {
    if (pool.length) ensureSizes(pool);
  }, [pool, ensureSizes]);

  // The biggest photos by size, then shown in the chosen order.
  const candidates = useMemo(() => {
    // Videos that are already small for their length have nothing to gain.
    const worth = kind === 'video' ? pool.filter((i) => expectedBytes(i, sizeOf(i), 'high') < sizeOf(i)) : pool;
    const top = [...worth].sort((a, b) => sizeOf(b) - sizeOf(a)).slice(0, MAX_CANDIDATES);
    return sortBy(top, sort, sizeOf, (i) => i.created);
  }, [pool, sizeOf, sort, kind]);

  const setPreviewSafe = useCallback((p: Preview | null) => {
    if (previewRef.current && previewRef.current.uri !== p?.uri) discardTemp(previewRef.current.uri);
    previewRef.current = p;
    setPreview(p);
  }, []);

  // Clean up the temp file when leaving.
  useEffect(
    () => () => {
      reqId.current++;
      discardTemp(previewRef.current?.uri);
      previewRef.current = null;
    },
    []
  );

  // Re-encodes the photo at the given level; stale results are discarded.
  const run = useCallback(
    (item: LibItem, lvl: CompressLevel) => {
      const id = ++reqId.current;
      setWorking(true);
      setError(null);
      setPreviewSafe(null);
      compressPhoto(item, lvl)
        .then((r) => {
          if (reqId.current !== id) {
            discardTemp(r.uri);
            return;
          }
          setPreviewSafe({ ...r, id: item.id, level: lvl });
        })
        .catch(() => {
          if (reqId.current === id) setError("Couldn't open this photo. If it's stored in iCloud, open it in Photos first.");
        })
        .finally(() => {
          if (reqId.current === id) setWorking(false);
        });
    },
    [setPreviewSafe]
  );

  const pick = (item: LibItem) => {
    setSelected(item);
    run(item, level);
  };

  const changeLevel = (lvl: CompressLevel) => {
    if (lvl === level || !selected) return;
    haptic('select');
    setLevel(lvl);
    run(selected, lvl);
  };

  const close = () => {
    reqId.current++;
    setWorking(false);
    setError(null);
    setPreviewSafe(null);
    setSelected(null);
  };

  const original = selected ? sizeOf(selected) : 0;
  const exact = selected ? sizes[selected.id] !== undefined : false;
  const saving_ = preview ? original - preview.bytes : 0;
  const worthIt = !!preview && preview.bytes > 0 && preview.bytes < original * WORTH_IT;

  const save = async () => {
    if (!selected || !preview || saving) return;
    setSaving(true);
    try {
      const newId = await saveToLibrary(preview.uri, selected);
      const item = selected;
      const saved = saving_;
      // The original goes to the trash (restorable) now that a smaller copy sits in its place.
      trashEntries([{ id: item.id, bytes: original, copyBytes: preview.bytes }]);
      recordCompressedOutputs([newId], saved);
      haptic('success');
      close();
      reloadLibrary();
      Alert.alert(
        'Compressed',
        `Saved about ${formatBytes(saved)}. The copy is in the same folder with the same date; the original is in the trash, where you can still restore it.`
      );
    } catch {
      Alert.alert('Could not save', 'Keep or Toss needs permission to add photos to your library.');
    } finally {
      setSaving(false);
    }
  };

  const size = Math.floor((width - 40 - GAP * (COLS - 1)) / COLS);

  if (selected) {
    const aspect = selected.width && selected.height ? selected.width / selected.height : 1;
    return (
      <Screen
        scroll
        footer={
          <Button
            label={worthIt ? `Compress · ${formatBytes(preview!.bytes)}` : 'Compress'}
            icon="compress"
            kind="keep"
            disabled={!worthIt || working}
            loading={saving}
            onPress={save}
          />
        }
      >
        <Header title="Compress photo" onBack={close} />
        <View style={{ borderRadius: 24, overflow: 'hidden', backgroundColor: c.surfaceAlt, aspectRatio: Math.max(0.6, Math.min(aspect, 1.6)) }}>
          <Image
            source={{ uri: preview?.uri ?? selected.id }}
            style={{ width: '100%', height: '100%' }}
            contentFit="contain"
            cachePolicy="memory"
            transition={150}
            accessibilityIgnoresInvertColors
          />
          {working ? (
            <View style={{ position: 'absolute', top: 12, right: 12, backgroundColor: c.overlay, borderRadius: 12, padding: 8 }}>
              <ActivityIndicator color={c.text} />
            </View>
          ) : null}
        </View>

        <View style={{ marginTop: 16 }}>
          <Segmented<CompressLevel>
            options={(['low', 'medium', 'high'] as const).map((k) => ({ key: k, label: COMPRESS_PRESETS[k].label }))}
            value={level}
            onChange={changeLevel}
          />
          <T variant="caption" color={c.muted} style={{ marginTop: 6, marginLeft: 4 }}>
            Higher compression saves more space with a small loss in detail.
          </T>
        </View>

        <Row gap={10} style={{ marginTop: 14 }}>
          <Card style={{ flex: 1, gap: 2 }}>
            <T variant="caption" color={c.muted}>
              Original
            </T>
            <T variant="stat">
              {exact ? '' : '≈'}
              {formatBytes(original)}
            </T>
            <T variant="caption" color={c.muted}>
              {selected.width} × {selected.height}
            </T>
          </Card>
          <Card tone="keep" style={{ flex: 1, gap: 2 }}>
            <T variant="caption" color={c.keepText}>
              Compressed
            </T>
            <T variant="stat" color={c.keep}>
              {preview ? formatBytes(preview.bytes) : '…'}
            </T>
            <T variant="caption" color={c.keepText}>
              {preview ? `${preview.width} × ${preview.height}` : 'Working…'}
            </T>
          </Card>
        </Row>

        {error ? (
          <Card tone="del" style={{ marginTop: 12 }}>
            <T variant="small" color={c.delText}>
              {error}
            </T>
          </Card>
        ) : preview && !worthIt ? (
          <Card tone="amber" style={{ marginTop: 12 }}>
            <T variant="small" color={c.amberText}>
              This photo is already well compressed. Try a higher level, or pick another photo.
            </T>
          </Card>
        ) : preview ? (
          <Row gap={8} style={{ marginTop: 12, paddingHorizontal: 4 }}>
            <Icon name="spark" size={14} color={c.keep} />
            <T variant="small" color={c.textSec} style={{ flex: 1 }}>
              Saves about {formatBytes(saving_)} ({Math.round((saving_ / Math.max(1, original)) * 100)}% smaller). The copy replaces it in the same folder with the same date; the original goes to the trash, where you can still restore it.
            </T>
          </Row>
        ) : null}
      </Screen>
    );
  }

  const togglePick = (id: string) => {
    haptic('select');
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const startSelecting = (id?: string) => {
    haptic('light');
    setSelecting(true);
    setPicked(new Set(id ? [id] : []));
  };
  const stopSelecting = () => {
    setSelecting(false);
    setPicked(new Set());
  };
  const pickedItems = candidates.filter((i) => picked.has(i.id));
  const noun = (n: number) => `${kind}${n === 1 ? '' : 's'}`;
  const estSaved = pickedItems.reduce((a, i) => a + sizeOf(i) - expectedBytes(i, sizeOf(i), level), 0);
  const pickedBytes = pickedItems.reduce((a, i) => a + sizeOf(i), 0);

  const trashPicked = () => {
    if (!pickedItems.length) return;
    const n = pickedItems.length;
    Alert.alert(
      `Move ${formatCount(n)} ${noun(n)} to the trash?`,
      `${formatBytes(pickedBytes)}. You can restore them from the trash until you empty it.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Move to trash',
          style: 'destructive',
          onPress: () => {
            trashMany(pickedItems);
            haptic('success');
            stopSelecting();
          },
        },
      ]
    );
  };

  // Compresses every selected photo in the background; each original goes to the trash once its copy is saved.
  const compressPicked = () => {
    const items = pickedItems;
    if (!items.length) return;
    compression.start({ items: items.map((i) => ({ item: i, set: i.id, bytes: sizeOf(i) })), level });
    haptic('success');
    stopSelecting();
    router.push('/compressing');
  };

  const view = (id: string) =>
    openViewer({
      items: candidates,
      index: candidates.findIndex((i) => i.id === id),
      mode: 'view',
      pick: { isOn: (x) => picked.has(x), toggle: togglePick },
    });

  const footer = selecting ? (
      <View style={{ gap: 10 }}>
        <Segmented<CompressLevel>
          options={(['low', 'medium', 'high'] as const).map((k) => ({ key: k, label: COMPRESS_PRESETS[k].label }))}
          value={level}
          onChange={(l) => {
            haptic('select');
            setLevel(l);
          }}
        />
        <T variant="caption" color={c.muted}>
          {pickedItems.length ? `Saves about ${formatBytes(estSaved)}. ` : ''}
          {kind === 'video' ? `${VIDEO_PRESETS[level].detail[0].toUpperCase()}${VIDEO_PRESETS[level].detail.slice(1)}.` : 'Copies stay in the same folder; originals go to the trash.'}
        </T>
        <Row gap={10}>
          <Button label="Trash" icon="trash" kind="danger" small disabled={!pickedItems.length} onPress={trashPicked} style={{ flex: 1 }} />
          <Button
            label={pickedItems.length ? `Compress ${formatCount(pickedItems.length)}` : 'Compress'}
            icon="compress"
            kind="keep"
            small
            disabled={!pickedItems.length}
            onPress={compressPicked}
            style={{ flex: 1.4 }}
          />
        </Row>
      </View>
  ) : undefined;

  return (
    <Screen padded={false} footer={footer}>
      <View style={{ paddingHorizontal: 20 }}>
        <Header
          title="Compress"
          subtitle={selecting && pickedItems.length ? `${formatCount(pickedItems.length)} selected · ${formatBytes(pickedBytes)}` : kind === 'video' ? 'Biggest videos' : 'Biggest photos'}
          onBack={selectMode ? stopSelecting : undefined}
          right={
            candidates.length ? (
              <Pressable
                accessibilityRole="button"
                onPress={selecting ? () => setPicked(pickedItems.length === candidates.length ? new Set() : new Set(candidates.map((i) => i.id))) : () => startSelecting()}
                hitSlop={8}
              >
                <T variant="small" color={c.accentText} style={{ fontWeight: '700' }}>
                  {selecting ? (pickedItems.length === candidates.length ? 'None' : 'All') : 'Select'}
                </T>
              </Pressable>
            ) : undefined
          }
        />
      </View>
      <View style={{ paddingHorizontal: 20, gap: 10, paddingBottom: 10 }}>
        {BackgroundWork.available ? (
          <Segmented<MediaKind>
            options={[
              { key: 'photo', label: 'Photos', icon: 'image' },
              { key: 'video', label: 'Videos', icon: 'video' },
            ]}
            value={kind}
            onChange={(k) => {
              haptic('select');
              stopSelecting();
              setKind(k);
            }}
          />
        ) : null}
        <CompressionBanner />
      </View>
      {candidates.length === 0 ? (
        <EmptyState icon="compress" title="Nothing to compress" body={kind === 'video' ? 'Videos that would get clearly smaller show up here.' : 'Large photos from your camera show up here.'} />
      ) : (
        <FlatList
          data={candidates}
          keyExtractor={(i) => i.id}
          numColumns={COLS}
          columnWrapperStyle={{ gap: GAP }}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24, gap: GAP }}
          extraData={selecting ? picked : sizes}
          ListHeaderComponent={
            <View style={{ gap: 10, marginBottom: 10 }}>
              <SortBar value={sort} onChange={setSort} />
              <T variant="caption" color={c.muted}>
                {kind === 'video'
                  ? 'Compressing a video can take a few minutes. It runs in the background. Hold a video to preview it.'
                  : selecting
                  ? 'Tick photos, then trash them or compress them all at once.'
                  : 'Tap a photo to preview it compressed. Long-press or tap Select to pick several.'}
              </T>
            </View>
          }
          renderItem={({ item }) =>
            selecting ? (
              <SelectThumb item={item} size={size} selected={picked.has(item.id)} onToggle={togglePick} bytes={sizeOf(item)} tone="accent" onOpen={view} />
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Compress ${item.filename}, ${formatBytes(sizeOf(item))}`}
                accessibilityHint="Long-press to select several"
                onPress={() => pick(item)}
                onLongPress={() => startSelecting(item.id)}
                style={({ pressed }) => ({ width: size, height: size, borderRadius: 14, overflow: 'hidden', opacity: pressed ? 0.8 : 1 })}
              >
                <Thumb item={item} style={{ width: size, height: size }} priority="low" />
                <View style={{ position: 'absolute', left: 6, bottom: 6, backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}>
                  <T variant="caption" color="#fff" style={{ fontSize: 11, fontWeight: '600' }}>
                    {sizes[item.id] === undefined ? '≈' : ''}
                    {formatBytes(sizeOf(item))}
                  </T>
                </View>
              </Pressable>
            )
          }
          initialNumToRender={18}
          maxToRenderPerBatch={12}
          windowSize={7}
          removeClippedSubviews
        />
      )}
    </Screen>
  );
}
