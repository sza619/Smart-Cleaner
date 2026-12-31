import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

export type ThemePreference = 'system' | 'light' | 'dark';

export type Palette = {
  scheme: 'light' | 'dark';
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  borderStrong: string;
  text: string;
  textSec: string;
  muted: string;
  track: string;
  tabBar: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  onAccent: string;
  keep: string;
  keepSoft: string;
  keepBorder: string;
  keepText: string;
  del: string;
  delSoft: string;
  delBorder: string;
  delText: string;
  onDel: string;
  amber: string;
  amberSoft: string;
  amberBorder: string;
  amberText: string;
  blue: string;
  blueSoft: string;
  overlay: string;
  scrim: string;
  /** Chart series in fixed order (checked for color-blind separation on `surface`). */
  series: readonly [string, string, string, string, string];
};

export const dark: Palette = {
  scheme: 'dark',
  bg: '#0A0A10',
  surface: '#15151F',
  surfaceAlt: '#1E1E2B',
  border: '#22222F',
  borderStrong: '#2C2C40',
  text: '#F4F4F8',
  textSec: '#C9C9DA',
  muted: '#9A9AB0',
  track: '#26263A',
  tabBar: '#0E0E16',
  accent: '#8B6CFF',
  accentSoft: '#231C3D',
  accentText: '#B3A0FF',
  onAccent: '#0A0A10',
  keep: '#34D399',
  keepSoft: '#0F2A21',
  keepBorder: '#1D4A3A',
  keepText: '#8FE3C0',
  del: '#FF6B81',
  delSoft: '#2A1219',
  delBorder: '#4A2230',
  delText: '#FFB3C0',
  onDel: '#1A0A0E',
  amber: '#FFB547',
  amberSoft: '#241D10',
  amberBorder: '#4A3A1A',
  amberText: '#FFB547',
  blue: '#6CB6FF',
  blueSoft: '#13263D',
  overlay: 'rgba(10,10,16,0.82)',
  scrim: 'rgba(0,0,0,0.6)',
  series: ['#338CED', '#E76624', '#00A888', '#D28E05', '#E24D8B'],
};

export const light: Palette = {
  scheme: 'light',
  bg: '#F5F5FA',
  surface: '#FFFFFF',
  surfaceAlt: '#EEEEF5',
  border: '#E6E6EF',
  borderStrong: '#D8D8E4',
  text: '#14141C',
  textSec: '#3C3C4E',
  muted: '#66667A',
  track: '#E3E3EE',
  tabBar: '#FFFFFF',
  accent: '#6A4DF0',
  accentSoft: '#ECE8FF',
  accentText: '#5536D8',
  onAccent: '#FFFFFF',
  keep: '#12A375',
  keepSoft: '#E2F6EE',
  keepBorder: '#B9E8D5',
  keepText: '#0B7552',
  del: '#E5484D',
  delSoft: '#FDECEE',
  delBorder: '#F6C7CB',
  delText: '#B8282E',
  onDel: '#FFFFFF',
  amber: '#E89B1C',
  amberSoft: '#FFF4E0',
  amberBorder: '#F7DDAE',
  amberText: '#9A5B00',
  blue: '#1F6FD1',
  blueSoft: '#E3EEFC',
  overlay: 'rgba(20,20,28,0.72)',
  scrim: 'rgba(0,0,0,0.4)',
  series: ['#257DE0', '#F47230', '#00B894', '#F2A600', '#EE7FAC'],
};

export const fonts = {
  display: 'SpaceGrotesk_700Bold',
  displaySemi: 'SpaceGrotesk_600SemiBold',
};

export const radius = { sm: 12, md: 16, lg: 20, xl: 24, xxl: 30, pill: 999 };

const ThemeContext = createContext<Palette>(dark);

export function resolveScheme(pref: ThemePreference, system: string | null | undefined): 'light' | 'dark' {
  if (pref === 'light' || pref === 'dark') return pref;
  return system === 'light' ? 'light' : 'dark';
}

export function ThemeProvider({ preference, children }: { preference: ThemePreference; children: ReactNode }) {
  const system = useColorScheme();
  const palette = useMemo(
    () => (resolveScheme(preference, system) === 'light' ? light : dark),
    [preference, system]
  );
  return <ThemeContext.Provider value={palette}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Palette {
  return useContext(ThemeContext);
}
