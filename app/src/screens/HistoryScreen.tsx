import { useCallback, useState } from 'react';
import { useLive } from '../live/useLive';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { Avatar } from '../components/Avatar';
import { Card, Chip, Empty, ErrorState, Row, SkeletonCard } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n/LanguageContext';
import { makeStyles, radius, useTheme } from '../theme';
import type { Ride } from '../types';
import { km, pkr, statusText, timeAgo, VEHICLES } from '../utils/format';
import { IS_CAPTAIN_APP } from '../variant';
import { RideChatChip } from '../chat/RideComms';

export default function HistoryScreen() {
  const { colors } = useTheme();
  const styles = useStyles();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const { t: tr } = useT();
  // Each app shows its own side of the trips: riders their rides, captains the trips they drove.
  const as: 'passenger' | 'captain' = IS_CAPTAIN_APP ? 'captain' : 'passenger';
  const [rides, setRides] = useState<Ride[]>([]);
  const [loading, setLoading] = useState(true);   // first load only (skeletons)
  const [pulling, setPulling] = useState(false);   // pull-to-refresh spinner
  const [error, setError] = useState('');

  // Live: reloads whenever this tab comes into view, every 30 s while visible, and right after a ride
  // is booked / completed / cancelled / paid anywhere in the app. Old rows stay on screen while it reloads.
  const fetchRides = useCallback(async () => {
    try { setRides((await api.history(as)).rides); setError(''); } catch (e: any) { setError(e.message); } finally { setLoading(false); }
  }, [as]);
  const run = useLive(fetchRides, { kind: 'list', keys: ['history'] });
  const load = useCallback(async () => { setPulling(true); try { await run(); } finally { setPulling(false); } }, [run]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 12 }}>
      <Text style={styles.title}>{IS_CAPTAIN_APP ? tr('h.captainTitle') : tr('h.title')}</Text>
      <FlatList
        data={rides}
        keyExtractor={r => r.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={load} colors={[colors.primary]} tintColor={colors.primary} progressBackgroundColor={colors.card} />}
        ListEmptyComponent={loading && !error ? <View><SkeletonCard /><SkeletonCard /><SkeletonCard /></View>
          : error ? <ErrorState message={tr('h.loadFailed')} onRetry={load} retryLabel={tr('common.retry')} />
          : <Empty icon={IS_CAPTAIN_APP ? '🛣️' : '🧾'} title={tr('h.empty')} sub={tr('h.emptySub')} />}
        renderItem={({ item }) => {
          const s = statusText(item.status, tr);
          const otherP = as === 'passenger' ? item.captain : item.passenger;
          const other = otherP?.name;
          return (
            <Card style={{ marginBottom: 12 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={styles.date}>{timeAgo(item.createdAt, tr)}</Text>
                <Chip text={item.status === 'completed' ? tr('st.completed.chip') : item.status === 'cancelled' ? tr('st.cancelled.chip') : s.title} color={s.color} bg={`${s.color}1A`} />
              </Row>
              <Text style={styles.line} numberOfLines={1}>🟢  {item.pickup.name}</Text>
              <Text style={styles.line} numberOfLines={1}>🔴  {item.drop.name}</Text>
              <Row style={{ justifyContent: 'space-between', marginTop: 10, gap: 8 }}>
                {otherP ? <Avatar name={otherP.name} uri={otherP.avatarUrl} size={28} /> : null}
                <Text style={styles.meta} numberOfLines={1}>{VEHICLES[item.vehicleType].icon} {km(item.distanceKm)}{other ? ` · ${other}` : ''}{item.rating ? ` · ★${item.rating}` : ''}</Text>
                {/* v2.3 P5: rider sees the struck-through full fare on discounted rides; captain sees the full fare he earns */}
                {IS_CAPTAIN_APP ? <Text style={styles.fare}>{pkr(item.fareFull ?? item.fare)}</Text>
                  : item.discount ? <View style={{ alignItems: 'flex-end' }}><Text style={styles.was}>{pkr(item.fareFull ?? item.fare + item.discount)}</Text><Text style={[styles.fare, { color: colors.success }]}>{pkr(item.fare)}</Text></View>
                  : <Text style={styles.fare}>{pkr(item.fare)}</Text>}
              </Row>
              {item.waitCharge ? <Text style={[styles.meta, { marginTop: 6 }]} numberOfLines={1}>⏱️ {tr('h.inclWait', { amount: pkr(item.waitCharge) })}</Text> : null}
              {IS_CAPTAIN_APP && item.riderRating?.stars ? <Text style={[styles.meta, { marginTop: 6 }]} numberOfLines={1}>{tr('rr.youRated', { n: item.riderRating.stars })}</Text> : null}
              <RideChatChip ride={item} />
            </Card>
          );
        }}
      />
    </View>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  title: { fontSize: 28, fontWeight: '800', color: colors.text, paddingHorizontal: 16 },
  tabs: { marginHorizontal: 16, marginTop: 12, backgroundColor: colors.segment, borderRadius: radius.md, padding: 4 },
  tab: { flex: 1, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm },
  tabActive: { backgroundColor: colors.card },
  tabText: { fontWeight: '700', color: colors.muted },
  tabTextActive: { color: colors.text },
  date: { fontSize: 13, color: colors.muted, fontWeight: '600' },
  line: { fontSize: 15, color: colors.text, marginTop: 8 },
  meta: { fontSize: 13, color: colors.muted, flex: 1 },
  fare: { fontSize: 17, fontWeight: '800', color: colors.text },
  was: { fontSize: 11, color: colors.subtle, textDecorationLine: 'line-through', fontWeight: '600' },
}));
