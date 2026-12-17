// OTA 2026-12-17 end-to-end checks: waiting charge (5 free min, Rs 5/min, into fare + commission), "Please give me 5 min"
// (captain Yes / No -> 10 free min), search auto-cancel after 15 min (no fee), ride-start OTP (rider sees the code, captain
// must type it, wrong codes counted + lock), admin config, and BACKWARD COMPATIBILITY: old rider apps (no X-SR-Features
// waitotp) and old Captain apps never get a waiting charge or an OTP. Called from flow.js. Times are moved back in the
// test database with mongoose (like test/v23p4.js) instead of waiting real minutes.
const mongoose = require('mongoose');
const { startExpoMock } = require('./phase3');

module.exports = async function waitotp({ ok, BASE, P, C, pickup, drop }) {
  const call = async (method, path, body, token, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  };
  const NEW = { 'X-SR-Features': 'chat,call,manualpay,waitotp' };   // Rider 2.3.2 / Captain 1.1.2 with this OTA
  const MID = { 'X-SR-Features': 'chat,call,rewards,manualpay' };   // same apps before it
  if (!process.env.ADMIN_PASSWORD || !process.env.MONGO_URI) { ok(false, 'ADMIN_PASSWORD + MONGO_URI needed for wait / OTP tests'); return; }
  await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB || 'skarduride' });
  const rides = mongoose.connection.db.collection('rides');
  const oid = id => new mongoose.Types.ObjectId(String(id));
  const back = (id, set) => rides.updateOne({ _id: oid(id) }, { $set: set });
  const ago = min => new Date(Date.now() - min * 60e3);
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  const port = Number(process.env.EXPO_PUSH_MOCK_PORT || 0);
  const mock = port ? await startExpoMock(port) : null;
  const sfx = P.user.phone.slice(-7);
  const tR = `ExponentPushToken[WOrider${sfx}]`, tC = `ExponentPushToken[WOcapt${sfx}]`;
  const kindsTo = (i, to) => (mock ? mock.seen.slice(i).filter(m => m.to === to) : []);
  const mark = () => (mock ? mock.seen.length : 0);
  await call('POST', '/captain/status', { online: true, location: { lat: 35.30, lng: 75.62 } }, C.token);
  { // start from a clean commission slate so the overdue block can never stop these rides
    const cm = await call('GET', '/captain/commission', null, C.token);
    if (cm.commission && cm.commission.payable > 0) {
      const tid = 'WC' + String(Date.now()).slice(-10);
      await call('POST', '/captain/commission/easypaisa', { tid }, C.token);
      const p = ((await call('GET', '/admin/commission/payments?status=pending', null, A)).payments || []).find(x => x.tid === tid);
      if (p) await call('POST', `/admin/commission/payments/${p.id}/approve`, null, A);
    }
  }
  const book = (R, h, body = {}) => call('POST', '/rides', { pickup, drop, vehicleType: 'car', ...body }, R.token, h);
  const accept = (id, h) => call('POST', `/captain/rides/${id}/accept`, null, C.token, h);
  const status = (id, s, h, otp) => call('POST', `/captain/rides/${id}/status`, { status: s, ...(otp !== undefined ? { otp } : {}) }, C.token, h);
  const riderView = async (R, h) => (await call('GET', '/rides/active', null, R.token, h)).ride;

  // ---- admin config ----
  let r = await call('GET', '/admin/ride-rules');
  ok(r.status === 401, 'ride rules need admin');
  r = await call('PUT', '/admin/ride-rules', { freeWaitMin: 1 }, C.token);
  ok(r.status === 401, 'captain cannot edit ride rules');
  r = await call('PUT', '/admin/ride-rules', { waitEnabled: true, freeWaitMin: 5, extendedFreeWaitMin: 10, waitRatePkr: 5, waitMaxPkr: 0, searchTimeoutMin: 15, otpEnabled: true, otpMaxAttempts: 5 }, A);
  ok(r.settings && r.settings.freeWaitMin === 5 && r.settings.waitRatePkr === 5 && r.settings.extendedFreeWaitMin === 10 && r.settings.searchTimeoutMin === 15 && r.settings.otpEnabled === true,
    'defaults: 5 free min, Rs 5/min, 10 min after "5 more", 15 min search, OTP on');
  r = await call('PUT', '/admin/ride-rules', { searchTimeoutMin: 1 }, A);
  ok(r.status === 400, 'search timeout below 3 min refused');
  r = await call('PUT', '/admin/ride-rules', { freeWaitMin: 12 }, A);
  ok(r.status === 400, 'free minutes above "5 more" minutes refused');
  r = await call('PUT', '/admin/ride-rules', { waitRatePkr: 500 }, A);
  ok(r.status === 400, 'waiting rate above Rs 100/min refused');
  r = await call('GET', '/admin/ride-rules', null, A);
  ok(r.settings && r.defaults && r.defaults.waitRatePkr === 5, 'admin reads rules + defaults');

  // ---- A: new rider app + new Captain app, cash: OTP, "5 more min" (Yes), waiting charge into fare + commission ----
  // The flow's rider P plays both a new app (NEW header) and an old one (no header): no extra logins, so this file
  // never adds to the per-IP OTP limit the later "3 sends per number" check depends on.
  const R1 = P;
  const active = await call('GET', '/rides/active', null, P.token);
  if (active.ride) await call('POST', `/rides/${active.ride.id}/cancel`, {}, P.token);
  if (mock) {
    await call('POST', '/push/register', { token: tR, app: 'customer', lang: 'en' }, R1.token);
    await call('POST', '/push/register', { token: tC, app: 'captain', lang: 'en' }, C.token);
  }
  r = await book(R1, NEW);
  let ride = r.ride;
  ok(ride && ride.status === 'searching' && ride.searchTimeoutMin === 15 && Math.abs(Date.parse(ride.searchExpiresAt) - Date.parse(ride.createdAt) - 15 * 60e3) < 2000,
    'searching ride shows when it auto-cancels (15 min)');
  const baseFare = ride.fare;
  r = await accept(ride.id, NEW);
  ok(r.ride && r.ride.status === 'accepted' && r.ride.startOtp && r.ride.startOtp.required && r.ride.startOtp.code === undefined && r.ride.startOtp.attemptsLeft === 5,
    'captain: ride code required, captain never sees the code (5 tries)');
  let rv = await riderView(R1, NEW);
  const code = rv && rv.startOtp && rv.startOtp.code;
  ok(/^\d{4}$/.test(code || ''), 'rider sees the 4-digit ride code');
  ok(rv.waiting && rv.waiting.phase === 'enroute' && rv.waiting.freeMin === 5 && rv.waiting.ratePkr === 5 && rv.waiting.canAskMore === true, 'rider sees waiting terms (5 free min, Rs 5/min) + can ask for 5 more');
  let cv = (await call('GET', '/captain/requests', null, C.token, NEW)).current;
  ok(cv && cv.id === ride.id && cv.startOtp && cv.startOtp.code === undefined && cv.waiting && cv.waiting.canAskMore === false, 'captain poll: no code, no "ask more" button');
  const hist = (await call('GET', '/rides/history?as=captain', null, C.token, NEW)).rides.find(x => x.id === ride.id);
  ok(hist && (!hist.startOtp || hist.startOtp.code === undefined), 'captain history never carries the code');
  const adminRow = (await call('GET', '/admin/rides', null, A)).rides.find(x => x.id === ride.id);
  ok(adminRow && adminRow.startOtp && adminRow.startOtp.code === undefined, 'admin list shows OTP required, not the code');
  r = await call('POST', `/captain/rides/${ride.id}/wait-more`, { accept: true }, C.token, NEW);
  ok(r.status === 409, 'captain cannot answer before the rider asks');
  let m0 = mark();
  r = await call('POST', `/rides/${ride.id}/wait-more`, {}, R1.token, NEW);
  ok(r.ride && r.ride.waiting.extend === 'pending' && r.ride.waiting.canAskMore === false, 'rider asked "Please give me 5 min" -> pending');
  if (mock) ok(kindsTo(m0, tC).some(m => m.data.kind === 'waitMoreAsk' && /5 more min/.test(m.title)), 'captain got the "5 more min" push');
  r = await call('POST', `/rides/${ride.id}/wait-more`, {}, R1.token, NEW);
  ok(r.status === 409, 'rider can ask only once');
  r = await call('POST', `/rides/${ride.id}/wait-more`, {}, C.token, NEW);
  ok(r.status === 404, 'captain cannot use the rider endpoint');
  r = await call('POST', `/captain/rides/${ride.id}/wait-more`, { accept: 'yes' }, C.token, NEW);
  ok(r.status === 400, 'answer must be yes/no');
  m0 = mark();
  r = await call('POST', `/captain/rides/${ride.id}/wait-more`, { accept: true }, C.token, NEW);
  ok(r.ride && r.ride.waiting.extend === 'accepted' && r.ride.waiting.freeMin === 10, 'captain said Yes -> 10 min free waiting');
  if (mock) ok(kindsTo(m0, tR).some(m => m.data.kind === 'waitMoreYes'), 'rider got "captain will wait" push');
  r = await call('POST', `/captain/rides/${ride.id}/wait-more`, { accept: false }, C.token, NEW);
  ok(r.status === 409, 'answer only once');
  m0 = mark();
  r = await status(ride.id, 'arriving', NEW);
  ok(r.ride && r.ride.status === 'arriving' && r.ride.waiting.phase === 'free' && r.ride.waiting.charge === 0, 'captain arrived: free waiting running');
  if (mock) ok(kindsTo(m0, tR).some(m => m.data.kind === 'rideArrivingWait' && m.body.includes(code) && /10 min free/.test(m.body)), 'rider push "captain arrived" carries the ride code + free minutes');
  await back(ride.id, { 'times.arriving': ago(13.2) });
  rv = await riderView(R1, NEW);
  ok(rv.waiting.phase === 'charging' && rv.waiting.chargeableMin === 3 && rv.waiting.charge === 15 && rv.fare === baseFare, `13 min waited, 10 free: live charge Rs 15 shown (fare not changed until start)`);
  cv = (await call('GET', '/captain/requests', null, C.token, NEW)).current;
  ok(cv.waiting.charge === 15 && Date.parse(cv.waiting.arrivedAt) > 0 && cv.serverTime, 'captain sees the same live waiting charge + timer base');
  r = await status(ride.id, 'ontrip', NEW);
  ok(r.status === 400 && r.needOtp, 'start without the ride code refused');
  r = await status(ride.id, 'ontrip', NEW, code === '0000' ? '1111' : '0000');
  ok(r.status === 400 && r.error === 'Wrong ride code' && r.attemptsLeft === 4, 'wrong ride code refused (4 tries left)');
  r = await status(ride.id, 'ontrip', NEW, code);
  ok(r.ride && r.ride.status === 'ontrip' && r.ride.waitCharge === 15 && r.ride.fareBase === baseFare && r.ride.fare === baseFare + 15 && r.ride.startOtp.verified === true,
    `right code starts the trip; Rs 15 waiting added: fare Rs ${baseFare} -> Rs ${r.ride && r.ride.fare}`);
  r = await status(ride.id, 'completed', NEW);
  const set = (await call('GET', '/admin/commission/settings', null, A)).settings;
  ok(r.ride && r.ride.status === 'completed' && r.ride.fare === baseFare + 15 && r.ride.commission === Math.round((baseFare + 15) * set.ratePct / 100),
    `commission taken on the fare incl. waiting (Rs ${r.ride && r.ride.commission})`);
  ok(r.ride.waiting.phase === 'done' && r.ride.waiting.charge === 15 && r.ride.waiting.minutes === 3, 'receipt: waiting 3 min, Rs 15');
  const h1 = (await call('GET', '/rides/history', null, R1.token, NEW)).rides.find(x => x.id === ride.id);
  ok(h1 && h1.waitCharge === 15 && h1.fareBase === baseFare && h1.fare === baseFare + 15 && !h1.startOtp.code, 'rider history / receipt: base fare + waiting charge, no code after start');
  const h1old = (await call('GET', '/rides/history', null, R1.token)).rides.find(x => x.id === ride.id);
  ok(h1old && h1old.fare === baseFare + 15, 'same rider on an old app still sees the amount actually paid');

  // ---- B: new rider + OLD Captain app (no waitotp): no OTP, no waiting charge ----
  r = await book(R1, NEW); ride = r.ride;
  r = await accept(ride.id, MID);
  ok(r.ride && !r.ride.startOtp && !r.ride.waiting, 'old Captain app: no ride code, no waiting terms');
  rv = await riderView(R1, NEW);
  ok(rv && !rv.startOtp && !rv.waiting, 'rider with an old-app captain sees no code / no timer');
  r = await call('POST', `/rides/${ride.id}/wait-more`, {}, R1.token, NEW);
  ok(r.status === 400, '"5 more min" not offered when the captain app cannot answer');
  await status(ride.id, 'arriving', MID);
  await back(ride.id, { 'times.arriving': ago(30) });
  r = await status(ride.id, 'ontrip', MID);
  ok(r.ride && r.ride.status === 'ontrip' && r.ride.fare === ride.fare && !r.ride.waitCharge, 'old Captain app starts without a code; 30 min wait not charged');
  await status(ride.id, 'completed', MID);

  // ---- C: OLD rider app (no header at all) + new Captain app ----
  const R2 = P; // same rider, old app (sends no X-SR-Features)
  r = await book(R2, {}); ride = r.ride;
  ok(ride && ride.searchExpiresAt, 'old rider app booking works (extra fields ignored)');
  r = await accept(ride.id, NEW);
  ok(r.ride && !r.ride.startOtp && !r.ride.waiting, 'old rider app: captain gets no code / no waiting charge');
  await status(ride.id, 'arriving', NEW);
  await back(ride.id, { 'times.arriving': ago(25) });
  r = await status(ride.id, 'ontrip', NEW);
  ok(r.ride && r.ride.status === 'ontrip' && r.ride.fare === ride.fare && !r.ride.waitCharge, 'old rider app: trip starts without code, no waiting charge');
  r = await status(ride.id, 'completed', NEW);
  ok(r.ride && r.ride.fare === ride.fare, 'old rider app: fare unchanged at completion');
  const v2 = await call('GET', '/rides/active', null, R2.token);
  ok(v2.ride === null, 'old rider app poll unchanged');

  // ---- D: "No" answer, OTP lock, captain leaves the ride -> fresh code, admin OTP off ----
  r = await book(R1, NEW); ride = r.ride;
  await accept(ride.id, NEW);
  const code1 = (await riderView(R1, NEW)).startOtp.code;
  await call('POST', `/rides/${ride.id}/wait-more`, {}, R1.token, NEW);
  m0 = mark();
  r = await call('POST', `/captain/rides/${ride.id}/wait-more`, { accept: false }, C.token, NEW);
  ok(r.ride && r.ride.waiting.extend === 'declined' && r.ride.waiting.freeMin === 5, 'captain said No -> free waiting stays 5 min');
  if (mock) ok(kindsTo(m0, tR).some(m => m.data.kind === 'waitMoreNo'), 'rider got "captain can\'t wait longer" push');
  const wrong = code1 === '9999' ? '1234' : '9999';
  let last;
  for (let i = 0; i < 5; i++) last = await status(ride.id, 'ontrip', NEW, wrong);
  ok(last.status === 429 && last.lockedUntil, '5 wrong codes -> locked');
  r = await status(ride.id, 'ontrip', NEW, code1);
  ok(r.status === 429 && /Try again in/.test(r.error), 'even the right code waits out the lock');
  cv = (await call('GET', '/captain/requests', null, C.token, NEW)).current;
  ok(cv.startOtp.lockedUntil, 'captain app sees the lock');
  r = await call('POST', `/rides/${ride.id}/cancel`, {}, C.token, NEW); // captain leaves: ride goes back to searching
  ok(r.ride && r.ride.status === 'searching' && !r.ride.startOtp && !r.ride.waiting, 'captain left: code + waiting terms cleared');
  await accept(ride.id, NEW);
  const code2 = (await riderView(R1, NEW)).startOtp;
  ok(code2 && /^\d{4}$/.test(code2.code) && !(await rides.findOne({ _id: oid(ride.id) })).startOtp.lockedUntil, 'next acceptance: fresh code, no lock');
  r = await status(ride.id, 'ontrip', {}); // a captain app that lost the OTA (rolled back) is never blocked
  ok(r.ride && r.ride.status === 'ontrip', 'start from an app without waitotp (rolled-back OTA) is not blocked');
  await status(ride.id, 'completed', NEW);
  r = await call('PUT', '/admin/ride-rules', { otpEnabled: false }, A);
  ok(r.settings && r.settings.otpEnabled === false, 'admin switched OTP off');
  r = await book(R1, NEW); ride = r.ride;
  r = await accept(ride.id, NEW);
  ok(r.ride && !r.ride.startOtp && r.ride.waiting, 'OTP off: no code (waiting charge still on)');
  r = await status(ride.id, 'ontrip', NEW);
  ok(r.ride && r.ride.status === 'ontrip' && !r.ride.waitCharge, 'OTP off: trip starts directly (captain never "arrived": no wait)');
  await status(ride.id, 'completed', NEW);
  await call('PUT', '/admin/ride-rules', { otpEnabled: true }, A);

  // ---- E: rider already paid online before the trip: waiting not added (amount can't grow) ----
  r = await book(R1, NEW, { paymentMethod: 'manual' }); ride = r.ride;
  if (ride && ride.payment && ride.payment.method === 'manual') {
    await accept(ride.id, NEW);
    const c3 = (await riderView(R1, NEW)).startOtp.code;
    r = await call('POST', `/rides/${ride.id}/pay/manual`, { channel: 'bank', tid: 'WO' + String(Date.now()).slice(-10) }, R1.token, NEW);
    ok(r.status === 201 && r.ride.payment.status === 'pending', 'rider paid by transfer before the trip (pending)');
    await status(ride.id, 'arriving', NEW);
    await back(ride.id, { 'times.arriving': ago(9.5) });
    r = await status(ride.id, 'ontrip', NEW, c3);
    ok(r.ride && r.ride.status === 'ontrip' && !r.ride.waitCharge && r.ride.fare === ride.fare && r.ride.waiting.waived === 'prepaid', 'prepaid ride: waiting not charged (waived)');
    await status(ride.id, 'completed', NEW);
  } else ok(false, 'manual transfer booking for prepaid test: ' + JSON.stringify(r).slice(0, 200));

  // ---- F: search auto-cancel after 15 min, no fee ----
  r = await book(R1, NEW); ride = r.ride;
  await back(ride.id, { createdAt: ago(14) });
  ok((await riderView(R1, NEW)).status === 'searching', '14 min: still searching');
  await back(ride.id, { createdAt: ago(16) });
  let reqs = await call('GET', '/captain/requests', null, C.token, NEW);
  ok(!(reqs.requests || []).some(x => x.id === ride.id), 'captains no longer see a 16-min-old request');
  r = await call('POST', `/captain/rides/${ride.id}/accept`, null, C.token, NEW);
  m0 = mark();
  const act = await call('GET', '/rides/active', null, R1.token, NEW);
  ok((r.status === 409 || (r.ride && r.ride.status === 'cancelled')) && act.expired && act.ride.status === 'cancelled' && act.ride.cancelledBy === 'system' && act.ride.cancelReason === 'No captain found',
    'after 15 min the server cancels it (system, "No captain found")');
  const one = await call('GET', `/rides/${ride.id}`, null, R1.token, NEW);
  ok(one.ride && one.ride.status === 'cancelled' && !one.ride.commission && !one.ride.waitCharge, 'no fee on an auto-cancelled ride');
  r = await book(R1, NEW);
  ok(r.status === 201, 'rider can book again right away');
  // an expired search blocks nothing: booking again while an old one is stale cancels the stale one first
  await back(r.ride.id, { createdAt: ago(20) });
  const again = await book(R1, NEW);
  ok(again.status === 201 && (await rides.findOne({ _id: oid(r.ride.id) })).status === 'cancelled', 'stale search auto-cancelled on the next booking');
  await call('POST', `/rides/${again.ride.id}/cancel`, {}, R1.token, NEW);
  // admin timeout setting is used
  await call('PUT', '/admin/ride-rules', { searchTimeoutMin: 20 }, A);
  r = await book(R1, NEW); ride = r.ride;
  ok(ride.searchTimeoutMin === 20, 'admin timeout 20 min shows on the ride');
  await back(ride.id, { createdAt: ago(17) });
  ok((await riderView(R1, NEW)).status === 'searching', '17 min with a 20 min timeout: still searching');
  await call('POST', `/rides/${ride.id}/cancel`, {}, R1.token, NEW);
  // old rider app: expiry message path unchanged ({ expired: true })
  r = await book(R2, {}); await back(r.ride.id, { createdAt: ago(21) });
  const oldAct = await call('GET', '/rides/active', null, R2.token);
  ok(oldAct.expired === true && oldAct.ride.status === 'cancelled', 'old rider app: auto-cancel reply unchanged');

  // leave the test database on the defaults
  r = await call('PUT', '/admin/ride-rules', { waitEnabled: true, freeWaitMin: 5, extendedFreeWaitMin: 10, waitRatePkr: 5, waitMaxPkr: 0, searchTimeoutMin: 15, otpEnabled: true, otpMaxAttempts: 5 }, A);
  ok(r.settings && r.settings.searchTimeoutMin === 15, 'ride rules reset to defaults');
  if (mock) { await call('POST', '/push/unregister', { token: tC }, C.token); await call('POST', '/push/unregister', { token: tR }, R1.token); mock.srv.close(); }
  await mongoose.disconnect();
};
