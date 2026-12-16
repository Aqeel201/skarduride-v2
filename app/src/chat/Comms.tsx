// Rider <-> captain communication during a ride (v2.3 P4): opens the chat, starts / receives in-app voice calls,
// and always offers the normal phone call as a fallback. Mounted once at the app root, so a call keeps going while
// the user moves between tabs, and an incoming call shows over any screen.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Linking, Modal, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n/LanguageContext';
import type { StringKey } from '../i18n/strings';
import { onNotificationTap } from '../notifications/push';
import { liveBus } from '../live/policy';
import { makeStyles, radius, useTheme } from '../theme';
import type { ChatRole, Ride } from '../types';
import { IS_CAPTAIN_APP } from '../variant';
import { CallSession, type CallPeer, type CallState } from '../call/callEngine';
import { isIncoming } from '../call/callLogic';
import { rtcAvailable } from '../call/rtc';
import CallScreen from '../call/CallScreen';
import ChatScreen from './ChatScreen';

export const MY_ROLE: ChatRole = IS_CAPTAIN_APP ? 'captain' : 'rider';
export type CommsTarget = { rideId: string; peer: CallPeer; inApp: boolean };

type Ctx = {
  openChat: (rideId: string, peer?: CallPeer) => void;
  /** Call button: in-app voice call or phone call (chooser), phone directly when in-app calling can't work. */
  call: (t: CommsTarget) => void;
  /** Screens hand every ride they poll here, so an incoming call rings wherever the user is. */
  observeRide: (ride: Ride | null | undefined) => void;
  chatRideId: string | null;
  inCall: boolean;
};
const CommsCtx = createContext<Ctx>({ openChat: () => {}, call: () => {}, observeRide: () => {}, chatRideId: null, inCall: false });
export const useComms = () => useContext(CommsCtx);

/** Peer of a ride for this app: the captain in the rider app, the rider in the Captain app. */
export function ridePeer(ride: Ride): CallPeer & { role: ChatRole } {
  if (MY_ROLE === 'rider') return { role: 'captain', name: ride.captain?.name ?? '', avatarUrl: ride.captain?.avatarUrl, phone: ride.captain?.phone };
  return { role: 'rider', name: ride.passenger?.name ?? '', avatarUrl: ride.passenger?.avatarUrl, phone: ride.passenger?.phone };
}
/** Can this ride use the free in-app call right now (both apps new enough, native WebRTC present, chat open)? */
export function canCallInApp(ride: Ride): boolean {
  const peerRole: ChatRole = MY_ROLE === 'rider' ? 'captain' : 'rider';
  return !!ride.chat && ride.chat.status === 'open' && !!ride.chat.apps?.[peerRole] && rtcAvailable();
}

