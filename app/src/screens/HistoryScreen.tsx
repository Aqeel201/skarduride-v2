import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { Card, Chip, Empty, Row } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { colors, radius } from '../theme';
import type { Ride } from '../types';
import { km, pkr, STATUS_TEXT, timeAgo, VEHICLES } from '../utils/format';

export default function HistoryScreen() {
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const [as, setAs] = useState<'passenger' | 'captain'>('passenger');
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
      <Text style={styles.title}>Meri rides</Text>
      {user?.isCaptain ? (
        <Row style={styles.tabs}>
          {(['passenger', 'captain'] as const).map(t => (
            <Pressable key={t} style={[styles.tab, as === t && styles.tabActive]} onPress={() => setAs(t)}>
              <Text style={[styles.tabText, as === t && styles.tabTextActive]}>{t === 'passenger' ? 'Passenger' : 'Captain'}</Text>
            </Pressable>
          ))}
        </Row>
      ) : null}
      <FlatList
        data={rides}
        keyExtractor={r => r.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} colors={[colors.primary]} />}
        ListEmptyComponent={!loading ? (error ? <Empty icon="⚠️" title="Load nahi ho saka" sub={error} /> : <Empty icon="🧾" title="Abhi koi ride nahi" sub="Aap ki rides yahan nazar aayengi." />) : undefined}
        renderItem={({ item }) => {
          const s = STATUS_TEXT[item.status];
          const other = as === 'passenger' ? item.captain?.name : item.passenger?.name;
          return (
            <Card style={{ marginBottom: 12 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={styles.date}>{timeAgo(item.createdAt)}</Text>
                <Chip text={item.status === 'completed' ? 'Completed' : item.status === 'cancelled' ? 'Cancelled' : s.title} color={s.color} bg={`${s.color}1A`} />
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

const styles = StyleSheet.create({
  title: { fontSize: 28, fontWeight: '800', color: colors.text, paddingHorizontal: 16 },
  tabs: { marginHorizontal: 16, marginTop: 12, backgroundColor: '#E9ECEF', borderRadius: radius.md, padding: 4 },
  tab: { flex: 1, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm },
  tabActive: { backgroundColor: '#fff' },
  tabText: { fontWeight: '700', color: colors.muted },
  tabTextActive: { color: colors.text },
  date: { fontSize: 13, color: colors.muted, fontWeight: '600' },
  line: { fontSize: 15, color: colors.text, marginTop: 8 },
  meta: { fontSize: 13, color: colors.muted, flex: 1 },
  fare: { fontSize: 17, fontWeight: '800', color: colors.text },
});
