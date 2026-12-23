import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform, Pressable, RefreshControl, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { Avatar } from '../components/Avatar';
import { Button, Card, Chip, Empty, LocateIcon, Row } from '../components/ui';
import { POLL_MS } from '../config';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n/LanguageContext';
import MapView from '../map/MapView';
import { makeStyles, radius, useTheme } from '../theme';
import type { Earnings, Overdue, Ride, RideRequest } from '../types';
import { fetchRouteVia, reverseGeocode } from '../utils/geo';
import { tripPoints } from '../stops/logic';
import PlacePicker from '../components/PlacePicker';
import { CaptainStopHint, CaptainStopLines } from '../stops/Stops';
import { CaptainSafetyLine } from '../share/Share';
import { CaptainHomeCard, TowardHomeChip, usePlaces } from '../places/Places';
import { captainStatusText, km, mins, pkr, timeAgo, VEHICLES } from '../utils/format';
import { useLiveLocation, useMyLocation } from '../utils/useMyLocation';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useTrackedRoute } from '../map/useTrackedRoute';
import type { MapHandle } from '../map/MapView';
import { liveBus, optimistic } from '../live/policy';
import { useLive } from '../live/useLive';
import DriverKycScreen from './DriverKycScreen';
import { useComms } from '../chat/Comms';
import { RideCommsButtons } from '../chat/RideComms';
import { CommissionBanner, OverdueBanner, useCommission } from '../components/Commission';
import { methodName } from '../components/RidePayment';
import type { StringKey } from '../i18n/strings';
import { BonusList, Celebration, ChallengeCard, OffersList, useRewards, type CelebrationInfo } from '../rewards/Rewards';
import { bonusCelebration, captainMoney } from '../rewards/logic';
import { SlideSheet } from '../components/SlideSheet';
import { autoOpenOnRequests } from '../components/sheetLogic';
import { afterDialogs, showAlert } from '../dialog/Dialog';
import { RateRiderSheet, type RateTarget } from '../rating/RateRiderSheet';
import { shouldOffer } from '../rating/rateLogic';
import { AnswerMoreTime, StartCodeSheet, WaitTimer } from '../ride/RideExtras';
import { needsStartCode } from '../ride/waitLogic';
import { CaptainOffer } from '../offerFare/OfferFare';
import { PickupTimeChip } from '../schedule/Schedule';
import { BusyAreas, SurgeChip, useDemand } from '../surge/Surge';
import { heatForMap, surgeExtra } from '../surge/logic';
import { useBackgroundLocation } from '../bgLocation/useBackgroundLocation';
import { serverSaysOffline } from '../bgLocation/bgLogic';

export default function CaptainScreen() {
  const { user } = useAuth();
  // Captains must pass driver verification (admin approval) before they can go online.
  if (!user?.isCaptain || user.kyc?.status !== 'approved') return <DriverKycScreen />;
  return <CaptainDashboard />;
}

