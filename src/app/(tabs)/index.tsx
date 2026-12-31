import { Paths } from 'expo-file-system';
import { router } from 'expo-router';
import { useMemo } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { Icon, type IconName } from '@/components/Icon';
import { CompressionBanner } from '@/components/CompressionBanner';
import { ScanBanner } from '@/components/ScanBanner';
import { StorageChart } from '@/components/StorageChart';
import { StorageRing } from '@/components/StorageRing';
import { Button, Card, IconButton, IconTile, ProgressBar, Row, Screen, T } from '@/components/ui';
import { monthsList, nextDeckKey } from '@/lib/decks';
import { dayKey, formatBytes, formatCount, greeting } from '@/lib/format';
import { DAILY_QUEST_TARGET, XP, levelInfo, liveStreak, todayReviewed } from '@/lib/gamification';
import { useInsights } from '@/lib/insights';
import { manageLimitedAccess } from '@/lib/media';
import { freedThisMonth } from '@/lib/state';
import { useActions, useLibrary, usePersisted } from '@/lib/store';
import { useTheme, type Palette } from '@/lib/theme';
import { useNow } from '@/lib/useNow';

function diskSpace(): { total: number; free: number } {
  try {
    const total = Paths.totalDiskSpace;
    const free = Paths.availableDiskSpace;
    if (Number.isFinite(total) && total > 0 && Number.isFinite(free) && free >= 0) return { total, free: Math.min(free, total) };
  } catch {
    // unavailable
  }
  return { total: 0, free: 0 };
}

