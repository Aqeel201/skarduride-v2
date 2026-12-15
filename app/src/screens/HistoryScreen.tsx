import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { Card, Chip, Empty, ErrorState, Row, SkeletonCard } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n/LanguageContext';
import { makeStyles, radius, useTheme } from '../theme';
import type { Ride } from '../types';
import { km, pkr, statusText, timeAgo, VEHICLES } from '../utils/format';
import { IS_CAPTAIN_APP } from '../variant';

export default function HistoryScreen() {
  const { colors } = useTheme();
  const styles = useStyles();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const { t: tr } = useT();
  // Each app shows its own side of the trips: riders their rides, captains the trips they drove.
  const as: 'passenger' | 'captain' = IS_CAPTAIN_APP ? 'captain' : 'passenger';
  const [rides, setRides] = useState<Ride[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try { setRides((await api.history(as)).rides); } catch (e: any) { setError(e.message); } finally { setLoading(false); }
  }, [as]);
  useEffect(() => { load(); }, [load]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 12 }}>
      <Text style={styles.title}>{IS_CAPTAIN_APP ? tr('h.captainTitle') : tr('h.title')}</Text>
      <FlatList
        data={rides}
        keyExtractor={r => r.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={loading && rides.length > 0} onRefresh={load} colors={[colors.primary]} tintColor={colors.primary} progressBackgroundColor={colors.card} />}
        ListEmptyComponent={loading ? <View><SkeletonCard /><SkeletonCard /><SkeletonCard /></View>
          : error ? <ErrorState message={tr('h.loadFailed')} onRetry={load} retryLabel={tr('common.retry')} />
          : <Empty icon={IS_CAPTAIN_APP ? '🛣️' : '🧾'} title={tr('h.empty')} sub={tr('h.emptySub')} />}
        renderItem={({ item }) => {
          const s = statusText(item.status, tr);
          const other = as === 'passenger' ? item.captain?.name : item.passenger?.name;
          return (
            <Card style={{ marginBottom: 12 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={styles.date}>{timeAgo(item.createdAt, tr)}</Text>
                <Chip text={item.status === 'completed' ? tr('st.completed.chip') : item.status === 'cancelled' ? tr('st.cancelled.chip') : s.title} color={s.color} bg={`${s.color}1A`} />
              </Row>
              <Text style={styles.line} numberOfLines={1}>🟢  {item.pickup.name}</Text>
              <Text style={styles.line} numberOfLines={1}>🔴  {item.drop.name}</Text>
              <Row style={{ justifyContent: 'space-between', marginTop: 10 }}>
                <Text style={styles.meta}>{VEHICLES[item.vehicleType].icon} {km(item.distanceKm)}{other ? ` · ${other}` : ''}{item.rating ? ` · ★${item.rating}` : ''}</Text>
                <Text style={styles.fare}>{pkr(item.fare)}</Text>
              </Row>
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
}));
