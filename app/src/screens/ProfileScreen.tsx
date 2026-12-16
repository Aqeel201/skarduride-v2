import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Linking, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { googleSignOut } from '../auth/google';
import { CommissionCard } from '../components/Commission';
import { KeyboardAwareScrollView } from '../components/KeyboardAware';
import { Avatar } from '../components/Avatar';
import { Button, Card, Chip, Input, Row, SectionTitle, Segmented } from '../components/ui';
import { API_URL } from '../config';
import { mediaUri } from '../media/mediaUtils';
import { usePhotoEditor } from '../media/usePhotoEditor';
import type { ProfileStats } from '../types';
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
  const [stats, setStats] = useState<ProfileStats | null>(null);
  const [ecName, setEcName] = useState(user?.emergencyContact?.name ?? '');
  const [ecPhone, setEcPhone] = useState(user?.emergencyContact?.phone ?? '');
  const [ecSaving, setEcSaving] = useState(false);
  const avatar = usePhotoEditor('avatar');
  const vehiclePhoto = usePhotoEditor('vehicle');
  // Live: stats (completed rides on this app's side, km, rating) + account (KYC status, photo, name)
  // refresh when Profile comes into view or after a ride.
  const { refresh } = useAuth();
  useLive(() => api.meStats().then(setStats), { kind: 'list', keys: ['history', 'me'] });
  useLive(() => refresh(), { kind: 'list', keys: ['me'], initial: false });
  useEffect(() => { setName(user?.name ?? ''); }, [user?.name]);
  useEffect(() => { setEcName(user?.emergencyContact?.name ?? ''); setEcPhone(user?.emergencyContact?.phone ?? ''); }, [user?.emergencyContact?.name, user?.emergencyContact?.phone]);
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

  const saveEmergency = async (clear = false) => {
    setEcSaving(true);
    try {
      const r = await api.updateMe({ emergencyContact: clear ? null : { name: ecName.trim(), phone: ecPhone.trim() } });
      setUser(r.user); if (clear) { setEcName(''); setEcPhone(''); }
      Alert.alert(t('pr.saved'), t('pr.savedMsg'));
    } catch (e: any) { Alert.alert(t('pr.emergency'), e.message); }
    finally { setEcSaving(false); }
  };

  const deleteAccount = () => Alert.alert(t('pr.deleteTitle'), t('pr.deleteMsg'), [
    { text: t('common.cancel'), style: 'cancel' },
    { text: t('pr.deleteConfirm'), style: 'destructive', onPress: () => Alert.alert(t('pr.deleteTitle'), t('pr.deleteSure'), [
      { text: t('common.no'), style: 'cancel' },
      { text: t('pr.deleteConfirm'), style: 'destructive', onPress: async () => {
        try { await api.deleteAccount(); await unregisterPush(); await googleSignOut(); await signOut(); Alert.alert(t('pr.deleteAccount'), t('pr.deleted')); }
        catch (e: any) { Alert.alert(t('pr.deleteAccount'), e.message); }
      } },
    ]) },
  ]);

  const logout = () => Alert.alert(t('pr.logout'), t('pr.logoutMsg'), [
    { text: t('common.no'), style: 'cancel' },
    { text: t('pr.logout'), style: 'destructive', onPress: async () => { await unregisterPush(); await googleSignOut(); await signOut(); } },
  ]);

  const themeLabel: Record<ThemeMode, string> = { system: `📱 ${t('theme.system')}`, light: `☀️ ${t('theme.light')}`, dark: `🌙 ${t('theme.dark')}` };
  const vehicle = user.isCaptain && user.vehicle ? user.vehicle : null;

  return (
    <KeyboardAwareScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, paddingTop: insets.top + 16, paddingBottom: 40 }}>
      {/* Header: photo (tap to change), name, number */}
      <View style={styles.hero}>
        <Avatar name={user.name} uri={avatar.uri} size={92} onPress={avatar.open} busy={avatar.busy} badge="camera" testID="profile-avatar" />
        <View style={{ flex: 1 }}>
          <Text style={styles.name} numberOfLines={2}>{user.name}</Text>
          <Text style={styles.phone}>{user.phone}</Text>
          {user.email ? <Text style={styles.email} numberOfLines={1}>{user.email}</Text> : null}
          {IS_CAPTAIN_APP && user.kyc?.status === 'approved' ? <View style={{ marginTop: 6 }}><Chip text={t('pr.verified')} /></View> : null}
        </View>
      </View>
      {!avatar.hasPhoto ? (
        <Pressable onPress={avatar.open} style={styles.photoNudge} accessibilityRole="button">
          <Text style={styles.photoNudgeText}>📸  {t(IS_CAPTAIN_APP ? 'ph.hintCaptain' : 'ph.hintRider')}</Text>
          <Text style={styles.photoNudgeCta}>{t('ph.add')} ›</Text>
        </Pressable>
      ) : null}
      <Row style={styles.statsRow}>
        <View style={styles.stat}><Text style={styles.statValue}>★ {(stats?.rating ?? user.rating).toFixed(1)}</Text><Text style={styles.statLabel}>{(stats?.ratingCount ?? user.ratingCount) ? t('pr.ratings', { n: stats?.ratingCount ?? user.ratingCount }) : t('pr.stats.rating')}</Text></View>
        <View style={styles.statDivider} />
        <View style={styles.stat}><Text style={styles.statValue}>{stats == null ? '–' : IS_CAPTAIN_APP ? stats.tripsDriven : stats.ridesTaken}</Text><Text style={styles.statLabel}>{t(IS_CAPTAIN_APP ? 'pr.stats.trips' : 'pr.stats.rides')}</Text></View>
        {user.createdAt ? <><View style={styles.statDivider} /><View style={styles.stat}><Text style={styles.statValue}>{monthYear(user.createdAt)}</Text><Text style={styles.statLabel}>{t('pr.stats.since')}</Text></View></> : null}
      </Row>
      {stats && (IS_CAPTAIN_APP ? stats.kmDriven : stats.kmRidden) > 0 ? (
        <Text style={styles.kmLine}>🏔️  {t('pr.kmTravelled', { km: Math.round(IS_CAPTAIN_APP ? stats.kmDriven : stats.kmRidden).toLocaleString() })}</Text>
      ) : null}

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
        <Input label={t('pr.name')} value={name} onChangeText={setName} maxLength={60} autoCapitalize="words" />
        <Text style={styles.label}>{t('pr.phone')}</Text>
        <View style={styles.readonly}><Text style={styles.readonlyText}>🔒  {user.phone}</Text></View>
        <Text style={[styles.hint, { marginTop: 6, marginBottom: 14 }]}>{t('pr.phoneLocked')}</Text>
        <Button title={t('common.save')} onPress={save} loading={saving} disabled={name.trim().length < 2 || name.trim() === user.name} />
      </Card>

      <Card style={{ marginTop: 14 }}>
        <SectionTitle>🛟  {t('pr.emergency')}</SectionTitle>
        <Text style={[styles.hint, { marginTop: 0, marginBottom: 12 }]}>{t('pr.emergencyHint')}</Text>
        <Input label={t('pr.emergencyName')} value={ecName} onChangeText={setEcName} maxLength={40} autoCapitalize="words" />
        <Input label={t('pr.emergencyPhone')} value={ecPhone} onChangeText={setEcPhone} keyboardType="phone-pad" maxLength={16} placeholder="03XX XXXXXXX" />
        <Row style={{ gap: 10 }}>
          <Button title={t('common.save')} onPress={() => saveEmergency()} loading={ecSaving} style={{ flex: 1 }}
            disabled={ecPhone.replace(/\D/g, '').length < 10 || (ecPhone.trim() === (user.emergencyContact?.phone ?? '') && ecName.trim() === (user.emergencyContact?.name ?? ''))} />
          {user.emergencyContact ? <Button title={t('pr.emergencyRemove')} variant="outline" onPress={() => saveEmergency(true)} style={{ flex: 1 }} /> : null}
        </Row>
        <Row style={styles.sos}>
          <Text style={styles.sosText}>{t('pr.emergencyHelp')}</Text>
          <Pressable onPress={() => Linking.openURL('tel:1122')} style={styles.sosBtn} accessibilityRole="button"><Text style={styles.sosBtnText}>📞 {t('pr.call1122')}</Text></Pressable>
        </Row>
      </Card>

      {IS_CAPTAIN_APP && vehicle ? (
        <Card style={{ marginTop: 14 }}>
          <SectionTitle>{t('pr.myVehicle')}</SectionTitle>
          <Pressable onPress={vehiclePhoto.open} accessibilityRole="button" accessibilityLabel={t('pr.vehiclePhoto')} testID="vehicle-photo">
            {vehiclePhoto.uri ? (
              <View>
                <Image source={{ uri: mediaUri(vehiclePhoto.uri, API_URL) }} style={styles.vehImg} resizeMode="cover" />
                <View style={styles.vehBadge}><Text style={styles.vehBadgeText}>{vehiclePhoto.busy ? '…' : `📷  ${t('ph.change')}`}</Text></View>
              </View>
            ) : (
              <View style={styles.vehEmpty}>
                <Text style={{ fontSize: 40 }}>{VEHICLES[vehicle.type].icon}</Text>
                <Text style={styles.vehEmptyTitle}>{vehiclePhoto.busy ? '…' : `📷  ${t('pr.addVehiclePhoto')}`}</Text>
                <Text style={[styles.hint, { textAlign: 'center' }]}>{t('pr.vehiclePhotoHint')}</Text>
              </View>
            )}
          </Pressable>
          <Row style={{ gap: 12, marginTop: 14 }}>
            <Text style={{ fontSize: 30 }}>{VEHICLES[vehicle.type].icon}</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowStrong}>{[vehicle.color, vehicle.model].filter(Boolean).join(' ') || VEHICLES[vehicle.type].label}</Text>
              <Text style={styles.hint}>{VEHICLES[vehicle.type].label}</Text>
            </View>
            <View style={styles.plate}><Text style={styles.plateText}>{vehicle.plate}</Text></View>
          </Row>
          {user.kyc?.status === 'approved' || user.kyc?.status === 'pending' ? <Text style={styles.hint}>🔒  {t('pr.vehicleLocked')}</Text> : null}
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
      <Pressable onPress={deleteAccount} accessibilityRole="button" style={({ pressed }) => [styles.deleteBtn, pressed && { opacity: 0.6 }]} testID="delete-account">
        <Text style={styles.deleteText}>{t('pr.deleteAccount')}</Text>
      </Pressable>
      <Text style={styles.version}>{APP_NAME} v{CURRENT_VERSION} · {t('pr.madeIn')}</Text>
    </KeyboardAwareScrollView>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  hero: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  photoNudge: { marginTop: 14, padding: 12, borderRadius: radius.md, backgroundColor: colors.primarySoft, flexDirection: 'row', alignItems: 'center', gap: 10 },
  photoNudgeText: { flex: 1, fontSize: 13, color: colors.text, lineHeight: 18 },
  photoNudgeCta: { fontSize: 13, fontWeight: '800', color: colors.primary },
  kmLine: { fontSize: 13, color: colors.muted, textAlign: 'center', marginTop: 10, fontWeight: '600' },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted, marginBottom: 6 },
  readonly: { height: 52, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.border, paddingHorizontal: 14, justifyContent: 'center', backgroundColor: colors.segment },
  readonlyText: { fontSize: 16, color: colors.muted, fontWeight: '600' },
  sos: { marginTop: 14, padding: 10, borderRadius: radius.md, backgroundColor: colors.dangerSoft, gap: 10 },
  sosText: { flex: 1, fontSize: 12, fontWeight: '700', color: colors.danger, lineHeight: 17 },
  deleteBtn: { alignSelf: 'center', marginTop: 14, paddingVertical: 10, paddingHorizontal: 16 },
  deleteText: { color: colors.danger, fontSize: 14, fontWeight: '600', textDecorationLine: 'underline', opacity: 0.85 },
  sosBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 99, backgroundColor: colors.danger },
  sosBtnText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  vehImg: { width: '100%', aspectRatio: 4 / 3, borderRadius: radius.md, backgroundColor: colors.segment },
  vehBadge: { position: 'absolute', right: 10, bottom: 10, backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 99, paddingHorizontal: 12, paddingVertical: 6 },
  vehBadgeText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  vehEmpty: { aspectRatio: 16 / 9, borderRadius: radius.md, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.border, alignItems: 'center', justifyContent: 'center', padding: 16, backgroundColor: colors.bg },
  vehEmptyTitle: { fontSize: 15, fontWeight: '800', color: colors.primary, marginTop: 6 },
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
