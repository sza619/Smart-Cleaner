import { router, type Href } from 'expo-router';
import { memo } from 'react';
import { Platform, Pressable, View } from 'react-native';

import { Icon, type IconName } from '@/components/Icon';
import { CompressionBanner } from '@/components/CompressionBanner';
import { ScanBanner } from '@/components/ScanBanner';
import { IconTile, Screen, T } from '@/components/ui';
import { formatBytes, formatCount } from '@/lib/format';
import { useInsights } from '@/lib/insights';
import { useTheme, type Palette } from '@/lib/theme';

type Tone = 'accent' | 'keep' | 'amber' | 'del' | 'blue';

type Tool = {
  key: string;
  icon: IconName;
  title: string;
  detail: string;
  value?: string;
  tone: Tone;
  href: Href;
};

const plural = (n: number, one: string, many: string) => `${formatCount(n)} ${n === 1 ? one : many}`;
const review = (kind: string): Href => ({ pathname: '/review/[kind]', params: { kind } });

export default function Tools() {
  const c = useTheme();
  const insights = useInsights();
  const { counts, bytes } = insights;
  const unscanned = insights.scannedFraction === 0;
  const scanned = (n: number, one: string, many: string) => (unscanned ? undefined : plural(n, one, many));

  const photoTools: Tool[] = [
    {
      key: 'similar',
      icon: 'layers',
      title: 'Similar photos',
      detail: scanned(counts.similar, 'extra shot', 'extra shots') ?? 'Bursts and near-identical shots',
      value: unscanned ? undefined : formatBytes(bytes.similar),
      tone: 'accent',
      href: review('similar'),
    },
    {
      key: 'duplicates',
      icon: 'copy',
      title: 'Duplicates',
      detail: scanned(counts.duplicates, 'extra copy', 'extra copies') ?? 'Exact copies of the same photo',
      value: unscanned ? undefined : formatBytes(bytes.duplicates),
      tone: 'blue',
      href: review('duplicates'),
    },
    {
      key: 'blurry',
      icon: 'blur',
      title: 'Blurry photos',
      detail: scanned(counts.blurry, 'photo', 'photos') ?? 'Out of focus and shaken shots',
      value: unscanned ? undefined : formatBytes(bytes.blurry),
      tone: 'amber',
      href: review('blurry'),
    },
    {
      key: 'accidental',
      icon: 'moon',
      title: 'Accidental shots',
      detail: scanned(counts.accidental, 'photo', 'photos') ?? 'Pocket shots, black and blank photos',
      value: unscanned ? undefined : formatBytes(bytes.accidental),
      tone: 'del',
      href: review('accidental'),
    },
    {
      key: 'screenshots',
      icon: 'phone',
      title: 'Screenshots',
      detail: plural(counts.screenshots, 'screenshot', 'screenshots'),
      value: formatBytes(bytes.screenshots),
      tone: 'amber',
      href: review('screenshots'),
    },
    {
      key: 'videos',
      icon: 'video',
      title: 'Large videos',
      detail: `${plural(counts.videos, 'video', 'videos')} over 30 MB`,
      value: formatBytes(bytes.videos),
      tone: 'del',
      href: review('videos'),
    },
    {
      key: 'biggest',
      icon: 'disk',
      title: 'Biggest files',
      detail: 'Your top 100 photos and videos by size',
      value: formatBytes(bytes.biggest),
      tone: 'blue',
      href: review('biggest'),
    },
    {
      key: 'chat',
      icon: 'chat',
      title: 'Chat app media',
      detail: counts.chat ? plural(counts.chat, 'item', 'items') + ' from WhatsApp, Telegram…' : 'WhatsApp, Telegram and more',
      value: counts.chat ? formatBytes(bytes.chat) : undefined,
      tone: 'keep',
      href: review('chat'),
    },
    {
      key: 'downloads',
      icon: 'download',
      title: 'Downloaded media',
      detail: counts.downloads ? plural(counts.downloads, 'item', 'items') : 'Photos and videos you downloaded',
      value: counts.downloads ? formatBytes(bytes.downloads) : undefined,
      tone: 'accent',
      href: review('downloads'),
    },
    {
      key: 'recordings',
      icon: 'record',
      title: 'Screen recordings',
      detail: counts.recordings ? plural(counts.recordings, 'recording', 'recordings') : 'None found',
      value: counts.recordings ? formatBytes(bytes.recordings) : undefined,
      tone: 'del',
      href: review('recordings'),
    },
    {
      key: 'oldVideos',
      icon: 'clock',
      title: 'Old videos',
      detail: counts.oldVideos ? `${plural(counts.oldVideos, 'video', 'videos')} over a year old` : 'Videos over a year old',
      value: counts.oldVideos ? formatBytes(bytes.oldVideos) : undefined,
      tone: 'amber',
      href: review('oldVideos'),
    },
    {
      key: 'compress',
      icon: 'compress',
      title: 'Compress',
      detail: 'Shrink big photos and videos, keep the look',
      tone: 'keep',
      href: '/compress',
    },
  ];

  const storageTools: Tool[] = [
    {
      key: 'apps',
      icon: 'apps',
      title: 'Apps',
      detail: 'Find big and unused apps, uninstall them',
      tone: 'blue',
      href: '/apps',
    },
    {
      key: 'files',
      icon: 'folder',
      title: 'Files',
      detail: 'Large files, WhatsApp, duplicates, downloads, APKs',
      tone: 'accent',
      href: '/files',
    },
  ];

  return (
    <Screen scroll>
      <View style={{ paddingTop: 12, paddingBottom: 16 }}>
        <T variant="title">Tools</T>
        <T variant="small" color={c.muted}>
          Quick ways to win back space
        </T>
      </View>

      <View style={{ marginBottom: 12 }}>
        <CompressionBanner />
        <ScanBanner />
      </View>

      <View style={{ gap: 10 }}>
        <ToolRow
          tool={{ key: 'cleanup', icon: 'broom', title: 'Smart Cleanup', detail: 'Suggestions for photos, files and apps, biggest first', tone: 'accent', href: '/cleanup' }}
          c={c}
        />
        {photoTools.map((t) => (
          <ToolRow key={t.key} tool={t} c={c} />
        ))}

        <TrashRow c={c} count={counts.trash} bytes={bytes.trash} />

        {Platform.OS === 'android' ? (
          <>
            <View style={{ marginTop: 14 }}>
              <T variant="label" color={c.muted}>
                PHONE STORAGE
              </T>
              <T variant="caption" color={c.muted} style={{ marginTop: 2 }}>
                Optional. Each asks for its own permission only when you open it.
              </T>
            </View>
            {storageTools.map((t) => (
              <ToolRow key={t.key} tool={t} c={c} />
            ))}
          </>
        ) : null}
      </View>
    </Screen>
  );
}

