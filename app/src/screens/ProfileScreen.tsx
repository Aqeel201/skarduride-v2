import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Platform, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { googleSignOut } from '../auth/google';
import { CommissionCard } from '../components/Commission';
import { KeyboardAwareScrollView } from '../components/KeyboardAware';
import { Button, Card, Input, Row, SectionTitle, Segmented } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useLive } from '../live/useLive';
import { LANGUAGES, useT } from '../i18n/LanguageContext';
import { unregisterPush } from '../notifications/push';
import { usePush } from '../notifications/usePush';
import { makeStyles, radius, THEME_MODES, useTheme, type ThemeMode } from '../theme';
import { CURRENT_VERSION, useUpdateCheck } from '../update/useUpdateCheck';
import { VEHICLES } from '../utils/format';
import { APP_NAME, IS_CAPTAIN_APP, RELEASES_URL } from '../variant';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthYear = (iso?: string) => { if (!iso) return ''; const d = new Date(iso); return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };

export default function ProfileScreen() {
  const styles = useStyles();
  const { colors, mode, setMode } = useTheme();
  const { user, setUser, signOut } = useAuth();
  const insets = useSafeAreaInsets();
  const { t, lang, setLang } = useT();
  const [name, setName] = useState(user?.name ?? '');
  const [saving, setSaving] = useState(false);
  const { state: upd, check } = useUpdateCheck();
  const push = usePush();
  const [otherAppUrl, setOtherAppUrl] = useState(RELEASES_URL);
  const [trips, setTrips] = useState<number | null>(null);
  // Completed trips on this app's side (rider: rides taken, captain: trips driven).
  // Live: trip count + account (KYC status, rating, name) refresh when Profile comes into view or after a ride.
  const { refresh } = useAuth();
  useLive(() => api.history(IS_CAPTAIN_APP ? 'captain' : 'passenger').then(r => setTrips(r.rides.filter(x => x.status === 'completed').length)), { kind: 'list', keys: ['history'] });
  useLive(() => refresh(), { kind: 'list', keys: ['me'], initial: false });
  useEffect(() => { setName(user?.name ?? ''); }, [user?.name]);
  // Link to the other app's latest APK (falls back to the releases page).
  useEffect(() => {
    api.appVersion(IS_CAPTAIN_APP ? 'customer' : 'captain').then(v => v.apkUrl && setOtherAppUrl(v.apkUrl)).catch(() => {});
  }, []);
  if (!user) return null;

  const save = async () => {
    setSaving(true);
    try { setUser((await api.updateMe({ name: name.trim() })).user); Alert.alert(t('pr.saved'), t('pr.savedMsg')); }
    catch (e: any) { Alert.alert(t('pr.profile'), e.message); }
    finally { setSaving(false); }
  };

  const logout = () => Alert.alert(t('pr.logout'), t('pr.logoutMsg'), [
    { text: t('common.no'), style: 'cancel' },
    { text: t('pr.logout'), style: 'destructive', onPress: async () => { await unregisterPush(); await googleSignOut(); await signOut(); } },
  ]);

  const themeLabel: Record<ThemeMode, string> = { system: `📱 ${t('theme.system')}`, light: `☀️ ${t('theme.light')}`, dark: `🌙 ${t('theme.dark')}` };
  const vehicle = user.isCaptain && user.vehicle ? user.vehicle : null;

  return (
    <KeyboardAwareScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, paddingTop: insets.top + 16, paddingBottom: 40 }}>
      {/* Header */}
      <View style={styles.hero}>
        <View style={styles.avatar}><Text style={styles.avatarText}>{user.name.charAt(0).toUpperCase()}</Text></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.name} numberOfLines={1}>{user.name}</Text>
          <Text style={styles.phone}>{user.phone}</Text>
          {user.email ? <Text style={styles.email} numberOfLines={1}>{user.email}</Text> : null}
        </View>
      </View>
      <Row style={styles.statsRow}>
        <View style={styles.stat}><Text style={styles.statValue}>★ {user.rating.toFixed(1)}</Text><Text style={styles.statLabel}>{t('pr.stats.rating')}</Text></View>
        <View style={styles.statDivider} />
        <View style={styles.stat}><Text style={styles.statValue}>{trips == null ? '–' : trips >= 50 ? '50+' : trips}</Text><Text style={styles.statLabel}>{t('pr.stats.rides')}</Text></View>
        {user.createdAt ? <><View style={styles.statDivider} /><View style={styles.stat}><Text style={styles.statValue}>{monthYear(user.createdAt)}</Text><Text style={styles.statLabel}>{t('pr.stats.since')}</Text></View></> : null}
      </Row>

      {/* Rider app: invite to drive / tell captains where driving went */}
      {!IS_CAPTAIN_APP ? (
        <Card style={[styles.promo, user.isCaptain && styles.promoStrong]}>
          <Text style={styles.promoTitle}>🧑‍✈️  {user.isCaptain ? t('pr.captainMoved') : t('pr.captainApp')}</Text>
          <Text style={styles.promoSub}>{user.isCaptain ? t('pr.captainMovedSub') : t('pr.captainAppSub')}</Text>
          <Button title={t('pr.captainAppBtn')} variant={user.isCaptain ? 'accent' : 'outline'} style={{ marginTop: 12, height: 46 }} onPress={() => Linking.openURL(otherAppUrl)} />
        </Card>
      ) : null}

      <Card style={{ marginTop: 14 }}>
        <SectionTitle>{t('pr.editProfile')}</SectionTitle>
        <Input label={t('pr.name')} value={name} onChangeText={setName} maxLength={60} />
        <Button title={t('common.save')} onPress={save} loading={saving} disabled={name.trim().length < 2 || name.trim() === user.name} />
      </Card>

      {IS_CAPTAIN_APP && vehicle ? (
        <Card style={{ marginTop: 14 }}>
          <SectionTitle>{t('pr.myVehicle')}</SectionTitle>
          <Row style={{ gap: 12 }}>
            <Text style={{ fontSize: 34 }}>{VEHICLES[vehicle.type].icon}</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.row}>{VEHICLES[vehicle.type].label} · {vehicle.color} {vehicle.model}</Text>
              <View style={styles.plate}><Text style={styles.plateText}>{vehicle.plate}</Text></View>
            </View>
          </Row>
        </Card>
      ) : null}

      {IS_CAPTAIN_APP && user.isCaptain && user.kyc?.status === 'approved' ? <CommissionCard /> : null}

      <Card style={{ marginTop: 14 }}>
        <SectionTitle>{t('pr.theme')}</SectionTitle>
        <Segmented options={THEME_MODES.map(m => ({ value: m, label: themeLabel[m] }))} value={mode} onChange={setMode} />
        <Text style={styles.hint}>{t('pr.themeHint')}</Text>
        <SectionTitle style={{ marginTop: 18 }}>{t('pr.language')}</SectionTitle>
        <Segmented options={LANGUAGES.map(l => ({ value: l.code, label: l.label }))} value={lang} onChange={setLang} />
      </Card>

      <Card style={{ marginTop: 14 }}>
        <SectionTitle>{t('pr.notifications')}</SectionTitle>
        <Row style={{ justifyContent: 'space-between', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowStrong}>{t(IS_CAPTAIN_APP ? 'pr.notifTitleCaptain' : 'pr.notifTitleRider')}</Text>
            <Text style={styles.hint}>{t(IS_CAPTAIN_APP ? 'pr.notifSubCaptain' : 'pr.notifSubRider')}</Text>
          </View>
          <Switch
            value={push.enabled}
            onValueChange={v => { push.setEnabled(v); }}
            trackColor={{ false: colors.border, true: colors.primary }}
            thumbColor={Platform.OS === 'android' ? colors.card : undefined}
            accessibilityLabel={t('pr.notifications')}
          />
        </Row>
        <Row style={{ marginTop: 10, gap: 8 }}>
          {push.status === 'checking' ? <ActivityIndicator size="small" color={colors.muted} /> : null}
          <Text style={[styles.hint, { marginTop: 0, flex: 1 }, push.status === 'registered' && styles.ok, push.status === 'denied' && styles.err]}>
            {t(`pr.notif.${push.status}` as any)}
          </Text>
        </Row>
        {push.status === 'denied' ? (
          <Button title={t('pr.notifOpenSettings')} variant="outline" style={{ marginTop: 10, height: 44 }} onPress={() => Linking.openSettings()} />
        ) : null}
      </Card>

      <Card style={{ marginTop: 14 }}>
        <SectionTitle>{t('pr.updates')}</SectionTitle>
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

      {IS_CAPTAIN_APP ? (
        <Card style={{ marginTop: 14 }}>
          <SectionTitle>{t('pr.riderApp')}</SectionTitle>
          <Text style={styles.row}>{t('pr.riderAppSub')}</Text>
          <Button title={t('pr.riderAppBtn')} variant="outline" style={{ marginTop: 12, height: 46 }} onPress={() => Linking.openURL(otherAppUrl)} />
        </Card>
      ) : null}

      <Card style={{ marginTop: 14 }}>
        <SectionTitle>{t('pr.help')}</SectionTitle>
        <Text style={styles.row}>{t('pr.helpText')}</Text>
        <Button title={t('pr.support')} variant="outline" style={{ marginTop: 12, height: 46 }} onPress={() => Linking.openURL('mailto:aqeelah633@gmail.com?subject=SkarduRide%20support')} />
      </Card>

      <Button title={t('pr.logout')} variant="danger" onPress={logout} style={{ marginTop: 20 }} />
      <Text style={styles.version}>{APP_NAME} v{CURRENT_VERSION} · {t('pr.madeIn')}</Text>
    </KeyboardAwareScrollView>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  hero: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  avatar: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', ...shadow },
  avatarText: { color: colors.onPrimary, fontSize: 30, fontWeight: '800' },
  name: { fontSize: 24, fontWeight: '800', color: colors.text },
  phone: { fontSize: 15, color: colors.muted, marginTop: 2 },
  email: { fontSize: 13, color: colors.muted, marginTop: 1 },
  statsRow: { marginTop: 16, backgroundColor: colors.card, borderRadius: radius.lg, paddingVertical: 12, borderWidth: 1, borderColor: colors.border },
  stat: { flex: 1, alignItems: 'center' },
  statValue: { fontSize: 16, fontWeight: '800', color: colors.text },
  statLabel: { fontSize: 12, color: colors.muted, marginTop: 2 },
  statDivider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: colors.border },
  promo: { marginTop: 14, backgroundColor: colors.primarySoft, borderColor: colors.primarySoft },
  promoStrong: { backgroundColor: colors.accentSoft, borderColor: colors.warningBorder },
  promoTitle: { fontSize: 16, fontWeight: '800', color: colors.text },
  promoSub: { fontSize: 14, color: colors.muted, marginTop: 6, lineHeight: 20 },
  row: { fontSize: 15, color: colors.text, marginTop: 4, lineHeight: 21 },
  rowStrong: { fontSize: 15, color: colors.text, fontWeight: '700' },
  plate: { alignSelf: 'flex-start', marginTop: 6, backgroundColor: colors.bg, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5, borderWidth: 1, borderColor: colors.border },
  plateText: { fontWeight: '800', letterSpacing: 1, color: colors.text },
  ok: { color: colors.primary, fontWeight: '700' },
  err: { color: colors.danger },
  updBox: { marginTop: 10, padding: 12, borderRadius: radius.md, backgroundColor: colors.primarySoft },
  updTitle: { fontSize: 16, fontWeight: '800', color: colors.primary },
  updSub: { fontSize: 12, fontWeight: '800', color: colors.muted, marginTop: 8, textTransform: 'uppercase', letterSpacing: 0.5 },
  hint: { fontSize: 12, color: colors.muted, marginTop: 8, lineHeight: 17 },
  version: { textAlign: 'center', color: colors.muted, fontSize: 12, marginTop: 20 },
}));
