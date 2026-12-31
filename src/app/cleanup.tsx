import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Alert, Platform, Pressable, View } from 'react-native';

import { Chip } from '@/components/Chip';
import { Icon, type IconName } from '@/components/Icon';
import { Button, Card, Header, IconTile, Row, Screen, T, useHaptics } from '@/components/ui';
import { SmoothBar } from '@/components/WorkProgress';
import { appTotals, fileTotals, safeItems } from '@/lib/cleanup';
import { DeviceStorage, deviceStorageAvailable, type AppInfo } from '@/lib/deviceStorage';
import { formatEta } from '@/lib/eta';
import { formatBytes, formatCount } from '@/lib/format';
import { useInsights } from '@/lib/insights';
import { fileEntry, openContents } from '@/lib/preview';
import { useActions, useSettings } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import { useFileScan, withoutFiles, type FileScanView } from '@/lib/useFileScan';
import { useNow } from '@/lib/useNow';

type Suggestion = { key: string; icon: IconName; title: string; detail: string; bytes: number; action: string; onPress: () => void };

const UNUSED_DAYS = [30, 60, 90] as const;
const go = (href: Href) => () => router.push(href);
const some = (n: number, one: string) => `${formatCount(n)} ${one}${n === 1 ? '' : 's'}`;

/** One ranked list of everything worth cleaning, from photos, files and apps. */
export default function Cleanup() {
  const settings = useSettings();
  const [access, setAccess] = useState(() => ({ files: DeviceStorage.hasAllFilesAccess(), usage: DeviceStorage.hasUsageAccess() }));

  // Permissions may have changed in the screens this one links to.
  useFocusEffect(
    useCallback(() => {
      setAccess({ files: DeviceStorage.hasAllFilesAccess(), usage: DeviceStorage.hasUsageAccess() });
    }, [])
  );

  // The file scan only starts once the user has chosen to use it.
  return deviceStorageAvailable && settings.filesOptIn && access.files ? (
    <WithFiles usage={access.usage} />
  ) : (
    <Suggestions files={null} usage={access.usage} />
  );
}

function WithFiles({ usage }: { usage: boolean }) {
  return <Suggestions files={useFileScan()} usage={usage} />;
}

