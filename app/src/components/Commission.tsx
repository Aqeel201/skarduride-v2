// Captain commission: what they owe SkarduRide on completed rides (nothing else, no monthly fee),
// and paying it from the app with Easypaisa (TID reviewed by an admin) or, when enabled, Safepay card checkout.
import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { useLive } from '../live/useLive';
import { ActivityIndicator, Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView as RNWebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { copyText, launchApp } from '../../modules/skarduride-utils';
import { api } from '../api/client';
import { useT } from '../i18n/LanguageContext';
import type { StringKey } from '../i18n/strings';
import { makeStyles, radius, useTheme, type Palette } from '../theme';
import type { CommissionPayment, CommissionSummary } from '../types';
import { pkr } from '../utils/format';
import { KeyboardAwareScrollView } from './KeyboardAware';
import { Button, Card, Input, Row } from './ui';
import { showAlert } from '../dialog/Dialog';

// react-native-webview's prop types collapse to `never` under RN 0.88 typings; runtime is fine.
const WebView = RNWebView as unknown as ComponentType<Record<string, unknown>>;

const EP_GREEN = '#1FA34A'; // Easypaisa brand green (same in light and dark)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Date in Pakistan time, e.g. "13 Jan 2027". */
function pkDate(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(new Date(iso).getTime() + 5 * 3600e3);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
const payStatus = (colors: Palette): Record<string, { key: StringKey; color: string; bg: string }> => ({
  pending: { key: 'cm.st.pending', color: colors.warning, bg: colors.accentSoft },
  approved: { key: 'cm.st.approved', color: colors.success, bg: colors.successSoft },
  rejected: { key: 'cm.st.rejected', color: colors.danger, bg: colors.dangerSoft },
});

/** Loads the captain's commission summary; reloads when `key` changes. */
/** Loads the captain's commission summary and keeps it live (screen focus, light polling, 'commission' invalidation). */
export function useCommission() {
  const [data, setData] = useState<CommissionSummary | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const fetchIt = useCallback(async () => {
    try { setData(await api.commission()); setError(false); } catch { setError(true); }
  }, []);
  const run = useLive(fetchIt, { kind: 'list', keys: ['commission'] });
  // Manual refresh (button / pull): shows a spinner; background refreshes don't.
  const load = useCallback(async () => { setLoading(true); try { await run(); } finally { setLoading(false); } }, [run]);
  return { data, setData, error, loading, load };
}

/** Captain screen banner: only when commission is actually owed (or a payment is under review). */
export function CommissionBanner({ data }: { data: CommissionSummary | null }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { t } = useT();
  if (!data || data.commission.owed <= 0) return null;
  const review = data.commission.payable <= 0;
  const c = review ? { color: colors.info, bg: colors.primarySoft } : { color: colors.warning, bg: colors.accentSoft };
  return (
    <View style={[styles.banner, { backgroundColor: c.bg, borderColor: c.color }]}>
      <Text style={[styles.bannerTitle, { color: c.color }]}>
        {review ? `⏳  ${t('cm.bannerReview', { amount: pkr(data.commission.pending) })}` : `💳  ${t('cm.bannerDue', { amount: pkr(data.commission.payable) })}`}
      </Text>
      <Text style={styles.bannerSub}>{review ? t('cm.bannerReviewSub') : t('cm.bannerSub')}</Text>
    </View>
  );
}

/**
 * Captain Drive screen: overdue warning / block. Blocked = unpaid commission reached the admin's limit
 * (default Rs 2,000) or is older than the day limit (default 7 days); no new rides until it is paid.
 */
export function OverdueBanner({ data, onPaid }: { data: CommissionSummary | null; onPaid?: (d: CommissionSummary) => void }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const o = data?.overdue;
  if (!data || !o || (!o.blocked && !o.warn)) return null;
  const blocked = o.blocked;
  const tone = blocked ? { c: colors.danger, bg: colors.dangerSoft } : { c: colors.warning, bg: colors.accentSoft };
  const msg = blocked
    ? (o.reason === 'days' ? t('c.blockedDays', { amount: pkr(o.owed), days: o.oldestDays, max: o.maxDays }) : t('c.blockedAmount', { amount: pkr(o.owed), limit: pkr(o.limitPkr) }))
    : (o.daysLeft != null && o.daysLeft <= 2 ? t('c.warnDays', { amount: pkr(o.owed), days: o.daysLeft }) : t('c.warnAmount', { amount: pkr(o.owed), limit: pkr(o.limitPkr) }));
  const canPay = data.commission.payable > 0;
  return (
    <View style={[styles.od, { backgroundColor: tone.bg, borderColor: tone.c }]} accessibilityRole="alert">
      <Row style={{ gap: 10, alignItems: 'flex-start' }}>
        <Text style={{ fontSize: 22 }}>{blocked ? '⛔' : '⚠️'}</Text>
        <View style={{ flex: 1 }}>
          <Text style={[styles.odTitle, { color: tone.c }]}>{blocked ? t('c.blockedTitle') : t('c.warnTitle')}</Text>
          <Text style={styles.odText}>{msg}</Text>
          {blocked && o.limitPkr > 0 ? (
            <View style={styles.odBar}><View style={[styles.odFill, { backgroundColor: tone.c, width: '100%' }]} /></View>
          ) : !blocked && o.limitPkr > 0 ? (
            <View style={styles.odBar}><View style={[styles.odFill, { backgroundColor: tone.c, width: `${Math.min(100, Math.round((o.owed / o.limitPkr) * 100))}%` }]} /></View>
          ) : null}
        </View>
      </Row>
      {canPay ? <Button title={t(blocked ? 'c.blockedPay' : 'cm.payEasypaisa')} icon="📲" style={{ marginTop: 12, height: 46, backgroundColor: blocked ? colors.danger : EP_GREEN }} onPress={() => setOpen(true)} /> : null}
      {canPay ? (
        <EasypaisaModal visible={open} data={data} onClose={() => setOpen(false)}
          onSubmitted={next => { setOpen(false); onPaid?.(next); showAlert(t('ep.sentTitle'), t('ep.sentMsg')); }} />
      ) : null}
    </View>
  );
}

/** Profile card: earnings summary, commission owed, rides behind it, pay buttons, payment history. */
export function CommissionCard() {
  const { colors } = useTheme();
  const styles = useStyles();
  const { t } = useT();
  const { data, setData, error, loading, load } = useCommission();
  const [showAll, setShowAll] = useState(false);
  const [epOpen, setEpOpen] = useState(false);
  const [card, setCard] = useState<{ id: string; url: string; returnPrefix: string } | null>(null);
  const [cardLoading, setCardLoading] = useState(false);

  const startCard = async () => {
    setCardLoading(true);
    try { const r = await api.startSafepay(); setCard({ id: r.paymentId, url: r.url, returnPrefix: r.returnPrefix }); }
    catch (e: any) { showAlert(t('sp.title'), e.message); }
    finally { setCardLoading(false); }
  };
  const finishCard = async (cancelled: boolean) => {
    const c = card; setCard(null);
    if (!c) return;
    try {
      const r = await api.checkSafepay(c.id, cancelled);
      setData(r);
      if (r.payment.status === 'approved') showAlert(t('sp.successTitle'), t('sp.successMsg'));
      else showAlert(t('sp.title'), cancelled ? t('sp.cancelled') : t('sp.pendingMsg'));
    } catch { load(); }
  };

  const cm = data?.commission;
  const state = !cm ? null : cm.owed <= 0 ? 'clear' : cm.payable <= 0 ? 'review' : 'due';
  const pill = state === 'clear' ? { text: t('cm.pillClear'), color: colors.success, bg: colors.successSoft }
    : state === 'review' ? { text: t('cm.pillReview'), color: colors.info, bg: colors.primarySoft }
    : state === 'due' ? { text: t('cm.pillDue', { amount: pkr(cm!.payable) }), color: colors.warning, bg: colors.accentSoft } : null;
  const rides = data ? (showAll ? data.unpaidRides : data.unpaidRides.slice(0, 3)) : [];

  return (
    <Card style={{ marginTop: 14 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={styles.section}>{t('cm.title')}</Text>
        {pill ? <Text style={[styles.pill, { color: pill.color, backgroundColor: pill.bg }]}>{pill.text}</Text> : null}
      </Row>
      {error && !data ? <Text style={[styles.row, { color: colors.danger }]}>{t('cm.loadError')}</Text> : null}
      {!data && !error ? <ActivityIndicator color={colors.primary} style={{ marginVertical: 24 }} /> : null}

      {data && cm ? (
        <>
          {state === 'clear' ? (
            <View style={[styles.hero, styles.heroClear]}>
              <View style={styles.check}><Text style={styles.checkText}>✓</Text></View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.heroTitle, { color: colors.success }]}>{t('cm.nothingDue')}</Text>
                <Text style={styles.heroSub}>{data.earnings.trips ? t('cm.nothingDueSub', { pct: data.ratePct }) : t('cm.noRidesSub', { pct: data.ratePct })}</Text>
              </View>
            </View>
          ) : state === 'review' ? (
            <View style={[styles.hero, styles.heroReview]}>
              <Text style={styles.heroLabel}>{t('cm.underReview', { amount: '' }).trim()}</Text>
              <Text style={[styles.heroAmount, { color: colors.info }]}>{pkr(cm.pending)}</Text>
              <Text style={styles.heroSub}>{t('cm.underReviewSub')}</Text>
            </View>
          ) : (
            <View style={[styles.hero, styles.heroDue]}>
              <Text style={styles.heroLabel}>{t('cm.owed')}</Text>
              <Text style={styles.heroAmount}>{pkr(cm.payable)}</Text>
              <Text style={styles.heroSub}>{t('cm.owedSub', { pct: data.ratePct, n: data.unpaidCount })}</Text>
              {cm.pending > 0 ? <Text style={[styles.heroSub, { marginTop: 4 }]}>⏳ {t('cm.underReview', { amount: pkr(cm.pending) })}</Text> : null}
            </View>
          )}

          <View style={styles.grid}>
            <Stat label={t('cm.totalFares')} value={pkr(data.earnings.gross)} />
            <Stat label={t('cm.commissionPct', { pct: data.ratePct })} value={pkr(cm.total + (cm.kept || 0))} />
            <Stat label={t('cm.yourNet')} value={pkr(data.earnings.net)} strong />
            <Stat label={t('cm.trips')} value={String(data.earnings.trips)} />
          </View>
          {data.online && (data.online.trips > 0 || (data.rewards?.due ?? 0) > 0) ? (
            <View style={styles.onlineBox}>
              {data.online.trips > 0 ? <Text style={styles.sub}>{t('cm.onlineTitle')}</Text> : null}
              {data.online.trips > 0 ? <Text style={styles.muted}>{t('cm.onlineSub', { kept: pkr(data.online.kept), n: data.online.trips })}</Text> : null}
              {/* v2.3 P5: rider discounts on cash rides + challenge bonuses, paid from SkarduRide's share */}
              {data.rewards && data.rewards.due > 0 ? (
                <View style={{ marginTop: data.online.trips > 0 ? 8 : 0 }} testID="rewards-due">
                  <Text style={styles.sub}>🎁 {t('cm.rewardsTitle')}</Text>
                  {data.rewards.discountDue > 0 ? <Row style={{ justifyContent: 'space-between' }}><Text style={styles.muted}>{t('cm.discountDue')} ({data.rewards.discountRides})</Text><Text style={styles.strong}>{pkr(data.rewards.discountDue)}</Text></Row> : null}
                  {data.rewards.bonusDue > 0 ? <Row style={{ justifyContent: 'space-between' }}><Text style={styles.muted}>{t('cm.bonusDue')}</Text><Text style={styles.strong}>{pkr(data.rewards.bonusDue)}</Text></Row> : null}
                  <Text style={[styles.muted, { fontSize: 12 }]}>{t('cm.rewardsSub')}</Text>
                </View>
              ) : null}
              <Row style={{ justifyContent: 'space-between', marginTop: 8 }}>
                <Text style={styles.listMain}>{t('cm.shareDue')}</Text>
                <Text style={[styles.listAmt, { color: data.online.shareDue > 0 ? colors.success : colors.text }]}>{pkr(data.online.shareDue)}</Text>
              </Row>
              {data.online.paidOut > 0 ? <Text style={styles.muted}>{t('cm.paidOut')}: <Text style={styles.strong}>{pkr(data.online.paidOut)}</Text></Text> : null}
            </View>
          ) : null}
          {cm.paid > 0 ? <Text style={styles.muted}>{t('cm.paidSoFar')}: <Text style={styles.strong}>{pkr(cm.paid)}</Text></Text> : null}

          {data.unpaidRides.length ? (
            <>
              <Text style={[styles.sub, { marginTop: 16 }]}>{t('cm.ridesTitle')}</Text>
              {rides.map(r => (
                <Row key={r.id} style={styles.listRow}>
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={styles.listMain} numberOfLines={1}>{r.pickup || '—'} → {r.drop || '—'}</Text>
                    <Text style={styles.muted}>{pkDate(r.completedAt)} · {t('cm.rideFare', { fare: pkr(r.fare) })}</Text>
                  </View>
                  <Text style={styles.listAmt}>{pkr(r.due)}</Text>
                </Row>
              ))}
              {data.unpaidRides.length > 3 ? (
                <Pressable onPress={() => setShowAll(s => !s)} hitSlop={8}>
                  <Text style={styles.link}>{showAll ? t('cm.showLess') : t('cm.showAll', { n: data.unpaidRides.length })}</Text>
                </Pressable>
              ) : null}
            </>
          ) : null}

          {state === 'due' ? (
            <>
              <Button title={t('cm.payEasypaisa')} icon="📲" style={{ marginTop: 16, backgroundColor: EP_GREEN }} onPress={() => setEpOpen(true)} />
              {data.safepay.enabled ? (
                <Button title={t('cm.payCard') + (data.safepay.env === 'sandbox' ? ` · ${t('cm.sandbox')}` : '')} icon="💳" variant="outline"
                  style={{ marginTop: 10 }} loading={cardLoading} onPress={startCard} />
              ) : null}
            </>
          ) : null}

          <Text style={[styles.sub, { marginTop: 18 }]}>{t('cm.history')}</Text>
          {data.payments.length === 0 ? <Text style={styles.muted}>{t('cm.noPayments')}</Text> : data.payments.slice(0, 8).map(p => <PaymentRow key={p.id} p={p} />)}
        </>
      ) : null}
      <Button title={t('cm.refresh')} variant="ghost" style={{ marginTop: 8, height: 42 }} loading={loading} onPress={load} />

      {data ? (
        <EasypaisaModal visible={epOpen} data={data} onClose={() => setEpOpen(false)}
          onSubmitted={next => { setData(next); setEpOpen(false); showAlert(t('ep.sentTitle'), t('ep.sentMsg')); }} />
      ) : null}
      <SafepayModal checkout={card} onDone={finishCard} />
    </Card>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, strong && { color: colors.primary }]}>{value}</Text>
      <Text style={styles.statLabel} numberOfLines={1}>{label}</Text>
    </View>
  );
}

