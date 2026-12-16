import { Tabs } from 'expo-router/js-tabs';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/Icon';
import { useHaptics } from '@/components/ui';
import { useTheme } from '@/lib/theme';

const TABS: Record<string, { label: string; icon: IconName }> = {
  index: { label: 'Home', icon: 'home' },
  decks: { label: 'Swipe', icon: 'cards' },
  tools: { label: 'Tools', icon: 'grid' },
  trophies: { label: 'Trophies', icon: 'trophy' },
};

type BarProps = {
  state: { index: number; routes: { key: string; name: string }[] };
  navigation: { emit: (e: { type: 'tabPress'; target: string; canPreventDefault: true }) => { defaultPrevented: boolean }; navigate: (name: string) => void };
};

function TabBar({ state, navigation }: BarProps) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const haptic = useHaptics();
  return (
    <View
      style={{
        flexDirection: 'row',
        backgroundColor: c.tabBar,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: c.border,
        paddingBottom: Math.max(insets.bottom, 8),
        paddingTop: 8,
      }}
    >
      {state.routes.map((route, i) => {
        const meta = TABS[route.name];
        if (!meta) return null;
        const focused = state.index === i;
        const color = focused ? c.accent : c.muted;
        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={meta.label}
            onPress={() => {
              const e = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
              if (!focused && !e.defaultPrevented) {
                haptic('select');
                navigation.navigate(route.name);
              }
            }}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 48, gap: 3 }}
          >
            <Icon name={meta.icon} size={22} color={color} />
            <Text style={{ color, fontSize: 11, fontWeight: focused ? '700' : '500' }}>{meta.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function TabsLayout() {
  const c = useTheme();
  return (
    <Tabs
      tabBar={(props) => <TabBar {...(props as unknown as BarProps)} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: c.bg } }}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="decks" />
      <Tabs.Screen name="tools" />
      <Tabs.Screen name="trophies" />
    </Tabs>
  );
}
