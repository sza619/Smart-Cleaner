import { useWindowDimensions, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Card, IconTile, ProgressBar, Row, Screen, T } from '@/components/ui';
import { dayKey, formatBytes, formatCount, formatDate } from '@/lib/format';
import { BADGES, levelInfo, liveStreak } from '@/lib/gamification';
import { usePersisted } from '@/lib/store';
import { fonts, useTheme } from '@/lib/theme';
import { useNow } from '@/lib/useNow';

export default function Trophies() {
  const c = useTheme();
  const state = usePersisted();
  const { width } = useWindowDimensions();
  const now = useNow();
  const s = state.stats;
  const lvl = levelInfo(s.xp);
  const streak = liveStreak(s, dayKey(now));
  const owned = BADGES.filter((b) => state.badges[b.id]).length;
  const badgeW = Math.floor((width - 40 - 20) / 3);

  const stats = [
    { label: 'Space freed', value: formatBytes(s.bytesFreed) },
    { label: 'Reviewed', value: formatCount(s.reviewed) },
    { label: 'Deleted', value: formatCount(s.deleted) },
    { label: 'Kept', value: formatCount(s.kept + s.favorited) },
    { label: 'Decks cleared', value: formatCount(s.decksCompleted) },
    { label: 'Best streak', value: `${s.bestStreak} d` },
  ];

  return (
    <Screen scroll>
      <View style={{ paddingTop: 12, paddingBottom: 16 }}>
        <T variant="title">Trophies</T>
        <T variant="small" color={c.muted}>
          {owned} of {BADGES.length} badges earned
        </T>
      </View>

      <Card tone="accent" style={{ gap: 14, padding: 20 }}>
        <Row gap={14}>
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: 20,
              backgroundColor: c.accent,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <T style={{ fontFamily: fonts.display, fontSize: 30, color: c.onAccent }}>{lvl.level}</T>
          </View>
          <View style={{ flex: 1 }}>
            <T variant="label" color={c.accentText}>
              LEVEL {lvl.level}
            </T>
            <T variant="h1">{lvl.title}</T>
            <T variant="caption" color={c.textSec}>
              {formatCount(s.xp)} XP total
            </T>
          </View>
        </Row>
        <ProgressBar value={lvl.progress} />
        <Row style={{ justifyContent: 'space-between' }}>
          <T variant="caption" color={c.textSec}>
            {formatCount(lvl.into)} / {formatCount(lvl.needed)} XP
          </T>
          <Row gap={4}>
            <Icon name="levelUp" size={14} color={c.accentText} strokeWidth={2.4} />
            <T variant="caption" color={c.textSec}>
              Level {lvl.level + 1}
            </T>
          </Row>
        </Row>
      </Card>

      <Row gap={10} style={{ marginTop: 10 }}>
        <Card tone="amber" style={{ flex: 1, gap: 2 }}>
          <Row gap={6}>
            <Icon name="flame" size={16} color={c.amberText} filled={streak > 0} />
            <T variant="stat">{streak}</T>
          </Row>
          <T variant="caption" color={c.amberText}>
            day streak
          </T>
        </Card>
        <Card tone="keep" style={{ flex: 1, gap: 2 }}>
          <Row gap={6}>
            <Icon name="disk" size={16} color={c.keep} />
            <T variant="stat" numberOfLines={1} adjustsFontSizeToFit>
              {formatBytes(s.bytesFreed)}
            </T>
          </Row>
          <T variant="caption" color={c.keepText}>
            freed so far
          </T>
        </Card>
      </Row>

      <T variant="label" color={c.muted} style={{ marginTop: 24, marginBottom: 10 }}>
        STATS
      </T>
      <Card style={{ flexDirection: 'row', flexWrap: 'wrap', padding: 6 }}>
        {stats.map((st) => (
          <View key={st.label} style={{ width: '33.33%', padding: 10, gap: 2 }}>
            <T variant="stat" numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 18 }}>
              {st.value}
            </T>
            <T variant="caption" color={c.muted}>
              {st.label}
            </T>
          </View>
        ))}
      </Card>

      <T variant="label" color={c.muted} style={{ marginTop: 24, marginBottom: 10 }}>
        BADGES
      </T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {BADGES.map((b) => {
          const at = state.badges[b.id];
          const got = !!at;
          return (
            <View
              key={b.id}
              accessible
              accessibilityLabel={`${b.title}. ${b.description}. ${got ? 'Earned' : 'Locked'}`}
              style={{
                width: badgeW,
                padding: 12,
                borderRadius: 20,
                backgroundColor: c.surface,
                borderWidth: 1,
                borderColor: got ? c.amberBorder : c.border,
                alignItems: 'center',
                gap: 8,
                opacity: got ? 1 : 0.55,
              }}
            >
              {got ? (
                <IconTile icon={b.icon} color={c.amberText} bg={c.amberSoft} size={44} />
              ) : (
                <IconTile icon="lock" color={c.muted} bg={c.surfaceAlt} size={44} />
              )}
              <T variant="caption" style={{ fontWeight: '700', textAlign: 'center' }} numberOfLines={2}>
                {b.title}
              </T>
              <T variant="caption" color={c.muted} style={{ textAlign: 'center', fontSize: 11, lineHeight: 14 }} numberOfLines={3}>
                {got ? formatDate(at) : b.description}
              </T>
            </View>
          );
        })}
      </View>
    </Screen>
  );
}
