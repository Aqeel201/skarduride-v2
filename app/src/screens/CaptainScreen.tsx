import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { Button, Card, Chip, Empty, Input, Row } from '../components/ui';
import { POLL_MS } from '../config';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n/LanguageContext';
import MapView from '../map/MapView';
import { colors, radius, shadow } from '../theme';
import type { Earnings, Ride, RideRequest, VehicleType } from '../types';
import { fetchRoute } from '../utils/geo';
import { captainStatusText, km, mins, pkr, timeAgo, VEHICLES } from '../utils/format';
import { useMyLocation } from '../utils/useMyLocation';
import { usePolling } from '../utils/usePolling';

export default function CaptainScreen() {
  const { user } = useAuth();
  if (!user?.isCaptain) return <CaptainSignup />;
  return <CaptainDashboard />;
}

function CaptainSignup() {
  const { setUser } = useAuth();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const [type, setType] = useState<VehicleType>('car');
  const [model, setModel] = useState('');
  const [plate, setPlate] = useState('');
  const [color, setColor] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      const { user } = await api.becomeCaptain({ type, model: model.trim(), plate: plate.trim(), color: color.trim() });
      setUser(user);
    } catch (e: any) {
      Alert.alert(t('cs.registration'), e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 20, paddingTop: insets.top + 20 }} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>{t('cs.title')}</Text>
      <Text style={styles.sub}>{t('cs.sub')}</Text>
      <Card style={{ marginTop: 20 }}>
        <Text style={styles.label}>{t('cs.vehicleType')}</Text>
        <Row style={{ gap: 10, marginBottom: 16 }}>
          {(['bike', 'mini', 'car'] as VehicleType[]).map(v => (
            <Pressable key={v} onPress={() => setType(v)} style={[styles.typeBtn, type === v && styles.typeBtnActive]}>
              <Text style={{ fontSize: 26 }}>{VEHICLES[v].icon}</Text>
              <Text style={[styles.typeText, type === v && { color: colors.primary }]}>{VEHICLES[v].label}</Text>
            </Pressable>
          ))}
        </Row>
        <Input label={t('cs.model')} placeholder={type === 'bike' ? 'Honda CD 70' : 'Toyota Corolla'} value={model} onChangeText={setModel} />
        <Input label={t('cs.plate')} placeholder="GLT-1234" autoCapitalize="characters" value={plate} onChangeText={setPlate} />
        <Input label={t('cs.color')} placeholder={t('cs.colorPh')} value={color} onChangeText={setColor} />
        <Button title={t('cs.register')} onPress={submit} loading={busy} disabled={plate.trim().length < 3 || model.trim().length < 2} />
      </Card>
      <Text style={styles.note}>{t('cs.note')}</Text>
    </ScrollView>
  );
}

