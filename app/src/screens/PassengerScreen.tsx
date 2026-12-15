import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import PlacePicker from '../components/PlacePicker';
import { PaymentChoice, RidePaymentBox, isOnline, usePaymentMethods } from '../components/RidePayment';
import { Button, Card, Chip, Row, Stars } from '../components/ui';
import { POLL_MS } from '../config';
import { useT } from '../i18n/LanguageContext';
import MapView, { type MapHandle } from '../map/MapView';
import { makeStyles, radius, useTheme } from '../theme';
import type { Estimate, LatLng, PaymentMethod, PaymentOption, Place, Ride, VehicleType } from '../types';
import { fetchRoute, reverseGeocode, type Route } from '../utils/geo';
import { km, mins, pkr, statusText, VEHICLES } from '../utils/format';
import { useMyLocation } from '../utils/useMyLocation';
import { usePolling } from '../utils/usePolling';
import { usePush } from '../notifications/usePush';

type Field = 'pickup' | 'drop';

export default function PassengerScreen() {
  const { colors } = useTheme();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const mapRef = useRef<MapHandle>(null);
  const { t } = useT();
  const { location, locate } = useMyLocation();

  const [pickup, setPickup] = useState<Place | null>(null);
  const [drop, setDrop] = useState<Place | null>(null);
  const [route, setRoute] = useState<Route | null>(null);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [vehicle, setVehicle] = useState<VehicleType>('car');
  const [picker, setPicker] = useState<Field | null>(null);
  const [mapPick, setMapPick] = useState<Field | null>(null);
  const [ride, setRide] = useState<Ride | null>(null);
  const [finished, setFinished] = useState<Ride | null>(null);
  const [stars, setStars] = useState(5);
  const [busy, setBusy] = useState(false);
  const [estimating, setEstimating] = useState(false);
  const [rideRoute, setRideRoute] = useState<[number, number][] | null>(null);
  const payMethods = usePaymentMethods();
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  // If a method gets switched off on the server, fall back to cash.
  useEffect(() => { if (!payMethods.some(m => m.id === payMethod)) setPayMethod('cash'); }, [payMethods, payMethod]);

  // Restore an active ride when the screen opens (e.g. app restarted mid-trip).
  useEffect(() => {
    api.activeRide().then(r => r.ride && setRide(r.ride)).catch(() => {});
    locate();
  }, [locate]);

  // Route + fare whenever both points are set.
  useEffect(() => {
    setRoute(null);
    setEstimate(null);
    if (!pickup || !drop) return;
    let alive = true;
    setEstimating(true);
    Promise.all([fetchRoute(pickup, drop), api.estimate(pickup, drop).catch(() => null)]).then(([r, e]) => {
      if (!alive) return;
      setRoute(r);
      setEstimate(e);
      setEstimating(false);
    });
    return () => { alive = false; };
  }, [pickup, drop]);

  // Route line for the ride in progress (also after an app restart).
  const shownId = (ride ?? finished)?.id;
  useEffect(() => {
    const r = ride ?? finished;
    setRideRoute(null);
    if (!r) return;
    let alive = true;
    fetchRoute(r.pickup, r.drop).then(x => alive && setRideRoute(x?.coordinates ?? null));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownId]);

  const poll = useCallback(async () => {
    if (!ride) return;
    const { ride: active } = await api.activeRide();
    if (active && active.status !== 'completed' && active.status !== 'cancelled') { setRide(active); return; }
    // The ride has left the active states: find out how it ended.
    const last = active ?? (await api.ride(ride.id)).ride;
    setRide(null);
    if (last.status === 'completed') { setFinished(last); setStars(5); }
    else if (last.cancelledBy !== 'passenger') Alert.alert(t('p.noCaptainTitle'), t('p.noCaptain'));
  }, [ride, t]);
  usePolling(poll, POLL_MS, !!ride);
  // Tapped a push alert (e.g. "Captain arriving"): refresh at once instead of waiting for the next poll.
  const { lastTap } = usePush();
  useEffect(() => { if (lastTap) (ride ? poll() : api.activeRide().then(r => r.ride && setRide(r.ride))).catch(() => {}); }, [lastTap]); // eslint-disable-line react-hooks/exhaustive-deps

  const setPlace = (field: Field, p: Place) => (field === 'pickup' ? setPickup(p) : setDrop(p));

  const onMapTap = useCallback(async (p: LatLng) => {
    if (!mapPick || ride) return;
    const field = mapPick;
    setMapPick(null);
    setPlace(field, { ...p, name: t('common.loading') });
    setPlace(field, { ...p, name: await reverseGeocode(p) });
  }, [mapPick, ride, t]);

  const useMyLocationFor = async (field: Field) => {
    setPicker(null);
    const p = location ?? (await locate());
    if (!p) return Alert.alert(t('p.locationTitle'), t('p.locationDenied'));
    setPlace(field, { ...p, name: await reverseGeocode(p) });
  };

  const requestRide = async () => {
    if (!pickup || !drop) return;
    setBusy(true);
    try {
      const { ride } = await api.requestRide(pickup, drop, vehicle, payMethod);
      setRide(ride);
    } catch (e: any) {
      if (e.data?.ride) setRide(e.data.ride);
      else Alert.alert(t('p.requestTitle'), e.message);
    } finally {
      setBusy(false);
    }
  };

  const cancelRide = () => {
    if (!ride) return;
    Alert.alert(t('p.cancelTitle'), t('p.cancelMsg'), [
      { text: t('common.no'), style: 'cancel' },
      {
        text: t('p.cancelYes'), style: 'destructive', onPress: async () => {
          try { await api.cancelRide(ride.id, 'passenger cancelled'); setRide(null); } catch (e: any) { Alert.alert(t('common.cancel'), e.message); }
        },
      },
    ]);
  };

  const submitRating = async (skip = false) => {
    if (finished && !skip) await api.rateRide(finished.id, stars).catch(() => {});
    setFinished(null);
    setDrop(null);
    setRoute(null);
  };

  const shown = ride ?? finished;
  const mapPickup = shown ? shown.pickup : pickup;
  const mapDrop = shown ? shown.drop : drop;
  const mapRoute = shown ? rideRoute : route?.coordinates ?? null;
  const swap = () => { setPickup(drop); setDrop(pickup); };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <MapView
        ref={mapRef}
        pickup={mapPickup}
        drop={mapDrop}
        route={mapRoute}
        me={location}
        captain={ride?.captain?.location ?? null}
        captainIcon={VEHICLES[ride?.vehicleType ?? 'car'].icon}
        padding={{ top: insets.top + 150, bottom: 380, left: 40, right: 40 }}
        onTap={onMapTap}
      />

      {/* Top: where from / where to */}
      {!shown && !mapPick && (
        <View style={[styles.top, { top: insets.top + 10 }]}>
          <Pressable style={styles.field} onPress={() => setPicker('pickup')}>
            <View style={[styles.dot, { backgroundColor: colors.primary }]} />
            <Text style={[styles.fieldText, !pickup && styles.placeholder]} numberOfLines={1}>{pickup?.name ?? t('p.whereFrom')}</Text>
          </Pressable>
          <View style={styles.divider} />
          <Pressable style={styles.field} onPress={() => setPicker('drop')}>
            <View style={[styles.dot, { backgroundColor: colors.danger, borderRadius: 2 }]} />
            <Text style={[styles.fieldText, !drop && styles.placeholder]} numberOfLines={1}>{drop?.name ?? t('p.whereTo')}</Text>
          </Pressable>
          {pickup && drop ? (
            <Pressable style={styles.swap} onPress={swap} hitSlop={8}><Text style={{ fontSize: 18 }}>⇅</Text></Pressable>
          ) : null}
        </View>
      )}

      {mapPick && (
        <View style={[styles.banner, { top: insets.top + 10 }]}>
          <Text style={styles.bannerText}>{t('p.tapMap', { point: mapPick === 'pickup' ? t('p.pickupPoint') : t('p.dropPoint') })}</Text>
          <Pressable onPress={() => setMapPick(null)} hitSlop={10}><Text style={styles.bannerCancel}>{t('common.cancel')}</Text></Pressable>
        </View>
      )}

      <Pressable style={[styles.recenter, { bottom: (shown || (pickup && drop) ? 360 : 150) + insets.bottom }]} onPress={() => mapRef.current?.recenter()}>
        <Text style={{ fontSize: 20 }}>◎</Text>
      </Pressable>

      {/* Bottom sheet */}
      {!mapPick && (
        <View style={[styles.sheet, { paddingBottom: 16 }]}>
          {finished ? (
            <RatingPanel ride={finished} methods={payMethods} onRide={setFinished} stars={stars} setStars={setStars} onSubmit={() => submitRating()} onSkip={() => submitRating(true)} />
          ) : ride ? (
            <ActiveRidePanel ride={ride} methods={payMethods} onRide={setRide} onCancel={cancelRide} />
          ) : pickup && drop ? (
            <ScrollView showsVerticalScrollIndicator={false}>
              <Row style={{ justifyContent: 'space-between', marginBottom: 10 }}>
                <Text style={styles.h2}>{t('p.chooseRide')}</Text>
                {estimate ? <Text style={styles.meta}>{km(estimate.distanceKm)} · {mins(estimate.durationMin)}</Text> : null}
              </Row>
              {(['bike', 'mini', 'car'] as VehicleType[]).map(v => {
                const opt = estimate?.options.find(o => o.type === v);
                const active = vehicle === v;
                return (
                  <Pressable key={v} style={[styles.opt, active && styles.optActive]} onPress={() => setVehicle(v)}>
                    <Text style={styles.optIcon}>{VEHICLES[v].icon}</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.optTitle}>{VEHICLES[v].label}</Text>
                      <Text style={styles.optDesc}>{t(VEHICLES[v].descKey)}</Text>
                    </View>
                    <Text style={styles.optFare}>{opt ? pkr(opt.fare) : estimating ? '…' : '—'}</Text>
                  </Pressable>
                );
              })}
              {payMethods.length > 1 ? <PaymentChoice methods={payMethods} value={payMethod} onChange={setPayMethod} /> : null}
              <Button
                title={estimate ? t('p.book', { vehicle: VEHICLES[vehicle].label }) : t('p.calculating')}
                onPress={requestRide}
                loading={busy}
                disabled={!estimate}
                style={{ marginTop: 10 }}
              />
              <Text style={styles.cash}>{isOnline(payMethod) ? t('pay.onlineNote') : t('p.cashNote')}</Text>
            </ScrollView>
          ) : (
            <View>
              <Text style={styles.h2}>{t('p.hello')}</Text>
              <Text style={styles.meta}>{t('p.helloSub')}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 12 }}>
                {[
                  { name: 'Skardu International Airport', lat: 35.33881, lng: 75.53655, label: 'quick.airport' as const },
                  { name: 'Yadgar Chowk', lat: 35.30098, lng: 75.63017, label: 'quick.bazaar' as const },
                  { name: 'Shangrila Resort', lat: 35.42756, lng: 75.45574, label: 'quick.shangrila' as const },
                  { name: 'Satpara Lake', lat: 35.22857, lng: 75.62999, label: 'quick.satpara' as const },
                  { name: 'DHQ Hospital Skardu', lat: 35.2901, lng: 75.65944, label: 'quick.dhq' as const },
                ].map(p => (
                  <Pressable key={p.name} style={styles.quick} onPress={() => setDrop({ name: p.name, lat: p.lat, lng: p.lng })}>
                    <Text style={styles.quickText}>{t(p.label)}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          )}
        </View>
      )}

      <PlacePicker
        visible={!!picker}
        title={picker === 'pickup' ? t('p.pickupLocation') : t('p.dropLocation')}
        onClose={() => setPicker(null)}
        onPick={p => { if (picker) setPlace(picker, p); setPicker(null); }}
        onPickOnMap={() => { setMapPick(picker); setPicker(null); }}
        onUseMyLocation={() => picker && useMyLocationFor(picker)}
      />
    </View>
  );
}

