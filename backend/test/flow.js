// End-to-end flow test: node test/flow.js [baseUrl]
const BASE = (process.argv[2] || process.env.API_URL || 'http://localhost:4000').replace(/\/$/, '') + '/api';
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
async function feeFlow(C) {
  let r = await call('GET', '/captain/fee', null, C.token);
  ok(r.fee && r.fee.status === 'due' && r.fee.neverPaid && r.monthlyFeePkr >= 0 && r.payTo && Array.isArray(r.payments), 'new driver fee status: due (never paid)');
  const me = await call('GET', '/me', null, C.token);
  ok(me.user.fee && me.user.fee.status === 'due', '/me carries fee status for captains');
  r = await call('GET', '/admin/fees');
  ok(r.status === 401, 'admin fees list requires auth');
  r = await call('POST', `/admin/fees/${C.user.id}/pay`, { months: 1 }, C.token);
  ok(r.status === 401, 'user token cannot mark fee paid');
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  const old = (await call('GET', '/admin/fees/settings', null, A)).settings;
  ok(old && old.monthlyFeePkr >= 0 && typeof old.instructions === 'string', 'admin reads fee settings');
  r = await call('PUT', '/admin/fees/settings', { monthlyFeePkr: -5 }, A);
  ok(r.status === 400, 'negative fee refused');
  r = await call('PUT', '/admin/fees/settings', { monthlyFeePkr: 1200, accountName: 'SkarduRide Test', accountNumber: '03001234567', instructions: 'Test: pay via Easypaisa and send TID' }, A);
  ok(r.settings && r.settings.monthlyFeePkr === 1200 && r.settings.accountNumber === '03001234567', 'admin updates fee settings');
  r = await call('GET', '/captain/fee', null, C.token);
  ok(r.monthlyFeePkr === 1200 && r.payTo.accountName === 'SkarduRide Test' && r.payTo.instructions.startsWith('Test:'), 'driver sees new fee + payment instructions');
  r = await call('GET', '/admin/fees?filter=due', null, A);
  ok(r.drivers && r.drivers.some(d => d.id === C.user.id) && r.counts.due >= 1, 'due filter lists the driver');
  r = await call('POST', `/admin/fees/${C.user.id}/pay`, { months: 0 }, A);
  ok(r.status === 400, 'months 0 refused');
  r = await call('POST', `/admin/fees/${C.user.id}/pay`, { method: 'bitcoin' }, A);
  ok(r.status === 400, 'unknown method refused');
  const tid = 'TEST' + Date.now();
  r = await call('POST', `/admin/fees/${C.user.id}/pay`, { method: 'easypaisa', reference: tid, note: 'test entry' }, A);
  const until1 = r.driver && new Date(r.driver.fee.paidUntil);
  ok(r.ok && r.driver.fee.status === 'paid' && r.driver.lastPayment.amount === 1200 && r.driver.fee.daysLeft >= 28 && r.driver.fee.daysLeft <= 31, `marked paid 1 month (Rs ${r.driver && r.driver.lastPayment.amount}, ${r.driver && r.driver.fee.daysLeft} days)`);
  r = await call('POST', `/admin/fees/${C.user.id}/pay`, { reference: tid }, A);
  ok(r.status === 409, 'duplicate TID refused');
  r = await call('POST', `/admin/fees/${C.user.id}/pay`, { months: 2, amount: 2000, method: 'cash', markedBy: 'Tester' }, A);
  const until2 = r.driver && new Date(r.driver.fee.paidUntil);
  ok(r.ok && until2 > until1 && (until2 - until1) / 864e5 >= 58 && r.driver.lastPayment.markedBy === 'Tester', 'second payment extends from previous paidUntil (+2 months)');
  r = await call('GET', `/admin/fees/${C.user.id}`, null, A);
  ok(r.history && r.history.length === 2 && r.history[0].method === 'cash' && r.history[1].reference === tid, 'admin history shows 2 entries, newest first');
  const firstId = r.history[1].id, lastId = r.history[0].id;
  r = await call('DELETE', `/admin/fees/${C.user.id}/payments/${firstId}`, null, A);
  ok(r.status === 400, 'only the latest payment can be undone');
  r = await call('DELETE', `/admin/fees/${C.user.id}/payments/${lastId}`, null, A);
  ok(r.ok && new Date(r.driver.fee.paidUntil).getTime() === until1.getTime() && r.driver.payments === 1, 'undo latest payment restores previous paidUntil');
  r = await call('GET', '/captain/fee', null, C.token);
  ok(r.fee.status === 'paid' && r.payments.length === 1 && r.payments[0].note === undefined, 'driver sees paid status + history (no admin notes)');
  r = await call('GET', '/admin/fees?filter=paid', null, A);
  ok(r.drivers.some(d => d.id === C.user.id), 'paid filter lists the driver');
  const st = await call('GET', '/admin/stats', null, A);
  ok(typeof st.feesDue === 'number', 'stats include feesDue (' + st.feesDue + ')');
  await call('PUT', '/admin/fees/settings', old, A); // restore test-db settings
}
(async () => {
  const h = await call('GET', '/health'); ok(h.db === 'up', 'health db up');
  const sfx = String(Date.now()).slice(-7);
  const P = await login('0300' + sfx, 'Test Passenger');
  const C = await login('0311' + sfx, 'Test Captain');
  const pickup = { name: 'Yadgar Chowk', lat: 35.2975, lng: 75.6335 };
  const drop = { name: 'Skardu Airport', lat: 35.3355, lng: 75.5361 };
  const est = await call('POST', '/fare/estimate', { pickup, drop });
  ok(est.options && est.options.length === 3 && est.distanceKm > 5, `estimate ${est.distanceKm} km via ${est.source}: ` + (est.options || []).map(o => o.type + '=' + o.fare).join(', '));
  const reg = await call('POST', '/me/captain', { vehicle: { type: 'car', model: 'Toyota Corolla', plate: 'GLT-1234', color: 'White' } }, C.token);
  ok(reg.user && reg.user.isCaptain && reg.user.kyc.status === 'not_submitted', 'captain registered (legacy endpoint), KYC not_submitted');
  await kycFlow(C, sfx);
  if (process.env.ADMIN_PASSWORD) await feeFlow(C);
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
  // app version (update check)
  const ver = await call('GET', '/app/version');
  ok(ver.latestVersion && ver.versionCode >= 2 && /^https:\/\//.test(ver.apkUrl) && Array.isArray(ver.notes), `app version ${ver.latestVersion} (code ${ver.versionCode})`);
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
  for (let i = 0; i < 4; i++) sends.push((await call('POST', '/auth/request-otp', { phone: lim })).status);
  ok(sends.slice(0, 3).every(x => x === 200) && sends[3] === 429, 'OTP limited to 3 sends per number per 10 min (' + sends.join(',') + ')');
  // cancel flow
  const r2 = await call('POST', '/rides', { pickup: drop, drop: pickup, vehicleType: 'bike' }, P.token);
  const cx = await call('POST', `/rides/${r2.ride.id}/cancel`, { reason: 'test' }, P.token);
  ok(cx.ride && cx.ride.status === 'cancelled', 'passenger cancel works');
  await call('POST', '/captain/status', { online: false }, C.token);
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
