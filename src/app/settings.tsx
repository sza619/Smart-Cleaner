import { Alert, Linking, Pressable, Switch, View } from 'react-native';

import { Icon, type IconName } from '@/components/Icon';
import { Card, Header, IconTile, Screen, Segmented, T, useHaptics } from '@/components/ui';
import { formatCount } from '@/lib/format';
import { manageLimitedAccess } from '@/lib/media';
import { useStore } from '@/lib/store';
import { useTheme, type ThemePreference } from '@/lib/theme';

const SESSION_SIZES = [10, 20, 30, 50] as const;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const c = useTheme();
  return (
    <View style={{ marginTop: 22 }}>
      <T variant="label" color={c.muted} style={{ marginBottom: 8, marginLeft: 4 }}>
        {title}
      </T>
      {children}
    </View>
  );
}

function LinkRow({ icon, title, detail, onPress, danger }: { icon: IconName; title: string; detail?: string; onPress: () => void; danger?: boolean }) {
  const c = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, opacity: pressed ? 0.7 : 1 })}
    >
      <IconTile icon={icon} color={danger ? c.del : c.accentText} bg={danger ? c.delSoft : c.accentSoft} size={36} />
      <View style={{ flex: 1 }}>
        <T variant="bodyStrong" color={danger ? c.del : c.text}>
          {title}
        </T>
        {detail ? (
          <T variant="caption" color={c.muted}>
            {detail}
          </T>
        ) : null}
      </View>
      <Icon name="chevron" size={18} color={c.muted} />
    </Pressable>
  );
}

export default function Settings() {
  const c = useTheme();
  const { state, updateSettings, resetProgress, access, refreshAccess, reloadLibrary, library } = useStore();
  const haptic = useHaptics();
  const st = state.settings;

  const accessText =
    access === 'granted' ? 'Full access' : access === 'limited' ? 'Selected photos only' : access === 'denied' ? 'No access' : 'Not set';

  const manageAccess = async () => {
    if (access === 'limited') {
      try {
        await manageLimitedAccess();
        await refreshAccess();
        await reloadLibrary();
        return;
      } catch {
        // Fall through to system settings.
      }
    }
    Linking.openSettings().catch(() => undefined);
  };

  const confirmReset = () => {
    Alert.alert(
      'Reset progress?',
      'This clears your XP, level, streak, badges and which photos you have reviewed. Your photos and trash are not touched.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: () => {
            resetProgress();
            haptic('warning');
          },
        },
      ]
    );
  };

  return (
    <Screen scroll>
      <Header title="Settings" />

      <Section title="APPEARANCE">
        <Segmented<ThemePreference>
          options={[
            { key: 'system', label: 'System', icon: 'system' },
            { key: 'light', label: 'Light', icon: 'sun' },
            { key: 'dark', label: 'Dark', icon: 'moon' },
          ]}
          value={st.theme}
          onChange={(theme) => {
            haptic('select');
            updateSettings({ theme });
          }}
        />
        <T variant="caption" color={c.muted} style={{ marginTop: 8, marginLeft: 4 }}>
          System follows your phone&apos;s light or dark mode.
        </T>
      </Section>

      <Section title="SWIPING">
        <Card style={{ gap: 14 }}>
          <View style={{ gap: 8 }}>
            <T variant="bodyStrong">Cards per session</T>
            <Segmented<string>
              options={SESSION_SIZES.map((n) => ({ key: String(n), label: String(n) }))}
              value={String(st.sessionSize)}
              onChange={(k) => {
                haptic('select');
                updateSettings({ sessionSize: Number(k) });
              }}
            />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <T variant="bodyStrong">Haptics</T>
              <T variant="caption" color={c.muted}>
                Little taps as you swipe and level up
              </T>
            </View>
            <Switch
              value={st.haptics}
              onValueChange={(haptics) => updateSettings({ haptics })}
              trackColor={{ true: c.accent, false: c.track }}
              thumbColor="#FFFFFF"
              ios_backgroundColor={c.track}
              accessibilityLabel="Haptics"
            />
          </View>
        </Card>
      </Section>

      <Section title="PHOTO ACCESS">
        <Card style={{ paddingVertical: 6 }}>
          <LinkRow
            icon="image"
            title={accessText}
            detail={
              access === 'limited'
                ? 'Tap to choose more photos, or allow full access'
                : `${formatCount(library.items.length)} photos & videos visible`
            }
            onPress={manageAccess}
          />
        </Card>
      </Section>

      <Section title="PROGRESS">
        <Card style={{ paddingVertical: 6 }}>
          <LinkRow icon="refresh" title="Reset progress" detail="Start over from level 1" onPress={confirmReset} danger />
        </Card>
      </Section>

      <Section title="ABOUT">
        <Card style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="lock" size={16} color={c.keep} />
            <T variant="bodyStrong">Private by design</T>
          </View>
          <T variant="small" color={c.textSec}>
            Smart Cleaner works entirely on your phone. Photos are never uploaded, and nothing is deleted until you empty the trash and confirm.
          </T>
        </Card>
      </Section>
      <View style={{ height: 24 }} />
    </Screen>
  );
}
