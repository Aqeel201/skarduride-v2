// 23 Dec 2026 "Add a stop" UI. Rider: stop rows between "from" and "to" on the booking card + "+ Add a stop".
// Captain (1.1.11+): the stops in order on a request and on the trip screen. Server: backend/src/stops.js.
import { Pressable, Text, View } from 'react-native';
import { useT } from '../i18n/LanguageContext';
import { makeStyles, useTheme } from '../theme';
import type { Place } from '../types';
import { canAddStop, hasStops, type StopsRules } from './logic';

/** Rider: the stop rows (tap = change the place, ✕ = remove) and the "+ Add a stop" row. Renders nothing when stops are not offered. */
export function StopRows({ stops, rules, onEdit, onAdd, onRemove }: { stops: Place[]; rules: StopsRules | null; onEdit: (i: number) => void; onAdd: () => void; onRemove: (i: number) => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { t } = useT();
  if (!rules && !stops.length) return null;
  return (
    <>
      {stops.map((s, i) => (
        <View key={`${s.lat},${s.lng},${i}`}>
          <View style={styles.divider} />
          <View style={styles.row}>
            <Pressable style={styles.main} onPress={() => onEdit(i)} testID={`stop-${i}`}>
              <View style={[styles.dot, { backgroundColor: colors.warning ?? '#F59E0B' }]} />
              <Text style={styles.text} numberOfLines={1}>{s.name}</Text>
            </Pressable>
            <Pressable onPress={() => onRemove(i)} hitSlop={10} accessibilityLabel={t('st.remove')} testID={`stop-remove-${i}`}><Text style={styles.x}>✕</Text></Pressable>
          </View>
        </View>
      ))}
      {canAddStop(rules, stops) ? (
        <View>
          <View style={styles.divider} />
          <Pressable style={styles.row} onPress={onAdd} testID="add-stop"><Text style={styles.add}>{rules && rules.fee > 0 ? t('st.addFee', { fee: rules.fee }) : t('st.add')}</Text></Pressable>
        </View>
      ) : null}
    </>
  );
}

/** Captain: "📍 1 stop: Skardu Bazaar" under the pickup / drop lines of a request. Nothing for a normal ride. */
export function CaptainStopLines({ r, numberOfLines = 1 }: { r: { stops?: Place[] }; numberOfLines?: number }) {
  const styles = useStyles();
  const { t } = useT();
  if (!hasStops(r)) return null;
  return (
    <View testID="req-stops">
      {r.stops!.map((s, i) => <Text key={i} style={styles.capLine} numberOfLines={numberOfLines}>🟠  {t('st.placeholder', { n: i + 1 })}: {s.name}</Text>)}
    </View>
  );
}
/** Captain, trip screen: the reminder to go through the stops in order. */
export function CaptainStopHint({ r }: { r: { stops?: Place[] } }) {
  const styles = useStyles();
  const { t } = useT();
  if (!hasStops(r)) return null;
  return <Text style={styles.hint} testID="trip-stops-hint">{t('st.capHint')}</Text>;
}

const useStyles = makeStyles((c) => ({
  divider: { height: 1, backgroundColor: c.border, marginLeft: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 44, paddingRight: 36 },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  text: { fontSize: 15, fontWeight: '600', color: c.text, flex: 1 },
  x: { fontSize: 16, color: c.muted, paddingHorizontal: 6 },
  add: { fontSize: 14, fontWeight: '800', color: c.primary, marginLeft: 24 },
  capLine: { fontSize: 15, color: c.text, marginTop: 4 },
  hint: { fontSize: 13, color: c.muted, marginTop: 6 },
}));
