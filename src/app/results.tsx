import { router } from 'expo-router';
import { useMemo } from 'react';
import { View } from 'react-native';
import Animated, { FadeInDown, ZoomIn } from 'react-native-reanimated';

import { Icon } from '@/components/Icon';
import { Button, Card, ProgressBar, Row, Screen, T } from '@/components/ui';
import { deckTitle, monthsList, nextDeckKey } from '@/lib/decks';
import { dayKey, formatBytes, formatCount, splitBytes } from '@/lib/format';
import { levelInfo, liveStreak } from '@/lib/gamification';
import { useInsights } from '@/lib/insights';
import { useStore } from '@/lib/store';
import { fonts, useTheme } from '@/lib/theme';
import { useEmptyTrash } from '@/lib/useEmptyTrash';
import { useNow } from '@/lib/useNow';

export default function Results() {
  const c = useTheme();
  const { lastSession, state, library } = useStore();
  const insights = useInsights();
  const empty = useEmptyTrash();
  const now = useNow();

  const next = useMemo(() => {
    if (!lastSession) return null;
    return nextDeckKey(lastSession.deckKey, monthsList(library.items, state.decisions));
  }, [lastSession, library.items, state.decisions]);

  if (!lastSession) {
    return (
      <Screen>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 }}>
          <T variant="h1">No session yet</T>
          <Button label="Go home" onPress={() => router.replace('/')} />
        </View>
      </Screen>
    );
  }

  const s = lastSession;
  const lvl = levelInfo(state.stats.xp);
  const streak = liveStreak(state.stats, dayKey(now));
  const freedNow = empty.freed !== null;
  const [num, unit] = splitBytes(freedNow ? empty.freed! : s.bytes);
  const trashCount = insights.counts.trash;
  const heading = `${deckTitle(s.deckKey, true).toUpperCase()} · ${s.deckFinished ? 'DECK CLEARED' : 'SESSION DONE'}`;

  return (
    <Screen
      footer={
        <View style={{ gap: 10 }}>
          {trashCount > 0 && !freedNow ? (
            <Button
              label={`Empty trash · ${formatBytes(insights.bytes.trash)}`}
              kind="danger"
              icon="trash"
              loading={empty.busy}
              onPress={() => empty.run(trashCount, insights.bytes.trash)}
            />
          ) : null}
          {next ? (
            <Button
              label={`Next deck: ${deckTitle(next, true)}`}
              kind={trashCount > 0 && !freedNow ? 'secondary' : 'primary'}
              icon="cards"
              onPress={() => router.replace({ pathname: '/swipe', params: { deck: next } })}
            />
          ) : null}
          <Button label="Back to home" kind="ghost" small onPress={() => router.replace('/')} />
        </View>
      }
    >
      <View style={{ flex: 1, justifyContent: 'center', gap: 22 }}>
        <Animated.View entering={FadeInDown.duration(300)} style={{ alignItems: 'center', gap: 4 }}>
          <T variant="label" color={c.muted} style={{ textAlign: 'center' }}>
            {heading}
          </T>
          <Animated.View entering={ZoomIn.delay(120).springify()} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginTop: 6 }}>
            <T variant="display" style={{ fontSize: 72, lineHeight: 78 }} numberOfLines={1} adjustsFontSizeToFit>
              {num}
            </T>
            <T style={{ fontFamily: fonts.display, fontSize: 30, lineHeight: 52 }}>{unit}</T>
          </Animated.View>
          <T variant="bodyStrong" color={c.keep}>
            {freedNow ? 'freed from your phone' : s.trashed > 0 ? 'ready to free' : 'nothing to delete this time'}
          </T>
        </Animated.View>

        <Animated.View entering={FadeInDown.delay(150).duration(300)} style={{ flexDirection: 'row', gap: 10 }}>
          <Card tone="keep" style={{ flex: 1 }}>
            <T variant="title" color={c.keep} style={{ fontSize: 32, lineHeight: 38 }}>
              {formatCount(s.kept + s.favorited)}
            </T>
            <T variant="label" color={c.keepText}>
              KEPT{s.favorited ? ` · ${s.favorited} ★` : ''}
            </T>
          </Card>
          <Card tone="del" style={{ flex: 1 }}>
            <T variant="title" color={c.del} style={{ fontSize: 32, lineHeight: 38 }}>
              {formatCount(s.trashed)}
            </T>
            <T variant="label" color={c.delText}>
              IN TRASH
            </T>
          </Card>
        </Animated.View>

        <Animated.View entering={FadeInDown.delay(250).duration(300)}>
          <Card style={{ gap: 12 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <T variant="bodyStrong">+{formatCount(s.xpEarned)} XP earned</T>
              <Row gap={6}>
                <T variant="small" color={c.muted}>
                  Level {lvl.level}
                </T>
                <Icon name="levelUp" size={16} color={c.accentText} strokeWidth={2.4} />
                <T variant="small" color={c.muted}>
                  {lvl.level + 1} in {formatCount(lvl.needed - lvl.into)} XP
                </T>
              </Row>
            </Row>
            <ProgressBar value={lvl.progress} />
            <Row style={{ justifyContent: 'space-between' }}>
              <Row gap={6}>
                <Icon name="flame" size={14} color={c.amberText} filled={streak > 0} />
                <T variant="caption" color={c.textSec}>
                  {streak} day streak
                </T>
              </Row>
              <T variant="caption" color={c.textSec}>
                Total freed {formatBytes(state.stats.bytesFreed)}
              </T>
            </Row>
          </Card>
        </Animated.View>
      </View>
    </Screen>
  );
}
