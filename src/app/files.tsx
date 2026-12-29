import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, FlatList, Pressable, ScrollView, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOutUp } from 'react-native-reanimated';

import { Chip } from '@/components/Chip';
import { Icon, type IconName } from '@/components/Icon';
import { OptIn } from '@/components/OptIn';
import { SortBar, useSort } from '@/components/SortBar';
import { Button, Card, EmptyState, Header, Row, Screen, T, useHaptics } from '@/components/ui';
import { BackgroundNote, PulseOrb, SmoothBar, Stat } from '@/components/WorkProgress';
import { DeviceStorage, deviceStorageAvailable, type ChatPile, type EmptyDir, type FileEntry, type FileKind } from '@/lib/deviceStorage';
import { formatEta } from '@/lib/eta';
import { agoLabel, formatBytes, formatCount, formatDate } from '@/lib/format';
import { sortBy } from '@/lib/sort';
import { useActions, useSettings } from '@/lib/store';
import { useTheme, type Palette } from '@/lib/theme';
import type { LibItem } from '@/lib/types';
import { useFileScan, withoutFiles, type FileScanView } from '@/lib/useFileScan';
import { useNow } from '@/lib/useNow';
import { openViewer } from '@/lib/viewer';

type Category = 'chat' | 'duplicates' | 'large' | 'downloads' | 'apk' | 'document' | 'archive' | 'audio' | 'empty';

const LARGE_FILE = 50 * 1024 * 1024;

const CATEGORIES: { key: Category; label: string; icon: IconName; hint: string }[] = [
  { key: 'large', label: 'Large files', icon: 'disk', hint: 'Files over 50 MB anywhere on your phone.' },
  { key: 'downloads', label: 'Downloads', icon: 'download', hint: 'Everything in your Downloads folder.' },
  { key: 'apk', label: 'Installers', icon: 'package', hint: 'APK installers. Once an app is installed, its installer is no longer needed.' },
  { key: 'document', label: 'Documents', icon: 'file', hint: 'PDFs, Office files, text and e-books.' },
  { key: 'archive', label: 'Archives', icon: 'archive', hint: 'ZIP, RAR, 7z and other archives.' },
  { key: 'audio', label: 'Audio', icon: 'music', hint: 'Music, voice notes and recordings, including WhatsApp voice notes.' },
  { key: 'chat', label: 'WhatsApp & Telegram', icon: 'chat', hint: 'Photos, videos, voice notes and documents from chats. Deleted ones can no longer be opened in the chat.' },
  { key: 'duplicates', label: 'Duplicate files', icon: 'copy', hint: 'Files with exactly the same contents. "Select extras" keeps the oldest copy of each.' },
  { key: 'empty', label: 'Empty folders', icon: 'folder', hint: 'Folders with nothing in them.' },
];

const PILES: { key: ChatPile; label: string }[] = [
  { key: 'video', label: 'Videos' },
  { key: 'photo', label: 'Photos' },
  { key: 'sent', label: 'Sent by you' },
  { key: 'voice', label: 'Voice & audio' },
  { key: 'status', label: 'Statuses' },
  { key: 'document', label: 'Documents' },
];
const AGES = [0, 30, 180] as const;
const DAY = 86400000;

const KIND_ICON: Record<FileKind, IconName> = {
  apk: 'package',
  document: 'file',
  archive: 'archive',
  audio: 'music',
  image: 'image',
  video: 'video',
  other: 'file',
};

const ROW = 64;

/** A file or an empty folder, in one list shape. */
type Entry = { path: string; name: string; size: number; modified: number; icon: IconName; folder: string; media?: 'photo' | 'video'; copy?: string };

function inCategory(f: FileEntry, cat: Category): boolean {
  if (cat === 'large') return f.size >= LARGE_FILE;
  if (cat === 'downloads') return f.downloads;
  if (cat === 'chat') return !!f.chat;
  return f.kind === cat;
}

const MEDIA_EXT = { photo: /\.(jpe?g|png|webp|gif|heic|heif)$/i, video: /\.(mp4|m4v|mov|mkv|webm|3gp)$/i };

function mediaOf(name: string): Entry['media'] {
  return MEDIA_EXT.photo.test(name) ? 'photo' : MEDIA_EXT.video.test(name) ? 'video' : undefined;
}

/** So the viewer can show a file that isn't in the photo library. */
function asItem(e: Entry): LibItem {
  return {
    id: `file://${e.path.split('/').map(encodeURIComponent).join('/')}`,
    kind: e.media ?? 'photo',
    filename: e.name,
    width: 0,
    height: 0,
    duration: 0,
    created: e.modified,
    modified: e.modified,
    screenshot: false,
    live: false,
    folder: e.folder,
    bytes: e.size,
  };
}

