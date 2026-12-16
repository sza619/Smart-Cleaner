import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/Icon';
import { EmptyState, IconTile, ProgressBar, Row, T } from '@/components/ui';
import { RANDOM_FILTERS, deckItems, deckProgress, monthsList, type MonthEntry, type RandomFilter } from '@/lib/decks';
import { formatBytes, formatCount, monthLabelShort } from '@/lib/format';
import { useInsights } from '@/lib/insights';
import { useLibrary, usePersisted } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import { useNow } from '@/lib/useNow';

const MONTH_COLORS = ['#8B6CFF', '#6CB6FF', '#34D399', '#FFB547', '#FF8095', '#B3A0FF', '#5ED3E8', '#F5A97F'];

export default function Decks() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const { library } = useLibrary();
  const state = usePersisted();
  const insights = useInsights();
  const [pickRandom, setPickRandom] = useState(false);
  const items = library.items;

  const months = useMemo(() => monthsList(items, state.decisions), [items, state.decisions]);
  const now = useNow();
  const smart = useMemo(() => {
    const otd = deckProgress('onthisday', items, state.decisions, now);
    const rec = deckProgress('recents', items, state.decisions, now);
    const shots = deckProgress('screenshots', items, state.decisions, now);
    const vids = deckProgress('videos', items, state.decisions, now);
    const d = new Date(now);
    return [
      { key: 'onthisday', title: 'On this day', sub: `${d.getDate()} ${d.toLocaleString('en-US', { month: 'short' })} · ${formatCount(otd.total - otd.done)} left`, icon: 'calendar' as IconName, fg: c.accentText, bg: c.accentSoft, empty: otd.total === otd.done },
      { key: 'random', title: 'Random', sub: 'Pick what to see', icon: 'shuffle' as IconName, fg: c.blue, bg: c.blueSoft, empty: false },
      { key: 'recents', title: 'Recents', sub: `Last 30 days · ${formatCount(rec.total - rec.done)} left`, icon: 'clock' as IconName, fg: c.keepText, bg: c.keepSoft, empty: rec.total === rec.done },
      { key: 'screenshots', title: 'Screenshots', sub: `${formatCount(shots.total - shots.done)} left`, icon: 'phone' as IconName, fg: c.amberText, bg: c.amberSoft, empty: shots.total === shots.done },
      { key: 'videos', title: 'Videos', sub: `${formatCount(vids.total - vids.done)} left`, icon: 'video' as IconName, fg: c.del, bg: c.delSoft, empty: vids.total === vids.done },
    ];
  }, [items, state.decisions, c, now]);

  const randomCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const f of RANDOM_FILTERS) {
      out[f.key] = deckItems(`random:${f.key}`, items).filter((i) => state.decisions[i.id] === undefined).length;
    }
    return out;
  }, [items, state.decisions]);

  const open = (key: string) => {
    if (key === 'random') {
      setPickRandom(true);
      return;
    }
    router.push({ pathname: '/swipe', params: { deck: key } });
  };

  const header = (
    <View style={{ gap: 18, paddingBottom: 14 }}>
      <Row style={{ justifyContent: 'space-between', paddingTop: 12 }}>
        <T variant="title">Pick a deck</T>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Trash, ${insights.counts.trash} items`}
          onPress={() => router.push('/trash')}
          style={{ height: 40, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: c.delBorder, backgroundColor: c.delSoft, flexDirection: 'row', alignItems: 'center', gap: 6 }}
        >
          <Icon name="trash" size={16} color={c.delText} />
          <T variant="small" color={c.delText} style={{ fontWeight: '700' }}>
            Trash · {formatCount(insights.counts.trash)}
          </T>
        </Pressable>
      </Row>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {smart.map((d) => (
          <Pressable
            key={d.key}
            accessibilityRole="button"
            accessibilityLabel={`${d.title}. ${d.sub}`}
            onPress={() => open(d.key)}
            style={({ pressed }) => ({
              flexGrow: 1,
              flexBasis: '46%',
              height: 100,
              borderRadius: 22,
              borderWidth: 1,
              borderColor: c.border,
              backgroundColor: c.surface,
              padding: 14,
              justifyContent: 'space-between',
              opacity: pressed ? 0.85 : d.empty ? 0.6 : 1,
            })}
          >
            <Row style={{ justifyContent: 'space-between' }}>
              <IconTile icon={d.icon} color={d.fg} bg={d.bg} size={32} />
              {d.empty ? <Icon name="check" size={18} color={c.keep} strokeWidth={2.6} /> : null}
            </Row>
            <View>
              <T variant="bodyStrong" numberOfLines={1}>
                {d.title}
              </T>
              <T variant="caption" color={c.muted} numberOfLines={1}>
                {d.sub}
              </T>
            </View>
          </Pressable>
        ))}
      </View>
      {insights.counts.duplicates + insights.counts.similar > 0 ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/review/[kind]', params: { kind: insights.counts.duplicates > 0 ? 'duplicates' : 'similar' } })}
          style={{ padding: 14, borderRadius: 18, backgroundColor: c.keepSoft, borderWidth: 1, borderColor: c.keepBorder, flexDirection: 'row', gap: 10, alignItems: 'center' }}
        >
          <Icon name="layers" size={20} color={c.keepText} />
          <T variant="small" style={{ flex: 1, fontWeight: '600' }}>
            {formatCount(insights.counts.duplicates + insights.counts.similar)} look-alikes found ·{' '}
            {formatBytes(insights.bytes.duplicates + insights.bytes.similar)}
          </T>
          <Icon name="chevron" size={18} color={c.keepText} />
        </Pressable>
      ) : null}
      <Row style={{ justifyContent: 'space-between', marginTop: 4 }}>
        <T variant="h2">By month</T>
        <T variant="caption" color={c.muted}>
          {formatCount(items.length)} items
        </T>
      </Row>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top }}>
      <FlatList
        data={months}
        keyExtractor={(m) => m.key}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}
        ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
        renderItem={({ item, index }) => <MonthRow m={item} color={MONTH_COLORS[index % MONTH_COLORS.length]} />}
        ListEmptyComponent={
          library.status === 'ready' ? (
            <EmptyState icon="image" title="No photos yet" body="When you take photos or videos, they'll show up here as decks." />
          ) : undefined
        }
        initialNumToRender={12}
        windowSize={7}
      />
      <RandomSheet
        visible={pickRandom}
        counts={randomCounts}
        onClose={() => setPickRandom(false)}
        onPick={(f) => {
          setPickRandom(false);
          router.push({ pathname: '/swipe', params: { deck: `random:${f}` } });
        }}
      />
    </View>
  );
}

function MonthRow({ m, color }: { m: MonthEntry; color: string }) {
  const c = useTheme();
  const done = m.done >= m.total;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${monthLabelShort(m.key)}, ${m.done} of ${m.total} reviewed`}
      onPress={() => router.push({ pathname: '/swipe', params: { deck: `month:${m.key}` } })}
      style={({ pressed }) => ({
        height: 66,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface,
        paddingHorizontal: 16,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <View style={{ width: 6, height: 34, borderRadius: 3, backgroundColor: color }} />
      <View style={{ flex: 1, gap: 7 }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <T variant="h1" style={{ fontSize: 16, letterSpacing: 0.5, lineHeight: 20 }}>
            {monthLabelShort(m.key)}
          </T>
          <T variant="caption" color={c.muted}>
            {formatCount(m.done)} / {formatCount(m.total)}
          </T>
        </Row>
        <ProgressBar value={m.total ? m.done / m.total : 0} color={done ? c.keep : color} height={4} />
      </View>
      {done ? (
        <T variant="caption" color={c.keepText} style={{ fontWeight: '800' }}>
          DONE
        </T>
      ) : (
        <Icon name="chevron" size={18} color={c.muted} />
      )}
    </Pressable>
  );
}

function RandomSheet({
  visible,
  counts,
  onClose,
  onPick,
}: {
  visible: boolean;
  counts: Record<string, number>;
  onClose: () => void;
  onPick: (f: RandomFilter) => void;
}) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const icons: Record<RandomFilter, IconName> = { any: 'shuffle', photos: 'image', videos: 'video', screenshots: 'phone', live: 'live' };
  const colors: Record<RandomFilter, string> = { any: c.blue, photos: c.accent, videos: c.del, screenshots: c.keep, live: c.amber };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={{ flex: 1, backgroundColor: c.scrim }} onPress={onClose} accessibilityLabel="Close" />
      <View
        style={{
          backgroundColor: c.bg,
          borderTopLeftRadius: 28,
          borderTopRightRadius: 28,
          padding: 20,
          paddingBottom: Math.max(insets.bottom, 16) + 8,
          gap: 10,
        }}
      >
        <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: c.borderStrong, marginBottom: 6 }} />
        <T variant="h1" style={{ textAlign: 'center' }}>
          What should Random show?
        </T>
        {RANDOM_FILTERS.map((f) => {
          const n = counts[f.key] ?? 0;
          return (
            <Pressable
              key={f.key}
              accessibilityRole="button"
              disabled={n === 0}
              onPress={() => onPick(f.key)}
              style={({ pressed }) => ({
                height: 58,
                borderRadius: 18,
                backgroundColor: c.surface,
                borderWidth: 1,
                borderColor: c.border,
                flexDirection: 'row',
                alignItems: 'center',
                paddingHorizontal: 16,
                gap: 12,
                opacity: n === 0 ? 0.4 : pressed ? 0.85 : 1,
              })}
            >
              <View style={{ width: 6, height: 28, borderRadius: 3, backgroundColor: colors[f.key] }} />
              <Icon name={icons[f.key]} size={20} color={colors[f.key]} />
              <T variant="bodyStrong" style={{ flex: 1 }}>
                {f.label}
              </T>
              <T variant="caption" color={c.muted}>
                {formatCount(n)} left
              </T>
            </Pressable>
          );
        })}
      </View>
    </Modal>
  );
}
