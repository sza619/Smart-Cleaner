import { SpaceGrotesk_600SemiBold, SpaceGrotesk_700Bold, useFonts } from '@expo-google-fonts/space-grotesk';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { CelebrationToast } from '@/components/CelebrationToast';
import { Onboarding } from '@/components/Onboarding';
import { StoreProvider, useStore } from '@/lib/store';
import { ThemeProvider, useTheme } from '@/lib/theme';

SplashScreen.preventAutoHideAsync().catch(() => {});

export { ErrorBoundary } from 'expo-router';

function Shell() {
  const c = useTheme();
  const { ready, access, state } = useStore();

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(c.bg).catch(() => {});
  }, [c.bg]);

  const decided = ready && access !== 'unknown';
  useEffect(() => {
    if (decided) SplashScreen.hideAsync().catch(() => {});
  }, [decided]);

  if (!decided) return <View style={{ flex: 1, backgroundColor: c.bg }} />;

  const needsOnboarding = !state.onboarded || (access !== 'granted' && access !== 'limited');

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar style={c.scheme === 'dark' ? 'light' : 'dark'} />
      {needsOnboarding ? (
        <Onboarding />
      ) : (
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: 'slide_from_right' }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="swipe" options={{ gestureEnabled: false }} />
          <Stack.Screen name="results" options={{ animation: 'fade', gestureEnabled: false }} />
        </Stack>
      )}
      <CelebrationToast />
    </View>
  );
}

function Themed() {
  const { state } = useStore();
  return (
    <ThemeProvider preference={state.settings.theme}>
      <Shell />
    </ThemeProvider>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ SpaceGrotesk_600SemiBold, SpaceGrotesk_700Bold });
  if (!fontsLoaded && !fontError) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <StoreProvider>
          <Themed />
        </StoreProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
