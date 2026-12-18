import { router, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';

import { CompressionBanner } from '@/components/CompressionBanner';
import { CompressSheet, type CompressPlan } from '@/components/CompressSheet';
import { Icon, type IconName } from '@/components/Icon';
import { ScanBanner } from '@/components/ScanBanner';
import { SelectThumb } from '@/components/SelectThumb';
import { SortBar, useSort } from '@/components/SortBar';
import { Button, Card, EmptyState, Header, Row, Screen, T, useHaptics } from '@/components/ui';
import { useCompression } from '@/lib/compression';
import { formatBytes, formatCount } from '@/lib/format';
import type { Group } from '@/lib/grouping';
import { OLD_SCREENSHOT_MS, useInsights, type ListKind } from '@/lib/insights';
import { sortBy } from '@/lib/sort';
import { useActions, useLibrary, useScan, useSizes } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import type { LibItem, SortKey } from '@/lib/types';
import { useNow } from '@/lib/useNow';

type GroupKind = 'duplicates' | 'similar';
type Kind = GroupKind | ListKind;

type Meta = {
  title: string;
  icon: IconName;
  empty: string;
  emptyBody: string;
  hint: string;
  sort: SortKey;
  /** Needs the look-alike scan. */
  scan?: boolean;
  /** Needs brightness and contrast (a quality scan). */
  quality?: boolean;
  /** Mostly videos: shown in two columns with sizes. */
  wide?: boolean;
  /** Group items by folder with filter chips. */
  folders?: boolean;
};

export const REVIEW_META: Record<Kind, Meta> = {
  duplicates: {
    title: 'Duplicates',
    icon: 'copy',
    empty: 'No duplicates found',
    emptyBody: 'Exact or near-exact copies of the same photo show up here.',
    hint: 'The best copy of each set is kept. Extra copies are ticked for the trash.',
    sort: 'largest',
    scan: true,
  },
  similar: {
    title: 'Similar photos',
    icon: 'layers',
    empty: 'No similar shots found',
    emptyBody: 'Bursts and near-identical shots taken moments apart show up here.',
    hint: 'The sharpest shot of each set is kept. Tap any photo to change what goes.',
    sort: 'newest',
    scan: true,
  },
  screenshots: {
    title: 'Screenshots',
    icon: 'phone',
    empty: 'No screenshots',
    emptyBody: 'Screenshots you take will show up here so you can clear them in one go.',
    hint: 'Screenshots older than 30 days are ticked. Tap to change.',
    sort: 'newest',
  },
  videos: {
    title: 'Large videos',
    icon: 'video',
    empty: 'No large videos',
    emptyBody: 'Videos over 30 MB show up here.',
    hint: 'Tick the ones you no longer need.',
    sort: 'largest',
    wide: true,
  },
  blurry: {
    title: 'Blurry photos',
    icon: 'blur',
    empty: 'No blurry photos',
    emptyBody: 'Photos that look out of focus or shaken show up here after a scan.',
    hint: 'Nothing is ticked: some soft photos are on purpose. Tap the ones to remove.',
    sort: 'newest',
    scan: true,
    quality: true,
  },
  accidental: {
    title: 'Accidental shots',
    icon: 'moon',
    empty: 'No accidental shots',
    emptyBody: 'Near-black, blown-out and blank photos (pocket shots) show up here after a scan.',
    hint: 'Nothing is ticked: night photos can look dark. Tap the ones to remove.',
    sort: 'newest',
    scan: true,
    quality: true,
  },
  biggest: {
    title: 'Biggest files',
    icon: 'disk',
    empty: 'Nothing here yet',
    emptyBody: 'Your 100 biggest photos and videos show up here.',
    hint: 'Your 100 biggest photos and videos. Tick the ones you no longer need.',
    sort: 'largest',
    wide: true,
  },
  chat: {
    title: 'Chat app media',
    icon: 'chat',
    empty: 'No chat app media',
    emptyBody: 'Photos and videos saved by WhatsApp, Telegram and other chat apps show up here.',
    hint: 'Forwards and memes pile up fast. Tick what you no longer need.',
    sort: 'largest',
    folders: true,
  },
  downloads: {
    title: 'Downloaded media',
    icon: 'download',
    empty: 'No downloaded media',
    emptyBody: 'Photos and videos in your Downloads folder show up here.',
    hint: 'Tick what you no longer need.',
    sort: 'largest',
    folders: true,
  },
  recordings: {
    title: 'Screen recordings',
    icon: 'record',
    empty: 'No screen recordings',
    emptyBody: 'Screen recordings show up here. They are often large and only needed once.',
    hint: 'Tick the ones you no longer need.',
    sort: 'largest',
    wide: true,
  },
  oldVideos: {
    title: 'Old videos',
    icon: 'clock',
    empty: 'No old videos',
    emptyBody: 'Videos older than a year show up here.',
    hint: 'Videos older than a year. Tick the ones you no longer need.',
    sort: 'largest',
    wide: true,
  },
};

const GAP = 6;

function isKind(k: unknown): k is Kind {
  return typeof k === 'string' && k in REVIEW_META;
}

export default function Review() {
  const params = useLocalSearchParams<{ kind?: string }>();
  const kind: Kind = isKind(params.kind) ? params.kind : 'duplicates';
  const meta = REVIEW_META[kind];
  const c = useTheme();
  const { byId, library } = useLibrary();
  const { sizeOf } = useSizes();
  const { ensureSizes, trashMany, startScan } = useActions();
  const insights = useInsights();
  const haptic = useHaptics();
  const { width } = useWindowDimensions();
  const [overrides, setOverrides] = useState<Map<string, boolean>>(() => new Map());
  const [moved, setMoved] = useState<{ count: number; bytes: number } | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [sort, setSort] = useSort(`review:${kind}`, meta.sort);
  const grouped = kind === 'duplicates' || kind === 'similar';
  /** Similar shots can be compressed instead of (or as well as) trashed. */
  const canCompress = kind === 'similar';
  const compression = useCompression();
  const [sheet, setSheet] = useState<{ scope: 'one' | 'all'; groups: Group[] } | null>(null);

  // Scan-based tools need fingerprints: start (or resume) the scan once when this screen opens.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!meta.scan || autoStarted.current || library.status !== 'ready') return;
    autoStarted.current = true;
    const fraction = meta.quality ? insights.qualityFraction : insights.scannedFraction;
    if (fraction < 1) startScan({ quality: !!meta.quality });
  }, [meta.scan, meta.quality, library.status, insights.scannedFraction, insights.qualityFraction, startScan]);

  const now = useNow();

  const groups: Group[] = useMemo(() => {
    if (!grouped) return [];
    const raw = kind === 'duplicates' ? insights.duplicates : insights.similar;
    const saving = (g: Group) => {
      let s = 0;
      for (const id of g.ids) {
        if (id === g.best) continue;
        const it = byId.get(id);
        if (it) s += sizeOf(it);
      }
      return s;
    };
    return sortBy(raw, sort, saving, (g) => byId.get(g.best)?.created ?? 0);
  }, [grouped, kind, insights.duplicates, insights.similar, sort, byId, sizeOf]);

  const allFlat: LibItem[] = useMemo(() => (grouped ? [] : insights.lists[kind as ListKind]), [grouped, insights.lists, kind]);

  const folders = useMemo(() => {
    if (!meta.folders) return [];
    const counts = new Map<string, number>();
    for (const i of allFlat) counts.set(i.folder || 'Other', (counts.get(i.folder || 'Other') ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [meta.folders, allFlat]);

  const flat: LibItem[] = useMemo(() => {
    const list = folder ? allFlat.filter((i) => (i.folder || 'Other') === folder) : allFlat;
    return sortBy(list, sort, sizeOf, (i) => i.created);
  }, [allFlat, folder, sort, sizeOf]);

  // Default selection for an item, before the user taps anything.
  const defaults = useMemo(() => {
    const m = new Map<string, boolean>();
    if (grouped) {
      for (const g of groups) for (const id of g.ids) m.set(id, id !== g.best);
    } else if (kind === 'screenshots') {
      const cutoff = now - OLD_SCREENSHOT_MS;
      for (const i of flat) m.set(i.id, i.created < cutoff);
    } else {
      for (const i of flat) m.set(i.id, false);
    }
    return m;
  }, [grouped, groups, flat, kind, now]);

  const isSel = useCallback((id: string) => overrides.get(id) ?? defaults.get(id) ?? false, [overrides, defaults]);

  const allIds = useMemo(() => [...defaults.keys()], [defaults]);

  // Fetch exact sizes so totals and size sorting are accurate.
  useEffect(() => {
    const items: LibItem[] = [];
    for (const id of allIds) {
      const it = byId.get(id);
      if (it) items.push(it);
      if (items.length >= 300) break;
    }
    if (items.length) ensureSizes(items);
  }, [allIds, byId, ensureSizes]);

  const selection = useMemo(() => {
    const items: LibItem[] = [];
    let bytes = 0;
    for (const id of allIds) {
      if (!isSel(id)) continue;
      const it = byId.get(id);
      if (!it) continue;
      items.push(it);
      bytes += sizeOf(it);
    }
    return { items, bytes };
  }, [allIds, isSel, byId, sizeOf]);

  const toggle = useCallback(
    (id: string) => {
      haptic('select');
      setOverrides((prev) => {
        const next = new Map(prev);
        next.set(id, !(prev.get(id) ?? defaults.get(id) ?? false));
        return next;
      });
    },
    [haptic, defaults]
  );

  const setAll = (value: boolean) => {
    haptic('light');
    const next = new Map(overrides);
    for (const id of allIds) next.set(id, value);
    setOverrides(next);
  };

  const commitTrash = () => {
    const items = selection.items;
    const groupsCleaned = grouped ? groups.filter((g) => g.ids.some((id) => isSel(id))).length : 0;
    const added = trashMany(items, groupsCleaned);
    haptic('success');
    setOverrides(new Map());
    setMoved({ count: added, bytes: selection.bytes });
  };

  /** Always asks first: moving hundreds of photos with one tap must never happen by accident. */
  const onTrash = () => {
    const n = selection.items.length;
    if (n === 0) return;
    const whole = grouped ? groups.filter((g) => g.ids.every((id) => isSel(id))).length : 0;
    const what = `${formatCount(n)} ${n === 1 ? 'item' : 'items'} (${formatBytes(selection.bytes)})`;
    const body = [
      grouped && groups.length > 1 ? `Ticked photos across ${formatCount(groups.filter((g) => g.ids.some((id) => isSel(id))).length)} sets go to the trash.` : '',
      whole > 0 ? `In ${formatCount(whole)} set${whole === 1 ? '' : 's'} every photo is ticked, so none of it is kept.` : '',
      'You can restore them from the trash until you empty it.',
    ]
      .filter(Boolean)
      .join(' ');
    haptic('warning');
    Alert.alert(`Move ${what} to the trash?`, body, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Move to trash', style: 'destructive', onPress: commitTrash },
    ]);
  };

  const openCompressAll = () => {
    haptic('light');
    setSheet({ scope: 'all', groups });
  };

  const openCompressSet = useCallback(
    (g: Group) => {
      haptic('light');
      setSheet({ scope: 'one', groups: [g] });
    },
    [haptic]
  );

  const startCompression = (plan: CompressPlan) => {
    setSheet(null);
    const ok = compression.start({ items: plan.items, level: plan.level });
    if (!ok) {
      Alert.alert('Already compressing', 'Wait for the current compression to finish, then try again.');
      return;
    }
    haptic('success');
    setOverrides(new Map());
    router.push('/compressing');
  };

  const cols = grouped ? 3 : meta.wide ? 2 : 3;
  const size = Math.floor((width - 40 - (grouped ? 28 : 0) - GAP * (cols - 1)) / cols);
  const total = grouped ? groups.length : flat.length;
  const notScanned = !!meta.scan && (meta.quality ? insights.qualityFraction : insights.scannedFraction) === 0;

  const subtitle = total
    ? grouped
      ? `${formatCount(total)} set${total === 1 ? '' : 's'}`
      : `${formatCount(total)} item${total === 1 ? '' : 's'}`
    : undefined;

  const header = (
    <View style={{ gap: 10, marginBottom: 12 }}>
      {meta.scan ? <ScanBanner whileRunningOnly /> : null}
      {canCompress ? <CompressionBanner /> : null}
      {moved ? (
        <Animated.View entering={FadeInDown} exiting={FadeOutUp}>
          <Pressable accessibilityRole="button" onPress={() => router.push('/trash')}>
            <Card tone="keep" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 }}>
              <Icon name="check" size={18} color={c.keep} strokeWidth={2.6} />
              <T variant="small" style={{ flex: 1, fontWeight: '600' }}>
                Moved {formatCount(moved.count)} to trash · {formatBytes(moved.bytes)}
              </T>
              <T variant="small" color={c.keepText} style={{ fontWeight: '700' }}>
                View
              </T>
            </Card>
          </Pressable>
        </Animated.View>
      ) : null}
      {folders.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {[['All', allFlat.length] as [string, number], ...folders].map(([name, count]) => {
            const active = name === 'All' ? folder === null : folder === name;
            return (
              <Pressable
                key={name}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setFolder(name === 'All' ? null : name)}
                style={{
                  paddingHorizontal: 12,
                  height: 32,
                  borderRadius: 16,
                  justifyContent: 'center',
                  backgroundColor: active ? c.text : c.surface,
                  borderWidth: 1,
                  borderColor: active ? c.text : c.border,
                }}
              >
                <T variant="caption" color={active ? c.bg : c.textSec} style={{ fontWeight: '600' }}>
                  {name} · {formatCount(count)}
                </T>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
      {total > 0 ? <SortBar value={sort} onChange={setSort} /> : null}
      {total > 0 ? (
        <Row style={{ justifyContent: 'space-between' }}>
          <T variant="caption" color={c.muted} style={{ flex: 1 }}>
            {meta.hint}
          </T>
          <Pressable accessibilityRole="button" onPress={() => setAll(selection.items.length === 0)} hitSlop={8}>
            <T variant="small" color={c.accentText} style={{ fontWeight: '700' }}>
              {selection.items.length === 0 ? 'Select all' : 'Select none'}
            </T>
          </Pressable>
        </Row>
      ) : null}
    </View>
  );

  const renderGroup = useCallback(
    ({ item: g }: { item: Group }) => (
      <GroupCard
        group={g}
        bits={g.ids.map((id) => (isSel(id) ? '1' : '0')).join('')}
        byId={byId}
        sizeOf={sizeOf}
        label={kind === 'duplicates' ? 'copies' : 'shots'}
        size={size}
        onToggle={toggle}
        onCompress={canCompress && !compression.running ? openCompressSet : undefined}
      />
    ),
    [byId, sizeOf, kind, size, isSel, toggle, canCompress, compression.running, openCompressSet]
  );

  const renderFlat = useCallback(
    ({ item }: { item: LibItem }) => (
      <View style={{ width: size }}>
        <SelectThumb item={item} size={size} selected={isSel(item.id)} onToggle={toggle} bytes={sizeOf(item)} />
        {meta.wide || item.kind === 'video' ? (
          <T variant="caption" color={c.textSec} style={{ marginTop: 4, fontWeight: '600' }} numberOfLines={1}>
            {formatBytes(sizeOf(item))}
          </T>
        ) : null}
      </View>
    ),
    [size, isSel, toggle, sizeOf, meta.wide, c.textSec]
  );

  const empty = (
    <ReviewEmpty icon={meta.icon} notScanned={notScanned} scanTool={!!meta.scan} title={meta.empty} body={meta.emptyBody} onScan={() => startScan({ quality: !!meta.quality })} />
  );

  return (
    <Screen
      padded={false}
      footer={
        total > 0 ? (
          canCompress ? (
            <Row gap={10}>
              <Button
                label={selection.items.length ? `Trash ${formatCount(selection.items.length)} · ${formatBytes(selection.bytes)}` : 'Select to trash'}
                kind="danger"
                icon="trash"
                disabled={selection.items.length === 0}
                onPress={onTrash}
                style={{ flex: 1.5 }}
              />
              <Button
                label="Compress"
                kind="keep"
                icon="compress"
                disabled={compression.running}
                onPress={openCompressAll}
                style={{ flex: 1 }}
              />
            </Row>
          ) : (
            <Button
              label={
                selection.items.length
                  ? `Move ${formatCount(selection.items.length)} to trash · ${formatBytes(selection.bytes)}`
                  : 'Select items to remove'
              }
              kind="danger"
              icon="trash"
              disabled={selection.items.length === 0}
              onPress={onTrash}
            />
          )
        ) : undefined
      }
    >
      <View style={{ paddingHorizontal: 20 }}>
        <Header title={meta.title} subtitle={subtitle} />
      </View>
      {grouped ? (
        <FlatList
          data={groups}
          keyExtractor={(g) => g.key}
          renderItem={renderGroup}
          ListHeaderComponent={header}
          ListEmptyComponent={empty}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24, gap: 10, flexGrow: 1 }}
          extraData={overrides}
          initialNumToRender={6}
          maxToRenderPerBatch={6}
          windowSize={7}
          removeClippedSubviews
        />
      ) : (
        <FlatList
          key={`cols-${cols}`}
          data={flat}
          keyExtractor={(i) => i.id}
          numColumns={cols}
          columnWrapperStyle={{ gap: GAP }}
          renderItem={renderFlat}
          ListHeaderComponent={header}
          ListEmptyComponent={empty}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24, gap: GAP, flexGrow: 1 }}
          extraData={overrides}
          initialNumToRender={18}
          maxToRenderPerBatch={12}
          windowSize={7}
          removeClippedSubviews
        />
      )}
      {canCompress ? (
        <CompressSheet
          visible={!!sheet}
          groups={sheet?.groups ?? []}
          scope={sheet?.scope ?? 'all'}
          isSel={isSel}
          byId={byId}
          sizeOf={sizeOf}
          onClose={() => setSheet(null)}
          onStart={startCompression}
        />
      ) : null}
    </Screen>
  );
}

