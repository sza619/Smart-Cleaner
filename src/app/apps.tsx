import { Image } from 'expo-image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, FlatList, Pressable, ScrollView, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { OptIn } from '@/components/OptIn';
import { SortBar, useSort } from '@/components/SortBar';
import { Button, Card, EmptyState, Header, ProgressBar, Row, Screen, T, useHaptics } from '@/components/ui';
import { appTotalBytes, DeviceStorage, deviceStorageAvailable, isUnused, type AppInfo } from '@/lib/deviceStorage';
import { formatBytes, formatCount, relativeDays } from '@/lib/format';
import { sortBy } from '@/lib/sort';
import { useActions, useSettings } from '@/lib/store';
import { useTheme, type Palette } from '@/lib/theme';
import type { SortKey } from '@/lib/types';
import { useNow } from '@/lib/useNow';
import { waitForReturn } from '@/lib/waitForReturn';

type Filter = 'all' | 'unused' | 'large';
const LARGE_APP = 500e6;
const ROW = 72;

export default function Apps() {
  const c = useTheme();
  const settings = useSettings();
  const { updateSettings } = useActions();

  if (!deviceStorageAvailable) {
    return (
      <Screen>
        <Header title="Apps" />
        <EmptyState icon="apps" title="Not available" body="Managing apps is only available on Android." />
      </Screen>
    );
  }

  if (!settings.appsOptIn) {
    return (
      <Screen scroll>
        <Header title="Apps" />
        <OptIn
          icon="apps"
          title="Find apps you don't need"
          body="See which apps take the most space and which ones you haven't opened in months, then uninstall them."
          points={[
            'Reads the list of apps installed on this phone. Nothing leaves your phone.',
            'Optional: allow "Usage access" in Settings to see data sizes and when each app was last used.',
            'Uninstalling always asks Android for confirmation, one app at a time.',
          ]}
          action="Show my apps"
          onAction={() => updateSettings({ appsOptIn: true })}
          note={'You can turn usage access off anytime in Android Settings → Usage access.'}
        />
      </Screen>
    );
  }

  return <AppList c={c} />;
}