function ActiveRidePanel({ ride, methods, onRide, onCancel }: { ride: Ride; methods: PaymentOption[]; onRide: (r: Ride) => void; onCancel: () => void }) {
  const styles = useStyles();
  const { t } = useT();
  const s = statusText(ride.status, t);
  const c = ride.captain;
  return (
    <View>
      <Row style={{ gap: 10, marginBottom: 4 }}>
        <View style={[styles.pulse, { backgroundColor: s.color }]} />
        <Text style={styles.h2}>{s.title}</Text>
      </Row>
      <Text style={styles.meta}>{s.sub}</Text>

      {c ? (
        <Card style={styles.captain}>
          <Row style={{ gap: 12 }}>
            <View style={styles.avatar}><Text style={styles.avatarText}>{c.name.charAt(0).toUpperCase()}</Text></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.capName}>{c.name}  <Text style={styles.capRating}>★ {c.rating.toFixed(1)}</Text></Text>
              <Text style={styles.meta}>{c.vehicle.color} {c.vehicle.model}</Text>
            </View>
            <View style={styles.plate}><Text style={styles.plateText}>{c.vehicle.plate}</Text></View>
          </Row>
          <Button title={t('p.callCaptain')} icon="📞" variant="outline" style={{ marginTop: 12, height: 46 }} onPress={() => Linking.openURL(`tel:${c.phone}`)} />
        </Card>
      ) : null}

      <View style={styles.tripBox}>
        <Text style={styles.tripLine} numberOfLines={1}>🟢  {ride.pickup.name}</Text>
        <Text style={styles.tripLine} numberOfLines={1}>🔴  {ride.drop.name}</Text>
        <Row style={{ justifyContent: 'space-between', marginTop: 8 }}>
          <Chip text={`${VEHICLES[ride.vehicleType].icon} ${VEHICLES[ride.vehicleType].label}`} />
          <Text style={styles.fare}>{pkr(ride.fare)}</Text>
        </Row>
      </View>
      {isOnline(ride.payment?.method) ? <RidePaymentBox ride={ride} methods={methods} onRide={onRide} /> : null}

      {['searching', 'accepted', 'arriving'].includes(ride.status) ? (
        <Button title={t('p.cancelRide')} variant="danger" onPress={onCancel} style={{ marginTop: 12 }} />
      ) : null}
    </View>
  );
}

