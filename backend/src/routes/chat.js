// v2.3 P4: in-ride chat (text, photo, document, location, quick replies, ticks, typing, report) and in-app voice
// call signalling (WebRTC offer / answer / ICE stored in Mongo and polled: Vercel has no websockets).
// Rules live in src/chat.js. Old apps (v2.1.5 / v2.2) never call any of this.
const express = require('express');
const mongoose = require('mongoose');
const C = require('../chat');
const media = require('../media');
const push = require('../push');
const Ride = require('../models/Ride');
const User = require('../models/User');
const ChatMessage = require('../models/ChatMessage');
const Call = require('../models/Call');

const sameId = (a, b) => a != null && b != null && String(a._id || a) === String(b._id || b);

/** Message as the app (or admin) sees it. */
function messageView(m, me, { admin = false } = {}) {
  const mine = !admin && sameId(m.sender, me);
  const v = {
    id: String(m._id), from: m.from, mine, type: m.type, text: m.text || '', createdAt: m.createdAt,
    quick: m.quick || undefined, clientId: mine ? m.clientId || undefined : undefined,
  };
  if (m.media && m.media.id) v.media = { url: media.signedPath(m.media.id), contentType: m.media.contentType, size: m.media.size, name: m.media.name || undefined };
  if (m.location && m.location.lat != null) v.location = { lat: m.location.lat, lng: m.location.lng, name: m.location.name || '' };
  if (m.call && m.call.status) v.call = { status: m.call.status, durationS: m.call.durationS || 0 };
  const reports = m.reports || [];
  if (admin) v.reports = reports.map(r => ({ reason: r.reason, at: r.at }));
  else if (reports.some(r => sameId(r.by, me))) v.reported = true;
  return v;
}

/** Summary on every ride the apps poll (no extra query): unread badge, open / read-only, live call. */
function rideChatSummary(r, now = Date.now()) {
  const st = C.chatState(r, now);
  if (st.status === 'none' && !(r.chat && r.chat.count)) return undefined;
  const c = r.chat || {};
  const lc = C.liveCallState(r.liveCall, now);
  const capFeat = r.captain && r.captain.features && r.captain.features.chat;
  const riderFeat = r.passenger && r.passenger.features && r.passenger.features.chat;
  return {
    status: st.status, closesAt: st.closesAt,
    count: c.count || 0, unread: { rider: (c.unread && c.unread.rider) || 0, captain: (c.unread && c.unread.captain) || 0 },
    lastAt: c.lastAt || undefined, reports: c.reports || 0,
    // Can the other side use chat / in-app calls (has Rider 2.3 / Captain 1.1)? Older apps: use the phone call.
    apps: { rider: !!riderFeat, captain: !!capFeat },
    call: lc && !lc.stale ? { id: String(lc.callId), from: lc.from, status: lc.status, at: lc.at } : undefined,
  };
}

/** New apps send X-SR-Features: chat,call. Remember it on the user (at most every 6 h) so the peer knows. */
async function stampFeatures(req) {
  const f = String(req.headers['x-sr-features'] || '');
  const u = req.user;
  if (!u || !/\bchat\b/.test(f)) return;
  const last = u.features && u.features.chat;
  if (last && Date.now() - new Date(last).getTime() < 6 * 3600e3) return;
  await User.updateOne({ _id: u._id }, { $set: { 'features.chat': new Date() } }).catch(() => {});
  u.set('features.chat', new Date());
}

/** The recipient's phone fetched the ride with unread messages: they are delivered (grey double tick). */
async function markDelivered(ride, role) {
  const c = ride && ride.chat;
  if (!c || !c.lastAt || !role) return;
  const d = c.delivered && c.delivered[role];
  if (d && new Date(d) >= new Date(c.lastAt)) return;
  if (!(c.unread && c.unread[role] > 0)) return;
  const now = new Date();
  await Ride.updateOne({ _id: ride._id }, { $set: { [`chat.delivered.${role}`]: now } }).catch(() => {});
  ride.set(`chat.delivered.${role}`, now);
}