/** "Download/Telegram" from "/storage/emulated/0/Download/Telegram/file.pdf". */
function shortFolder(path: string): string {
  const parts = path.split('/');
  parts.pop();
  const i = parts.indexOf('0');
  const rel = (i >= 0 ? parts.slice(i + 1) : parts.slice(-2)).join('/');
  return rel || 'Phone storage';
}

export default function Files() {
  const settings = useSettings();
  const { updateSettings } = useActions();
  const [granted, setGranted] = useState(() => DeviceStorage.hasAllFilesAccess());
  const [asking, setAsking] = useState(false);

  // Re-check after the user returns from the Settings page.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        setGranted(DeviceStorage.hasAllFilesAccess());
        setAsking(false);
      }
    });
    return () => sub.remove();
  }, []);

  // Older Android shows an in-app prompt (no app switch): poll briefly for the answer.
  useEffect(() => {
    if (!asking) return;
    const id = setInterval(() => {
      if (DeviceStorage.hasAllFilesAccess()) {
        setGranted(true);
        setAsking(false);
      }
    }, 800);
    const stop = setTimeout(() => setAsking(false), 30000);
    return () => {
      clearInterval(id);
      clearTimeout(stop);
    };
  }, [asking]);

  if (!deviceStorageAvailable) {
    return (
      <Screen>
        <Header title="Files" />
        <EmptyState icon="folder" title="Not available" body="Cleaning files is only available on Android." />
      </Screen>
    );
  }

  if (!settings.filesOptIn || !granted) {
    return (
      <Screen scroll>
        <Header title="Files" />
        <OptIn
          icon="folder"
          title="Clean up files"
          body="Find large files, old downloads, APK installers, documents, WhatsApp and Telegram media, duplicate files and empty folders."
          points={[
            'Needs "All files access", which you turn on in the next screen. Keep or Toss reads file names, sizes and dates, and compares the contents of same-sized files to find duplicates.',
            'Nothing is uploaded and nothing is deleted unless you select it and confirm.',
            'Deleted files are gone for good: they do not go to the app trash.',
          ]}
          action={settings.filesOptIn ? 'Allow all files access' : 'Continue'}
          busy={asking}
          onAction={() => {
            if (!settings.filesOptIn) updateSettings({ filesOptIn: true });
            if (DeviceStorage.hasAllFilesAccess()) {
              setGranted(true);
              return;
            }
            if (DeviceStorage.requestAllFilesAccess()) setAsking(true);
          }}
          note="You can turn this off anytime in Android Settings → Special app access → All files access."
        />
      </Screen>
    );
  }

  return <FileBrowser />;
}

