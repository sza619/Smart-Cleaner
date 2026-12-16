import { memo, useCallback } from 'react';
import { Pressable, ScrollView } from 'react-native';

import { SORT_OPTIONS } from '@/lib/sort';
import { useActions, useSettings } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import type { SortKey } from '@/lib/types';
import { Icon } from './Icon';
import { T } from './ui';

/** The chosen sort order for a screen, remembered between visits. */
export function useSort(screen: string, fallback: SortKey): [SortKey, (k: SortKey) => void] {
  const { sorts } = useSettings();
  const { updateSettings } = useActions();
  const value = sorts[screen] ?? fallback;
  const set = useCallback(
    (k: SortKey) => {
      updateSettings({ sorts: { ...sorts, [screen]: k } });
    },
    [sorts, screen, updateSettings]
  );
  return [value, set];
}

/** A row of chips to change the sort order. Custom labels can rename options (e.g. "Least used"). */
function SortBarImpl({
  value,
  onChange,
  labels,
  options,
}: {
  value: SortKey;
  onChange: (k: SortKey) => void;
  labels?: Partial<Record<SortKey, string>>;
  options?: SortKey[];
}) {
  const c = useTheme();
  const list = SORT_OPTIONS.filter((o) => !options || options.includes(o.key));
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, alignItems: 'center' }}>
      <Icon name="sort" size={16} color={c.muted} />
      {list.map((o) => {
        const active = o.key === value;
        return (
          <Pressable
            key={o.key}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`Sort by ${labels?.[o.key] ?? o.label}`}
            onPress={() => !active && onChange(o.key)}
            hitSlop={4}
            style={{
              paddingHorizontal: 12,
              height: 32,
              borderRadius: 16,
              justifyContent: 'center',
              backgroundColor: active ? c.accentSoft : c.surface,
              borderWidth: 1,
              borderColor: active ? c.accent : c.border,
            }}
          >
            <T variant="caption" color={active ? c.accentText : c.textSec} style={{ fontWeight: active ? '700' : '500' }}>
              {labels?.[o.key] ?? o.label}
            </T>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export const SortBar = memo(SortBarImpl);