async function addMessage(ride, data, { countUnread = true } = {}) {
  const m = await ChatMessage.create({ ride: ride._id, captain: ride.captain && (ride.captain._id || ride.captain), ...data });
  const peer = data.from === 'system' ? null : C.peerOf(data.from);
  const inc = { 'chat.count': 1 };
  if (peer && countUnread) inc[`chat.unread.${peer}`] = 1;
  const set = { 'chat.lastAt': m.createdAt, 'chat.last': { from: data.from, type: data.type, text: C.preview(m).slice(0, 140) } };
  if (data.from !== 'system') set[`chat.typing.${data.from}`] = null;
  await Ride.updateOne({ _id: ride._id }, { $inc: inc, $set: set });
  return m;
}

/** Ends a call (hang up, decline, timeout, failure): clears SDP / ICE, posts the call line in the chat, pushes a missed call. */
async function finishCall(call, { by, reason, now = new Date() } = {}) {
  if (!['ringing', 'accepted'].includes(call.status)) return call;
  const status = C.endStatus(call, by, reason);
  const durationS = call.status === 'accepted' && call.answeredAt ? Math.max(0, Math.round((now - call.answeredAt) / 1000)) : 0;
  const upd = await Call.findOneAndUpdate({ _id: call._id, status: { $in: ['ringing', 'accepted'] } },
    { $set: { status, endedAt: now, endedBy: by || 'system', reason: reason || '', durationS }, $unset: { offer: 1, answer: 1, callerIce: 1, calleeIce: 1 } }, { new: true });
  if (!upd) return Call.findById(call._id); // someone else finished it first
  await Ride.updateOne({ _id: call.ride, 'liveCall.callId': call._id }, { $unset: { liveCall: 1 } });
  const ride = await Ride.findById(call.ride);
  if (ride) {
    const missed = status === 'missed' || status === 'cancelled';
    await addMessage(ride, { sender: call.caller, from: call.from, type: 'call', call: { id: call._id, status: missed ? 'missed' : status, durationS } }, { countUnread: missed });
    if (missed) {
      const caller = await User.findById(call.caller).select('name').lean();
      await push.notify(call.callee, C.appOf(C.peerOf(call.from)), 'missedCall', { name: (caller && caller.name) || '' }, { rideId: String(ride._id) });
    }
  }
  return upd;
}

/** A ringing call nobody answered, or a connected call whose phones went silent: finish it. Called from the polls. */
async function settleStaleCall(ride, now = Date.now()) {
  const lc = ride && ride.liveCall;
  if (!lc || !lc.callId) return;
  const st = C.liveCallState(lc, now);
  if (st && !st.stale && lc.status === 'ringing') return;
  const call = await Call.findById(lc.callId);
  if (!call || !['ringing', 'accepted'].includes(call.status)) { await Ride.updateOne({ _id: ride._id }, { $unset: { liveCall: 1 } }); ride.liveCall = undefined; return; }
  if (call.status === 'ringing' && now - call.createdAt.getTime() > C.RING_MS) { await finishCall(call, { by: 'system', reason: 'timeout' }); ride.liveCall = undefined; return; }
  if (call.status === 'accepted') {
    const seen = [call.seen && call.seen.caller, call.seen && call.seen.callee].map(d => (d ? new Date(d).getTime() : 0));
    if (Math.max(...seen, call.answeredAt ? call.answeredAt.getTime() : 0) < now - C.CALL_STALE_MS) {
      const lastSeen = new Date(Math.max(...seen, call.answeredAt.getTime()));
      await finishCall(call, { by: 'system', reason: 'lost', now: lastSeen }); ride.liveCall = undefined;
    }
  }
}