function AppList({ c }: { c: Palette }) {
  const haptic = useHaptics();
  const now = useNow();
  const [apps, setApps] = useState<AppInfo[] | null>(null);
  const [usage, setUsage] = useState(() => DeviceStorage.hasUsageAccess());
  const [showSystem, setShowSystem] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [sort, setSort] = useSort('apps', 'largest');
  const cancel = useRef(false);
  const loadId = useRef(0);

  const load = useCallback(async () => {
    const id = ++loadId.current;
    let list: AppInfo[] = [];
    try {
      list = await DeviceStorage.listApps(showSystem);
    } catch {
      // Show an empty list.
    }
    if (id !== loadId.current) return;
    setUsage(DeviceStorage.hasUsageAccess());
    setApps(list);
  }, [showSystem]);

  useEffect(() => {
    load();
  }, [load]);

  // Coming back from Settings (usage access) or an uninstall: refresh.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && !progress && DeviceStorage.hasUsageAccess() !== usage) load();
    });
    return () => sub.remove();
  }, [load, usage, progress]);

  const unusedCount = useMemo(() => (apps ?? []).filter((a) => isUnused(a, now, usage)).length, [apps, now, usage]);

  const list = useMemo(() => {
    const base = (apps ?? []).filter((a) =>
      filter === 'unused' ? isUnused(a, now, usage) : filter === 'large' ? appTotalBytes(a) >= LARGE_APP : true
    );
    const date = (a: AppInfo) => (usage ? a.lastUsed : a.installed);
    return sortBy(base, sort, appTotalBytes, date);
  }, [apps, filter, sort, now, usage]);

  const selectedApps = useMemo(() => (apps ?? []).filter((a) => selected.has(a.packageName)), [apps, selected]);
  const selectedBytes = selectedApps.reduce((s, a) => s + Math.max(0, appTotalBytes(a)), 0);

  const toggle = useCallback(
    (pkg: string) => {
      haptic('select');
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(pkg)) next.delete(pkg);
        else next.add(pkg);
        return next;
      });
    },
    [haptic]
  );

  const uninstallSelected = async () => {
    const targets = selectedApps.filter((a) => !a.system);
    if (!targets.length) return;
    cancel.current = false;
    const removed = new Set<string>();
    let freed = 0;
    setProgress({ done: 0, total: targets.length });
    for (let i = 0; i < targets.length; i++) {
      if (cancel.current) break;
      const a = targets[i];
      if (DeviceStorage.uninstall(a.packageName)) await waitForReturn();
      if (!DeviceStorage.isInstalled(a.packageName)) {
        removed.add(a.packageName);
        freed += Math.max(0, appTotalBytes(a));
      }
      setProgress({ done: i + 1, total: targets.length });
    }
    setProgress(null);
    setSelected(new Set());
    setApps((prev) => (prev ?? []).filter((a) => !removed.has(a.packageName)));
    if (removed.size) {
      haptic('success');
      Alert.alert('Apps removed', `Uninstalled ${formatCount(removed.size)} app${removed.size === 1 ? '' : 's'}${freed ? `, about ${formatBytes(freed)} freed` : ''}.`);
    }
  };

  const confirmUninstall = () => {
    const targets = selectedApps.filter((a) => !a.system);
    const sys = selectedApps.length - targets.length;
    if (!targets.length) {
      Alert.alert('System apps', 'System apps can only be disabled from their App info page.');
      return;
    }
    Alert.alert(
      `Uninstall ${formatCount(targets.length)} app${targets.length === 1 ? '' : 's'}?`,
      `Android will ask you to confirm each one.${sys ? ` ${sys} system app${sys === 1 ? '' : 's'} will be skipped.` : ''}`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Continue', style: 'destructive', onPress: uninstallSelected },
      ]
    );
  };

  const dateLabels: Partial<Record<SortKey, string>> = usage
    ? { newest: 'Recently used', oldest: 'Least used' }
    : { newest: 'Newest', oldest: 'Oldest' };

  const renderItem = useCallback(
    ({ item }: { item: AppInfo }) => (
      <AppRow app={item} selected={selected.has(item.packageName)} onToggle={toggle} usage={usage} now={now} c={c} />
    ),
    [selected, toggle, usage, now, c]
  );

  const header = (
    <View style={{ gap: 10, marginBottom: 12 }}>
      {!usage ? (
        <Card tone="accent" style={{ gap: 10 }}>
          <Row gap={8}>
            <Icon name="info" size={18} color={c.accentText} />
            <T variant="small" style={{ flex: 1, fontWeight: '700' }}>
              See data sizes and unused apps
            </T>
          </Row>
          <T variant="caption" color={c.textSec}>
            Without usage access, sizes show only each app&apos;s install size. Allow &quot;Usage access&quot; for Keep or Toss in the next screen,
            then come back.
          </T>
          <Button label="Allow usage access" small kind="primary" onPress={() => DeviceStorage.openUsageAccessSettings()} />
        </Card>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        <Chip label={`All · ${formatCount(apps?.length ?? 0)}`} active={filter === 'all'} onPress={() => setFilter('all')} c={c} />
        {usage ? (
          <Chip label={`Unused 3+ months · ${formatCount(unusedCount)}`} active={filter === 'unused'} onPress={() => setFilter('unused')} c={c} />
        ) : null}
        <Chip label="Over 500 MB" active={filter === 'large'} onPress={() => setFilter('large')} c={c} />
        <Chip label={showSystem ? 'Hide system apps' : 'Show system apps'} active={showSystem} onPress={() => setShowSystem((v) => !v)} c={c} />
      </ScrollView>
      <SortBar value={sort} onChange={setSort} labels={dateLabels} />
      <T variant="caption" color={c.muted}>
        Tap apps to select them. Use the info button to clear an app&apos;s cache or data in Android settings.
      </T>
    </View>
  );

  return (
    <Screen
      padded={false}
      footer={
        progress ? (
          <View style={{ gap: 10 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <T variant="small" style={{ fontWeight: '700' }}>
                Uninstalling {formatCount(Math.min(progress.done + 1, progress.total))} of {formatCount(progress.total)}…
              </T>
              <Pressable accessibilityRole="button" onPress={() => (cancel.current = true)} hitSlop={8}>
                <T variant="small" color={c.accentText} style={{ fontWeight: '700' }}>
                  Stop
                </T>
              </Pressable>
            </Row>
            <ProgressBar value={progress.done / progress.total} height={6} />
          </View>
        ) : selected.size ? (
          <Button
            label={`Uninstall ${formatCount(selected.size)}${selectedBytes ? ` · ${formatBytes(selectedBytes)}` : ''}`}
            kind="danger"
            icon="trash"
            onPress={confirmUninstall}
          />
        ) : undefined
      }
    >
      <View style={{ paddingHorizontal: 20 }}>
        <Header
          title="Apps"
          subtitle={apps ? `${formatCount(apps.length)} apps` : undefined}
          right={
            selected.size ? (
              <Pressable accessibilityRole="button" onPress={() => setSelected(new Set())} hitSlop={8}>
                <T variant="small" color={c.accentText} style={{ fontWeight: '700' }}>
                  Clear
                </T>
              </Pressable>
            ) : undefined
          }
        />
      </View>
      {apps === null ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          <ActivityIndicator color={c.accent} />
          <T variant="small" color={c.muted}>
            Reading your apps…
          </T>
        </View>
      ) : (
        <FlatList
          data={list}
          keyExtractor={(a) => a.packageName}
          renderItem={renderItem}
          ListHeaderComponent={header}
          ListEmptyComponent={<EmptyState icon="apps" title="No apps here" body="Try another filter." />}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24, flexGrow: 1 }}
          extraData={selected}
          initialNumToRender={12}
          maxToRenderPerBatch={10}
          windowSize={9}
          removeClippedSubviews
        />
      )}
    </Screen>
  );
}

