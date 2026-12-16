// In-ride chat, WhatsApp-style (v2.3 P4): bubbles with delivered / seen ticks, typing indicator, quick replies,
// photos (camera / gallery), current location card, documents, call lines, report, read-only after the window.
// Live updates: polls the server every 1.5 s while open (Vercel has no websockets); push wakes the other phone.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Image, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError } from '../api/client';
import { Avatar } from '../components/Avatar';
import { API_URL } from '../config';
import { useT } from '../i18n/LanguageContext';
import type { StringKey } from '../i18n/strings';
import { liveBus } from '../live/policy';
import { useAppActive } from '../live/useLive';
import { mediaUri } from '../media/mediaUtils';
import { makeStyles, radius, useTheme } from '../theme';
import type { ChatMessage, ChatResponse } from '../types';
import { reverseGeocode } from '../utils/geo';
import type { CallPeer } from '../call/callEngine';
import { rtcAvailable } from '../call/rtc';
import { AttachError, currentPosition, pickChatPhoto, pickDocument } from './attach';
import {
  CHAT_POLL_MS, QUICK_REPLIES, TEXT_MAX, TYPING_PING_MS, callLabelKey, clock, docBadge, fileSize, fmtDuration, lastServerTime, mapsUrl,
  mergeMessages, newClientId, tickFor, withDays, type ChatItem,
} from './chatLogic';
import { MY_ROLE, useComms } from './Comms';
import { showAlert } from '../dialog/Dialog';

type SendBody = Parameters<typeof api.sendChat>[1];

/** Chat data + actions for one ride while the chat screen is open. */
function useChat(rideId: string) {
  const [data, setData] = useState<ChatResponse | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [error, setError] = useState('');
  const msgsRef = useRef(messages); msgsRef.current = messages;
  const retry = useRef(new Map<string, () => Promise<void>>());
  const appActive = useAppActive();

  const poll = useCallback(async () => {
    try {
      const r = await api.chat(rideId, { after: lastServerTime(msgsRef.current), open: true });
      setMessages(m => mergeMessages(m, r.messages));
      setData(r); setError('');
    } catch (e: any) { if (!msgsRef.current.length) setError(e.message); }
  }, [rideId]);
  useEffect(() => {
    if (!appActive) return;
    let alive = true; let timer: ReturnType<typeof setTimeout>;
    const loop = async () => { await poll(); if (alive) timer = setTimeout(loop, CHAT_POLL_MS); };
    loop();
    const off = liveBus.subscribe(['chat'], () => { poll(); });
    return () => { alive = false; clearTimeout(timer); off(); };
  }, [poll, appActive]);

  const patch = (clientId: string, p: Partial<ChatMessage>) => setMessages(m => m.map(x => (x.clientId === clientId && x.id.startsWith('local-') ? { ...x, ...p } : x)));
  const push = (local: ChatMessage) => setMessages(m => [...m, local]);
  const localMsg = (clientId: string, p: Partial<ChatMessage>): ChatMessage => ({ id: 'local-' + clientId, clientId, from: MY_ROLE, mine: true, type: 'text', text: '', createdAt: new Date().toISOString(), pending: true, ...p });

  const deliver = useCallback(async (clientId: string, run: () => Promise<SendBody>) => {
    const attempt = async () => {
      patch(clientId, { pending: true, failed: false });
      try {
        const body = await run();
        const r = await api.sendChat(rideId, body);
        setMessages(m => mergeMessages(m, [r.message]));
        retry.current.delete(clientId);
      } catch (e: any) {
        patch(clientId, { pending: false, failed: true });
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408) showAlert('', e.message);
      }
    };
    retry.current.set(clientId, attempt);
    await attempt();
  }, [rideId]);

  const sendText = useCallback((text: string, quick?: string) => {
    const clean = text.trim(); if (!clean) return;
    const clientId = newClientId();
    push(localMsg(clientId, { text: clean, quick }));
    deliver(clientId, async () => ({ clientId, type: 'text', text: clean, quick }));
  }, [deliver]);

  const sendPhoto = useCallback((p: { uri: string; base64: string; bytes: number }) => {
    const clientId = newClientId();
    push(localMsg(clientId, { type: 'photo', localUri: p.uri, media: { url: '', contentType: 'image/jpeg', size: p.bytes } }));
    let mediaId: string | null = null; // uploaded once, re-used on retry
    deliver(clientId, async () => {
      if (!mediaId) mediaId = (await api.uploadMedia({ kind: 'chatPhoto', base64: p.base64, contentType: 'image/jpeg', filename: 'photo.jpg', rideId }, f => patch(clientId, { progress: f }))).id;
      return { clientId, type: 'photo', mediaId };
    });
  }, [deliver, rideId]);

  const sendDoc = useCallback((d: { base64: string; bytes: number; name: string; contentType: string }) => {
    const clientId = newClientId();
    push(localMsg(clientId, { type: 'doc', media: { url: '', contentType: d.contentType, size: d.bytes, name: d.name } }));
    let mediaId: string | null = null;
    deliver(clientId, async () => {
      if (!mediaId) mediaId = (await api.uploadMedia({ kind: 'chatDoc', base64: d.base64, contentType: d.contentType, filename: d.name, rideId }, f => patch(clientId, { progress: f }))).id;
      return { clientId, type: 'doc', mediaId };
    });
  }, [deliver, rideId]);

  const sendLocation = useCallback((p: { lat: number; lng: number }, name: string) => {
    const clientId = newClientId();
    const location = { lat: p.lat, lng: p.lng, name };
    push(localMsg(clientId, { type: 'location', location }));
    deliver(clientId, async () => ({ clientId, type: 'location', location }));
  }, [deliver]);

  return { data, messages, error, poll, sendText, sendPhoto, sendDoc, sendLocation, retry: (clientId: string) => retry.current.get(clientId)?.() };
}