/**
 * One set of look-alikes. Memoized on `bits` (which of its photos are ticked), so ticking a
 * photo re-renders only its own set, not every set on screen.
 */
const GroupCard = memo(function GroupCard({
  group: g,
  bits,
  byId,
  sizeOf,
  label,
  size,
  onToggle,
  onCompress,
}: {
  group: Group;
  bits: string;
  byId: Map<string, LibItem>;
  sizeOf: (i: LibItem) => number;
  label: string;
  size: number;
  onToggle: (id: string) => void;
  onCompress?: (g: Group) => void;
}) {
  const c = useTheme();
  const items: { it: LibItem; sel: boolean }[] = [];
  let extra = 0;
  g.ids.forEach((id, i) => {
    const it = byId.get(id);
    if (!it) return;
    items.push({ it, sel: bits[i] === '1' });
    if (id !== g.best) extra += sizeOf(it);
  });
  return (
    <Card style={{ padding: 14, gap: 10 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T variant="small" style={{ fontWeight: '700' }}>
          {items.length} {label}
        </T>
        <Row gap={10}>
          <T variant="caption" color={c.keepText}>
            Save {formatBytes(extra)}
          </T>
          {onCompress ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Compress this set"
              onPress={() => onCompress(g)}
              hitSlop={8}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 10,
                height: 26,
                borderRadius: 13,
                backgroundColor: c.keepSoft,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Icon name="compress" size={12} color={c.keepText} />
              <T variant="caption" color={c.keepText} style={{ fontWeight: '700' }}>
                Compress
              </T>
            </Pressable>
          ) : null}
        </Row>
      </Row>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
        {items.map(({ it, sel }) => (
          <SelectThumb key={it.id} item={it} size={size} selected={sel} onToggle={onToggle} best={it.id === g.best} bytes={sizeOf(it)} />
        ))}
      </View>
    </Card>
  );
});

/** Empty state; only this part follows scan progress. */
function ReviewEmpty({
  icon,
  notScanned,
  scanTool,
  title,
  body,
  onScan,
}: {
  icon: IconName;
  notScanned: boolean;
  scanTool: boolean;
  title: string;
  body: string;
  onScan: () => void;
}) {
  const scan = useScan();
  const scanning = scanTool && scan.running;
  return (
    <EmptyState
      icon={icon}
      title={scanning ? 'Looking…' : notScanned ? 'Not scanned yet' : title}
      body={notScanned && !scanning ? 'Scan your photos first. It runs on your phone and nothing is uploaded.' : body}
      action={notScanned && !scanning ? <Button label="Scan now" icon="spark" onPress={onScan} /> : undefined}
    />
  );
}
