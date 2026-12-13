import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { Button, Card, Chip, Empty, Input, Row } from '../components/ui';
import { POLL_MS } from '../config';
import { useAuth } from '../context/AuthContext';
import MapView from '../map/MapView';
import { colors, radius, shadow } from '../theme';
import type { Earnings, Ride, RideRequest, VehicleType } from '../types';
import { fetchRoute } from '../utils/geo';
import { km, mins, pkr, STATUS_TEXT, timeAgo, VEHICLES } from '../utils/format';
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
      Alert.alert('Registration', e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 20, paddingTop: insets.top + 20 }} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Captain banein 🚖</Text>
      <Text style={styles.sub}>Apni gaari ya bike se Skardu mein kamayein. Registration 1 minute ka kaam hai.</Text>
      <Card style={{ marginTop: 20 }}>
        <Text style={styles.label}>Vehicle type</Text>
        <Row style={{ gap: 10, marginBottom: 16 }}>
          {(['bike', 'mini', 'car'] as VehicleType[]).map(t => (
            <Pressable key={t} onPress={() => setType(t)} style={[styles.typeBtn, type === t && styles.typeBtnActive]}>
              <Text style={{ fontSize: 26 }}>{VEHICLES[t].icon}</Text>
              <Text style={[styles.typeText, type === t && { color: colors.primary }]}>{VEHICLES[t].label}</Text>
            </Pressable>
          ))}
        </Row>
        <Input label="Model" placeholder={type === 'bike' ? 'Honda CD 70' : 'Toyota Corolla'} value={model} onChangeText={setModel} />
        <Input label="Number plate" placeholder="GLT-1234" autoCapitalize="characters" value={plate} onChangeText={setPlate} />
        <Input label="Color" placeholder="White" value={color} onChangeText={setColor} />
        <Button title="Register as Captain" onPress={submit} loading={busy} disabled={plate.trim().length < 3 || model.trim().length < 2} />
      </Card>
      <Text style={styles.note}>Note: Demo version mein documents (CNIC/licence) verification abhi shamil nahi.</Text>
    </ScrollView>
  );
}

