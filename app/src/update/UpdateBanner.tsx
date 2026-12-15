// Checks once per app launch (Android) and shows a dismissible banner when a newer APK exists.
import { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from '../i18n/LanguageContext';
import { makeStyles, radius, useTheme } from '../theme';
import type { AppVersion } from '../types';
import { updatesSupported, useUpdateCheck } from './useUpdateCheck';

export default function UpdateBanner() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const { check } = useUpdateCheck();
  const [info, setInfo] = useState<AppVersion | null>(null);

  useEffect(() => {
    if (!updatesSupported) return;
    const timer = setTimeout(() => { check().then(s => { if (s.status === 'available') setInfo(s.info); }); }, 2500);
    return () => clearTimeout(timer);
  }, [check]);

  if (!info) return null;
  return (
    <View style={[styles.wrap, { top: insets.top + 8 }]} pointerEvents="box-none">
      <View style={styles.banner}>
        <Text style={styles.text} numberOfLines={2}>⬆️  {t('upd.banner', { v: info.latestVersion })}</Text>
        <Pressable onPress={() => Linking.openURL(info.apkUrl)} style={styles.btn} hitSlop={6}>
          <Text style={styles.btnText}>{t('upd.view')}</Text>
        </Pressable>
        <Pressable onPress={() => setInfo(null)} hitSlop={10} accessibilityLabel={t('upd.later')}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  wrap: { position: 'absolute', left: 12, right: 12, zIndex: 50 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.dark, borderRadius: radius.md, paddingVertical: 10, paddingHorizontal: 14, elevation: 6, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
  text: { flex: 1, color: '#fff', fontWeight: '700', fontSize: 14 },
  btn: { backgroundColor: colors.accent, borderRadius: radius.sm, paddingHorizontal: 12, paddingVertical: 6 },
  btnText: { color: colors.dark, fontWeight: '800' },
  close: { color: '#A7C4BC', fontSize: 16, fontWeight: '800', paddingHorizontal: 2 },
}));
