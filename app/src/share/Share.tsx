// 24 Dec 2026 "Share trip + safety check-in" UI. Rider: "Share trip" row (private link for family), "I need help",
// and the "Are you OK?" card. Captain (1.1.13+): a calm line saying the trip is shared / a check-in is waiting.
// Server: backend/src/share.js.
import { useEffect, useState } from 'react';
import { Pressable, Share, Text, View } from 'react-native';
import { api } from '../api/client';
import { showAlert } from '../dialog/Dialog';
import { useT } from '../i18n/LanguageContext';
import { makeStyles, radius } from '../theme';
import type { Ride } from '../types';
import { canAskHelp, canShare, captainSafetyLine, checkInPending, checkInReasonKey, isShared, secondsToAlert, shareMessage } from './logic';

/** Rider: share / stop sharing the trip link, and a quiet "I need help" button during the ride. Nothing for an older server. */
export function ShareTripBox({ ride, onRide }: { ride: Ride; onRide: (r: Ride) => void }) {
  const styles = useStyles();
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  if (!canShare(ride) && !isShared(ride)) return null;
  const shared = isShared(ride);
  const send = async () => {
    setBusy(true);
    try {
      const r = await api.shareTrip(ride.id);
      onRide(r.ride);
      await Share.share({ message: shareMessage(r.url, { intro: t('sh.message') }) });
    } catch (e: any) { showAlert(t('sh.title'), e.message); }
    finally { setBusy(false); }
  };
  const stop = async () => {
    setBusy(true);
    try { onRide((await api.stopShareTrip(ride.id)).ride); } catch (e: any) { showAlert(t('sh.title'), e.message); }
    finally { setBusy(false); }
  };
  const help = () => showAlert(t('sh.helpTitle'), t('sh.helpMsg'), [
    { text: t('common.cancel'), style: 'cancel' },
    { text: t('sh.helpSend'), style: 'destructive', onPress: async () => { try { onRide((await api.checkIn(ride.id, 'help')).ride); showAlert(t('sh.helpSentTitle'), t('sh.helpSent')); } catch (e: any) { showAlert(t('sh.title'), e.message); } } },
  ]);
  return (
    <View style={styles.box} testID="share-box">
      <View style={styles.row}>
        <Pressable style={[styles.btn, styles.share]} onPress={send} disabled={busy} testID="share-trip"><Text style={styles.shareText}>{shared ? t('sh.again') : t('sh.share')}</Text></Pressable>
        {canAskHelp(ride) ? <Pressable style={[styles.btn, styles.help]} onPress={help} testID="share-help"><Text style={styles.helpText}>{t('sh.help')}</Text></Pressable> : null}
      </View>
      {shared ? (
        <View style={styles.row}>
          <Text style={styles.note} testID="share-active">{t('sh.active')}</Text>
          <Pressable onPress={stop} disabled={busy} hitSlop={8} testID="share-stop"><Text style={styles.stop}>{t('sh.stop')}</Text></Pressable>
        </View>
      ) : <Text style={styles.note}>{t('sh.hint')}</Text>}
    </View>
  );
}

/** Rider: "Are you OK?" - shown while the server waits for an answer. */
export function CheckInCard({ ride, onRide }: { ride: Ride; onRide: (r: Ride) => void }) {
  const styles = useStyles();
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const pending = checkInPending(ride);
  useEffect(() => { if (!pending) return; const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, [pending]);
  if (!pending) return null;
  const left = secondsToAlert(ride.checkIn, now);
  const answer = async (a: 'ok' | 'help') => {
    setBusy(true);
    try { onRide((await api.checkIn(ride.id, a)).ride); if (a === 'help') showAlert(t('sh.helpSentTitle'), t('sh.helpSent')); }
    catch (e: any) { showAlert(t('sh.title'), e.message); }
    finally { setBusy(false); }
  };
  return (
    <View style={styles.ask} testID="checkin-card">
      <Text style={styles.askTitle}>🛡️ {t('sh.askTitle')}</Text>
      <Text style={styles.askText}>{t(checkInReasonKey(ride.checkIn?.reason))}</Text>
      <View style={styles.row}>
        <Pressable style={[styles.btn, styles.ok]} onPress={() => answer('ok')} disabled={busy} testID="checkin-ok"><Text style={styles.okText}>{t('sh.imOk')}</Text></Pressable>
        <Pressable style={[styles.btn, styles.help]} onPress={() => answer('help')} disabled={busy} testID="checkin-help"><Text style={styles.helpText}>{t('sh.needHelp')}</Text></Pressable>
      </View>
      {left != null ? <Text style={styles.note}>{left > 0 ? t('sh.alertIn', { sec: left }) : t('sh.alertSent')}</Text> : null}
    </View>
  );
}

/** Captain: one calm safety line on the trip screen (the trip is shared / the rider was asked to check in). */
export function CaptainSafetyLine({ r }: { r: Pick<Ride, 'status' | 'share' | 'checkIn'> }) {
  const styles = useStyles();
  const { t } = useT();
  const key = captainSafetyLine(r);
  if (!key) return null;
  return <Text style={styles.capLine} testID="cap-safety">🛡️ {t(key)}</Text>;
}

const useStyles = makeStyles((c) => ({
  box: { marginTop: 12, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  btn: { flex: 1, minHeight: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  share: { backgroundColor: c.primary },
  shareText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  help: { backgroundColor: 'transparent', borderWidth: 2, borderColor: c.danger ?? '#DC2626' },
  helpText: { color: c.danger ?? '#DC2626', fontWeight: '800', fontSize: 14 },
  ok: { backgroundColor: c.primary },
  okText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  note: { fontSize: 13, color: c.muted, flex: 1 },
  stop: { fontSize: 13, fontWeight: '800', color: c.danger ?? '#DC2626' },
  ask: { marginTop: 10, padding: 14, borderRadius: radius.md, borderWidth: 2, borderColor: c.warning ?? '#F59E0B', backgroundColor: c.card, gap: 8 },
  askTitle: { fontSize: 17, fontWeight: '800', color: c.text },
  askText: { fontSize: 14, color: c.text },
  capLine: { fontSize: 13, color: c.muted, marginTop: 6 },
}));
