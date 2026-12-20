// 21 Dec 2026 "Scheduled rides" UI. Rider: "Schedule for later" picker on the choose-ride sheet (day chips + time stepper)
// and an "Upcoming rides" card on Home with Cancel. Captain: pickup-time chip on a request that was booked for a set time.
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { api } from '../api/client';
import { showAlert } from '../dialog/Dialog';
import { useT } from '../i18n/LanguageContext';
import { useLive } from '../live/useLive';
import { makeStyles, radius } from '../theme';
import type { RideRequest, ScheduledRide } from '../types';
import { pkr } from '../utils/format';
import { clampWhen, dayOffset, dayOptions, dateLabel, requestWhen, setDay, stepWhen, timeLabel, upcoming, whenText, type ScheduleWindow } from './logic';

const STEPS: { label: string; min: number }[] = [{ label: '−1h', min: -60 }, { label: '−15m', min: -15 }, { label: '+15m', min: 15 }, { label: '+1h', min: 60 }];

/** Rider, choose-ride sheet: "Ride now" / "Schedule for later" with day + time pickers. `value` null = ride now. */
export function SchedulePicker({ win, value, onChange, style }: { win: ScheduleWindow; value: number | null; onChange: (v: number | null) => void; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const { t } = useT();
  const now = Date.now();
  const on = value != null;
  const days = dayOptions(now, win);
  const dayLabel = (offset: number, day: number) => (offset === 0 ? t('sc.today') : offset === 1 ? t('sc.tomorrow') : dateLabel(day));
  return (
    <View style={[styles.box, style]} testID="schedule-picker">
      <View style={styles.modeRow}>
        <Pressable style={[styles.mode, !on && styles.modeOn]} onPress={() => onChange(null)} accessibilityRole="radio" accessibilityState={{ selected: !on }} testID="sched-now"><Text style={[styles.modeText, !on && styles.modeTextOn]}>⚡ {t('sc.now')}</Text></Pressable>
        <Pressable style={[styles.mode, on && styles.modeOn]} onPress={() => onChange(clampWhen(now + 60 * 60 * 1000, now, win))} accessibilityRole="radio" accessibilityState={{ selected: on }} testID="sched-later"><Text style={[styles.modeText, on && styles.modeTextOn]}>🗓️ {t('sc.later')}</Text></Pressable>
      </View>
      {on ? (
        <View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10 }}>
            {days.map(d => {
              const sel = dayOffset(value!, now) === d.offset;
              return (
                <Pressable key={d.day} style={[styles.chip, sel && styles.chipOn]} onPress={() => onChange(setDay(value!, d.day, now, win))} testID={`sched-day-${d.offset}`}>
                  <Text style={[styles.chipText, sel && styles.chipTextOn]}>{dayLabel(d.offset, d.day)}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <Text style={styles.time} testID="sched-time">{timeLabel(value!)}</Text>
          <View style={styles.stepRow}>
            {STEPS.map(s => (
              <Pressable key={s.label} style={styles.step} onPress={() => onChange(stepWhen(value!, s.min, now, win))} testID={`sched-step-${s.label}`}><Text style={styles.stepText}>{s.label}</Text></Pressable>
            ))}
          </View>
          <Text style={styles.hint}>{t('sc.hint', { min: win.dispatchLeadMin })}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** Rider Home: upcoming scheduled rides with Cancel. Hidden when there are none (or an old server). */
export function UpcomingRides({ enabled = true, style }: { enabled?: boolean; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const { t } = useT();
  const [list, setList] = useState<ScheduledRide[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => api.scheduledRides().then(r => setList(upcoming(r.scheduled))).catch(() => {}), []);
  useLive(load, { kind: 'rideIdle', keys: ['ride'], enabled });
  if (!list.length) return null;
  const cancel = (b: ScheduledRide) => showAlert(t('sc.cancelTitle'), t('sc.cancelMsg'), [
    { text: t('common.no'), style: 'cancel' },
    { text: t('sc.cancelYes'), style: 'destructive', onPress: async () => {
      setBusy(b.id);
      try { await api.cancelScheduled(b.id); } catch (e: any) { showAlert(t('sc.title'), e.message); }
      await load(); setBusy(null);
    } },
  ]);
  const now = Date.now();
  return (
    <View style={[styles.card, style]} testID="upcoming-rides">
      <Text style={styles.cardTitle}>🗓️ {t('sc.upcoming')}</Text>
      {list.map(b => (
        <View key={b.id} style={styles.row} testID={`upcoming-${b.id}`}>
          <View style={{ flex: 1 }}>
            <Text style={styles.when}>{whenText(new Date(b.when).getTime(), now, { today: t('sc.today'), tomorrow: t('sc.tomorrow') })}</Text>
            <Text style={styles.route} numberOfLines={1}>{b.pickup.name} → {b.drop.name}</Text>
            <Text style={styles.meta}>{pkr(b.fare)} · {t('sc.alertIn', { time: timeLabel(new Date(b.dispatchAt).getTime()) })}</Text>
          </View>
          <Pressable style={styles.cancel} disabled={busy === b.id} onPress={() => cancel(b)} testID={`cancel-${b.id}`}><Text style={styles.cancelText}>{busy === b.id ? '…' : t('common.cancel')}</Text></Pressable>
        </View>
      ))}
    </View>
  );
}

/** Captain, on a request: "Pickup at 9:30 am". */
export function PickupTimeChip({ r }: { r: Pick<RideRequest, 'scheduledFor'> }) {
  const styles = useStyles();
  const { t } = useT();
  const w = requestWhen(r);
  if (w == null) return null;
  return <Text style={styles.pickup} testID="req-scheduled">🗓️ {t('sc.pickupAt', { when: whenText(w, Date.now(), { today: t('sc.today'), tomorrow: t('sc.tomorrow') }) })}</Text>;
}

const useStyles = makeStyles((c) => ({
  box: { backgroundColor: c.bg, borderRadius: radius.md, padding: 12, marginBottom: 10 },
  modeRow: { flexDirection: 'row', gap: 8 },
  mode: { flex: 1, paddingVertical: 9, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.card, alignItems: 'center' },
  modeOn: { backgroundColor: c.primarySoft, borderColor: c.primary },
  modeText: { color: c.text, fontWeight: '700', fontSize: 13 },
  modeTextOn: { color: c.primary },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: c.border, backgroundColor: c.card, marginRight: 8 },
  chipOn: { backgroundColor: c.primarySoft, borderColor: c.primary },
  chipText: { color: c.text, fontWeight: '700', fontSize: 13 },
  chipTextOn: { color: c.primary },
  time: { color: c.text, fontSize: 30, fontWeight: '900', textAlign: 'center', marginTop: 10 },
  stepRow: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginTop: 8 },
  step: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: c.primary },
  stepText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  hint: { color: c.muted, fontSize: 12, marginTop: 10, lineHeight: 16, textAlign: 'center' },
  card: { backgroundColor: c.bg, borderRadius: radius.md, padding: 12, marginTop: 12 },
  cardTitle: { color: c.text, fontWeight: '800', fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 },
  when: { color: c.text, fontWeight: '800', fontSize: 14 },
  route: { color: c.text, fontSize: 13, marginTop: 2 },
  meta: { color: c.muted, fontSize: 12, marginTop: 2 },
  cancel: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: c.border, backgroundColor: c.card },
  cancelText: { color: c.text, fontWeight: '700', fontSize: 12 },
  pickup: { color: c.primary, fontWeight: '800', fontSize: 12, marginTop: 6 },
}));
