import { useEffect, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import CaptainScreen from '../screens/CaptainScreen';
import HistoryScreen from '../screens/HistoryScreen';
import PassengerScreen from '../screens/PassengerScreen';
import ProfileScreen from '../screens/ProfileScreen';
import { useT } from '../i18n/LanguageContext';
import { colors } from '../theme';

const TABS = [
  { key: 'ride', label: 'tab.ride', icon: '🚕', Screen: PassengerScreen },
  { key: 'captain', label: 'tab.captain', icon: '🧑‍✈️', Screen: CaptainScreen },
  { key: 'history', label: 'tab.history', icon: '🧾', Screen: HistoryScreen },
  { key: 'profile', label: 'tab.profile', icon: '👤', Screen: ProfileScreen },
] as const;
type TabKey = (typeof TABS)[number]['key'];

export default function MainTabs() {
  const insets = useSafeAreaInsets();
  const { t: tr } = useT();
  const [tab, setTab] = useState<TabKey>('ride');
  // Visited tabs stay mounted so the map and polling state survive tab switches.
  const [mounted, setMounted] = useState<TabKey[]>(['ride']);

  const open = (k: TabKey) => { setTab(k); setMounted(m => (m.includes(k) ? m : [...m, k])); };

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (tab !== 'ride') { setTab('ride'); return true; }
      return false;
    });
    return () => sub.remove();
  }, [tab]);

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }}>
        {TABS.filter(t => mounted.includes(t.key)).map(({ key, Screen }) => (
          <View key={key} style={[StyleSheet.absoluteFill, tab !== key && styles.hidden]} pointerEvents={tab === key ? 'auto' : 'none'}>
            <Screen />
          </View>
        ))}
      </View>
      <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
        {TABS.map(t => {
          const active = t.key === tab;
          return (
            <Pressable key={t.key} style={styles.item} onPress={() => open(t.key)} accessibilityRole="tab" accessibilityState={{ selected: active }}>
              <View style={[styles.iconWrap, active && styles.iconActive]}><Text style={styles.icon}>{t.icon}</Text></View>
              <Text style={[styles.label, active && styles.labelActive]}>{tr(t.label)}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { opacity: 0, zIndex: -1 },
  bar: { flexDirection: 'row', backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8 },
  item: { flex: 1, alignItems: 'center' },
  iconWrap: { width: 52, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  iconActive: { backgroundColor: colors.primarySoft },
  icon: { fontSize: 18 },
  label: { fontSize: 12, fontWeight: '600', color: colors.muted, marginTop: 2 },
  labelActive: { color: colors.primary, fontWeight: '800' },
});