function CaptainDashboard() {
  const { colors } = useTheme();
  const styles = useStyles();
  const { user, setUser, refresh } = useAuth();
  const insets = useSafeAreaInsets();
  const { t, lang } = useT();
  const { location, locate } = useMyLocation();
  const [online, setOnline] = useState(!!user?.online);
  const [requests, setRequests] = useState<RideRequest[]>([]);
  const [homePicker, setHomePicker] = useState(false); // 22 Dec 2026 saved places: captain's Home
  const homePlaces = usePlaces();
  const [current, setCurrent] = useState<Ride | null>(null);
  const [earnings, setEarnings] = useState<Earnings | null>(null);
  const { data: commissionInfo, setData: setCommission, load: loadCommission } = useCommission();
  const [serverBlock, setServerBlock] = useState<Overdue | null>(null);
  const [route, setRoute] = useState<[number, number][] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Slide-up sheet (OTA polish): compact keeps the map big; it opens by itself when new requests come in.
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetH, setSheetH] = useState(200);
  // v2.3 P3: continuous GPS while online (every ~10 s / 25 m) and on a ride (every 2 s / 4 m). The fix rides along
  // on the requests poll (2.5 s on a ride), so the rider's map moves without any extra request.
  const fix = useLiveLocation(current ? 'ride' : online ? 'online' : null);
  const fixRef = useRef(fix);
  fixRef.current = fix;
  const myPos = fix ?? location;
  // 19 Dec 2026 (Captain 1.1.7): stay visible + get requests with the app closed (Android foreground service).
  const bg = useBackgroundLocation({ online, onRide: !!current, approved: user?.kyc?.status === 'approved' });
  const toggledAt = useRef(0);

  // Earnings: live (tab focus, 30 s while visible, right after a trip completes or a payout/commission alert).
  const fetchEarnings = useCallback(() => api.earnings().then(setEarnings), []);
  const loadEarnings = useLive(fetchEarnings, { kind: 'list', keys: ['earnings'] });
  // v2.3 P5: weekly challenge card + confetti when a bonus tier is unlocked
  const { data: rewards, load: loadRewards } = useRewards();
  const challenge = rewards?.captain?.challenge;
  const [celebration, setCelebration] = useState<CelebrationInfo>(null);
  useEffect(() => { locate(); refresh().catch(() => {}); }, [locate]); // eslint-disable-line react-hooks/exhaustive-deps
  const currentRef = useRef<Ride | null>(null);
  currentRef.current = current;
  const { observeRide } = useComms();
  // Dec 2026: rate the rider after Complete trip (or, after an app restart, from the poll's toRate). Once per ride.
  const [rateTarget, setRateTarget] = useState<RateTarget | null>(null);
  const rateShowing = useRef<string | null>(null);
  const rateHandled = useRef(new Set<string>());
  const offerRating = useCallback((tg: RateTarget) => {
    if (!shouldOffer(tg.id, rateHandled.current, rateShowing.current)) return;
    rateShowing.current = tg.id;
    afterDialogs(() => {
      if (rateShowing.current !== tg.id) return;
      if (currentRef.current) { rateShowing.current = null; return; } // on a new ride already: the poll offers it later
      setRateTarget(tg);
    });
  }, []);
  const closeRating = (id: string) => { rateHandled.current.add(id); rateShowing.current = null; setRateTarget(null); };
  const submitRating = async (id: string, body: { stars: number; tags: string[]; comment?: string }) => {
    try { await api.rateRider(id, body); }
    catch (e: any) { if (!(e?.status === 400 && e?.data?.error === 'Already rated')) throw e; } // a retry that already landed
    closeRating(id);
    liveBus.invalidate('history');
  };
  const skipRating = (id: string) => { closeRating(id); api.rateRider(id, { skip: true }).catch(() => {}); };

  const poll = useCallback(async () => {
    const r = await api.captainRequests(online || currentRef.current ? fixRef.current : null);
    // The server switched us Offline (other phone, auto-offline after a long silence, admin): follow it.
    if (serverSaysOffline(r, online, toggledAt.current, Date.now())) { setOnline(false); refresh().catch(() => {}); }
    // The rider cancelled / the ride ended elsewhere: trips list + earnings change too.
    if (currentRef.current && !r.current) liveBus.invalidate('history', 'earnings', 'commission');
    setCurrent(r.current);
    observeRide(r.current); // v2.3 P4: incoming in-app call rings over any tab
    setRequests(r.requests.filter(x => !taking.current.has(String(x.id))));
    if (!r.current && r.toRate) offerRating({ id: String(r.toRate.id), passenger: r.toRate.passenger, fare: r.toRate.fare });
    const nb = r.overdue?.blocked ? r.overdue : null;
    setServerBlock(prev => { if (!!prev !== !!nb) loadCommission(); return nb; });
  }, [online, observeRide]); // eslint-disable-line react-hooks/exhaustive-deps
  // Live (v2.3): 2.5 s while driving a ride, 3 s while online, none while offline or with the app in the background;
  // plus instant reloads on tab focus, app foreground and push alerts ("New ride request", "Rider cancelled"…).
  const taking = useRef(new Set<string>()); // requests being accepted right now: keep them hidden from the list
  const runPoll = useLive(poll, { kind: current ? 'captainCurrent' : online ? 'captainOnline' : 'captainOffline', keys: ['requests'] });
  // Pull down to refresh requests, earnings and commission.
  const [pulling, setPulling] = useState(false);
  const pullRefresh = useCallback(async () => {
    setPulling(true);
    try { await Promise.all([runPoll(), loadEarnings(), loadRewards(), Promise.resolve(loadCommission()).catch(() => {})]); } finally { setPulling(false); }
  }, [runPoll, loadEarnings, loadCommission, loadRewards]);

  useEffect(() => {
    setRoute(null);
    if (!current) return;
    let alive = true;
    fetchRouteVia(tripPoints(current.pickup, current.stops ?? [], current.drop)).then(r => alive && setRoute(r?.coordinates ?? null));
    return () => { alive = false; };
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // On a ride the screen stays on, so the app stays in the foreground and keeps sending its position.
  useEffect(() => {
    if (!current) return;
    activateKeepAwakeAsync('skarduride-ride').catch(() => {});
    return () => { deactivateKeepAwake('skarduride-ride').catch(() => {}); };
  }, [!!current]); // eslint-disable-line react-hooks/exhaustive-deps

  const prevReq = useRef(0);
  useEffect(() => { if (autoOpenOnRequests(prevReq.current, requests.length)) setSheetOpen(true); prevReq.current = requests.length; }, [requests.length]);
  // A new ride starts compact (navigation); back to idle starts compact too.
  useEffect(() => { setSheetOpen(false); }, [current?.id]);

  // Navigation view: live route from me to the pickup (then the drop-off), ETA, follow mode.
  const mapRef = useRef<MapHandle>(null);
  const [follow, setFollow] = useState(true);
  const leg = current ? (current.status === 'ontrip' ? 'drop' : 'pickup') : null;
  const legTarget = current ? (current.status === 'ontrip' ? current.drop : current.pickup) : null;
  const nav = useTrackedRoute(myPos, legTarget, current && myPos ? `${current.id}:${leg}` : null);
  useEffect(() => { setFollow(true); }, [current?.id, leg]);

  const toggleOnline = async (v: boolean) => {
    setOnline(v);
    toggledAt.current = Date.now();
    try {
      const loc = v ? (fixRef.current ?? location ?? (await locate())) : null;
      const { user } = await api.setOnline(v, loc ?? undefined);
      setUser(user);
      toggledAt.current = Date.now();
      if (!v) setRequests([]); else { runPoll(); if (bg.supported && bg.status !== 'running') bg.askPermission(); }
    } catch (e: any) {
      setOnline(!v);
      showAlert(t('c.status'), e.message);
      if (e?.data?.overdue) { setServerBlock(e.data.overdue); loadCommission(); }
      if (e?.data?.kycStatus) refresh().catch(() => {}); // verification changed (e.g. revoked): show the KYC screen
    }
  };

  const accept = async (id: string) => {
    setBusyId(id);
    taking.current.add(id);
    const before = requests;
    setRequests(rs => rs.filter(r => String(r.id) !== id)); // optimistic: the card leaves the list at once
    try {
      const { ride } = await api.acceptRide(id);
      setCurrent(ride);
      setRequests([]);
      liveBus.invalidate('history');
    } catch (e: any) {
      setRequests(before);
      showAlert(t('c.request'), e.message);
      runPoll();
    } finally {
      taking.current.delete(id);
      setBusyId(null);
    }
  };

  // OTA 2026-12-17: ride-start code sheet + the rider's "5 more min" request
  const [codeSheet, setCodeSheet] = useState<{ error?: string; attemptsLeft?: number } | null>(null);
  const [answering, setAnswering] = useState(false);
  const answerMore = async (yes: boolean) => {
    if (!current) return;
    setAnswering(true);
    try { setCurrent((await api.answerWaitMore(current.id, yes)).ride); }
    catch (e: any) { if (e?.data?.ride) setCurrent(e.data.ride); else showAlert(t('wt.askTitle'), e.message); }
    finally { setAnswering(false); }
  };

  const advance = async (otp?: string) => {
    if (!current) return;
    const next = current.status === 'accepted' ? 'arriving' : current.status === 'arriving' ? 'ontrip' : 'completed';
    // The rider's 4-digit code is needed to start (only on rides where the server asks for it).
    if (next === 'ontrip' && otp === undefined && needsStartCode(current)) { setCodeSheet({ attemptsLeft: current.startOtp?.attemptsLeft }); return; }
    setBusyId(current.id);
    const prev = current;
    // Optimistic: "At pickup" / "Start trip" flip at once; completing waits for the server (it returns the payment state).
    if (next !== 'completed' && otp === undefined) setCurrent({ ...current, status: next });
    try {
      const { ride, celebrate } = await api.updateRideStatus(current.id, next, otp);
      if (otp !== undefined) setCodeSheet(null);
      if (ride.status === 'completed') {
        setCurrent(null);
        liveBus.invalidate('earnings', 'commission', 'history', 'rewards');
        const b = celebrate?.bonuses?.length ? celebrate.bonuses[celebrate.bonuses.length - 1] : null;
        const cel = b ? bonusCelebration(celebrate!.bonuses, lang) : null; // one ride can unlock several offers at once
        if (cel) setCelebration({ emoji: '🏆', title: t('rw.cel.bonusTitle'), amount: pkr(cel.total), sub: t(cel.key, cel.params) });
        const money = captainMoney(ride);
        const pay = ride.payment;
        const online = pay && pay.method !== 'cash';
        if (online && pay.status === 'paid') showAlert(t('c.tripComplete'), t('c.paidOnlineDone', { share: pkr(ride.captainShare ?? ride.fare) }));
        else if (online && pay.status === 'pending') showAlert(t('c.tripComplete'), t('c.payPending')); // rider's transfer is being verified: no cash
        else if (online) showAlert(t('c.tripComplete'), t('c.notPaidDone', { fare: pkr(ride.fare) }), [
          { text: t('common.no'), style: 'cancel' },
          { text: t('c.cashCollected'), onPress: () => { api.cashCollected(ride.id).then(() => liveBus.invalidate('earnings', 'commission', 'history')).catch((err: any) => showAlert(t('c.status'), err.message)); } },
        ]);
        else if (money.topUp > 0) showAlert(t('c.tripComplete'), t('rw.cap.doneCash', { fare: pkr(money.collect), topUp: pkr(money.topUp), earn: pkr(money.earn) }));
        else showAlert(t('c.tripComplete'), t('c.collectCash', { fare: pkr(ride.fare) }));
        // Rate the rider once the message above is closed (only when the server supports it: riderRated is set).
        if (ride.riderRated === false) offerRating({ id: String(ride.id), passenger: ride.passenger ? { name: ride.passenger.name, avatarUrl: ride.passenger.avatarUrl } : null, fare: ride.fare });
      } else setCurrent(ride);
    } catch (e: any) {
      setCurrent(prev);
      if (otp !== undefined && (e?.status === 400 || e?.status === 429)) setCodeSheet({ error: e.message, attemptsLeft: e?.data?.attemptsLeft });
      else showAlert(t('c.status'), e.message);
      runPoll();
    } finally {
      setBusyId(null);
    }
  };

  const release = () => {
    if (!current) return;
    showAlert(t('c.releaseTitle'), t('c.releaseMsg'), [
      { text: t('common.no'), style: 'cancel' },
      { text: t('common.yes'), style: 'destructive', onPress: async () => {
        const prev = current;
        try { await optimistic<Ride | null, unknown>(prev, null, setCurrent, () => api.cancelRide(prev.id)); runPoll(); }
        catch (e: any) { showAlert(t('c.status'), e.message); }
      } },
    ], { icon: "🚫" });
  };

  // Turn-by-turn in Google Maps: straight into navigation on Android (two-wheeler mode for bikes), web link otherwise.
  const navigateTo = (lat: number, lng: number) => {
    const web = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=${user?.vehicle?.type === 'bike' ? 'two-wheeler' : 'driving'}&dir_action=navigate`;
    const app = `google.navigation:q=${lat},${lng}&mode=${user?.vehicle?.type === 'bike' ? 'l' : 'd'}`;
    if (Platform.OS === 'android') Linking.openURL(app).catch(() => Linking.openURL(web).catch(() => {}));
    else Linking.openURL(web).catch(() => {});
  };

  const overdue = commissionInfo?.overdue ?? serverBlock;
  const blocked = !!(overdue?.blocked || serverBlock?.blocked);
  // 18 Dec 2026 demand pricing: busy areas (card + map heat) while online and free
  const demand = useDemand(myPos, online && !current && !blocked);
  const payLine = (() => {
    const p = current?.payment;
    if (!current || !p || p.method === 'cash') return current ? { text: t('c.payCash', { fare: pkr(current.fare) }), color: colors.text } : null;
    const m = methodName(p, t);
    if (p.status === 'paid') return { text: t('c.payOnline', { method: m }), color: colors.success };
    if (p.status === 'pending') return { text: t('c.payPending'), color: colors.info };
    return { text: t('c.payUnpaid', { method: m }), color: colors.warning };
  })();
  const actionLabel = current?.status === 'accepted' ? t('c.atPickup') : current?.status === 'arriving' ? t('c.startTrip') : t('c.completeTrip');
  const target = current && (current.status === 'ontrip' ? current.drop : current.pickup);

  const recenterBtn = (
    <Pressable style={styles.recenter} onPress={() => { setFollow(true); mapRef.current?.recenter(); }}
      accessibilityLabel={t('map.recenter')} testID="recenter">
      <LocateIcon color={colors.primary} active={!current || follow} />
    </Pressable>
  );
  const above = (
    <View pointerEvents="box-none">
      {recenterBtn}
      {current && legTarget ? (
        <View style={styles.navCard} testID="nav-card">
          <View style={{ flex: 1 }}>
            <Text style={styles.navTitle} numberOfLines={1}>
              {leg === 'drop' ? t('nav.toDrop') : t('nav.toPickup')}{nav.etaMin != null ? `  ·  ${t('trk.min', { n: nav.etaMin })}` : ''}
            </Text>
            <Text style={styles.navSub} numberOfLines={1}>{nav.remainingKm != null ? `${km(nav.remainingKm)} · ` : ''}{legTarget.name}</Text>
          </View>
          <Pressable style={styles.navGoogle} onPress={() => navigateTo(legTarget.lat, legTarget.lng)} testID="open-google-maps">
            <Text style={styles.navGoogleText}>🧭 {t('nav.google')}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
  const refreshCtl = <RefreshControl refreshing={pulling} onRefresh={pullRefresh} colors={[colors.primary]} tintColor={colors.primary} progressBackgroundColor={colors.card} />;
  const hint = { open: t('sheet.more'), close: t('sheet.less') };
  const hasRequests = online && !blocked && requests.length > 0;
  const requestsBlock = (
    <>
      <Text style={styles.section}>{online ? t('c.newRequests', { n: requests.length }) : t('c.requests')}</Text>
      {blocked ? (
        <Empty icon="⛔" title={t('c.blockedTitle')} sub={t('c.blockedPay')} />
      ) : !online ? (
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
            <CaptainStopLines r={r} />
            <Text style={styles.line} numberOfLines={1}>🔴  {r.drop.name}</Text>
            {r.surge && r.surge.multiplier > 1 ? <SurgeChip multiplier={r.surge.multiplier} extra={surgeExtra(r)} /> : null}
            {r.offer ? <CaptainOffer r={r} /> : null}
            <PickupTimeChip r={r} />
            <TowardHomeChip r={r} />
            {r.discount && r.riderPays != null ? <Text style={styles.reqReward} testID="req-reward">🎁 {t('rw.cap.req', { pays: pkr(r.riderPays), earn: pkr(r.fare) })}</Text> : null}
            <Row style={{ gap: 10, marginTop: 10 }}>
              <Avatar name={r.passenger?.name} uri={r.passenger?.avatarUrl} size={36} />
              <View style={{ flex: 1 }}>
                <Text style={styles.reqName} numberOfLines={1}>{r.passenger?.name}  <Text style={{ color: colors.accent }}>★ {r.passenger?.rating.toFixed(1)}</Text></Text>
                <Text style={[styles.meta, { marginTop: 0 }]}>{t('c.trip', { km: km(r.distanceKm) })}</Text>
              </View>
            </Row>
            <Button title={t('c.accept')} onPress={() => accept(r.id)} loading={busyId === r.id} style={{ marginTop: 12, height: 48 }} />
          </Card>
        ))
      )}
    </>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* Full-screen map (OTA polish); details live in the slide-up sheet below. */}
      <View style={StyleSheet.absoluteFill}>
        <MapView
          ref={mapRef}
          me={current ? null : myPos}
          meAccuracy={fix?.accuracy ?? null}
          captain={current ? myPos : null}
          captainHeading={fix?.heading ?? null}
          vehicleType={user!.vehicle!.type}
          heat={!current && online && !blocked ? heatForMap(demand?.zones) : null}
          pickup={current?.pickup ?? null}
          drop={current?.drop ?? null}
          route={current && myPos ? (nav.route?.coordinates ?? (leg === 'drop' ? route : null)) : route}
          trackRoute={!!(current && myPos)}
          nav={!!(current && myPos && follow)}
          onFollow={setFollow}
          etaLabel={current && nav.etaMin != null ? (nav.etaMin === 0 ? t('trk.here') : t('trk.min', { n: nav.etaMin })) : null}
          etaTarget={leg}
          attribTop={insets.top + 84}
          padding={{ top: insets.top + (current ? 110 : 100), bottom: Math.min(sheetH + (current ? 96 : 30), 640), left: 50, right: 50 }}
        />
      </View>
      <View style={[styles.statusBar, { top: insets.top + 10 }]}>
        <Avatar name={user!.name} uri={user!.avatarUrl} size={40} style={{ marginRight: 10 }} />
        <View style={{ flex: 1 }}>
          <Text style={styles.statusTitle}>{online ? t('c.online') : t('c.offline')}</Text>
          <Text style={styles.statusSub}>{VEHICLES[user!.vehicle!.type].icon} {user!.vehicle!.plate} · ★ {user!.rating.toFixed(1)}</Text>
        </View>
        <Switch value={online} onValueChange={toggleOnline} trackColor={{ true: colors.primary, false: colors.track }} thumbColor="#fff" disabled={!!current || (blocked && !online)} />
      </View>

      {current ? (
        <SlideSheet key={`ride-${current.id}`} expanded={sheetOpen} onExpandedChange={setSheetOpen} onRestHeight={setSheetH} hint={hint} above={above} testID="captain-ride-sheet"
          header={
            <View>
              <Row style={{ justifyContent: 'space-between' }}>
                <Chip text={captainStatusText(current.status, t)} />
                <Text style={styles.fare}>{pkr(captainMoney(current).earn)}</Text>
              </Row>
              <Row style={{ gap: 12, marginTop: 10 }}>
                <Avatar name={current.passenger?.name} uri={current.passenger?.avatarUrl} size={44} testID="rider-avatar" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.passenger} numberOfLines={1}>{current.passenger?.name}  <Text style={{ color: colors.accent, fontWeight: '700' }}>★ {current.passenger?.rating.toFixed(1)}</Text></Text>
                  <Text style={[styles.meta, { marginTop: 2 }]} numberOfLines={1}>{leg === 'drop' ? '🔴' : '🟢'}  {legTarget?.name}</Text>
                </View>
              </Row>
              <RideCommsButtons ride={current} style={{ marginTop: 10 }} />
              <AnswerMoreTime ride={current} onAnswer={answerMore} busy={answering} />
              {current.status === 'arriving' ? <WaitTimer ride={current} role="captain" /> : null}
              {needsStartCode(current) && current.status === 'arriving' ? <Text style={[styles.meta, { marginTop: 8 }]} testID="code-needed">{t('wt.otpRequired')}</Text> : null}
            </View>
          }
          footer={<Button title={actionLabel} onPress={() => advance()} loading={busyId === current.id} testID="ride-action" />}>
          <Text style={styles.line} numberOfLines={2}>🟢  {current.pickup.name}</Text>
          <CaptainStopLines r={current} numberOfLines={2} />
          <Text style={styles.line} numberOfLines={2}>🔴  {current.drop.name}</Text>
          <CaptainStopHint r={current} />
          <CaptainSafetyLine r={current} />
          <Text style={styles.meta}>{km(current.distanceKm)} · {mins(current.durationMin)}</Text>
          {payLine ? <Text style={[styles.payLine, { color: payLine.color }]}>{payLine.text}</Text> : null}
          {captainMoney(current).topUp > 0 ? (
            <View style={styles.topUp} testID="topup-line"><Text style={styles.topUpText}>🎁 {t('rw.cap.topUp', { earn: pkr(captainMoney(current).earn), topUp: pkr(captainMoney(current).topUp) })}</Text></View>
          ) : null}
          {current.status === 'ontrip' && current.payment && current.payment.method !== 'cash' && current.payment.status !== 'paid' ? (
            <Button title={t('c.cashCollected')} variant="outline" style={{ marginTop: 8, height: 42 }}
              onPress={() => api.cashCollected(current.id).then(r => setCurrent(r.ride)).catch((e: any) => showAlert(t('c.status'), e.message))} />
          ) : null}
          {target ? <Button title={t('c.navigate')} icon="🧭" variant="outline" style={{ marginTop: 12, height: 46 }} onPress={() => navigateTo(target.lat, target.lng)} /> : null}
          {current.status !== 'ontrip' ? <Button title={t('c.leaveRide')} variant="ghost" onPress={release} style={{ height: 42 }} /> : null}
        </SlideSheet>
      ) : (
        <SlideSheet key="idle" expanded={sheetOpen} onExpandedChange={setSheetOpen} onRestHeight={setSheetH} hint={hint} above={above} refreshControl={refreshCtl} maxRatio={0.7} testID="captain-sheet"
          header={
            <Row style={{ gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sheetTitle} numberOfLines={1}>
                  {blocked ? `⛔ ${t('c.blockedTitle')}` : !online ? `😴 ${t('c.offlineTitle')}` : requests.length ? `🔔 ${t('c.newRequests', { n: requests.length })}` : `📡 ${t('c.waiting')}`}
                </Text>
                {!online && !blocked ? <Text style={styles.meta} numberOfLines={2}>{t('c.offlineSub')}</Text> : null}
              </View>
              {earnings ? (
                <View style={styles.todayPill}>
                  <Text style={styles.todayValue} numberOfLines={1}>{pkr(earnings.today.net)}</Text>
                  <Text style={styles.todayLabel} numberOfLines={1}>{t('c.todayEarn')}</Text>
                </View>
              ) : null}
            </Row>
          }>
          {/* New requests go first so an auto-opened sheet shows them straight away. */}
          {hasRequests ? requestsBlock : null}
          <OverdueBanner data={commissionInfo} onPaid={setCommission} />
          {overdue?.blocked || overdue?.warn ? null : <CommissionBanner data={commissionInfo} />}
          {/* 19 Dec 2026: several bonus offers at once; servers before that send only the single weekly challenge */}
          {rewards?.captain?.offers ? <OffersList offers={rewards.captain.offers} minKm={rewards.captain.minKm} maxPerRider={rewards.captain.maxPerRider} style={{ marginBottom: 14 }} />
            : challenge && challenge.enabled ? <ChallengeCard ch={challenge} style={{ marginBottom: 14 }} /> : null}
          {current ? null : <CaptainHomeCard onSet={() => setHomePicker(true)} style={{ marginBottom: 14 }} />}
          {online && bg.supported && (bg.status === 'no-permission' || bg.status === 'error') ? (
            <Card style={{ marginBottom: 14, borderColor: colors.warningBorder, borderWidth: 1 }}>
              <Text style={styles.section}>⚠️ {t('bg.warnTitle')}</Text>
              <Text style={[styles.meta, { marginBottom: 10 }]}>{t('bg.warnBody')}</Text>
              <Button title={t('bg.fix')} onPress={bg.askPermission} />
            </Card>
          ) : null}
          {online && !blocked ? <BusyAreas demand={demand} onZone={z => navigateTo(z.lat, z.lng)} style={{ marginBottom: 14 }} /> : null}
          {earnings ? (
            <Row style={{ gap: 10, marginBottom: 14 }}>
              <Stat label={t('c.todayEarn')} value={pkr(earnings.today.net)} />
              <Stat label={t('c.todayTrips')} value={String(earnings.today.trips)} />
              <Stat label={t('c.week')} value={pkr(earnings.week.net)} />
            </Row>
          ) : null}
          {hasRequests ? null : requestsBlock}
          {earnings ? (
            <Card style={{ marginTop: 8 }}>
              <Text style={styles.section}>{t('c.summary')}</Text>
              <EarnRow label={t('c.totalTrips')} value={String(earnings.all.trips)} />
              <EarnRow label={t('c.gross')} value={pkr(earnings.all.gross)} />
              <EarnRow label={t('c.commission', { pct: Math.round(earnings.commissionRate * 100) })} value={`- ${pkr(earnings.all.commission)}`} />
              {earnings.all.bonus ? <EarnRow label={`🏆 ${t('c.bonus')}`} value={`+ ${pkr(earnings.all.bonus)}`} /> : null}
              <EarnRow label={t('c.net')} value={pkr(earnings.all.net)} bold />
              {rewards?.captain?.history?.length ? <BonusList items={rewards.captain.history} /> : null}
              <EarnRow label={t('c.distance')} value={km(earnings.all.km)} />
            </Card>
          ) : null}
        </SlideSheet>
      )}
      <Celebration info={celebration} onClose={() => setCelebration(null)} />
      <PlacePicker visible={homePicker} title={t('pl.chooseHome')} saveAs="home" onClose={() => setHomePicker(false)}
        onPick={() => setHomePicker(false)}
        onUseMyLocation={myPos ? async () => {
          const p = myPos; setHomePicker(false);
          try { await homePlaces.save('home', { ...p, name: await reverseGeocode(p) }); } catch (e: any) { showAlert(t('pl.title'), e.message); }
        } : undefined} />
      <RateRiderSheet target={rateTarget} onSubmit={submitRating} onSkip={skipRating} />
      <StartCodeSheet visible={!!codeSheet && !!current} onClose={() => setCodeSheet(null)} onSubmit={code => advance(code)}
        busy={!!current && busyId === current.id} error={codeSheet?.error} attemptsLeft={codeSheet?.attemptsLeft} />
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, value.length > 8 && { fontSize: 14 }]} numberOfLines={1}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function EarnRow({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <Row style={{ justifyContent: 'space-between', paddingVertical: 7 }}>
      <Text style={[styles.earnLabel, bold && { fontWeight: '800', color: colors.text }]}>{label}</Text>
      <Text style={[styles.earnValue, bold && { color: colors.primary }]}>{value}</Text>
    </Row>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  title: { fontSize: 28, fontWeight: '800', color: colors.text },
  sub: { fontSize: 15, color: colors.muted, marginTop: 6, lineHeight: 21 },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted, marginBottom: 8 },
  typeBtn: { flex: 1, alignItems: 'center', paddingVertical: 12, borderRadius: radius.md, borderWidth: 2, borderColor: colors.border },
  typeBtnActive: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  typeText: { fontWeight: '700', marginTop: 4, color: colors.text },
  note: { fontSize: 12, color: colors.muted, textAlign: 'center', marginTop: 16 },
  navCard: { marginHorizontal: 12, marginBottom: 10, backgroundColor: colors.card, borderRadius: radius.lg, paddingVertical: 10, paddingLeft: 14, paddingRight: 8, flexDirection: 'row', alignItems: 'center', gap: 8, ...shadow },
  navTitle: { fontSize: 15, fontWeight: '800', color: colors.text },
  navSub: { fontSize: 13, color: colors.muted, marginTop: 2 },
  navGoogle: { backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: 10, paddingHorizontal: 12 },
  navGoogleText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  sheetTitle: { fontSize: 17, fontWeight: '800', color: colors.text },
  todayPill: { backgroundColor: colors.primarySoft, borderRadius: radius.md, paddingVertical: 6, paddingHorizontal: 10, alignItems: 'flex-end', maxWidth: '45%' },
  todayValue: { fontSize: 15, fontWeight: '800', color: colors.primary },
  todayLabel: { fontSize: 11, color: colors.muted, fontWeight: '600' },
  recenter: { alignSelf: 'flex-end', marginRight: 14, marginBottom: 10, width: 44, height: 44, borderRadius: 22, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center', ...shadow },
  statusBar: { position: 'absolute', left: 14, right: 14, backgroundColor: colors.card, borderRadius: radius.lg, padding: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', ...shadow },
  statusTitle: { fontSize: 17, fontWeight: '800', color: colors.text },
  statusSub: { fontSize: 13, color: colors.muted, marginTop: 2 },
  section: { fontSize: 13, fontWeight: '800', color: colors.muted, letterSpacing: 0.6, textTransform: 'uppercase', marginBottom: 10 },
  fare: { fontSize: 22, fontWeight: '800', color: colors.text },
  reqName: { fontSize: 15, fontWeight: '700', color: colors.text },
  passenger: { fontSize: 16, fontWeight: '700', color: colors.text },
  line: { fontSize: 15, color: colors.text, marginTop: 6 },
  meta: { fontSize: 13, color: colors.muted, marginTop: 6 },
  payLine: { fontSize: 14, fontWeight: '800', marginTop: 8 },
  topUp: { marginTop: 8, backgroundColor: colors.accentSoft, borderRadius: radius.md, paddingHorizontal: 10, paddingVertical: 8 },
  topUpText: { color: colors.warning, fontWeight: '800', fontSize: 13 },
  reqReward: { color: colors.warning, fontWeight: '800', fontSize: 13, marginTop: 6 },
  stat: { flex: 1, backgroundColor: colors.card, borderRadius: radius.md, padding: 12, ...shadow },
  statValue: { fontSize: 17, fontWeight: '800', color: colors.text },
  statLabel: { fontSize: 12, color: colors.muted, marginTop: 2 },
  earnLabel: { fontSize: 14, color: colors.muted },
  earnValue: { fontSize: 15, fontWeight: '700', color: colors.text },
}));
