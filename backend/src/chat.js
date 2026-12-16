// v2.3 P4: in-ride chat + in-app call rules (pure, unit-tested). Endpoints: src/routes/chat.js.
//
// Who: only the ride's rider and its current captain. When: from accept until 1 hour after the ride completed
// or was cancelled; after that the chat is read-only. Old apps (v2.1.5 / v2.2) never call these endpoints and
// only see new, ignorable fields on the ride.
const CHAT_GRACE_MS = 60 * 60 * 1000;      // chat + calls stay open 1 h after the trip ends (lost items, payment questions)
const TEXT_MAX = 1000;
const NAME_MAX = 120;
const RATE = { perMin: 20, windowMs: 60 * 1000 }; // messages per sender per ride
const TYPING_MS = 6000;                    // "typing…" shows this long after the last ping
const ACTIVE_MS = 8000;                    // chat screen polled this recently = open, no push needed
const PUSH_GAP_MS = 10 * 1000;             // at most one chat push per recipient per ride every 10 s
const RING_MS = 40 * 1000;                 // unanswered call becomes "missed"
const CALL_STALE_MS = 45 * 1000;           // a connected call whose phones stopped polling is ended
const SDP_MAX = 20000;
const ICE_MAX = 40;                        // candidates per side
const LIVE = ['accepted', 'arriving', 'ontrip'];
const QUICK = ['here', 'twoMin', 'where', 'coming', 'traffic', 'ok', 'call'];

/** Rider or captain of this ride, or null. Works with populated or plain ids. */
function roleOf(ride, userId) {
  const id = x => (x && x._id ? String(x._id) : x ? String(x) : '');
  const u = String(userId);
  if (id(ride.passenger) === u) return 'rider';
  if (ride.captain && id(ride.captain) === u) return 'captain';
  return null;
}
const peerOf = role => (role === 'rider' ? 'captain' : 'rider');
const appOf = role => (role === 'rider' ? 'customer' : 'captain');

/** open | readonly | none, and when an open chat after the trip closes. */
function chatState(ride, now = Date.now()) {
  if (!ride || !ride.captain) return { status: 'none' };
  if (LIVE.includes(ride.status)) return { status: 'open' };
  if (ride.status === 'completed' || ride.status === 'cancelled') {
    const t = ride.times || {};
    const end = new Date(t.completed || t.cancelled || ride.updatedAt || now).getTime();
    const closesAt = new Date(end + CHAT_GRACE_MS);
    return now < closesAt.getTime() ? { status: 'open', closesAt } : { status: 'readonly', closedAt: closesAt };
  }
  return { status: 'none' };
}

const cleanText = s => String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  .replace(/\n{3,}/g, '\n\n').trim();

/**
 * Validates a send body. Returns { msg } (fields to store, media still to be checked by the route) or { error, status }.
 */
