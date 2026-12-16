import { View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { useTheme } from '@/lib/theme';
import { T } from './ui';

/** Ring showing used storage, with the reclaimable part highlighted at its end. */
export function StorageRing({
  usedFraction,
  reclaimFraction,
  size = 132,
  stroke = 12,
}: {
  usedFraction: number;
  reclaimFraction: number;
  size?: number;
  stroke?: number;
}) {
  const c = useTheme();
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const used = clamp(usedFraction);
  const reclaim = Math.min(clamp(reclaimFraction), used);
  const solid = Math.max(0, used - reclaim);
  const gap = stroke * 0.35;
  const solidLen = solid * circ;
  const reclaimLen = reclaim * circ;
  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={c.track} strokeWidth={stroke} fill="none" />
        {solidLen > 0.5 ? (
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke={c.accent}
            strokeWidth={stroke}
            strokeLinecap="round"
            fill="none"
            strokeDasharray={`${Math.max(0.1, solidLen - (reclaimLen > 0.5 ? gap : 0))} ${circ}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        ) : null}
        {reclaimLen > 0.5 ? (
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke={c.keep}
            strokeWidth={stroke}
            strokeLinecap="round"
            fill="none"
            strokeDasharray={`${Math.max(0.1, reclaimLen)} ${circ}`}
            strokeDashoffset={-solidLen}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        ) : null}
      </Svg>
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
        <T variant="stat" style={{ fontSize: 30, lineHeight: 36 }}>
          {Math.round(used * 100)}%
        </T>
        <T variant="caption" color={c.muted}>
          used
        </T>
      </View>
    </View>
  );
}

function clamp(v: number) {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}
