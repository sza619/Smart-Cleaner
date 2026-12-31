import { memo } from 'react';
import { Pressable } from 'react-native';

import { useTheme } from '@/lib/theme';
import { T } from './ui';

/** A small filter button. */
export const Chip = memo(function Chip({ label, active = false, onPress }: { label: string; active?: boolean; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      hitSlop={{ top: 6, bottom: 6 }}
      style={({ pressed }) => ({
        paddingHorizontal: 12,
        height: 34,
        borderRadius: 17,
        justifyContent: 'center',
        backgroundColor: active ? c.text : c.surface,
        borderWidth: 1,
        borderColor: active ? c.text : c.border,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <T variant="caption" color={active ? c.bg : c.textSec} style={{ fontWeight: '600' }}>
        {label}
      </T>
    </Pressable>
  );
});
