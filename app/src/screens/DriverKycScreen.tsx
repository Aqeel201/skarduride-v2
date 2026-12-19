// Driver verification (KYC): captains submit their identity and vehicle documents; an admin approves
// them before the captain can go online. Shows the form, or the review status after submitting.
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { KeyboardAwareScrollView } from '../components/KeyboardAware';
import { Button, Card, Input, Row } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n/LanguageContext';
import type { StringKey } from '../i18n/strings';
import { makeStyles, radius, useTheme } from '../theme';
import type { KycInfo, KycKind, VehicleType } from '../types';
import { VEHICLES } from '../utils/format';
import { usePolling } from '../utils/usePolling';
import { showAlert } from '../dialog/Dialog';
import { applyScan, dateProblem, formatDateInput, type CnicFormValues, type Touched } from '../kyc/cnicForm';

const DOCS: { kind: KycKind; label: StringKey; icon: string }[] = [
  { kind: 'cnicFront', label: 'kyc.doc.cnicFront', icon: '🪪' },
  { kind: 'cnicBack', label: 'kyc.doc.cnicBack', icon: '🪪' },
  { kind: 'selfie', label: 'kyc.doc.selfie', icon: '🤳' },
  { kind: 'license', label: 'kyc.doc.license', icon: '📄' },
  { kind: 'vehicleReg', label: 'kyc.doc.vehicleReg', icon: '🚗' },
];

const MAX_SIDE = 1000;
const MAX_B64 = 2_800_000; // ~2 MB of image data: far below the server's limit and Vercel's 4.5 MB body cap

/** Shrinks a picked photo to ~1000px on its longest side as JPEG (quality 0.6) and returns base64. */
async function compress(asset: ImagePicker.ImagePickerAsset) {
  const { width = 0, height = 0, uri } = asset;
  let side = MAX_SIDE, quality = 0.6;
  for (let i = 0; i < 3; i++) {
    const resize = width >= height ? { width: Math.min(side, width || side) } : { height: Math.min(side, height || side) };
    const out = await ImageManipulator.manipulateAsync(uri, [{ resize }], { compress: quality, format: ImageManipulator.SaveFormat.JPEG, base64: true });
    if (out.base64 && out.base64.length <= MAX_B64) return { uri: out.uri, base64: out.base64 };
    side = Math.round(side * 0.75); quality = Math.max(0.35, quality - 0.15);
  }
  throw new Error('too large');
}

export const formatCnic = (v: string) => {
  const d = v.replace(/\D/g, '').slice(0, 13);
  if (d.length <= 5) return d;
  if (d.length <= 12) return `${d.slice(0, 5)}-${d.slice(5)}`;
  return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
};

type Slot = { state: 'empty' | 'uploading' | 'done' | 'error'; uri?: string };

export default function DriverKycScreen() {
  const { user } = useAuth();
  const status = user?.kyc?.status ?? 'not_submitted';
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (status === 'pending' || status === 'approved') setEditing(false); }, [status]);
  if (status === 'not_submitted' || editing) return <KycForm onCancel={status === 'rejected' ? () => setEditing(false) : undefined} />;
  return <KycStatusView onResubmit={() => setEditing(true)} />;
}