export default function Home() {
  const c = useTheme();
  const state = usePersisted();
  const { library, access } = useLibrary();
  const { reloadLibrary } = useActions();
  const insights = useInsights();
  const now = useNow();
  const today = dayKey(now);
  const lvl = levelInfo(state.stats.xp);
  const streak = liveStreak(state.stats, today);
  const quest = todayReviewed(state.stats, today);
  const questDone = state.stats.questClaimedDay === today;
  // Re-read disk space when the library or trash changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the deps intentionally bust the cache
  const disk = useMemo(() => diskSpace(), [library.items.length, state.stats.bytesFreed, now]);
  const used = disk.total ? (disk.total - disk.free) / disk.total : 0;
  const freed = freedThisMonth(state.history, now);
  const reclaimable = insights.bytes.total + insights.bytes.trash;

  const startSwiping = () => {
    const months = monthsList(library.items, state.decisions);
    const key = nextDeckKey('', months);
    router.push({ pathname: '/swipe', params: { deck: key ?? 'random:any' } });
  };

  const toneMap = tones(c);
  const categories: { kind: string; label: string; icon: IconName; bytes: number; count: number; tone: keyof typeof toneMap }[] = [
    { kind: 'duplicates', label: 'Duplicates', icon: 'copy', bytes: insights.bytes.duplicates, count: insights.counts.duplicates, tone: 'accent' },
    { kind: 'similar', label: 'Similar', icon: 'layers', bytes: insights.bytes.similar, count: insights.counts.similar, tone: 'keep' },
    { kind: 'screenshots', label: 'Screenshots', icon: 'phone', bytes: insights.bytes.screenshots, count: insights.counts.screenshots, tone: 'blue' },
    { kind: 'videos', label: 'Large videos', icon: 'video', bytes: insights.bytes.largeVideos, count: insights.counts.largeVideos, tone: 'del' },
  ];

  return (
    <Screen scroll>
      <Row style={{ justifyContent: 'space-between', paddingTop: 12, paddingBottom: 16 }}>
        <View>
          <T variant="small" color={c.muted}>
            {greeting()}
          </T>
          <T variant="title">Keep or Toss</T>
        </View>
        <Row gap={8}>
          <View
            accessible
            accessibilityLabel={`${streak} day streak`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 40, borderRadius: 999, backgroundColor: c.amberSoft }}
          >
            <Icon name="flame" size={16} color={c.amberText} strokeWidth={2.4} filled={streak > 0} />
            <T variant="small" color={c.amberText} style={{ fontWeight: '700' }}>
              {streak}
            </T>
          </View>
          <IconButton icon="settings" label="Settings" onPress={() => router.push('/settings')} />
        </Row>
      </Row>

      {access === 'limited' ? (
        <Pressable
          onPress={manageLimitedAccess}
          accessibilityRole="button"
          style={{ marginBottom: 14, padding: 14, borderRadius: 18, backgroundColor: c.blueSoft, flexDirection: 'row', gap: 10, alignItems: 'center' }}
        >
          <Icon name="info" size={20} color={c.blue} />
          <T variant="small" color={c.text} style={{ flex: 1 }}>
            Keep or Toss can only see the photos you selected. Tap to choose more.
          </T>
          <Icon name="chevron" size={18} color={c.muted} />
        </Pressable>
      ) : null}

      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 18, padding: 20, borderRadius: 28 }}>
        <StorageRing usedFraction={used} reclaimFraction={disk.total ? reclaimable / disk.total : 0} />
        <View style={{ flex: 1, gap: 10 }}>
          <View>
            <T variant="caption" color={c.muted}>
              You can free up
            </T>
            {library.status === 'loading' && library.items.length === 0 ? (
              <ActivityIndicator color={c.keep} style={{ alignSelf: 'flex-start', marginTop: 8 }} />
            ) : (
              <T variant="title" color={c.keep} style={{ fontSize: 30, lineHeight: 36 }} numberOfLines={1} adjustsFontSizeToFit>
                {formatBytes(reclaimable)}
              </T>
            )}
          </View>
          <View style={{ gap: 4 }}>
            {disk.total ? (
              <Legend color={c.accent} label={`Used ${formatBytes(disk.total - disk.free)} of ${formatBytes(disk.total, 0)}`} />
            ) : null}
            <Legend color={c.keep} label={`${formatCount(library.items.length)} photos & videos`} />
          </View>
        </View>
      </Card>

      <View style={{ marginTop: 10 }}>
        <CompressionBanner />
        <ScanBanner />
      </View>

      <View style={{ marginTop: 18, gap: 8 }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <T variant="small" style={{ fontWeight: '600' }}>
            Level {lvl.level} · {lvl.title}
          </T>
          <T variant="small" color={c.muted}>
            {formatCount(lvl.into)} / {formatCount(lvl.needed)} XP
          </T>
        </Row>
        <ProgressBar value={lvl.progress} />
      </View>

      <Button label="Start swiping" icon="cards" onPress={startSwiping} style={{ marginTop: 18 }} disabled={library.items.length === 0} />

      <Card style={{ marginTop: 14, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 }}>
        <IconTile icon={questDone ? 'check' : 'target'} color={c.amberText} bg={c.amberSoft} />
        <View style={{ flex: 1, gap: 6 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <T variant="small" style={{ fontWeight: '600' }}>
              {questDone ? 'Daily quest complete' : `Daily quest · Review ${DAILY_QUEST_TARGET}`}
            </T>
            <T variant="small" color={c.amberText} style={{ fontWeight: '700' }}>
              {questDone ? 'Done' : `+${XP.dailyQuest} XP`}
            </T>
          </Row>
          <ProgressBar value={quest / DAILY_QUEST_TARGET} color={c.amber} height={6} />
        </View>
      </Card>

      {insights.counts.trash > 0 ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/trash')}
          style={({ pressed }) => ({
            marginTop: 10,
            padding: 14,
            borderRadius: 20,
            backgroundColor: c.delSoft,
            borderWidth: 1,
            borderColor: c.delBorder,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <IconTile icon="trash" color={c.del} bg={c.scheme === 'dark' ? '#3A1A22' : '#FAD9DC'} />
          <View style={{ flex: 1 }}>
            <T variant="small" style={{ fontWeight: '700' }}>
              {formatCount(insights.counts.trash)} in trash · {formatBytes(insights.bytes.trash)}
            </T>
            <T variant="caption" color={c.delText}>
              Review and empty to free the space
            </T>
          </View>
          <Icon name="chevron" size={18} color={c.delText} />
        </Pressable>
      ) : null}

      <View style={{ marginTop: 10, gap: 10 }}>
        <HomeLink icon="broom" title="Smart Cleanup" detail="Suggestions for photos, files and apps, biggest first" onPress={() => router.push('/cleanup')} />
        <StorageChart refresh={`${library.items.length}:${state.stats.bytesFreed}`} />
        <HomeLink
          icon="clock"
          title={freed > 0 ? `You freed ${formatBytes(freed)} this month` : 'Cleanup history'}
          detail="See what you cleaned, day by day"
          onPress={() => router.push('/history')}
        />
      </View>

      <View style={{ marginTop: 14, flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {categories.map((cat) => (
          <Pressable
            key={cat.kind}
            accessibilityRole="button"
            accessibilityLabel={`${cat.label}, ${formatBytes(cat.bytes)}, ${cat.count} items`}
            onPress={() => router.push({ pathname: '/review/[kind]', params: { kind: cat.kind } })}
            style={({ pressed }) => ({
              flexGrow: 1,
              flexBasis: '46%',
              padding: 14,
              borderRadius: 20,
              backgroundColor: c.surface,
              borderWidth: 1,
              borderColor: c.border,
              gap: 10,
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <IconTile icon={cat.icon} color={toneMap[cat.tone].fg} bg={toneMap[cat.tone].bg} size={36} />
            <View>
              <T variant="small" color={c.textSec}>
                {cat.label}
              </T>
              <T variant="stat" numberOfLines={1}>
                {(cat.kind === 'duplicates' || cat.kind === 'similar') && insights.scannedFraction === 0 ? '—' : formatBytes(cat.bytes)}
              </T>
              <T variant="caption" color={c.muted}>
                {(cat.kind === 'duplicates' || cat.kind === 'similar') && insights.scannedFraction === 0
                  ? 'Tap to scan'
                  : `${formatCount(cat.count)} item${cat.count === 1 ? '' : 's'}`}
              </T>
            </View>
          </Pressable>
        ))}
      </View>

      {library.status === 'error' ? (
        <Card tone="del" style={{ marginTop: 14 }}>
          <T variant="small">Couldn&apos;t read your library. {library.error}</T>
          <Button label="Try again" small kind="secondary" onPress={reloadLibrary} style={{ marginTop: 10 }} />
        </Card>
      ) : null}
    </Screen>
  );
}

function HomeLink({ icon, title, detail, onPress }: { icon: IconName; title: string; detail: string; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 14,
        borderRadius: 20,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <IconTile icon={icon} color={c.accentText} bg={c.accentSoft} />
      <View style={{ flex: 1 }}>
        <T variant="small" style={{ fontWeight: '700' }}>
          {title}
        </T>
        <T variant="caption" color={c.muted}>
          {detail}
        </T>
      </View>
      <Icon name="chevron" size={18} color={c.muted} />
    </Pressable>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  const c = useTheme();
  return (
    <Row gap={6}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
      <T variant="caption" color={c.textSec} numberOfLines={1} style={{ flexShrink: 1 }}>
        {label}
      </T>
    </Row>
  );
}

function tones(c: Palette) {
  return {
    accent: { fg: c.accentText, bg: c.accentSoft },
    keep: { fg: c.keepText, bg: c.keepSoft },
    blue: { fg: c.blue, bg: c.blueSoft },
    del: { fg: c.del, bg: c.delSoft },
  };
}
