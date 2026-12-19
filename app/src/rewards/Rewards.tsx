// v2.3 P5 rewards UI: rider welcome banner + struck-through price, captain challenge card, and a confetti
// celebration (pure Animated, no native module, so it works in every build incl. the current APKs' JS update path).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Dimensions, Easing, Modal, Platform, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { api } from '../api/client';
import { useT } from '../i18n/LanguageContext';
import { useLive } from '../live/useLive';
import { makeStyles, radius, useTheme } from '../theme';
import type { BonusItem, CaptainChallenge, CaptainOffer, Rewards } from '../types';
import { pkr } from '../utils/format';
import { challengeBar, challengeDaysLeft, challengeEndLabel, challengeHeadline, confettiPieces, offerName, offerNextLine, offerTimeLeft, peakLabel, sortOffers, welcomeDots } from './logic';

const NATIVE = Platform.OS !== 'web';

/** Rewards for this user, kept fresh (tab focus, 30 s while visible, after a ride / reward push). Never throws. */
export function useRewards(enabled = true) {
  const [data, setData] = useState<Rewards | null>(null);
  const load = useCallback(() => api.rewards().then(setData).catch(() => {}), []);
  useLive(load, { kind: 'list', keys: ['rewards', 'history', 'earnings'], enabled });
  return { data, load };
}

/** Big price with the old price struck through next to it. */
export function PriceTag({ now, was, size = 17, color, style, testID }: { now: number; was: number | null; size?: number; color?: string; style?: StyleProp<ViewStyle>; testID?: string }) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <View style={[{ alignItems: 'flex-end' }, style]} testID={testID}>
      {was != null ? <Text style={styles.was}>{pkr(was)}</Text> : null}
      <Text style={{ fontSize: size, fontWeight: '800', color: was != null ? colors.success : color ?? colors.text } as TextStyle}>{pkr(now)}</Text>
    </View>
  );
}

/** Rider home: "3 rides pe Rs 150 off 🎉" with one dot per ride. */
export function WelcomeBanner({ amount, used, total, compact }: { amount: number; used: number; total: number; compact?: boolean }) {
  const styles = useStyles();
  const { t } = useT();
  const left = Math.max(0, total - used);
  const wiggle = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const a = Animated.loop(Animated.sequence([
      Animated.delay(2400),
      Animated.timing(wiggle, { toValue: 1, duration: 120, useNativeDriver: NATIVE }),
      Animated.timing(wiggle, { toValue: -1, duration: 160, useNativeDriver: NATIVE }),
      Animated.timing(wiggle, { toValue: 0, duration: 120, useNativeDriver: NATIVE }),
    ]));
    a.start(); return () => a.stop();
  }, [wiggle]);
  const rotate = wiggle.interpolate({ inputRange: [-1, 1], outputRange: ['-12deg', '12deg'] });
  return (
    <View style={[styles.welcome, compact && { paddingVertical: 10 }]} testID="welcome-banner" accessibilityRole="summary"
      accessibilityLabel={t(left === 1 ? 'rw.w.titleOne' : 'rw.w.title', { n: left, amount: pkr(amount) })}>
      <View style={styles.blobA} /><View style={styles.blobB} />
      <Animated.Text style={[styles.gift, { transform: [{ rotate }] }]}>🎁</Animated.Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.welcomeTitle}>{t(left === 1 ? 'rw.w.titleOne' : 'rw.w.title', { n: left, amount: pkr(amount) })}</Text>
        {!compact ? <Text style={styles.welcomeSub}>{t('rw.w.sub')}</Text> : null}
        <View style={styles.dotsRow}>
          {welcomeDots(used, total).map((d, i) => <View key={i} style={[styles.wDot, d === 'used' && styles.wDotUsed, d === 'next' && styles.wDotNext]} />)}
          <Text style={styles.dotsText}>{t('rw.w.used', { used, total })}</Text>
        </View>
      </View>
    </View>
  );
}

