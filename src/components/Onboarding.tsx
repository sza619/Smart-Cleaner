import { useState } from 'react';
import { Linking, View } from 'react-native';

import { useActions, useLibrary } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import { Icon, type IconName } from './Icon';
import { Button, IconTile, Screen, T } from './ui';

const FEATURES: { icon: IconName; title: string; body: string; tone: 'accent' | 'keep' | 'amber' }[] = [
  { icon: 'cards', title: 'Swipe to decide', body: 'Right to keep, left to delete. One photo at a time.', tone: 'accent' },
  { icon: 'layers', title: 'Find look-alikes', body: 'Duplicates and burst shots, grouped with the best one picked.', tone: 'keep' },
  { icon: 'trophy', title: 'Level up', body: 'Earn XP, keep streaks and unlock badges as you free up space.', tone: 'amber' },
];

export function Onboarding() {
  const c = useTheme();
  const { access } = useLibrary();
  const { requestAccess, setOnboarded } = useActions();
  const [busy, setBusy] = useState(false);
  const denied = access === 'denied';
  const hasAccess = access === 'granted' || access === 'limited';

  const start = async () => {
    if (hasAccess) {
      setOnboarded();
      return;
    }
    if (denied) {
      Linking.openSettings().catch(() => {});
      return;
    }
    setBusy(true);
    try {
      const a = await requestAccess();
      if (a === 'granted' || a === 'limited') setOnboarded();
    } finally {
      setBusy(false);
    }
  };

  const tones = {
    accent: { fg: c.accentText, bg: c.accentSoft },
    keep: { fg: c.keepText, bg: c.keepSoft },
    amber: { fg: c.amberText, bg: c.amberSoft },
  };

  return (
    <Screen
      scroll
      footer={
        <View style={{ gap: 10 }}>
          <Button
            label={hasAccess ? 'Get started' : denied ? 'Open Settings' : 'Allow photo access'}
            icon={hasAccess ? 'spark' : denied ? 'settings' : 'lock'}
            onPress={start}
            loading={busy}
          />
          <T variant="caption" color={c.muted} style={{ textAlign: 'center' }}>
            {denied
              ? 'Photo access is turned off. Enable it for Keep or Toss in Settings, then come back.'
              : 'Everything stays on your phone. Nothing is uploaded, and nothing is deleted without your confirmation.'}
          </T>
        </View>
      }
    >
      <View style={{ paddingTop: 48, gap: 8 }}>
        <View
          style={{
            width: 72,
            height: 72,
            borderRadius: 22,
            backgroundColor: c.accent,
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 16,
          }}
        >
          <Icon name="spark" size={36} color={c.onAccent} filled />
        </View>
        <T variant="title" style={{ fontSize: 34, lineHeight: 40 }}>
          Free up space.{'\n'}Make it a game.
        </T>
        <T variant="body" color={c.textSec} style={{ marginTop: 4 }}>
          Keep or Toss turns sorting your camera roll into quick, satisfying sessions.
        </T>
      </View>
      <View style={{ marginTop: 32, gap: 18 }}>
        {FEATURES.map((f) => (
          <View key={f.title} style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
            <IconTile icon={f.icon} color={tones[f.tone].fg} bg={tones[f.tone].bg} size={48} />
            <View style={{ flex: 1 }}>
              <T variant="bodyStrong">{f.title}</T>
              <T variant="small" color={c.muted}>
                {f.body}
              </T>
            </View>
          </View>
        ))}
      </View>
    </Screen>
  );
}
