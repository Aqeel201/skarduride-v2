// Manual transfer ("Pay online", 2026-12-16) end-to-end checks: admin receiving-account settings (seed, validation,
// empty = hidden), methods only for apps that send X-SR-Features: manualpay, old apps see a manual ride as 'easypaisa',
// rider switches cash -> transfer mid-ride, TID + private screenshot, captain sees "being checked" + push, admin queue
// (channel, pay-to copy, screenshot) verify / reject, duplicate TID guard, ledger: commission kept and captain share =
// FULL fare - commission (also with a rider discount), old Easypaisa flow untouched. Called from flow.js.
const { startExpoMock } = require('./phase3');

module.exports = async function manualpay({ ok, BASE, P, C, pickup, drop }) {
  const call = async (method, path, body, token, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  };
  const NEW = { 'X-SR-Features': 'chat,call,rewards,manualpay' };   // Rider 2.3.x / Captain 1.1.x with this OTA
  const OLD = { 'X-SR-Features': 'chat,call,rewards' };             // same apps before it (and v2.2 / v2.1.5 send nothing)
  if (!process.env.ADMIN_PASSWORD) { ok(false, 'ADMIN_PASSWORD env needed for manual pay tests'); return; }
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  const port = Number(process.env.EXPO_PUSH_MOCK_PORT || 0);
  const mock = port ? await startExpoMock(port) : null;
  const sfx = P.user.phone.slice(-7);
  const tC = `ExponentPushToken[MPcapt${sfx}]`;
  if (mock) await call('POST', '/push/register', { token: tC, app: 'captain' }, C.token);

  // ---- admin settings: seed, validation, hidden when empty ----
  let r = await call('GET', '/admin/manual-pay/settings');
  ok(r.status === 401, 'manual pay settings need admin');
  r = await call('PUT', '/admin/manual-pay/settings', { enabled: true }, P.token);
  ok(r.status === 401, 'rider cannot edit receiving accounts');
  r = await call('GET', '/admin/manual-pay/settings', null, A);
  ok(r.settings && r.settings.bank.bankName === 'MCB' && r.settings.bank.title === 'Aqeel Ahmed' && r.settings.bank.iban === 'PK02MUCB1643541211004401'
    && r.settings.easypaisa.number === '' && r.settings.jazzcash.number === '', 'seed: MCB / Aqeel Ahmed / IBAN, wallet numbers empty');
  ok(r.accounts.length === 1 && r.accounts[0].channel === 'bank', 'seed: only the bank account is offered');
  r = await call('PUT', '/admin/manual-pay/settings', { bank: { iban: 'PK99MUCB1643541211004401' } }, A);
  ok(r.status === 400 && /IBAN/.test(r.error), 'bad IBAN check digits refused');
  r = await call('PUT', '/admin/manual-pay/settings', { easypaisa: { title: 'Aqeel', number: '0316' } }, A);
  ok(r.status === 400, 'bad Easypaisa number refused');

  // ---- methods: only apps that understand it ----
  r = await call('GET', '/payments/methods');
  ok(!(r.methods || []).some(m => m.id === 'manual') && r.methods.some(m => m.id === 'easypaisa'), 'old apps (no header): no manual option, Easypaisa unchanged');
  r = await call('GET', '/payments/methods', null, null, OLD);
  ok(!(r.methods || []).some(m => m.id === 'manual'), 'v2.3 apps without manualpay: no manual option');
  r = await call('GET', '/payments/methods', null, null, NEW);
  let man = (r.methods || []).find(m => m.id === 'manual');
  ok(man && man.accounts.length === 1 && man.accounts[0].iban === 'PK02MUCB1643541211004401' && man.accounts[0].title === 'Aqeel Ahmed' && !man.accounts.some(a => a.channel === 'easypaisa'),
    'new apps: manual option with the bank account, empty wallets hidden');
  r = await call('PUT', '/admin/manual-pay/settings', { easypaisa: { title: 'Aqeel Ahmed', number: '+92 316 9166529' }, bank: { raast: '03169166529' } }, A);
  ok(r.settings && r.settings.easypaisa.number === '03169166529' && r.accounts.map(a => a.channel).join() === 'bank,easypaisa', 'admin filled Easypaisa + Raast ID');
  man = (await call('GET', '/payments/methods', null, null, NEW)).methods.find(m => m.id === 'manual');
  ok(man.accounts[0].raast === '03169166529' && man.accounts[1].number === '03169166529' && man.accounts[1].androidPackage === 'pk.com.telenor.phoenix', 'app sees Raast ID + Easypaisa number (configurable, not hardcoded)');
  r = await call('PUT', '/admin/manual-pay/settings', { enabled: false }, A);
  ok(!(await call('GET', '/payments/methods', null, null, NEW)).methods.some(m => m.id === 'manual'), 'admin switch off hides it');
  r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car', paymentMethod: 'manual' }, P.token, NEW);
  ok(r.status === 400, 'manual refused while switched off');
  await call('PUT', '/admin/manual-pay/settings', { enabled: true }, A);
  const cfg = await call('GET', '/admin/payments/config', null, A);
  ok(cfg.manual && cfg.manual.enabled === true, 'admin config shows online transfer ON');

  const set = (await call('GET', '/admin/commission/settings', null, A)).settings;
  const comm = fare => Math.round(fare * set.ratePct / 100);
  const accept = async id => (await call('POST', `/captain/rides/${id}/accept`, null, C.token, NEW)).ride;
  const go = async (id, list) => { let x; for (const s of list) x = await call('POST', `/captain/rides/${id}/status`, { status: s }, C.token, NEW); return x.ride; };
  const before = await call('GET', '/captain/commission', null, C.token);

  // ---- A: book cash, switch to transfer mid-ride, TID + screenshot, admin verifies ----
  r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token, NEW);
  let ride = r.ride;
  ok(ride && ride.payment.method === 'cash', 'ride booked with cash');
  r = await call('POST', `/rides/${ride.id}/pay/manual`, { channel: 'bank', tid: 'FT000000001' }, P.token, NEW);
  ok(r.status === 400, 'cannot pay before a captain accepts');
  await accept(ride.id);
  r = await call('POST', `/rides/${ride.id}/payment`, { method: 'manual' }, P.token, NEW);
  ok(r.ride && r.ride.payment.method === 'manual' && r.ride.payment.status === 'unpaid', 'rider switched cash -> online transfer during the ride');
  r = await call('GET', `/rides/${ride.id}`, null, P.token, OLD);
  ok(r.ride.payment.method === 'easypaisa' && r.ride.payment.channel === undefined, 'older app sees the manual ride as Easypaisa (no crash on unknown method)');
  r = await call('POST', `/rides/${ride.id}/pay/manual`, { channel: 'jazzcash', tid: 'FT000000001' }, P.token, NEW);
  ok(r.status === 400, 'channel without an account (JazzCash empty) refused');
  r = await call('POST', `/rides/${ride.id}/pay/manual`, { channel: 'bank', tid: '12' }, P.token, NEW);
  ok(r.status === 400, 'too-short TID refused');
  // screenshot: private media kind payProof
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 9), Buffer.from([0xff, 0xd9])]).toString('base64');
  const up = await call('POST', '/media', { kind: 'payProof', data: jpeg, contentType: 'image/jpeg', filename: 'receipt.jpg' }, P.token, NEW);
  ok(up.status === 201 && up.media && up.media.kind === 'payProof', 'rider uploaded payment screenshot');
  const capUp = await call('POST', '/media', { kind: 'payProof', data: jpeg, contentType: 'image/jpeg' }, C.token, NEW);
  r = await call('POST', `/rides/${ride.id}/pay/manual`, { channel: 'bank', tid: 'x1', proofMediaId: capUp.media && capUp.media.id }, P.token, NEW);
  ok(r.status === 400, 'TID checked first (bad TID) even with a foreign screenshot');
  const tidA = 'FT' + String(Date.now()).slice(-10);
  r = await call('POST', `/rides/${ride.id}/pay/manual`, { channel: 'bank', tid: 'ft ' + tidA.slice(2), proofMediaId: capUp.media && capUp.media.id }, P.token, NEW);
  ok(r.status === 400 && /Screenshot/.test(r.error), "someone else's screenshot refused");
  const m0 = mock ? mock.seen.length : 0;
  r = await call('POST', `/rides/${ride.id}/pay/manual`, { channel: 'bank', tid: tidA.slice(0, 6) + ' ' + tidA.slice(6), proofMediaId: up.media.id }, P.token, NEW);
  ok(r.status === 201 && r.payment.status === 'pending' && r.payment.channel === 'bank' && r.payment.tid === tidA && r.payment.hasProof === true, 'TID + screenshot submitted -> pending verification');
  ok(r.ride.payment.status === 'pending' && r.ride.payment.method === 'manual' && r.ride.payment.channel === 'bank', 'ride payment: pending verification, channel bank');
  if (mock) {
    await new Promise(x => setTimeout(x, 300));
    const pushed = mock.seen.slice(m0).filter(m => m.to === tC && m.data && m.data.kind === 'riderPaymentSubmitted');
    ok(pushed.length === 1 && /being verified/.test(pushed[0].body), 'captain got "rider paid by transfer, being verified" push');
  }
  const cur = await call('GET', '/captain/requests', null, C.token, NEW);
  const capRide = cur.current;
  ok(capRide && capRide.payment && capRide.payment.status === 'pending' && capRide.payment.method === 'manual', 'captain sees payment status "pending" on the live ride');
  r = await call('POST', `/rides/${ride.id}/pay/manual`, { channel: 'bank', tid: 'FT999999999' }, P.token, NEW);
  ok(r.status === 409, 'no second payment while one is being checked');
  r = await call('POST', `/rides/${ride.id}/payment`, { method: 'cash' }, P.token, NEW);
  ok(r.status === 409, 'cannot switch to cash while a transfer is being checked');
  // privacy of the screenshot
  let g = await fetch(BASE + `/media/${up.media.id}`, { headers: { Authorization: 'Bearer ' + C.token } });
  ok(g.status === 403, 'captain cannot open the rider payment screenshot');
  g = await fetch(BASE + `/media/${up.media.id}`, { headers: { Authorization: 'Bearer ' + P.token } });
  ok(g.status === 200, 'rider can open their own screenshot');
  // admin queue
  r = await call('GET', '/admin/ride-payments?status=pending', null, A);
  const pa = r.payments && r.payments.find(p => p.tid === tidA);
  ok(pa && pa.method === 'manual' && pa.channel === 'bank' && pa.reviewable === true && pa.payTo && pa.payTo.iban === 'PK02MUCB1643541211004401' && pa.amount === ride.fare, 'admin queue: transfer with channel, pay-to account, amount');
  ok(pa && pa.proofUrl && pa.proofUrl.startsWith('/api/media/'), 'admin queue: screenshot link');
  g = await fetch(BASE.replace(/\/api$/, '') + pa.proofUrl);
  ok(g.status === 200 && (g.headers.get('content-type') || '').startsWith('image/jpeg'), 'admin can open the screenshot');
  const st = await call('GET', '/admin/stats', null, A);
  ok(st.ridePaymentsPending >= 1, 'dashboard counts transfers to review');
  r = await call('POST', `/admin/ride-payments/${pa.id}/approve`, null, A);
  ok(r.ok && r.ridePayment === 'paid' && !r.duplicate, 'admin verified -> ride paid');
  r = await call('POST', `/admin/ride-payments/${pa.id}/approve`, null, A);
  ok(r.status === 400, 'cannot verify twice');
  ride = await go(ride.id, ['arriving', 'ontrip', 'completed']);
  ok(ride.status === 'completed' && ride.payment.status === 'paid' && ride.payment.collectedBy === 'skarduride', 'completed: paid online, held by SkarduRide');
  ok(ride.commission === comm(ride.fareFull ?? ride.fare) && ride.captainShare === (ride.fareFull ?? ride.fare) - ride.commission, `ledger: commission Rs ${ride.commission} kept, captain share Rs ${ride.captainShare} (full fare - commission)`);

  // ---- B: transfer rejected -> captain collects cash ----
  r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car', paymentMethod: 'manual' }, P.token, NEW);
  let rideB = r.ride;
  ok(rideB && rideB.payment.method === 'manual', 'ride booked with online transfer');
  await accept(rideB.id);
  r = await call('POST', `/rides/${rideB.id}/pay/manual`, { channel: 'easypaisa', tid: tidA }, P.token, NEW);
  ok(r.status === 409, 'a verified TID cannot be reused');
  const tidB = 'EP' + String(Date.now()).slice(-10);
  r = await call('POST', `/rides/${rideB.id}/pay/manual`, { channel: 'easypaisa', tid: tidB }, P.token, NEW);
  ok(r.status === 201 && r.payment.channel === 'easypaisa' && !r.payment.hasProof, 'Easypaisa transfer without screenshot (optional)');
  const pb = (await call('GET', '/admin/ride-payments?status=pending', null, A)).payments.find(p => p.tid === tidB);
  r = await call('POST', `/admin/ride-payments/${pb.id}/reject`, { reason: '' }, A);
  ok(r.status === 400, 'reject needs a reason');
  r = await call('POST', `/admin/ride-payments/${pb.id}/reject`, { reason: 'Amount not received' }, A);
  ok(r.ok && r.payment.status === 'rejected', 'admin rejected the transfer');
  r = await call('GET', `/rides/${rideB.id}`, null, P.token, NEW);
  ok(r.ride.payment.status === 'failed' && r.ride.payment.method === 'manual', 'rider sees payment failed and can retry or pay cash');
  rideB = await go(rideB.id, ['arriving', 'ontrip']);
  r = await call('POST', `/captain/rides/${rideB.id}/cash-collected`, null, C.token, NEW);
  ok(r.ride && r.ride.payment.method === 'cash', 'captain marked cash collected');
  rideB = await go(rideB.id, ['completed']);
  ok(rideB.payment.status === 'paid' && rideB.payment.collectedBy === 'captain' && rideB.captainShare === undefined, 'cash fallback: captain kept the fare, owes normal commission');

  // ---- C: rider discount + transfer: captain share still FULL fare - commission ----
  const ip = { 'X-Forwarded-For': `10.67.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` }; // own per-IP OTP budget
  const login = async (pre, name) => { await call('POST', '/auth/request-otp', { phone: pre + sfx }, null, ip); return call('POST', '/auth/verify-otp', { phone: pre + sfx, code: '123456', name }, null, ip); };
  const R2 = await login('0302', 'Transfer Rider');
  r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car', paymentMethod: 'manual' }, R2.token, NEW);
  let rideC = r.ride;
  ok(rideC && rideC.payment.method === 'manual', 'new rider booked with transfer (rewards app)');
  await accept(rideC.id);
  const tidC = 'RA' + String(Date.now()).slice(-10);
  r = await call('POST', `/rides/${rideC.id}/pay/manual`, { channel: 'bank', tid: tidC }, R2.token, NEW);
  ok(r.status === 201 && r.payment.amount === rideC.fare, `transfer amount = what the rider pays (Rs ${rideC.fare}${rideC.discount ? `, Rs ${rideC.discount} off` : ''})`);
  const pc = (await call('GET', '/admin/ride-payments?status=pending', null, A)).payments.find(p => p.tid === tidC);
  await call('POST', `/admin/ride-payments/${pc.id}/approve`, null, A);
  rideC = await go(rideC.id, ['arriving', 'ontrip', 'completed']);
  const full = rideC.fareFull ?? rideC.fare;
  ok(rideC.captainShare === full - comm(full), `discounted transfer ride: captain share Rs ${rideC.captainShare} = full fare Rs ${full} - commission (never reduced)`);

  // ---- captain ledger + owner earnings ----
  const after = await call('GET', '/captain/commission', null, C.token);
  ok(after.commission.owed === before.commission.owed + comm(rideB.fareFull ?? rideB.fare) - 0, `captain owes only the cash ride's commission (Rs ${after.commission.owed})`);
  ok(after.online.rideShareDue >= ride.captainShare + rideC.captainShare, `SkarduRide owes captain the transfer shares (Rs ${after.online.rideShareDue})`);
  const e = await call('GET', '/admin/earnings?period=today', null, A);
  const mk = Object.fromEntries((e.methods || []).map(m => [m.key, m]));
  ok(mk.online_manual && mk.online_manual.amount >= ride.commission + rideC.commission && /transfer/i.test(mk.online_manual.label || ''), 'owner Earnings: "Rider paid online · Bank / wallet transfer" line');
  const po = await call('GET', '/admin/payouts', null, A);
  const row = (po.captains || []).find(x => String(x.id) === String(C.user.id));
  ok(row && row.rideShare >= ride.captainShare + rideC.captainShare, `captain payouts include the transfer rides (ride share Rs ${row && row.rideShare})`);

  // ---- old Easypaisa TID flow still works for old apps ----
  r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car', paymentMethod: 'easypaisa' }, P.token);
  const rideD = r.ride; await accept(rideD.id);
  r = await call('POST', `/rides/${rideD.id}/pay/easypaisa`, { tid: tidC }, P.token);
  ok(r.status === 409, 'Easypaisa (old flow) also refuses a TID already used for a transfer');
  r = await call('POST', `/rides/${rideD.id}/pay/easypaisa`, { tid: 'EO' + String(Date.now()).slice(-9) }, P.token);
  ok(r.status === 201 && r.ride.payment.method === 'easypaisa' && r.ride.payment.status === 'pending', 'old Easypaisa TID flow unchanged');
  const pd = (await call('GET', '/admin/ride-payments?status=pending', null, A)).payments.find(p => p.ride.id === rideD.id);
  await call('POST', `/admin/ride-payments/${pd.id}/approve`, null, A);
  await go(rideD.id, ['arriving', 'ontrip', 'completed']);

  // leave the test database on the seed values so the next run starts from the same state
  r = await call('PUT', '/admin/manual-pay/settings', { enabled: true, note: '', bank: { bankName: 'MCB', title: 'Aqeel Ahmed', iban: 'PK02MUCB1643541211004401', raast: '' }, easypaisa: { title: '', number: '' }, jazzcash: { title: '', number: '' } }, A);
  ok(r.accounts && r.accounts.length === 1, 'receiving accounts reset to the seed');
  if (mock) { await call('POST', '/push/unregister', { token: tC }, C.token); mock.srv.close(); }
};
