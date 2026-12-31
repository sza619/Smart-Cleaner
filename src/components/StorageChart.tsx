import { useCallback, useEffect, useState } from 'react';
import { AppState, View } from 'react-native';

import { DeviceStorage, type StorageBreakdown } from '@/lib/deviceStorage';
import { formatBytes } from '@/lib/format';
import { useTheme } from '@/lib/theme';
import { Card, Row, T } from './ui';

/** What fills the phone, as one bar with every part labeled. Hidden where it can't be measured. */
export function StorageChart({ refresh }: { refresh: unknown }) {
  const c = useTheme();
  const [data, setData] = useState<StorageBreakdown | null>(null);

  const load = useCallback(() => {
    DeviceStorage.storageBreakdown()
      .then((d) => d && setData(d))
      .catch(() => undefined);
  }, []);
  useEffect(load, [load, refresh]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') load();
    });
    return () => sub.remove();
  }, [load]);

  if (!data || data.total <= 0) return null;
  const used = data.total - data.free;
  const known = data.photos + data.videos + data.downloads + data.audio + Math.max(0, data.apps);
  const parts = [
    { label: 'Photos', bytes: data.photos, color: c.series[0] },
    { label: 'Videos', bytes: data.videos, color: c.series[1] },
    { label: 'Apps', bytes: data.apps, color: c.series[2] },
    { label: 'Downloads', bytes: data.downloads, color: c.series[3] },
    { label: 'Audio', bytes: data.audio, color: c.series[4] },
    { label: data.apps >= 0 ? 'System & other' : 'Apps, system & other', bytes: Math.max(0, used - known), color: c.muted },
  ].filter((p) => p.bytes > 0);

  return (
    <Card style={{ gap: 14 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T variant="bodyStrong">Storage</T>
        <T variant="caption" color={c.muted}>
          {formatBytes(data.free)} free of {formatBytes(data.total, 0)}
        </T>
      </Row>
      <View style={{ flexDirection: 'row', height: 14, gap: 2 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {parts.map((p, i) => (
          <View
            key={p.label}
            style={{
              flexGrow: p.bytes,
              flexBasis: 0,
              minWidth: 3,
              backgroundColor: p.color,
              borderTopLeftRadius: i === 0 ? 4 : 0,
              borderBottomLeftRadius: i === 0 ? 4 : 0,
            }}
          />
        ))}
        <View style={{ flexGrow: Math.max(0, data.free), flexBasis: 0, backgroundColor: c.track, borderTopRightRadius: 4, borderBottomRightRadius: 4 }} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 }}>
        {parts.map((p) => (
          <Row key={p.label} gap={8} style={{ width: '50%', paddingRight: 8 }}>
            <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: p.color }} />
            <View style={{ flex: 1 }}>
              <T variant="caption" color={c.textSec} numberOfLines={1}>
                {p.label}
              </T>
              <T variant="small" style={{ fontWeight: '700' }}>
                {formatBytes(p.bytes)}
              </T>
            </View>
          </Row>
        ))}
      </View>
    </Card>
  );
}
