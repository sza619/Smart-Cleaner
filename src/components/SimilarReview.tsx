import { router } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, useWindowDimensions, View } from 'react-native';

import { useCompressionControl } from '@/lib/compression';
import { nextAction, planSets, type SetPlan } from '@/lib/compressPlan';
import { formatBytes, formatCount } from '@/lib/format';
import type { Group } from '@/lib/grouping';
import { useInsights } from '@/lib/insights';
import { sortBy } from '@/lib/sort';
import { useActions, useLibrary, useSettings, useSizes } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import type { LibItem, PhotoAction } from '@/lib/types';
import { usePhotoChoices } from '@/lib/usePhotoChoices';
import { openViewer } from '@/lib/viewer';
import { ApplySheet } from './ApplySheet';
import { ChoiceThumb } from './ChoiceThumb';
import { CompressionBanner } from './CompressionBanner';
import { ScanBanner } from './ScanBanner';
import { SortBar, useSort } from './SortBar';
import { Button, Card, Header, Row, Screen, Segmented, T, useHaptics } from './ui';

const GAP = 6;
const CODE: Record<PhotoAction, string> = { keep: 'k', compress: 'c', trash: 't' };
const FROM_CODE: Record<string, PhotoAction> = { k: 'keep', c: 'compress', t: 'trash' };

/**
 * Similar photos, set by set: every photo is kept, compressed or trashed. The choices are applied
 * to one set or to all of them at once, and survive leaving the screen.
 */