function FileBrowser() {
  const c = useTheme();
  const haptic = useHaptics();
  const job = useFileScan();
  const { scan, setScan } = job;
  const params = useLocalSearchParams<{ cat?: string }>();
  const now = useNow();
  const { recordCleanup } = useActions();
  const [cat, setCat] = useState<Category>(() => CATEGORIES.find((k) => k.key === params.cat)?.key ?? 'large');
  const [pile, setPile] = useState<ChatPile | null>(null);
  const [age, setAge] = useState<number>(0);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [sort, setSort] = useSort('files', 'largest');
  const running = !!job.status?.running;

  const rescan = () => {
    if (running) return;
    haptic('light');
    setSelected(new Set());
    job.start();
  };

  const stats = useMemo(() => {
    const out = {} as Record<Category, { count: number; bytes: number }>;
    for (const k of CATEGORIES) out[k.key] = { count: 0, bytes: 0 };
    if (!scan) return out;
    for (const f of scan.files) {
      for (const k of CATEGORIES) {
        if (k.key !== 'empty' && k.key !== 'duplicates' && inCategory(f, k.key)) {
          out[k.key].count++;
          out[k.key].bytes += f.size;
        }
      }
    }
    for (const d of scan.duplicates ?? []) {
      out.duplicates.count += d.copies.length - 1;
      out.duplicates.bytes += d.size * (d.copies.length - 1);
    }
    out.empty.count = scan.emptyDirs.length;
    return out;
  }, [scan]);

  const entries: Entry[] = useMemo(() => {
    if (!scan) return [];
    if (cat === 'duplicates') {
      // Copies stay next to each other, biggest waste first.
      return (scan.duplicates ?? []).flatMap((d) =>
        d.copies.map((x, i) => {
          const name = x.path.slice(x.path.lastIndexOf('/') + 1);
          const media = mediaOf(name);
          return {
            path: x.path,
            name,
            size: d.size,
            modified: x.modified,
            icon: (media === 'video' ? 'video' : media ? 'image' : 'file') as IconName,
            folder: shortFolder(x.path),
            media,
            copy: i === 0 ? 'Oldest copy' : `Copy ${i + 1} of ${d.copies.length}`,
          };
        })
      );
    }
    const list: Entry[] =
      cat === 'empty'
        ? scan.emptyDirs.map((d: EmptyDir) => ({ path: d.path, name: d.name, size: 0, modified: d.modified, icon: 'folder', folder: shortFolder(d.path) }))
        : scan.files
            .filter((f) => inCategory(f, cat) && (cat !== 'chat' || ((!pile || f.chat === pile) && (!age || now - f.modified > age * DAY))))
            .map((f) => ({ path: f.path, name: f.name, size: f.size, modified: f.modified, icon: KIND_ICON[f.kind], folder: shortFolder(f.path), media: f.kind === 'video' ? 'video' : f.kind === 'image' ? 'photo' : undefined }));
    return sortBy(list, sort, (e) => e.size, (e) => e.modified);
  }, [scan, cat, sort, pile, age, now]);

  const latest = useRef({ entries, selected });
  useEffect(() => {
    latest.current = { entries, selected };
  }, [entries, selected]);

  const visibleSelected = useMemo(() => entries.filter((e) => selected.has(e.path)), [entries, selected]);
  const selBytes = visibleSelected.reduce((a, e) => a + e.size, 0);

  const toggle = useCallback(
    (path: string) => {
      haptic('select');
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        return next;
      });
    },
    [haptic]
  );

  const view = useCallback(
    (path: string) => {
      const media = latest.current.entries.filter((e) => e.media);
      const paths = new Map(media.map((e) => [asItem(e).id, e.path]));
      openViewer({
        items: media.map(asItem),
        index: media.findIndex((e) => e.path === path),
        mode: 'view',
        pick: { isOn: (id) => latest.current.selected.has(paths.get(id)!), toggle: (id) => toggle(paths.get(id)!) },
      });
    },
    [toggle]
  );

  const changeCat = (k: Category) => {
    if (k === cat) return;
    haptic('select');
    setCat(k);
    setSelected(new Set());
  };

  const doDelete = async () => {
    const paths = visibleSelected.map((e) => e.path);
    setBusy(true);
    try {
      const r = await DeviceStorage.deleteFiles(paths);
      const gone = new Set(paths.filter((p) => !r.failed.includes(p)));
      setScan((s) => (s ? withoutFiles(s, gone) : s));
      if (cat !== 'empty') recordCleanup('files', r.deleted, r.bytes);
      setSelected(new Set());
      haptic(r.failed.length ? 'warning' : 'success');
      Alert.alert(
        r.deleted ? `Deleted ${formatCount(r.deleted)} item${r.deleted === 1 ? '' : 's'}` : 'Nothing deleted',
        [r.bytes ? `Freed ${formatBytes(r.bytes)}.` : '', r.failed.length ? `${formatCount(r.failed.length)} couldn't be deleted.` : '']
          .filter(Boolean)
          .join(' ') || 'Done.'
      );
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = () => {
    if (!visibleSelected.length) return;
    const n = visibleSelected.length;
    const wiped =
      cat === 'duplicates' ? (scan?.duplicates ?? []).filter((d) => d.copies.every((x) => selected.has(x.path))).length : 0;
    Alert.alert(
      `Delete ${formatCount(n)} ${cat === 'empty' ? 'folder' : 'file'}${n === 1 ? '' : 's'}?`,
      `${wiped ? `For ${formatCount(wiped)} file${wiped === 1 ? '' : 's'}, every copy is selected, so nothing of it is kept. ` : ''}${selBytes ? `This frees ${formatBytes(selBytes)}. ` : ''}Files are deleted permanently and can't be restored.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: doDelete },
      ]
    );
  };

  const meta = CATEGORIES.find((k) => k.key === cat)!;
  const allSelected = entries.length > 0 && visibleSelected.length === entries.length;
  const extras = cat === 'duplicates' ? entries.filter((e) => e.copy !== 'Oldest copy') : entries;
  const extrasSelected = cat === 'duplicates' ? visibleSelected.length > 0 : allSelected;

  const renderItem = useCallback(
    ({ item }: { item: Entry }) => <FileRow entry={item} selected={selected.has(item.path)} onToggle={toggle} onView={view} c={c} />,
    [selected, toggle, view, c]
  );

  const getItemLayout = useCallback(
    (_: ArrayLike<Entry> | null | undefined, index: number) => ({ length: ROW, offset: ROW * index, index }),
    []
  );

  if (!scan) {
    return (
      <Screen>
        <Header title="Files" />
        {job.loading ? null : job.error && !running ? (
          <EmptyState icon="folder" title="Couldn't read your files" body={job.error} action={<Button label="Try again" onPress={rescan} />} />
        ) : (
          <ScanHero job={job} />
        )}
      </Screen>
    );
  }

  return (
    <Screen
      padded={false}
      footer={
        visibleSelected.length ? (
          <Button
            label={`Delete ${formatCount(visibleSelected.length)}${selBytes ? ` · ${formatBytes(selBytes)}` : ''}`}
            kind="danger"
            icon="trash"
            loading={busy}
            onPress={confirmDelete}
          />
        ) : undefined
      }
    >
      <View style={{ paddingHorizontal: 20 }}>
        <Header
          title="Files"
          subtitle={`${formatCount(scan.totalFiles)} files · ${formatBytes(scan.totalBytes)}${running ? '' : ` · ${agoLabel(scan.scannedAt)}`}`}
          right={
            running ? undefined : (
              <Pressable accessibilityRole="button" accessibilityLabel="Scan again" onPress={rescan} hitSlop={8}>
                <Icon name="refresh" size={20} color={c.accentText} />
              </Pressable>
            )
          }
        />
        {running ? (
          <Animated.View entering={FadeInDown} exiting={FadeOutUp} style={{ marginBottom: 10 }}>
            <ScanStrip job={job} />
          </Animated.View>
        ) : null}
      </View>
      <View style={{ gap: 10, paddingBottom: 10 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 20 }}>
          {CATEGORIES.map((k) => {
            const active = k.key === cat;
            const s = stats[k.key];
            return (
              <Pressable
                key={k.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => changeCat(k.key)}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 14,
                  backgroundColor: active ? c.text : c.surface,
                  borderWidth: 1,
                  borderColor: active ? c.text : c.border,
                  minWidth: 96,
                }}
              >
                <Row gap={6}>
                  <Icon name={k.icon} size={14} color={active ? c.bg : c.textSec} />
                  <T variant="caption" color={active ? c.bg : c.text} style={{ fontWeight: '700' }}>
                    {k.label}
                  </T>
                </Row>
                <T variant="caption" color={active ? c.bg : c.muted} style={{ fontSize: 11 }}>
                  {formatCount(s.count)}
                  {k.key !== 'empty' ? ` · ${formatBytes(s.bytes)}` : ''}
                </T>
              </Pressable>
            );
          })}
        </ScrollView>
        <View style={{ paddingHorizontal: 20, gap: 8 }}>
          {cat === 'chat' ? (
            <>
              <Row style={{ flexWrap: 'wrap' }}>
                <Chip label="All" active={pile === null} onPress={() => setPile(null)} />
                {PILES.map((p) => (
                  <Chip key={p.key} label={p.label} active={pile === p.key} onPress={() => setPile(p.key)} />
                ))}
              </Row>
              <Row>
                {AGES.map((d) => (
                  <Chip key={d} label={d === 0 ? 'Any age' : d === 30 ? 'Over 30 days old' : 'Over 6 months old'} active={age === d} onPress={() => setAge(d)} />
                ))}
              </Row>
            </>
          ) : null}
          {cat !== 'empty' && cat !== 'duplicates' ? <SortBar value={sort} onChange={setSort} /> : null}
          <Row style={{ justifyContent: 'space-between' }}>
            <T variant="caption" color={c.muted} style={{ flex: 1 }}>
              {meta.hint}
            </T>
            {entries.length ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setSelected(extrasSelected ? new Set() : new Set(extras.map((e) => e.path)))}
                hitSlop={8}
              >
                <T variant="small" color={c.accentText} style={{ fontWeight: '700' }}>
                  {extrasSelected ? 'Select none' : cat === 'duplicates' ? 'Select extras' : 'Select all'}
                </T>
              </Pressable>
            ) : null}
          </Row>
        </View>
      </View>
      <FlatList
        data={entries}
        keyExtractor={(e) => e.path}
        renderItem={renderItem}
        getItemLayout={getItemLayout}
        ListEmptyComponent={<EmptyState icon={meta.icon} title="Nothing here" body="No files in this category." />}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24, flexGrow: 1 }}
        extraData={selected}
        initialNumToRender={14}
        maxToRenderPerBatch={12}
        windowSize={9}
        removeClippedSubviews
      />
    </Screen>
  );
}

function FileRow({
  entry,
  selected,
  onToggle,
  onView,
  c,
}: {
  entry: Entry;
  selected: boolean;
  onToggle: (p: string) => void;
  onView: (p: string) => void;
  c: Palette;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${entry.name}${entry.size ? `, ${formatBytes(entry.size)}` : ''}, in ${entry.folder}`}
      onPress={() => onToggle(entry.path)}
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
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={entry.media === 'video' ? `Play ${entry.name}` : `View ${entry.name}`}
        disabled={!entry.media}
        onPress={() => onView(entry.path)}
        hitSlop={6}
        style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: entry.media ? c.accentSoft : c.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name={entry.media === 'video' ? 'play' : entry.icon} size={18} color={entry.media ? c.accentText : c.textSec} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <T variant="small" style={{ fontWeight: '600' }} numberOfLines={1}>
          {entry.name}
        </T>
        <T variant="caption" color={c.muted} numberOfLines={1}>
          {entry.copy ? `${entry.copy} · ` : ''}
          {entry.folder} · {formatDate(entry.modified)}
        </T>
      </View>
      {entry.size ? (
        <T variant="small" style={{ fontWeight: '700' }}>
          {formatBytes(entry.size)}
        </T>
      ) : null}
    </Pressable>
  );
}

const PHASE_TEXT: Record<string, string> = {
  idle: 'Getting ready…',
  index: 'Reading your file index…',
  walk: 'Checking every folder…',
  hash: 'Looking for duplicate files…',
  done: 'Wrapping up…',
};

/** Full-screen progress before the first results are in. */
function ScanHero({ job }: { job: FileScanView }) {
  const c = useTheme();
  const st = job.status;
  const phase = st?.phase ?? 'idle';
  if (st && !st.running && st.startedAt > 0) {
    // Stopped before the first results were saved.
    return (
      <EmptyState
        icon="folder"
        title="Scan stopped"
        body="Nothing was changed. Start again whenever you like; it runs in the background."
        action={<Button label="Scan files" icon="refresh" onPress={job.start} />}
      />
    );
  }
  return (
    <Animated.View entering={FadeIn.duration(250)} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 8 }}>
      <PulseOrb icon="folder" active={!!st?.running} />
      <View style={{ alignItems: 'center', gap: 4 }}>
        <T variant="h2">{PHASE_TEXT[phase] ?? PHASE_TEXT.idle}</T>
        <T variant="small" color={c.muted} style={{ textAlign: 'center' }}>
          {phase === 'index'
            ? 'This first step takes a few seconds.'
            : job.fraction !== null
              ? `${Math.round(job.fraction * 100)}% · ${formatEta(job.etaMs)}`
              : 'Working out how long this takes…'}
        </T>
      </View>
      <View style={{ alignSelf: 'stretch' }}>
        <SmoothBar value={job.fraction ?? 0} indeterminate={job.fraction === null} height={10} />
      </View>
      <View style={{ flexDirection: 'row', alignSelf: 'stretch' }}>
        <Stat value={formatCount(st?.checked ?? 0)} label="items checked" />
        <Stat value={formatCount(st?.found ?? 0)} label="to review" color={c.accentText} />
      </View>
      <BackgroundNote />
      {st?.running ? <Button label="Stop scanning" kind="ghost" small onPress={job.cancel} /> : null}
    </Animated.View>
  );
}

/** Slim progress shown above the results while a rescan (or the folder pass) runs. */
function ScanStrip({ job }: { job: FileScanView }) {
  const c = useTheme();
  const st = job.status!;
  return (
    <Card tone="accent" style={{ gap: 8, paddingVertical: 12 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T variant="small" style={{ fontWeight: '700', flex: 1 }} numberOfLines={1}>
          {PHASE_TEXT[st.phase] ?? PHASE_TEXT.idle}
        </T>
        <Pressable accessibilityRole="button" accessibilityLabel="Stop scanning" onPress={job.cancel} hitSlop={10}>
          <T variant="caption" color={c.accentText} style={{ fontWeight: '700' }}>
            Stop
          </T>
        </Pressable>
      </Row>
      <SmoothBar value={job.fraction ?? 0} indeterminate={job.fraction === null} height={5} />
      <T variant="caption" color={c.textSec} accessibilityLiveRegion="polite">
        {st.phase === 'hash' ? `${formatCount(st.checked)} of ${formatCount(st.estimate)} compared` : `${formatCount(st.checked)} checked`} · {formatCount(st.found)} found
        {job.fraction !== null ? ` · ${formatEta(job.etaMs)}` : ''}
      </T>
    </Card>
  );
}
