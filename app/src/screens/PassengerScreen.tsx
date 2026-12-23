import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { Avatar } from '../components/Avatar';
import PlacePicker from '../components/PlacePicker';
import { API_URL } from '../config';
import { mediaUri } from '../media/mediaUtils';
import { PaymentChoice, RidePaymentBox, canSwitchToTransfer, isOnline, usePaymentMethods } from '../components/RidePayment';
import { Button, Card, Chip, LocateIcon, Row, Stars } from '../components/ui';
import { useT } from '../i18n/LanguageContext';
import MapView, { type MapHandle, type NearbyCar } from '../map/MapView';
import { useTrackedRoute } from '../map/useTrackedRoute';
import { SKARDU_CENTER } from '../config';
import { makeStyles, radius, useTheme } from '../theme';
import type { Estimate, LatLng, PaymentMethod, PaymentOption, Place, Ride, VehicleType } from '../types';
import { fetchRouteVia, reverseGeocode, type Route } from '../utils/geo';
import { km, mins, pkr, statusText, VEHICLES } from '../utils/format';
import { useMyLocation } from '../utils/useMyLocation';
import { liveBus, optimistic } from '../live/policy';
import { useLive } from '../live/useLive';
import { useComms } from '../chat/Comms';
import { RideCommsButtons } from '../chat/RideComms';
import { Celebration, PriceTag, RewardPill, WelcomeBanner, useRewards, type CelebrationInfo } from '../rewards/Rewards';
import { onceTracker, optionPrice, ridePrice, showWelcome } from '../rewards/logic';
import { SlideSheet } from '../components/SlideSheet';
import { rideSheetDefaultOpen } from '../components/sheetLogic';
import { showAlert } from '../dialog/Dialog';
import { OfferPicker, CounterOffers } from '../offerFare/OfferFare';
import { SchedulePicker, UpcomingRides } from '../schedule/Schedule';
import { PlaceChips } from '../places/Places';
import { StopRows } from '../stops/Stops';
import { CheckInCard, ShareTripBox } from '../share/Share';
import { removeStopAt, reverseStops, setStopAt, stopsBody, stopsRules, tripPoints } from '../stops/logic';
import { bookingBody, clampWhen, scheduleError, scheduleWindow, whenText } from '../schedule/logic';
import { offerRange, offerRangeError, offerToSend } from '../offerFare/logic';
import { AskMoreTime, FareBreakdown, RideCodeCard, SearchCountdown, WaitTimer } from '../ride/RideExtras';
import { showRiderCode } from '../ride/waitLogic';
import { SurgeBanner } from '../surge/Surge';
import { acceptedMultiplier, isQuietReward, isWelcomeReward, multLabel, surgeChange } from '../surge/logic';

const celebrateOnce = onceTracker(); // v2.3 P5: confetti once per discounted ride

type Field = 'pickup' | 'drop' | 'stop';

