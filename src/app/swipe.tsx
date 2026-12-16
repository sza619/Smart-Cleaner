import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Icon } from '@/components/Icon';
import { BackCard, SwipeCard, type SwipeCardHandle } from '@/components/SwipeCard';
import { Button, EmptyState, Header, IconButton, Screen, T, useHaptics } from '@/components/ui';
import { buildSession, deckProgress, deckTitle, isValidDeckKey } from '@/lib/decks';
import { xpForDecision } from '@/lib/gamification';
import { useActions, useLibrary, usePersisted, useSizes } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import type { Decision, LibItem } from '@/lib/types';

type Step = { item: LibItem; decision: Decision; bytes: number; xp: number; index: number };

export default function SwipeScreen() {
  const c = useTheme();
  const params = useLocalSearchParams<{ deck?: string }>();
  const deckKey = typeof params.deck === 'string' && isValidDeckKey(params.deck) ? params.deck : 'random:any';
  const { library, byId } = useLibrary();
  const state = usePersisted();
  const { sizes, sizeOf } = useSizes();
  const { decide, undo, ensureSizes, finishSession, setScanThrottled } = useActions();
  const haptic = useHaptics();

  // The session is fixed when the screen opens (and once the library has loaded).
  const [session, setSession] = useState<LibItem[] | null>(null);
  if (session === null && library.status === 'ready') {
    setSession(buildSession(deckKey, library.items, state.decisions, state.settings.sessionSize));
  }

  const [index, setIndex] = useState(0);
  const [history, setHistory] = useState<Step[]>([]);
  const [toast, setToast] = useState('');
  const cardRef = useRef<SwipeCardHandle>(null);
  const finishing = useRef(false);
  const locked = useRef(false);

  const items = useMemo(() => session ?? [], [session]);
  const current = items[index];
  const total = items.length;

  // Exact sizes for the cards coming up, and their images decoded ahead of time.
  useEffect(() => {
    if (!items.length) return;
    const next = items.slice(index, index + 4);
    ensureSizes(next);
    const photos = next.slice(1).filter((i) => i.kind === 'photo').map((i) => i.id);
    if (photos.length) Image.prefetch(photos, 'memory').catch(() => {});
  }, [items, index, ensureSizes]);

  // Swiping gets priority over a look-alike scan running in the background.
  useEffect(() => {
    setScanThrottled(true);
    return () => setScanThrottled(false);
  }, [setScanThrottled]);

  // A card may disappear from the library mid-session (deleted elsewhere): skip it.
  if (current && library.status === 'ready' && !byId.has(current.id)) setIndex(index + 1);

  const onDecision = (decision: Decision) => {
    if (!current) return;
    locked.current = false;
    const bytes = sizeOf(current);
    const xp = decide(current, decision);
    haptic(decision === 'trash' ? 'medium' : decision === 'fav' ? 'success' : 'light');
    setToast(`+${xp || xpForDecision(decision)} XP`);
    setHistory((h) => [...h, { item: current, decision, bytes, xp, index }]);
    setIndex((i) => i + 1);
  };

  const press = (d: Decision) => {
    if (!current || locked.current) return;
    locked.current = true;
    cardRef.current?.fling(d);
    // Safety: never stay locked if an animation is interrupted.
    setTimeout(() => (locked.current = false), 600);
  };

  const onUndo = () => {
    const last = history[history.length - 1];
    if (!last) return;
    undo(last.item.id);
    haptic('select');
    setHistory((h) => h.slice(0, -1));
    setIndex(last.index);
    setToast('Undone');
  };

  // Session complete -> results.
  useEffect(() => {
    if (!session || session.length === 0 || index < session.length || finishing.current) return;
    finishing.current = true;
    const kept = history.filter((h) => h.decision === 'keep').length;
    const trashed = history.filter((h) => h.decision === 'trash').length;
    const favorited = history.filter((h) => h.decision === 'fav').length;
    const bytes = history.filter((h) => h.decision === 'trash').reduce((a, h) => a + h.bytes, 0);
    const xpEarned = history.reduce((a, h) => a + h.xp, 0);
    const progress = deckProgress(deckKey, library.items, state.decisions);
    finishSession({
      deckKey,
      kept,
      trashed,
      favorited,
      bytes,
      xpEarned,
      deckFinished: progress.total > 0 && progress.done >= progress.total,
    });
    router.replace('/results');
  }, [index, session, history, deckKey, library.items, state.decisions, finishSession]);

  const keptCount = useMemo(() => history.filter((h) => h.decision !== 'trash').length, [history]);
  const trashCount = history.length - keptCount;
  const done = Math.min(index, total);
  const pct = total ? Math.round((done / total) * 100) : 0;

  const title = deckTitle(deckKey).toUpperCase();

  if (session === null) {
    return (
      <Screen>
        <Header title={title} />
        <EmptyState icon="cards" title="Shuffling your deck…" body="Getting your photos ready." />
      </Screen>
    );
  }

  if (session.length === 0) {
    return (
      <Screen>
        <Header title={title} />
        <EmptyState
          icon="check"
          title="All caught up"
          body="You've already reviewed everything in this deck. Pick another one to keep going."
          action={<Button label="Choose another deck" icon="cards" onPress={() => router.replace('/decks')} />}
        />
      </Screen>
    );
  }

  return (
    <Screen contentStyle={{ paddingBottom: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 }}>
        <IconButton icon="back" label="End session" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
        <View style={{ alignItems: 'center', flex: 1 }}>
          <T variant="h1" style={{ fontSize: 17, letterSpacing: 0.5 }} numberOfLines={1}>
            {title}
          </T>
          <T variant="caption" color={c.muted}>
            {done} / {total} · {pct}%
          </T>
        </View>
        <IconButton icon="undo" label="Undo" onPress={onUndo} disabled={history.length === 0} />
      </View>

      <View style={{ height: 6, borderRadius: 3, backgroundColor: c.track, flexDirection: 'row', overflow: 'hidden', marginTop: 6 }}>
        <View style={{ width: `${(keptCount / total) * 100}%`, backgroundColor: c.keep }} />
        <View style={{ width: `${(trashCount / total) * 100}%`, backgroundColor: c.del }} />
      </View>

      <View style={{ flex: 1, marginTop: 18, marginBottom: 16 }}>
        {items[index + 2] ? <BackCard item={items[index + 2]} depth={2} /> : null}
        {items[index + 1] ? <BackCard item={items[index + 1]} depth={1} /> : null}
        {current ? (
          <Animated.View key={current.id} entering={FadeIn.duration(140)} style={{ flex: 1 }}>
            <SwipeCard
              ref={cardRef}
              item={current}
              bytes={sizeOf(current)}
              exact={sizes[current.id] !== undefined}
              remaining={total - index}
              onDecision={onDecision}
            />
          </Animated.View>
        ) : null}
      </View>

      <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 22 }}>
        <RoundButton label="Delete" icon="trash" size={72} fg={c.del} bg={c.delSoft} border={c.delBorder} onPress={() => press('trash')} />
        <RoundButton label="Favorite" icon="star" size={54} fg={c.amber} bg={c.amberSoft} border={c.amberBorder} onPress={() => press('fav')} />
        <RoundButton label="Keep" icon="check" size={72} fg={c.keep} bg={c.keepSoft} border={c.keepBorder} onPress={() => press('keep')} />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, paddingHorizontal: 4 }}>
        <T variant="caption" color={c.muted}>
          ← Delete
        </T>
        <T variant="caption" color={c.amberText} style={{ fontWeight: '700' }}>
          {toast || 'Swipe up to favorite'}
        </T>
        <T variant="caption" color={c.muted}>
          Keep →
        </T>
      </View>
    </Screen>
  );
}

function RoundButton({
  label,
  icon,
  size,
  fg,
  bg,
  border,
  onPress,
}: {
  label: string;
  icon: 'trash' | 'star' | 'check';
  size: number;
  fg: string;
  bg: string;
  border: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 1,
        borderColor: border,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
        transform: [{ scale: pressed ? 0.92 : 1 }],
      })}
    >
      <Icon name={icon} size={size * 0.4} color={fg} strokeWidth={2.4} />
    </Pressable>
  );
}