export default function ChatScreen({ rideId, peerHint, onClose }: { rideId: string; peerHint?: CallPeer; onClose: () => void }) {
  const { colors, isDark } = useTheme();
  const styles = useStyles();
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const comms = useComms();
  const chat = useChat(rideId);
  const { data, messages } = chat;
  const [text, setText] = useState('');
  const [attachOpen, setAttachOpen] = useState(false);
  const [report, setReport] = useState<{ messageId?: string } | null>(null);
  const [viewer, setViewer] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const lastTyping = useRef(0);

  const peer = data?.peer;
  const name = peer?.name || peerHint?.name || '';
  const open = data ? data.chat.status === 'open' : true;
  const who = t(MY_ROLE === 'rider' ? 'chat.whoCaptain' : 'chat.whoRider');
  const pal = isDark
    ? { bg: '#0B1412', mine: '#0F4D3F', mineText: '#E8FFF6', theirs: '#1A2522', theirsText: '#ECF2F0', meta: '#8FB5A8', tickSeen: '#53BDEB', pill: 'rgba(255,255,255,0.08)' }
    : { bg: '#ECF2EF', mine: '#D3F4E6', mineText: '#0B2B22', theirs: '#FFFFFF', theirsText: '#11181C', meta: '#5E7A70', tickSeen: '#1D9BF0', pill: 'rgba(11,31,26,0.06)' };

  const items = useMemo(() => withDays(messages, { today: t('chat.today'), yesterday: t('chat.yesterday') }).reverse(), [messages, t]);

  const onType = (v: string) => {
    setText(v);
    if (v.trim() && Date.now() - lastTyping.current > TYPING_PING_MS) { lastTyping.current = Date.now(); api.chatTyping(rideId).catch(() => {}); }
  };
  const send = () => { if (!text.trim()) return; chat.sendText(text); setText(''); lastTyping.current = 0; };

  const attachErr = (e: any) => {
    const code = e instanceof AttachError ? e.code : 'failed';
    const key: StringKey = code === 'too-large' ? 'chat.docTooBig' : code === 'bad-type' ? 'chat.docType' : code === 'location-denied' ? 'chat.locationDenied'
      : code === 'camera-denied' ? 'ph.cameraDenied' : code === 'gallery-denied' ? 'ph.galleryDenied' : 'chat.photoFailed';
    showAlert('', t(key));
  };
  const attach = async (what: 'camera' | 'gallery' | 'location' | 'document') => {
    setAttachOpen(false);
    try {
      if (what === 'camera' || what === 'gallery') { const p = await pickChatPhoto(what); if (p) chat.sendPhoto(p); }
      else if (what === 'document') { const d = await pickDocument(); if (d) chat.sendDoc(d); }
      else {
        setLocating(true);
        const p = await currentPosition();
        const nm = await reverseGeocode(p).catch(() => '');
        chat.sendLocation(p, nm && nm !== t('common.pinned') ? nm : '');
      }
    } catch (e) { attachErr(e); } finally { setLocating(false); }
  };

  const callPeer = () => {
    const p = { name, avatarUrl: peer?.avatarUrl ?? peerHint?.avatarUrl, phone: peer?.phone ?? peerHint?.phone };
    comms.call({ rideId, peer: p, inApp: open && !!peer?.canChat && rtcAvailable() });
  };
  const sub = peer?.typing ? t('chat.typing')
    : peer?.role === 'captain' ? [t('chat.captainLabel'), peer.vehicle ? [peer.vehicle.color, peer.vehicle.model].filter(Boolean).join(' ') + (peer.vehicle.plate ? ` · ${peer.vehicle.plate}` : '') : ''].filter(Boolean).join(' · ')
    : t('chat.riderLabel');

  const renderItem = ({ item }: { item: ChatItem }) => {
    if (item.kind === 'day') return <View style={styles.dayWrap}><Text style={[styles.dayPill, { backgroundColor: pal.pill }]}>{item.label}</Text></View>;
    return <Bubble item={item} pal={pal} peer={peer} onRetry={() => item.msg.clientId && chat.retry(item.msg.clientId)} onPhoto={setViewer}
      onCall={callPeer} onReport={m => setReport({ messageId: m.id })} />;
  };

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: pal.bg }} testID="chat-screen">
        {/* Header */}
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
          <Pressable onPress={onClose} hitSlop={10} style={styles.back} accessibilityLabel={t('chat.close')} testID="chat-close"><Text style={styles.backText}>‹</Text></Pressable>
          <Avatar name={name} uri={peer?.avatarUrl ?? peerHint?.avatarUrl} size={42} />
          <View style={{ flex: 1, marginLeft: 10 }}>
            <Text style={styles.hName} numberOfLines={1}>{name || ' '}</Text>
            <Text style={[styles.hSub, peer?.typing && { color: colors.primary, fontWeight: '700' }]} numberOfLines={1}>{sub}</Text>
          </View>
          {open ? <Pressable onPress={callPeer} style={styles.hBtn} hitSlop={6} accessibilityLabel={t('chat.call')} testID="chat-call"><Text style={styles.hIcon}>📞</Text></Pressable> : null}
          <Pressable onPress={() => setReport({})} style={styles.hBtn} hitSlop={6} accessibilityLabel={t('chat.report')} testID="chat-menu"><Text style={[styles.hIcon, { fontSize: 20, color: colors.muted }]}>⚑</Text></Pressable>
        </View>

        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          {!data && chat.error ? (
            <View style={styles.center}><Text style={styles.muted}>{chat.error}</Text></View>
          ) : !data ? (
            <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>
          ) : (
            <FlatList
              inverted
              data={items}
              keyExtractor={i => i.key}
              renderItem={renderItem}
              contentContainerStyle={{ paddingHorizontal: 10, paddingVertical: 10 }}
              keyboardShouldPersistTaps="handled"
              ListHeaderComponent={peer?.typing ? <TypingBubble color={pal.theirs} dot={pal.meta} /> : undefined}
              ListFooterComponent={
                <View>
                  <Text style={[styles.safety, { backgroundColor: isDark ? '#2A2410' : '#FFF6DB', color: isDark ? '#F7D774' : '#7A5B00' }]}>{t('chat.safety', { who })}</Text>
                  {data.chat.status === 'open' && data.chat.closesAt ? <Text style={[styles.note, { backgroundColor: pal.pill }]}>{t('chat.closesAt', { time: clock(data.chat.closesAt) })}</Text> : null}
                  {peer && !peer.canChat ? <Text style={[styles.note, { backgroundColor: pal.pill }]}>{t('chat.oldApp', { name })}</Text> : null}
                  {!messages.length ? (
                    <View style={styles.empty}>
                      <Text style={{ fontSize: 44 }}>👋</Text>
                      <Text style={styles.emptyTitle}>{t('chat.empty')}</Text>
                      <Text style={styles.emptySub}>{t('chat.emptySub', { who })}</Text>
                    </View>
                  ) : null}
                </View>
              }
            />
          )}

          {open ? (
            <View style={{ paddingBottom: insets.bottom + 6, backgroundColor: pal.bg }}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 10, gap: 8, paddingBottom: 8 }} keyboardShouldPersistTaps="always">
                {QUICK_REPLIES[MY_ROLE].map(q => (
                  <Pressable key={q.key} onPress={() => chat.sendText(t(q.label as StringKey), q.key)} style={({ pressed }) => [styles.quick, pressed && { opacity: 0.7 }]} testID={`quick-${q.key}`}>
                    <Text style={styles.quickText}>{t(q.label as StringKey)}</Text>
                  </Pressable>
                ))}
              </ScrollView>
              <View style={styles.inputRow}>
                <Pressable onPress={() => setAttachOpen(true)} style={styles.plus} accessibilityLabel={t('chat.attach.title')} testID="chat-attach">
                  {locating ? <ActivityIndicator color={colors.primary} /> : <Text style={styles.plusText}>+</Text>}
                </Pressable>
                <View style={styles.inputBox}>
                  <TextInput value={text} onChangeText={onType} placeholder={t('chat.placeholder')} placeholderTextColor={colors.subtle} style={styles.input}
                    multiline maxLength={data?.chat.maxText ?? TEXT_MAX} selectionColor={colors.primary} testID="chat-input" />
                  {!text ? <Pressable onPress={() => attach('camera')} hitSlop={8} testID="chat-camera"><Text style={{ fontSize: 20, opacity: 0.75 }}>📷</Text></Pressable> : null}
                </View>
                <Pressable onPress={send} disabled={!text.trim()} style={[styles.send, !text.trim() && { opacity: 0.5 }]} accessibilityLabel="Send" testID="chat-send">
                  <Text style={styles.sendText}>➤</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={[styles.closed, { paddingBottom: insets.bottom + 14 }]}><Text style={styles.closedText}>🔒 {t('chat.closed')}</Text></View>
          )}
        </KeyboardAvoidingView>
      </View>

      <AttachSheet visible={attachOpen} onClose={() => setAttachOpen(false)} onPick={attach} />
      <ReportSheet target={report} name={name} onClose={() => setReport(null)}
        onReport={async (reason) => { const r = report; setReport(null); try { await api.reportChat(rideId, reason, r?.messageId); showAlert('', t('chat.reported')); chat.poll(); } catch (e: any) { showAlert('', e.message); } }} />
      <Modal visible={!!viewer} transparent animationType="fade" onRequestClose={() => setViewer(null)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.95)', justifyContent: 'center' }} onPress={() => setViewer(null)} testID="photo-viewer">
          {viewer ? <Image source={{ uri: viewer }} style={{ width: '100%', height: '80%' }} resizeMode="contain" /> : null}
          <Text style={{ position: 'absolute', top: insets.top + 16, right: 20, color: '#fff', fontSize: 28 }}>✕</Text>
        </Pressable>
      </Modal>
    </Modal>
  );
}