function CaptainDashboard() {
  const { user, setUser } = useAuth();
  const insets = useSafeAreaInsets();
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
      Alert.alert('Status', e.message);
    }
  };

  const accept = async (id: string) => {
    setBusyId(id);
    try {
      const { ride } = await api.acceptRide(id);
      setCurrent(ride);
      setRequests([]);
    } catch (e: any) {
      Alert.alert('Request', e.message);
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
        Alert.alert('Trip complete ✅', `Passenger se ${pkr(ride.fare)} cash wasool karein.`);
      } else setCurrent(ride);
    } catch (e: any) {
      Alert.alert('Status', e.message);
    } finally {
      setBusyId(null);
    }
  };

  const release = () => {
    if (!current) return;
    Alert.alert('Ride chhorna hai?', 'Ride wapas doosre captains ko chali jayegi.', [
      { text: 'Nahi', style: 'cancel' },
      { text: 'Haan', style: 'destructive', onPress: async () => { await api.cancelRide(current.id).catch(() => {}); setCurrent(null); } },
    ]);
  };

  const navigateTo = (lat: number, lng: number) =>
    Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`).catch(() => {});

  const actionLabel = current?.status === 'accepted' ? 'Pickup par pohnch gaya' : current?.status === 'arriving' ? 'Trip shuru karein' : 'Trip complete karein';
  const target = current && (current.status === 'ontrip' ? current.drop : current.pickup);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={styles.mapBox}>
        <MapView
          me={location}
          pickup={current?.pickup ?? null}
          drop={current?.drop ?? null}
          route={route}
          padding={{ top: insets.top + 90, bottom: 40, left: 40, right: 40 }}
        />
        <View style={[styles.statusBar, { top: insets.top + 10 }]}>
          <View>
            <Text style={styles.statusTitle}>{online ? 'Aap Online hain' : 'Aap Offline hain'}</Text>
            <Text style={styles.statusSub}>{VEHICLES[user!.vehicle!.type].icon} {user!.vehicle!.plate} · ★ {user!.rating.toFixed(1)}</Text>
          </View>
          <Switch value={online} onValueChange={toggleOnline} trackColor={{ true: colors.primary, false: '#C1C8CD' }} thumbColor="#fff" disabled={!!current} />
        </View>
      </View>

      <ScrollView style={styles.panel} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        {current ? (
          <Card>
            <Row style={{ justifyContent: 'space-between' }}>
              <Chip text={STATUS_TEXT[current.status].title} color="#fff" bg={STATUS_TEXT[current.status].color} />
              <Text style={styles.fare}>{pkr(current.fare)}</Text>
            </Row>
            <Text style={styles.passenger}>{current.passenger?.name}  <Text style={{ color: colors.accent }}>★ {current.passenger?.rating.toFixed(1)}</Text></Text>
            <Text style={styles.line} numberOfLines={2}>🟢  {current.pickup.name}</Text>
            <Text style={styles.line} numberOfLines={2}>🔴  {current.drop.name}</Text>
            <Text style={styles.meta}>{km(current.distanceKm)} · {mins(current.durationMin)} · Cash</Text>
            <Row style={{ gap: 10, marginTop: 14 }}>
              <Button title="Call" icon="📞" variant="outline" style={{ flex: 1, height: 46 }} onPress={() => current.passenger && Linking.openURL(`tel:${current.passenger.phone}`)} />
              {target ? <Button title="Navigate" icon="🧭" variant="outline" style={{ flex: 1, height: 46 }} onPress={() => navigateTo(target.lat, target.lng)} /> : null}
            </Row>
            <Button title={actionLabel} onPress={advance} loading={busyId === current.id} style={{ marginTop: 10 }} />
            {current.status !== 'ontrip' ? <Button title="Ride chhorein" variant="ghost" onPress={release} style={{ height: 42 }} /> : null}
          </Card>
        ) : (
          <>
            {earnings ? (
              <Row style={{ gap: 10, marginBottom: 14 }}>
                <Stat label="Aaj ki kamai" value={pkr(earnings.today.net)} />
                <Stat label="Aaj trips" value={String(earnings.today.trips)} />
                <Stat label="Hafta" value={pkr(earnings.week.net)} />
              </Row>
            ) : null}
            <Text style={styles.section}>{online ? `Nayi requests (${requests.length})` : 'Requests'}</Text>
            {!online ? (
              <Empty icon="😴" title="Aap offline hain" sub="Upar wala switch on karein taake qareeb ki ride requests nazar aayen." />
            ) : requests.length === 0 ? (
              <Empty icon="📡" title="Requests ka intezar…" sub={`Har ${POLL_MS / 1000} second baad check ho raha hai.`} />
            ) : (
              requests.map(r => (
                <Card key={r.id} style={{ marginBottom: 12 }}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Text style={styles.fare}>{pkr(r.fare)}</Text>
                    <Text style={styles.meta}>{r.awayKm != null ? `${r.awayKm} km door · ` : ''}{timeAgo(r.createdAt)}</Text>
                  </Row>
                  <Text style={styles.line} numberOfLines={1}>🟢  {r.pickup.name}</Text>
                  <Text style={styles.line} numberOfLines={1}>🔴  {r.drop.name}</Text>
                  <Text style={styles.meta}>{km(r.distanceKm)} trip · {r.passenger?.name} ★ {r.passenger?.rating.toFixed(1)}</Text>
                  <Button title="Accept karein" onPress={() => accept(r.id)} loading={busyId === r.id} style={{ marginTop: 12, height: 48 }} />
                </Card>
              ))
            )}
            {earnings ? (
              <Card style={{ marginTop: 8 }}>
                <Text style={styles.section}>Kamai ka khulasa</Text>
                <EarnRow label="Kul trips" value={String(earnings.all.trips)} />
                <EarnRow label="Kul fare (gross)" value={pkr(earnings.all.gross)} />
                <EarnRow label={`SkarduRide commission (${Math.round(earnings.commissionRate * 100)}%)`} value={`- ${pkr(earnings.all.commission)}`} />
                <EarnRow label="Aap ki kamai (net)" value={pkr(earnings.all.net)} bold />
                <EarnRow label="Kul faasla" value={km(earnings.all.km)} />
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
