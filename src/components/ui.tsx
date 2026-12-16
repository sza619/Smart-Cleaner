import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useStore } from '@/lib/store';
import { fonts, radius, useTheme } from '@/lib/theme';
import { Icon, type IconName } from './Icon';

// ---------------------------------------------------------------------------
// Haptics
// ---------------------------------------------------------------------------

export function useHaptics() {
  const { state } = useStore();
  const enabled = state.settings.haptics;
  return useCallback(
    (kind: 'light' | 'medium' | 'success' | 'warning' | 'select' = 'light') => {
      if (!enabled) return;
      try {
        if (kind === 'success') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        else if (kind === 'warning') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        else if (kind === 'select') Haptics.selectionAsync();
        else Haptics.impactAsync(kind === 'medium' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light);
      } catch {
        // Haptics unavailable.
      }
    },
    [enabled]
  );
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

type Variant = 'display' | 'title' | 'h1' | 'h2' | 'body' | 'bodyStrong' | 'small' | 'caption' | 'label' | 'stat';

const variantStyles: Record<Variant, TextStyle> = {
  display: { fontFamily: fonts.display, fontSize: 64, letterSpacing: -2, lineHeight: 70 },
  title: { fontFamily: fonts.display, fontSize: 26, letterSpacing: -0.5, lineHeight: 32 },
  h1: { fontFamily: fonts.display, fontSize: 20, lineHeight: 26 },
  h2: { fontSize: 16, fontWeight: '600', lineHeight: 22 },
  stat: { fontFamily: fonts.display, fontSize: 22, lineHeight: 28 },
  body: { fontSize: 15, lineHeight: 21 },
  bodyStrong: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
  small: { fontSize: 13, lineHeight: 18 },
  caption: { fontSize: 12, lineHeight: 16 },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '700', letterSpacing: 1.2 },
};

export function T({
  variant = 'body',
  color,
  style,
  ...rest
}: TextProps & { variant?: Variant; color?: string; style?: StyleProp<TextStyle> }) {
  const c = useTheme();
  return <Text {...rest} style={[{ color: color ?? c.text }, variantStyles[variant], style]} />;
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export function Screen({
  children,
  scroll = false,
  padded = true,
  footer,
  contentStyle,
}: {
  children: ReactNode;
  scroll?: boolean;
  padded?: boolean;
  footer?: ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
}) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const pad: ViewStyle = padded ? { paddingHorizontal: 20 } : {};
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top }}>
      {scroll ? (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={[pad, { paddingBottom: footer ? 16 : 32 }, contentStyle]}
          showsVerticalScrollIndicator={false}
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[{ flex: 1 }, pad, contentStyle]}>{children}</View>
      )}
      {footer ? (
        <View
          style={{
            paddingHorizontal: 20,
            paddingTop: 12,
            paddingBottom: Math.max(insets.bottom, 12) + 8,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: c.border,
            backgroundColor: c.bg,
          }}
        >
          {footer}
        </View>
      ) : null}
    </View>
  );
}

export function Card({ children, style, tone }: { children: ReactNode; style?: StyleProp<ViewStyle>; tone?: 'keep' | 'del' | 'accent' | 'amber' }) {
  const c = useTheme();
  const bg = tone === 'keep' ? c.keepSoft : tone === 'del' ? c.delSoft : tone === 'accent' ? c.accentSoft : tone === 'amber' ? c.amberSoft : c.surface;
  const bc = tone === 'keep' ? c.keepBorder : tone === 'del' ? c.delBorder : tone === 'amber' ? c.amberBorder : tone === 'accent' ? c.accentSoft : c.border;
  return (
    <View style={[{ backgroundColor: bg, borderColor: bc, borderWidth: 1, borderRadius: radius.xl, padding: 16 }, style]}>
      {children}
    </View>
  );
}