type Pal = { bg: string; mine: string; mineText: string; theirs: string; theirsText: string; meta: string; tickSeen: string; pill: string };
function Bubble({ item, pal, peer, onRetry, onPhoto, onCall, onReport }: { item: Extract<ChatItem, { kind: 'msg' }>; pal: Pal; peer?: ChatResponse['peer']; onRetry: () => void; onPhoto: (uri: string) => void; onCall: () => void; onReport: (m: ChatMessage) => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { t } = useT();
  const m = item.msg;
  if (m.from === 'system') return <View style={styles.dayWrap}><Text style={[styles.dayPill, { backgroundColor: pal.pill }]}>{m.text}</Text></View>;
  const mine = m.mine;
  const tick = tickFor(m, { deliveredUpTo: peer?.deliveredUpTo, seenUpTo: peer?.seenUpTo });
  const fg = mine ? pal.mineText : pal.theirsText;
  const meta = (
    <View style={styles.metaRow}>
      {m.reported ? <Text style={[styles.metaText, { color: colors.danger }]}>⚑ {t('chat.reportedTag')}  </Text> : null}
      <Text style={[styles.metaText, { color: pal.meta }]}>{clock(m.createdAt)}</Text>
      {tick ? <Text testID={`tick-${tick}`} style={[styles.tick, { color: tick === 'seen' ? pal.tickSeen : tick === 'failed' ? colors.danger : pal.meta }]}>
        {tick === 'pending' ? ' 🕓' : tick === 'failed' ? ' !' : tick === 'sent' ? ' ✓' : ' ✓✓'}</Text> : null}
    </View>
  );
  const uploading = m.pending && m.progress != null && m.progress < 1 ? <Text style={[styles.metaText, { color: pal.meta, marginTop: 4 }]}>{t('chat.uploading', { pct: Math.round((m.progress ?? 0) * 100) })}</Text> : null;
  let body;
  if (m.type === 'photo') {
    const uri = m.localUri ?? mediaUri(m.media?.url, API_URL);
    body = (
      <View>
        <Pressable onPress={() => uri && onPhoto(uri)} testID="chat-photo">
          {uri ? <Image source={{ uri }} style={styles.photo} resizeMode="cover" /> : <View style={[styles.photo, { backgroundColor: colors.segment }]} />}
          {m.pending ? <View style={styles.photoBusy}><ActivityIndicator color="#fff" /></View> : null}
        </Pressable>
        {m.text ? <Text style={[styles.text, { color: fg, marginTop: 6 }]}>{m.text}</Text> : null}
      </View>
    );
  } else if (m.type === 'doc') {
    const b = docBadge(m.media?.contentType, m.media?.name);
    body = (
      <Pressable onPress={() => m.media?.url && Linking.openURL(mediaUri(m.media.url, API_URL)!)} style={[styles.doc, { backgroundColor: mine ? 'rgba(0,0,0,0.06)' : colors.bg }]} testID="chat-doc">
        <View style={[styles.docBadge, { backgroundColor: b.color }]}><Text style={styles.docExt}>{b.ext}</Text></View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.docName, { color: fg }]} numberOfLines={2}>{m.media?.name || 'Document'}</Text>
          <Text style={[styles.metaText, { color: pal.meta, marginTop: 2 }]}>{fileSize(m.media?.size)} · {b.ext}</Text>
        </View>
        {m.pending ? <ActivityIndicator color={colors.primary} /> : <Text style={{ fontSize: 18, color: pal.meta }}>⬇</Text>}
      </Pressable>
    );
  } else if (m.type === 'location' && m.location) {
    const loc = m.location;
    body = (
      <Pressable onPress={() => Linking.openURL(mapsUrl(loc.lat, loc.lng)).catch(() => {})} testID="chat-location">
        <MapCard />
        <Text style={[styles.locTitle, { color: fg }]}>📍 {t('chat.location')}</Text>
        {loc.name ? <Text style={[styles.metaText, { color: fg, opacity: 0.8 }]} numberOfLines={2}>{loc.name}</Text> : null}
        <Text style={[styles.locLink, { color: colors.primary }]}>{t('chat.openMaps')} ›</Text>
      </Pressable>
    );
  } else if (m.type === 'call' && m.call) {
    const missed = m.call.status === 'missed' || m.call.status === 'declined' || m.call.status === 'failed';
    body = (
      <Pressable onPress={onCall} style={styles.callRow} testID="chat-call-line">
        <View style={[styles.callIcon, { backgroundColor: missed && !mine ? colors.dangerSoft : colors.primarySoft }]}><Text style={{ fontSize: 18 }}>{missed ? '📵' : '📞'}</Text></View>
        <View>
          <Text style={[styles.callTitle, { color: missed && !mine ? colors.danger : fg }]}>{t(callLabelKey(m.call.status, mine) as StringKey)}</Text>
          <Text style={[styles.metaText, { color: pal.meta }]}>{m.call.status === 'ended' ? fmtDuration(m.call.durationS) : t('chat.tapCallBack')}</Text>
        </View>
      </Pressable>
    );
  } else {
    body = <Text style={[styles.text, { color: fg }]}>{m.text}</Text>;
  }
  return (
    <View style={{ alignItems: mine ? 'flex-end' : 'flex-start', marginTop: item.first ? 8 : 2 }}>
      <Pressable onPress={m.failed ? onRetry : undefined} onLongPress={!mine ? () => onReport(m) : undefined} delayLongPress={350}
        style={[styles.bubble, { backgroundColor: mine ? pal.mine : pal.theirs },
          item.first && (mine ? { borderTopRightRadius: 4 } : { borderTopLeftRadius: 4 }), m.type === 'photo' && { padding: 4 }]} testID={`msg-${m.type}`}>
        {body}
        {uploading}
        {meta}
      </Pressable>
      {m.failed ? <Text style={[styles.metaText, { color: colors.danger, marginTop: 2, marginRight: 4 }]}>{t('chat.failed')}</Text> : null}
    </View>
  );
}