export default function PassengerScreen() {
  const { colors } = useTheme();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const mapRef = useRef<MapHandle>(null);
  const { t } = useT();
  const { location, accuracy, locate } = useMyLocation();

  const [pickup, setPickup] = useState<Place | null>(null);
  const [drop, setDrop] = useState<Place | null>(null);
  const [stops, setStops] = useState<Place[]>([]); // 23 Dec 2026 "Add a stop": between pickup and drop
  const [stopAt, setStopAt_] = useState(0); // which stop the place search is for (== stops.length: a new one)
  const [route, setRoute] = useState<Route | null>(null);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [rulesSeen, setRulesSeen] = useState<ReturnType<typeof stopsRules>>(null); // the stop rules stay while a new estimate loads (the "Add a stop" row does not flicker)
  const estimateRules = stopsRules(estimate) ?? rulesSeen;
  useEffect(() => { const r = stopsRules(estimate); if (r) setRulesSeen(r); }, [estimate]);
  const [vehicle, setVehicle] = useState<VehicleType>('car');
  const [whenAt, setWhenAt] = useState<number | null>(null); // 21 Dec 2026 scheduled rides: null = ride now
  const [offerAmt, setOfferAmt] = useState<number | null>(null); // 20 Dec 2026 "Offer your fare": null = normal fare
  const [picker, setPicker] = useState<Field | null>(null);
  const [mapPick, setMapPick] = useState<Field | null>(null);
  const [ride, setRide] = useState<Ride | null>(null);
  const [finished, setFinished] = useState<Ride | null>(null);
  const [stars, setStars] = useState(5);
  const [busy, setBusy] = useState(false);
  const [estimating, setEstimating] = useState(false);
  const [rideRoute, setRideRoute] = useState<[number, number][] | null>(null);
  const [sheetH, setSheetH] = useState(360); // the map keeps pins, car and route above the bottom sheet
  const [sheetOpen, setSheetOpen] = useState(false); // slide-up sheet: compact (big map) or open (details)
  const payMethods = usePaymentMethods();
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  // If a method gets switched off on the server, fall back to cash.
  useEffect(() => { if (!payMethods.some(m => m.id === payMethod)) setPayMethod('cash'); }, [payMethods, payMethod]);

  useEffect(() => { locate(); }, [locate]);
  // v2.3 P5: welcome offer (home banner, struck-through fares, confetti when a discounted ride completes)
  const { data: rewards } = useRewards();
  const welcome = rewards?.rider;
  const [celebration, setCelebration] = useState<CelebrationInfo>(null);

  useEffect(() => { setOfferAmt(null); }, [vehicle, estimate]);
  useEffect(() => { if (!drop) setStops([]); }, [drop]);
  useEffect(() => { setWhenAt(null); }, [pickup, drop, stops]); // a new estimate / vehicle starts at the normal fare

  // Route + fare whenever both points are set.
  useEffect(() => {
    setRoute(null);
    setEstimate(null);
    if (!pickup || !drop) return;
    let alive = true;
    setEstimating(true);
    Promise.all([fetchRouteVia(tripPoints(pickup, stops, drop)), api.estimate(pickup, drop, stopsBody(stops)).catch(() => null)]).then(([r, e]) => {
      if (!alive) return;
      setRoute(r);
      setEstimate(e);
      setEstimating(false);
    });
    return () => { alive = false; };
  }, [pickup, drop, stops]);

  // Route line for the ride in progress (also after an app restart).
  const shownId = (ride ?? finished)?.id;
  useEffect(() => {
    const r = ride ?? finished;
    setRideRoute(null);
    if (!r) return;
    let alive = true;
    fetchRouteVia(tripPoints(r.pickup, r.stops ?? [], r.drop)).then(x => alive && setRideRoute(x?.coordinates ?? null));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownId]);

  // Live ride sync (v2.3). One function for: restoring a ride after an app restart, following the ride every 2.5 s
  // while it is in progress, a light check when idle, and instant reloads after push alerts / tab taps / app foreground.
  const rideRef = useRef<Ride | null>(null);
  rideRef.current = ride;
  const dropped = useRef(new Set<string>()); // rides cancelled here: ignore an in-flight poll that still says "searching"
  const { observeRide } = useComms();
  const sync = useCallback(async () => {
    const cur = rideRef.current;
    const { ride: active } = await api.activeRide();
    observeRide(active); // v2.3 P4: rings an incoming in-app call wherever the user is
    if (active && active.status !== 'completed' && active.status !== 'cancelled') {
      if (!dropped.current.has(active.id)) setRide(active);
      return;
    }
    if (!cur || dropped.current.has(cur.id)) return;
    // The ride has left the active states: find out how it ended.
    const last = active && active.id === cur.id ? active : (await api.ride(cur.id)).ride;
    if (last.status !== 'completed' && last.status !== 'cancelled') { setRide(last); return; }
    setRide(null);
    liveBus.invalidate('history');
    if (last.status === 'completed') {
      setFinished(last); setStars(5);
      liveBus.invalidate('rewards');
      if (isWelcomeReward(last) && last.reward && celebrateOnce(last.id)) { // quiet-time discounts get no confetti
        const n = last.reward.n ?? 1, of = last.reward.of ?? 1;
        const left = Math.max(0, of - n);
        setCelebration({ emoji: '🥳', title: t('rw.cel.riderTitle'), amount: pkr(last.discount!),
          sub: left > 0 ? t('rw.cel.riderSub', { n, of, left }) : t('rw.cel.riderLast') });
      }
    }
    else if (last.cancelledBy !== 'passenger') {
      // OTA 2026-12-17: the server auto-cancels a search after N min (no fee): say so.
      const auto = last.cancelledBy === 'system' && (last.cancelReason || cur.searchTimeoutMin);
      showAlert(t('p.noCaptainTitle'), auto ? t('p.noCaptainAuto', { min: cur.searchTimeoutMin ?? 15 }) : t('p.noCaptain'));
    }
  }, [t, observeRide]);
  useLive(sync, { kind: ride ? 'rideActive' : 'rideIdle', keys: ['ride'] });

  // v2.3 P3: nearby captains on the home map (anonymous, approximate; every 15 s while this tab is on screen).
  const [nearby, setNearby] = useState<{ cars: NearbyCar[]; nearestEtaMin: number | null } | null>(null);
  const nearAt = pickup ?? location ?? SKARDU_CENTER;
  const nearType = pickup && drop ? vehicle : undefined;
  const loadNearby = useCallback(() => api.nearbyCaptains(nearAt, nearType).then(setNearby).catch(() => {}),
    [nearAt.lat, nearAt.lng, nearType]); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(loadNearby, { kind: 'nearby', enabled: !ride && !finished });
  useEffect(() => { if (ride || finished) setNearby(null); }, [ride, finished]);

  // v2.3 P3: live captain car. Route + ETA follow the car: to the pickup, then (on trip) to the drop-off.
  const live = ride && (ride.status === 'accepted' || ride.status === 'arriving' || ride.status === 'ontrip') ? ride : null;
  const carPos = live?.captain?.location ?? null;
  const legTarget = live ? (live.status === 'ontrip' ? live.drop : live.pickup) : null;
  const tracked = useTrackedRoute(carPos, legTarget, live && carPos ? `${live.id}:${live.status === 'ontrip' ? 'drop' : 'pickup'}` : null);
  const trackStale = !!live?.tracking?.stale;

  // Slide-up sheet default per step: choosing a ride starts compact; a ride is open while searching (Cancel is there)
  // and compact once a captain is on the way, so the map with the car is big.
  const rideStatus = ride?.status ?? null;
  useEffect(() => { setSheetOpen(rideStatus ? rideSheetDefaultOpen(rideStatus) : false); }, [rideStatus, ride?.id, !!(pickup && drop)]); // eslint-disable-line react-hooks/exhaustive-deps

  const setPlace = (field: Field, p: Place) => (field === 'pickup' ? setPickup(p) : field === 'stop' ? setStops(cur => setStopAt(cur, stopAt, p, estimateRules?.max ?? 2)) : setDrop(p));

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
    if (!p) return showAlert(t('p.locationTitle'), t('p.locationDenied'));
    setPlace(field, { ...p, name: await reverseGeocode(p) });
  };


  // 21 Dec 2026 scheduled rides: book for later (fare locked, captains alerted shortly before pickup)
  const scheduleRide = async () => {
    const win = scheduleWindow(estimate);
    if (!pickup || !drop || whenAt == null || !win) return;
    setBusy(true);
    try {
      const when = clampWhen(whenAt, Date.now(), win);
      await api.scheduleRide(pickup, drop, vehicle, bookingBody(when).when);
      setWhenAt(null); setDrop(null);
      liveBus.invalidate('ride');
      showAlert(t('sc.doneTitle'), t('sc.doneMsg', { when: whenText(when, Date.now(), { today: t('sc.today'), tomorrow: t('sc.tomorrow') }), min: win.dispatchLeadMin }), undefined, { icon: '🗓️' });
    } catch (e: any) {
      const se = scheduleError(e);
      showAlert(t('sc.title'), se ? se.message : e.message);
    } finally { setBusy(false); }
  };

  const requestRide = async (surgeOk = acceptedMultiplier(estimate)) => {
    if (!pickup || !drop) return;
    setBusy(true);
    try {
      const opt = estimate?.options.find(o => o.type === vehicle);
      const sendOffer = offerToSend(offerAmt, opt?.fare, offerRange(opt));
      const { ride } = await api.requestRide(pickup, drop, vehicle, payMethod, surgeOk, sendOffer, stopsBody(stops));
      setRide(ride);
      liveBus.invalidate('history');
    } catch (e: any) {
      const up = surgeChange(e); // 18 Dec 2026: demand rose since the estimate -> show the new fare, book only on Yes
      if (up) {
        setEstimate(cur => cur ? { ...cur, surge: { multiplier: up.multiplier, level: up.multiplier >= 1.3 ? 'high' : 'busy' },
          options: cur.options.map(o => o.type === vehicle ? { ...o, fareBase: up.baseFare, fare: up.fare, discount: undefined, payable: undefined } : o) } : cur);
        showAlert(t('sg.changedTitle'), t('sg.changedMsg', { vehicle: VEHICLES[vehicle].label, fare: pkr(up.fare), mult: multLabel(up.multiplier) }), [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('sg.bookNew', { fare: pkr(up.fare) }), onPress: () => { requestRide(up.multiplier); } },
        ], { icon: '⚡' });
      } else if (e.data?.ride) setRide(e.data.ride);
      else if (offerRangeError(e)) { const rg = offerRangeError(e)!; setOfferAmt(null); showAlert(t('of.rangeTitle'), t('of.rangeMsg', { min: pkr(rg.min), max: pkr(rg.max) })); }
      else showAlert(t('p.requestTitle'), e.message);
    } finally {
      setBusy(false);
    }
  };

  const cancelRide = () => {
    if (!ride) return;
    showAlert(t('p.cancelTitle'), t('p.cancelMsg'), [
      { text: t('common.no'), style: 'cancel' },
      {
        text: t('p.cancelYes'), style: 'destructive', onPress: async () => {
          // Optimistic: the sheet closes at once; if the server refuses (e.g. trip already started) the ride comes back.
          const prev = ride;
          dropped.current.add(prev.id);
          try { await optimistic<Ride | null, unknown>(prev, null, setRide, () => api.cancelRide(prev.id, 'passenger cancelled')); liveBus.invalidate('history'); }
          catch (e: any) { dropped.current.delete(prev.id); showAlert(t('common.cancel'), e.message); }
        },
      },
    ], { icon: "🚫" });
  };

  const submitRating = async (skip = false) => {
    // Optimistic: close the rating panel at once, send the stars in the background.
    const f = finished;
    setFinished(null);
    setDrop(null);
    setStops([]);
    setRoute(null);
    if (f && !skip) api.rateRide(f.id, stars).then(() => liveBus.invalidate('history', 'me')).catch(() => {});
  };

  const shown = ride ?? finished;
  const mapPickup = shown ? shown.pickup : pickup;
  const mapDrop = shown ? shown.drop : drop;
  // Searching / finished: the whole trip. Captain on the way: only the road from the car to the pickup (like Careem).
  const mapRoute = live && carPos ? (tracked.route?.coordinates ?? (live.status === 'ontrip' ? rideRoute : null)) : shown ? rideRoute : route?.coordinates ?? null;
  const etaLabel = !live || tracked.etaMin == null ? null
    : live.status === 'arriving' || (live.status === 'accepted' && tracked.etaMin === 0) ? t('trk.here')
    : `${t('trk.min', { n: tracked.etaMin })}<small>${km(tracked.remainingKm ?? 0)}</small>`;
  const swap = () => { setPickup(drop); setDrop(pickup); setStops(reverseStops(stops)); };
  // Which bottom sheet: the slide-up one while choosing a ride or riding, a plain one on home / rating.
  const slide: 'ride' | 'choose' | null = finished ? null : ride ? 'ride' : pickup && drop ? 'choose' : null;
  const recenterAbove = (
    <Pressable style={styles.recenterFloat} onPress={() => mapRef.current?.recenter()} accessibilityLabel={t('map.recenter')} testID="recenter">
      <LocateIcon color={colors.primary} active />
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <MapView
        ref={mapRef}
        pickup={mapPickup}
        route={mapRoute}
        me={location}
        meAccuracy={accuracy}
        captain={carPos}
        captainHeading={live?.captain?.heading ?? null}
        vehicleType={ride?.vehicleType ?? 'car'}
        trackRoute={!!(live && carPos)}
        drop={live && live.status !== 'ontrip' ? null : mapDrop}
        nearby={!shown ? nearby?.cars ?? null : null}
        etaLabel={etaLabel}
        etaTarget={live ? (live.status === 'ontrip' ? 'drop' : 'pickup') : null}
        attribTop={shown ? insets.top + 8 : insets.top + 128}
        padding={{ top: insets.top + (shown ? 70 : 150), bottom: Math.min(sheetH + 24, 620), left: 50, right: 50 }}
        onTap={onMapTap}
      />

      {/* Top: where from / where to */}
      {!shown && !mapPick && (
        <View style={[styles.top, { top: insets.top + 10 }]}>
          <Pressable style={styles.field} onPress={() => setPicker('pickup')}>
            <View style={[styles.dot, { backgroundColor: colors.primary }]} />
            <Text style={[styles.fieldText, !pickup && styles.placeholder]} numberOfLines={1}>{pickup?.name ?? t('p.whereFrom')}</Text>
          </Pressable>
          {pickup && drop ? <StopRows stops={stops} rules={estimateRules} onEdit={i => { setStopAt_(i); setPicker('stop'); }} onAdd={() => { setStopAt_(stops.length); setPicker('stop'); }} onRemove={i => setStops(cur => removeStopAt(cur, i))} /> : null}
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

      {!shown && !mapPick && nearby ? (
        <View style={[styles.nearChip, { top: insets.top + 150 }]} pointerEvents="none" testID="nearby-chip">
          <Text style={styles.nearText}>
            {nearby.cars.length === 0 ? t('trk.noneNearby')
              : nearby.cars.length === 1 ? `${VEHICLES[nearType ?? 'car'].icon} ${t('trk.nearbyOne', { min: nearby.nearestEtaMin ?? 1 })}`
              : `${VEHICLES[nearType ?? 'car'].icon} ${t('trk.nearby', { n: nearby.cars.length, min: nearby.nearestEtaMin ?? 1 })}`}
          </Text>
        </View>
      ) : null}

      {mapPick && (
        <View style={[styles.banner, { top: insets.top + 10 }]}>
          <Text style={styles.bannerText}>{t('p.tapMap', { point: mapPick === 'pickup' ? t('p.pickupPoint') : t('p.dropPoint') })}</Text>
          <Pressable onPress={() => setMapPick(null)} hitSlop={10}><Text style={styles.bannerCancel}>{t('common.cancel')}</Text></Pressable>
        </View>
      )}

      {/* Recenter: floats above the static sheets here; rides on top of the slide-up sheet below. */}
      {mapPick || !slide ? (
        <Pressable style={[styles.recenter, { bottom: (mapPick ? 30 : sheetH + 12) + insets.bottom }]} onPress={() => mapRef.current?.recenter()} accessibilityLabel={t('map.recenter')} testID="recenter">
          <LocateIcon color={colors.primary} active />
        </Pressable>
      ) : null}

      {/* Bottom sheet. Choosing a ride and the live ride use the slide-up sheet (OTA polish): compact by default
          so the map stays big; drag up or tap for details. Home and the rating panel stay a plain sheet. */}
      {!mapPick && slide === 'ride' && ride ? (
        <SlideSheet key={`ride-${ride.id}`} expanded={sheetOpen} onExpandedChange={setSheetOpen} onRestHeight={setSheetH} testID="ride-sheet"
          hint={{ open: t('sheet.more'), close: t('sheet.less') }}
          above={recenterAbove}
          header={<ActiveRideSummary ride={ride} eta={live ? { min: tracked.etaMin, km: tracked.remainingKm, stale: trackStale } : null} />}>
          <ActiveRidePanel ride={ride} methods={payMethods} onRide={setRide} onCancel={cancelRide} />
        </SlideSheet>
      ) : !mapPick && slide === 'choose' ? (
        <SlideSheet key="choose" expanded={sheetOpen} onExpandedChange={setSheetOpen} onRestHeight={setSheetH} testID="choose-sheet"
          hint={{ open: t('sheet.more'), close: t('sheet.less') }}
          above={recenterAbove}
          header={
            <View>
              <Row style={{ justifyContent: 'space-between', marginBottom: 10 }}>
                <Text style={styles.h2}>{t('p.chooseRide')}</Text>
                {estimate ? <Text style={styles.meta}>{km(estimate.distanceKm)} · {mins(estimate.durationMin)}</Text> : null}
              </Row>
              <SurgeBanner surge={estimate?.surge} />
              <Row style={{ gap: 8 }}>
                {(['bike', 'mini', 'car'] as VehicleType[]).map(v => {
                  const opt = estimate?.options.find(o => o.type === v);
                  const active = vehicle === v;
                  return (
                    <Pressable key={v} style={[styles.vchip, active && styles.optActive]} onPress={() => setVehicle(v)} accessibilityRole="radio" accessibilityState={{ selected: active }} testID={`vehicle-${v}`}>
                      <Text style={styles.vchipIcon}>{VEHICLES[v].icon}</Text>
                      <Text style={styles.vchipTitle} numberOfLines={1}>{VEHICLES[v].label}</Text>
                      {opt ? <PriceTag {...optionPrice(opt)!} size={15} style={{ alignItems: 'center' }} testID={`fare-${v}`} /> : <Text style={styles.optFare}>{estimating ? '…' : '—'}</Text>}
                    </Pressable>
                  );
                })}
              </Row>
            </View>
          }
          footer={
            <View>
              {(() => {
                const o = estimate?.options.find(x => x.type === vehicle);
                const rg = offerRange(o);
                return o && rg && estimate?.offer?.enabled ? <OfferPicker range={rg} base={o.fare} value={offerAmt ?? o.fare} onChange={setOfferAmt} style={{ marginTop: 0, marginBottom: 10 }} /> : null;
              })()}
              {scheduleWindow(estimate) ? <SchedulePicker win={scheduleWindow(estimate)!} value={whenAt} onChange={setWhenAt} /> : null}
              {whenAt != null && scheduleWindow(estimate) ? (
                <Button title={t('sc.book', { vehicle: VEHICLES[vehicle].label, when: whenText(whenAt, Date.now(), { today: t('sc.today'), tomorrow: t('sc.tomorrow') }) })} onPress={scheduleRide} loading={busy} testID="book-scheduled" />
              ) : (
                <Button title={estimate ? t('p.book', { vehicle: VEHICLES[vehicle].label }) : t('p.calculating')} onPress={() => requestRide()} loading={busy} disabled={!estimate} testID="book-ride" />
              )}
              <Text style={styles.cash}>{whenAt != null ? t('sc.cashNote') : isOnline(payMethod) ? t('pay.onlineNote') : t('p.cashNote')}</Text>
            </View>
          }>
          <View style={styles.opt}>
            <Text style={styles.optIcon}>{VEHICLES[vehicle].icon}</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.optTitle}>{VEHICLES[vehicle].label}</Text>
              <Text style={styles.optDesc}>{t(VEHICLES[vehicle].descKey)}</Text>
            </View>
          </View>
          {(() => {
            const o = estimate?.options.find(x => x.type === vehicle);
            return o?.discount && estimate?.reward ? (
              <View style={styles.appliedRow} testID="reward-applied">
                <Text style={styles.appliedText}>{t('rw.applied', { amount: pkr(o.discount) })}</Text>
                <Text style={styles.appliedCount}>{estimate.reward.n}/{estimate.reward.of}</Text>
              </View>
            ) : null;
          })()}
          {payMethods.length > 1 ? <View style={{ marginTop: 10 }}><PaymentChoice methods={payMethods} value={payMethod} onChange={setPayMethod} /></View> : null}
        </SlideSheet>
      ) : !mapPick && (
        <View style={[styles.sheet, { paddingBottom: 12 }]} onLayout={e => setSheetH(Math.round(e.nativeEvent.layout.height))}>
          <View style={styles.handle} />
          {finished ? (
            <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetContent} showsVerticalScrollIndicator nestedScrollEnabled keyboardShouldPersistTaps="handled" testID="rating-scroll">
              <RatingPanel ride={finished} methods={payMethods} onRide={setFinished} stars={stars} setStars={setStars} onSubmit={() => submitRating()} onSkip={() => submitRating(true)} />
            </ScrollView>
          ) : (
            <View>
              {showWelcome(welcome) ? <WelcomeBanner amount={welcome!.amount} used={welcome!.used} total={welcome!.total} /> : null}
              <Text style={[styles.h2, showWelcome(welcome) && { marginTop: 14 }]}>{t('p.hello')}</Text>
              <Text style={styles.meta}>{t('p.helloSub')}</Text>
              <UpcomingRides />
              <PlaceChips style={{ marginTop: 12 }} onPick={p => setDrop(p)} />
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
        title={picker === 'pickup' ? t('p.pickupLocation') : picker === 'stop' ? t('st.pickTitle') : t('p.dropLocation')}
        onClose={() => setPicker(null)}
        onPick={p => { if (picker) setPlace(picker, p); setPicker(null); }}
        onPickOnMap={() => { setMapPick(picker); setPicker(null); }}
        onUseMyLocation={() => picker && useMyLocationFor(picker)}
        saved
      />
      <Celebration info={celebration} onClose={() => setCelebration(null)} />
    </View>
  );
}

type Eta = { min: number | null; km: number | null; stale: boolean } | null;
/** Always-visible top of the ride sheet: status, live ETA and a compact captain line (plate + call / message). */
function ActiveRideSummary({ ride, eta }: { ride: Ride; eta?: Eta }) {
  const styles = useStyles();
  const { t } = useT();
  const s = statusText(ride.status, t);
  const c = ride.captain;
  // Live ETA line (v2.3 P3): updates with every captain position.
  const etaLine = !eta || eta.min == null || eta.km == null ? null
    : ride.status === 'arriving' || (ride.status === 'accepted' && eta.min === 0) ? t('trk.atPickup')
    : ride.status === 'ontrip' ? t('trk.toDrop', { place: ride.drop.name, min: t('trk.min', { n: eta.min }), km: km(eta.km) })
    : t('trk.toPickup', { min: t('trk.min', { n: eta.min }), km: km(eta.km) });
  return (
    <View>
      <Row style={{ gap: 10, marginBottom: 2 }}>
        <View style={[styles.pulse, { backgroundColor: s.color }]} />
        <Text style={[styles.h2, { flex: 1 }]} numberOfLines={1}>{s.title}</Text>
        <PriceTag {...ridePrice(ride)} size={17} testID="ride-fare-top" />
      </Row>
      {etaLine ? (
        <View style={styles.etaBox} testID="live-eta">
          <Text style={styles.etaText} numberOfLines={2}>{etaLine}</Text>
          {eta?.stale ? <Text style={styles.etaStale}>{t('trk.lastSeen')}</Text> : null}
        </View>
      ) : <Text style={styles.meta} numberOfLines={2}>{s.sub}</Text>}
      {showRiderCode(ride) ? <RideCodeCard code={ride.startOtp!.code!} /> : null}
      {ride.status === 'arriving' ? <WaitTimer ride={ride} role="rider" /> : null}
      {c ? (
        <Row style={{ gap: 10, marginTop: 12 }}>
          <Avatar name={c.name} uri={c.avatarUrl} size={42} testID="captain-avatar" />
          <View style={{ flex: 1 }}>
            <Text style={styles.capName} numberOfLines={1}>{c.name}  <Text style={styles.capRating}>★ {c.rating.toFixed(1)}</Text></Text>
            <Text style={styles.meta} numberOfLines={1}>{c.vehicle.color} {c.vehicle.model}</Text>
          </View>
          <View style={styles.plate}><Text style={styles.plateText}>{c.vehicle.plate}</Text></View>
        </Row>
      ) : null}
      {c ? <RideCommsButtons ride={ride} style={{ marginTop: 10 }} /> : null}
    </View>
  );
}

/** The part of the ride sheet that slides open: captain + vehicle details, trip, payment, cancel. */
function ActiveRidePanel({ ride, methods, onRide, onCancel }: { ride: Ride; methods: PaymentOption[]; onRide: (r: Ride) => void; onCancel: () => void }) {
  const styles = useStyles();
  const { t } = useT();
  const s = statusText(ride.status, t);
  const c = ride.captain;
  const [asking, setAsking] = useState(false);
  const askMore = async () => { // OTA 2026-12-17: "Please give me 5 min"
    setAsking(true);
    try { onRide((await api.askWaitMore(ride.id)).ride); }
    catch (e: any) { if (e?.data?.ride) onRide(e.data.ride); else showAlert(t('wt.askTitle'), e.message); }
    finally { setAsking(false); }
  };
  return (
    <View>
      {c ? <Text style={styles.meta}>{s.sub}</Text> : null}
      <CheckInCard ride={ride} onRide={onRide} />
      {ride.status === 'searching' ? <SearchCountdown ride={ride} /> : null}
      {ride.status === 'searching' && ride.offer ? <CounterOffers ride={ride} onRide={onRide} /> : null}
      {ride.status === 'accepted' ? <WaitTimer ride={ride} role="rider" /> : null}
      <AskMoreTime ride={ride} onAsk={askMore} busy={asking} />
      {c ? (
        <Card style={styles.captain}>
          <Row style={{ gap: 12 }}>
            {c.vehiclePhotoUrl ? <Image source={{ uri: mediaUri(c.vehiclePhotoUrl, API_URL) }} style={styles.vehPhoto} resizeMode="cover" /> : <Text style={{ fontSize: 34 }}>{VEHICLES[ride.vehicleType].icon}</Text>}
            <View style={{ flex: 1 }}>
              <Text style={styles.capRating}>★ {c.rating.toFixed(1)}{c.ratingCount ? <Text style={styles.meta}>  ({c.ratingCount})</Text> : null}</Text>
              <Text style={styles.meta} numberOfLines={2}>{c.vehicle.color} {c.vehicle.model}</Text>
              <View style={[styles.plate, { alignSelf: 'flex-start', marginTop: 6 }]}><Text style={styles.plateText}>{c.vehicle.plate}</Text></View>
            </View>
          </Row>
        </Card>
      ) : null}

      <View style={styles.tripBox}>
        <Text style={styles.tripLine} numberOfLines={1}>🟢  {ride.pickup.name}</Text>
        {(ride.stops ?? []).map((s, i) => <Text key={i} style={styles.tripLine} numberOfLines={1}>🟠  {s.name}</Text>)}
        <Text style={styles.tripLine} numberOfLines={1}>🔴  {ride.drop.name}</Text>
        <Row style={{ justifyContent: 'space-between', marginTop: 8 }}>
          <Chip text={`${VEHICLES[ride.vehicleType].icon} ${VEHICLES[ride.vehicleType].label}`} />
          <PriceTag {...ridePrice(ride)} size={20} testID="ride-fare" />
        </Row>
        {isWelcomeReward(ride) && ride.reward ? <RewardPill n={ride.reward.n ?? 1} of={ride.reward.of ?? 1} amount={ride.discount!} style={{ marginTop: 6 }} /> : null}
        {isQuietReward(ride) ? <Chip text={t('sg.quietPill', { amount: pkr(ride.discount!) })} /> : null}
        {ride.surge && ride.surge.multiplier > 1 ? <Text style={styles.meta} testID="ride-surge">{t('sg.rideSurge', { mult: multLabel(ride.surge.multiplier) })}</Text> : null}
      </View>
      {isOnline(ride.payment?.method) || canSwitchToTransfer(ride, methods) ? <RidePaymentBox ride={ride} methods={methods} onRide={onRide} /> : null}
      <ShareTripBox ride={ride} onRide={onRide} />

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
      {ride.discount ? <Text style={styles.wasBig}>{pkr(ride.fareFull ?? ride.fare + ride.discount)}</Text> : null}
      <Text style={styles.fareBig}>{pkr(ride.fare)}</Text>
      {ride.discount ? <View style={styles.savedChip}><Text style={styles.savedText}>{t('rw.saved', { amount: pkr(ride.discount) })}</Text></View> : null}
      <FareBreakdown ride={ride} />
      {isOnline(ride.payment?.method)
        ? <View style={{ alignSelf: 'stretch' }}><RidePaymentBox ride={ride} methods={methods} onRide={onRide} /></View>
        : <Text style={styles.meta}>{t('p.cashPayment', { km: km(ride.distanceKm) })}</Text>}
      {ride.captain ? <Avatar name={ride.captain.name} uri={ride.captain.avatarUrl} size={64} style={{ marginTop: 16 }} /> : null}
      <Text style={[styles.meta, { marginTop: ride.captain ? 8 : 16, marginBottom: 8 }]}>{t('p.rate', { name: ride.captain?.name ?? t('p.captainFallback') })}</Text>
      <Stars value={stars} onChange={setStars} size={38} />
      {ride.captain && ride.chat ? <RideCommsButtons ride={ride} style={{ alignSelf: 'stretch', marginTop: 14 }} /> : null}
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
  recenterFloat: { alignSelf: 'flex-end', marginRight: 16, marginBottom: 12, width: 46, height: 46, borderRadius: 23, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center', ...shadow },
  vchip: { flex: 1, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 4, borderRadius: radius.md, borderWidth: 2, borderColor: colors.border, gap: 2 },
  vchipIcon: { fontSize: 24 },
  vchipTitle: { fontSize: 13, fontWeight: '700', color: colors.text },
  recenter: { position: 'absolute', right: 16, width: 46, height: 46, borderRadius: 23, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center', ...shadow },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '62%', backgroundColor: colors.card, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: 20, paddingTop: 8, ...shadow },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: colors.border, marginBottom: 12 },
  sheetScroll: { flexGrow: 0, flexShrink: 1 },
  sheetContent: { paddingBottom: 8 },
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
  etaBox: { marginTop: 10, backgroundColor: colors.primarySoft, borderRadius: radius.md, paddingVertical: 10, paddingHorizontal: 12 },
  etaText: { color: colors.primary, fontWeight: '800', fontSize: 15 },
  etaStale: { color: colors.muted, fontSize: 12, marginTop: 2 },
  nearChip: { position: 'absolute', alignSelf: 'center', backgroundColor: colors.card, borderRadius: 999, paddingVertical: 7, paddingHorizontal: 14, ...shadow },
  nearText: { color: colors.text, fontWeight: '700', fontSize: 13 },
  vehPhoto: { width: 120, height: 84, borderRadius: 10, backgroundColor: colors.segment },
  vehThumb: { width: 64, height: 48, borderRadius: 8, backgroundColor: colors.segment },
  capName: { fontSize: 16, fontWeight: '700', color: colors.text },
  capRating: { color: colors.accent, fontSize: 14, fontWeight: '700', marginTop: 1 },
  plate: { backgroundColor: colors.bg, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderColor: colors.border },
  plateText: { fontWeight: '800', letterSpacing: 1, color: colors.text },
  tripBox: { marginTop: 14, backgroundColor: colors.bg, borderRadius: radius.md, padding: 14, gap: 6 },
  tripLine: { fontSize: 15, color: colors.text, fontWeight: '500' },
  fare: { fontSize: 20, fontWeight: '800', color: colors.text },
  fareBig: { fontSize: 34, fontWeight: '800', color: colors.primary, marginTop: 6 },
  wasBig: { fontSize: 16, fontWeight: '700', color: colors.subtle, textDecorationLine: 'line-through', marginTop: 6, marginBottom: -6 },
  savedChip: { backgroundColor: colors.accentSoft, borderRadius: 99, paddingHorizontal: 12, paddingVertical: 5, marginTop: 6, marginBottom: 4 },
  savedText: { color: colors.warning, fontWeight: '900', fontSize: 13 },
  appliedRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.accentSoft, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 9, marginTop: 8 },
  appliedText: { color: colors.warning, fontWeight: '800', fontSize: 13, flex: 1 },
  appliedCount: { color: colors.warning, fontWeight: '900', fontSize: 12 },
}));
