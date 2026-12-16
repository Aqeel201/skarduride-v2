// Rider fare payment: choose Cash / Easypaisa / JazzCash / Card when booking, then pay from the ride screen.
// Online payments go to SkarduRide (commission kept automatically, the captain's share is paid out to them later).
import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { ActivityIndicator, Linking, Modal, Pressable, Text, View } from 'react-native';
import { WebView as RNWebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { copyText, launchApp } from '../../modules/skarduride-utils';
import { api } from '../api/client';
import { useT } from '../i18n/LanguageContext';
import type { StringKey } from '../i18n/strings';
import { makeStyles, radius, useTheme } from '../theme';
import type { PaymentMethod, PaymentOption, Ride } from '../types';
import { pkr } from '../utils/format';
import { KeyboardAwareScrollView } from './KeyboardAware';
import { Button, Card, Input, Row } from './ui';
import { showAlert } from '../dialog/Dialog';

const WebView = RNWebView as unknown as ComponentType<Record<string, unknown>>;
const BRAND: Record<PaymentMethod, { badge: string; color: string }> = {
  cash: { badge: 'Rs', color: '#30A46C' },
  easypaisa: { badge: 'ep', color: '#1FA34A' },
  jazzcash: { badge: 'JC', color: '#E2231A' },
  safepay: { badge: '▭', color: '#3E63DD' },
};
const ONLINE: PaymentMethod[] = ['easypaisa', 'jazzcash', 'safepay'];
export const isOnline = (m?: PaymentMethod) => !!m && ONLINE.includes(m);

/** Loads which payment methods the server has switched on (always at least Cash). */
export function usePaymentMethods() {
  const [methods, setMethods] = useState<PaymentOption[]>([{ id: 'cash' }]);
  useEffect(() => { api.paymentMethods().then(r => r.methods?.length && setMethods(r.methods)).catch(() => {}); }, []);
  return methods;
}

function Badge({ m, size = 34 }: { m: PaymentMethod; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: BRAND[m].color, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontWeight: '900', fontSize: size * 0.38 }}>{BRAND[m].badge}</Text>
    </View>
  );
}

