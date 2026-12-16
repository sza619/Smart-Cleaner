import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, AppState, FlatList, Pressable, ScrollView, View } from 'react-native';

import { Icon, type IconName } from '@/components/Icon';
import { OptIn } from '@/components/OptIn';
import { SortBar, useSort } from '@/components/SortBar';
import { Button, EmptyState, Header, Row, Screen, T, useHaptics } from '@/components/ui';
import { DeviceStorage, deviceStorageAvailable, type EmptyDir, type FileEntry, type FileKind, type FileScan } from '@/lib/deviceStorage';
import { formatBytes, formatCount, formatDate } from '@/lib/format';
import { sortBy } from '@/lib/sort';
import { useActions, useSettings } from '@/lib/store';
import { useTheme, type Palette } from '@/lib/theme';

type Category = 'large' | 'downloads' | 'apk' | 'document' | 'archive' | 'audio' | 'empty';

const LARGE_FILE = 50 * 1024 * 1024;

const CATEGORIES: { key: Category; label: string; icon: IconName; hint: string }[] = [
  { key: 'large', label: 'Large files', icon: 'disk', hint: 'Files over 50 MB anywhere on your phone.' },
  { key: 'downloads', label: 'Downloads', icon: 'download', hint: 'Everything in your Downloads folder.' },
  { key: 'apk', label: 'Installers', icon: 'package', hint: 'APK installers. Once an app is installed, its installer is no longer needed.' },
  { key: 'document', label: 'Documents', icon: 'file', hint: 'PDFs, Office files, text and e-books.' },
  { key: 'archive', label: 'Archives', icon: 'archive', hint: 'ZIP, RAR, 7z and other archives.' },
  { key: 'audio', label: 'Audio', icon: 'music', hint: 'Music, voice notes and recordings, including WhatsApp voice notes.' },
  { key: 'empty', label: 'Empty folders', icon: 'folder', hint: 'Folders with nothing in them.' },
];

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
type Entry = { path: string; name: string; size: number; modified: number; icon: IconName; folder: string };

function inCategory(f: FileEntry, cat: Category): boolean {
  if (cat === 'large') return f.size >= LARGE_FILE;
  if (cat === 'downloads') return f.downloads;
  return f.kind === cat;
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
          body="Find large files, old downloads, APK installers, documents, archives, audio and empty folders."
          points={[
            'Needs "All files access", which you turn on in the next screen. Keep or Toss only reads file names, sizes and dates.',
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
  const [scan, setScan] = useState<FileScan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cat, setCat] = useState<Category>('large');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [sort, setSort] = useSort('files', 'largest');

  const [scanKey, setScanKey] = useState(0);

  useEffect(() => {
    let alive = true;
    DeviceStorage.scanFiles().then(
      (r) => {
        if (!alive) return;
        setError(null);
        setScan(r);
      },
      (e) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    );
    return () => {
      alive = false;
    };
  }, [scanKey]);

  const rescan = () => {
    setError(null);
    setScan(null);
    setSelected(new Set());
    setScanKey((k) => k + 1);
  };

  const stats = useMemo(() => {
    const out = {} as Record<Category, { count: number; bytes: number }>;
    for (const k of CATEGORIES) out[k.key] = { count: 0, bytes: 0 };
    if (!scan) return out;
    for (const f of scan.files) {
      for (const k of CATEGORIES) {
        if (k.key !== 'empty' && inCategory(f, k.key)) {
          out[k.key].count++;
          out[k.key].bytes += f.size;
        }
      }
    }
    out.empty.count = scan.emptyDirs.length;
    return out;
  }, [scan]);

  const entries: Entry[] = useMemo(() => {
    if (!scan) return [];
    const list: Entry[] =
      cat === 'empty'
        ? scan.emptyDirs.map((d: EmptyDir) => ({ path: d.path, name: d.name, size: 0, modified: d.modified, icon: 'folder', folder: shortFolder(d.path) }))
        : scan.files
            .filter((f) => inCategory(f, cat))
            .map((f) => ({ path: f.path, name: f.name, size: f.size, modified: f.modified, icon: KIND_ICON[f.kind], folder: shortFolder(f.path) }));
    return sortBy(list, sort, (e) => e.size, (e) => e.modified);
  }, [scan, cat, sort]);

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
      setScan((s) =>
        s
          ? {
              ...s,
              files: s.files.filter((f) => !gone.has(f.path)),
              emptyDirs: s.emptyDirs.filter((d) => !gone.has(d.path)),
            }
          : s
      );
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
    Alert.alert(
      `Delete ${formatCount(n)} ${cat === 'empty' ? 'folder' : 'file'}${n === 1 ? '' : 's'}?`,
      `${selBytes ? `This frees ${formatBytes(selBytes)}. ` : ''}Files are deleted permanently and can't be restored.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: doDelete },
      ]
    );
  };

  const meta = CATEGORIES.find((k) => k.key === cat)!;
  const allSelected = entries.length > 0 && visibleSelected.length === entries.length;

  const renderItem = useCallback(
    ({ item }: { item: Entry }) => <FileRow entry={item} selected={selected.has(item.path)} onToggle={toggle} c={c} />,
    [selected, toggle, c]
  );

  const getItemLayout = useCallback(
    (_: ArrayLike<Entry> | null | undefined, index: number) => ({ length: ROW, offset: ROW * index, index }),
    []
  );

  if (!scan) {
    return (
      <Screen>
        <Header title="Files" />
        {error ? (
          <EmptyState icon="folder" title="Couldn't read your files" body={error} action={<Button label="Try again" onPress={rescan} />} />
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
            <ActivityIndicator color={c.accent} />
            <T variant="small" color={c.muted}>
              Looking through your files…
            </T>
          </View>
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
          subtitle={`${formatCount(scan.totalFiles)} files · ${formatBytes(scan.totalBytes)}`}
          right={
            <Pressable accessibilityRole="button" accessibilityLabel="Scan again" onPress={rescan} hitSlop={8}>
              <Icon name="refresh" size={20} color={c.accentText} />
            </Pressable>
          }
        />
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
          {cat !== 'empty' ? <SortBar value={sort} onChange={setSort} /> : null}
          <Row style={{ justifyContent: 'space-between' }}>
            <T variant="caption" color={c.muted} style={{ flex: 1 }}>
              {meta.hint}
            </T>
            {entries.length ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setSelected(allSelected ? new Set() : new Set(entries.map((e) => e.path)))}
                hitSlop={8}
              >
                <T variant="small" color={c.accentText} style={{ fontWeight: '700' }}>
                  {allSelected ? 'Select none' : 'Select all'}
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

function FileRow({ entry, selected, onToggle, c }: { entry: Entry; selected: boolean; onToggle: (p: string) => void; c: Palette }) {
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
      <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: c.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={entry.icon} size={18} color={c.textSec} />
      </View>
      <View style={{ flex: 1 }}>
        <T variant="small" style={{ fontWeight: '600' }} numberOfLines={1}>
          {entry.name}
        </T>
        <T variant="caption" color={c.muted} numberOfLines={1}>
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
