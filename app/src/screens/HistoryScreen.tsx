import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { Card, Chip, Empty, Row } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n/LanguageContext';
import { colors, radius } from '../theme';
import type { Ride } from '../types';
import { km, pkr, statusText, timeAgo, VEHICLES } from '../utils/format';

export default function HistoryScreen() {
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const { t: tr } = useT();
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
      <Text style={styles.title}>{tr('h.title')}</Text>
      {user?.isCaptain ? (
        <Row style={styles.tabs}>
          {(['passenger', 'captain'] as const).map(t => (
            <Pressable key={t} style={[styles.tab, as === t && styles.tabActive]} onPress={() => setAs(t)}>
              <Text style={[styles.tabText, as === t && styles.tabTextActive]}>{t === 'passenger' ? tr('h.passenger') : tr('h.captain')}</Text>
            </Pressable>
          ))}
        </Row>
      ) : null}
      <FlatList
        data={rides}
        keyExtractor={r => r.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} colors={[colors.primary]} />}
        ListEmptyComponent={!loading ? (error ? <Empty icon="⚠️" title={tr('h.loadFailed')} sub={error} /> : <Empty icon="🧾" title={tr('h.empty')} sub={tr('h.emptySub')} />) : undefined}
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