function validateMessage(b = {}) {
  const type = String(b.type || 'text');
  if (!['text', 'photo', 'doc', 'location'].includes(type)) return { status: 400, error: 'Unknown message type' };
  const text = cleanText(b.text);
  if (text.length > TEXT_MAX) return { status: 413, error: 'Message is too long', max: TEXT_MAX };
  const clientId = b.clientId != null ? String(b.clientId).slice(0, 64) : undefined;
  const quick = QUICK.includes(b.quick) ? b.quick : undefined;
  if (type === 'text') {
    if (!text) return { status: 400, error: 'Message is empty' };
    return { msg: { type, text, clientId, quick } };
  }
  if (type === 'location') {
    const l = b.location || {};
    const lat = Number(l.lat), lng = Number(l.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return { status: 400, error: 'Location is not valid' };
    return { msg: { type, text, clientId, location: { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, name: cleanText(l.name).slice(0, NAME_MAX) } } };
  }
  if (!/^[a-f0-9]{24}$/i.test(String(b.mediaId || ''))) return { status: 400, error: 'File is missing' };
  return { msg: { type, text, clientId, mediaId: String(b.mediaId) } };
}

/** Which media kinds a message type accepts. */
const MEDIA_KINDS = { photo: ['chatPhoto'], doc: ['chatDoc'] };

/** Short preview for the ride's "last message", push bodies and the admin list. */
function preview(m, lang = 'en') {
  const ur = lang === 'ur';
  switch (m.type) {
    case 'photo': return '📷 ' + (m.text || (ur ? 'Tasveer' : 'Photo'));
    case 'doc': return '📄 ' + ((m.media && m.media.name) || (ur ? 'Document' : 'Document'));
    case 'location': return '📍 ' + (ur ? 'Location bheji' : 'Shared a location') + (m.location && m.location.name ? ` · ${m.location.name}` : '');
    case 'call': return callLine(m.call || {}, lang);
    default: return String(m.text || '').slice(0, 140);
  }
}
function callLine(c, lang = 'en') {
  const ur = lang === 'ur';
  if (c.status === 'ended') return '📞 ' + (ur ? 'Voice call' : 'Voice call') + ` · ${fmtDuration(c.durationS || 0)}`;
  if (c.status === 'declined') return '📞 ' + (ur ? 'Call reject hui' : 'Call declined');
  if (c.status === 'failed') return '📞 ' + (ur ? 'Call connect nahi hui' : 'Call could not connect');
  return '📞 ' + (ur ? 'Missed call' : 'Missed call');
}
const fmtDuration = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** Push or not: recipient's chat is not open right now, and no chat push to them in the last few seconds. */
function shouldPush(chat, peer, now = Date.now()) {
  const c = chat || {};
  const active = c.active && c.active[peer], pushed = c.pushedAt && c.pushedAt[peer];
  if (active && now - new Date(active).getTime() < ACTIVE_MS) return false;
  if (pushed && now - new Date(pushed).getTime() < PUSH_GAP_MS) return false;
  return true;
}
const isTyping = (chat, role, now = Date.now()) => !!(chat && chat.typing && chat.typing[role] && now - new Date(chat.typing[role]).getTime() < TYPING_MS);

/** Rate limit: true when this sender already sent too many messages in the window. */
const tooFast = (recentCount) => recentCount >= RATE.perMin;

// ---------- calls ----------
/** What a stored live call means right now: still ringing / connected, or stale (to be finalised). */
function liveCallState(lc, now = Date.now()) {
  if (!lc || !lc.callId || !['ringing', 'accepted'].includes(lc.status)) return null;
  const age = now - new Date(lc.at || 0).getTime();
  if (lc.status === 'ringing' && age > RING_MS) return { ...lc, stale: true };
  return { ...lc, stale: false };
}
/** How a call ends when someone hangs up. by = 'caller' | 'callee'. */
function endStatus(call, by, reason) {
  if (reason === 'failed') return 'failed';
  if (call.status === 'accepted') return 'ended';
  if (call.status === 'ringing') return by === 'callee' ? 'declined' : reason === 'timeout' ? 'missed' : 'cancelled';
  return call.status;
}
function cleanSdp(d, type) {
  if (!d || typeof d.sdp !== 'string' || d.type !== type) return null;
  if (!d.sdp.startsWith('v=0') || d.sdp.length > SDP_MAX) return null;
  return { type, sdp: d.sdp };
}
function cleanIce(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 20).filter(c => c && typeof c.candidate === 'string' && c.candidate.length < 1000)
    .map(c => ({ candidate: c.candidate, sdpMid: c.sdpMid != null ? String(c.sdpMid).slice(0, 20) : undefined, sdpMLineIndex: Number.isInteger(c.sdpMLineIndex) ? c.sdpMLineIndex : undefined }));
}
/**
 * ICE servers for calls. Google's public STUN by default (no account, no key). A TURN relay (needed on some strict
 * mobile networks) can be added later without an app update via TURN_URLS / TURN_USERNAME / TURN_CREDENTIAL.
 */
function iceServers(env = process.env) {
  const out = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun2.l.google.com:19302'] }];
  const turn = String(env.TURN_URLS || '').split(',').map(s => s.trim()).filter(s => /^turns?:/.test(s));
  if (turn.length) out.push({ urls: turn, username: env.TURN_USERNAME || undefined, credential: env.TURN_CREDENTIAL || undefined });
  return out;
}

module.exports = {
  CHAT_GRACE_MS, TEXT_MAX, RATE, TYPING_MS, ACTIVE_MS, PUSH_GAP_MS, RING_MS, CALL_STALE_MS, SDP_MAX, ICE_MAX, QUICK, MEDIA_KINDS,
  roleOf, peerOf, appOf, chatState, cleanText, validateMessage, preview, callLine, fmtDuration, shouldPush, isTyping, tooFast,
  liveCallState, endStatus, cleanSdp, cleanIce, iceServers,
};
