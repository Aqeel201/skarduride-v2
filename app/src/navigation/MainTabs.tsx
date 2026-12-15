// Bottom tabs. The rider app and the Captain app show different tabs from the same codebase.
import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import CaptainScreen from '../screens/CaptainScreen';
import HistoryScreen from '../screens/HistoryScreen';
import PassengerScreen from '../screens/PassengerScreen';
import ProfileScreen from '../screens/ProfileScreen';
import { useT } from '../i18n/LanguageContext';
import type { StringKey } from '../i18n/strings';
import { makeStyles } from '../theme';
import { IS_CAPTAIN_APP } from '../variant';
import { liveBus } from '../live/policy';
import { ScreenFocusContext } from '../live/useLive';

type Tab = { key: string; label: StringKey; icon: string; Screen: ComponentType };
const CUSTOMER_TABS: Tab[] = [
  { key: 'ride', label: 'tab.ride', icon: '🚕', Screen: PassengerScreen },
  { key: 'history', label: 'tab.history', icon: '🧾', Screen: HistoryScreen },
  { key: 'profile', label: 'tab.profile', icon: '👤', Screen: ProfileScreen },
];
const CAPTAIN_TABS: Tab[] = [
  { key: 'drive', label: 'tab.drive', icon: '🧑‍✈️', Screen: CaptainScreen },
  { key: 'history', label: 'tab.history', icon: '🧾', Screen: HistoryScreen },
  { key: 'profile', label: 'tab.profile', icon: '👤', Screen: ProfileScreen },
];

export default function MainTabs() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { t: tr } = useT();
  const tabs = useMemo(() => (IS_CAPTAIN_APP ? CAPTAIN_TABS : CUSTOMER_TABS), []);
  const home = tabs[0].key;
  const [tab, setTab] = useState(home);
  // Visited tabs stay mounted so the map and polling state survive tab switches.
  const [mounted, setMounted] = useState<string[]>([home]);

  // Tapping a tab brings it into view (it refetches itself, see useLive); tapping the tab you are on reloads it now.
  const open = (k: string) => { if (k === tab) liveBus.invalidate(); setTab(k); setMounted(m => (m.includes(k) ? m : [...m, k])); };

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (tab !== home) { setTab(home); return true; }
      return false;
    });
    return () => sub.remove();
  }, [tab, home]);

  return (
    <View style={styles.root}>
      <View style={{ flex: 1 }}>
        {tabs.filter(t => mounted.includes(t.key)).map(({ key, Screen }) => (
          <View key={key} style={[StyleSheet.absoluteFill, tab !== key && styles.hidden]} pointerEvents={tab === key ? 'auto' : 'none'}>
            <ScreenFocusContext.Provider value={tab === key}><Screen /></ScreenFocusContext.Provider>
          </View>
        ))}
      </View>
      <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
        {tabs.map(t => {
          const active = t.key === tab;
          return (
            <Pressable key={t.key} style={styles.item} onPress={() => open(t.key)} accessibilityRole="tab" accessibilityState={{ selected: active }} accessibilityLabel={tr(t.label)}>
              <View style={[styles.iconWrap, active && styles.iconActive]}><Text style={styles.icon}>{t.icon}</Text></View>
              <Text style={[styles.label, active && styles.labelActive]}>{tr(t.label)}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const useStyles = makeStyles(colors => ({
  root: { flex: 1, backgroundColor: colors.bg },
  hidden: { opacity: 0, zIndex: -1 },
  bar: { flexDirection: 'row', backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8 },
  item: { flex: 1, alignItems: 'center' },
  iconWrap: { width: 56, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  iconActive: { backgroundColor: colors.primarySoft },
  icon: { fontSize: 18 },
  label: { fontSize: 12, fontWeight: '600', color: colors.muted, marginTop: 2 },
  labelActive: { color: colors.primary, fontWeight: '800' },
}));