function PaymentRow({ p }: { p: CommissionPayment }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { t } = useT();
  const s = payStatus(colors)[p.status];
  return (
    <View style={styles.listRow}>
      <Row style={{ justifyContent: 'space-between' }}>
        <View style={{ flex: 1, paddingRight: 10 }}>
          <Text style={styles.listMain}>{t(`cm.method.${p.method}` as StringKey)}{p.tid ? ` · TID ${p.tid}` : ''}</Text>
          <Text style={styles.muted}>{pkDate(p.createdAt)}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={styles.listAmt}>{pkr(p.amount)}</Text>
          {s ? <Text style={[styles.smallPill, { color: s.color, backgroundColor: s.bg }]}>{t(s.key)}</Text> : null}
        </View>
      </Row>
      {p.status === 'rejected' && p.reason ? <Text style={styles.reason}>{p.reason}</Text> : null}
    </View>
  );
}

export function EasypaisaModal({ visible, data, onClose, onSubmitted }: {
  visible: boolean; data: CommissionSummary; onClose: () => void; onSubmitted: (d: CommissionSummary) => void;
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const due = data.commission.payable;
  const [tid, setTid] = useState('');
  const [amount, setAmount] = useState(String(due));
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { if (visible) { setTid(''); setAmount(String(due)); setCopied(false); } }, [visible, due]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const pkg = data.payTo.androidPackage;
  const copy = async () => {
    if (await copyText(data.payTo.easypaisaNumber)) {
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2500);
    } else showAlert(t('ep.accountNumber'), `${data.payTo.easypaisaNumber}\n\n${t('ep.copyFail')}`);
  };
  const openEasypaisa = async () => {
    if (await launchApp(pkg)) return;
    try { await Linking.openURL(`market://details?id=${pkg}`); }
    catch { Linking.openURL(`https://play.google.com/store/apps/details?id=${pkg}`).catch(() => {}); }
  };
  const cleanTid = tid.replace(/\s+/g, '').toUpperCase();
  const amt = Math.round(Number(amount));
  const tidOk = /^[A-Z0-9]{6,20}$/.test(cleanTid);
  const amtOk = amt >= 1 && amt <= due;
  const submit = async () => {
    if (!tidOk) { showAlert(t('ep.title'), t('ep.tidInvalid')); return; }
    setSending(true);
    try { onSubmitted(await api.payEasypaisa(cleanTid, amt)); }
    catch (e: any) { showAlert(t('ep.title'), e.message); }
    finally { setSending(false); }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={[styles.mHeader, { paddingTop: insets.top + 10 }]}>
          <Pressable onPress={onClose} hitSlop={12}><Text style={styles.mClose}>✕</Text></Pressable>
          <Text style={styles.mTitle}>{t('ep.title')}</Text>
        </View>
        <KeyboardAwareScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32 }}>
          <View style={styles.epHero}>
            <Text style={styles.epHeroLabel}>{t('ep.amountLabel')}</Text>
            <Text style={styles.epHeroAmount}>{pkr(due)}</Text>
          </View>

          <Card style={{ marginTop: 14 }}>
            <Row style={{ gap: 10 }}><Text style={styles.stepNo}>1</Text><Text style={styles.stepTitle}>{t('ep.step1')}</Text></Row>
            <View style={styles.acct}>
              <Text style={styles.acctLabel}>{t('ep.accountName')}</Text>
              <Text style={styles.acctValue}>{data.payTo.easypaisaName}</Text>
              <Text style={[styles.acctLabel, { marginTop: 10 }]}>{t('ep.accountNumber')}</Text>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={styles.acctNumber} selectable>{data.payTo.easypaisaNumber.replace(/^(\d{4})(\d{7})$/, '$1 $2')}</Text>
                <Pressable onPress={copy} style={[styles.copyBtn, copied && { backgroundColor: EP_GREEN }]} hitSlop={6}>
                  <Text style={[styles.copyText, copied && { color: '#fff' }]}>{copied ? `✓ ${t('ep.copied')}` : t('ep.copy')}</Text>
                </Pressable>
              </Row>
            </View>
            <Button title={t('ep.openApp')} icon="📲" style={{ marginTop: 12, backgroundColor: EP_GREEN }} onPress={openEasypaisa} />
            <Text style={styles.hint}>{t('ep.openHint')}</Text>
          </Card>

          <Card style={{ marginTop: 14 }}>
            <Row style={{ gap: 10, marginBottom: 12 }}><Text style={styles.stepNo}>2</Text><Text style={styles.stepTitle}>{t('ep.step2')}</Text></Row>
            <Input label={t('ep.tidLabel')} value={tid} onChangeText={setTid} placeholder={t('ep.tidPlaceholder')} autoCapitalize="characters" autoCorrect={false} maxLength={24} />
            <Input label={t('ep.amountPaid')} value={amount} onChangeText={v => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" maxLength={7} />
            <Text style={[styles.hint, { marginTop: -6 }]}>{t('ep.tidHint')}</Text>
            <Button title={t('ep.submit')} style={{ marginTop: 14 }} loading={sending} disabled={!cleanTid || !amtOk} onPress={submit} />
            <Button title={t('ep.cancel')} variant="ghost" style={{ height: 44, marginTop: 4 }} onPress={onClose} />
          </Card>
        </KeyboardAwareScrollView>
      </View>
    </Modal>
  );
}