module.exports = function chatRoutes({ requireUser, requireAdmin, wrap, limit, rideView }) {
  const r = express.Router();

  // Loads the ride and checks the user is its rider or current captain.
  async function party(req, res) {
    const ride = await Ride.findById(req.params.id).catch(() => null);
    const role = ride && C.roleOf(ride, req.user._id);
    if (!ride || !role) { res.status(404).json({ error: 'Ride not found' }); return null; }
    return { ride, role, peer: C.peerOf(role) };
  }
  const peerUserId = (ride, role) => (role === 'rider' ? ride.captain : ride.passenger);

  // ---------- chat ----------
  // GET ?after=<ISO time>&open=1 (chat screen visible: marks everything seen). Polled every ~1.5 s while open.
  r.get('/rides/:id/chat', requireUser, wrap(async (req, res) => {
    const p = await party(req, res); if (!p) return;
    const { ride, role, peer } = p;
    await stampFeatures(req);
    const st = C.chatState(ride);
    if (st.status === 'none') return res.status(403).json({ error: 'Chat opens when a captain accepts the ride' });
    await settleStaleCall(ride);
    const q = { ride: ride._id, captain: ride.captain };
    const after = req.query.after ? new Date(String(req.query.after)) : null;
    if (after && !isNaN(after)) q.createdAt = { $gt: after };
    const list = await ChatMessage.find(q).sort({ createdAt: -1 }).limit(300).lean();
    list.reverse();
    const now = new Date();
    if (req.query.open === '1') {
      const set = { [`chat.active.${role}`]: now };
      if (ride.chat && ride.chat.lastAt) Object.assign(set, { [`chat.seen.${role}`]: now, [`chat.delivered.${role}`]: now, [`chat.unread.${role}`]: 0 });
      await Ride.updateOne({ _id: ride._id }, { $set: set });
    }
    const pu = await User.findById(peerUserId(ride, role)).select('name phone photo features isCaptain vehicle rating').lean();
    const c = ride.chat || {};
    const lc = C.liveCallState(ride.liveCall);
    res.json({
      me: role, messages: list.map(m => messageView(m, req.user._id)), serverTime: now,
      chat: { status: st.status, closesAt: st.closesAt, closedAt: st.closedAt, maxText: C.TEXT_MAX },
      peer: {
        role: peer, name: pu ? pu.name : '', phone: pu ? pu.phone : '', avatarUrl: pu && pu.photo && pu.photo.avatar ? media.signedPath(pu.photo.avatar) : undefined,
        vehicle: peer === 'captain' && pu ? pu.vehicle : undefined,
        typing: C.isTyping(c, peer), seenUpTo: (c.seen && c.seen[peer]) || null, deliveredUpTo: (c.delivered && c.delivered[peer]) || null,
        canChat: !!(pu && pu.features && pu.features.chat),
      },
      call: lc && !lc.stale ? { id: String(lc.callId), from: lc.from, status: lc.status, at: lc.at } : null,
    });
  }));

  // POST { clientId, type: text|photo|doc|location, text?, mediaId?, location?: { lat, lng, name }, quick? }
  r.post('/rides/:id/chat', requireUser, limit(60, 60 * 1000), wrap(async (req, res) => {
    const p = await party(req, res); if (!p) return;
    const { ride, role, peer } = p;
    const st = C.chatState(ride);
    if (st.status !== 'open') return res.status(403).json({ error: st.status === 'readonly' ? 'This chat is closed' : 'Chat opens when a captain accepts the ride' });
    const v = C.validateMessage(req.body || {});
    if (v.error) return res.status(v.status).json({ error: v.error, max: v.max });
    const msg = v.msg;
    if (msg.clientId) {
      const dup = await ChatMessage.findOne({ ride: ride._id, sender: req.user._id, clientId: msg.clientId }).lean();
      if (dup) return res.json({ message: messageView(dup, req.user._id), duplicate: true });
    }
    const recent = await ChatMessage.countDocuments({ ride: ride._id, sender: req.user._id, createdAt: { $gte: new Date(Date.now() - C.RATE.windowMs) } });
    if (C.tooFast(recent)) return res.status(429).json({ error: 'You are sending messages too fast. Please wait a moment.' });
    const data = { sender: req.user._id, from: role, type: msg.type, text: msg.text, quick: msg.quick, clientId: msg.clientId, location: msg.location };
    if (msg.mediaId) {
      const f = await media.info(msg.mediaId);
      const meta = (f && f.metadata) || {};
      if (!f || !sameId(meta.owner, req.user._id) || !sameId(meta.rideId, ride._id) || !C.MEDIA_KINDS[msg.type].includes(meta.kind)) return res.status(400).json({ error: 'File not found for this ride' });
      data.media = { id: f._id, contentType: meta.contentType, size: f.length, name: media.cleanName(f.filename) || undefined };
    }
    let m;
    try { m = await addMessage(ride, data); } catch (e) {
      if (e && e.code === 11000 && msg.clientId) { // same clientId raced in twice
        const dup = await ChatMessage.findOne({ ride: ride._id, sender: req.user._id, clientId: msg.clientId }).lean();
        return res.json({ message: messageView(dup, req.user._id), duplicate: true });
      }
      throw e;
    }
    // Push only when the other side doesn't have the chat open, and at most every few seconds.
    const fresh = await Ride.findById(ride._id).select('chat').lean();
    if (C.shouldPush(fresh && fresh.chat, peer)) {
      await Ride.updateOne({ _id: ride._id }, { $set: { [`chat.pushedAt.${peer}`]: new Date() } });
      const unread = (fresh.chat && fresh.chat.unread && fresh.chat.unread[peer]) || 1;
      await push.notify(peerUserId(ride, role), C.appOf(peer), 'chatMessage', { name: req.user.name, en: C.preview(m, 'en'), ur: C.preview(m, 'ur'), unread }, { rideId: String(ride._id) });
    }
    res.status(201).json({ message: messageView(m, req.user._id) });
  }));

  // Typing ping (the app sends one every ~3 s while the user types).
  r.post('/rides/:id/chat/typing', requireUser, limit(40, 60 * 1000), wrap(async (req, res) => {
    const p = await party(req, res); if (!p) return;
    if (C.chatState(p.ride).status !== 'open') return res.json({ ok: false });
    await Ride.updateOne({ _id: p.ride._id }, { $set: { [`chat.typing.${p.role}`]: req.body && req.body.typing === false ? null : new Date(), [`chat.active.${p.role}`]: new Date() } });
    res.json({ ok: true });
  }));

  // Report the other person (optionally one message). Admins see reports in the ride's chat.
  r.post('/rides/:id/chat/report', requireUser, limit(10, 10 * 60 * 1000), wrap(async (req, res) => {
    const p = await party(req, res); if (!p) return;
    const reason = C.cleanText(req.body && req.body.reason).slice(0, 300) || 'Reported from chat';
    let m = null;
    if (req.body && req.body.messageId) {
      m = await ChatMessage.findOne({ _id: req.body.messageId, ride: p.ride._id }).catch(() => null);
      if (!m || sameId(m.sender, req.user._id) || m.from === 'system') return res.status(400).json({ error: 'You can only report the other person\'s messages' });
      if (m.reports.some(x => sameId(x.by, req.user._id))) return res.json({ ok: true, already: true });
    } else {
      m = await ChatMessage.findOne({ ride: p.ride._id, captain: p.ride.captain, sender: { $ne: req.user._id }, from: { $ne: 'system' } }).sort({ createdAt: -1 });
    }
    if (m) { m.reports.push({ by: req.user._id, reason, at: new Date() }); await m.save(); }
    else await addMessage(p.ride, { from: 'system', type: 'text', text: `Report by ${p.role}: ${reason}`, reports: [{ by: req.user._id, reason, at: new Date() }] }, { countUnread: false });
    await Ride.updateOne({ _id: p.ride._id }, { $inc: { 'chat.reports': 1 } });
    res.json({ ok: true });
  }));

  // ---------- in-app voice call (WebRTC signalling) ----------
  const callView = (c, me) => {
    const caller = sameId(c.caller, me);
    return {
      id: String(c._id), rideId: String(c.ride), status: c.status, from: c.from, mine: caller,
      offer: !caller && c.status === 'ringing' && c.offer && c.offer.sdp ? c.offer : undefined,
      answer: caller && c.answer && c.answer.sdp ? c.answer : undefined,
      ice: (caller ? c.calleeIce : c.callerIce) || [],
      createdAt: c.createdAt, answeredAt: c.answeredAt, endedAt: c.endedAt, reason: c.reason || undefined, durationS: c.durationS || 0,
    };
  };
  async function myCall(req, res) {
    const c = await Call.findById(req.params.id).catch(() => null);
    if (!c || !(sameId(c.caller, req.user._id) || sameId(c.callee, req.user._id))) { res.status(404).json({ error: 'Call not found' }); return null; }
    return c;
  }

  r.get('/calls/ice-servers', requireUser, (req, res) => res.json({ iceServers: C.iceServers() }));

  // Start: POST { offer: { type: 'offer', sdp } }
  r.post('/rides/:id/calls', requireUser, limit(12, 10 * 60 * 1000), wrap(async (req, res) => {
    const p = await party(req, res); if (!p) return;
    const { ride, role, peer } = p;
    if (C.chatState(ride).status !== 'open') return res.status(403).json({ error: 'Calls are available during the ride and for 1 hour after it' });
    const offer = C.cleanSdp(req.body && req.body.offer, 'offer');
    if (!offer) return res.status(400).json({ error: 'Call setup failed, please try again' });
    await settleStaleCall(ride);
    const busy = C.liveCallState(ride.liveCall);
    if (busy && !busy.stale) {
      const cur = await Call.findById(busy.callId);
      return res.status(409).json({ error: 'A call is already in progress', call: cur ? callView(cur, req.user._id) : undefined });
    }
    const call = await Call.create({ ride: ride._id, caller: req.user._id, callee: peerUserId(ride, role), from: role, offer, seen: { caller: new Date() } });
    // Claim the ride's call slot atomically (both sides pressing call at the same moment = one call).
    const claimed = await Ride.findOneAndUpdate({ _id: ride._id, $or: [{ 'liveCall.callId': null }, { 'liveCall.status': { $nin: ['ringing', 'accepted'] } }] },
      { $set: { liveCall: { callId: call._id, from: role, status: 'ringing', at: call.createdAt } } }, { new: true });
    if (!claimed) {
      await Call.deleteOne({ _id: call._id });
      const fresh = await Ride.findById(ride._id).select('liveCall').lean();
      const cur = fresh && fresh.liveCall && await Call.findById(fresh.liveCall.callId);
      return res.status(409).json({ error: 'A call is already in progress', call: cur ? callView(cur, req.user._id) : undefined });
    }
    await push.notify(call.callee, C.appOf(peer), 'incomingCall', { name: req.user.name }, { rideId: String(ride._id), callId: String(call._id) });
    res.status(201).json({ call: callView(call, req.user._id), iceServers: C.iceServers() });
  }));

  // Poll (≈0.8 s while connecting, ≈3 s while talking). Also the keep-alive: a silent phone ends the call.
  r.get('/calls/:id', requireUser, wrap(async (req, res) => {
    let c = await myCall(req, res); if (!c) return;
    const side = sameId(c.caller, req.user._id) ? 'caller' : 'callee';
    if (c.status === 'ringing' && Date.now() - c.createdAt.getTime() > C.RING_MS) c = await finishCall(c, { by: 'system', reason: 'timeout' });
    else if (['ringing', 'accepted'].includes(c.status)) await Call.updateOne({ _id: c._id }, { $set: { [`seen.${side}`]: new Date() } });
    const from = Math.max(0, Number(req.query.ice) || 0);
    const v = callView(c, req.user._id);
    v.iceTotal = v.ice.length; v.ice = v.ice.slice(from);
    res.json({ call: v, iceServers: req.query.servers === '1' ? C.iceServers() : undefined });
  }));

  r.post('/calls/:id/answer', requireUser, wrap(async (req, res) => {
    const c = await myCall(req, res); if (!c) return;
    if (!sameId(c.callee, req.user._id)) return res.status(403).json({ error: 'Only the person being called can answer' });
    const answer = C.cleanSdp(req.body && req.body.answer, 'answer');
    if (!answer) return res.status(400).json({ error: 'Call setup failed, please try again' });
    const now = new Date();
    const upd = await Call.findOneAndUpdate({ _id: c._id, status: 'ringing' }, { $set: { status: 'accepted', answer, answeredAt: now, 'seen.callee': now } }, { new: true });
    if (!upd) return res.status(409).json({ error: c.status === 'ringing' ? 'Call already answered' : 'This call has ended', call: callView(c, req.user._id) });
    await Ride.updateOne({ _id: c.ride, 'liveCall.callId': c._id }, { $set: { 'liveCall.status': 'accepted', 'liveCall.at': now } });
    res.json({ call: callView(upd, req.user._id) });
  }));

  r.post('/calls/:id/ice', requireUser, limit(120, 60 * 1000), wrap(async (req, res) => {
    const c = await myCall(req, res); if (!c) return;
    if (!['ringing', 'accepted'].includes(c.status)) return res.json({ ok: false, status: c.status });
    const field = sameId(c.caller, req.user._id) ? 'callerIce' : 'calleeIce';
    const room = C.ICE_MAX - (c[field] || []).length;
    const list = C.cleanIce(req.body && req.body.candidates).slice(0, Math.max(0, room));
    if (list.length) await Call.updateOne({ _id: c._id }, { $push: { [field]: { $each: list } } });
    res.json({ ok: true, added: list.length });
  }));

  // Hang up / decline / cancel / connection failed: POST { reason?: 'failed' }
  r.post('/calls/:id/end', requireUser, wrap(async (req, res) => {
    const c = await myCall(req, res); if (!c) return;
    const by = sameId(c.caller, req.user._id) ? 'caller' : 'callee';
    const reason = ['failed', 'busy'].includes(req.body && req.body.reason) ? req.body.reason : undefined;
    const done = await finishCall(c, { by, reason });
    res.json({ call: callView(done || c, req.user._id) });
  }));

  // ---------- admin: a ride's whole chat (disputes) ----------
  r.get('/admin/rides/:id/chat', requireAdmin, wrap(async (req, res) => {
    const ride = await Ride.findById(req.params.id).catch(() => null);
    if (!ride) return res.status(404).json({ error: 'not found' });
    const [list, calls] = await Promise.all([
      ChatMessage.find({ ride: ride._id }).sort({ createdAt: 1 }).limit(1000).populate('sender', 'name').lean(),
      Call.find({ ride: ride._id }).sort({ createdAt: 1 }).select('from status createdAt answeredAt endedAt durationS reason endedBy').lean(),
    ]);
    const view = await rideView(ride, { riderStars: true });
    res.json({
      ride: view,
      messages: list.map(m => ({ ...messageView(m, null, { admin: true }), senderName: m.sender ? m.sender.name : undefined, otherCaptain: ride.captain && m.captain && !sameId(m.captain, ride.captain) ? true : undefined })),
      calls: calls.map(c => ({ id: String(c._id), from: c.from, status: c.status, createdAt: c.createdAt, answeredAt: c.answeredAt, endedAt: c.endedAt, durationS: c.durationS || 0, reason: c.reason || undefined })),
    });
  }));

  return r;
};
module.exports.rideChatSummary = rideChatSummary;
module.exports.stampFeatures = stampFeatures;
module.exports.markDelivered = markDelivered;
module.exports.settleStaleCall = settleStaleCall;
module.exports.messageView = messageView;
