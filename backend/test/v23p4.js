// v2.3 Phase 4 end-to-end checks: in-ride chat (access window, text / photo / document / location, idempotent sends,
// delivered + seen ticks, typing, limits, rate limit, report, push when backgrounded) and in-app voice call signalling
// (offer / answer / ICE, glare, decline, cancel = missed call, timeout, call lines in the chat), admin chat view,
// captain-leaves privacy, read-only after 1 hour. Called from flow.js (P = rider, C = approved captain, online).
const crypto = require('crypto');
const mongoose = require('mongoose');
const { startExpoMock } = require('./phase3');
const jpeg = n => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(n), Buffer.from([0xff, 0xd9])]).toString('base64');
const pdf = n => Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(n)]).toString('base64');
const SDP = kind => `v=0\r\no=- 46117 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nc=IN IP4 0.0.0.0\r\na=${kind}\r\n`;
const wait = ms => new Promise(r => setTimeout(r, ms));

module.exports = async function v23p4({ call: call0, ok, BASE, P, C, pickup, drop }) {
  // New apps send X-SR-Features so the other side knows chat + in-app calls work.
  const call = async (method, path, body, token, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  };
  const F = { 'X-SR-Features': 'chat,call' };
  const raw = (path, headers = {}) => fetch(BASE.replace(/\/api$/, '') + path, { headers });
  const sfx = P.user.phone.slice(-7);
  await call0('POST', '/auth/request-otp', { phone: '0347' + sfx });
  const S = await call0('POST', '/auth/verify-otp', { phone: '0347' + sfx, code: '123456', name: 'Stranger Four' });
  const port = Number(process.env.EXPO_PUSH_MOCK_PORT || 0);
  const mock = port ? await startExpoMock(port) : null;
  const tP = `ExponentPushToken[P4rider${sfx}]`, tC = `ExponentPushToken[P4capt${sfx}]`;
  if (mock) {
    await call('POST', '/push/register', { token: tP, app: 'customer', lang: 'ur', enabled: true }, P.token);
    await call('POST', '/push/register', { token: tC, app: 'captain', lang: 'en', enabled: true }, C.token);
  }
  const mark = () => (mock ? mock.seen.length : 0);
  const pushes = (i, to, kind) => (mock ? mock.seen.slice(i).filter(m => m.to === to && (!kind || (m.data && m.data.kind === kind))) : []);
  await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB || 'skarduride' });
  const Ride = require('../src/models/Ride');

  await call('POST', '/captain/status', { online: true, location: { lat: 35.30, lng: 75.62 } }, C.token);
  const ride = (await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token)).ride;
  ok(ride && ride.status === 'searching' && ride.chat === undefined, 'p4 ride requested (no chat block while searching)');
  let r = await call('GET', `/rides/${ride.id}/chat`, null, P.token);
  ok(r.status === 403, 'chat not available before a captain accepts');
  r = await call('POST', `/rides/${ride.id}/chat`, { text: 'hello?' }, P.token);
  ok(r.status === 403, 'cannot send before a captain accepts');
  r = await call('POST', `/captain/rides/${ride.id}/accept`, null, C.token);
  ok(r.ride && r.ride.status === 'accepted' && r.ride.chat && r.ride.chat.status === 'open' && r.ride.chat.unread.rider === 0, 'accepted: chat open, unread 0');
  await call('GET', '/captain/requests', null, C.token, F); // Captain 1.1 checks in with features
  r = await call('GET', '/rides/active', null, P.token, F);
  ok(r.ride.chat.apps.captain === true && r.ride.chat.apps.rider === true, 'both apps flagged as chat / call capable (X-SR-Features)');

  // ---- access ----
  r = await call('GET', `/rides/${ride.id}/chat`, null, S.token);
  ok(r.status === 404, 'stranger cannot read the chat');
  r = await call('POST', `/rides/${ride.id}/chat`, { text: 'hi' }, S.token);
  ok(r.status === 404, 'stranger cannot write in the chat');
  r = await call('GET', `/rides/${ride.id}/chat`);
  ok(r.status === 401, 'chat needs login');

  // ---- text, idempotent, push ----
  let i = mark();
  const m1 = await call('POST', `/rides/${ride.id}/chat`, { clientId: 'c-1', text: "  I'm at the gate, white shirt  " }, P.token);
  ok(m1.status === 201 && m1.message && m1.message.text === "I'm at the gate, white shirt" && m1.message.mine && m1.message.from === 'rider', 'rider sends a text (trimmed)');
  const again = await call('POST', `/rides/${ride.id}/chat`, { clientId: 'c-1', text: "I'm at the gate, white shirt" }, P.token);
  ok(again.duplicate && again.message.id === m1.message.id, 'retry with the same clientId does not duplicate');
  if (mock) {
    await wait(300);
    const pc = pushes(i, tC, 'chatMessage');
    ok(pc.length === 1 && pc[0].title.startsWith('💬 ') && pc[0].body.includes('white shirt') && pc[0].channelId === 'chat' && pc[0].data.rideId === ride.id, 'captain gets a chat push (app in background)');
  }
  i = mark();
  await call('POST', `/rides/${ride.id}/chat`, { clientId: 'c-2', text: 'Where are you?', quick: 'where' }, P.token);
  if (mock) { await wait(200); ok(pushes(i, tC, 'chatMessage').length === 0, 'second message within 10 s: no extra push (no spam)'); }

  // ---- delivered + seen ticks, unread badge ----
  r = await call('GET', `/rides/${ride.id}/chat`, null, P.token);
  ok(r.me === 'rider' && r.messages.length === 2 && r.peer.role === 'captain' && r.peer.deliveredUpTo === null && r.peer.seenUpTo === null, 'rider: 2 messages, not delivered yet');
  const cp = await call('GET', '/captain/requests', null, C.token, F);
  ok(cp.current && cp.current.chat && cp.current.chat.unread.captain === 2, 'captain poll shows unread badge 2');
  r = await call('GET', `/rides/${ride.id}/chat`, null, P.token);
  ok(r.peer.deliveredUpTo && new Date(r.peer.deliveredUpTo) >= new Date(m1.message.createdAt) && !r.peer.seenUpTo, 'after the captain poll: delivered (double grey tick)');
  r = await call('GET', `/rides/${ride.id}/chat?open=1`, null, C.token, F);
  ok(r.me === 'captain' && r.messages.length === 2 && !r.messages[0].mine && r.messages[1].quick === 'where' && r.peer.name === P.user.name && r.peer.canChat, 'captain opens the chat: sees both, rider name');
  ok(r.messages[0].clientId === undefined, 'other side\'s clientId not exposed');
  r = await call('GET', `/rides/${ride.id}/chat`, null, P.token);
  ok(r.peer.seenUpTo && new Date(r.peer.seenUpTo) >= new Date(m1.message.createdAt), 'rider sees the blue ticks (seen)');
  r = await call('GET', '/captain/requests', null, C.token);
  ok(r.current.chat.unread.captain === 0, 'badge cleared after opening');
  i = mark();
  await call('POST', `/rides/${ride.id}/chat`, { clientId: 'c-3', text: 'Ok' }, P.token);
  if (mock) { await wait(200); ok(pushes(i, tC, 'chatMessage').length === 0, 'no push while the captain has the chat open'); }

  // ---- typing ----
  r = await call('POST', `/rides/${ride.id}/chat/typing`, {}, C.token);
  ok(r.ok, 'typing ping');
  r = await call('GET', `/rides/${ride.id}/chat`, null, P.token);
  ok(r.peer.typing === true, 'rider sees "typing…"');
  await call('POST', `/rides/${ride.id}/chat/typing`, { typing: false }, C.token);
  r = await call('GET', `/rides/${ride.id}/chat`, null, P.token);
  ok(r.peer.typing === false, 'typing stops');

  // ---- limits ----
  r = await call('POST', `/rides/${ride.id}/chat`, { text: 'x'.repeat(1001) }, P.token);
  ok(r.status === 413, 'message over 1000 characters refused');
  r = await call('POST', `/rides/${ride.id}/chat`, { text: '   ' }, P.token);
  ok(r.status === 400, 'empty message refused');
  r = await call('POST', `/rides/${ride.id}/chat`, { type: 'sticker', text: 'x' }, P.token);
  ok(r.status === 400, 'unknown message type refused');

  // ---- captain reply in Urdu push to the rider ----
  i = mark();
  const before = new Date().toISOString();
  r = await call('POST', `/rides/${ride.id}/chat`, { clientId: 'k-1', text: '2 minute mein pohanch raha hoon', quick: 'twoMin' }, C.token);
  ok(r.status === 201 && r.message.from === 'captain', 'captain replies');
  if (mock) { await wait(300); const pr = pushes(i, tP, 'chatMessage'); ok(pr.length === 1 && pr[0].body.includes('pohanch') && pr[0].title.startsWith('💬 '), 'rider gets the chat push'); }

  // ---- photo / document / location ----
  const ph = await call('POST', '/media', { kind: 'chatPhoto', data: jpeg(40 * 1024), contentType: 'image/jpeg', rideId: ride.id }, P.token);
  ok(ph.status === 201, 'rider uploads a chat photo');
  r = await call('POST', `/rides/${ride.id}/chat`, { clientId: 'c-ph', type: 'photo', mediaId: ph.media.id, text: 'Gate ka view' }, P.token);
  ok(r.status === 201 && r.message.type === 'photo' && r.message.media && r.message.media.url && r.message.media.contentType === 'image/jpeg' && r.message.text === 'Gate ka view', 'photo message with caption');
  r = await call('POST', `/rides/${ride.id}/chat`, { type: 'photo', mediaId: ph.media.id }, C.token);
  ok(r.status === 400, 'cannot send someone else\'s uploaded file');
  r = await call('POST', `/rides/${ride.id}/chat`, { type: 'doc', mediaId: ph.media.id }, P.token);
  ok(r.status === 400, 'photo upload cannot be sent as a document kind mismatch');
  const dc = await call('POST', '/media', { kind: 'chatDoc', data: pdf(30 * 1024), contentType: 'application/pdf', filename: 'Booking receipt.pdf', rideId: ride.id }, C.token);
  r = await call('POST', `/rides/${ride.id}/chat`, { clientId: 'k-doc', type: 'doc', mediaId: dc.media && dc.media.id }, C.token);
  ok(r.status === 201 && r.message.media && r.message.media.name === 'Booking receipt.pdf' && r.message.media.contentType === 'application/pdf', 'captain sends a PDF document');
  const docUrl = r.message.media && r.message.media.url;
  r = await call('POST', `/rides/${ride.id}/chat`, { clientId: 'c-loc', type: 'location', location: { lat: 35.29755, lng: 75.63342, name: 'Yadgar Chowk' } }, P.token);
  ok(r.status === 201 && r.message.location && r.message.location.name === 'Yadgar Chowk', 'rider shares current location');
  r = await call('POST', `/rides/${ride.id}/chat`, { type: 'location', location: { lat: 200, lng: 1 } }, P.token);
  ok(r.status === 400, 'bad location refused');
  r = await call('GET', `/rides/${ride.id}/chat?after=${encodeURIComponent(before)}&open=1`, null, C.token);
  ok(r.messages.length === 4 && r.messages.map(m => m.type).join() === 'text,photo,doc,location', '?after= returns only new messages (' + r.messages.map(m => m.type).join() + ')');
  const pm = r.messages.find(m => m.type === 'photo');
  let res = await raw(pm.media.url);
  ok(res.status === 200 && res.headers.get('content-type') === 'image/jpeg', 'photo opens through its signed link');
  res = await raw(docUrl);
  ok(res.status === 200 && /attachment/.test(res.headers.get('content-disposition') || ''), 'document downloads (attachment)');
  res = await raw(`/api/media/${ph.media.id}`, { Authorization: 'Bearer ' + S.token });
  ok(res.status === 403, 'stranger cannot open the chat photo');

  // ---- report ----
  const riderMsg = r.messages.find(m => m.from === 'rider');
  r = await call('POST', `/rides/${ride.id}/chat/report`, { messageId: riderMsg.id, reason: 'Rude language' }, C.token);
  ok(r.ok, 'captain reports a rider message');
  r = await call('POST', `/rides/${ride.id}/chat/report`, { messageId: riderMsg.id }, P.token);
  ok(r.status === 400, 'cannot report your own message');
  r = await call('GET', `/rides/${ride.id}/chat`, null, C.token);
  ok(r.messages.find(m => m.id === riderMsg.id).reported === true, 'reporter sees "reported"');

  // ---- in-app call: offer / answer / ICE ----
  i = mark();
  let c1 = await call('POST', `/rides/${ride.id}/calls`, { offer: { type: 'offer', sdp: SDP('sendrecv') } }, P.token);
  ok(c1.status === 201 && c1.call.status === 'ringing' && c1.call.mine && Array.isArray(c1.iceServers) && c1.iceServers[0].urls[0].startsWith('stun:'), 'rider starts an in-app call (STUN servers returned)');
  if (mock) { await wait(300); const ic = pushes(i, tC, 'incomingCall'); ok(ic.length === 1 && ic[0].ttl === 40 && ic[0].channelId === 'calls' && ic[0].data.callId === c1.call.id, 'captain gets an incoming-call push (ttl 40 s, calls channel)'); }
  r = await call('POST', `/rides/${ride.id}/calls`, { offer: { type: 'offer', sdp: SDP('sendrecv') } }, C.token);
  ok(r.status === 409 && r.call && r.call.id === c1.call.id && r.call.offer, 'both press call at once: second gets the existing (incoming) call');
  r = await call('POST', `/rides/${ride.id}/calls`, { offer: { type: 'offer', sdp: 'not sdp' } }, P.token);
  ok(r.status === 400 || r.status === 409, 'bad offer refused');
  r = await call('GET', '/captain/requests', null, C.token);
  ok(r.current.chat.call && r.current.chat.call.status === 'ringing' && r.current.chat.call.from === 'rider', 'captain poll sees the ringing call (no extra request)');
  r = await call('GET', `/calls/${c1.call.id}`, null, S.token);
  ok(r.status === 404, 'stranger cannot read the call');
  r = await call('POST', `/calls/${c1.call.id}/ice`, { candidates: [{ candidate: 'candidate:1 1 udp 2122260223 192.168.1.4 50000 typ host', sdpMid: '0', sdpMLineIndex: 0 }, { candidate: 'candidate:2 1 udp 1686052607 39.40.1.2 50001 typ srflx', sdpMid: '0', sdpMLineIndex: 0 }] }, P.token);
  ok(r.ok && r.added === 2, 'caller adds ICE candidates');
  r = await call('GET', `/calls/${c1.call.id}`, null, C.token);
  ok(r.call.offer && r.call.offer.sdp.startsWith('v=0') && r.call.ice.length === 2 && r.call.iceTotal === 2 && !r.call.mine, 'callee gets the offer + caller ICE');
  r = await call('GET', `/calls/${c1.call.id}?ice=1`, null, C.token);
  ok(r.call.ice.length === 1 && r.call.iceTotal === 2, '?ice=n returns only new candidates');
  r = await call('POST', `/calls/${c1.call.id}/answer`, { answer: { type: 'answer', sdp: SDP('sendrecv') } }, P.token);
  ok(r.status === 403, 'caller cannot answer their own call');
  r = await call('POST', `/calls/${c1.call.id}/answer`, { answer: { type: 'answer', sdp: SDP('sendrecv') } }, C.token);
  ok(r.call && r.call.status === 'accepted', 'captain answers');
  await call('POST', `/calls/${c1.call.id}/ice`, { candidates: [{ candidate: 'candidate:3 1 udp 2122260223 10.0.0.9 40000 typ host', sdpMid: '0', sdpMLineIndex: 0 }] }, C.token);
  r = await call('GET', `/calls/${c1.call.id}`, null, P.token);
  ok(r.call.status === 'accepted' && r.call.answer && r.call.ice.length === 1 && r.call.offer === undefined, 'caller gets the answer + callee ICE');
  r = await call('POST', `/calls/${c1.call.id}/answer`, { answer: { type: 'answer', sdp: SDP('sendrecv') } }, C.token);
  ok(r.status === 409, 'answering twice refused');
  await wait(1100);
  r = await call('POST', `/calls/${c1.call.id}/end`, {}, C.token);
  ok(r.call && r.call.status === 'ended' && r.call.durationS >= 1, `call ended (${r.call && r.call.durationS} s)`);
  r = await call('GET', `/calls/${c1.call.id}`, null, P.token);
  ok(r.call.status === 'ended' && !r.call.answer && r.call.ice.length === 0, 'after the call SDP / ICE are deleted');
  r = await call('GET', `/rides/${ride.id}/chat`, null, P.token);
  let last = r.messages[r.messages.length - 1];
  ok(last.type === 'call' && last.call.status === 'ended' && last.call.durationS >= 1 && last.mine && !r.call, 'chat shows "Voice call · 0:01", no live call');

  // decline
  const c2 = await call('POST', `/rides/${ride.id}/calls`, { offer: { type: 'offer', sdp: SDP('sendrecv') } }, C.token);
  ok(c2.status === 201 && c2.call.from === 'captain', 'captain calls the rider');
  r = await call('GET', '/rides/active', null, P.token);
  ok(r.ride.chat.call && r.ride.chat.call.status === 'ringing' && r.ride.chat.call.from === 'captain', 'rider poll sees the incoming call');
  r = await call('POST', `/calls/${c2.call.id}/end`, {}, P.token);
  ok(r.call.status === 'declined', 'rider declines');
  r = await call('GET', `/rides/${ride.id}/chat`, null, C.token);
  last = r.messages[r.messages.length - 1];
  ok(last.type === 'call' && last.call.status === 'declined' && last.mine, 'chat shows "Call declined"');

  // cancel before answer = missed call for the other side + push
  i = mark();
  const c3 = await call('POST', `/rides/${ride.id}/calls`, { offer: { type: 'offer', sdp: SDP('sendrecv') } }, P.token);
  r = await call('POST', `/calls/${c3.call.id}/end`, {}, P.token);
  ok(r.call.status === 'cancelled', 'rider hangs up before the captain answers');
  r = await call('GET', `/rides/${ride.id}/chat`, null, C.token);
  last = r.messages[r.messages.length - 1];
  ok(last.type === 'call' && last.call.status === 'missed' && !last.mine, 'captain sees "Missed call" in the chat');
  if (mock) { await wait(300); ok(pushes(i, tC, 'missedCall').length === 1, 'captain gets a missed-call push'); }
  r = await call('GET', '/captain/requests', null, C.token);
  ok(r.current.chat.unread.captain >= 1, 'missed call counts as unread');

  // ringing timeout (40 s) -> missed, settled by the next poll
  const c4 = await call('POST', `/rides/${ride.id}/calls`, { offer: { type: 'offer', sdp: SDP('sendrecv') } }, P.token);
  const old = new Date(Date.now() - 60000);
  await mongoose.connection.db.collection('calls').updateOne({ _id: new mongoose.Types.ObjectId(c4.call.id) }, { $set: { createdAt: old } });
  await Ride.updateOne({ _id: ride.id }, { $set: { 'liveCall.at': old } });
  r = await call('GET', '/captain/requests', null, C.token);
  ok(!r.current.chat.call, 'unanswered call disappears after 40 s');
  r = await call('GET', `/calls/${c4.call.id}`, null, P.token);
  ok(r.call.status === 'missed', 'unanswered call marked missed');
  r = await call('POST', `/calls/${c4.call.id}/ice`, { candidates: [{ candidate: 'candidate:9 1 udp 1 1.1.1.1 1 typ host' }] }, P.token);
  ok(r.ok === false, 'no ICE after the call ended');

  // ---- rate limit ----
  let codes = [];
  for (let k = 0; k < 21; k++) codes.push((await call('POST', `/rides/${ride.id}/chat`, { text: 'spam ' + k }, C.token)).status);
  ok(codes.includes(429) && codes.filter(x => x === 201).length <= 20, 'rate limit: about 20 messages a minute (' + codes.filter(x => x === 201).length + ' sent, then 429)');

  // ---- admin view ----
  r = await call('GET', `/admin/rides/${ride.id}/chat`);
  ok(r.status === 401, 'admin chat view needs admin login');
  if (process.env.ADMIN_PASSWORD) {
    const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
    r = await call('GET', `/admin/rides/${ride.id}/chat`, null, A);
    const rep = r.messages && r.messages.find(m => m.reports && m.reports.length);
    ok(r.ride && r.ride.id === ride.id && r.messages.length >= 15 && r.messages.some(m => m.type === 'photo' && m.media.url) && rep && rep.reports[0].reason === 'Rude language' && r.messages[0].senderName, `admin sees the whole chat (${r.messages && r.messages.length} messages) with the report`);
    ok(r.calls && r.calls.length === 4 && r.calls.map(c => c.status).sort().join() === 'cancelled,declined,ended,missed', 'admin sees the call log (' + (r.calls || []).map(c => c.status).join() + ')');
    ok(r.ride.chat && r.ride.chat.reports === 1, 'ride shows 1 chat report');
    r = await call('GET', '/admin/rides', null, A);
    const row = r.rides && r.rides.find(x => x.id === ride.id);
    ok(row && row.chat && row.chat.count >= 15, 'admin rides list carries the chat count');
  }

  // ---- after the trip: open for 1 hour, then read-only ----
  await call('POST', `/captain/rides/${ride.id}/status`, { status: 'arriving' }, C.token);
  await call('POST', `/captain/rides/${ride.id}/status`, { status: 'ontrip' }, C.token);
  await call('POST', `/captain/rides/${ride.id}/status`, { status: 'completed' }, C.token);
  r = await call('GET', `/rides/${ride.id}`, null, P.token);
  ok(r.ride.chat && r.ride.chat.status === 'open' && r.ride.chat.closesAt, 'completed ride: chat still open (lost items) until ' + (r.ride.chat && r.ride.chat.closesAt));
  r = await call('POST', `/rides/${ride.id}/chat`, { text: 'I left my phone charger in the car' }, P.token);
  ok(r.status === 201, 'rider can still message right after the trip');
  await Ride.updateOne({ _id: ride.id }, { $set: { 'times.completed': new Date(Date.now() - 61 * 60000) } });
  r = await call('POST', `/rides/${ride.id}/chat`, { text: 'hello?' }, P.token);
  ok(r.status === 403 && /closed/.test(r.error), 'after 1 hour: chat is read-only');
  r = await call('GET', `/rides/${ride.id}/chat`, null, P.token);
  ok(r.chat && r.chat.status === 'readonly' && r.messages.length > 10, 'read-only chat can still be read');
  r = await call('POST', `/rides/${ride.id}/calls`, { offer: { type: 'offer', sdp: SDP('sendrecv') } }, P.token);
  ok(r.status === 403, 'no in-app calls after the window');
  r = await call('POST', '/media', { kind: 'chatPhoto', data: jpeg(2000), rideId: ride.id }, P.token);
  ok(r.status === 403, 'no chat uploads after the window');
  r = await call('GET', '/rides/history', null, P.token);
  ok(r.rides.find(x => x.id === ride.id).chat.status === 'readonly', 'history row says read-only');

  // ---- captain leaves a ride: loses the chat, next captain starts fresh ----
  const r2 = (await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token)).ride;
  await call('POST', `/captain/rides/${r2.id}/accept`, null, C.token);
  await call('POST', `/rides/${r2.id}/chat`, { text: 'Please come to the back gate' }, P.token);
  await call('POST', `/rides/${r2.id}/cancel`, {}, C.token); // captain backs out -> ride searching again
  r = await call('GET', `/rides/${r2.id}/chat`, null, C.token);
  ok(r.status === 404, 'captain who left the ride can no longer open its chat');
  r = await call('GET', '/rides/active', null, P.token);
  ok(r.ride.status === 'searching' && r.ride.chat === undefined, 'ride back in the queue: chat reset');
  await call('POST', `/rides/${r2.id}/cancel`, {}, P.token);

  // ---- old apps: nothing they read changed ----
  r = await call('GET', `/rides/${ride.id}`, null, P.token);
  ok(r.ride.captain && r.ride.captain.name && r.ride.passenger && r.ride.passenger.name && r.ride.fare > 0 && typeof r.ride.chat === 'object', 'ride keeps every old field; chat is an extra field');

  if (mock) {
    await call('POST', '/push/unregister', { token: tP }, P.token);
    await call('POST', '/push/unregister', { token: tC }, C.token);
    const leak = JSON.stringify(mock.seen.slice(0)).match(/sdp|candidate|v=0/i);
    ok(!leak, 'pushes never carry call SDP / ICE');
    mock.srv.close();
  }
  await mongoose.disconnect();
};