/** Small pill on the ride card / booking button: "🎉 Welcome offer · 2/3". */
export function RewardPill({ n, of, amount, style }: { n: number; of: number; amount: number; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const { t } = useT();
  return <View style={[styles.pill, style]} testID="reward-pill"><Text style={styles.pillText}>🎉 {t('rw.pill', { amount: pkr(amount), n, of })}</Text></View>;
}

/** Captain: weekly challenge with a progress bar and tier flags (like Careem / Yango quests). */
export function ChallengeCard({ ch, style }: { ch: CaptainChallenge; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { t } = useT();
  const bar = challengeBar(ch);
  const h = challengeHeadline(ch);
  const fill = useRef(new Animated.Value(0)).current;
  useEffect(() => { Animated.timing(fill, { toValue: bar.fill, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start(); }, [bar.fill, fill]);
  const width = fill.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  const d = challengeDaysLeft(ch);
  const ends = challengeEndLabel(ch.endsAt ?? ch.to);
  return (
    <View style={[styles.challenge, style]} testID="challenge-card">
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={styles.chKicker}>🏆 {t(ch.period === 'day' ? 'rw.c.titleDay' : ch.period === 'month' ? 'rw.c.titleMonth' : 'rw.c.title')}</Text>
        <Text style={styles.chDays}>{ch.done ? t('rw.c.allDone') : d == null ? '' : d <= 1 ? t('rw.c.lastDay') : t('rw.c.days', { n: d })}</Text>
      </View>
      <Text style={styles.chHead}>{t(h.key, { n: h.n ?? 0, bonus: pkr(h.bonus ?? 0) })}</Text>
      <View style={styles.track}>
        <Animated.View style={[styles.trackFill, { width, backgroundColor: ch.done ? colors.success : colors.accent }]} />
        {bar.marks.map(m => (
          <View key={m.rides} style={[styles.mark, { left: `${Math.min(97, m.at * 100)}%` }]}>
            <View style={[styles.markDot, m.reached && { backgroundColor: colors.success, borderColor: colors.success }]}>
              <Text style={styles.markDotText}>{m.reached ? '✓' : ''}</Text>
            </View>
          </View>
        ))}
      </View>
      <View style={styles.tiers}>
        {bar.marks.map(m => (
          <View key={m.rides} style={[styles.tier, m.reached && styles.tierDone]}>
            <Text style={[styles.tierRides, m.reached && { color: colors.success }]}>{t('rw.c.rides', { n: m.rides })}</Text>
            <Text style={[styles.tierBonus, m.reached && { color: colors.success }]}>{m.reached ? '✓ ' : '+'}{pkr(m.bonus)}</Text>
          </View>
        ))}
      </View>
      <Text style={styles.chFoot}>{t('rw.c.count', { n: ch.count })}{ch.credited > 0 ? `  ·  ${t('rw.c.earned', { amount: pkr(ch.credited) })}` : ''}</Text>
      {ends ? <Text style={styles.chRule} testID="challenge-ends">{t('rw.c.ends', { date: ends })}</Text> : null}
      <Text style={styles.chRule}>{t('rw.c.rule', { km: ch.minKm, n: ch.maxPerRider })}</Text>
    </View>
  );
}

/** 19 Dec 2026: one bonus offer (Daily quest / Weekly challenge / New captain welcome / admin-made). Several run at once. */
export function OfferCard({ o, style }: { o: CaptainOffer; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { t, lang } = useT();
  const bar = challengeBar(o);
  const h = challengeHeadline(o);
  const fill = useRef(new Animated.Value(0)).current;
  useEffect(() => { Animated.timing(fill, { toValue: bar.fill, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start(); }, [bar.fill, fill]);
  const width = fill.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  const left = offerTimeLeft(o);
  const nextLine = offerNextLine(o);
  const peak = peakLabel(o.hours);
  const icon = o.oneTime ? '🎉' : o.days === 1 ? '☀️' : '🏆';
  return (
    <View style={[styles.challenge, o.oneTime && styles.offerWelcome, style]} testID={`offer-${o.id}`}>
      {o.oneTime ? <View style={styles.newBadge}><Text style={styles.newBadgeText}>{t('rw.o.newBadge')}</Text></View> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text style={[styles.chKicker, { flex: 1 }]} numberOfLines={1}>{icon} {offerName(o, lang).toUpperCase()}</Text>
        <Text style={styles.chDays}>{o.done ? t('rw.c.allDone') : !left ? '' : left.unit === 'min' ? t('rw.o.minsLeft', { n: left.n }) : left.unit === 'h' ? t('rw.o.hoursLeft', { n: left.n }) : left.n <= 1 ? t('rw.c.lastDay') : t('rw.c.days', { n: left.n })}</Text>
      </View>
      <Text style={styles.chHead}>{t(h.key, { n: h.n ?? 0, bonus: pkr(h.bonus ?? 0) })}</Text>
      <View style={styles.track}>
        <Animated.View style={[styles.trackFill, { width, backgroundColor: o.done ? colors.success : colors.accent }]} />
        {bar.marks.map(m => (
          <View key={m.rides} style={[styles.mark, { left: `${Math.min(97, m.at * 100)}%` }]}>
            <View style={[styles.markDot, m.reached && { backgroundColor: colors.success, borderColor: colors.success }]}>
              <Text style={styles.markDotText}>{m.reached ? '✓' : ''}</Text>
            </View>
          </View>
        ))}
      </View>
      <View style={styles.tiers}>
        {bar.marks.map(m => (
          <View key={m.rides} style={[styles.tier, m.reached && styles.tierDone]}>
            <Text style={[styles.tierRides, m.reached && { color: colors.success }]}>{t('rw.c.rides', { n: m.rides })}</Text>
            <Text style={[styles.tierBonus, m.reached && { color: colors.success }]}>{m.reached ? '✓ ' : '+'}{pkr(m.bonus)}</Text>
          </View>
        ))}
      </View>
      <Text style={styles.chFoot}>{t('rw.c.count', { n: o.count })}{o.credited > 0 ? `  ·  ${t('rw.c.earned', { amount: pkr(o.credited) })}` : ''}</Text>
      {peak ? <Text style={styles.chRule}>⏰ {t('rw.o.peak', peak)}</Text> : null}
      {nextLine ? <Text style={styles.chRule} testID={`offer-${o.id}-next`}>{t(nextLine.key, { date: nextLine.date ?? '' })}{!o.oneTime && o.days > 1 ? `  ·  ${t('rw.o.round', { n: o.round })}` : ''}</Text> : null}
    </View>
  );
}

/** All running offers as cards (welcome first, then daily, weekly, longer). Falls back to nothing when none. */
export function OffersList({ offers, minKm, maxPerRider, style }: { offers: CaptainOffer[]; minKm?: number; maxPerRider?: number; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const { t } = useT();
  const list = sortOffers(offers);
  if (!list.length) return null;
  return (
    <View style={style} testID="offers-list">
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
        <Text style={styles.offersTitle}>🎁 {t('rw.o.title')}</Text>
        <Text style={styles.chDays}>{t('rw.o.count', { n: list.length })}</Text>
      </View>
      {list.map(o => <OfferCard key={o.id} o={o} style={{ marginBottom: 10 }} />)}
      {minKm != null && maxPerRider != null ? <Text style={[styles.chRule, { marginTop: 0 }]}>{t('rw.o.rule', { km: minKm, n: maxPerRider })}</Text> : null}
    </View>
  );
}

export function BonusList({ items }: { items: BonusItem[] }) {
  const styles = useStyles();
  const { t, lang } = useT();
  if (!items.length) return null;
  return (
    <View style={{ marginTop: 8 }} testID="bonus-history">
      {items.slice(0, 5).map(b => (
        <View key={b.id} style={styles.bonusRow}>
          <Text style={styles.bonusMain} numberOfLines={1}>🏆 {b.offerName ? t('rw.c.bonusRowOffer', { name: offerName(b, lang), n: b.tier }) : t('rw.c.bonusRow', { n: b.tier })}</Text>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.bonusAmt}>+{pkr(b.amount)}</Text>
            <Text style={styles.bonusState}>{b.paid ? t('rw.paid') : t('rw.due')}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

// ---------------- celebration ----------------
function Confetti({ run, count = 36, seed = 7 }: { run: number; count?: number; seed?: number }) {
  const { width, height } = Dimensions.get('window');
  const pieces = useMemo(() => confettiPieces(count, seed + run), [count, seed, run]);
  const anims = useRef(pieces.map(() => new Animated.Value(0))).current;
  useEffect(() => {
    if (!run) return;
    anims.forEach(a => a.setValue(0));
    Animated.parallel(anims.map((a, i) => Animated.timing(a, { toValue: 1, duration: 1900 + (i % 5) * 160, delay: pieces[i].delay, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }))).start();
  }, [run]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!run) return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {pieces.map((p, i) => {
        const a = anims[i];
        return (
          <Animated.View key={i} style={{
            position: 'absolute', left: p.x * width, top: -20, width: p.size, height: p.round ? p.size : p.size * 1.8, borderRadius: p.round ? p.size : 2, backgroundColor: p.color,
            opacity: a.interpolate({ inputRange: [0, 0.8, 1], outputRange: [1, 1, 0] }),
            transform: [
              { translateY: a.interpolate({ inputRange: [0, 1], outputRange: [0, height * 0.85] }) },
              { translateX: a.interpolate({ inputRange: [0, 1], outputRange: [0, p.drift] }) },
              { rotate: a.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${p.spin}deg`] }) },
            ],
          }} />
        );
      })}
    </View>
  );
}

export type CelebrationInfo = { emoji: string; title: string; amount?: string; sub: string; cta?: string } | null;
/** Full-screen confetti + a reward card. Tap anywhere or the button to close; closes itself after 6 s. */
export function Celebration({ info, onClose }: { info: CelebrationInfo; onClose: () => void }) {
  const styles = useStyles();
  const { t } = useT();
  const [run, setRun] = useState(0);
  const pop = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!info) return;
    setRun(r => r + 1);
    pop.setValue(0);
    Animated.spring(pop, { toValue: 1, friction: 5, tension: 80, useNativeDriver: NATIVE }).start();
    const tm = setTimeout(onClose, 6000);
    return () => clearTimeout(tm);
  }, [info]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!info) return null;
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.scrim} onPress={onClose} testID="celebration">
        <Confetti run={run} />
        <Animated.View style={[styles.celebCard, { transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }], opacity: pop }]}>
          <Text style={styles.celebEmoji}>{info.emoji}</Text>
          <Text style={styles.celebTitle}>{info.title}</Text>
          {info.amount ? <Text style={styles.celebAmount}>{info.amount}</Text> : null}
          <Text style={styles.celebSub}>{info.sub}</Text>
          <Pressable style={styles.celebBtn} onPress={onClose}><Text style={styles.celebBtnText}>{info.cta ?? t('rw.yay')}</Text></Pressable>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  was: { fontSize: 12, color: colors.subtle, textDecorationLine: 'line-through', fontWeight: '600' },
  welcome: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.accentSoft, borderRadius: radius.lg, padding: 14, overflow: 'hidden', borderWidth: 1, borderColor: colors.warningBorder },
  blobA: { position: 'absolute', right: -24, top: -30, width: 90, height: 90, borderRadius: 45, backgroundColor: colors.accent, opacity: 0.18 },
  blobB: { position: 'absolute', right: 40, bottom: -36, width: 60, height: 60, borderRadius: 30, backgroundColor: colors.primary, opacity: 0.12 },
  gift: { fontSize: 34 },
  welcomeTitle: { fontSize: 17, fontWeight: '900', color: colors.text },
  welcomeSub: { fontSize: 13, color: colors.muted, marginTop: 2 },
  dotsRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  wDot: { width: 18, height: 8, borderRadius: 4, backgroundColor: colors.border },
  wDotUsed: { backgroundColor: colors.accent },
  wDotNext: { backgroundColor: colors.primary },
  dotsText: { fontSize: 12, fontWeight: '800', color: colors.muted, marginLeft: 4 },
  pill: { alignSelf: 'flex-start', backgroundColor: colors.accentSoft, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 5, borderWidth: 1, borderColor: colors.warningBorder },
  pillText: { fontSize: 12, fontWeight: '800', color: colors.warning },
  challenge: { backgroundColor: colors.card, borderRadius: radius.lg, padding: 16, borderWidth: 1, borderColor: colors.border, ...shadow },
  chKicker: { fontSize: 13, fontWeight: '900', color: colors.warning, letterSpacing: 0.3 },
  chDays: { fontSize: 12, fontWeight: '700', color: colors.muted },
  chHead: { fontSize: 18, fontWeight: '900', color: colors.text, marginTop: 6 },
  track: { height: 12, borderRadius: 6, backgroundColor: colors.segment, marginTop: 16, marginBottom: 6, justifyContent: 'center' },
  trackFill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 6 },
  mark: { position: 'absolute', marginLeft: -11 },
  markDot: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.card, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  markDotText: { color: '#fff', fontSize: 11, fontWeight: '900' },
  tiers: { flexDirection: 'row', gap: 8, marginTop: 10 },
  tier: { flex: 1, backgroundColor: colors.bg, borderRadius: radius.sm, paddingVertical: 8, alignItems: 'center' },
  tierDone: { backgroundColor: colors.successSoft },
  tierRides: { fontSize: 12, fontWeight: '700', color: colors.muted },
  tierBonus: { fontSize: 15, fontWeight: '900', color: colors.text, marginTop: 2 },
  chFoot: { fontSize: 13, color: colors.text, fontWeight: '700', marginTop: 10 },
  chRule: { fontSize: 11, color: colors.subtle, marginTop: 3 },
  offersTitle: { fontSize: 13, fontWeight: '900', color: colors.text, letterSpacing: 0.3 },
  offerWelcome: { borderColor: colors.warningBorder, backgroundColor: colors.accentSoft },
  newBadge: { alignSelf: 'flex-start', backgroundColor: colors.accent, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3, marginBottom: 8 },
  newBadgeText: { fontSize: 11, fontWeight: '900', color: '#1B1300', letterSpacing: 0.4 },
  bonusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border },
  bonusMain: { color: colors.text, fontWeight: '600', flex: 1 },
  bonusAmt: { color: colors.success, fontWeight: '800' },
  bonusState: { color: colors.muted, fontWeight: '600', fontSize: 12 },
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 28 },
  celebCard: { backgroundColor: colors.card, borderRadius: radius.xl, padding: 24, alignItems: 'center', alignSelf: 'stretch', maxWidth: 380, ...shadow },
  celebEmoji: { fontSize: 56 },
  celebTitle: { fontSize: 22, fontWeight: '900', color: colors.text, marginTop: 6, textAlign: 'center' },
  celebAmount: { fontSize: 40, fontWeight: '900', color: colors.success, marginTop: 4 },
  celebSub: { fontSize: 15, color: colors.muted, textAlign: 'center', marginTop: 8, lineHeight: 21 },
  celebBtn: { marginTop: 18, backgroundColor: colors.accent, borderRadius: 99, paddingHorizontal: 28, paddingVertical: 12 },
  celebBtnText: { fontSize: 16, fontWeight: '900', color: '#1B1300' },
}));
