import { useMemo } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, SlideInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { SetPlan } from '@/lib/compressPlan';
import { formatBytes, formatCount } from '@/lib/format';
import { COMPRESS_PRESETS, expectedBytes } from '@/lib/media';
import { useActions, useSettings } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import type { CompressLevel } from '@/lib/types';
import { Icon, type IconName } from './Icon';
import { Button, Row, Segmented, T, useHaptics } from './ui';

const LEVEL_HINT: Record<CompressLevel, string> = {
  low: 'Barely noticeable. Saves the least.',
  medium: 'Looks the same on a phone screen. A good balance.',
  high: 'Smallest files, with some loss of fine detail when zoomed in.',
};

/** Compression strength, remembered for next time. */
export function LevelPicker({ hint }: { hint?: string }) {
  const c = useTheme();
  const haptic = useHaptics();
  const { compressLevel: level } = useSettings();
  const { updateSettings } = useActions();
  return (
    <View style={{ gap: 6 }}>
      <T variant="caption" color={c.muted}>
        Compression level
      </T>
      <Segmented<CompressLevel>
        options={(['low', 'medium', 'high'] as const).map((k) => ({ key: k, label: COMPRESS_PRESETS[k].label }))}
        value={level}
        onChange={(l) => {
          haptic('select');
          updateSettings({ compressLevel: l });
        }}
      />
      <T variant="caption" color={c.muted}>
        {hint ?? LEVEL_HINT[level]}
      </T>
    </View>
  );
}

/** Says exactly what is about to happen to one set, or all of them, and asks for a go-ahead. */
export function ApplySheet({ plan, one, onClose, onApply }: { plan: SetPlan | null; one: boolean; onClose: () => void; onApply: (plan: SetPlan) => void }) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const { compressLevel: level } = useSettings();
  const saved = useMemo(
    () => (plan ? plan.compress.reduce((a, i) => a + i.bytes - expectedBytes(i.item, i.bytes, level), 0) : 0),
    [plan, level]
  );
  if (!plan) return null;
  const nc = plan.compress.length;
  const nt = plan.trash.length;
  const nothing = nc + nt === 0;

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      <Animated.View entering={FadeIn.duration(180)} style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }]}>
        <Pressable accessibilityLabel="Close" style={{ flex: 1 }} onPress={onClose} />
      </Animated.View>
      <View style={{ flex: 1, justifyContent: 'flex-end' }} pointerEvents="box-none">
        <Animated.View
          entering={SlideInDown.duration(240)}
          style={{
            backgroundColor: c.surface,
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            padding: 20,
            paddingBottom: Math.max(insets.bottom, 16) + 8,
            gap: 16,
            borderWidth: 1,
            borderColor: c.border,
          }}
        >
          <Row style={{ justifyContent: 'space-between' }}>
            <T variant="h2">{one ? 'Apply to this set?' : `Apply to ${formatCount(plan.sets)} set${plan.sets === 1 ? '' : 's'}?`}</T>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={12}>
              <Icon name="close" size={20} color={c.textSec} />
            </Pressable>
          </Row>

          <View style={{ gap: 12, backgroundColor: c.surfaceAlt, borderRadius: 16, padding: 14 }}>
            {nt ? <Line icon="trash" color={c.del} title={`Trash ${formatCount(nt)}`} detail={`${formatBytes(plan.trashBytes)}. You can restore them until you empty the trash.`} /> : null}
            {nc ? (
              <Line
                icon="compress"
                color={c.accentText}
                title={`Compress ${formatCount(nc)}`}
                detail={`Saves about ${formatBytes(saved)}. Each copy is saved in the original's folder with its date and place, and the original goes to the trash.`}
              />
            ) : null}
            <Line icon="check" color={c.keepText} title={`Keep ${formatCount(plan.kept)}`} detail="Not changed. These sets won't be shown again." />
          </View>

          {plan.emptied ? (
            <Row gap={8} style={{ alignItems: 'flex-start' }}>
              <Icon name="info" size={16} color={c.amberText} />
              <T variant="small" color={c.amberText} style={{ flex: 1 }}>
                {one ? 'Every photo in this set goes to the trash.' : `In ${formatCount(plan.emptied)} set${plan.emptied === 1 ? '' : 's'}, every photo goes to the trash.`}
              </T>
            </Row>
          ) : null}

          {nc ? <LevelPicker /> : null}

          <Button
            label={nothing ? 'Keep all of them' : nc && nt ? `Trash ${formatCount(nt)}, compress ${formatCount(nc)}` : nc ? `Compress ${formatCount(nc)}` : `Move ${formatCount(nt)} to trash`}
            icon={nt && !nc ? 'trash' : nc ? 'compress' : 'check'}
            kind={nt && !nc ? 'danger' : 'primary'}
            onPress={() => onApply(plan)}
          />
        </Animated.View>
      </View>
    </Modal>
  );
}

function Line({ icon, color, title, detail }: { icon: IconName; color: string; title: string; detail: string }) {
  const c = useTheme();
  return (
    <Row gap={12} style={{ alignItems: 'flex-start' }}>
      <View style={{ paddingTop: 2 }}>
        <Icon name={icon} size={17} color={color} strokeWidth={2.4} />
      </View>
      <View style={{ flex: 1 }}>
        <T variant="small" style={{ fontWeight: '700' }}>
          {title}
        </T>
        <T variant="caption" color={c.muted}>
          {detail}
        </T>
      </View>
    </Row>
  );
}