/** Illustrated mini map for a shared location (no map tiles needed in a chat list: light, works offline). */
function MapCard() {
  const { isDark } = useTheme();
  const c = isDark ? { land: '#1D2A26', park: '#1F3B2C', water: '#163247', road: '#3A4A45', main: '#6B5A23' } : { land: '#EAF0EA', park: '#CDE8C6', water: '#BFDDF5', road: '#FFFFFF', main: '#FCE3A0' };
  return (
    <View style={{ width: 236, height: 120, borderRadius: 10, overflow: 'hidden', backgroundColor: c.land, marginBottom: 6 }} testID="map-card">
      <View style={{ position: 'absolute', left: 14, top: 10, width: 78, height: 44, borderRadius: 14, backgroundColor: c.park }} />
      <View style={{ position: 'absolute', right: -20, bottom: -18, width: 110, height: 60, borderRadius: 30, backgroundColor: c.water }} />
      <View style={{ position: 'absolute', left: 0, right: 0, top: 64, height: 9, backgroundColor: c.main }} />
      <View style={{ position: 'absolute', top: 0, bottom: 0, left: 150, width: 7, backgroundColor: c.road }} />
      <View style={{ position: 'absolute', top: -30, left: 60, width: 6, height: 200, backgroundColor: c.road, transform: [{ rotate: '35deg' }] }} />
      <View style={{ position: 'absolute', left: 0, right: 0, top: 28, height: 5, backgroundColor: c.road }} />
      <View style={{ position: 'absolute', left: 104, top: 52, width: 28, height: 8, borderRadius: 14, backgroundColor: 'rgba(0,0,0,0.18)' }} />
      <View style={{ position: 'absolute', left: 104, top: 22, width: 28, height: 28, borderRadius: 14, borderBottomRightRadius: 2, backgroundColor: '#E5484D', transform: [{ rotate: '45deg' }], borderWidth: 2, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: '#fff' }} />
      </View>
    </View>
  );
}

