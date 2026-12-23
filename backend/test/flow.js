// End-to-end flow test: node test/flow.js [baseUrl]
const BASE = (process.argv[2] || process.env.API_URL || 'http://localhost:4000').replace(/\/$/, '') + '/api';
// Test harness only: when the machine is busy (APK builds in parallel) a kept-alive socket can be closed by the server
// just as undici reuses it ("other side closed"); retry those requests (nothing reached the server).
{ const realFetch = global.fetch; global.fetch = async (...a) => { for (let i = 0; ; i++) { try { return await realFetch(...a); } catch (e) { if (i >= 3 || !(e && e.cause && e.cause.code === 'UND_ERR_SOCKET')) throw e; await new Promise(r => setTimeout(r, 300)); } } }; }
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
async function call(method, path, body, token) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ...j };
}
async function login(phone, name) {
  const o = await call('POST', '/auth/request-otp', { phone });
  ok(o.ok && o.demoCode === '123456', `otp requested for ${phone}`);
  const bad = await call('POST', '/auth/verify-otp', { phone, code: '000000', name });
  ok(bad.status === 400, 'wrong otp rejected');
  const v = await call('POST', '/auth/verify-otp', { phone, code: o.demoCode, name });
  ok(!!v.token, `login ${name}`);
  return v;
}
const fakeJpeg = n => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 7), Buffer.from([0xff, 0xd9])]).toString('base64');
const KINDS = ['cnicFront', 'cnicBack', 'selfie', 'license', 'vehicleReg'];
async function kycFlow(C, sfx) {
  const vehicle = { type: 'car', model: 'Toyota Corolla', plate: 'GLT-1234', color: 'White' };
  const cnic = '71101' + sfx.padStart(7, '0') + '1';
  let r = await call('POST', '/captain/status', { online: true }, C.token);
  ok(r.status === 403 && r.kycStatus === 'not_submitted', 'unverified captain cannot go online');
  r = await call('POST', '/kyc/submit', { fullName: 'Test Captain', cnic, vehicle }, C.token);
  ok(r.status === 400 && Array.isArray(r.missing) && r.missing.length === 5, 'KYC submit without photos refused');
  r = await call('POST', '/kyc/image', { kind: 'selfie', data: Buffer.from('hello world').toString('base64') }, C.token);
  ok(r.status === 400, 'non-image upload refused');
  r = await call('POST', '/kyc/image', { kind: 'passport', data: fakeJpeg(100) }, C.token);
  ok(r.status === 400, 'unknown document type refused');
  r = await call('POST', '/kyc/image', { kind: 'selfie', data: fakeJpeg(2.7 * 1024 * 1024) }, C.token);
  ok(r.status === 413, 'oversized photo refused (' + r.status + ')');
  for (const kind of KINDS) {
    r = await call('POST', '/kyc/image', { kind, data: fakeJpeg(150 * 1024) }, C.token);
    if (!(r.ok && r.kind === kind)) ok(false, 'upload ' + kind + ' ' + JSON.stringify(r));
  }
  ok(true, 'uploaded 5 KYC photos (150 KB each)');
  r = await call('POST', '/kyc/submit', { fullName: 'Test Captain', cnic: '12345-678', vehicle }, C.token);
  ok(r.status === 400, 'invalid CNIC refused');
  r = await call('POST', '/kyc/submit', { fullName: 'Test Captain', cnic: cnic.slice(0, 5) + '-' + cnic.slice(5, 12) + '-' + cnic.slice(12), vehicle }, C.token);
  ok(r.user && r.user.kyc.status === 'pending' && r.kyc.cnic.length === 15, 'KYC submitted -> pending');
  r = await call('POST', '/captain/status', { online: true }, C.token);
  ok(r.status === 403 && r.kycStatus === 'pending', 'pending captain cannot go online');
  r = await call('POST', '/captain/rides/000000000000000000000000/accept', null, C.token);
  ok(r.status === 403, 'pending captain cannot accept rides');
  r = await call('POST', '/kyc/image', { kind: 'selfie', data: fakeJpeg(100) }, C.token);
  ok(r.status === 409, 'photos locked while under review');
  // admin side
  r = await call('GET', '/admin/kyc');
  ok(r.status === 401, 'admin KYC list requires auth');
  r = await fetch(BASE + `/admin/kyc/${C.user.id}/image/selfie`);
  ok(r.status === 401, 'admin KYC image requires auth');
  r = await call('GET', `/admin/kyc/${C.user.id}/image/selfie`, null, C.token);
  ok(r.status === 401, 'user token cannot read KYC images');
  if (!process.env.ADMIN_PASSWORD) { ok(false, 'ADMIN_PASSWORD env needed for admin KYC tests'); return; }
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  ok(!!A, 'admin login');
  r = await call('GET', '/admin/kyc?status=pending', null, A);
  ok(r.pending >= 1 && r.drivers.some(d => d.id === C.user.id && d.cnic && d.vehicle.plate === 'GLT-1234'), `admin sees pending KYC (count ${r.pending})`);
  const st = await call('GET', '/admin/stats', null, A);
  ok(st.kycPending >= 1, 'stats include kycPending');
  r = await call('GET', `/admin/kyc/${C.user.id}`, null, A);
  ok(r.driver && r.images.length === 5, 'admin KYC detail lists 5 photos');
  const img = await fetch(BASE + `/admin/kyc/${C.user.id}/image/cnicFront`, { headers: { Authorization: 'Bearer ' + A } });
  const bytes = Buffer.from(await img.arrayBuffer());
  ok(img.status === 200 && img.headers.get('content-type').startsWith('image/jpeg') && bytes[0] === 0xff && bytes.length > 150000, 'admin can view KYC photo');
  r = await call('POST', `/admin/kyc/${C.user.id}/reject`, { reason: '' }, A);
  ok(r.status === 400, 'reject needs a reason');
  r = await call('POST', `/admin/kyc/${C.user.id}/reject`, { reason: 'CNIC photo is blurry' }, A);
  ok(r.ok && r.driver.kycStatus === 'rejected', 'admin rejected with reason');
  r = await call('GET', '/kyc', null, C.token);
  ok(r.kyc && r.kyc.status === 'rejected' && r.kyc.reason === 'CNIC photo is blurry' && r.kyc.images.selfie, 'driver sees rejection reason');
  r = await call('POST', '/captain/status', { online: true }, C.token);
  ok(r.status === 403 && r.kycStatus === 'rejected', 'rejected captain cannot go online');
  r = await call('POST', '/kyc/image', { kind: 'cnicFront', data: fakeJpeg(1000) }, C.token);
  ok(r.ok, 'driver can replace a photo after rejection');
  r = await call('POST', '/kyc/submit', { fullName: 'Test Captain', cnic, vehicle }, C.token);
  ok(r.user && r.user.kyc.status === 'pending', 'resubmitted -> pending');
  r = await call('POST', `/admin/kyc/${C.user.id}/approve`, null, A);
  ok(r.ok && r.driver.kycStatus === 'approved', 'admin approved');
  r = await call('GET', '/admin/kyc?status=approved', null, A);
  ok(r.drivers.some(d => d.id === C.user.id), 'approved list shows driver');
}
async function commissionBefore(C) {
  let r = await call('GET', '/captain/commission', null, C.token);
  ok(r.commission && r.commission.owed === 0 && r.commission.payable === 0 && r.earnings.trips === 0 && r.unpaidRides.length === 0, 'new captain owes nothing (no flat monthly fee)');
  ok(r.payTo && r.payTo.easypaisaNumber && r.payTo.androidPackage === 'pk.com.telenor.phoenix' && r.safepay && r.safepay.enabled === false, 'Easypaisa pay-to details; Safepay hidden by default');
  r = await call('GET', '/captain/fee', null, C.token);
  ok(r.fee && r.fee.status === 'paid' && r.monthlyFeePkr === 0, 'legacy /captain/fee (app 2.1.4) shows nothing due');
  r = await call('POST', '/captain/commission/easypaisa', { tid: '12345678901' }, C.token);
  ok(r.status === 400, 'cannot submit a payment when nothing is owed');
  const me = await call('GET', '/me', null, C.token);
  ok(me.user && me.user.fee === undefined, '/me no longer carries a monthly fee');
}
async function commissionAfter(C, fare) {
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  const set = (await call('GET', '/admin/commission/settings', null, A)).settings;
  ok(set && typeof set.ratePct === 'number', `commission rate ${set && set.ratePct}%`);
  const expect = Math.round(fare * set.ratePct / 100);
  let r = await call('GET', '/captain/commission', null, C.token);
  ok(r.commission.owed === expect && r.commission.payable === expect && r.unpaidRides.length === 1 && r.unpaidRides[0].due === expect && r.earnings.gross === fare, `after 1 ride (fare ${fare}) captain owes Rs ${r.commission.owed} (expected ${expect})`);
  const earn = await call('GET', '/captain/earnings', null, C.token);
  ok(earn.all.commission === expect && earn.commissionRate === set.ratePct / 100, 'earnings commission matches');
  r = await call('POST', '/captain/commission/easypaisa', { tid: 'ab' }, C.token);
  ok(r.status === 400, 'bad TID refused');
  r = await call('POST', '/captain/commission/easypaisa', { tid: '99999999999', amount: expect + 50 }, C.token);
  ok(r.status === 400, 'amount above owed refused');
  r = await call('POST', '/captain/commission/safepay', {}, C.token);
  ok(r.status === 404, 'Safepay endpoint off when SAFEPAY_ENABLED is not set');
  const tid = 'T' + String(Date.now()).slice(-10);
  r = await call('POST', '/captain/commission/easypaisa', { tid }, C.token);
  ok(r.status === 201 && r.commission.pending === expect && r.commission.payable === 0 && r.commission.owed === expect && r.payments[0].status === 'pending', 'Easypaisa TID submitted -> pending, still owed until approved');
  r = await call('POST', '/captain/commission/easypaisa', { tid: tid + '1' }, C.token);
  ok(r.status === 400, 'second payment blocked while first is under review');
  r = await call('GET', '/admin/commission/payments');
  ok(r.status === 401, 'admin payments list requires auth');
  r = await call('GET', '/admin/commission/payments?status=pending', null, A);
  const mine = r.payments && r.payments.find(p => p.tid === tid);
  ok(mine && mine.captain && mine.captain.id === C.user.id && mine.amount === expect, 'admin sees pending payment');
  const st = await call('GET', '/admin/stats', null, A);
  ok(st.paymentsPending >= 1 && typeof st.commissionOwedPkr === 'number' && st.feesDue === undefined, 'stats: pending payments + commission owed, no feesDue');
  r = await call('POST', `/admin/commission/payments/${mine.id}/reject`, { reason: '' }, A);
  ok(r.status === 400, 'reject needs a reason');
  r = await call('POST', `/admin/commission/payments/${mine.id}/reject`, { reason: 'TID not found in Easypaisa' }, A);
  ok(r.ok && r.payment.status === 'rejected', 'admin rejected payment');
  r = await call('GET', '/captain/commission', null, C.token);
  ok(r.commission.owed === expect && r.commission.payable === expect && r.payments[0].status === 'rejected' && r.payments[0].reason === 'TID not found in Easypaisa', 'captain sees rejection reason, owes again');
  r = await call('POST', '/captain/commission/easypaisa', { tid }, C.token);
  ok(r.status === 201, 'same TID can be resubmitted after rejection');
  r = await call('POST', '/captain/commission/easypaisa', { tid }, C.token);
  ok(r.status === 400 || r.status === 409, 'duplicate pending TID refused');
  const pid = (await call('GET', '/admin/commission/payments?status=pending', null, A)).payments.find(p => p.tid === tid).id;
  r = await call('POST', `/admin/commission/payments/${pid}/approve`, null, A);
  ok(r.ok && r.payment.status === 'approved' && r.captainOwed === 0, 'admin approved -> captain owes 0');
  r = await call('POST', `/admin/commission/payments/${pid}/approve`, null, A);
  ok(r.status === 400, 'cannot approve twice');
  r = await call('GET', '/captain/commission', null, C.token);
  ok(r.commission.owed === 0 && r.commission.paid === expect && r.unpaidRides.length === 0 && r.payments[0].status === 'approved', 'captain sees Nothing due + approved payment');
  r = await call('GET', '/admin/commission/overview', null, A);
  const row = r.captains && r.captains.find(x => String(x.id) === C.user.id);
  ok(row && row.owed === 0 && row.paid === expect && row.trips === 1, 'admin overview per captain');
  r = await call('PUT', '/admin/commission/settings', { ratePct: 80 }, A);
  ok(r.status === 400, 'commission above 50% refused');
  r = await call('PUT', '/admin/commission/settings', { easypaisaNumber: '123' }, A);
  ok(r.status === 400, 'bad Easypaisa number refused');
}
(async () => {
  const h = await call('GET', '/health'); ok(h.db === 'up', 'health db up');
  const sfx = String(Date.now()).slice(-7);
  const P = await login('0300' + sfx, 'Test Passenger');
  const C = await login('0311' + sfx, 'Test Captain');
  // 19 Dec 2026 multi offers: the older suites count money with only the Weekly challenge running (daily / welcome
  // bonuses would change their totals). test/offers.js turns the default offers back on and checks them.
  if (process.env.ADMIN_PASSWORD) {
    // own X-Forwarded-For: admin login allows 10 per 15 min per IP, the other suites need theirs
    const A0 = (await (await fetch(BASE + '/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.72.0.1' }, body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }) })).json()).token;
    await call('PUT', '/admin/rewards/settings', { captainOffers: [{ id: 'weekly', name: 'Weekly challenge', nameUr: 'Hafta-war challenge', days: 7, tiers: [{ rides: 10, bonus: 200 }, { rides: 20, bonus: 300 }, { rides: 30, bonus: 500 }] }] }, A0);
  }
  const pickup = { name: 'Yadgar Chowk', lat: 35.2975, lng: 75.6335 };
  const drop = { name: 'Skardu Airport', lat: 35.3355, lng: 75.5361 };
  const est = await call('POST', '/fare/estimate', { pickup, drop });
  ok(est.options && est.options.length === 3 && est.distanceKm > 5, `estimate ${est.distanceKm} km via ${est.source}: ` + (est.options || []).map(o => o.type + '=' + o.fare).join(', '));
  const reg = await call('POST', '/me/captain', { vehicle: { type: 'car', model: 'Toyota Corolla', plate: 'GLT-1234', color: 'White' } }, C.token);
  ok(reg.user && reg.user.isCaptain && reg.user.kyc.status === 'not_submitted', 'captain registered (legacy endpoint), KYC not_submitted');
  await kycFlow(C, sfx);
  await commissionBefore(C);
  const on = await call('POST', '/captain/status', { online: true, location: { lat: 35.30, lng: 75.62 } }, C.token);
  ok(on.user && on.user.online, 'approved captain can go online');
  const ride = await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token);
  ok(ride.status === 201 && ride.ride.status === 'searching', 'ride requested, fare ' + (ride.ride && ride.ride.fare));
  const dup = await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token);
  ok(dup.status === 409, 'second active ride blocked');
  const reqs = await call('GET', '/captain/requests', null, C.token);
  ok(reqs.requests && reqs.requests.some(r => r.id === ride.ride.id), 'captain sees request');
  const acc = await call('POST', `/captain/rides/${ride.ride.id}/accept`, null, C.token);
  ok(acc.ride && acc.ride.status === 'accepted', 'captain accepted');
  const act = await call('GET', '/rides/active', null, P.token);
  ok(act.ride && act.ride.captain && act.ride.captain.vehicle.plate === 'GLT-1234', 'passenger sees captain details');
  for (const s of ['arriving', 'ontrip', 'completed']) {
    const u = await call('POST', `/captain/rides/${ride.ride.id}/status`, { status: s }, C.token);
    ok(u.ride && u.ride.status === s, 'status -> ' + s);
  }
  const rate = await call('POST', `/rides/${ride.ride.id}/rate`, { stars: 5, comment: 'Great' }, P.token);
  ok(rate.ride && rate.ride.rating === 5, 'rated 5 stars');
  const hist = await call('GET', '/rides/history', null, P.token);
  ok(hist.rides && hist.rides[0].status === 'completed', 'history shows completed ride');
  const earn = await call('GET', '/captain/earnings', null, C.token);
  ok(earn.today && earn.today.trips >= 1, `earnings today gross ${earn.today && earn.today.gross}`);
  if (process.env.ADMIN_PASSWORD) await commissionAfter(C, ride.ride.fare);
  // v2.2 Phase 2: rider payments, auto-deduction, payouts, overdue block, owner Earnings (test/phase2.js)
  if (process.env.ADMIN_PASSWORD) await require('./phase2')({ call, ok, BASE, P, C, pickup, drop });
  // v2.2 Phase 3: push notifications (test/phase3.js, Expo push API mocked)
  await require('./phase3')({ call, ok, BASE, P, C, pickup, drop });
  // v2.3 Phase 2: profile photos, media storage, emergency contact, stats, account deletion (test/v23p2.js)
  await require('./v23p2')({ call, ok, BASE, P, C });
  // v2.3 Phase 3: live captain tracking, ETA, nearby cars, location privacy (test/v23p3.js)
  await require('./v23p3')({ call, ok, P, C, pickup, drop });
  // v2.3 Phase 4: in-ride chat, ticks, typing, attachments, push, report, in-app call signalling, admin view (test/v23p4.js)
  await require('./v23p4')({ call, ok, BASE, P, C, pickup, drop });
  // v2.3 Phase 5: rewards (welcome offer, captain challenge, ledger, payouts, admin config + report) (test/v23p5.js)
  await require('./v23p5')({ ok, BASE, P, C, pickup, drop });
  // 19 Dec 2026 fix: captain challenge window per captain (own 7-day cycles from approval), migration, old apps (test/capwindow.js)
  if (process.env.ADMIN_PASSWORD) await require('./capwindow')({ ok, BASE, P, C, pickup, drop });
  // 19 Dec 2026: several captain offers at once (daily / weekly / new-captain welcome / admin-made), rollover, no double pay (test/offers.js)
  if (process.env.ADMIN_PASSWORD) await require('./offers')({ ok, BASE, P, C, pickup, drop });
  // Dec 2026: captain rates the rider (stars, tags, skip), rider average on requests / profile / admin (test/riderRate.js)
  await require('./riderRate')({ call, ok, P, C, pickup, drop });
  // app version (update check)
  const ver = await call('GET', '/app/version');
  ok(ver.latestVersion && ver.versionCode >= 2 && /^https:\/\//.test(ver.apkUrl) && Array.isArray(ver.notes), `app version ${ver.latestVersion} (code ${ver.versionCode})`);
  // Manual transfer "Pay online" (2026-12-16): receiving accounts, TID + screenshot, admin verify / reject, ledger (test/manualpay.js)
  if (process.env.ADMIN_PASSWORD) await require('./manualpay')({ ok, BASE, P, C, pickup, drop });
  // OTA 2026-12-17: waiting charge, "5 more min", search auto-cancel, ride-start OTP, old-app compatibility (test/waitotp.js)
  if (process.env.ADMIN_PASSWORD) await require('./waitotp')({ ok, BASE, P, C, pickup, drop });
  // 18 Dec 2026: demand pricing (surge) + quiet-time discount + old-app compatibility (test/surge.js)
  if (process.env.ADMIN_PASSWORD) await require('./surge')({ ok, BASE, P, C, pickup, drop });
  // 20 Dec 2026: Offer your fare (rider-chosen price, captain counters, raise / accept / decline, money, old apps) (test/offerfare.js)
  if (process.env.ADMIN_PASSWORD) await require('./offerfare')({ ok, BASE, P, C, pickup, drop });
  // 21 Dec 2026: Scheduled rides (book for later, dispatch, cancel, limits, old apps) (test/scheduled.js)
  if (process.env.ADMIN_PASSWORD) await require('./scheduled')({ ok, BASE, P, C, pickup, drop });
  // 22 Dec 2026: Saved places (Home / Work) + recent destinations + captain toward-home (test/places.js)
  if (process.env.ADMIN_PASSWORD) await require('./places')({ ok, BASE, P, C, pickup, drop });
  // 23 Dec 2026: Add a stop (multi-stop rides, fare on the full route + fee, captain apps with / without the feature) (test/stops.js)
  if (process.env.ADMIN_PASSWORD) await require('./stops')({ ok, BASE, P, C, pickup, drop });
  // 24 Dec 2026: Share trip link + safety check-in (private link, revoke / expiry, check-in ok / help / no reply, admin alerts, old apps) (test/share.js)
  if (process.env.ADMIN_PASSWORD) await require('./share')({ ok, BASE, P, C, pickup, drop });
  // 19 Dec 2026: CNIC half-auto verification (OCR auto-fill, expired / duplicate / under-18, face match, admin guard) (test/cnic.js)
  if (process.env.ADMIN_PASSWORD) await require('./cnic')({ ok, BASE });
  // 19 Dec 2026: Captain background location heartbeat, map freshness, stop-signal, stale sweep (test/bgloc.js)
  if (process.env.ADMIN_PASSWORD) await require('./bgloc')({ ok, BASE, P, C });
  // Google sign-in: a fake token must be rejected
  const gBad = await call('POST', '/auth/google', { idToken: 'not-a-real-token' });
  ok(gBad.status === 401, 'invalid Google ID token rejected');
  if (process.env.GOOGLE_TEST_MODE === 'true') {
    const gsub = 'g' + sfx, gmail = `t${sfx}@example.com`;
    const tok = `test:${gsub}:${gmail}:Google Tester`;
    const g1 = await call('POST', '/auth/google', { idToken: tok });
    ok(g1.needProfile && g1.email === gmail && g1.name === 'Google Tester', 'new Google user asked for phone');
    const gDup = await call('POST', '/auth/google', { idToken: tok, phone: P.user.phone, name: 'Google Tester' });
    ok(gDup.status === 409, 'Google signup with an already-registered phone refused');
    const g2 = await call('POST', '/auth/google', { idToken: tok, phone: '0345' + sfx, name: 'Google Tester' });
    ok(g2.token && g2.user && g2.user.email === gmail && g2.user.google, 'Google account created');
    const g3 = await call('POST', '/auth/google', { idToken: tok });
    ok(g3.token && g3.user && g3.user.id === g2.user.id, 'returning Google user logs straight in');
    const gme = await call('GET', '/me', null, g3.token);
    ok(gme.user && gme.user.phone === '0345' + sfx, 'Google JWT works on /me');
  } else console.log('SKIP google account flow (GOOGLE_TEST_MODE not enabled on this server)');
  // per-number OTP limit: login() used 1 send for P; allow up to 3 per 10 min
  const lim = '0333' + sfx;
  const sends = [];
  // Own client address for this check, so the per-IP limiter (8 per 10 min, shared by every login earlier in this run)
  // can't answer 429 first and only the per-number limit is tested.
  const xff = { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.77.' + (Number(sfx) % 250) + '.9' };
  for (let i = 0; i < 4; i++) sends.push((await fetch(BASE + '/auth/request-otp', { method: 'POST', headers: xff, body: JSON.stringify({ phone: lim }) })).status);
  ok(sends.slice(0, 3).every(x => x === 200) && sends[3] === 429, 'OTP limited to 3 sends per number per 10 min (' + sends.join(',') + ')');
  await require('./reviewer')(BASE, ok, sfx); // store reviewer login (REVIEWER_LOGIN)
  // cancel flow
  const r2 = await call('POST', '/rides', { pickup: drop, drop: pickup, vehicleType: 'bike' }, P.token);
  const cx = await call('POST', `/rides/${r2.ride.id}/cancel`, { reason: 'test' }, P.token);
  ok(cx.ride && cx.ride.status === 'cancelled', 'passenger cancel works');
  await call('POST', '/captain/status', { online: false }, C.token);
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