function RatingPanel({ ride, methods, onRide, stars, setStars, onSubmit, onSkip }: { ride: Ride; methods: PaymentOption[]; onRide: (r: Ride) => void; stars: number; setStars: (n: number) => void; onSubmit: () => void; onSkip: () => void }) {
  const styles = useStyles();
  const { t } = useT();
  return (
    <View style={{ alignItems: 'center' }}>
      <Text style={{ fontSize: 40 }}>🎉</Text>
      <Text style={styles.h2}>{t('p.arrived')}</Text>
      <Text style={styles.fareBig}>{pkr(ride.fare)}</Text>
      {isOnline(ride.payment?.method)
        ? <View style={{ alignSelf: 'stretch' }}><RidePaymentBox ride={ride} methods={methods} onRide={onRide} /></View>
        : <Text style={styles.meta}>{t('p.cashPayment', { km: km(ride.distanceKm) })}</Text>}
      <Text style={[styles.meta, { marginTop: 16, marginBottom: 8 }]}>{t('p.rate', { name: ride.captain?.name ?? t('p.captainFallback') })}</Text>
      <Stars value={stars} onChange={setStars} size={38} />
      <Button title={t('p.submitRating')} onPress={onSubmit} style={{ alignSelf: 'stretch', marginTop: 16 }} />
      <Button title={t('common.skip')} variant="ghost" onPress={onSkip} style={{ alignSelf: 'stretch', height: 44 }} />
    </View>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  top: { position: 'absolute', left: 14, right: 14, backgroundColor: colors.card, borderRadius: radius.lg, paddingHorizontal: 16, paddingVertical: 6, ...shadow },
  field: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 48, paddingRight: 36 },
  fieldText: { fontSize: 16, fontWeight: '600', color: colors.text, flex: 1 },
  placeholder: { color: colors.subtle, fontWeight: '500' },
  dot: { width: 12, height: 12, borderRadius: 6 },
  divider: { height: 1, backgroundColor: colors.border, marginLeft: 24 },
  swap: { position: 'absolute', right: 14, top: 38, width: 34, height: 34, borderRadius: 17, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  banner: { position: 'absolute', left: 14, right: 14, backgroundColor: colors.dark, borderRadius: radius.md, padding: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', ...shadow },
  bannerText: { color: '#fff', fontWeight: '700', flex: 1 },
  bannerCancel: { color: colors.accent, fontWeight: '800' },
  recenter: { position: 'absolute', right: 16, width: 46, height: 46, borderRadius: 23, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center', ...shadow },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '62%', backgroundColor: colors.card, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: 20, ...shadow },
  h2: { fontSize: 20, fontWeight: '800', color: colors.text },
  meta: { fontSize: 14, color: colors.muted, marginTop: 2 },
  opt: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 12, borderRadius: radius.md, borderWidth: 2, borderColor: 'transparent', marginBottom: 6 },
  optActive: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  optIcon: { fontSize: 30 },
  optTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  optDesc: { fontSize: 13, color: colors.muted, marginTop: 2 },
  optFare: { fontSize: 17, fontWeight: '800', color: colors.text },
  cash: { fontSize: 12, color: colors.muted, textAlign: 'center', marginTop: 10 },
  quick: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 99, backgroundColor: colors.bg, marginRight: 8 },
  quickText: { fontWeight: '700', color: colors.text },
  pulse: { width: 12, height: 12, borderRadius: 6 },
  captain: { marginTop: 14, padding: 14 },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.onPrimary, fontSize: 20, fontWeight: '800' },
  capName: { fontSize: 16, fontWeight: '700', color: colors.text },
  capRating: { color: colors.accent, fontSize: 14 },
  plate: { backgroundColor: colors.bg, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderColor: colors.border },
  plateText: { fontWeight: '800', letterSpacing: 1, color: colors.text },
  tripBox: { marginTop: 14, backgroundColor: colors.bg, borderRadius: radius.md, padding: 14, gap: 6 },
  tripLine: { fontSize: 15, color: colors.text, fontWeight: '500' },
  fare: { fontSize: 20, fontWeight: '800', color: colors.text },
  fareBig: { fontSize: 34, fontWeight: '800', color: colors.primary, marginTop: 6 },
}));