export function Row({ children, gap = 8, style }: { children: ReactNode; gap?: number; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>{children}</View>;
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

type ButtonKind = 'primary' | 'danger' | 'secondary' | 'ghost' | 'keep';

export function Button({
  label,
  onPress,
  kind = 'primary',
  icon,
  disabled,
  loading,
  style,
  small,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  kind?: ButtonKind;
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
  accessibilityLabel?: string;
}) {
  const c = useTheme();
  const bg =
    kind === 'primary' ? c.accent : kind === 'danger' ? c.del : kind === 'keep' ? c.keep : kind === 'secondary' ? c.surface : 'transparent';
  const fg =
    kind === 'primary' ? c.onAccent : kind === 'danger' ? c.onDel : kind === 'keep' ? c.onAccent : kind === 'ghost' ? c.accentText : c.text;
  const border = kind === 'secondary' ? c.borderStrong : 'transparent';
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        {
          height: small ? 44 : 56,
          paddingHorizontal: small ? 16 : 20,
          borderRadius: small ? 14 : 18,
          backgroundColor: bg,
          borderWidth: 1,
          borderColor: border,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 10,
          opacity: inactive ? 0.45 : pressed ? 0.85 : 1,
          transform: [{ scale: pressed ? 0.98 : 1 }],
        },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : icon ? <Icon name={icon} size={small ? 18 : 20} color={fg} strokeWidth={2.3} /> : null}
      <Text style={{ color: fg, fontSize: small ? 14 : 16, fontWeight: '700' }} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export function IconButton({
  icon,
  onPress,
  label,
  disabled,
  tint,
}: {
  icon: IconName;
  onPress: () => void;
  label: string;
  disabled?: boolean;
  tint?: string;
}) {
  const c = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: c.borderStrong,
        backgroundColor: c.surface,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.35 : pressed ? 0.7 : 1,
      })}
    >
      <Icon name={icon} size={20} color={tint ?? c.textSec} strokeWidth={2.2} />
    </Pressable>
  );
}

export function Header({ title, subtitle, right, onBack }: { title: string; subtitle?: string; right?: ReactNode; onBack?: () => void }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8, gap: 12 }}>
      <IconButton icon="back" label="Back" onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/')))} />
      <View style={{ flex: 1, alignItems: 'center' }}>
        <T variant="h1" numberOfLines={1} style={{ fontSize: 18 }}>
          {title}
        </T>
        {subtitle ? (
          <T variant="caption" color={c.muted} numberOfLines={1}>
            {subtitle}
          </T>
        ) : null}
      </View>
      <View style={{ minWidth: 44, alignItems: 'flex-end' }}>{right}</View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

export function ProgressBar({
  value,
  color,
  height = 8,
  track,
}: {
  value: number;
  color?: string;
  height?: number;
  track?: string;
}) {
  const c = useTheme();
  const v = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return (
    <View style={{ height, borderRadius: height / 2, backgroundColor: track ?? c.track, overflow: 'hidden' }}>
      <View style={{ width: `${v * 100}%`, height, borderRadius: height / 2, backgroundColor: color ?? c.accent }} />
    </View>
  );
}

export function IconTile({ icon, color, bg, size = 40 }: { icon: IconName; color: string; bg: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={icon} size={size * 0.5} color={color} />
    </View>
  );
}

export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: IconName;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  const c = useTheme();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}>
      <IconTile icon={icon} color={c.accentText} bg={c.accentSoft} size={64} />
      <T variant="h1" style={{ textAlign: 'center' }}>
        {title}
      </T>
      <T variant="body" color={c.muted} style={{ textAlign: 'center', maxWidth: 300 }}>
        {body}
      </T>
      {action ? <View style={{ marginTop: 8, alignSelf: 'stretch' }}>{action}</View> : null}
    </View>
  );
}

export function Segmented<K extends string>({
  options,
  value,
  onChange,
}: {
  options: { key: K; label: string; icon?: IconName }[];
  value: K;
  onChange: (k: K) => void;
}) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', backgroundColor: c.surfaceAlt, borderRadius: 14, padding: 4, gap: 4 }}>
      {options.map((o) => {
        const active = o.key === value;
        return (
          <Pressable
            key={o.key}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(o.key)}
            style={{
              flex: 1,
              height: 40,
              borderRadius: 10,
              backgroundColor: active ? c.surface : 'transparent',
              borderWidth: active ? 1 : 0,
              borderColor: c.border,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            {o.icon ? <Icon name={o.icon} size={16} color={active ? c.text : c.muted} /> : null}
            <Text style={{ color: active ? c.text : c.muted, fontWeight: active ? '700' : '500', fontSize: 13 }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