function Chip({ label, active, onPress, c }: { label: string; active: boolean; onPress: () => void; c: Palette }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={{
        paddingHorizontal: 12,
        height: 32,
        borderRadius: 16,
        justifyContent: 'center',
        backgroundColor: active ? c.text : c.surface,
        borderWidth: 1,
        borderColor: active ? c.text : c.border,
      }}
    >
      <T variant="caption" color={active ? c.bg : c.textSec} style={{ fontWeight: '600' }}>
        {label}
      </T>
    </Pressable>
  );
}

function AppRow({
  app,
  selected,
  onToggle,
  usage,
  now,
  c,
}: {
  app: AppInfo;
  selected: boolean;
  onToggle: (pkg: string) => void;
  usage: boolean;
  now: number;
  c: Palette;
}) {
  const total = appTotalBytes(app);
  const unused = isUnused(app, now, usage);
  const used = usage ? (app.lastUsed ? `Used ${relativeDays(app.lastUsed, now)}` : 'No recent use') : `Installed ${relativeDays(app.installed, now)}`;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${app.label}, ${total >= 0 ? formatBytes(total) : 'size unknown'}, ${used}`}
      onPress={() => onToggle(app.packageName)}
      style={({ pressed }) => ({
        height: ROW,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderBottomWidth: 1,
        borderBottomColor: c.border,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          borderWidth: selected ? 0 : 1.5,
          borderColor: c.borderStrong,
          backgroundColor: selected ? c.del : 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {selected ? <Icon name="check" size={13} color="#fff" strokeWidth={3} /> : null}
      </View>
      {app.icon ? (
        <Image source={{ uri: app.icon }} style={{ width: 40, height: 40, borderRadius: 10 }} cachePolicy="memory" recyclingKey={app.packageName} />
      ) : (
        <View style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: c.surfaceAlt }} />
      )}
      <View style={{ flex: 1 }}>
        <T variant="bodyStrong" numberOfLines={1}>
          {app.label}
        </T>
        <T variant="caption" color={unused ? c.amberText : c.muted} numberOfLines={1}>
          {used}
          {app.cacheBytes > 0 ? ` · cache ${formatBytes(app.cacheBytes)}` : ''}
          {app.system ? ' · system' : ''}
        </T>
      </View>
      <T variant="small" style={{ fontWeight: '700' }}>
        {total >= 0 ? formatBytes(total) : '—'}
      </T>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`App info for ${app.label}`}
        onPress={() => DeviceStorage.openAppInfo(app.packageName)}
        hitSlop={8}
        style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name="info" size={20} color={c.muted} />
      </Pressable>
    </Pressable>
  );
}
