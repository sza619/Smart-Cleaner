import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Alert, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  ZoomIn,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { Icon } from '@/components/Icon';
import { Button, Card, Header, Row, Screen, T, useHaptics } from '@/components/ui';
import { BackgroundNote, PulseOrb, SmoothBar, Stat } from '@/components/WorkProgress';
import { useCompression } from '@/lib/compression';
import { BackgroundWork } from '@/lib/deviceStorage';
import { formatEta } from '@/lib/eta';
import { formatBytes, formatCount } from '@/lib/format';
import { useTheme } from '@/lib/theme';

/** Shows the photo being worked on, gently "squeezing" to show it's being made smaller. */
function Squeeze({ uri }: { uri: string }) {
  const c = useTheme();
  const squeeze = useSharedValue(0);
  useEffect(() => {
    squeeze.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 700, easing: Easing.inOut(Easing.cubic) }),
        withTiming(0, { duration: 700, easing: Easing.inOut(Easing.cubic) })
      ),
      -1
    );
    return () => cancelAnimation(squeeze);
  }, [squeeze]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: 1 - squeeze.value * 0.08 }], borderRadius: 22 + squeeze.value * 10 }));
  const arrows = useAnimatedStyle(() => ({ opacity: 0.4 + squeeze.value * 0.6 }));
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={[{ width: 176, height: 176, overflow: 'hidden', backgroundColor: c.surfaceAlt }, style]}>
        <Animated.View key={uri} entering={FadeIn.duration(220)} exiting={FadeOut.duration(180)} style={{ flex: 1 }}>
          <Image source={{ uri }} style={{ flex: 1 }} contentFit="cover" cachePolicy="memory" accessibilityIgnoresInvertColors />
        </Animated.View>
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        style={[{ position: 'absolute', bottom: -14, backgroundColor: c.accent, borderRadius: 16, width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }, arrows]}
      >
        <Icon name="compress" size={16} color="#fff" />
      </Animated.View>
    </View>
  );
}

/** The saved amount pops in and counts up when the job finishes. */
function SavedBadge({ bytes }: { bytes: number }) {
  const c = useTheme();
  const pop = useSharedValue(0.6);
  useEffect(() => {
    pop.value = withSpring(1, { damping: 9, stiffness: 140 });
  }, [pop]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }));
  return (
    <Animated.View style={[{ alignItems: 'center', gap: 2 }, style]}>
      <T variant="display" color={c.keep}>
        {formatBytes(bytes)}
      </T>
      <T variant="small" color={c.textSec}>
        saved
      </T>
    </Animated.View>
  );
}

export default function Compressing() {
  const c = useTheme();
  const haptic = useHaptics();
  const job = useCompression();
  const st = job.status;
  const running = job.running;

  useEffect(() => {
    if (job.summary) haptic(job.summary.compressed ? 'success' : 'warning');
  }, [job.summary, haptic]);

  const confirmStop = () => {
    Alert.alert('Stop compressing?', 'Photos already compressed stay compressed. The rest are left as they are.', [
      { text: 'Keep going', style: 'cancel' },
      { text: 'Stop', style: 'destructive', onPress: job.cancel },
    ]);
  };

  const close = () => {
    if (!running) job.dismiss();
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  // Finished: celebrate and summarize.
  if (!running && job.summary) {
    const s = job.summary;
    return (
      <Screen
        footer={
          <View style={{ gap: 10 }}>
            {s.compressed + s.trashedFirst > 0 ? (
              <Button
                label="Review in trash"
                icon="trash"
                kind="secondary"
                onPress={() => {
                  job.dismiss();
                  router.replace('/trash');
                }}
              />
            ) : null}
            <Button label="Done" onPress={close} />
          </View>
        }
      >
        <Header title={s.cancelled ? 'Compression stopped' : 'All done'} onBack={close} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 22 }}>
          <Animated.View entering={ZoomIn.springify().damping(12)}>
            <View style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: c.keep, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="check" size={46} color="#fff" strokeWidth={3} />
            </View>
          </Animated.View>
          <SavedBadge bytes={s.saved} />
          <Animated.View entering={FadeInDown.delay(150)} style={{ alignSelf: 'stretch' }}>
            <Card style={{ gap: 10 }}>
              {s.trashedFirst ? <SummaryLine icon="trash" text={`${formatCount(s.trashedFirst)} ticked photo${s.trashedFirst === 1 ? '' : 's'} moved to trash first`} /> : null}
              <SummaryLine icon="compress" text={`${formatCount(s.compressed)} photo${s.compressed === 1 ? '' : 's'} compressed`} />
              {s.skipped ? <SummaryLine icon="info" text={`${formatCount(s.skipped)} already small enough, left as they were`} /> : null}
              {s.failed ? <SummaryLine icon="close" text={`${formatCount(s.failed)} couldn't be opened`} /> : null}
            </Card>
          </Animated.View>
          <Animated.View entering={FadeInDown.delay(300)}>
            <T variant="caption" color={c.muted} style={{ textAlign: 'center' }}>
              Compressed copies keep their date and place. The originals are in the trash: they free up space once you empty it, and you can still restore them until then.
            </T>
          </Animated.View>
        </View>
      </Screen>
    );
  }

  if (!st || (!running && !job.summary)) {
    return (
      <Screen>
        <Header title="Compress photos" onBack={close} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          <PulseOrb icon="compress" active={false} />
          <T variant="small" color={c.muted}>
            Nothing is being compressed right now.
          </T>
        </View>
      </Screen>
    );
  }

  const fraction = st.total ? st.done / st.total : 0;
  return (
    <Screen footer={<Button label="Stop" kind="secondary" icon="close" onPress={confirmStop} />}>
      <Header title="Compressing" subtitle={`Set ${formatCount(Math.min(st.setsDone + 1, st.sets))} of ${formatCount(st.sets)}`} onBack={close} />
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 26 }}>
        {st.current ? <Squeeze uri={st.current} /> : <PulseOrb icon="compress" />}
        <View style={{ alignItems: 'center', gap: 4 }}>
          <T variant="h2">{Math.floor(fraction * 100)}%</T>
          <T variant="small" color={c.muted} accessibilityLiveRegion="polite">
            {formatCount(st.done)} of {formatCount(st.total)} photos · {formatEta(job.etaMs)}
          </T>
        </View>
        <View style={{ alignSelf: 'stretch' }}>
          <SmoothBar value={fraction} height={10} color={c.keep} />
        </View>
        <Row style={{ alignSelf: 'stretch' }}>
          <Stat value={formatBytes(st.saved)} label="saved so far" color={c.keep} />
          <Stat value={`${formatCount(st.setsDone)}/${formatCount(st.sets)}`} label="sets done" />
        </Row>
        <BackgroundNote>
          {BackgroundWork.available
            ? 'One photo at a time, so your phone stays responsive. You can leave this screen or switch apps: it keeps going and shows progress in a notification.'
            : 'One photo at a time, so your phone stays responsive. Keep the app open until it finishes.'}
        </BackgroundNote>
      </View>
    </Screen>
  );
}

function SummaryLine({ icon, text }: { icon: 'trash' | 'compress' | 'info' | 'close'; text: string }) {
  const c = useTheme();
  return (
    <Row gap={10}>
      <Icon name={icon} size={16} color={c.textSec} />
      <T variant="small" style={{ flex: 1 }}>
        {text}
      </T>
    </Row>
  );
}
