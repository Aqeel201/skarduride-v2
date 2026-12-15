// Theme: Light / Dark palettes + a provider that follows the user's choice (Light, Dark or System).
// Components read colours with useTheme() and build styles with makeStyles(), so every screen
// re-styles itself instantly when the theme changes.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Appearance, StyleSheet, useColorScheme } from 'react-native';

export const lightColors = {
  primary: '#0E7C66',
  primaryDark: '#095C4C',
  primarySoft: '#E3F4EF',
  onPrimary: '#FFFFFF',
  accent: '#F5A524',
  accentSoft: '#FFF4DF',
  bg: '#F4F6F8',
  card: '#FFFFFF',
  elevated: '#FFFFFF',
  text: '#11181C',
  muted: '#687076',
  subtle: '#9BA1A6',
  border: '#E4E7EB',
  segment: '#E9ECEF',
  segmentActive: '#FFFFFF',
  input: '#FFFFFF',
  danger: '#E5484D',
  dangerSoft: '#FDECEC',
  success: '#30A46C',
  successSoft: '#E6F6EC',
  warning: '#B26B00',
  warningSoft: '#FFF7E6',
  warningBorder: '#F5C46B',
  info: '#3E63DD',
  dark: '#0B1F1A',
  starOff: '#D7DBDF',
  track: '#C1C8CD',
  mapBg: '#E8ECE9',
  shadow: '#0B1F1A',
};
export type Palette = typeof lightColors;

export const darkColors: Palette = {
  primary: '#2BB594',
  primaryDark: '#1F8F74',
  primarySoft: '#123B32',
  onPrimary: '#04140F',
  accent: '#F7B23B',
  accentSoft: '#3A2C10',
  bg: '#0B1210',
  card: '#151D1B',
  elevated: '#1B2522',
  text: '#ECF2F0',
  muted: '#9AA8A3',
  subtle: '#6E7C77',
  border: '#26322E',
  segment: '#1E2926',
  segmentActive: '#2A3733',
  input: '#111917',
  danger: '#FF6B6F',
  dangerSoft: '#3A1A1C',
  success: '#4CC38A',
  successSoft: '#13301F',
  warning: '#F7B23B',
  warningSoft: '#33270F',
  warningBorder: '#6B5220',
  info: '#7B9BFF',
  dark: '#05100D',
  starOff: '#3A4642',
  track: '#3A4642',
  mapBg: '#1A1F1E',
  shadow: '#000000',
};

export const radius = { sm: 10, md: 14, lg: 20, xl: 28 };
export const space = (n: number) => n * 4;
export const shadowFor = (c: Palette, dark: boolean) => ({
  shadowColor: c.shadow,
  shadowOpacity: dark ? 0.35 : 0.08,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 4 },
  elevation: dark ? 2 : 4,
});

export type ThemeMode = 'system' | 'light' | 'dark';
export const THEME_MODES: ThemeMode[] = ['system', 'light', 'dark'];
const THEME_KEY = 'skarduride.theme';

type ThemeState = {
  mode: ThemeMode;              // what the user picked
  scheme: 'light' | 'dark';     // what is actually shown
  isDark: boolean;
  colors: Palette;
  shadow: ReturnType<typeof shadowFor>;
  setMode: (m: ThemeMode) => void;
};

const fallback: ThemeState = { mode: 'system', scheme: 'light', isDark: false, colors: lightColors, shadow: shadowFor(lightColors, false), setMode: () => {} };
const ThemeContext = createContext<ThemeState>(fallback);

export function ThemeProvider({ children, initialMode }: { children: ReactNode; initialMode?: ThemeMode }) {
  const system = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>(initialMode ?? 'system');

  useEffect(() => {
    if (initialMode) return;
    AsyncStorage.getItem(THEME_KEY).then(v => { if (v === 'light' || v === 'dark' || v === 'system') setModeState(v); }).catch(() => {});
  }, [initialMode]);

  const setMode = useCallback((m: ThemeMode) => {
    setModeState(m);
    AsyncStorage.setItem(THEME_KEY, m).catch(() => {});
  }, []);

  const value = useMemo<ThemeState>(() => {
    const scheme = mode === 'system' ? (system === 'dark' ? 'dark' : 'light') : mode;
    const isDark = scheme === 'dark';
    const colors = isDark ? darkColors : lightColors;
    return { mode, scheme, isDark, colors, shadow: shadowFor(colors, isDark), setMode };
  }, [mode, system, setMode]);

  return createElement(ThemeContext.Provider, { value }, children);
}

export const useTheme = () => useContext(ThemeContext);

/**
 * Build theme-aware styles once per palette:
 *   const useStyles = makeStyles((c, shadow) => ({ box: { backgroundColor: c.card, ...shadow } }));
 *   function Screen() { const styles = useStyles(); ... }
 */
type Styles = Parameters<typeof StyleSheet.create>[0];
export function makeStyles<S extends Styles>(factory: (c: Palette, shadow: ReturnType<typeof shadowFor>) => S & Styles) {
  const cache = new Map<Palette, Readonly<S>>();
  return function useStyles(): Readonly<S> {
    const { colors, shadow } = useTheme();
    let s = cache.get(colors);
    if (!s) { s = StyleSheet.create<S>(factory(colors, shadow)); cache.set(colors, s); }
    return s;
  };
}

/** Current system scheme outside React (rarely needed). */
export const systemScheme = () => Appearance.getColorScheme() ?? 'light';