export function SimilarReview({ empty }: { empty: React.ReactElement }) {
  const c = useTheme();
  const haptic = useHaptics();
  const { width } = useWindowDimensions();
  const { byId } = useLibrary();
  const { sizeOf } = useSizes();
  const { ensureSizes, trashMany, settle, updateSettings } = useActions();
  const settings = useSettings();
  const { similar } = useInsights();
  const { queued, start } = useCompressionControl();
  const { choices, update } = usePhotoChoices();
  const [sort, setSort] = useSort('review:similar', 'newest');
  const [sheet, setSheet] = useState<{ plan: SetPlan; groups: Group[]; one: boolean } | null>(null);
  const bestAction: PhotoAction = settings.compressBest ? 'compress' : 'keep';

  // Sets with photos waiting to be compressed are already decided.
  const groups = useMemo(() => {
    const open = queued.size ? similar.filter((g) => !g.ids.some((id) => queued.has(id))) : similar;
    const extra = (g: Group) =>
      g.ids.reduce((s, id) => {
        const it = id === g.best ? undefined : byId.get(id);
        return it ? s + sizeOf(it) : s;
      }, 0);
    return sortBy(open, sort, extra, (g) => byId.get(g.best)?.created ?? 0);
  }, [similar, queued, sort, byId, sizeOf]);

  const bests = useMemo(() => new Set(groups.map((g) => g.best)), [groups]);
  const actionOf = useCallback(
    (id: string): PhotoAction => choices.get(id) ?? (bests.has(id) ? bestAction : 'trash'),
    [choices, bests, bestAction]
  );

  useEffect(() => {
    const items: LibItem[] = [];
    for (const g of groups) {
      for (const id of g.ids) {
        const it = byId.get(id);
        if (it) items.push(it);
      }
      if (items.length >= 300) break;
    }
    if (items.length) ensureSizes(items);
  }, [groups, byId, ensureSizes]);

  const plan = useMemo(() => planSets(groups, actionOf, byId, sizeOf), [groups, actionOf, byId, sizeOf]);

  /** What all the extras are set to, or "mixed". */
  const extras = useMemo<PhotoAction | 'mixed'>(() => {
    let seen: PhotoAction | null = null;
    for (const g of groups) {
      for (const id of g.ids) {
        if (id === g.best) continue;
        const a = actionOf(id);
        if (seen && seen !== a) return 'mixed';
        seen = a;
      }
    }
    return seen ?? 'trash';
  }, [groups, actionOf]);
  const bestShots = useMemo<PhotoAction | 'mixed'>(() => {
    const all = new Set(groups.map((g) => actionOf(g.best)));
    return all.size === 1 ? [...all][0] : 'mixed';
  }, [groups, actionOf]);

  const setExtras = (a: PhotoAction) => {
    haptic('select');
    update((m) => {
      for (const g of groups) for (const id of g.ids) if (id !== g.best) m.set(id, a);
    });
  };
  const setBest = (a: PhotoAction) => {
    haptic('select');
    updateSettings({ compressBest: a === 'compress' });
    update((m) => {
      for (const g of groups) m.delete(g.best);
    });
  };

  // Rows keep the same callbacks while choices change, so only the touched set re-renders.
  const latest = useRef({ actionOf, byId, sizeOf });
  useEffect(() => {
    latest.current = { actionOf, byId, sizeOf };
  }, [actionOf, byId, sizeOf]);

  const cycle = useCallback(
    (id: string) => {
      haptic('select');
      update((m) => m.set(id, nextAction(latest.current.actionOf(id))));
    },
    [haptic, update]
  );

  const open = useCallback(
    (g: Group, id: string) => {
      const items = g.ids.map((x) => latest.current.byId.get(x)).filter((x): x is LibItem => !!x);
      openViewer({
        items,
        index: items.findIndex((i) => i.id === id),
        mode: 'view',
        choice: { get: (x) => latest.current.actionOf(x), set: (x, a) => update((m) => m.set(x, a)) },
      });
    },
    [update]
  );

  const askOne = useCallback((g: Group) => {
    const l = latest.current;
    setSheet({ plan: planSets([g], l.actionOf, l.byId, l.sizeOf), groups: [g], one: true });
  }, []);

  const apply = (p: SetPlan) => {
    if (!sheet) return;
    const { groups: done, one } = sheet;
    setSheet(null);
    const ids = done.flatMap((g) => g.ids);
    // Trash first: that part is instant and can't be lost.
    if (p.trash.length) trashMany(p.trash, done.filter((g) => g.ids.some((id) => actionOf(id) === 'trash')).length);
    settle(ids.filter((id) => actionOf(id) === 'keep'));
    if (p.compress.length) start({ items: p.compress, level: settings.compressLevel });
    update((m) => ids.forEach((id) => m.delete(id)));
    haptic('success');
    if (!one && p.compress.length) router.push('/compressing');
  };

  const size = Math.floor((width - 40 - 28 - 2 - GAP * 2) / 3);

  const renderItem = useCallback(
    ({ item: g }: { item: Group }) => (
      <SetCard group={g} code={g.ids.map((id) => CODE[actionOf(id)]).join('')} byId={byId} sizeOf={sizeOf} size={size} onCycle={cycle} onOpen={open} onApply={askOne} />
    ),
    [actionOf, byId, sizeOf, size, cycle, open, askOne]
  );

  const header = (
    <View style={{ gap: 12, marginBottom: 12 }}>
      <ScanBanner whileRunningOnly />
      <CompressionBanner />
      {groups.length ? (
        <>
          <Card style={{ gap: 12, padding: 14 }}>
            <View style={{ gap: 6 }}>
              <T variant="small" style={{ fontWeight: '700' }}>
                Set all extra shots to
              </T>
              <Segmented<string>
                options={[
                  { key: 'trash', label: 'Trash', icon: 'trash' },
                  { key: 'compress', label: 'Compress', icon: 'compress' },
                  { key: 'keep', label: 'Keep', icon: 'check' },
                ]}
                value={extras}
                onChange={(a) => setExtras(a as PhotoAction)}
              />
            </View>
            <View style={{ gap: 6 }}>
              <T variant="small" style={{ fontWeight: '700' }}>
                Set all best shots to
              </T>
              <Segmented<string>
                options={[
                  { key: 'keep', label: 'Keep as is', icon: 'check' },
                  { key: 'compress', label: 'Compress', icon: 'compress' },
                ]}
                value={bestShots}
                onChange={(a) => setBest(a as PhotoAction)}
              />
            </View>
          </Card>
          <SortBar value={sort} onChange={setSort} />
          <T variant="caption" color={c.muted}>
            Tap the label under a photo to change it, or the photo to see it full screen. Your choices are saved as you go.
          </T>
        </>
      ) : null}
    </View>
  );

  return (
    <Screen
      padded={false}
      footer={
        groups.length ? (
          <View style={{ gap: 8 }}>
            <Row gap={14} style={{ justifyContent: 'center' }}>
              <T variant="caption" color={c.del} style={{ fontWeight: '700' }}>
                Trash {formatCount(plan.trash.length)}
              </T>
              <T variant="caption" color={c.accentText} style={{ fontWeight: '700' }}>
                Compress {formatCount(plan.compress.length)}
              </T>
              <T variant="caption" color={c.keepText} style={{ fontWeight: '700' }}>
                Keep {formatCount(plan.kept)}
              </T>
            </Row>
            <Button label="Apply to all sets" icon="check" onPress={() => setSheet({ plan, groups, one: false })} />
          </View>
        ) : undefined
      }
    >
      <View style={{ paddingHorizontal: 20 }}>
        <Header title="Similar photos" subtitle={groups.length ? `${formatCount(groups.length)} set${groups.length === 1 ? '' : 's'}` : undefined} />
      </View>
      <FlatList
        data={groups}
        keyExtractor={(g) => g.key}
        renderItem={renderItem}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24, gap: 10, flexGrow: 1 }}
        initialNumToRender={5}
        maxToRenderPerBatch={5}
        windowSize={7}
        removeClippedSubviews
      />
      <ApplySheet plan={sheet?.plan ?? null} one={!!sheet?.one} onClose={() => setSheet(null)} onApply={apply} />
    </Screen>
  );
}

