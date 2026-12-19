// 20 Dec 2026 "Offer your fare" UI. Rider: price stepper on the choose-ride sheet + counter-offers while searching.
// Captain: "Rider offers Rs X (-12%)" chip + Counter quick picks on each request.
import { useState } from 'react';
import { Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { api } from '../api/client';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/ui';
import { showAlert } from '../dialog/Dialog';
import { useT } from '../i18n/LanguageContext';
import { makeStyles, radius } from '../theme';
import type { CounterOffer, Ride, RideRequest } from '../types';
import { km, pkr } from '../utils/format';
import { clampOffer, counterList, counterPicks, offerDiff, offerHint, offerPct, raisePicks, stepOffer, type OfferRange } from './logic';

/** Rider, choose-ride sheet: "Your fare [-] Rs 1,070 [+]" with quick picks and a hint. */
export function OfferPicker({ range, base, value, onChange, style }: { range: OfferRange; base: number; value: number; onChange: (v: number) => void; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const { t } = useT();
  const hint = offerHint(value, base);
  const pct = offerPct(value, base);
  return (
    <View style={[styles.box, style]} testID="offer-picker">
      <Text style={styles.title}>💬 {t('of.yourFare')}</Text>
      <View style={styles.stepRow}>
        <Pressable style={[styles.step, value <= range.min && styles.stepOff]} onPress={() => onChange(stepOffer(value, -1, range.min, range.max))} accessibilityRole="button" accessibilityLabel={t('of.lower')} testID="offer-minus"><Text style={styles.stepText}>−</Text></Pressable>
        <Text style={styles.amount} testID="offer-amount">{pkr(value)}</Text>
        <Pressable style={[styles.step, value >= range.max && styles.stepOff]} onPress={() => onChange(stepOffer(value, 1, range.min, range.max))} accessibilityRole="button" accessibilityLabel={t('of.higher')} testID="offer-plus"><Text style={styles.stepText}>+</Text></Pressable>
      </View>
      <View style={styles.picks}>
        {range.picks.map(p => (
          <Pressable key={p} style={[styles.pick, p === value && styles.pickOn]} onPress={() => onChange(clampOffer(p, range.min, range.max))} testID={`offer-pick-${p}`}>
            <Text style={[styles.pickText, p === value && styles.pickTextOn]}>{pkr(p)}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={[styles.hint, hint.tone === 'low' ? styles.hintLow : hint.tone === 'high' ? styles.hintGood : null]} testID="offer-hint">
        {t('of.normalIs', { fare: pkr(base), pct })} · {t(hint.key)}
      </Text>
    </View>
  );
}

/** Rider, while searching: captains' counters (Accept / Decline) and quick "raise my offer" buttons. */
export function CounterOffers({ ride, onRide }: { ride: Ride; onRide: (r: Ride) => void }) {
  const styles = useStyles();
  const { t } = useT();
  const [busy, setBusy] = useState<string | null>(null);
  const counters = counterList(ride);
  const raises = raisePicks(ride);
  if (ride.status !== 'searching' || !ride.offer) return null;
  const run = async (key: string, fn: () => Promise<{ ride: Ride }>) => {
    setBusy(key);
    try { onRide((await fn()).ride); }
    catch (e: any) { if (e?.data?.ride) onRide(e.data.ride); showAlert(t('of.title'), e.message); }
    finally { setBusy(null); }
  };
  return (
    <View testID="offer-panel">
      <Text style={styles.mine} testID="offer-mine">{t('of.myOffer', { fare: pkr(ride.fareFull ?? ride.fare), pct: ride.offer.pct })}</Text>
      {counters.length ? <Text style={styles.sectionTitle}>{t('of.counters')}</Text> : <Text style={styles.waiting}>{t('of.waiting')}</Text>}
      {counters.map((c, i) => <CounterCard key={c.id} c={c} first={i === 0} busy={busy} base={ride.offer!.baseFare}
        onAccept={() => run('a' + c.id, () => api.acceptCounter(ride.id, c.id))} onDecline={() => run('d' + c.id, () => api.declineCounter(ride.id, c.id))} />)}
      {raises.length ? (
        <View style={{ marginTop: 10 }}>
          <Text style={styles.raiseTitle}>{t('of.raiseTitle')}</Text>
          <View style={styles.picks}>
            {raises.map(a => (
              <Pressable key={a} style={styles.pick} disabled={!!busy} onPress={() => run('r' + a, () => api.raiseOffer(ride.id, a))} testID={`offer-raise-${a}`}>
                <Text style={styles.pickText}>{busy === 'r' + a ? '…' : `${pkr(a)}`}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

function CounterCard({ c, first, busy, base, onAccept, onDecline }: { c: CounterOffer; first: boolean; busy: string | null; base: number; onAccept: () => void; onDecline: () => void }) {
  const styles = useStyles();
  const { t } = useT();
  const v = c.captain.vehicle;
  return (
    <View style={[styles.counter, first && styles.counterFirst]} testID="counter-card">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Avatar name={c.captain.name} uri={c.captain.avatarUrl} size={38} />
        <View style={{ flex: 1 }}>
          <Text style={styles.capName} numberOfLines={1}>{c.captain.name}  <Text style={styles.star}>★ {c.captain.rating.toFixed(1)}</Text></Text>
          <Text style={styles.capMeta} numberOfLines={1}>{[v?.color, v?.model].filter(Boolean).join(' ')}{c.captain.awayKm != null ? `${v ? ' · ' : ''}${t('of.away', { km: km(c.captain.awayKm) })}` : ''}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={styles.price} testID="counter-amount">{pkr(c.amount)}</Text>
          <Text style={styles.capMeta}>{offerPct(c.amount, base)}%</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
        <Button title={t('of.decline')} variant="outline" onPress={onDecline} disabled={!!busy} loading={busy === 'd' + c.id} style={{ flex: 1, height: 42 }} testID="counter-decline" />
        <Button title={t('of.accept', { fare: pkr(c.amount) })} onPress={onAccept} disabled={!!busy} loading={busy === 'a' + c.id} style={{ flex: 1.4, height: 42 }} testID="counter-accept" />
      </View>
    </View>
  );
}

/** Captain request card: the rider's price vs normal, and Counter quick picks. */
export function CaptainOffer({ r, onCountered }: { r: RideRequest; onCountered?: () => void }) {
  const styles = useStyles();
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [sent, setSent] = useState<number | null>(null);
  const o = r.offer;
  if (!o) return null;
  const diff = offerDiff(o);
  const picks = counterPicks(o);
  const mine = sent ?? (o.counter && !o.counter.stale ? o.counter.amount : null);
  const send = async (a: number) => {
    setBusy(a);
    try { await api.counterRide(r.id, a); setSent(a); setOpen(false); onCountered?.(); }
    catch (e: any) { showAlert(t('of.title'), e.message); }
    finally { setBusy(null); }
  };
  return (
    <View testID="req-offer">
      {diff !== 0 ? (
        <View style={[styles.chip, diff < 0 ? styles.chipLow : styles.chipHigh]}>
          <Text style={[styles.chipText, diff < 0 ? styles.chipTextLow : styles.chipTextHigh]}>{t(diff < 0 ? 'of.capLow' : 'of.capHigh', { pct: Math.abs(o.pct - 100), normal: pkr(o.baseFare) })}</Text>
        </View>
      ) : null}
      {mine != null ? <Text style={styles.sent} testID="req-counter-sent">💬 {t('of.capSent', { fare: pkr(mine) })}</Text> : null}
      {picks.length ? (
        <View>
          <Pressable onPress={() => setOpen(v => !v)} style={styles.counterBtn} accessibilityRole="button" testID="req-counter-open">
            <Text style={styles.counterBtnText}>{open ? t('of.capHide') : t('of.capCounter')}</Text>
          </Pressable>
          {open ? (
            <View style={styles.picks}>
              {picks.map(a => (
                <Pressable key={a} style={styles.pick} disabled={busy != null} onPress={() => send(a)} testID={`req-counter-${a}`}>
                  <Text style={styles.pickText}>{busy === a ? '…' : pkr(a)}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  box: { backgroundColor: c.bg, borderRadius: radius.md, padding: 12, marginTop: 10 },
  title: { color: c.text, fontWeight: '800', fontSize: 14 },
  stepRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  step: { width: 44, height: 44, borderRadius: 22, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' },
  stepOff: { opacity: 0.35 },
  stepText: { color: '#fff', fontSize: 26, fontWeight: '800', lineHeight: 30 },
  amount: { color: c.text, fontSize: 28, fontWeight: '900' },
  picks: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  pick: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: c.border, backgroundColor: c.card },
  pickOn: { backgroundColor: c.primarySoft, borderColor: c.primary },
  pickText: { color: c.text, fontWeight: '700', fontSize: 13 },
  pickTextOn: { color: c.primary },
  hint: { color: c.muted, fontSize: 12, marginTop: 8, lineHeight: 16 },
  hintLow: { color: c.warning },
  hintGood: { color: c.success },
  mine: { color: c.text, fontWeight: '800', fontSize: 14, marginTop: 10 },
  sectionTitle: { color: c.text, fontWeight: '800', fontSize: 14, marginTop: 10 },
  waiting: { color: c.muted, fontSize: 12, marginTop: 4, lineHeight: 16 },
  raiseTitle: { color: c.muted, fontSize: 12, fontWeight: '700' },
  counter: { backgroundColor: c.card, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, padding: 10, marginTop: 8 },
  counterFirst: { borderColor: c.primary },
  capName: { color: c.text, fontWeight: '800', fontSize: 14 },
  star: { color: c.accent },
  capMeta: { color: c.muted, fontSize: 12 },
  price: { color: c.text, fontWeight: '900', fontSize: 18 },
  chip: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, marginTop: 6 },
  chipLow: { backgroundColor: c.warningSoft, borderColor: c.warningBorder },
  chipHigh: { backgroundColor: c.successSoft, borderColor: c.success },
  chipText: { fontWeight: '700', fontSize: 12 },
  chipTextLow: { color: c.warning },
  chipTextHigh: { color: c.success },
  sent: { color: c.primary, fontWeight: '700', fontSize: 12, marginTop: 6 },
  counterBtn: { alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.md, borderWidth: 1, borderColor: c.primary },
  counterBtnText: { color: c.primary, fontWeight: '800', fontSize: 13 },
}));
