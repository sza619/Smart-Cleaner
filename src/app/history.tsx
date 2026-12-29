import { router } from 'expo-router';
import { useMemo } from 'react';
import { FlatList, View } from 'react-native';

import type { IconName } from '@/components/Icon';
import { Button, Card, EmptyState, Header, IconTile, Row, Screen, T } from '@/components/ui';
import { formatBytes, formatCount, formatDate, monthLabelLong } from '@/lib/format';
import { useInsights } from '@/lib/insights';
import { freedThisMonth } from '@/lib/state';
import { usePersisted } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import type { HistoryEntry, HistoryKind } from '@/lib/types';
import { useNow } from '@/lib/useNow';

const KIND: Record<HistoryKind, { icon: IconName; title: (n: string, one: boolean) => string }> = {
  deleted: { icon: 'trash', title: (n, one) => `Deleted ${n} photo${one ? '' : 's'} & video${one ? '' : 's'}` },
  compressed: { icon: 'compress', title: (n, one) => `Compressed ${n} item${one ? '' : 's'}` },
  files: { icon: 'folder', title: (n, one) => `Deleted ${n} file${one ? '' : 's'}` },
  apps: { icon: 'apps', title: (n, one) => `Uninstalled ${n} app${one ? '' : 's'}` },
};

/** Day keys are local dates, so build the date from its parts. */
function dayTime(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

export default function History() {
  const c = useTheme();
  const { history } = usePersisted();
  const { counts, bytes } = useInsights();
  const now = useNow();
  const rows = useMemo(() => [...history].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0)), [history]);
  const month = freedThisMonth(history, now);

  return (
    <Screen padded={false}>
      <View style={{ paddingHorizontal: 20 }}>
        <Header title="Cleanup history" />
      </View>
      <FlatList
        data={rows}
        keyExtractor={(h) => `${h.day}-${h.kind}`}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24, gap: 10, flexGrow: 1 }}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            <Card tone="keep">
              <T variant="caption" color={c.keepText}>
                Freed this month
              </T>
              <T variant="title" color={c.keepText}>
                {formatBytes(month)}
              </T>
            </Card>
            {counts.trash ? (
              <Button label={`${formatCount(counts.trash)} in trash · ${formatBytes(bytes.trash)}`} kind="secondary" small icon="restore" onPress={() => router.push('/trash')} />
            ) : null}
          </View>
        }
        ListEmptyComponent={<EmptyState icon="clock" title="Nothing yet" body="What you delete, compress and uninstall shows up here from now on." />}
        renderItem={({ item: h, index }) => <Entry h={h} first={index === 0 || rows[index - 1].day.slice(0, 7) !== h.day.slice(0, 7)} />}
      />
    </Screen>
  );
}

function Entry({ h, first }: { h: HistoryEntry; first: boolean }) {
  const c = useTheme();
  const k = KIND[h.kind];
  return (
    <View style={{ gap: 10 }}>
      {first ? (
        <T variant="small" color={c.muted} style={{ fontWeight: '700', marginTop: 8 }}>
          {monthLabelLong(h.day.slice(0, 7))}
        </T>
      ) : null}
      <Card style={{ paddingVertical: 12 }}>
        <Row gap={12}>
          <IconTile icon={k.icon} color={c.accentText} bg={c.accentSoft} size={38} />
          <View style={{ flex: 1 }}>
            <T variant="small" style={{ fontWeight: '700' }}>
              {k.title(formatCount(h.count), h.count === 1)}
            </T>
            <T variant="caption" color={c.muted}>
              {formatDate(dayTime(h.day))}
              {h.kind === 'compressed' ? ' · space is freed once the originals are deleted' : ''}
            </T>
          </View>
          <T variant="small" style={{ fontWeight: '700' }}>
            {formatBytes(h.bytes)}
          </T>
        </Row>
      </Card>
    </View>
  );
}
