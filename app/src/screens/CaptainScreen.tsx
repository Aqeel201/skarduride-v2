import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Linking, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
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
import { fetchRoute } from '../utils/geo';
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
import type { StringKey } from '../i18n/strings';
import { BonusList, Celebration, ChallengeCard, useRewards, type CelebrationInfo } from '../rewards/Rewards';
import { captainMoney } from '../rewards/logic';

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
  const { t } = useT();
  const { location, locate } = useMyLocation();
  const [online, setOnline] = useState(!!user?.online);
  const [requests, setRequests] = useState<RideRequest[]>([]);
  const [current, setCurrent] = useState<Ride | null>(null);
  const [earnings, setEarnings] = useState<Earnings | null>(null);
  const { data: commissionInfo, setData: setCommission, load: loadCommission } = useCommission();
  const [serverBlock, setServerBlock] = useState<Overdue | null>(null);
  const [route, setRoute] = useState<[number, number][] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // v2.3 P3: continuous GPS while online (every ~10 s / 25 m) and on a ride (every 2 s / 4 m). The fix rides along
  // on the requests poll (2.5 s on a ride), so the rider's map moves without any extra request.
  const fix = useLiveLocation(current ? 'ride' : online ? 'online' : null);
  const fixRef = useRef(fix);
  fixRef.current = fix;
  const myPos = fix ?? location;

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

  const poll = useCallback(async () => {
    const r = await api.captainRequests(online || currentRef.current ? fixRef.current : null);
    // The rider cancelled / the ride ended elsewhere: trips list + earnings change too.
    if (currentRef.current && !r.current) liveBus.invalidate('history', 'earnings', 'commission');
    setCurrent(r.current);
    observeRide(r.current); // v2.3 P4: incoming in-app call rings over any tab
    setRequests(r.requests.filter(x => !taking.current.has(String(x.id))));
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
    fetchRoute(current.pickup, current.drop).then(r => alive && setRoute(r?.coordinates ?? null));
    return () => { alive = false; };
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // On a ride the screen stays on, so the app stays in the foreground and keeps sending its position.
  useEffect(() => {
    if (!current) return;
    activateKeepAwakeAsync('skarduride-ride').catch(() => {});
    return () => { deactivateKeepAwake('skarduride-ride').catch(() => {}); };
  }, [!!current]); // eslint-disable-line react-hooks/exhaustive-deps

  // Navigation view: live route from me to the pickup (then the drop-off), ETA, follow mode.
  const mapRef = useRef<MapHandle>(null);
  const [follow, setFollow] = useState(true);
  const leg = current ? (current.status === 'ontrip' ? 'drop' : 'pickup') : null;
  const legTarget = current ? (current.status === 'ontrip' ? current.drop : current.pickup) : null;
  const nav = useTrackedRoute(myPos, legTarget, current && myPos ? `${current.id}:${leg}` : null);
  useEffect(() => { setFollow(true); }, [current?.id, leg]);

  const toggleOnline = async (v: boolean) => {
    setOnline(v);
    try {
      const loc = v ? (fixRef.current ?? location ?? (await locate())) : null;
      const { user } = await api.setOnline(v, loc ?? undefined);
      setUser(user);
      if (!v) setRequests([]); else runPoll();
    } catch (e: any) {
      setOnline(!v);
      Alert.alert(t('c.status'), e.message);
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
      Alert.alert(t('c.request'), e.message);
      runPoll();
    } finally {
      taking.current.delete(id);
      setBusyId(null);
    }
  };

  const advance = async () => {
    if (!current) return;
    const next = current.status === 'accepted' ? 'arriving' : current.status === 'arriving' ? 'ontrip' : 'completed';
    setBusyId(current.id);
    const prev = current;
    // Optimistic: "At pickup" / "Start trip" flip at once; completing waits for the server (it returns the payment state).
    if (next !== 'completed') setCurrent({ ...current, status: next });
    try {
      const { ride, celebrate } = await api.updateRideStatus(current.id, next);
      if (ride.status === 'completed') {
        setCurrent(null);
        liveBus.invalidate('earnings', 'commission', 'history', 'rewards');
        const b = celebrate?.bonuses?.length ? celebrate.bonuses[celebrate.bonuses.length - 1] : null;
        if (b) {
          const total = celebrate!.bonuses.reduce((x, y) => x + y.amount, 0);
          setCelebration({ emoji: '🏆', title: t('rw.cel.bonusTitle'), amount: pkr(total), sub: t('rw.cel.bonusSub', { n: b.tier }) });
        }
        const money = captainMoney(ride);
        const pay = ride.payment;
        const online = pay && pay.method !== 'cash';
        if (online && pay.status === 'paid') Alert.alert(t('c.tripComplete'), t('c.paidOnlineDone', { share: pkr(ride.captainShare ?? ride.fare) }));
        else if (online) Alert.alert(t('c.tripComplete'), t('c.notPaidDone', { fare: pkr(ride.fare) }), [
          { text: t('common.no'), style: 'cancel' },
          { text: t('c.cashCollected'), onPress: () => { api.cashCollected(ride.id).then(() => liveBus.invalidate('earnings', 'commission', 'history')).catch((err: any) => Alert.alert(t('c.status'), err.message)); } },
        ]);
        else if (money.topUp > 0) Alert.alert(t('c.tripComplete'), t('rw.cap.doneCash', { fare: pkr(money.collect), topUp: pkr(money.topUp), earn: pkr(money.earn) }));
        else Alert.alert(t('c.tripComplete'), t('c.collectCash', { fare: pkr(ride.fare) }));
      } else setCurrent(ride);
    } catch (e: any) {
      setCurrent(prev);
      Alert.alert(t('c.status'), e.message);
      runPoll();
    } finally {
      setBusyId(null);
    }
  };

  const release = () => {
    if (!current) return;
    Alert.alert(t('c.releaseTitle'), t('c.releaseMsg'), [
      { text: t('common.no'), style: 'cancel' },
      { text: t('common.yes'), style: 'destructive', onPress: async () => {
        const prev = current;
        try { await optimistic<Ride | null, unknown>(prev, null, setCurrent, () => api.cancelRide(prev.id)); runPoll(); }
        catch (e: any) { Alert.alert(t('c.status'), e.message); }
      } },
    ]);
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
  const payLine = (() => {
    const p = current?.payment;
    if (!current || !p || p.method === 'cash') return current ? { text: t('c.payCash', { fare: pkr(current.fare) }), color: colors.text } : null;
    const m = t(`pay.${p.method}` as StringKey);
    if (p.status === 'paid') return { text: t('c.payOnline', { method: m }), color: colors.success };
    if (p.status === 'pending') return { text: t('c.payPending'), color: colors.info };
    return { text: t('c.payUnpaid', { method: m }), color: colors.warning };
  })();
  const actionLabel = current?.status === 'accepted' ? t('c.atPickup') : current?.status === 'arriving' ? t('c.startTrip') : t('c.completeTrip');
  const target = current && (current.status === 'ontrip' ? current.drop : current.pickup);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={[styles.mapBox, current ? { height: '54%' } : null]}>
        <MapView
          ref={mapRef}
          me={current ? null : myPos}
          meAccuracy={fix?.accuracy ?? null}
          captain={current ? myPos : null}
          captainHeading={fix?.heading ?? null}
          vehicleType={user!.vehicle!.type}
          pickup={current?.pickup ?? null}
          drop={current?.drop ?? null}
          route={current && myPos ? (nav.route?.coordinates ?? (leg === 'drop' ? route : null)) : route}
          trackRoute={!!(current && myPos)}
          nav={!!(current && myPos && follow)}
          onFollow={setFollow}
          etaLabel={current && nav.etaMin != null ? (nav.etaMin === 0 ? t('trk.here') : t('trk.min', { n: nav.etaMin })) : null}
          etaTarget={leg}
          attribTop={insets.top + 84}
          padding={current ? { top: insets.top + 110, bottom: 130, left: 50, right: 50 } : { top: insets.top + 100, bottom: 50, left: 50, right: 50 }}
        />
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
        <Pressable style={[styles.recenter, { bottom: current ? 96 : 30 }]} onPress={() => { setFollow(true); mapRef.current?.recenter(); }}
          accessibilityLabel={t('map.recenter')} testID="recenter">
          <LocateIcon color={colors.primary} active={!current || follow} />
        </Pressable>
        <View style={[styles.statusBar, { top: insets.top + 10 }]}>
          <Avatar name={user!.name} uri={user!.avatarUrl} size={40} style={{ marginRight: 10 }} />
          <View style={{ flex: 1 }}>
            <Text style={styles.statusTitle}>{online ? t('c.online') : t('c.offline')}</Text>
            <Text style={styles.statusSub}>{VEHICLES[user!.vehicle!.type].icon} {user!.vehicle!.plate} · ★ {user!.rating.toFixed(1)}</Text>
          </View>
          <Switch value={online} onValueChange={toggleOnline} trackColor={{ true: colors.primary, false: colors.track }} thumbColor="#fff" disabled={!!current || (blocked && !online)} />
        </View>
      </View>

      <ScrollView style={styles.panel} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={pullRefresh} colors={[colors.primary]} tintColor={colors.primary} progressBackgroundColor={colors.card} />}>
        {current ? (
          <Card>
            <Row style={{ justifyContent: 'space-between' }}>
              <Chip text={captainStatusText(current.status, t)} />
              <Text style={styles.fare}>{pkr(captainMoney(current).earn)}</Text>
            </Row>
            <Row style={{ gap: 12, marginTop: 10, marginBottom: 6 }}>
              <Avatar name={current.passenger?.name} uri={current.passenger?.avatarUrl} size={52} testID="rider-avatar" />
              <View style={{ flex: 1 }}>
                <Text style={[styles.passenger, { marginTop: 0, marginBottom: 0 }]} numberOfLines={1}>{current.passenger?.name}</Text>
                <Text style={{ color: colors.accent, fontWeight: '700', marginTop: 2 }}>★ {current.passenger?.rating.toFixed(1)}</Text>
              </View>
            </Row>
            <Text style={styles.line} numberOfLines={2}>🟢  {current.pickup.name}</Text>
            <Text style={styles.line} numberOfLines={2}>🔴  {current.drop.name}</Text>
            <Text style={styles.meta}>{km(current.distanceKm)} · {mins(current.durationMin)}</Text>
            {payLine ? <Text style={[styles.payLine, { color: payLine.color }]}>{payLine.text}</Text> : null}
            {captainMoney(current).topUp > 0 ? (
              <View style={styles.topUp} testID="topup-line"><Text style={styles.topUpText}>🎁 {t('rw.cap.topUp', { earn: pkr(captainMoney(current).earn), topUp: pkr(captainMoney(current).topUp) })}</Text></View>
            ) : null}
            {current.status === 'ontrip' && current.payment && current.payment.method !== 'cash' && current.payment.status !== 'paid' ? (
              <Button title={t('c.cashCollected')} variant="outline" style={{ marginTop: 8, height: 42 }}
                onPress={() => api.cashCollected(current.id).then(r => setCurrent(r.ride)).catch((e: any) => Alert.alert(t('c.status'), e.message))} />
            ) : null}
            <RideCommsButtons ride={current} style={{ marginTop: 14 }} />
            {target ? <Button title={t('c.navigate')} icon="🧭" variant="outline" style={{ marginTop: 10, height: 46 }} onPress={() => navigateTo(target.lat, target.lng)} /> : null}
            <Button title={actionLabel} onPress={advance} loading={busyId === current.id} style={{ marginTop: 10 }} />
            {current.status !== 'ontrip' ? <Button title={t('c.leaveRide')} variant="ghost" onPress={release} style={{ height: 42 }} /> : null}
          </Card>
        ) : (
          <>
            <OverdueBanner data={commissionInfo} onPaid={setCommission} />
            {overdue?.blocked || overdue?.warn ? null : <CommissionBanner data={commissionInfo} />}
            {challenge && challenge.enabled ? <ChallengeCard ch={challenge} style={{ marginBottom: 14 }} /> : null}
            {earnings ? (
              <Row style={{ gap: 10, marginBottom: 14 }}>
                <Stat label={t('c.todayEarn')} value={pkr(earnings.today.net)} />
                <Stat label={t('c.todayTrips')} value={String(earnings.today.trips)} />
                <Stat label={t('c.week')} value={pkr(earnings.week.net)} />
              </Row>
            ) : null}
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
                  <Text style={styles.line} numberOfLines={1}>🔴  {r.drop.name}</Text>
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
          </>
        )}
      </ScrollView>
      <Celebration info={celebration} onClose={() => setCelebration(null)} />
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
  mapBox: { height: '40%' },
  navCard: { position: 'absolute', left: 12, right: 12, bottom: 30, backgroundColor: colors.card, borderRadius: radius.lg, paddingVertical: 10, paddingLeft: 14, paddingRight: 8, flexDirection: 'row', alignItems: 'center', gap: 8, ...shadow },
  navTitle: { fontSize: 15, fontWeight: '800', color: colors.text },
  navSub: { fontSize: 13, color: colors.muted, marginTop: 2 },
  navGoogle: { backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: 10, paddingHorizontal: 12 },
  navGoogleText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  recenter: { position: 'absolute', right: 14, width: 44, height: 44, borderRadius: 22, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center', ...shadow },
  statusBar: { position: 'absolute', left: 14, right: 14, backgroundColor: colors.card, borderRadius: radius.lg, padding: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', ...shadow },
  statusTitle: { fontSize: 17, fontWeight: '800', color: colors.text },
  statusSub: { fontSize: 13, color: colors.muted, marginTop: 2 },
  panel: { flex: 1, marginTop: -18, backgroundColor: colors.bg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
  section: { fontSize: 13, fontWeight: '800', color: colors.muted, letterSpacing: 0.6, textTransform: 'uppercase', marginBottom: 10 },
  fare: { fontSize: 22, fontWeight: '800', color: colors.text },
  reqName: { fontSize: 15, fontWeight: '700', color: colors.text },
  passenger: { fontSize: 16, fontWeight: '700', color: colors.text, marginTop: 10, marginBottom: 6 },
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