function TypingBubble({ color, dot }: { color: string; dot: string }) {
  const [n, setN] = useState(0);
  useEffect(() => { const i = setInterval(() => setN(x => (x + 1) % 3), 380); return () => clearInterval(i); }, []);
  return (
    <View style={{ alignItems: 'flex-start', marginTop: 6 }} testID="typing-bubble">
      <View style={{ backgroundColor: color, borderRadius: 18, borderTopLeftRadius: 4, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', gap: 5 }}>
        {[0, 1, 2].map(i => <View key={i} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot, opacity: i === n ? 1 : 0.35, transform: [{ translateY: i === n ? -2 : 0 }] }} />)}
      </View>
    </View>
  );
}

function AttachSheet({ visible, onClose, onPick }: { visible: boolean; onClose: () => void; onPick: (w: 'camera' | 'gallery' | 'location' | 'document') => void }) {
  const styles = useStyles();
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const opts: { key: 'camera' | 'gallery' | 'location' | 'document'; icon: string; bg: string; label: StringKey }[] = [
    { key: 'camera', icon: '📷', bg: '#EC4899', label: 'chat.attach.camera' },
    { key: 'gallery', icon: '🖼️', bg: '#8E4EC6', label: 'chat.attach.gallery' },
    { key: 'location', icon: '📍', bg: '#16A34A', label: 'chat.attach.location' },
    { key: 'document', icon: '📄', bg: '#3E63DD', label: 'chat.attach.document' },
  ];
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={[styles.sheet, { paddingBottom: 22 + insets.bottom }]} onPress={() => {}} testID="attach-sheet">
          <View style={styles.handle} />
          <Text style={styles.sheetTitle}>{t('chat.attach.title')}</Text>
          <View style={{ flexDirection: 'row', justifyContent: 'space-around', marginTop: 8 }}>
            {opts.map(o => (
              <Pressable key={o.key} onPress={() => onPick(o.key)} style={{ alignItems: 'center', width: 76 }} testID={`attach-${o.key}`}>
                <View style={{ width: 58, height: 58, borderRadius: 29, backgroundColor: o.bg, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: 26 }}>{o.icon}</Text></View>
                <Text style={styles.attachLabel}>{t(o.label)}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function ReportSheet({ target, name, onClose, onReport }: { target: { messageId?: string } | null; name: string; onClose: () => void; onReport: (reason: string) => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const reasons: StringKey[] = ['chat.reason.abuse', 'chat.reason.money', 'chat.reason.unsafe', 'chat.reason.spam'];
  return (
    <Modal visible={!!target} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={[styles.sheet, { paddingBottom: 18 + insets.bottom }]} onPress={() => {}} testID="report-sheet">
          <View style={styles.handle} />
          <Text style={styles.sheetTitle}>{target?.messageId ? t('chat.reportMsg') : t('chat.reportTitle', { name })}</Text>
          <Text style={[styles.muted, { marginBottom: 8 }]}>{t('chat.reportSub', { name })}</Text>
          {reasons.map(r => (
            <Pressable key={r} onPress={() => onReport(t(r, {}))} style={({ pressed }) => [styles.reason, pressed && { backgroundColor: colors.dangerSoft }]}>
              <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>{t(r)}</Text>
            </Pressable>
          ))}
          <Pressable onPress={onClose} style={{ alignItems: 'center', paddingVertical: 12 }}><Text style={{ color: colors.primary, fontWeight: '800' }}>{t('common.cancel')}</Text></Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  header: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, paddingHorizontal: 10, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
  back: { width: 32, height: 40, alignItems: 'center', justifyContent: 'center' },
  backText: { fontSize: 34, color: colors.primary, marginTop: -4, fontWeight: '300' },
  hName: { fontSize: 17, fontWeight: '800', color: colors.text },
  hSub: { fontSize: 12.5, color: colors.muted, marginTop: 1 },
  hBtn: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', marginLeft: 2 },
  hIcon: { fontSize: 22 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  muted: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  dayWrap: { alignItems: 'center', marginVertical: 8 },
  dayPill: { color: colors.muted, fontSize: 12, fontWeight: '700', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 10, overflow: 'hidden', textAlign: 'center', maxWidth: '86%' },
  safety: { alignSelf: 'center', textAlign: 'center', fontSize: 12.5, lineHeight: 18, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, overflow: 'hidden', marginHorizontal: 16, marginTop: 6, marginBottom: 6 },
  note: { alignSelf: 'center', textAlign: 'center', fontSize: 12, color: colors.muted, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10, overflow: 'hidden', marginHorizontal: 24, marginBottom: 6 },
  empty: { alignItems: 'center', paddingVertical: 40, paddingHorizontal: 30 },
  emptyTitle: { fontSize: 18, fontWeight: '800', color: colors.text, marginTop: 8 },
  emptySub: { fontSize: 14, color: colors.muted, marginTop: 4, textAlign: 'center', lineHeight: 20 },
  bubble: { maxWidth: '82%', borderRadius: 18, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  text: { fontSize: 16, lineHeight: 22 },
  metaRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', marginTop: 2, paddingRight: 2 },
  metaText: { fontSize: 11.5 },
  tick: { fontSize: 12, fontWeight: '800', letterSpacing: -2.5, marginLeft: 2 },
  photo: { width: 232, height: 200, borderRadius: 14 },
  photoBusy: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.3)', borderRadius: 14 },
  doc: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 12, width: 236 },
  docBadge: { width: 42, height: 48, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  docExt: { color: '#fff', fontWeight: '900', fontSize: 12 },
  docName: { fontSize: 14, fontWeight: '700' },
  locTitle: { fontSize: 14, fontWeight: '800' },
  locLink: { fontSize: 13, fontWeight: '800', marginTop: 4 },
  callRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 2, paddingRight: 8 },
  callIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  callTitle: { fontSize: 15, fontWeight: '700' },
  quick: { backgroundColor: colors.card, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: colors.border },
  quickText: { color: colors.primary, fontWeight: '700', fontSize: 13.5 },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 8, gap: 6 },
  plus: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border },
  plusText: { fontSize: 28, color: colors.primary, fontWeight: '500', marginTop: -3 },
  inputBox: { flex: 1, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderRadius: 22, paddingLeft: 14, paddingRight: 12, minHeight: 44, borderWidth: 1, borderColor: colors.border },
  input: { flex: 1, fontSize: 16, color: colors.text, maxHeight: 120, paddingVertical: 10 },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  sendText: { color: colors.onPrimary, fontSize: 18, marginLeft: 2 },
  closed: { backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.border, paddingHorizontal: 20, paddingTop: 14 },
  closedText: { color: colors.muted, textAlign: 'center', fontSize: 13.5, lineHeight: 19 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: 20, paddingTop: 10, ...shadow },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: colors.border, marginBottom: 14 },
  sheetTitle: { fontSize: 18, fontWeight: '800', color: colors.text, marginBottom: 6 },
  attachLabel: { color: colors.text, fontSize: 13, fontWeight: '600', marginTop: 8 },
  reason: { paddingVertical: 14, paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, marginTop: 8 },
}));