/** Booking sheet: pick how to pay. */
export function PaymentChoice({ methods, value, onChange }: { methods: PaymentOption[]; value: PaymentMethod; onChange: (m: PaymentMethod) => void }) {
  const styles = useStyles();
  const { t } = useT();
  return (
    <View style={{ marginTop: 4 }}>
      <Text style={styles.label}>{t('pay.title')}</Text>
      <View style={styles.grid}>
        {methods.map(m => {
          const active = value === m.id;
          return (
            <Pressable key={m.id} onPress={() => onChange(m.id)} style={[styles.tile, active && styles.tileActive]} accessibilityRole="radio" accessibilityState={{ selected: active }}>
              <Badge m={m.id} size={30} />
              <View style={{ flex: 1 }}>
                <Text style={styles.tileTitle} numberOfLines={1}>{t(`pay.${m.id}` as StringKey)}{m.env === 'sandbox' ? ` · ${t('pay.test')}` : ''}</Text>
                <Text style={styles.tileSub} numberOfLines={1}>{t(`pay.${m.id}Sub` as StringKey)}</Text>
              </View>
              <View style={[styles.radio, active && styles.radioOn]}>{active ? <View style={styles.radioDot} /> : null}</View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Ride screen: payment status + "Pay now" for online methods. */
export function RidePaymentBox({ ride, methods, onRide }: { ride: Ride; methods: PaymentOption[]; onRide: (r: Ride) => void }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const p = ride.payment ?? { method: 'cash', status: 'unpaid' };
  const method = p.method;
  const canPay = isOnline(method) && p.status !== 'paid' && p.status !== 'pending' && ride.status !== 'searching' && ride.status !== 'cancelled';
  const tone = p.status === 'paid' ? { c: colors.success, bg: colors.successSoft } : p.status === 'failed' ? { c: colors.danger, bg: colors.dangerSoft }
    : p.status === 'pending' ? { c: colors.info, bg: colors.primarySoft } : { c: colors.warning, bg: colors.accentSoft };
  const option = methods.find(m => m.id === method);

  const check = async () => {
    setChecking(true);
    try { const r = await api.checkRidePayment(ride.id); onRide(r.ride); if (r.ride.payment?.status === 'paid') showAlert(t('pay.successTitle'), t('pay.successMsg')); }
    catch (e: any) { showAlert(t('pay.title'), e.message); } finally { setChecking(false); }
  };
  const useCash = async () => {
    try { onRide((await api.setRidePayment(ride.id, 'cash')).ride); } catch (e: any) { showAlert(t('pay.title'), e.message); }
  };

  return (
    <View style={styles.box}>
      <Row style={{ gap: 10 }}>
        <Badge m={method} size={30} />
        <View style={{ flex: 1 }}>
          <Text style={styles.boxTitle}>{method === 'cash' ? t('pay.payCash', { fare: pkr(ride.fare) }) : p.status === 'paid' ? t('pay.paidOnline', { method: t(`pay.${method}` as StringKey) }) : `${t(`pay.${method}` as StringKey)} · ${pkr(ride.fare)}`}</Text>
          {method !== 'cash' ? <Text style={styles.boxSub}>{p.status === 'pending' ? t('pay.pendingSub') : p.status === 'failed' ? t('pay.failedSub') : ride.status === 'searching' ? t('pay.payAfter') : ''}</Text> : null}
        </View>
        {method !== 'cash' ? <Text style={[styles.pill, { color: tone.c, backgroundColor: tone.bg }]}>{t(`pay.st.${p.status}` as StringKey)}</Text> : null}
      </Row>
      {canPay ? (
        // Stacked (v2.3): side by side, the Roman Urdu labels wrapped to 3 lines and got cut off on small phones.
        <View style={{ gap: 8, marginTop: 10 }}>
          <Button title={t('pay.payNow', { fare: pkr(ride.fare) })} style={{ height: 46, backgroundColor: BRAND[method].color }} onPress={() => setOpen(true)} />
          <Button title={t('pay.useCash')} variant="outline" style={{ height: 44 }} onPress={useCash} />
        </View>
      ) : null}
      {p.status === 'pending' ? <Button title={t('pay.check')} variant="outline" loading={checking} style={{ marginTop: 10, height: 44 }} onPress={check} /> : null}
      {option ? <PayModal visible={open} ride={ride} option={option} onClose={() => setOpen(false)} onRide={r => { onRide(r); }} /> : null}
    </View>
  );
}

/** The payment flow for one method (Easypaisa TID, JazzCash wallet/page, Safepay card). */
function PayModal({ visible, ride, option, onClose, onRide }: { visible: boolean; ride: Ride; option: PaymentOption; onClose: () => void; onRide: (r: Ride) => void }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const [tid, setTid] = useState('');
  const [mobile, setMobile] = useState('');
  const [cnic, setCnic] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [web, setWeb] = useState<{ url: string; returnPrefix: string } | null>(null);
  useEffect(() => { if (visible) { setTid(''); setBusy(false); setCopied(false); } }, [visible]);

  const finish = useCallback(async (cancelled: boolean) => {
    setWeb(null);
    try {
      const r = await api.checkRidePayment(ride.id, cancelled);
      onRide(r.ride);
      if (r.ride.payment?.status === 'paid') { onClose(); showAlert(t('pay.successTitle'), t('pay.successMsg')); }
      else if (r.ride.payment?.status === 'pending') { onClose(); showAlert(t('pay.title'), t('pay.pendingSub')); }
      else showAlert(t('pay.notDone'), t('pay.failedSub'));
    } catch (e: any) { showAlert(t('pay.title'), e.message); }
  }, [ride.id, onRide, onClose, t]);

  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e: any) { showAlert(t('pay.title'), e.message); } finally { setBusy(false); } };
  const startPage = () => run(async () => { const r = await api.payRideJazzCashCheckout(ride.id); setWeb({ url: r.url, returnPrefix: r.returnPrefix }); });
  const startCard = () => run(async () => { const r = await api.payRideSafepay(ride.id); setWeb({ url: r.url, returnPrefix: r.returnPrefix }); });
  const payWallet = () => run(async () => {
    const r = await api.payRideJazzCashWallet(ride.id, mobile.replace(/\D/g, ''), cnic.replace(/\D/g, ''));
    onRide(r.ride);
    if (r.payment.status === 'paid') { onClose(); showAlert(t('pay.successTitle'), t('pay.successMsg')); }
    else if (r.payment.status === 'pending') { onClose(); showAlert(t('pay.jc.walletTitle'), t('pay.jc.pending')); }
    else showAlert(t('pay.notDone'), r.payment.reason || t('pay.failedSub'));
  });
  const submitTid = () => run(async () => {
    const r = await api.payRideEasypaisa(ride.id, tid.replace(/\s+/g, '').toUpperCase());
    onRide(r.ride); onClose(); showAlert(t('ep.sentTitle'), t('pay.ep.sent'));
  });
  const payTo = option.payTo;
  const copy = async () => { if (payTo && (await copyText(payTo.number))) { setCopied(true); setTimeout(() => setCopied(false), 2500); } };
  const openEasypaisa = async () => {
    const pkg = payTo?.androidPackage || 'pk.com.telenor.phoenix';
    if (await launchApp(pkg)) return;
    Linking.openURL(`https://play.google.com/store/apps/details?id=${pkg}`).catch(() => {});
  };
  const title = option.id === 'easypaisa' ? t('pay.ep.title') : option.id === 'jazzcash' ? t('pay.jc.title') : t('sp.title');

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={[styles.mHeader, { paddingTop: insets.top + 10 }]}>
          <Pressable onPress={web ? () => finish(true) : onClose} hitSlop={12}><Text style={styles.mClose}>✕</Text></Pressable>
          <Text style={styles.mTitle}>{title}</Text>
        </View>
        {web ? <Checkout url={web.url} returnPrefix={web.returnPrefix} onDone={finish} /> : (
          <KeyboardAwareScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32 }}>
            <View style={[styles.hero, { backgroundColor: BRAND[option.id].color }]}>
              <Text style={styles.heroLabel}>{ride.pickup.name} → {ride.drop.name}</Text>
              <Text style={styles.heroAmount}>{pkr(ride.fare)}</Text>
              {option.env === 'sandbox' ? <Text style={styles.heroLabel}>{t('pay.test')}</Text> : null}
            </View>

            {option.id === 'easypaisa' && payTo ? (
              <Card style={{ marginTop: 14 }}>
                <Text style={styles.step}>1 · {t('ep.step1')}</Text>
                <View style={styles.acct}>
                  <Text style={styles.acctLabel}>{t('ep.accountName')}</Text>
                  <Text style={styles.acctValue}>{payTo.name}</Text>
                  <Text style={[styles.acctLabel, { marginTop: 8 }]}>{t('ep.accountNumber')}</Text>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Text style={styles.acctNumber} selectable>{payTo.number.replace(/^(\d{4})(\d{7})$/, '$1 $2')}</Text>
                    <Pressable onPress={copy} style={styles.copyBtn}><Text style={styles.copyText}>{copied ? `✓ ${t('ep.copied')}` : t('ep.copy')}</Text></Pressable>
                  </Row>
                </View>
                <Button title={t('ep.openApp')} icon="📲" style={{ marginTop: 12, backgroundColor: BRAND.easypaisa.color }} onPress={openEasypaisa} />
                <Text style={[styles.step, { marginTop: 18 }]}>2 · {t('ep.step2')}</Text>
                <Input label={t('ep.tidLabel')} value={tid} onChangeText={setTid} placeholder={t('ep.tidPlaceholder')} autoCapitalize="characters" autoCorrect={false} maxLength={24} />
                <Text style={styles.hint}>{t('ep.tidHint')}</Text>
                <Button title={t('pay.ep.submit')} style={{ marginTop: 12 }} loading={busy} disabled={!/^[A-Z0-9]{6,20}$/.test(tid.replace(/\s+/g, '').toUpperCase())} onPress={submitTid} />
              </Card>
            ) : null}

            {option.id === 'jazzcash' ? (
              <>
                {option.wallet ? (
                  <Card style={{ marginTop: 14 }}>
                    <Text style={styles.step}>{t('pay.jc.walletTitle')}</Text>
                    <Text style={[styles.hint, { marginBottom: 10 }]}>{t('pay.jc.walletSub')}</Text>
                    <Input label={t('pay.jc.mobile')} value={mobile} onChangeText={v => setMobile(v.replace(/[^\d]/g, ''))} placeholder="03XXXXXXXXX" keyboardType="phone-pad" maxLength={11} />
                    <Input label={t('pay.jc.cnic')} value={cnic} onChangeText={v => setCnic(v.replace(/[^\d]/g, ''))} placeholder="123456" keyboardType="number-pad" maxLength={6} secureTextEntry />
                    <Button title={t('pay.jc.payWallet', { fare: pkr(ride.fare) })} style={{ marginTop: 6, backgroundColor: BRAND.jazzcash.color }} loading={busy}
                      disabled={!/^03\d{9}$/.test(mobile) || cnic.length !== 6} onPress={payWallet} />
                  </Card>
                ) : null}
                {option.checkout ? (
                  <>
                    {option.wallet ? <Text style={styles.or}>{t('pay.jc.or')}</Text> : null}
                    <Button title={t('pay.jc.page')} variant="outline" loading={busy && !option.wallet} onPress={startPage} />
                  </>
                ) : null}
              </>
            ) : null}

            {option.id === 'safepay' ? <Button title={t('pay.payNow', { fare: pkr(ride.fare) })} icon="💳" style={{ marginTop: 14 }} loading={busy} onPress={startCard} /> : null}
            <Button title={t('common.cancel')} variant="ghost" style={{ marginTop: 6, height: 44 }} onPress={onClose} />
          </KeyboardAwareScrollView>
        )}
      </View>
    </Modal>
  );
}

/** Hosted checkout in a WebView; done when the gateway sends the rider back to our return page. */
function Checkout({ url, returnPrefix, onDone }: { url: string; returnPrefix: string; onDone: (cancelled: boolean) => void }) {
  const { colors } = useTheme();
  const done = useRef(false);
  const handle = (u: string) => {
    if (done.current || !u.startsWith(returnPrefix)) return true;
    done.current = true;
    setTimeout(() => onDone(u.includes('cancel')), 600); // let the "Payment received" page show briefly
    return true;
  };
  return (
    <WebView source={{ uri: url }} style={{ flex: 1, backgroundColor: colors.card }} startInLoadingState
      renderLoading={() => <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />}
      onShouldStartLoadWithRequest={(req: { url: string }) => handle(req.url)}
      onNavigationStateChange={(s: { url: string }) => { handle(s.url); }} />
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  label: { fontSize: 12, fontWeight: '800', color: colors.muted, letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 6 },
  grid: { gap: 6 },
  tile: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 10, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.card },
  tileActive: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  tileTitle: { fontSize: 14, fontWeight: '800', color: colors.text },
  tileSub: { fontSize: 12, color: colors.muted, marginTop: 1 },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.subtle, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: colors.primary },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  box: { marginTop: 12, padding: 12, borderRadius: radius.md, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border },
  boxTitle: { fontSize: 15, fontWeight: '800', color: colors.text },
  boxSub: { fontSize: 12, color: colors.muted, marginTop: 2, lineHeight: 16 },
  pill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 99, fontWeight: '800', fontSize: 11, overflow: 'hidden' },
  mHeader: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingBottom: 12, backgroundColor: colors.card, borderBottomWidth: 1, borderBottomColor: colors.border },
  mClose: { fontSize: 22, color: colors.text },
  mTitle: { fontSize: 18, fontWeight: '800', color: colors.text },
  hero: { borderRadius: radius.lg, padding: 18, alignItems: 'center', ...shadow },
  heroLabel: { color: '#fff', opacity: 0.9, fontSize: 13, fontWeight: '700', textAlign: 'center' },
  heroAmount: { color: '#fff', fontSize: 36, fontWeight: '900', marginTop: 4 },
  step: { fontSize: 15, fontWeight: '800', color: colors.text, marginBottom: 6 },
  acct: { padding: 12, borderRadius: radius.md, backgroundColor: colors.bg },
  acctLabel: { fontSize: 12, color: colors.muted, fontWeight: '700' },
  acctValue: { fontSize: 16, fontWeight: '800', color: colors.text, marginTop: 2 },
  acctNumber: { fontSize: 21, fontWeight: '900', color: colors.text, letterSpacing: 1 },
  copyBtn: { borderWidth: 1.5, borderColor: '#1FA34A', borderRadius: 99, paddingHorizontal: 14, paddingVertical: 6 },
  copyText: { color: '#1FA34A', fontWeight: '800', fontSize: 13 },
  hint: { fontSize: 12, color: colors.muted, lineHeight: 17 },
  or: { textAlign: 'center', color: colors.muted, marginVertical: 12, fontWeight: '700' },
}));
