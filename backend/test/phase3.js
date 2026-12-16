// v2.2 Phase 3 end-to-end checks: push token registration + every automatic alert + admin broadcast.
// Called from flow.js after phase2. Needs the server started with EXPO_PUSH_URL pointing at the mock below
// (EXPO_PUSH_MOCK_PORT), e.g. EXPO_PUSH_URL=http://localhost:4073/--/api/v2/push/send.
const http = require('http');

function startExpoMock(port) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      let msgs = []; try { msgs = JSON.parse(body); } catch { /* */ }
      if (!Array.isArray(msgs)) msgs = [msgs];
      msgs.forEach(m => seen.push(m));
      res.setHeader('Content-Type', 'application/json');
      // Tokens containing "Dead" behave like an uninstalled app.
      res.end(JSON.stringify({ data: msgs.map(m => (/Dead/.test(m.to) ? { status: 'error', message: 'not registered', details: { error: 'DeviceNotRegistered' } } : { status: 'ok', id: 'tk-' + seen.length })) }));
    });
  });
  return new Promise(r => srv.listen(port, () => r({ srv, seen })));
}

module.exports = async function phase3({ call, ok, P, C, pickup, drop }) {
  const port = Number(process.env.EXPO_PUSH_MOCK_PORT || 0);
  if (!port || !process.env.ADMIN_PASSWORD) { console.log('SKIP phase 3 push checks (EXPO_PUSH_MOCK_PORT / ADMIN_PASSWORD not set)'); return; }
  const mock = await startExpoMock(port);
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  const sfx = P.user.phone.slice(-7);
  const tP = `ExponentPushToken[Prider${sfx}]`, tC = `ExponentPushToken[Ccapt${sfx}]`, tDead = `ExponentPushToken[DeadPhone${sfx}]`;
  const mark = () => mock.seen.length;
  const since = (i, to) => mock.seen.slice(i).filter(m => !to || m.to === to);
  const kinds = (i, to) => since(i, to).map(m => m.data && m.data.kind);

  // ---- registration ----
  let r = await call('POST', '/push/register', { token: tP, app: 'customer' });
  ok(r.status === 401, 'push register needs login');
  r = await call('POST', '/push/register', { token: 'not-a-token', app: 'customer' }, P.token);
  ok(r.status === 400, 'invalid push token refused');
  r = await call('POST', '/push/register', { token: tP, app: 'customer', platform: 'android', lang: 'ur', enabled: true }, P.token);
  ok(r.ok && r.enabled, 'rider registers push token (Roman Urdu)');
  r = await call('POST', '/push/register', { token: tC, app: 'captain', platform: 'android', lang: 'en', enabled: true }, C.token);
  ok(r.ok, 'captain registers push token on the Captain app');
  await call('POST', '/captain/status', { online: true, location: { lat: 35.30, lng: 75.62 } }, C.token);

  // ---- ride lifecycle ----
  let i = mark();
  const ride = (await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token)).ride;
  const req = since(i, tC)[0];
  ok(!!req && req.data.kind === 'rideRequest' && req.channelId === 'rides' && /New ride request/.test(req.title) && req.body.includes(pickup.name), 'captain gets "New ride request" push: ' + (req && req.title));
  ok(since(i, tP).length === 0, 'rider does not get the captain request alert');
  i = mark();
  await call('POST', `/captain/rides/${ride.id}/accept`, null, C.token);
  const acc = since(i, tP)[0];
  ok(acc && acc.data.kind === 'rideAccepted' && /aa raha/.test(acc.title) && acc.body.includes('GLT-1234') && acc.data.rideId === ride.id, 'rider gets "captain on the way" (Urdu): ' + (acc && acc.body));
  i = mark();
  await call('POST', `/captain/rides/${ride.id}/status`, { status: 'arriving' }, C.token);
  ok(kinds(i, tP).join() === 'rideArriving', 'rider gets "captain arrived"');
  i = mark();
  await call('POST', `/captain/rides/${ride.id}/status`, { status: 'ontrip' }, C.token);
  ok(kinds(i, tP).join() === 'rideStarted' && since(i, tP)[0].body.includes(drop.name), 'rider gets "trip started" (v2.3)');
  i = mark();
  await call('POST', `/captain/rides/${ride.id}/status`, { status: 'completed' }, C.token);
  ok(kinds(i, tP).join() === 'rideCompleted', 'rider gets "trip completed"');

  // rider cancels after a captain accepted -> captain told (v2.3)
  const rideX = (await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token)).ride;
  await call('POST', `/captain/rides/${rideX.id}/accept`, null, C.token);
  i = mark();
  await call('POST', `/rides/${rideX.id}/cancel`, { reason: 'changed plans' }, P.token);
  ok(rideX.status === 'searching' && kinds(i, tC).join() === 'rideCancelledByRider' && since(i, tC)[0].body.includes(pickup.name), 'captain gets "ride cancelled by rider"');
  ok(since(i, tP).length === 0, 'rider gets no alert for own cancel');
  const reqTtl = mock.seen.find(m => m.data && m.data.kind === 'rideRequest');
  ok(reqTtl && reqTtl.ttl === 120, 'ride request push carries ttl 120 s');

  // captain leaves a ride -> rider told we are finding another
  const ride2 = (await call('POST', '/rides', { pickup, drop, vehicleType: 'car', paymentMethod: 'easypaisa' }, P.token)).ride;
  await call('POST', `/captain/rides/${ride2.id}/accept`, null, C.token);
  i = mark();
  await call('POST', `/rides/${ride2.id}/cancel`, {}, C.token);
  ok(kinds(i, tP).join() === 'rideRequeued', 'rider told when captain leaves the ride');
  ok(!kinds(i, tC).includes('rideRequest'), 'captain who left is not re-alerted for the same ride');
  await call('POST', `/captain/rides/${ride2.id}/accept`, null, C.token);

  // ---- rider payment rejected / approved ----
  const tid1 = 'PR' + sfx, tid2 = 'PA' + sfx;
  await call('POST', `/rides/${ride2.id}/pay/easypaisa`, { tid: tid1 }, P.token);
  let pend = (await call('GET', '/admin/ride-payments?status=pending', null, A)).payments.find(p => p.tid === tid1);
  i = mark();
  await call('POST', `/admin/ride-payments/${pend.id}/reject`, { reason: 'TID not found' }, A);
  const rej = since(i, tP)[0];
  ok(rej && rej.data.kind === 'paymentRejected' && rej.body.includes('TID not found'), 'rider gets "payment rejected" with reason');
  await call('POST', `/rides/${ride2.id}/pay/easypaisa`, { tid: tid2 }, P.token);
  pend = (await call('GET', '/admin/ride-payments?status=pending', null, A)).payments.find(p => p.tid === tid2);
  i = mark();
  await call('POST', `/admin/ride-payments/${pend.id}/approve`, {}, A);
  ok(kinds(i, tP).join() === 'paymentApproved', 'rider gets "payment approved"');
  const paidMsg = since(i, tC)[0];
  ok(paidMsg && paidMsg.data.kind === 'riderPaidOnline' && /Easypaisa/.test(paidMsg.body), 'captain told rider paid online (no cash)');
  for (const s of ['arriving', 'ontrip', 'completed']) await call('POST', `/captain/rides/${ride2.id}/status`, { status: s }, C.token);

  // ---- captain payout ----
  i = mark();
  r = await call('POST', '/admin/payouts', { captainId: C.user.id, method: 'easypaisa', tid: 'PO' + sfx }, A);
  const po = since(i, tC)[0];
  ok(r.ok && po && po.data.kind === 'payoutSent' && po.body.includes('PO' + sfx), 'captain gets "payout sent": ' + (po && po.body));

  // ---- commission approved / rejected ----
  let s = await call('GET', '/captain/commission', null, C.token);
  if (s.commission.payable >= 2) {
    await call('POST', '/captain/commission/easypaisa', { tid: 'CA' + sfx, amount: 1 }, C.token);
    let cp = (await call('GET', '/admin/commission/payments?status=pending', null, A)).payments.find(p => p.tid === 'CA' + sfx);
    i = mark();
    await call('POST', `/admin/commission/payments/${cp.id}/approve`, {}, A);
    const ca = since(i, tC).find(m => m.data.kind === 'commissionApproved');
    ok(ca && /approved/i.test(ca.title) && /Still owed/.test(ca.body), 'captain gets "commission approved" with balance');
    await call('POST', '/captain/commission/easypaisa', { tid: 'CR' + sfx, amount: 1 }, C.token);
    cp = (await call('GET', '/admin/commission/payments?status=pending', null, A)).payments.find(p => p.tid === 'CR' + sfx);
    i = mark();
    await call('POST', `/admin/commission/payments/${cp.id}/reject`, { reason: 'Wrong amount' }, A);
    ok(kinds(i, tC).join() === 'commissionRejected' && since(i, tC)[0].body.includes('Wrong amount'), 'captain gets "commission rejected" with reason');
  } else ok(false, 'captain should owe commission at this point (payable ' + s.commission.payable + ')');

  // ---- overdue: blocked once, not repeated, reset after paying/limit change ----
  await call('PUT', '/admin/commission/settings', { overdueMaxPkr: 1, overdueMaxDays: 7 }, A);
  i = mark();
  await call('GET', '/captain/commission', null, C.token);
  await call('GET', '/captain/requests', null, C.token);
  await call('GET', '/captain/commission', null, C.token);
  ok(kinds(i, tC).join() === 'overdueBlocked', 'captain gets "new rides paused" exactly once');
  const owedNow = (await call('GET', '/captain/commission', null, C.token)).overdue.owed;
  await call('PUT', '/admin/commission/settings', { overdueMaxPkr: Math.max(2, Math.ceil(owedNow / 0.8)), overdueMaxDays: 0 }, A);
  i = mark();
  await call('GET', '/captain/commission', null, C.token);
  ok(kinds(i, tC).join() === '', 'no warning when stepping down from blocked to warn');
  await call('PUT', '/admin/commission/settings', { overdueMaxPkr: 0, overdueMaxDays: 0 }, A);
  await call('GET', '/captain/commission', null, C.token); // level -> ok
  await call('PUT', '/admin/commission/settings', { overdueMaxPkr: Math.max(2, Math.ceil(owedNow / 0.8)), overdueMaxDays: 0 }, A);
  i = mark();
  await call('GET', '/captain/commission', null, C.token);
  const w = since(i, tC)[0];
  ok(w && w.data.kind === 'overdueWarn' && /due soon/i.test(w.title), 'captain gets "commission due soon" warning at 75%');
  await call('PUT', '/admin/commission/settings', { overdueMaxPkr: 2000, overdueMaxDays: 7 }, A);
  await call('GET', '/captain/commission', null, C.token);

  // ---- admin broadcast ----
  r = await call('POST', '/admin/push/broadcast', { audience: 'riders', title: 'Hi', body: 'x' }, A);
  ok(r.status === 400, 'broadcast validates title/message');
  r = await call('POST', '/admin/push/broadcast', { audience: 'riders', title: 'Hello' }, null);
  ok(r.status === 401, 'broadcast needs admin');
  await call('POST', '/push/register', { token: tDead, app: 'customer', lang: 'en' }, P.token);
  i = mark();
  r = await call('POST', '/admin/push/broadcast', { audience: 'riders', title: 'Eid Mubarak', body: 'Rides to Shangrila 10% off' }, A);
  ok(r.status === 201 && since(i, tP).length === 1 && since(i, tC).length === 0 && since(i, tP)[0].channelId === 'news', `riders broadcast reaches riders only (${r.broadcast && r.broadcast.sent}/${r.broadcast && r.broadcast.tokens})`);
  ok(r.broadcast && r.broadcast.removed >= 1, 'uninstalled phone (DeviceNotRegistered) removed');
  i = mark();
  r = await call('POST', '/admin/push/broadcast', { audience: 'captains', title: 'Captains meeting', body: 'Friday 5 pm at Yadgar Chowk' }, A);
  ok(since(i, tC).length === 1 && since(i, tP).length === 0 && since(i, tDead).length === 0, 'captains broadcast reaches captains only; dead token gone');
  i = mark();
  await call('POST', '/admin/push/broadcast', { audience: 'all', title: 'SkarduRide update', body: 'Version 2.2 is out' }, A);
  ok(since(i, tC).length === 1 && since(i, tP).length === 1, 'everyone broadcast reaches both apps');
  const ad = await call('GET', '/admin/push', null, A);
  ok(ad.counts && ad.counts.riders.phones >= 1 && ad.counts.captains.phones >= 1 && ad.history[0].title === 'SkarduRide update', 'admin sees phone counts + broadcast history');

  // ---- settings toggle + logout ----
  await call('POST', '/push/register', { token: tP, app: 'customer', lang: 'ur', enabled: false }, P.token);
  i = mark();
  await call('POST', '/admin/push/broadcast', { audience: 'riders', title: 'Toggle test', body: 'Should not reach P' }, A);
  ok(since(i, tP).length === 0, 'notifications switched off in Profile = nothing sent');
  await call('POST', '/push/register', { token: tP, app: 'customer', lang: 'en', enabled: true }, P.token);
  await call('POST', '/push/unregister', { token: tP }, P.token);
  await call('POST', '/push/unregister', { token: tC }, C.token);
  i = mark();
  const ride3 = (await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token)).ride;
  await call('POST', `/captain/rides/${ride3.id}/accept`, null, C.token);
  ok(since(i, tP).length === 0 && since(i, tC).length === 0, 'after logout (unregister) no more alerts');
  await call('POST', `/rides/${ride3.id}/cancel`, {}, P.token).catch(() => {});
  const leak = JSON.stringify(mock.seen).match(/123456|JWT|password/i);
  ok(!leak, 'push payloads carry no codes or secrets');
  mock.srv.close();
};
module.exports.startExpoMock = startExpoMock;