function KycStatusView({ onResubmit }: { onResubmit: () => void }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { user, refresh } = useAuth();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<KycInfo | null>(null);
  const status = user?.kyc?.status;
  const rejected = status === 'rejected';

  useEffect(() => { api.kyc().then(r => setInfo(r.kyc)).catch(() => {}); }, [status]);
  // While under review, quietly re-check so the dashboard opens by itself once an admin approves.
  usePolling(refresh, 30000, status === 'pending');

  const check = async () => {
    setBusy(true);
    try {
      await refresh();
      const r = await api.kyc();
      setInfo(r.kyc);
      if (r.kyc.status === 'approved') showAlert(t('kyc.title'), t('kyc.approvedNow'));
      else if (r.kyc.status === 'pending') showAlert(t('kyc.title'), t('kyc.notApprovedYet'));
    } catch (e: any) {
      showAlert(t('kyc.title'), e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAwareScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 20, paddingTop: insets.top + 32, paddingBottom: 40 }}>
      <View style={styles.statusIcon}><Text style={{ fontSize: 48 }}>{rejected ? '⚠️' : '⏳'}</Text></View>
      <Text style={[styles.title, { textAlign: 'center' }]}>{rejected ? t('kyc.rejectedTitle') : t('kyc.pendingTitle')}</Text>
      <Text style={[styles.sub, { textAlign: 'center' }]}>{rejected ? t('kyc.rejectedSub') : t('kyc.pendingSub')}</Text>
      {rejected && user?.kyc?.reason ? (
        <View style={styles.reason}><Text style={styles.reasonText}>{t('kyc.reason', { reason: user.kyc.reason })}</Text></View>
      ) : null}
      {info ? (
        <Card style={{ marginTop: 20 }}>
          <Text style={styles.row}>{t('kyc.details', { name: info.fullName, cnic: info.cnic })}</Text>
          {info.vehicle ? <Text style={styles.row}>{VEHICLES[info.vehicle.type].icon} {VEHICLES[info.vehicle.type].label} · {info.vehicle.plate}</Text> : null}
          {info.submittedAt ? <Text style={styles.meta}>{t('kyc.submitted')}: {new Date(info.submittedAt).toLocaleString('en-PK', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</Text> : null}
        </Card>
      ) : null}
      {rejected ? <Button title={t('kyc.resubmit')} onPress={onResubmit} style={{ marginTop: 20 }} /> : null}
      <Button title={t('kyc.checkStatus')} variant={rejected ? 'outline' : 'primary'} onPress={check} loading={busy} style={{ marginTop: 12 }} />
    </KeyboardAwareScrollView>
  );
}

function KycForm({ onCancel }: { onCancel?: () => void }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { user, setUser } = useAuth();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const [fullName, setFullName] = useState(user?.name ?? '');
  const [cnic, setCnic] = useState('');
  const [type, setType] = useState<VehicleType>(user?.vehicle?.type ?? 'car');
  const [model, setModel] = useState(user?.vehicle?.model ?? '');
  const [plate, setPlate] = useState(user?.vehicle?.plate ?? '');
  const [color, setColor] = useState(user?.vehicle?.color ?? '');
  const [slots, setSlots] = useState<Record<KycKind, Slot>>(() =>
    Object.fromEntries(DOCS.map(d => [d.kind, { state: 'empty' }])) as Record<KycKind, Slot>);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // 19 Dec 2026 CNIC half-auto verification: dates + what was auto-filled from the CNIC photo
  const [expiry, setExpiry] = useState('');
  const [dob, setDob] = useState('');
  const [lifetime, setLifetime] = useState(false);
  const [scan, setScan] = useState<'idle' | 'reading' | 'done' | 'failed'>('idle');
  const [filled, setFilled] = useState<(keyof CnicFormValues)[]>([]);
  const touched = useRef<Touched>({});
  const formRef = useRef<CnicFormValues>({ fullName, cnic, expiry, dob, lifetime });
  formRef.current = { fullName, cnic, expiry, dob, lifetime };
  const edit = <K extends keyof CnicFormValues>(k: K, set: (v: CnicFormValues[K]) => void) => (v: CnicFormValues[K]) => {
    touched.current[k] = true; setFilled(f => f.filter(x => x !== k)); set(v);
  };
  const isoToDmy = (iso?: string) => iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '';

  // Prefill from an earlier submission (e.g. after a rejection) and mark photos already on the server.
  useEffect(() => {
    api.kyc().then(({ kyc }) => {
      if (kyc.fullName) setFullName(kyc.fullName);
      if (kyc.cnic) setCnic(formatCnic(kyc.cnic));
      if (kyc.expiry) setExpiry(isoToDmy(kyc.expiry));
      if (kyc.dob) setDob(isoToDmy(kyc.dob));
      if (kyc.lifetime) setLifetime(true);
      if (kyc.vehicle?.plate) {
        setType(kyc.vehicle.type); setModel(kyc.vehicle.model || ''); setPlate(kyc.vehicle.plate); setColor(kyc.vehicle.color || '');
      }
      setSlots(s => {
        const next = { ...s };
        for (const d of DOCS) if (kyc.images[d.kind] && next[d.kind].state === 'empty') next[d.kind] = { state: 'done' };
        return next;
      });
    }).catch(() => {});
  }, []);

  const setSlot = (kind: KycKind, slot: Slot) => setSlots(s => ({ ...s, [kind]: slot }));

  // Reads the uploaded CNIC side on the server and fills the form (never over what the driver typed).
  const readCnic = useCallback(async (kind: 'cnicFront' | 'cnicBack') => {
    setScan('reading');
    try {
      const r = await api.scanKyc(kind);
      if (!r.ok || !r.fields) { setScan(s => (s === 'done' ? 'done' : 'failed')); return; }
      const { values, filled: got } = applyScan(formRef.current, r.fields, touched.current);
      setFullName(values.fullName); setCnic(formatCnic(values.cnic)); setExpiry(values.expiry); setDob(values.dob); setLifetime(values.lifetime);
      setFilled(f => [...new Set([...f, ...got])]);
      setScan(got.length || kind === 'cnicBack' ? 'done' : 'failed');
      if (r.expired) setError(t('kyc.expired'));
    } catch {
      setScan(s => (s === 'done' ? 'done' : 'failed'));
    }
  }, [t]);

  const upload = useCallback(async (kind: KycKind, asset: ImagePicker.ImagePickerAsset) => {
    setSlot(kind, { state: 'uploading', uri: asset.uri });
    try {
      const img = await compress(asset);
      setSlot(kind, { state: 'uploading', uri: img.uri });
      await api.uploadKycImage(kind, img.base64);
      setSlot(kind, { state: 'done', uri: img.uri });
      if (kind === 'cnicFront' || kind === 'cnicBack') readCnic(kind);
    } catch (e: any) {
      setSlot(kind, { state: 'error', uri: asset.uri });
      showAlert(t('kyc.pickTitle'), e?.message === 'too large' || !e?.message ? t('kyc.photoError') : e.message);
    }
  }, [t, readCnic]);

  const pick = (kind: KycKind, from: 'camera' | 'gallery') => async () => {
    try {
      let res: ImagePicker.ImagePickerResult;
      const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, exif: false, allowsEditing: false };
      if (from === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) return showAlert(t('kyc.pickTitle'), t('kyc.cameraDenied'));
        res = await ImagePicker.launchCameraAsync({ ...opts, cameraType: kind === 'selfie' ? ImagePicker.CameraType.front : ImagePicker.CameraType.back });
      } else {
        res = await ImagePicker.launchImageLibraryAsync(opts);
      }
      if (res.canceled || !res.assets?.[0]) return;
      await upload(kind, res.assets[0]);
    } catch (e) {
      showAlert(t('kyc.pickTitle'), t('kyc.photoError'));
    }
  };

  const choose = (kind: KycKind, label: string) => {
    if (slots[kind].state === 'uploading') return;
    showAlert(label, undefined, [
      { text: t('kyc.camera'), onPress: pick(kind, 'camera') },
      { text: t('kyc.gallery'), onPress: pick(kind, 'gallery') },
      { text: t('common.cancel'), style: 'cancel' },
    ], { cancelable: true });
  };

  const digits = cnic.replace(/\D/g, '');
  const allPhotos = DOCS.every(d => slots[d.kind].state === 'done');
  const uploading = DOCS.some(d => slots[d.kind].state === 'uploading');

  const submit = async () => {
    setError('');
    if (fullName.trim().length < 3) return setError(t('kyc.nameInvalid'));
    if (digits.length !== 13) return setError(t('kyc.cnicInvalid'));
    const dp = dateProblem({ expiry, dob, lifetime });
    if (dp) return setError(t(dp));
    if (plate.trim().length < 3) return setError(t('cs.plate'));
    if (!allPhotos) return setError(t('kyc.missingPhotos'));
    setBusy(true);
    try {
      const r = await api.submitKyc({
        fullName: fullName.trim(), cnic: digits, vehicle: { type, model: model.trim(), plate: plate.trim(), color: color.trim() },
        ...(lifetime ? { lifetime: true } : { expiry: expiry.trim() }), ...(dob.trim() ? { dob: dob.trim() } : {}),
      });
      setUser(r.user);
      showAlert(t('kyc.submitted'), t('kyc.submittedMsg'));
    } catch (e: any) {
      setError(e.message);
      if (e.data?.missing) setSlots(s => {
        const next = { ...s };
        for (const k of e.data.missing as KycKind[]) next[k] = { state: 'empty' };
        return next;
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAwareScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 20, paddingTop: insets.top + 20, paddingBottom: 40 }}>
      {onCancel ? (
        <Pressable onPress={onCancel} hitSlop={10}><Text style={styles.back}>‹  {t('common.cancel')}</Text></Pressable>
      ) : null}
      <Text style={styles.title}>{t('kyc.title')}</Text>
      <Text style={styles.sub}>{t('kyc.sub')}</Text>

      <Card style={{ marginTop: 20 }}>
        <Text style={styles.section}>{t('kyc.personal')}</Text>
        {scan === 'reading' ? (
          <View style={[styles.scanBox, styles.scanInfo]}><ActivityIndicator color={colors.primary} /><Text style={styles.scanText}>{t('kyc.reading')}</Text></View>
        ) : scan === 'done' && filled.length ? (
          <View style={[styles.scanBox, styles.scanInfo]}><Text style={styles.scanText}>{t('kyc.readOk')}</Text></View>
        ) : scan === 'failed' ? (
          <View style={[styles.scanBox, styles.scanWarn]}><Text style={[styles.scanText, { color: colors.danger }]}>{t('kyc.readFail')}</Text></View>
        ) : slots.cnicFront.state !== 'done' ? (
          <View style={[styles.scanBox, styles.scanInfo]}>
            <Text style={styles.scanText}>{t('kyc.scanTip')}</Text>
            <Pressable onPress={() => choose('cnicFront', t('kyc.doc.cnicFront'))} hitSlop={6}><Text style={styles.scanBtn}>{t('kyc.scanBtn')}</Text></Pressable>
          </View>
        ) : null}
        <Input label={t('kyc.fullName') + (filled.includes('fullName') ? ` · ✨ ${t('kyc.fromCnic')}` : '')} placeholder={t('kyc.fullNamePh')} value={fullName} onChangeText={edit('fullName', setFullName)} maxLength={60} autoCapitalize="words" />
        <Input
          label={t('kyc.cnic') + (filled.includes('cnic') ? ` · ✨ ${t('kyc.fromCnic')}` : '')}
          placeholder="12345-1234567-1"
          keyboardType="number-pad"
          value={cnic}
          onChangeText={edit('cnic', (v: string) => setCnic(formatCnic(v)))}
          maxLength={15}
        />
        <Text style={[styles.hint, digits.length > 0 && digits.length !== 13 && { color: colors.danger }]}>
          {digits.length > 0 && digits.length !== 13 ? t('kyc.cnicInvalid') : t('kyc.cnicHint')}
        </Text>
        {!lifetime ? (
          <Input
            label={t('kyc.expiry') + (filled.includes('expiry') ? ` · ✨ ${t('kyc.fromCnic')}` : '')}
            placeholder="DD.MM.YYYY"
            keyboardType="number-pad"
            value={expiry}
            onChangeText={edit('expiry', (v: string) => setExpiry(formatDateInput(v)))}
            maxLength={10}
          />
        ) : null}
        <Pressable onPress={() => edit('lifetime', setLifetime)(!lifetime)} style={styles.checkRow} hitSlop={6}>
          <View style={[styles.checkBox, lifetime && styles.checkBoxOn]}>{lifetime ? <Text style={styles.checkMark}>✓</Text> : null}</View>
          <Text style={styles.checkText}>{t('kyc.lifetime')}</Text>
        </Pressable>
        {!lifetime && expiry.length === 10 && dateProblem({ expiry, dob: '', lifetime: false }) ? (
          <Text style={[styles.hint, { color: colors.danger, marginTop: 0 }]}>{t(dateProblem({ expiry, dob: '', lifetime: false }) as StringKey)}</Text>
        ) : !lifetime ? <Text style={[styles.hint, { marginTop: 0 }]}>{t('kyc.expiryHint')}</Text> : null}
        <Input
          label={t('kyc.dob') + (filled.includes('dob') ? ` · ✨ ${t('kyc.fromCnic')}` : '')}
          placeholder="DD.MM.YYYY"
          keyboardType="number-pad"
          value={dob}
          onChangeText={edit('dob', (v: string) => setDob(formatDateInput(v)))}
          maxLength={10}
        />
      </Card>

      <Card style={{ marginTop: 14 }}>
        <Text style={styles.section}>{t('kyc.vehicle')}</Text>
        <Text style={styles.label}>{t('cs.vehicleType')}</Text>
        <Row style={{ gap: 10, marginBottom: 16 }}>
          {(['bike', 'mini', 'car'] as VehicleType[]).map(v => (
            <Pressable key={v} onPress={() => setType(v)} style={[styles.typeBtn, type === v && styles.typeBtnActive]}>
              <Text style={{ fontSize: 26 }}>{VEHICLES[v].icon}</Text>
              <Text style={[styles.typeText, type === v && { color: colors.primary }]}>{VEHICLES[v].label}</Text>
            </Pressable>
          ))}
        </Row>
        <Input label={t('cs.model')} placeholder={type === 'bike' ? 'Honda CD 70' : 'Toyota Corolla'} value={model} onChangeText={setModel} maxLength={40} />
        <Input label={t('cs.plate')} placeholder="GLT-1234" autoCapitalize="characters" value={plate} onChangeText={setPlate} maxLength={20} />
        <Input label={t('cs.color')} placeholder={t('cs.colorPh')} value={color} onChangeText={setColor} maxLength={20} />
      </Card>

      <Card style={{ marginTop: 14 }}>
        <Text style={styles.section}>{t('kyc.photos')}</Text>
        <Text style={[styles.hint, { marginBottom: 12, marginTop: 0 }]}>{t('kyc.photosSub')}</Text>
        {DOCS.map(d => {
          const s = slots[d.kind];
          return (
            <Pressable key={d.kind} onPress={() => choose(d.kind, t(d.label))} style={({ pressed }) => [styles.doc, s.state === 'done' && styles.docDone, s.state === 'error' && styles.docErr, pressed && { opacity: 0.8 }]}>
              {s.uri ? <Image source={{ uri: s.uri }} style={styles.thumb} /> : <View style={styles.thumbEmpty}><Text style={{ fontSize: 24 }}>{d.icon}</Text></View>}
              <View style={{ flex: 1 }}>
                <Text style={styles.docTitle}>{t(d.label)}</Text>
                <Text style={[styles.docState, s.state === 'done' && { color: colors.primary }, s.state === 'error' && { color: colors.danger }]}>
                  {s.state === 'uploading' ? t('kyc.uploading') : s.state === 'done' ? t('kyc.uploaded') : s.state === 'error' ? t('kyc.retry') : t('kyc.add')}
                </Text>
              </View>
              {s.state === 'uploading' ? <ActivityIndicator color={colors.primary} /> : <Text style={styles.plus}>{s.state === 'done' ? '✓' : '＋'}</Text>}
            </Pressable>
          );
        })}
      </Card>

      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button title={t('kyc.submit')} onPress={submit} loading={busy} disabled={uploading || scan === 'reading' || !allPhotos || digits.length !== 13 || fullName.trim().length < 3 || plate.trim().length < 3 || (!lifetime && expiry.length !== 10)} style={{ marginTop: 16 }} />
      {!allPhotos ? <Text style={styles.note}>{t('kyc.missingPhotos')}</Text> : null}
      <Text style={styles.note}>{t('kyc.privacy')}</Text>
    </KeyboardAwareScrollView>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  title: { fontSize: 26, fontWeight: '800', color: colors.text },
  sub: { fontSize: 15, color: colors.muted, marginTop: 6, lineHeight: 21 },
  back: { color: colors.primary, fontWeight: '700', marginBottom: 14, fontSize: 15 },
  section: { fontSize: 13, fontWeight: '800', color: colors.muted, letterSpacing: 0.6, textTransform: 'uppercase', marginBottom: 12 },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted, marginBottom: 8 },
  hint: { fontSize: 12, color: colors.muted, marginTop: -8, marginBottom: 4 },
  typeBtn: { flex: 1, alignItems: 'center', paddingVertical: 12, borderRadius: radius.md, borderWidth: 2, borderColor: colors.border },
  typeBtnActive: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  typeText: { fontWeight: '700', marginTop: 4, color: colors.text },
  doc: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.border, borderStyle: 'dashed', marginBottom: 10 },
  docDone: { borderStyle: 'solid', borderColor: colors.primary, backgroundColor: colors.primarySoft },
  docErr: { borderStyle: 'solid', borderColor: colors.danger, backgroundColor: colors.dangerSoft },
  thumb: { width: 56, height: 56, borderRadius: 10, backgroundColor: colors.segment },
  thumbEmpty: { width: 56, height: 56, borderRadius: 10, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  docTitle: { fontSize: 15, fontWeight: '700', color: colors.text },
  docState: { fontSize: 12, color: colors.muted, marginTop: 3 },
  plus: { fontSize: 22, color: colors.primary, fontWeight: '800', width: 28, textAlign: 'center' },
  error: { color: colors.danger, marginTop: 14, fontWeight: '600' },
  note: { fontSize: 12, color: colors.muted, textAlign: 'center', marginTop: 12, lineHeight: 17 },
  statusIcon: { alignSelf: 'center', width: 96, height: 96, borderRadius: 48, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  reason: { backgroundColor: colors.dangerSoft, borderRadius: radius.md, padding: 14, marginTop: 16 },
  reasonText: { color: colors.danger, fontWeight: '700', fontSize: 15, lineHeight: 21 },
  row: { fontSize: 15, color: colors.text, marginTop: 4, lineHeight: 21 },
  meta: { fontSize: 13, color: colors.muted, marginTop: 8 },
  scanBox: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, borderRadius: radius.md, padding: 12, marginBottom: 14 },
  scanInfo: { backgroundColor: colors.primarySoft },
  scanWarn: { backgroundColor: colors.dangerSoft },
  scanText: { flexShrink: 1, flexGrow: 1, flexBasis: 200, fontSize: 13, lineHeight: 18, color: colors.text, fontWeight: '600' },
  scanBtn: { color: colors.primary, fontWeight: '800', fontSize: 14 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10, marginTop: -4 },
  checkBox: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  checkBoxOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  checkMark: { color: '#fff', fontWeight: '900', fontSize: 13 },
  checkText: { fontSize: 14, color: colors.text, fontWeight: '600' },
}));
