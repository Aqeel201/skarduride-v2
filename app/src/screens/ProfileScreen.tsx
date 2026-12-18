import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Image, Linking, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { googleSignOut } from '../auth/google';
import { CommissionCard } from '../components/Commission';
import { KeyboardAwareScrollView } from '../components/KeyboardAware';
import { Avatar } from '../components/Avatar';
import { Button, Card, Chip, Input, Row, Segmented } from '../components/ui';
import { API_URL, SUPPORT_EMAIL, supportMailto } from '../config';
import { mediaUri } from '../media/mediaUtils';
import { usePhotoEditor } from '../media/usePhotoEditor';
import type { ProfileStats } from '../types';
import { useAuth } from '../context/AuthContext';
import { useLive } from '../live/useLive';
import { LANGUAGES, useT } from '../i18n/LanguageContext';
import { unregisterPush } from '../notifications/push';
import { usePush } from '../notifications/usePush';
import { makeStyles, radius, THEME_MODES, useTheme, type ThemeMode } from '../theme';
import { ApkUpdatePanel } from '../update/ApkUpdatePanel';
import { CURRENT_VERSION, useUpdateCheck } from '../update/useUpdateCheck';
import { VEHICLES } from '../utils/format';
import { APP_NAME, IS_AMAZON, IS_CAPTAIN_APP, RELEASES_URL } from '../variant';
import { showAlert } from '../dialog/Dialog';
import { HelpGuide } from '../help/HelpGuide';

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
  const [guideOpen, setGuideOpen] = useState(false); // 18 Dec 2026: How-to-use guide
  const [open, setOpen] = useState<string | null>(null); // the settings row that is open (one at a time)
  // Live: stats (completed rides on this app's side, km, rating) + account (KYC status, photo, name)
  // refresh when Profile comes into view or after a ride.
  const { refresh } = useAuth();
  useLive(() => api.meStats().then(setStats), { kind: 'list', keys: ['history', 'me'] });
  useLive(() => refresh(), { kind: 'list', keys: ['me'], initial: false });
  useEffect(() => { setName(user?.name ?? ''); }, [user?.name]);
  useEffect(() => { setEcName(user?.emergencyContact?.name ?? ''); setEcPhone(user?.emergencyContact?.phone ?? ''); }, [user?.emergencyContact?.name, user?.emergencyContact?.phone]);
  // Link to the other app's latest APK (falls back to the releases page).
  useEffect(() => {
    if (IS_AMAZON) return; // Amazon build: no APK download links
    api.appVersion(IS_CAPTAIN_APP ? 'customer' : 'captain').then(v => v.apkUrl && setOtherAppUrl(v.apkUrl)).catch(() => {});
  }, []);
  if (!user) return null;

  const save = async () => {
    setSaving(true);
    try { setUser((await api.updateMe({ name: name.trim() })).user); showAlert(t('pr.saved'), t('pr.savedMsg')); }
    catch (e: any) { showAlert(t('pr.profile'), e.message); }
    finally { setSaving(false); }
  };

  const saveEmergency = async (clear = false) => {
    setEcSaving(true);
    try {
      const r = await api.updateMe({ emergencyContact: clear ? null : { name: ecName.trim(), phone: ecPhone.trim() } });
      setUser(r.user); if (clear) { setEcName(''); setEcPhone(''); }
      showAlert(t('pr.saved'), t('pr.savedMsg'));
    } catch (e: any) { showAlert(t('pr.emergency'), e.message); }
    finally { setEcSaving(false); }
  };

  const deleteAccount = () => showAlert(t('pr.deleteTitle'), t('pr.deleteMsg'), [
    { text: t('common.cancel'), style: 'cancel' },
    { text: t('pr.deleteConfirm'), style: 'destructive', onPress: () => showAlert(t('pr.deleteTitle'), t('pr.deleteSure'), [
      { text: t('common.no'), style: 'cancel' },
      { text: t('pr.deleteConfirm'), style: 'destructive', onPress: async () => {
        try { await api.deleteAccount(); await unregisterPush(); await googleSignOut(); await signOut(); showAlert(t('pr.deleteAccount'), t('pr.deleted')); }
        catch (e: any) { showAlert(t('pr.deleteAccount'), e.message); }
      } },
    ], { icon: '🛑' }) },
  ], { icon: '🗑️' });

  const logout = () => showAlert(t('pr.logout'), t('pr.logoutMsg'), [
    { text: t('common.no'), style: 'cancel' },
    { text: t('pr.logout'), style: 'destructive', onPress: async () => { await unregisterPush(); await googleSignOut(); await signOut(); } },
  ], { icon: '👋' });

  const themeLabel: Record<ThemeMode, string> = { system: `📱 ${t('theme.system')}`, light: `☀️ ${t('theme.light')}`, dark: `🌙 ${t('theme.dark')}` };
  const vehicle = user.isCaptain && user.vehicle ? user.vehicle : null;
  // Dec 2026: the rider app shows the rating captains gave this rider; the Captain app the rating riders gave as a captain.
  // Falls back to the old single number on a server without rider ratings.
  const riderSide = !IS_CAPTAIN_APP && (stats?.riderRating != null || user.riderRating != null);
  const myRating = riderSide ? (stats?.riderRating ?? user.riderRating ?? 5) : (stats?.rating ?? user.rating);
  const myRatingCount = riderSide ? (stats?.riderRatingCount ?? user.riderRatingCount ?? 0) : (stats?.ratingCount ?? user.ratingCount);

  const vehicleText = vehicle ? ([vehicle.color, vehicle.model].filter(Boolean).join(' ') || VEHICLES[vehicle.type].label) : '';
  const langLabel = LANGUAGES.find(l => l.code === lang)?.label ?? lang;
  const toggle = (k: string) => setOpen(o => (o === k ? null : k));
  const ecValue = user.emergencyContact ? (user.emergencyContact.name || user.emergencyContact.phone) : t('set.notSet');
  const updValue = upd.status === 'available' ? `🆕 ${upd.info.latestVersion}` : upd.status === 'latest' ? '✓' : upd.status === 'checking' ? '…' : '';

  return (
    <KeyboardAwareScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, paddingTop: insets.top + 16, paddingBottom: 40 }}>
      {/* Header card: photo (tap to change), name, number, stats */}
      <Card style={styles.heroCard}>
        <View style={styles.hero}>
          <Avatar name={user.name} uri={avatar.uri} size={76} onPress={avatar.open} busy={avatar.busy} badge="camera" testID="profile-avatar" />
          <View style={{ flex: 1 }}>
            <Text style={styles.name} numberOfLines={2}>{user.name}</Text>
            <Text style={styles.phone}>{user.phone}</Text>
            {user.email ? <Text style={styles.email} numberOfLines={1}>{user.email}</Text> : null}
            {IS_CAPTAIN_APP && user.kyc?.status === 'approved' ? <View style={{ marginTop: 6 }}><Chip text={t('pr.verified')} /></View> : null}
          </View>
        </View>
        <Row style={styles.statsRow}>
          <View style={styles.stat}><Text style={styles.statValue}>★ {myRating.toFixed(1)}</Text><Text style={styles.statLabel}>{myRatingCount ? t('pr.ratings', { n: myRatingCount }) : t('pr.stats.rating')}</Text></View>
          <View style={styles.statDivider} />
          <View style={styles.stat}><Text style={styles.statValue}>{stats == null ? '–' : IS_CAPTAIN_APP ? stats.tripsDriven : stats.ridesTaken}</Text><Text style={styles.statLabel}>{t(IS_CAPTAIN_APP ? 'pr.stats.trips' : 'pr.stats.rides')}</Text></View>
          {user.createdAt ? <><View style={styles.statDivider} /><View style={styles.stat}><Text style={styles.statValue}>{monthYear(user.createdAt)}</Text><Text style={styles.statLabel}>{t('pr.stats.since')}</Text></View></> : null}
        </Row>
        {stats && (IS_CAPTAIN_APP ? stats.kmDriven : stats.kmRidden) > 0 ? (
          <Text style={styles.kmLine}>🏔️  {t('pr.kmTravelled', { km: Math.round(IS_CAPTAIN_APP ? stats.kmDriven : stats.kmRidden).toLocaleString() })}</Text>
        ) : null}
      </Card>
      {!avatar.hasPhoto ? (
        <Pressable onPress={avatar.open} style={styles.photoNudge} accessibilityRole="button">
          <Text style={styles.photoNudgeText}>📸  {t(IS_CAPTAIN_APP ? 'ph.hintCaptain' : 'ph.hintRider')}</Text>
          <Text style={styles.photoNudgeCta}>{t('ph.add')} ›</Text>
        </Pressable>
      ) : null}

      {/* Rider app, captain account: driving lives in the Captain app (important, stays on top) */}
      {!IS_CAPTAIN_APP && user.isCaptain ? (
        <Card style={[styles.promo, styles.promoStrong]}>
          <Text style={styles.promoTitle}>🧑‍✈️  {t('pr.captainMoved')}</Text>
          <Text style={styles.promoSub}>{t('pr.captainMovedSub')}</Text>
          {!IS_AMAZON ? <Button title={t('pr.captainAppBtn')} variant="accent" style={{ marginTop: 12, height: 46 }} onPress={() => Linking.openURL(otherAppUrl)} /> : null}
        </Card>
      ) : null}

      {IS_CAPTAIN_APP && user.isCaptain && user.kyc?.status === 'approved' ? <View style={{ marginTop: 14 }}><CommissionCard /></View> : null}

      {/* Account */}
      <Group title={t('pr.account')}>
        <SettingRow icon="👤" title={t('pr.name')} value={user.name} open={open === 'name'} onPress={() => toggle('name')} testID="set-name">
          <Input value={name} onChangeText={setName} maxLength={60} autoCapitalize="words" />
          <Button title={t('common.save')} onPress={save} loading={saving} style={{ height: 46 }} disabled={name.trim().length < 2 || name.trim() === user.name} />
        </SettingRow>
        <SettingRow icon="📱" title={t('pr.phone')} value={`🔒 ${user.phone}`} open={open === 'phone'} onPress={() => toggle('phone')}>
          <Text style={styles.hint}>{t('pr.phoneLocked')}</Text>
        </SettingRow>
        <SettingRow icon="🛟" title={t('pr.emergency')} value={ecValue} open={open === 'ec'} onPress={() => toggle('ec')} last={!(IS_CAPTAIN_APP && vehicle)} testID="set-emergency">
          <Text style={[styles.hint, { marginTop: 0, marginBottom: 12 }]}>{t('pr.emergencyHint')}</Text>
          <Input label={t('pr.emergencyName')} value={ecName} onChangeText={setEcName} maxLength={40} autoCapitalize="words" />
          <Input label={t('pr.emergencyPhone')} value={ecPhone} onChangeText={setEcPhone} keyboardType="phone-pad" maxLength={16} placeholder="03XX XXXXXXX" />
          <Row style={{ gap: 10 }}>
            <Button title={t('common.save')} onPress={() => saveEmergency()} loading={ecSaving} style={{ flex: 1, height: 46 }}
              disabled={ecPhone.replace(/\D/g, '').length < 10 || (ecPhone.trim() === (user.emergencyContact?.phone ?? '') && ecName.trim() === (user.emergencyContact?.name ?? ''))} />
            {user.emergencyContact ? <Button title={t('pr.emergencyRemove')} variant="outline" onPress={() => saveEmergency(true)} style={{ flex: 1, height: 46 }} /> : null}
          </Row>
        </SettingRow>
        {IS_CAPTAIN_APP && vehicle ? (
          <SettingRow icon={VEHICLES[vehicle.type].icon} title={t('pr.myVehicle')} value={vehicle.plate} open={open === 'vehicle'} onPress={() => toggle('vehicle')} last testID="set-vehicle">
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
            <Row style={{ gap: 12, marginTop: 12 }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowStrong}>{vehicleText}</Text>
                <Text style={styles.hint}>{VEHICLES[vehicle.type].label}</Text>
              </View>
              <View style={styles.plate}><Text style={styles.plateText}>{vehicle.plate}</Text></View>
            </Row>
            {user.kyc?.status === 'approved' || user.kyc?.status === 'pending' ? <Text style={styles.hint}>🔒  {t('pr.vehicleLocked')}</Text> : null}
          </SettingRow>
        ) : null}
      </Group>

      {/* Preferences */}
      <Group title={t('set.prefs')}>
        <SettingRow icon="🎨" title={t('pr.theme')} value={themeLabel[mode]} open={open === 'theme'} onPress={() => toggle('theme')} testID="set-theme">
          <Segmented options={THEME_MODES.map(m => ({ value: m, label: themeLabel[m] }))} value={mode} onChange={setMode} />
          <Text style={styles.hint}>{t('pr.themeHint')}</Text>
        </SettingRow>
        <SettingRow icon="🌐" title={t('pr.language')} value={langLabel} open={open === 'lang'} onPress={() => toggle('lang')} testID="set-language">
          <Segmented options={LANGUAGES.map(l => ({ value: l.code, label: l.label }))} value={lang} onChange={setLang} />
        </SettingRow>
        <SettingRow icon="🔔" title={t(IS_CAPTAIN_APP ? 'pr.notifTitleCaptain' : 'pr.notifTitleRider')}
          sub={t(IS_CAPTAIN_APP ? 'pr.notifSubCaptain' : 'pr.notifSubRider')}
          right={<Switch value={push.enabled} onValueChange={v => { push.setEnabled(v); }} trackColor={{ false: colors.border, true: colors.primary }}
            thumbColor={Platform.OS === 'android' ? colors.card : undefined} accessibilityLabel={t('pr.notifications')} />}
          last>
          <Row style={{ gap: 8 }}>
            {push.status === 'checking' ? <ActivityIndicator size="small" color={colors.muted} /> : null}
            <Text style={[styles.hint, { marginTop: 0, flex: 1 }, push.status === 'registered' && styles.ok, push.status === 'denied' && styles.err]}>
              {t(`pr.notif.${push.status}` as any)}
            </Text>
          </Row>
          {push.status === 'denied' ? (
            <Button title={t('pr.notifOpenSettings')} variant="outline" style={{ marginTop: 10, height: 44 }} onPress={() => Linking.openSettings()} />
          ) : null}
        </SettingRow>
      </Group>

      {/* App */}
      <Group title={t('set.app')}>
        {IS_AMAZON ? (
          // Amazon build: updates come from the Appstore (an in-app APK download fails on Fire OS), no APK links.
          <SettingRow icon="ℹ️" title={APP_NAME} sub={t('set.version', { v: CURRENT_VERSION })} last testID="set-version" />
        ) : <>
        <SettingRow icon="⬆️" title={t('pr.updates')} sub={t('set.version', { v: CURRENT_VERSION })} value={updValue}
          open={open === 'upd' || upd.status === 'available'} onPress={() => { if (open !== 'upd' && upd.status !== 'checking') check(); toggle('upd'); }} testID="set-updates">
          {upd.status === 'latest' ? <Text style={[styles.row, styles.ok]}>✓ {t('pr.upToDate')}</Text> : null}
          {upd.status === 'error' ? <Text style={[styles.row, styles.err]}>{t('pr.updateFailed')}</Text> : null}
          {upd.status === 'available' ? (
            <View style={styles.updBox}>
              <Text style={styles.updTitle}>{t('pr.updateAvailable', { v: upd.info.latestVersion })}</Text>
              <Text style={styles.updSub}>{t('pr.whatsNew')}</Text>
              {(lang === 'ur' && upd.info.notesUr?.length ? upd.info.notesUr : upd.info.notes).map((n, i) => (
                <Text key={i} style={styles.row}>• {n}</Text>
              ))}
              <ApkUpdatePanel info={upd.info} />
            </View>
          ) : (
            <Button title={t('pr.checkUpdates')} variant="outline" style={{ marginTop: 8, height: 44 }} loading={upd.status === 'checking'} onPress={check} />
          )}
        </SettingRow>
        {IS_CAPTAIN_APP ? (
          <SettingRow icon="🚕" title={t('pr.riderApp')} sub={t('pr.riderAppSub')} value={t('set.otherApp')} onPress={() => Linking.openURL(otherAppUrl)} link last />
        ) : !user.isCaptain ? (
          <SettingRow icon="🧑‍✈️" title={t('pr.captainApp')} sub={t('pr.captainAppSub')} value={t('set.otherApp')} onPress={() => Linking.openURL(otherAppUrl)} link last testID="set-captain-app" />
        ) : (
          <SettingRow icon="🧑‍✈️" title={t('pr.captainAppBtn')} value={t('set.otherApp')} onPress={() => Linking.openURL(otherAppUrl)} link last />
        )}
        </>}
      </Group>

      {/* Help & safety */}
      <Group title={t('set.support')}>
        <SettingRow icon="📖" title={t('hg.row')} sub={t('hg.rowSub')} onPress={() => setGuideOpen(true)} link testID="set-howto" />
        <SettingRow icon="💬" title={t('pr.help')} open={open === 'help'} onPress={() => toggle('help')} testID="set-help">
          <Text style={styles.row}>{t('pr.helpText')}</Text>
          <Button title={t('pr.support')} variant="outline" style={{ marginTop: 12, height: 44 }} onPress={() => Linking.openURL(supportMailto('SkarduRide support'))} />
          <Text selectable style={[styles.row, { marginTop: 8, textAlign: 'center' }]} testID="support-email">✉️ {SUPPORT_EMAIL}</Text>
        </SettingRow>
        <SettingRow icon="🆘" title={t('set.sos')} sub={t('set.sosSub')} value="📞" danger onPress={() => Linking.openURL('tel:1122')} link last testID="set-sos" />
      </Group>

      <Button title={t('pr.logout')} variant="danger" onPress={logout} style={{ marginTop: 22 }} />

      {/* More: rarely used */}
      <Group title={t('set.more')}>
        <SettingRow icon="🗑️" title={t('pr.deleteAccount')} danger onPress={deleteAccount} link last testID="delete-account" />
      </Group>
      <HelpGuide visible={guideOpen} onClose={() => setGuideOpen(false)} />
      <Text style={styles.version}>{APP_NAME} v{CURRENT_VERSION} · {t('pr.madeIn')}</Text>
    </KeyboardAwareScrollView>
  );
}

