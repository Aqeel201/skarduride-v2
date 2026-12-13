import { useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from '../components/KeyboardAware';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { googleSignOut } from '../auth/google';
import { CURRENT_VERSION, useUpdateCheck } from '../update/useUpdateCheck';
import { Button, Card, Input, Row } from '../components/ui';
import { DriverFeeCard } from '../components/DriverFee';
import { useAuth } from '../context/AuthContext';
import { LANGUAGES, useT } from '../i18n/LanguageContext';
import { colors, radius } from '../theme';
import { VEHICLES } from '../utils/format';

export default function ProfileScreen() {
  const { user, setUser, signOut } = useAuth();
  const insets = useSafeAreaInsets();
  const { t, lang, setLang } = useT();
  const [name, setName] = useState(user?.name ?? '');
  const [saving, setSaving] = useState(false);
  const { state: upd, check } = useUpdateCheck();
  if (!user) return null;

  const save = async () => {
    setSaving(true);
    try { setUser((await api.updateMe({ name: name.trim() })).user); Alert.alert(t('pr.saved'), t('pr.savedMsg')); }
    catch (e: any) { Alert.alert(t('pr.profile'), e.message); }
    finally { setSaving(false); }
  };

  const logout = () => Alert.alert(t('pr.logout'), t('pr.logoutMsg'), [
    { text: t('common.no'), style: 'cancel' },
    { text: t('pr.logout'), style: 'destructive', onPress: async () => { await googleSignOut(); await signOut(); } },
  ]);

  return (
    <KeyboardAwareScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, paddingTop: insets.top + 16, paddingBottom: 40 }}>
      <View style={styles.head}>
        <View style={styles.avatar}><Text style={styles.avatarText}>{user.name.charAt(0).toUpperCase()}</Text></View>
        <Text style={styles.name}>{user.name}</Text>
        <Text style={styles.phone}>{user.phone}</Text>
        {user.email ? <Text style={styles.email}>{user.email}</Text> : null}
        <Row style={{ gap: 8, marginTop: 8 }}>
          <Text style={styles.badge}>★ {user.rating.toFixed(1)}</Text>
          {user.isCaptain ? <Text style={styles.badge}>{VEHICLES[user.vehicle!.type].icon} Captain</Text> : null}
        </Row>
      </View>

      <Card style={{ marginTop: 20 }}>
        <Input label={t('pr.name')} value={name} onChangeText={setName} maxLength={60} />
        <Button title={t('common.save')} onPress={save} loading={saving} disabled={name.trim().length < 2 || name.trim() === user.name} />
      </Card>

      {user.isCaptain && user.vehicle ? (
        <Card style={{ marginTop: 14 }}>
          <Text style={styles.section}>{t('pr.myVehicle')}</Text>
          <Text style={styles.row}>{VEHICLES[user.vehicle.type].label} · {user.vehicle.color} {user.vehicle.model}</Text>
          <Text style={styles.row}>{t('pr.plate', { plate: user.vehicle.plate })}</Text>
        </Card>
      ) : null}

      {user.isCaptain && user.kyc?.status === 'approved' ? (
        <DriverFeeCard statusKey={`${user.fee?.status}|${user.fee?.paidUntil ?? ''}`} />
      ) : null}

      <Card style={{ marginTop: 14 }}>
        <Text style={styles.section}>{t('pr.language')}</Text>
        <Row style={styles.langRow}>
          {LANGUAGES.map(l => (
            <Pressable key={l.code} onPress={() => setLang(l.code)} style={[styles.lang, lang === l.code && styles.langActive]} accessibilityRole="radio" accessibilityState={{ selected: lang === l.code }}>
              <Text style={[styles.langText, lang === l.code && styles.langTextActive]}>{l.label}</Text>
            </Pressable>
          ))}
        </Row>
      </Card>

      <Card style={{ marginTop: 14 }}>
        <Text style={styles.section}>{t('pr.updates')}</Text>
        <Text style={styles.row}>{t('pr.currentVersion', { v: CURRENT_VERSION })}</Text>
        {upd.status === 'latest' ? <Text style={[styles.row, styles.ok]}>✓ {t('pr.upToDate')}</Text> : null}
        {upd.status === 'error' ? <Text style={[styles.row, styles.err]}>{t('pr.updateFailed')}</Text> : null}
        {upd.status === 'available' ? (
          <View style={styles.updBox}>
            <Text style={styles.updTitle}>{t('pr.updateAvailable', { v: upd.info.latestVersion })}</Text>
            <Text style={styles.updSub}>{t('pr.whatsNew')}</Text>
            {(lang === 'ur' && upd.info.notesUr?.length ? upd.info.notesUr : upd.info.notes).map((n, i) => (
              <Text key={i} style={styles.row}>• {n}</Text>
            ))}
            <Button title={t('pr.download')} style={{ marginTop: 12 }} onPress={() => Linking.openURL(upd.info.apkUrl)} />
            <Text style={styles.hint}>{t('pr.installHint')}</Text>
          </View>
        ) : (
          <Button title={t('pr.checkUpdates')} variant="outline" style={{ marginTop: 12, height: 46 }} loading={upd.status === 'checking'} onPress={check} />
        )}
      </Card>

      <Card style={{ marginTop: 14 }}>
        <Text style={styles.section}>{t('pr.help')}</Text>
        <Text style={styles.row}>{t('pr.helpText')}</Text>
        <Button title={t('pr.support')} variant="outline" style={{ marginTop: 12, height: 46 }} onPress={() => Linking.openURL('mailto:aqeelah633@gmail.com?subject=SkarduRide%20support')} />
      </Card>

      <Button title={t('pr.logout')} variant="danger" onPress={logout} style={{ marginTop: 20 }} />
      <Text style={styles.version}>SkarduRide v{CURRENT_VERSION} · {t('pr.madeIn')}</Text>
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  head: { alignItems: 'center' },
  avatar: { width: 84, height: 84, borderRadius: 42, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontSize: 36, fontWeight: '800' },
  name: { fontSize: 24, fontWeight: '800', color: colors.text, marginTop: 12 },
  phone: { fontSize: 15, color: colors.muted, marginTop: 2 },
  badge: { backgroundColor: '#fff', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 99, fontWeight: '700', color: colors.text, overflow: 'hidden' },
  section: { fontSize: 13, fontWeight: '800', color: colors.muted, letterSpacing: 0.6, textTransform: 'uppercase', marginBottom: 8 },
  row: { fontSize: 15, color: colors.text, marginTop: 4, lineHeight: 21 },
  langRow: { backgroundColor: '#E9ECEF', borderRadius: radius.md, padding: 4 },
  lang: { flex: 1, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm },
  langActive: { backgroundColor: '#fff' },
  langText: { fontWeight: '700', color: colors.muted },
  langTextActive: { color: colors.primary },
  email: { fontSize: 13, color: colors.muted, marginTop: 2 },
  ok: { color: colors.primary, fontWeight: '700' },
  err: { color: colors.danger },
  updBox: { marginTop: 10, padding: 12, borderRadius: radius.md, backgroundColor: '#EAF6F2' },
  updTitle: { fontSize: 16, fontWeight: '800', color: colors.primary },
  updSub: { fontSize: 12, fontWeight: '800', color: colors.muted, marginTop: 8, textTransform: 'uppercase', letterSpacing: 0.5 },
  hint: { fontSize: 12, color: colors.muted, marginTop: 8, lineHeight: 17 },
  version: { textAlign: 'center', color: colors.muted, fontSize: 12, marginTop: 20 },
});