/** Safepay hosted checkout in a WebView; closes when Safepay sends the captain back to our return/cancel page. */
function SafepayModal({ checkout, onDone }: { checkout: { url: string; returnPrefix: string } | null; onDone: (cancelled: boolean) => void }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const done = useRef(false);
  useEffect(() => { if (checkout) done.current = false; }, [checkout]);
  const handle = (url: string) => {
    if (!checkout || done.current || !url.startsWith(checkout.returnPrefix)) return true;
    done.current = true;
    onDone(url.startsWith(checkout.returnPrefix + 'cancel'));
    return false;
  };
  return (
    <Modal visible={!!checkout} animationType="slide" onRequestClose={() => { if (!done.current) { done.current = true; onDone(true); } }}>
      <View style={{ flex: 1, backgroundColor: colors.card }}>
        <View style={[styles.mHeader, { paddingTop: insets.top + 10 }]}>
          <Pressable onPress={() => { if (!done.current) { done.current = true; onDone(true); } }} hitSlop={12}><Text style={styles.mClose}>✕</Text></Pressable>
          <Text style={styles.mTitle}>{t('sp.title')}</Text>
        </View>
        {checkout ? (
          <WebView
            source={{ uri: checkout.url }}
            style={{ flex: 1 }}
            startInLoadingState
            onShouldStartLoadWithRequest={(req: { url: string }) => handle(req.url)}
            onNavigationStateChange={(s: { url: string }) => { handle(s.url); }}
          />
        ) : null}
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  banner: { borderWidth: 1.5, borderRadius: radius.md, padding: 12, marginBottom: 14 },
  od: { borderWidth: 1.5, borderRadius: radius.lg, padding: 14, marginBottom: 14 },
  odTitle: { fontSize: 16, fontWeight: '900' },
  odText: { fontSize: 14, color: colors.text, marginTop: 4, lineHeight: 20 },
  odBar: { height: 6, borderRadius: 3, backgroundColor: colors.border, marginTop: 10, overflow: 'hidden' },
  odFill: { height: 6, borderRadius: 3 },
  onlineBox: { marginTop: 12, padding: 12, borderRadius: radius.md, backgroundColor: colors.bg },
  bannerTitle: { fontSize: 15, fontWeight: '800' },
  bannerSub: { fontSize: 13, color: colors.text, marginTop: 4, lineHeight: 18 },
  section: { fontSize: 13, fontWeight: '800', color: colors.muted, letterSpacing: 0.6, textTransform: 'uppercase', marginBottom: 8 },
  pill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 99, fontWeight: '800', fontSize: 12, overflow: 'hidden', marginBottom: 8 },
  smallPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 99, fontWeight: '800', fontSize: 11, overflow: 'hidden', marginTop: 4 },
  hero: { borderRadius: radius.lg, padding: 16, marginTop: 4 },
  heroClear: { backgroundColor: colors.successSoft, flexDirection: 'row', alignItems: 'center', gap: 14 },
  heroDue: { backgroundColor: colors.accentSoft, borderWidth: 1, borderColor: colors.warningBorder },
  heroReview: { backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: colors.border },
  check: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.success, alignItems: 'center', justifyContent: 'center' },
  checkText: { color: '#fff', fontSize: 26, fontWeight: '900' },
  heroTitle: { fontSize: 20, fontWeight: '800' },
  heroLabel: { fontSize: 13, fontWeight: '700', color: colors.muted },
  heroAmount: { fontSize: 34, fontWeight: '900', color: colors.warning, marginTop: 2 },
  heroSub: { fontSize: 13, color: colors.text, marginTop: 4, lineHeight: 19 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  stat: { flexBasis: '47%', flexGrow: 1, backgroundColor: colors.bg, borderRadius: radius.md, paddingVertical: 10, paddingHorizontal: 12 },
  statValue: { fontSize: 17, fontWeight: '800', color: colors.text },
  statLabel: { fontSize: 12, color: colors.muted, marginTop: 2 },
  row: { fontSize: 15, color: colors.text, marginTop: 4, lineHeight: 21 },
  strong: { fontWeight: '800', color: colors.text },
  sub: { fontSize: 12, fontWeight: '800', color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 },
  listRow: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border, justifyContent: 'space-between' },
  listMain: { fontSize: 14, fontWeight: '700', color: colors.text },
  listAmt: { fontSize: 15, fontWeight: '800', color: colors.text },
  muted: { fontSize: 13, color: colors.muted, marginTop: 4 },
  link: { color: colors.primary, fontWeight: '700', fontSize: 14, marginTop: 10 },
  reason: { fontSize: 13, color: colors.danger, marginTop: 6 },
  hint: { fontSize: 12, color: colors.muted, marginTop: 8, lineHeight: 17 },
  mHeader: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingBottom: 12, backgroundColor: colors.card, borderBottomWidth: 1, borderBottomColor: colors.border },
  mClose: { fontSize: 22, color: colors.text },
  mTitle: { fontSize: 18, fontWeight: '800', color: colors.text },
  epHero: { backgroundColor: EP_GREEN, borderRadius: radius.lg, padding: 20, alignItems: 'center' },
  epHeroLabel: { color: colors.successSoft, fontSize: 14, fontWeight: '700' },
  epHeroAmount: { color: '#fff', fontSize: 38, fontWeight: '900', marginTop: 4 },
  stepNo: { width: 26, height: 26, borderRadius: 13, backgroundColor: colors.primarySoft, color: colors.primary, textAlign: 'center', lineHeight: 26, fontWeight: '900', overflow: 'hidden' },
  stepTitle: { flex: 1, fontSize: 15, fontWeight: '800', color: colors.text },
  acct: { marginTop: 12, padding: 14, borderRadius: radius.md, backgroundColor: colors.bg },
  acctLabel: { fontSize: 12, color: colors.muted, fontWeight: '700' },
  acctValue: { fontSize: 17, fontWeight: '800', color: colors.text, marginTop: 2 },
  acctNumber: { fontSize: 22, fontWeight: '900', color: colors.text, letterSpacing: 1, marginTop: 2 },
  copyBtn: { borderWidth: 1.5, borderColor: EP_GREEN, borderRadius: 99, paddingHorizontal: 14, paddingVertical: 6 },
  copyText: { color: EP_GREEN, fontWeight: '800', fontSize: 13 },
}));