export function CommsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [chat, setChat] = useState<{ rideId: string; peer?: CallPeer } | null>(null);
  const [callState, setCallState] = useState<CallState | null>(null);
  const [chooser, setChooser] = useState<CommsTarget | null>(null);
  const session = useRef<CallSession | null>(null);
  const handled = useRef(new Set<string>());
  const peers = useRef(new Map<string, CallPeer>()); // rideId -> peer, from the polled rides

  const startSession = useCallback((init: { rideId: string; peer: CallPeer; callId?: string; incoming?: boolean }) => {
    if (session.current) return null;
    const s = new CallSession({ ...init, me: MY_ROLE }, st => setCallState(st), () => {
      if (session.current === s) { session.current = null; setCallState(null); }
      Promise.resolve().then(() => deactivateKeepAwake('call')).catch(() => {});
      liveBus.invalidate('chat', 'ride', 'requests'); // the call line appears in the chat
    });
    session.current = s;
    setCallState(s.state);
    activateKeepAwakeAsync('call').catch(() => {});
    return s;
  }, []);

  const observeRide = useCallback((ride: Ride | null | undefined) => {
    if (!ride) return;
    peers.current.set(ride.id, ridePeer(ride));
    const lc = ride.chat?.call;
    if (!lc || !isIncoming(lc, MY_ROLE, handled.current)) return;
    handled.current.add(lc.id);
    if (session.current) return; // already on a call: the other one will be missed
    const s = startSession({ rideId: ride.id, peer: ridePeer(ride), callId: lc.id, incoming: true });
    s?.ring();
  }, [startSession]);

  // Tapping an "Incoming call" / "Missed call" / chat alert: reload the ride (rings if still ringing) or open the chat.
  useEffect(() => onNotificationTap(d => {
    const rideId = typeof d.rideId === 'string' ? d.rideId : null;
    if (d.kind === 'chatMessage' || d.kind === 'missedCall') { if (rideId) setChat({ rideId, peer: peers.current.get(rideId) }); }
    if (d.kind === 'incomingCall') liveBus.invalidate('ride', 'requests');
  }), []);

  // Logging out ends everything.
  useEffect(() => { if (!user) { session.current?.hangup(); setChat(null); setChooser(null); } }, [user]);

  const call = useCallback((t: CommsTarget) => {
    if (session.current) return;
    if (!t.inApp || !rtcAvailable()) { if (t.peer.phone) Linking.openURL(`tel:${t.peer.phone}`).catch(() => {}); return; }
    setChooser(t);
  }, []);
  const startInApp = useCallback((t: CommsTarget) => {
    setChooser(null);
    const s = startSession({ rideId: t.rideId, peer: t.peer });
    s?.startOutgoing();
  }, [startSession]);

  const value = useMemo<Ctx>(() => ({
    openChat: (rideId, peer) => setChat({ rideId, peer: peer ?? peers.current.get(rideId) }),
    call, observeRide, chatRideId: chat?.rideId ?? null, inCall: !!callState,
  }), [call, observeRide, chat?.rideId, callState]);

  return (
    <CommsCtx.Provider value={value}>
      {children}
      {chat ? <ChatScreen rideId={chat.rideId} peerHint={chat.peer} onClose={() => setChat(null)} /> : null}
      <CallChooser target={chooser} onClose={() => setChooser(null)} onInApp={startInApp} />
      {callState ? (
        <CallScreen
          state={callState}
          onAccept={() => session.current?.accept()}
          onDecline={() => session.current?.decline()}
          onHangup={() => session.current?.hangup()}
          onMute={() => session.current?.toggleMute()}
          onSpeaker={() => session.current?.toggleSpeaker()}
          onPhone={() => { const p = callState.peer.phone; session.current?.hangup(); if (p) Linking.openURL(`tel:${p}`).catch(() => {}); }}
        />
      ) : null}
    </CommsCtx.Provider>
  );
}

/** "Call {name}": free voice call over the internet, or the normal phone call. */
function CallChooser({ target, onClose, onInApp }: { target: CommsTarget | null; onClose: () => void; onInApp: (t: CommsTarget) => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { t } = useT();
  const insets = useSafeAreaInsets();
  if (!target) return null;
  const Opt = ({ icon, title, sub, onPress, bg, testID }: { icon: string; title: string; sub: string; onPress: () => void; bg: string; testID: string }) => (
    <Pressable style={({ pressed }) => [styles.opt, pressed && { opacity: 0.85 }]} onPress={onPress} testID={testID}>
      <View style={[styles.optIcon, { backgroundColor: bg }]}><Text style={{ fontSize: 22 }}>{icon}</Text></View>
      <View style={{ flex: 1 }}>
        <Text style={styles.optTitle}>{title}</Text>
        <Text style={styles.optSub}>{sub}</Text>
      </View>
    </Pressable>
  );
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={[styles.sheet, { paddingBottom: 18 + insets.bottom }]} onPress={() => {}}>
          <View style={styles.handle} />
          <Text style={styles.title}>{t('call.choose', { name: target.peer.name })}</Text>
          <Opt icon="📞" title={t('call.free')} sub={t('call.freeSub')} bg={colors.primarySoft} onPress={() => onInApp(target)} testID="call-in-app" />
          {target.peer.phone ? (
            <Opt icon="📱" title={t('call.phoneCall')} sub={t('call.phoneSub', { phone: target.peer.phone })} bg={colors.accentSoft}
              onPress={() => { onClose(); Linking.openURL(`tel:${target.peer.phone}`).catch(() => {}); }} testID="call-phone" />
          ) : null}
          <Pressable onPress={onClose} style={styles.cancel}><Text style={styles.cancelText}>{t('common.cancel' as StringKey)}</Text></Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: 20, paddingTop: 10, ...shadow },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: colors.border, marginBottom: 14 },
  title: { fontSize: 18, fontWeight: '800', color: colors.text, marginBottom: 12 },
  opt: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 },
  optIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  optTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  optSub: { fontSize: 13, color: colors.muted, marginTop: 2 },
  cancel: { alignItems: 'center', paddingVertical: 12, marginTop: 4 },
  cancelText: { color: colors.primary, fontWeight: '800', fontSize: 15 },
}));
