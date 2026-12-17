import { memo } from 'react';
import { Pressable, View } from 'react-native';

import { formatEta } from '@/lib/eta';
import { formatCount } from '@/lib/format';
import { useInsights } from '@/lib/insights';
import { useActions, useLibrary, useScan } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import { Icon } from './Icon';
import { Card, ProgressBar, Row, T } from './ui';

/**
 * Look-alike scan status: a button to start it, or live progress with the time left.
 * Isolated in its own component so scan progress only re-renders this banner.
 * With `whileRunningOnly`, nothing is shown unless a scan is running.
 */
function ScanBannerImpl({ whileRunningOnly = false }: { whileRunningOnly?: boolean }) {
  const c = useTheme();
  const scan = useScan();
  const { startScan, stopScan } = useActions();
  const { library } = useLibrary();
  const { scannedFraction } = useInsights();
  const photos = library.items.length;

  if (!scan.running && (whileRunningOnly || scannedFraction >= 1 || photos === 0)) return null;

  if (scan.running) {
    const fraction = scan.total ? scan.done / scan.total : 0;
    return (
      <Card tone="accent" style={{ gap: 8, paddingVertical: 12 }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Row gap={8} style={{ flex: 1 }}>
            <Icon name="spark" size={16} color={c.accentText} />
            <T variant="small" style={{ fontWeight: '700', flexShrink: 1 }} numberOfLines={1}>
              Scanning your photos…
            </T>
          </Row>
          <T variant="caption" color={c.textSec}>
            {Math.floor(fraction * 100)}%
          </T>
        </Row>
        <ProgressBar value={fraction} height={5} />
        <Row style={{ justifyContent: 'space-between' }}>
          <T variant="caption" color={c.textSec} accessibilityLiveRegion="polite">
            {formatCount(scan.done)} of {formatCount(scan.total)} · {formatEta(scan.etaMs)}
          </T>
          <Pressable accessibilityRole="button" accessibilityLabel="Pause scan" onPress={stopScan} hitSlop={10}>
            <T variant="caption" color={c.accentText} style={{ fontWeight: '700' }}>
              Pause
            </T>
          </Pressable>
        </Row>
      </Card>
    );
  }

  return (
    <Pressable accessibilityRole="button" onPress={() => startScan()}>
      <Card tone="accent" style={{ gap: 6, paddingVertical: 12 }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Row gap={8} style={{ flex: 1 }}>
            <Icon name="spark" size={16} color={c.accentText} />
            <T variant="small" style={{ fontWeight: '700', flexShrink: 1 }}>
              {scannedFraction > 0 ? 'Finish scanning your photos' : 'Scan your photos'}
            </T>
          </Row>
          <T variant="caption" color={c.textSec}>
            {Math.floor(scannedFraction * 100)}%
          </T>
        </Row>
        <View>
          <T variant="caption" color={c.textSec}>
            Finds duplicates, similar, blurry and accidental shots. Runs on your phone, nothing is uploaded.
          </T>
        </View>
      </Card>
    </Pressable>
  );
}

export const ScanBanner = memo(ScanBannerImpl);
