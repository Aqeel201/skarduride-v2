// OTA 2026-12-17: waiting charge timer (both apps), rider's ride code card, "Please give me 5 min" (rider asks, captain
// answers), captain's ride-code entry sheet, fare breakdown on the receipt, search auto-cancel countdown.
// JS only (RN Modal / TextInput / timers): ships over the air. Pure rules in ./waitLogic.ts.
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';
import { Button, Row } from '../components/ui';
import { useT } from '../i18n/LanguageContext';
import { makeStyles, radius, useTheme } from '../theme';
import type { Ride } from '../types';
import { pkr } from '../utils/format';
import { cleanOtp, clockOffset, extraMinutes, fareLines, liveWait, mmss, otpReady, searchLeftSec, spacedCode } from './waitLogic';

/** Server-clock "now" that ticks every second while `on`. */
function useServerNow(serverTime: string | undefined, on: boolean): number {
  const offset = useRef(0);
  useEffect(() => { if (serverTime) offset.current = clockOffset(serverTime, Date.now()); }, [serverTime]);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => setTick(x => x + 1), 1000);
    return () => clearInterval(id);
  }, [on]);
  return Date.now() + offset.current;
}

/** Rider: big 4-digit code to tell the captain. */
export function RideCodeCard({ code, style }: { code: string; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const { t } = useT();
  return (
    <View style={[styles.codeCard, style]} testID="ride-code">
      <View style={{ flex: 1 }}>
        <Text style={styles.codeTitle}>🔐 {t('wt.codeTitle')}</Text>
        <Text style={styles.codeSub}>{t('wt.codeSub')}</Text>
      </View>
      <Text style={styles.code} accessibilityLabel={`${t('wt.codeTitle')} ${spacedCode(code)}`} selectable>{spacedCode(code)}</Text>
    </View>
  );
}

/** Live waiting timer for both apps. Rider: free time left / charge. Captain: same, worded for the captain. */
export function WaitTimer({ ride, role, style }: { ride: Ride; role: 'rider' | 'captain'; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { t } = useT();
  const w = ride.waiting;
  const ticking = !!w && (w.phase === 'free' || w.phase === 'charging');
  const now = useServerNow(ride.serverTime, ticking);
  const lw = liveWait(w, now);
  if (!w || !lw) return null;
  if (lw.phase === 'enroute') {
    return role === 'rider' ? (
      <View style={[styles.waitBox, style]} testID="wait-terms"><Text style={styles.waitSub}>⏱️ {t('wt.enroute', { min: w.freeMin, rate: pkr(w.ratePkr) })}</Text></View>
    ) : null;
  }
  if (lw.phase === 'done') return null;
  const charging = lw.phase === 'charging';
  return (
    <View style={[styles.waitBox, charging && { backgroundColor: colors.warningSoft }, style]} testID="wait-timer">
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={[styles.waitTitle, charging && { color: colors.warning }]} numberOfLines={2}>
          {charging
            ? (role === 'captain' ? `⏱️ ${t('wt.capCharging', { amount: pkr(lw.charge), rate: pkr(w.ratePkr) })}` : `⏱️ ${t('wt.charging', { amount: pkr(lw.charge) })}`)
            : (role === 'captain' ? `⏳ ${t('wt.capFree', { t: mmss(lw.freeLeftSec) })}` : `⏳ ${t('wt.freeLeft', { t: mmss(lw.freeLeftSec) })}`)}
        </Text>
      </Row>
      <Text style={styles.waitSub}>
        {t('wt.waited', { t: mmss(lw.waitedSec) })} · {charging ? t('wt.next', { rate: pkr(w.ratePkr), t: mmss(lw.nextInSec) }) : t('wt.rate', { rate: pkr(w.ratePkr), min: w.freeMin })}
      </Text>
    </View>
  );
}

/** Rider: "Please give me 5 min" button, then the captain's answer. */
export function AskMoreTime({ ride, onAsk, busy }: { ride: Ride; onAsk: () => void; busy?: boolean }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { t } = useT();
  const w = ride.waiting;
  if (!w || !['accepted', 'arriving'].includes(ride.status)) return null;
  const n = extraMinutes(w);
  if (w.extend === 'none') return w.canAskMore && n > 0 ? <Button title={t('wt.askMore', { n })} variant="outline" onPress={onAsk} loading={busy} style={{ marginTop: 10, height: 44 }} testID="ask-more" /> : null;
  const text = w.extend === 'pending' ? t('wt.askSent', { n }) : w.extend === 'accepted' ? t('wt.askYes', { min: w.extendedMin }) : t('wt.askNo');
  const color = w.extend === 'accepted' ? colors.success : w.extend === 'declined' ? colors.warning : colors.info;
  return <Text style={[styles.askState, { color }]} testID="ask-more-state">{text}</Text>;
}

/** Captain: Yes / No to the rider's request for more time. */
export function AnswerMoreTime({ ride, onAnswer, busy }: { ride: Ride; onAnswer: (yes: boolean) => void; busy?: boolean }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { t } = useT();
  const w = ride.waiting;
  if (!w || !['accepted', 'arriving'].includes(ride.status)) return null;
  if (w.extend === 'accepted') return <Text style={[styles.askState, { color: colors.success }]}>✅ {t('wt.capYes', { min: w.extendedMin })}</Text>;
  if (w.extend !== 'pending') return null;
  return (
    <View style={styles.askCard} testID="answer-more">
      <Text style={styles.askTitle}>⏳ {t('wt.capAsk', { name: ride.passenger?.name ?? '', n: extraMinutes(w) })}</Text>
      <Text style={styles.waitSub}>{t('wt.capAskSub', { min: w.extendedMin, free: w.baseFreeMin })}</Text>
      <Row style={{ gap: 10, marginTop: 10 }}>
        <Button title={t('wt.no')} variant="outline" onPress={() => onAnswer(false)} disabled={busy} style={{ flex: 1, height: 44 }} testID="answer-no" />
        <Button title={t('wt.yes')} onPress={() => onAnswer(true)} loading={busy} style={{ flex: 1.4, height: 44 }} testID="answer-yes" />
      </Row>
    </View>
  );
}

/** Captain: type the rider's 4-digit code to start the trip. */
export function StartCodeSheet({ visible, onClose, onSubmit, busy, error, attemptsLeft }: {
  visible: boolean; onClose: () => void; onSubmit: (code: string) => void; busy?: boolean; error?: string; attemptsLeft?: number;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { t } = useT();
  const [code, setCode] = useState('');
  useEffect(() => { if (visible) setCode(''); }, [visible]);
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.backdrop}>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
        <View style={styles.sheet} testID="start-code-sheet">
          <Text style={styles.sheetTitle}>🔐 {t('wt.otpTitle')}</Text>
          <Text style={styles.waitSub}>{t('wt.otpSub')}</Text>
          <TextInput value={code} onChangeText={v => setCode(cleanOtp(v))} keyboardType="number-pad" maxLength={4} autoFocus
            placeholder="••••" placeholderTextColor={colors.subtle} style={styles.otpInput} testID="start-code-input"
            onSubmitEditing={() => otpReady(code) && onSubmit(code)} />
          {error ? <Text style={styles.err} testID="start-code-error">{error}</Text> : null}
          {attemptsLeft != null && attemptsLeft < 5 && !error ? <Text style={styles.waitSub}>{t('wt.otpLeft', { n: attemptsLeft })}</Text> : null}
          <Button title={t('c.startTrip')} onPress={() => onSubmit(code)} disabled={!otpReady(code)} loading={busy} style={{ marginTop: 14 }} testID="start-code-submit" />
          <Button title={t('common.cancel')} variant="ghost" onPress={onClose} style={{ height: 42 }} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Receipt: trip fare + waiting (+ discount) = total. Nothing when there was no waiting charge. */
export function FareBreakdown({ ride, style }: { ride: Ride; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const { t } = useT();
  const lines = fareLines(ride);
  if (!lines.length) return ride.waiting?.waived ? <Text style={[styles.waitSub, { textAlign: 'center' }]}>{t('wt.waived')}</Text> : null;
  return (
    <View style={[styles.breakdown, style]} testID="fare-breakdown">
      {lines.map(l => (
        <Row key={l.key} style={{ justifyContent: 'space-between', paddingVertical: 3 }}>
          <Text style={[styles.bLabel, l.key === 'total' && styles.bTotal]}>
            {l.key === 'base' ? t('fare.base') : l.key === 'wait' ? t('fare.wait', { min: l.minutes ?? 0 }) : l.key === 'discount' ? t('fare.discount') : t('fare.total')}
          </Text>
          <Text style={[styles.bValue, l.key === 'total' && styles.bTotal]}>{l.amount < 0 ? `- ${pkr(-l.amount)}` : pkr(l.amount)}</Text>
        </Row>
      ))}
    </View>
  );
}

/** Rider, while searching: "Auto-cancels in 12:34 if no captain accepts (no fee)". */
export function SearchCountdown({ ride }: { ride: Ride }) {
  const styles = useStyles();
  const { t } = useT();
  const now = useServerNow(ride.serverTime, ride.status === 'searching');
  const left = searchLeftSec(ride, now);
  if (left == null) return null;
  return <Text style={[styles.waitSub, { marginTop: 8 }]} testID="search-countdown">⌛ {t('p.searchLeft', { t: mmss(left) })}</Text>;
}

const useStyles = makeStyles((colors, shadow) => ({
  codeCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.primarySoft, borderRadius: radius.md, paddingVertical: 10, paddingHorizontal: 12, marginTop: 10 },
  codeTitle: { color: colors.primary, fontWeight: '900', fontSize: 14 },
  codeSub: { color: colors.muted, fontSize: 12, marginTop: 2, lineHeight: 16 },
  code: { color: colors.primary, fontWeight: '900', fontSize: 28, letterSpacing: 2 },
  waitBox: { backgroundColor: colors.bg, borderRadius: radius.md, paddingVertical: 9, paddingHorizontal: 12, marginTop: 10 },
  waitTitle: { color: colors.text, fontWeight: '800', fontSize: 14, flex: 1 },
  waitSub: { color: colors.muted, fontSize: 12, marginTop: 3, lineHeight: 16 },
  askState: { fontWeight: '800', fontSize: 13, marginTop: 10 },
  askCard: { backgroundColor: colors.accentSoft, borderRadius: radius.md, padding: 12, marginTop: 10 },
  askTitle: { color: colors.text, fontWeight: '800', fontSize: 14 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: 20, paddingBottom: 28, ...shadow },
  sheetTitle: { fontSize: 20, fontWeight: '800', color: colors.text },
  otpInput: { marginTop: 14, height: 64, borderRadius: radius.md, borderWidth: 2, borderColor: colors.primary, backgroundColor: colors.bg, color: colors.text, fontSize: 32, fontWeight: '900', textAlign: 'center', letterSpacing: 16 },
  err: { color: colors.danger, fontWeight: '700', marginTop: 8 },
  breakdown: { alignSelf: 'stretch', backgroundColor: colors.bg, borderRadius: radius.md, paddingVertical: 8, paddingHorizontal: 12, marginTop: 10 },
  bLabel: { color: colors.muted, fontSize: 14 },
  bValue: { color: colors.text, fontSize: 14, fontWeight: '700' },
  bTotal: { color: colors.text, fontWeight: '900', fontSize: 15 },
}));