/** Memoized on `code` (each photo's choice as a letter), so a tap re-renders one set only. */
const SetCard = memo(function SetCard({
  group: g,
  code,
  byId,
  sizeOf,
  size,
  onCycle,
  onOpen,
  onApply,
}: {
  group: Group;
  code: string;
  byId: Map<string, LibItem>;
  sizeOf: (i: LibItem) => number;
  size: number;
  onCycle: (id: string) => void;
  onOpen: (g: Group, id: string) => void;
  onApply: (g: Group) => void;
}) {
  const c = useTheme();
  const items = g.ids.map((id, i) => ({ it: byId.get(id), action: FROM_CODE[code[i]] })).filter((x): x is { it: LibItem; action: PhotoAction } => !!x.it);
  const total = items.reduce((a, x) => a + sizeOf(x.it), 0);
  const open = useCallback((id: string) => onOpen(g, id), [g, onOpen]);
  return (
    <Card style={{ padding: 14, gap: 10 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T variant="small" style={{ fontWeight: '700', flex: 1 }}>
          {items.length} shots · {formatBytes(total)}
        </T>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Apply to this set"
          onPress={() => onApply(g)}
          hitSlop={8}
          style={({ pressed }) => ({ paddingHorizontal: 14, height: 32, borderRadius: 16, justifyContent: 'center', backgroundColor: c.accentSoft, opacity: pressed ? 0.7 : 1 })}
        >
          <T variant="small" color={c.accentText} style={{ fontWeight: '700' }}>
            Apply
          </T>
        </Pressable>
      </Row>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
        {items.map(({ it, action }) => (
          <ChoiceThumb key={it.id} item={it} size={size} action={action} best={it.id === g.best} bytes={sizeOf(it)} onCycle={onCycle} onOpen={open} />
        ))}
      </View>
    </Card>
  );
});