function Suggestions({ files, usage }: { files: FileScanView | null; usage: boolean }) {
  const c = useTheme();
  const haptic = useHaptics();
  const now = useNow();
  const { appsOptIn } = useSettings();
  const { recordCleanup } = useActions();
  const { bytes, counts, screenshots } = useInsights();
  const [apps, setApps] = useState<AppInfo[] | null>(null);
  const [days, setDays] = useState<number>(90);
  const [cleaning, setCleaning] = useState(false);
  const scan = files?.scan ?? null;

  useFocusEffect(
    useCallback(() => {
      if (!appsOptIn) return;
      let alive = true;
      DeviceStorage.listApps(false)
        .then((a) => alive && setApps(a))
        .catch(() => undefined);
      return () => {
        alive = false;
      };
    }, [appsOptIn])
  );

  const safe = useMemo(() => safeItems(scan), [scan]);
  const f = useMemo(() => fileTotals(scan, now), [scan, now]);
  const a = useMemo(() => appTotals(apps ?? [], now, usage, days), [apps, now, usage, days]);
  const leftovers = useMemo(() => (scan?.junk ?? []).filter((j) => j.type === 'leftover'), [scan]);

  /** Runs a permanent delete and says exactly what happened. */
  const remove = async (filePaths: string[], junkPaths: string[]) => {
    setCleaning(true);
    try {
      const none = { deleted: 0, bytes: 0, failed: [] as string[] };
      const r1 = filePaths.length ? await DeviceStorage.deleteFiles(filePaths) : none;
      const r2 = junkPaths.length ? await DeviceStorage.deleteJunk(junkPaths) : none;
      const failed = new Set([...r1.failed, ...r2.failed]);
      const gone = new Set([...filePaths, ...junkPaths].filter((p) => !failed.has(p)));
      files?.setScan((s) => (s ? withoutFiles(s, gone) : s));
      recordCleanup('files', r1.deleted + r2.deleted, r1.bytes + r2.bytes);
      haptic(failed.size ? 'warning' : 'success');
      Alert.alert(
        gone.size ? `Freed ${formatBytes(r1.bytes + r2.bytes)}` : 'Nothing deleted',
        failed.size ? `${some(failed.size, 'item')} couldn't be removed.` : `${some(r1.deleted + r2.deleted, 'item')} removed.`
      );
    } catch {
      Alert.alert('Something went wrong', 'Not everything could be removed. Scan again to see what is left.');
    } finally {
      setCleaning(false);
    }
  };

  const seeSafe = () =>
    openContents('Safe to clean', [
      ...safe.installers.map((f) => fileEntry(f.path, f.size, f.modified)),
      ...safe.thumbnails.map((t) => fileEntry(t.path, t.bytes, t.modified, 'folder')),
      ...safe.emptyDirs.map((p) => fileEntry(p, 0, 0, 'folder')),
    ]);

  const cleanSafe = () => {
    const lines = [
      safe.installers.length ? `${some(safe.installers.length, 'installer')} of apps you already have` : '',
      safe.thumbnails.length ? `${some(safe.thumbnails.length, 'thumbnail cache')} (rebuilt when needed)` : '',
      safe.emptyDirs.length ? some(safe.emptyDirs.length, 'empty folder') : '',
    ].filter(Boolean);
    Alert.alert('Clean all safe items?', `${lines.join('\n')}\n\nThis can't be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'See them', onPress: seeSafe },
      {
        text: 'Clean',
        style: 'destructive',
        onPress: () => remove([...safe.installers.map((x) => x.path), ...safe.emptyDirs], safe.thumbnails.map((t) => t.path)),
      },
    ]);
  };

  const cleanLeftovers = () => {
    const names = leftovers.slice(0, 5).map((l) => l.path.slice(l.path.lastIndexOf('/') + 1));
    Alert.alert(
      'Delete leftover folders?',
      `These apps are no longer installed, but their folders may still hold photos or files you want:\n\n${names.join('\n')}${leftovers.length > 5 ? `\nand ${leftovers.length - 5} more` : ''}\n\nThis can't be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'See them', onPress: () => openContents('Left by removed apps', leftovers.map((l) => fileEntry(l.path, l.bytes, l.modified, 'folder'))) },
        { text: 'Delete', style: 'destructive', onPress: () => remove([], leftovers.map((l) => l.path)) },
      ]
    );
  };

  const canClearCaches = Platform.OS === 'android' && Number(Platform.Version) >= 30 && !!files;

  const list: Suggestion[] = [
    { key: 'trash', icon: 'trash', title: 'Empty the trash', detail: `${some(counts.trash, 'item')} waiting to be deleted`, bytes: bytes.trash, action: 'Open', onPress: go('/trash') },
    { key: 'similar', icon: 'layers', title: 'Similar photos', detail: some(counts.similar, 'extra shot'), bytes: bytes.similar, action: 'Review', onPress: go('/review/similar') },
    { key: 'duplicates', icon: 'copy', title: 'Duplicate photos', detail: `${formatCount(counts.duplicates)} extra ${counts.duplicates === 1 ? 'copy' : 'copies'}`, bytes: bytes.duplicates, action: 'Review', onPress: go('/review/duplicates') },
    { key: 'screenshots', icon: 'phone', title: 'Screenshots', detail: some(screenshots.length, 'screenshot'), bytes: bytes.screenshots, action: 'Review', onPress: go('/review/screenshots') },
    { key: 'videos', icon: 'video', title: 'Large videos', detail: `${some(counts.videos, 'video')} to delete or compress`, bytes: bytes.videos, action: 'Review', onPress: go('/review/videos') },
    { key: 'chat', icon: 'chat', title: 'WhatsApp & Telegram', detail: `${some(f.chat.count, 'file')}: sent, received, voice notes, statuses`, bytes: f.chat.bytes, action: 'Review', onPress: go('/files?cat=chat') },
    { key: 'dupfiles', icon: 'copy', title: 'Duplicate files', detail: `${some(f.duplicates.count, 'extra file')} with the same contents`, bytes: f.duplicates.bytes, action: 'Review', onPress: go('/files?cat=duplicates') },
    { key: 'downloads', icon: 'download', title: 'Old downloads', detail: `${some(f.oldDownloads.count, 'file')} older than 90 days`, bytes: f.oldDownloads.bytes, action: 'Review', onPress: go('/files?cat=downloads') },
    { key: 'apk', icon: 'package', title: 'App installers', detail: some(f.installers.count, 'APK file'), bytes: f.installers.bytes, action: 'Review', onPress: go('/files?cat=apk') },
    { key: 'leftovers', icon: 'folder', title: 'Left by removed apps', detail: some(leftovers.length, 'folder'), bytes: f.leftovers.bytes, action: 'Clean', onPress: cleanLeftovers },
    { key: 'unused', icon: 'apps', title: 'Unused apps', detail: `${some(a.unused.count, 'app')} not opened in ${days} days`, bytes: a.unused.bytes, action: 'Review', onPress: go(`/apps?unused=${days}`) },
    {
      key: 'cache',
      icon: 'broom',
      title: 'App caches',
      detail: canClearCaches ? 'Temporary files of all apps. Android asks once.' : 'Temporary files. Clear them per app in App info.',
      bytes: a.cache,
      action: canClearCaches ? 'Clear' : 'Open',
      onPress: () => {
        if (!canClearCaches || !DeviceStorage.clearAllCaches()) router.push('/apps');
      },
    },
  ];
  const ranked = list.filter((s) => s.bytes > 0).sort((x, y) => y.bytes - x.bytes);
  const running = !!files?.status?.running;

  return (
    <Screen scroll>
      <Header title="Smart Cleanup" subtitle="Biggest wins first" />

      {files && running ? (
        <Card tone="accent" style={{ gap: 8, marginBottom: 12, paddingVertical: 12 }}>
          <T variant="small" style={{ fontWeight: '700' }}>
            {files.status?.phase === 'hash' ? 'Comparing files…' : 'Checking your files…'}
          </T>
          <SmoothBar value={files.fraction ?? 0} indeterminate={files.fraction === null} height={5} />
          <T variant="caption" color={c.textSec}>
            {files.fraction !== null ? `${formatEta(files.etaMs)}. ` : ''}Suggestions fill in as they are found.
          </T>
        </Card>
      ) : null}

      {safe.count ? (
        <Card tone="keep" style={{ gap: 12, marginBottom: 12 }}>
          <Row gap={12}>
            <IconTile icon="broom" color={c.keepText} bg={c.surface} size={44} />
            <View style={{ flex: 1 }}>
              <T variant="bodyStrong">Safe to clean</T>
              <T variant="caption" color={c.textSec}>
                Installers of apps you have, thumbnail caches and empty folders
              </T>
            </View>
            <T variant="bodyStrong">{safe.bytes ? formatBytes(safe.bytes) : some(safe.count, 'item')}</T>
          </Row>
          <Button label="Clean all safe items" icon="check" kind="keep" small loading={cleaning} onPress={cleanSafe} />
          <Button label="See what's included" kind="ghost" small onPress={seeSafe} />
        </Card>
      ) : null}

      <View style={{ gap: 10 }}>
        {ranked.map((s) => (
          <SuggestionRow key={s.key} s={s} />
        ))}
        {ranked.length === 0 && !running ? (
          <Card>
            <T variant="small" color={c.muted}>
              Nothing to suggest right now.
            </T>
          </Card>
        ) : null}
      </View>

      {apps && usage ? (
        <View style={{ marginTop: 16, gap: 8 }}>
          <T variant="caption" color={c.muted}>
            Count an app as unused after
          </T>
          <Row>
            {UNUSED_DAYS.map((d) => (
              <Chip key={d} label={`${d} days`} active={days === d} onPress={() => setDays(d)} />
            ))}
          </Row>
        </View>
      ) : null}

      {a.heavy.length ? (
        <Card style={{ marginTop: 16, gap: 4 }}>
          <T variant="bodyStrong">Apps holding the most data</T>
          <T variant="caption" color={c.muted}>
            Open App info, then Storage, to clear an app&apos;s cache or data. Clearing data signs you out of the app.
          </T>
          {a.heavy.map(({ app, bytes: b }) => (
            <Pressable
              key={app.packageName}
              accessibilityRole="button"
              accessibilityLabel={`App info for ${app.label}, ${formatBytes(b)}`}
              onPress={() => DeviceStorage.openAppInfo(app.packageName)}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 10, opacity: pressed ? 0.7 : 1 })}
            >
              <T variant="small" style={{ flex: 1, fontWeight: '600' }} numberOfLines={1}>
                {app.label}
              </T>
              <T variant="small" style={{ fontWeight: '700' }}>
                {formatBytes(b)}
              </T>
              <Icon name="chevron" size={16} color={c.muted} />
            </Pressable>
          ))}
        </Card>
      ) : null}

      {deviceStorageAvailable && (!files || !appsOptIn || !usage) ? (
        <Card tone="accent" style={{ marginTop: 16, gap: 10 }}>
          <T variant="bodyStrong">Get more suggestions</T>
          {!files ? <Button label="Include files and WhatsApp" small kind="secondary" icon="folder" onPress={go('/files')} /> : null}
          {!appsOptIn || !usage ? <Button label="Include apps" small kind="secondary" icon="apps" onPress={go('/apps')} /> : null}
          <T variant="caption" color={c.textSec}>
            Each asks for its own Android permission first. Nothing leaves your phone.
          </T>
        </Card>
      ) : null}
    </Screen>
  );
}

function SuggestionRow({ s }: { s: Suggestion }) {
  const c = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${s.title}, ${formatBytes(s.bytes)}. ${s.detail}. ${s.action}`}
      onPress={s.onPress}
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
      <IconTile icon={s.icon} color={c.accentText} bg={c.accentSoft} size={42} />
      <View style={{ flex: 1 }}>
        <T variant="bodyStrong">{s.title}</T>
        <T variant="caption" color={c.muted} numberOfLines={2}>
          {s.detail}
        </T>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <T variant="bodyStrong">{formatBytes(s.bytes)}</T>
        <T variant="caption" color={c.accentText} style={{ fontWeight: '700' }}>
          {s.action}
        </T>
      </View>
    </Pressable>
  );
}
