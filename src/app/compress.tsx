import { Image } from 'expo-image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, useWindowDimensions, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Thumb } from '@/components/Thumb';
import { Button, Card, EmptyState, Header, Row, Screen, Segmented, T, useHaptics } from '@/components/ui';
import { formatBytes } from '@/lib/format';
import { COMPRESS_PRESETS, compressPhoto, discardTemp, saveToLibrary, type CompressLevel, type CompressResult } from '@/lib/media';
import { useStore } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import type { LibItem } from '@/lib/types';

const COLS = 3;
const GAP = 6;
const MAX_CANDIDATES = 60;

type Preview = CompressResult & { id: string; level: CompressLevel };

function compressible(i: LibItem): boolean {
  if (i.kind !== 'photo' || i.live || i.screenshot) return false;
  return !/\.(gif|webp)$/i.test(i.filename);
}

export default function Compress() {
  const c = useTheme();
  const { library, state, sizes, sizeOf, ensureSizes, recordCompressed, trashMany, reloadLibrary } = useStore();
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
    const list = library.items.filter((i) => compressible(i) && !inTrash.has(i.id));
    list.sort((a, b) => b.width * b.height - a.width * a.height);
    return list.slice(0, 150);
  }, [library.items, inTrash]);

  useEffect(() => {
    if (pool.length) ensureSizes(pool);
  }, [pool, ensureSizes]);

  const candidates = useMemo(
    () => [...pool].sort((a, b) => sizeOf(b) - sizeOf(a)).slice(0, MAX_CANDIDATES),
    [pool, sizeOf]
  );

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
  const worthIt = !!preview && preview.bytes > 0 && preview.bytes < original * 0.9;

  const save = async () => {
    if (!selected || !preview || saving) return;
    setSaving(true);
    try {
      await saveToLibrary(preview.uri);
      recordCompressed();
      haptic('success');
      const item = selected;
      const saved = saving_;
      close();
      reloadLibrary();
      Alert.alert(
        'Compressed copy saved',
        `Move the original to the trash to free about ${formatBytes(saved)}? You can still restore it from the trash.`,
        [
          { text: 'Keep original', style: 'cancel' },
          { text: 'Move to trash', style: 'destructive', onPress: () => trashMany([item]) },
        ]
      );
    } catch {
      Alert.alert('Could not save', 'Smart Cleaner needs permission to add photos to your library.');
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
            label={worthIt ? `Save copy · ${formatBytes(preview!.bytes)}` : 'Save compressed copy'}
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
              Saves about {formatBytes(saving_)} ({Math.round((saving_ / Math.max(1, original)) * 100)}% smaller). The copy is added to your library as a new photo; the original stays until you trash it.
            </T>
          </Row>
        ) : null}
      </Screen>
    );
  }

  return (
    <Screen padded={false}>
      <View style={{ paddingHorizontal: 20 }}>
        <Header title="Compress photos" subtitle="Biggest photos first" />
      </View>
      {candidates.length === 0 ? (
        <EmptyState icon="compress" title="Nothing to compress" body="Large photos from your camera show up here." />
      ) : (
        <FlatList
          data={candidates}
          keyExtractor={(i) => i.id}
          numColumns={COLS}
          columnWrapperStyle={{ gap: GAP }}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24, gap: GAP }}
          ListHeaderComponent={
            <T variant="caption" color={c.muted} style={{ marginBottom: 10 }}>
              Pick a photo to see how much smaller it can get.
            </T>
          }
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Compress ${item.filename}, ${formatBytes(sizeOf(item))}`}
              onPress={() => pick(item)}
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
          )}
          initialNumToRender={18}
          windowSize={7}
        />
      )}
    </Screen>
  );
}
