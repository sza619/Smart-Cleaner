import { router, type Href } from 'expo-router';
import { Pressable, View } from 'react-native';

import { Icon, type IconName } from '@/components/Icon';
import { Card, IconTile, ProgressBar, Row, Screen, T } from '@/components/ui';
import { formatBytes, formatCount } from '@/lib/format';
import { useInsights } from '@/lib/insights';
import { useStore } from '@/lib/store';
import { useTheme } from '@/lib/theme';

type Tool = {
  key: string;
  icon: IconName;
  title: string;
  detail: string;
  value?: string;
  tone: 'accent' | 'keep' | 'amber' | 'del' | 'blue';
  href: Href;
};

export default function Tools() {
  const c = useTheme();
  const { scan, startScan, library } = useStore();
  const insights = useInsights();
  const scanned = insights.scannedFraction;
  const unscanned = scanned === 0 && !scan.running;
  const photos = library.items.filter((i) => i.kind === 'photo').length;

  const tones = {
    accent: { fg: c.accentText, bg: c.accentSoft },
    keep: { fg: c.keep, bg: c.keepSoft },
    amber: { fg: c.amberText, bg: c.amberSoft },
    del: { fg: c.del, bg: c.delSoft },
    blue: { fg: c.blue, bg: c.blueSoft },
  };

  const plural = (n: number, one: string, many: string) => `${formatCount(n)} ${n === 1 ? one : many}`;

  const tools: Tool[] = [
    {
      key: 'similar',
      icon: 'layers',
      title: 'Similar photos',
      detail: unscanned ? 'Bursts and near-identical shots' : plural(insights.counts.similar, 'set', 'sets'),
      value: unscanned ? undefined : formatBytes(insights.bytes.similar),
      tone: 'accent',
      href: { pathname: '/review/[kind]', params: { kind: 'similar' } },
    },
    {
      key: 'duplicates',
      icon: 'copy',
      title: 'Duplicates',
      detail: unscanned ? 'Exact copies of the same photo' : plural(insights.counts.duplicates, 'set', 'sets'),
      value: unscanned ? undefined : formatBytes(insights.bytes.duplicates),
      tone: 'blue',
      href: { pathname: '/review/[kind]', params: { kind: 'duplicates' } },
    },
    {
      key: 'screenshots',
      icon: 'phone',
      title: 'Screenshots',
      detail: plural(insights.counts.screenshots, 'screenshot', 'screenshots'),
      value: formatBytes(insights.bytes.screenshots),
      tone: 'amber',
      href: { pathname: '/review/[kind]', params: { kind: 'screenshots' } },
    },
    {
      key: 'videos',
      icon: 'video',
      title: 'Large videos',
      detail: `${plural(insights.counts.largeVideos, 'video', 'videos')} over 30 MB`,
      value: formatBytes(insights.bytes.largeVideos),
      tone: 'del',
      href: { pathname: '/review/[kind]', params: { kind: 'videos' } },
    },
    {
      key: 'compress',
      icon: 'compress',
      title: 'Compress photos',
      detail: 'Shrink big photos, keep the look',
      tone: 'keep',
      href: '/compress',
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

      {photos > 0 && scanned < 1 ? (
        <Pressable accessibilityRole="button" onPress={scan.running ? undefined : startScan} style={{ marginBottom: 12 }}>
          <Card tone="accent" style={{ gap: 8 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Row gap={8}>
                <Icon name="spark" size={16} color={c.accentText} />
                <T variant="small" style={{ fontWeight: '700' }}>
                  {scan.running ? 'Scanning for look-alikes…' : scanned > 0 ? 'Finish scanning new photos' : 'Scan for look-alikes'}
                </T>
              </Row>
              <T variant="caption" color={c.textSec}>
                {Math.floor(scanned * 100)}%
              </T>
            </Row>
            {scan.running ? <ProgressBar value={scanned} height={5} /> : null}
            {!scan.running ? (
              <T variant="caption" color={c.textSec}>
                Finds duplicates and similar shots. Runs on your phone, nothing is uploaded.
              </T>
            ) : null}
          </Card>
        </Pressable>
      ) : null}

      <View style={{ gap: 10 }}>
        {tools.map((t) => (
          <Pressable
            key={t.key}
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
            <IconTile icon={t.icon} color={tones[t.tone].fg} bg={tones[t.tone].bg} size={44} />
            <View style={{ flex: 1 }}>
              <T variant="bodyStrong">{t.title}</T>
              <T variant="caption" color={c.muted}>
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
        ))}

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
              {insights.counts.trash ? `${plural(insights.counts.trash, 'item', 'items')} waiting to be deleted` : 'Empty'}
            </T>
          </View>
          {insights.counts.trash ? (
            <T variant="small" style={{ fontWeight: '700' }}>
              {formatBytes(insights.bytes.trash)}
            </T>
          ) : null}
          <Icon name="chevron" size={18} color={c.delText} />
        </Pressable>
      </View>
    </Screen>
  );
}