function tonesOf(c: Palette): Record<Tone, { fg: string; bg: string }> {
  return {
    accent: { fg: c.accentText, bg: c.accentSoft },
    keep: { fg: c.keep, bg: c.keepSoft },
    amber: { fg: c.amberText, bg: c.amberSoft },
    del: { fg: c.del, bg: c.delSoft },
    blue: { fg: c.blue, bg: c.blueSoft },
  };
}

const ToolRow = memo(function ToolRow({ tool: t, c }: { tool: Tool; c: Palette }) {
  const tone = tonesOf(c)[t.tone];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t.title}. ${t.detail}${t.value ? `, ${t.value}` : ''}`}
      onPress={() => router.push(t.href)}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        padding: 14,
        borderRadius: 20,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <IconTile icon={t.icon} color={tone.fg} bg={tone.bg} size={44} />
      <View style={{ flex: 1 }}>
        <T variant="bodyStrong">{t.title}</T>
        <T variant="caption" color={c.muted} numberOfLines={2}>
          {t.detail}
        </T>
      </View>
      {t.value ? (
        <T variant="small" style={{ fontWeight: '700' }}>
          {t.value}
        </T>
      ) : null}
      <Icon name="chevron" size={18} color={c.muted} />
    </Pressable>
  );
});

function TrashRow({ c, count, bytes }: { c: Palette; count: number; bytes: number }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push('/trash')}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        padding: 14,
        borderRadius: 20,
        backgroundColor: c.delSoft,
        borderWidth: 1,
        borderColor: c.delBorder,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <IconTile icon="trash" color={c.del} bg={c.surface} size={44} />
      <View style={{ flex: 1 }}>
        <T variant="bodyStrong">Trash</T>
        <T variant="caption" color={c.delText}>
          {count ? `${plural(count, 'item', 'items')} waiting to be deleted` : 'Empty'}
        </T>
      </View>
      {count ? (
        <T variant="small" style={{ fontWeight: '700' }}>
          {formatBytes(bytes)}
        </T>
      ) : null}
      <Icon name="chevron" size={18} color={c.delText} />
    </Pressable>
  );
}