/** A titled group of setting rows on one card. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={{ marginTop: 20 }}>
      <Text style={styles.groupTitle}>{title}</Text>
      <View style={styles.group}>{children}</View>
    </View>
  );
}

/** One settings row: icon, title, current value, chevron. Rows with children open in place (one at a time). */
function SettingRow({ icon, title, sub, value, right, open, onPress, children, last, danger, link, testID }: {
  icon: string; title: string; sub?: string; value?: string; right?: ReactNode; open?: boolean; onPress?: () => void;
  children?: ReactNode; last?: boolean; danger?: boolean; link?: boolean; testID?: string;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const expandable = !!children && !right;
  const showBody = !!children && (open || !!right);
  return (
    <View style={[!last && styles.rowSep]}>
      <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [styles.setRow, pressed && onPress && { backgroundColor: colors.segment }]}
        accessibilityRole="button" accessibilityState={expandable ? { expanded: !!open } : undefined} testID={testID}>
        <View style={[styles.iconBubble, danger && { backgroundColor: colors.dangerSoft }]}><Text style={styles.iconText}>{icon}</Text></View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.setTitle, danger && { color: colors.danger }]} numberOfLines={2}>{title}</Text>
          {sub ? <Text style={styles.setSub} numberOfLines={2}>{sub}</Text> : null}
        </View>
        {value ? <Text style={styles.setValue} numberOfLines={1}>{value}</Text> : null}
        {right ?? (expandable ? <Text style={styles.chev}>{open ? '⌃' : '⌄'}</Text> : link ? <Text style={styles.chev}>›</Text> : null)}
      </Pressable>
      {showBody ? <View style={styles.setBody}>{children}</View> : null}
    </View>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  heroCard: { padding: 16 },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  groupTitle: { fontSize: 12, fontWeight: '800', color: colors.muted, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 8, marginLeft: 6 },
  group: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden', ...shadow, shadowOpacity: shadow.shadowOpacity / 2, elevation: 1 },
  rowSep: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  setRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, minHeight: 58 },
  iconBubble: { width: 36, height: 36, borderRadius: 11, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  iconText: { fontSize: 17 },
  setTitle: { fontSize: 15, fontWeight: '700', color: colors.text },
  setSub: { fontSize: 12, color: colors.muted, marginTop: 2, lineHeight: 16 },
  setValue: { fontSize: 14, color: colors.muted, fontWeight: '600', maxWidth: '42%' },
  chev: { fontSize: 18, color: colors.subtle, fontWeight: '700', width: 16, textAlign: 'center' },
  setBody: { paddingHorizontal: 14, paddingBottom: 14, paddingTop: 2 },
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
  statsRow: { marginTop: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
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
