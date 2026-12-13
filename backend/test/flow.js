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
  ok(reg.user && reg.user.isCaptain, 'captain registered');
  await call('POST', '/captain/status', { online: true, location: { lat: 35.30, lng: 75.62 } }, C.token);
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
  // cancel flow
  const r2 = await call('POST', '/rides', { pickup: drop, drop: pickup, vehicleType: 'bike' }, P.token);
  const cx = await call('POST', `/rides/${r2.ride.id}/cancel`, { reason: 'test' }, P.token);
  ok(cx.ride && cx.ride.status === 'cancelled', 'passenger cancel works');
  await call('POST', '/captain/status', { online: false }, C.token);
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
