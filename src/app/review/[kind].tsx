import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Pressable, useWindowDimensions, View } from 'react-native';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';

import { Icon } from '@/components/Icon';
import { SelectThumb } from '@/components/SelectThumb';
import { Button, Card, EmptyState, Header, ProgressBar, Row, Screen, T, useHaptics } from '@/components/ui';
import { formatBytes, formatCount } from '@/lib/format';
import type { Group } from '@/lib/grouping';
import { OLD_SCREENSHOT_MS, useInsights } from '@/lib/insights';
import { useStore } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import type { LibItem } from '@/lib/types';
import { useNow } from '@/lib/useNow';

type Kind = 'duplicates' | 'similar' | 'screenshots' | 'videos';

const META: Record<Kind, { title: string; empty: string; emptyBody: string; hint: string }> = {
  duplicates: {
    title: 'Duplicates',
    empty: 'No duplicates found',
    emptyBody: 'Exact or near-exact copies of the same photo show up here.',
    hint: 'The best copy of each set is kept. Extra copies are ticked for the trash.',
  },
  similar: {
    title: 'Similar photos',
    empty: 'No similar shots found',
    emptyBody: 'Bursts and near-identical shots taken moments apart show up here.',
    hint: 'The sharpest shot of each set is kept. Tap any photo to change what goes.',
  },
  screenshots: {
    title: 'Screenshots',
    empty: 'No screenshots',
    emptyBody: 'Screenshots you take will show up here so you can clear them in one go.',
    hint: 'Screenshots older than 30 days are ticked. Tap to change.',
  },
  videos: {
    title: 'Large videos',
    empty: 'No large videos',
    emptyBody: 'Videos over 30 MB show up here, biggest first.',
    hint: 'Biggest first. Tick the ones you no longer need.',
  },
};

const GAP = 6;

function isKind(k: unknown): k is Kind {
  return k === 'duplicates' || k === 'similar' || k === 'screenshots' || k === 'videos';
}

export default function Review() {
  const params = useLocalSearchParams<{ kind?: string }>();
  const kind: Kind = isKind(params.kind) ? params.kind : 'duplicates';
  const meta = META[kind];
  const c = useTheme();
  const store = useStore();
  const { byId, sizeOf, ensureSizes, trashMany, scan, startScan, library } = store;
  const insights = useInsights();
  const haptic = useHaptics();
  const { width } = useWindowDimensions();
  const [overrides, setOverrides] = useState<Map<string, boolean>>(() => new Map());
  const [moved, setMoved] = useState<{ count: number; bytes: number } | null>(null);
  const grouped = kind === 'duplicates' || kind === 'similar';

  // Look-alike groups need fingerprints: start (or resume) the scan once when this screen opens.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!grouped || autoStarted.current || library.status !== 'ready') return;
    autoStarted.current = true;
    if (insights.scannedFraction < 1 && !scan.running) startScan();
  }, [grouped, library.status, insights.scannedFraction, scan.running, startScan]);

  const now = useNow();
  const groups: Group[] = useMemo(
    () => (kind === 'duplicates' ? insights.duplicates : kind === 'similar' ? insights.similar : []),
    [kind, insights.duplicates, insights.similar]
  );
  const flat: LibItem[] = useMemo(
    () => (kind === 'screenshots' ? insights.screenshots : kind === 'videos' ? insights.largeVideos : []),
    [kind, insights.screenshots, insights.largeVideos]
  );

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

  // Fetch exact sizes for what is on screen so the totals are accurate.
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
    const next = new Map<string, boolean>();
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

  const onTrash = () => {
    if (selection.items.length === 0) return;
    if (grouped) {
      const whole = groups.filter((g) => g.ids.every((id) => isSel(id))).length;
      if (whole > 0) {
        Alert.alert(
          'Every copy selected',
          `In ${whole} set${whole === 1 ? '' : 's'} you ticked every photo, so no copy would be kept. Move them all to the trash anyway?`,
          [
            { text: 'Go back', style: 'cancel' },
            { text: 'Move all', style: 'destructive', onPress: commitTrash },
          ]
        );
        return;
      }
    }
    commitTrash();
  };

  const cols = grouped ? 3 : kind === 'videos' ? 2 : 3;
  const size = Math.floor((width - 40 - (grouped ? 28 : 0) - GAP * (cols - 1)) / cols);
  const total = grouped ? groups.length : flat.length;
  const scanning = grouped && scan.running;
  const notScanned = grouped && insights.scannedFraction === 0 && !scan.running;

  const subtitle = total
    ? grouped
      ? `${formatCount(total)} set${total === 1 ? '' : 's'}`
      : `${formatCount(total)} item${total === 1 ? '' : 's'}`
    : undefined;

  const header = (
    <View style={{ gap: 10, marginBottom: 12 }}>
      {scanning ? (
        <Card style={{ gap: 8, paddingVertical: 12 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Row gap={8}>
              <Icon name="spark" size={16} color={c.accentText} />
              <T variant="small" style={{ fontWeight: '600' }}>
                Scanning your photos…
              </T>
            </Row>
            <T variant="caption" color={c.muted}>
              {formatCount(scan.done)} / {formatCount(scan.total)}
            </T>
          </Row>
          <ProgressBar value={scan.total ? scan.done / scan.total : 0} height={5} />
          <T variant="caption" color={c.muted}>
            Everything stays on your phone. Results appear as the scan goes.
          </T>
        </Card>
      ) : null}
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

  const renderGroup = ({ item: g }: { item: Group }) => {
    const items = g.ids.map((id) => byId.get(id)).filter((x): x is LibItem => !!x);
    const extra = items.reduce((a, it) => a + (it.id === g.best ? 0 : sizeOf(it)), 0);
    return (
      <Card style={{ padding: 14, gap: 10 }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <T variant="small" style={{ fontWeight: '700' }}>
            {items.length} {kind === 'duplicates' ? 'copies' : 'shots'}
          </T>
          <T variant="caption" color={c.keepText}>
            Save {formatBytes(extra)}
          </T>
        </Row>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
          {items.map((it) => (
            <SelectThumb key={it.id} item={it} size={size} selected={isSel(it.id)} onToggle={toggle} best={it.id === g.best} bytes={sizeOf(it)} />
          ))}
        </View>
      </Card>
    );
  };

  const renderFlat = ({ item }: { item: LibItem }) => (
    <View style={{ width: size }}>
      <SelectThumb item={item} size={size} selected={isSel(item.id)} onToggle={toggle} bytes={sizeOf(item)} />
      {kind === 'videos' ? (
        <T variant="caption" color={c.textSec} style={{ marginTop: 4, fontWeight: '600' }}>
          {formatBytes(sizeOf(item))}
        </T>
      ) : null}
    </View>
  );

  const empty = (
    <EmptyState
      icon={kind === 'videos' ? 'video' : kind === 'screenshots' ? 'phone' : kind === 'similar' ? 'layers' : 'copy'}
      title={scanning ? 'Looking…' : notScanned ? 'Not scanned yet' : meta.empty}
      body={notScanned ? 'Scan your photos to find look-alikes. It runs on your phone and takes a minute.' : meta.emptyBody}
      action={notScanned ? <Button label="Scan now" icon="spark" onPress={startScan} /> : undefined}
    />
  );

  return (
    <Screen
      padded={false}
      footer={
        total > 0 ? (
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
          windowSize={7}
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
          windowSize={7}
        />
      )}
    </Screen>
  );
}