function CaptainDashboard() {
  const { user, setUser } = useAuth();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const { location, locate } = useMyLocation();
  const [online, setOnline] = useState(!!user?.online);
  const [requests, setRequests] = useState<RideRequest[]>([]);
  const [current, setCurrent] = useState<Ride | null>(null);
  const [earnings, setEarnings] = useState<Earnings | null>(null);
  const [route, setRoute] = useState<[number, number][] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const lastLocSent = useRef(0);

  const loadEarnings = useCallback(() => api.earnings().then(setEarnings).catch(() => {}), []);
  useEffect(() => { loadEarnings(); locate(); }, [loadEarnings, locate]);

  const poll = useCallback(async () => {
    const r = await api.captainRequests();
    setCurrent(r.current);
    setRequests(r.requests);
    if (online && location && Date.now() - lastLocSent.current > 20000) {
      lastLocSent.current = Date.now();
      api.sendLocation(location).catch(() => {});
    }
  }, [online, location]);
  usePolling(poll, POLL_MS, online || !!current);
  useEffect(() => { poll().catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setRoute(null);
    if (!current) return;
    let alive = true;
    fetchRoute(current.pickup, current.drop).then(r => alive && setRoute(r?.coordinates ?? null));
    return () => { alive = false; };
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleOnline = async (v: boolean) => {
    setOnline(v);
    try {
      const loc = v ? (location ?? (await locate())) : null;
      const { user } = await api.setOnline(v, loc ?? undefined);
      setUser(user);
      if (!v) setRequests([]);
    } catch (e: any) {
      setOnline(!v);
      Alert.alert(t('c.status'), e.message);
    }
  };

  const accept = async (id: string) => {
    setBusyId(id);
    try {
      const { ride } = await api.acceptRide(id);
      setCurrent(ride);
      setRequests([]);
    } catch (e: any) {
      Alert.alert(t('c.request'), e.message);
      poll().catch(() => {});
    } finally {
      setBusyId(null);
    }
  };

  const advance = async () => {
    if (!current) return;
    const next = current.status === 'accepted' ? 'arriving' : current.status === 'arriving' ? 'ontrip' : 'completed';
    setBusyId(current.id);
    try {
      const { ride } = await api.updateRideStatus(current.id, next);
      if (ride.status === 'completed') {
        setCurrent(null);
        loadEarnings();
        Alert.alert(t('c.tripComplete'), t('c.collectCash', { fare: pkr(ride.fare) }));
      } else setCurrent(ride);
    } catch (e: any) {
      Alert.alert(t('c.status'), e.message);
    } finally {
      setBusyId(null);
    }
  };

  const release = () => {
    if (!current) return;
    Alert.alert(t('c.releaseTitle'), t('c.releaseMsg'), [
      { text: t('common.no'), style: 'cancel' },
      { text: t('common.yes'), style: 'destructive', onPress: async () => { await api.cancelRide(current.id).catch(() => {}); setCurrent(null); } },
    ]);
  };

  const navigateTo = (lat: number, lng: number) =>
    Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`).catch(() => {});

  const actionLabel = current?.status === 'accepted' ? t('c.atPickup') : current?.status === 'arriving' ? t('c.startTrip') : t('c.completeTrip');
  const target = current && (current.status === 'ontrip' ? current.drop : current.pickup);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={styles.mapBox}>
        <MapView
          me={location}
          pickup={current?.pickup ?? null}
          drop={current?.drop ?? null}
          route={route}
          padding={{ top: insets.top + 100, bottom: 50, left: 50, right: 50 }}
        />
        <View style={[styles.statusBar, { top: insets.top + 10 }]}>
          <View>
            <Text style={styles.statusTitle}>{online ? t('c.online') : t('c.offline')}</Text>
            <Text style={styles.statusSub}>{VEHICLES[user!.vehicle!.type].icon} {user!.vehicle!.plate} · ★ {user!.rating.toFixed(1)}</Text>
          </View>
          <Switch value={online} onValueChange={toggleOnline} trackColor={{ true: colors.primary, false: '#C1C8CD' }} thumbColor="#fff" disabled={!!current} />
        </View>
      </View>

      <ScrollView style={styles.panel} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        {current ? (
          <Card>
            <Row style={{ justifyContent: 'space-between' }}>
              <Chip text={captainStatusText(current.status, t)} />
              <Text style={styles.fare}>{pkr(current.fare)}</Text>
            </Row>
            <Text style={styles.passenger}>{current.passenger?.name}  <Text style={{ color: colors.accent }}>★ {current.passenger?.rating.toFixed(1)}</Text></Text>
            <Text style={styles.line} numberOfLines={2}>🟢  {current.pickup.name}</Text>
            <Text style={styles.line} numberOfLines={2}>🔴  {current.drop.name}</Text>
            <Text style={styles.meta}>{km(current.distanceKm)} · {mins(current.durationMin)} · {t('common.cash')}</Text>
            <Row style={{ gap: 10, marginTop: 14 }}>
              <Button title={t('common.call')} icon="📞" variant="outline" style={{ flex: 1, height: 46 }} onPress={() => current.passenger && Linking.openURL(`tel:${current.passenger.phone}`)} />
              {target ? <Button title={t('c.navigate')} icon="🧭" variant="outline" style={{ flex: 1, height: 46 }} onPress={() => navigateTo(target.lat, target.lng)} /> : null}
            </Row>
            <Button title={actionLabel} onPress={advance} loading={busyId === current.id} style={{ marginTop: 10 }} />
            {current.status !== 'ontrip' ? <Button title={t('c.leaveRide')} variant="ghost" onPress={release} style={{ height: 42 }} /> : null}
          </Card>
        ) : (
          <>
            {earnings ? (
              <Row style={{ gap: 10, marginBottom: 14 }}>
                <Stat label={t('c.todayEarn')} value={pkr(earnings.today.net)} />
                <Stat label={t('c.todayTrips')} value={String(earnings.today.trips)} />
                <Stat label={t('c.week')} value={pkr(earnings.week.net)} />
              </Row>
            ) : null}
            <Text style={styles.section}>{online ? t('c.newRequests', { n: requests.length }) : t('c.requests')}</Text>
            {!online ? (
              <Empty icon="😴" title={t('c.offlineTitle')} sub={t('c.offlineSub')} />
            ) : requests.length === 0 ? (
              <Empty icon="📡" title={t('c.waiting')} sub={t('c.checking', { s: POLL_MS / 1000 })} />
            ) : (
              requests.map(r => (
                <Card key={r.id} style={{ marginBottom: 12 }}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Text style={styles.fare}>{pkr(r.fare)}</Text>
                    <Text style={styles.meta}>{r.awayKm != null ? t('c.away', { km: r.awayKm }) : ''}{timeAgo(r.createdAt, t)}</Text>
                  </Row>
                  <Text style={styles.line} numberOfLines={1}>🟢  {r.pickup.name}</Text>
                  <Text style={styles.line} numberOfLines={1}>🔴  {r.drop.name}</Text>
                  <Text style={styles.meta}>{t('c.trip', { km: km(r.distanceKm) })} · {r.passenger?.name} ★ {r.passenger?.rating.toFixed(1)}</Text>
                  <Button title={t('c.accept')} onPress={() => accept(r.id)} loading={busyId === r.id} style={{ marginTop: 12, height: 48 }} />
                </Card>
              ))
            )}
            {earnings ? (
              <Card style={{ marginTop: 8 }}>
                <Text style={styles.section}>{t('c.summary')}</Text>
                <EarnRow label={t('c.totalTrips')} value={String(earnings.all.trips)} />
                <EarnRow label={t('c.gross')} value={pkr(earnings.all.gross)} />
                <EarnRow label={t('c.commission', { pct: Math.round(earnings.commissionRate * 100) })} value={`- ${pkr(earnings.all.commission)}`} />
                <EarnRow label={t('c.net')} value={pkr(earnings.all.net)} bold />
                <EarnRow label={t('c.distance')} value={km(earnings.all.km)} />
              </Card>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue} numberOfLines={1}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function EarnRow({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <Row style={{ justifyContent: 'space-between', paddingVertical: 7 }}>
      <Text style={[styles.earnLabel, bold && { fontWeight: '800', color: colors.text }]}>{label}</Text>
      <Text style={[styles.earnValue, bold && { color: colors.primary }]}>{value}</Text>
    </Row>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 28, fontWeight: '800', color: colors.text },
  sub: { fontSize: 15, color: colors.muted, marginTop: 6, lineHeight: 21 },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted, marginBottom: 8 },
  typeBtn: { flex: 1, alignItems: 'center', paddingVertical: 12, borderRadius: radius.md, borderWidth: 2, borderColor: colors.border },
  typeBtnActive: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  typeText: { fontWeight: '700', marginTop: 4, color: colors.text },
  note: { fontSize: 12, color: colors.muted, textAlign: 'center', marginTop: 16 },
  mapBox: { height: '40%' },
  statusBar: { position: 'absolute', left: 14, right: 14, backgroundColor: '#fff', borderRadius: radius.lg, padding: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', ...shadow },
  statusTitle: { fontSize: 17, fontWeight: '800', color: colors.text },
  statusSub: { fontSize: 13, color: colors.muted, marginTop: 2 },
  panel: { flex: 1, marginTop: -18, backgroundColor: colors.bg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
  section: { fontSize: 13, fontWeight: '800', color: colors.muted, letterSpacing: 0.6, textTransform: 'uppercase', marginBottom: 10 },
  fare: { fontSize: 22, fontWeight: '800', color: colors.text },
  passenger: { fontSize: 16, fontWeight: '700', color: colors.text, marginTop: 10, marginBottom: 6 },
  line: { fontSize: 15, color: colors.text, marginTop: 6 },
  meta: { fontSize: 13, color: colors.muted, marginTop: 6 },
  stat: { flex: 1, backgroundColor: '#fff', borderRadius: radius.md, padding: 12, ...shadow },
  statValue: { fontSize: 17, fontWeight: '800', color: colors.text },
  statLabel: { fontSize: 12, color: colors.muted, marginTop: 2 },
  earnLabel: { fontSize: 14, color: colors.muted },
  earnValue: { fontSize: 15, fontWeight: '700', color: colors.text },
});
