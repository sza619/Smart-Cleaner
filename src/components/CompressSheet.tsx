import { useMemo } from 'react';
import { Modal, Pressable, StyleSheet, Switch, View } from 'react-native';
import Animated, { FadeIn, SlideInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EXPECTED_RATIO } from '@/lib/compression';
import { planCompression, type CompressPlan } from '@/lib/compressPlan';
import { formatBytes, formatCount } from '@/lib/format';
import type { Group } from '@/lib/grouping';
import { COMPRESS_PRESETS } from '@/lib/media';
import { useActions, useSettings } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import type { CompressLevel, LibItem } from '@/lib/types';
import { Icon } from './Icon';
import { Button, Row, Segmented, T, useHaptics } from './ui';

export type { CompressPlan };

/**
 * Bottom sheet to compress similar shots, for one set or all of them: ticked photos (and the best
 * shot, if chosen) are compressed one set at a time, and their originals go to the trash.
 */
export function CompressSheet({
  visible,
  groups,
  scope,
  isSel,
  byId,
  sizeOf,
  onClose,
  onStart,
}: {
  visible: boolean;
  groups: Group[];
  scope: 'one' | 'all';
  isSel: (id: string) => boolean;
  byId: Map<string, LibItem>;
  sizeOf: (i: LibItem) => number;
  onClose: () => void;
  onStart: (plan: CompressPlan) => void;
}) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const haptic = useHaptics();
  const settings = useSettings();
  const { updateSettings } = useActions();
  const level = settings.compressLevel;
  const best = settings.compressBest;

  const plan = useMemo(
    () => (visible ? planCompression(groups, isSel, byId, sizeOf, best, level) : null),
    [visible, groups, isSel, byId, sizeOf, best, level]
  );

  if (!plan) return null;
  const before = plan.items.reduce((a, i) => a + i.bytes, 0);
  const estSaved = before * (1 - EXPECTED_RATIO[level]);
  const n = plan.items.length;

  return (
    <Modal visible={visible} transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      <Animated.View entering={FadeIn.duration(180)} style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }]}>
        <Pressable accessibilityLabel="Close" style={{ flex: 1 }} onPress={onClose} />
      </Animated.View>
      <View style={{ flex: 1, justifyContent: 'flex-end' }} pointerEvents="box-none">
        <Animated.View
          entering={SlideInDown.springify().damping(18).stiffness(160)}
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
          <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: c.borderStrong }} />
          <Row style={{ justifyContent: 'space-between' }}>
            <T variant="h2">{scope === 'one' ? 'Compress this set' : `Compress all ${formatCount(groups.length)} sets`}</T>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={10}>
              <Icon name="close" size={20} color={c.textSec} />
            </Pressable>
          </Row>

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
              {level === 'low'
                ? 'Barely noticeable. Saves the least.'
                : level === 'medium'
                  ? 'Looks the same on a phone screen. A good balance.'
                  : 'Smallest files, with some loss of fine detail when zoomed in.'}
            </T>
          </View>

          <Row gap={12} style={{ paddingVertical: 4 }}>
            <View style={{ flex: 1, gap: 2 }}>
              <T variant="small" style={{ fontWeight: '700' }}>
                Compress the best shot too
              </T>
              <T variant="caption" color={c.muted}>
                {best ? 'The best shot is compressed as well.' : 'The best shot stays exactly as it is.'}
              </T>
            </View>
            <Switch
              accessibilityLabel="Compress the best shot too"
              value={best}
              onValueChange={(v) => {
                haptic('select');
                updateSettings({ compressBest: v });
              }}
              trackColor={{ false: c.track, true: c.keep }}
              thumbColor="#FFFFFF"
            />
          </Row>

          <View style={{ gap: 8, backgroundColor: c.surfaceAlt, borderRadius: 16, padding: 14 }}>
            {n ? (
              <>
                <Step
                  n={1}
                  text={`Compress ${formatCount(n)} photo${n === 1 ? '' : 's'}${scope === 'all' ? ` in ${formatCount(plan.sets)} set${plan.sets === 1 ? '' : 's'}, one set at a time` : ''} · saves about ${formatBytes(estSaved)}`}
                />
                <Step n={2} text="Save each compressed copy in the same folder as the original, with the same date" />
                <Step n={3} text="Move the originals to the trash, where you can still restore them" />
              </>
            ) : (
              <Row gap={8}>
                <Icon name="info" size={14} color={c.amberText} />
                <T variant="small" color={c.amberText} style={{ flex: 1 }}>
                  Nothing to compress. Tick the photos to compress, or turn on &quot;Compress the best shot too&quot;.
                </T>
              </Row>
            )}
          </View>

          <T variant="caption" color={c.muted}>
            {best ? 'Ticked photos and the best shot are compressed.' : 'Ticked photos are compressed; the best shot and unticked photos stay as they are.'} Photos that are already small are skipped and keep their original.
          </T>

          <Button
            label={n ? `Compress ${formatCount(n)} photo${n === 1 ? '' : 's'}` : 'Nothing to compress'}
            icon="compress"
            kind="keep"
            disabled={!n}
            onPress={() => onStart(plan)}
          />
        </Animated.View>
      </View>
    </Modal>
  );
}

function Step({ n, text, dim }: { n: number; text: string; dim?: boolean }) {
  const c = useTheme();
  return (
    <Row gap={10} style={{ alignItems: 'flex-start', opacity: dim ? 0.6 : 1 }}>
      <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: c.accentSoft, alignItems: 'center', justifyContent: 'center', marginTop: 1 }}>
        <T variant="caption" color={c.accentText} style={{ fontWeight: '800', fontSize: 11 }}>
          {n}
        </T>
      </View>
      <T variant="small" style={{ flex: 1 }}>
        {text}
      </T>
    </Row>
  );
}
