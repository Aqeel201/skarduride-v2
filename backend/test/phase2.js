// v2.2 Phase 2 end-to-end checks: rider payments (JazzCash checkout + wallet, Easypaisa TID), payment status on rides,
// auto-deduction (commission kept, captain share payable), payouts with offset, overdue block, owner Earnings + CSV.
// Called from flow.js. Needs a server started with JAZZCASH_ENABLED=true + fake sandbox keys, JAZZCASH_API_BASE pointing
// at the mock below, and PUBLIC_BASE_URL = the server's own URL (see test/README in runtests notes).
const http = require('http');
const crypto = require('crypto');

const SALT = () => process.env.JAZZCASH_INTEGRITY_SALT || '';
function jcHash(fields) {
  const keys = Object.keys(fields).filter(k => /^pp/i.test(k) && k !== 'pp_SecureHash' && fields[k] !== '' && fields[k] != null).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const msg = [SALT(), ...keys.map(k => String(fields[k]))].join('&');
  return crypto.createHmac('sha256', SALT()).update(msg).digest('hex').toUpperCase();
}
const signed = f => ({ ...f, pp_SecureHash: jcHash(f) });

// Tiny stand-in for the JazzCash REST API (wallet + inquiry). Mobile ending 1 = paid, 7 = pending (approve on phone), else low balance.
function startMock(port) {
  const inquiryPaid = new Set(), seen = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      let j = {}; try { j = JSON.parse(body); } catch { /* */ }
      seen.push({ path: req.url, body: j });
      const reply = o => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(signed(o))); };
      if (req.url.endsWith('/2.0/Purchase/DoMWalletTransaction')) {
        if (j.pp_SecureHash !== jcHash(j)) return reply({ pp_ResponseCode: '110', pp_ResponseMessage: 'Invalid hash', pp_TxnRefNo: j.pp_TxnRefNo });
        const last = String(j.pp_MobileNumber || '').slice(-1);
        const code = last === '1' ? '000' : last === '7' ? '157' : '004';
        if (code === '157') inquiryPaid.add(j.pp_TxnRefNo);
        return reply({ pp_ResponseCode: code, pp_ResponseMessage: code === '000' ? 'Thank you for Using JazzCash, your transaction was successful.' : code === '157' ? 'Transaction is pending' : 'Low balance', pp_TxnRefNo: j.pp_TxnRefNo, pp_Amount: j.pp_Amount, pp_MerchantID: j.pp_MerchantID });
      }
      if (req.url.endsWith('/PaymentInquiry/Inquire')) {
        const paid = inquiryPaid.has(j.pp_TxnRefNo);
        return reply({ pp_ResponseCode: '000', pp_ResponseMessage: 'Successfully executed', pp_PaymentResponseCode: paid ? '000' : '157', pp_PaymentResponseMessage: paid ? 'Completed' : 'Pending', pp_Status: paid ? 'Completed' : 'Pending', pp_TxnRefNo: j.pp_TxnRefNo });
      }
      res.statusCode = 404; res.end('{}');
    });
  });
  return new Promise(r => srv.listen(port, () => r({ srv, seen })));
}

module.exports = async function phase2({ call, ok, BASE, P, C, pickup, drop }) {
  const ROOT = BASE.replace(/\/api$/, '');
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  const jcOn = process.env.JAZZCASH_ENABLED === 'true' && !!SALT();
  const mockPort = Number(process.env.JAZZCASH_MOCK_PORT || 0);
  const mock = jcOn && mockPort ? await startMock(mockPort) : null;
  const set0 = (await call('GET', '/admin/commission/settings', null, A)).settings;
  ok(set0.overdueMaxPkr === 2000 && set0.overdueMaxDays === 7, `overdue limit defaults Rs ${set0.overdueMaxPkr} / ${set0.overdueMaxDays} days`);

  // ---- methods ----
  let r = await call('GET', '/payments/methods');
  const ids = (r.methods || []).map(m => m.id);
  ok(ids[0] === 'cash' && ids.includes('easypaisa') && !ids.includes('safepay') && (jcOn ? ids.includes('jazzcash') : !ids.includes('jazzcash')), 'payment methods: ' + ids.join(', '));
  const ep = r.methods.find(m => m.id === 'easypaisa');
  ok(ep && /^03\d{9}$/.test(ep.payTo.number) && JSON.stringify(r).indexOf(process.env.JAZZCASH_PASSWORD || '@@none') === -1, 'methods carry Easypaisa pay-to, never gateway secrets');

  r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car', paymentMethod: 'bitcoin' }, P.token);
  ok(r.status === 400, 'unknown payment method refused');
  r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car', paymentMethod: 'safepay' }, P.token);
  ok(r.status === 400, 'Safepay refused while SAFEPAY_ENABLED is off');

  const accept = async ride => { const a = await call('POST', `/captain/rides/${ride.id}/accept`, null, C.token); return a.ride; };
  const complete = async ride => { let x; for (const s of ['arriving', 'ontrip', 'completed']) x = await call('POST', `/captain/rides/${ride.id}/status`, { status: s }, C.token); return x.ride; };
  const rate = (await call('GET', '/admin/commission/settings', null, A)).settings.ratePct;
  const comm = fare => Math.round(fare * rate / 100);
  const before = (await call('GET', '/captain/commission', null, C.token));

  // ---- A: JazzCash hosted checkout ----
  let rideA = null;
  if (jcOn) {
    r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car', paymentMethod: 'jazzcash' }, P.token);
    rideA = r.ride;
    ok(r.status === 201 && rideA.payment.method === 'jazzcash' && rideA.payment.status === 'unpaid', 'ride booked with JazzCash, payment unpaid');
    r = await call('POST', `/rides/${rideA.id}/pay/jazzcash`, { mode: 'checkout' }, P.token);
    ok(r.status === 400, 'cannot pay before a captain accepts');
    await accept(rideA);
    r = await call('POST', `/rides/${rideA.id}/pay/jazzcash`, { mode: 'checkout' }, P.token);
    ok(r.status === 201 && r.url && r.url.includes('/api/pay/jazzcash/checkout/') && r.returnPrefix.endsWith('/api/pay/jazzcash/done') && r.txnRef.length <= 20, 'JazzCash checkout link created');
    const html = await (await fetch(r.url)).text();
    const fields = Object.fromEntries([...html.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map(m => [m[1], m[2].replace(/&amp;/g, '&')]));
    ok(/action="[^"]*\/CustomerPortal\/transactionmanagement\/merchantform\/"/.test(html) && fields.pp_Version === '1.1' && fields.pp_TxnRefNo === r.txnRef, 'checkout page auto-posts the v1.1 form');
    ok(fields.pp_Amount === String(rideA.fare * 100) && fields.pp_TxnCurrency === 'PKR' && fields.pp_ReturnURL.endsWith('/api/pay/jazzcash/return'), `form amount ${fields.pp_Amount} paisa, return URL set`);
    ok(fields.pp_SecureHash === jcHash(fields), 'form pp_SecureHash = HMAC-SHA256(salt, sorted pp fields)');
    const badSig = await fetch(r.url.replace(/sig=[^&]+/, 'sig=0000'));
    ok(badSig.status === 403, 'checkout link with a bad signature refused');
    const post = f => fetch(BASE + '/pay/jazzcash/return', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(f).toString() });
    const base = { pp_TxnRefNo: r.txnRef, pp_Amount: fields.pp_Amount, pp_MerchantID: fields.pp_MerchantID, pp_TxnType: 'MWALLET', pp_ResponseCode: '000', pp_ResponseMessage: 'Thank you for Using JazzCash' };
    let cb = await post({ ...base, pp_SecureHash: 'F'.repeat(64) });
    ok(cb.status === 303 && /status=error/.test(cb.headers.get('location')), 'forged callback (bad hash) ignored');
    r = await call('GET', `/rides/${rideA.id}`, null, P.token);
    ok(r.ride.payment.status === 'unpaid', 'ride still unpaid after forged callback');
    cb = await post(signed({ ...base, pp_Amount: '100' }));
    ok(/status=failed/.test(cb.headers.get('location')), 'signed callback with the wrong amount -> failed');
    r = await call('POST', `/rides/${rideA.id}/pay/jazzcash`, { mode: 'checkout' }, P.token);
    const ref2 = r.txnRef;
    cb = await post(signed({ ...base, pp_TxnRefNo: ref2 }));
    ok(cb.status === 303 && cb.headers.get('location').startsWith(ROOT + '/api/pay/jazzcash/done?status=paid'), 'valid signed callback -> paid, redirects to /done');
    const done = await (await fetch(cb.headers.get('location'))).text();
    ok(done.includes('Payment received'), '/done page confirms payment');
    cb = await post(signed({ ...base, pp_TxnRefNo: ref2 }));
    ok(/status=paid/.test(cb.headers.get('location')), 'callback replay is idempotent');
    r = await call('GET', `/rides/${rideA.id}`, null, P.token);
    ok(r.ride.payment.status === 'paid' && r.ride.payment.method === 'jazzcash' && r.ride.payment.collectedBy === 'skarduride', 'ride payment: paid via JazzCash, held by SkarduRide');
    r = await call('POST', `/rides/${rideA.id}/pay/easypaisa`, { tid: 'ZZ1234567' }, P.token);
    ok(r.status === 409, 'paid ride cannot be paid again');
    const ipn = await fetch(BASE + '/pay/jazzcash/ipn', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...base, pp_TxnRefNo: ref2, pp_SecureHash: 'bad' }) });
    ok(ipn.status === 400, 'IPN with bad hash refused');
    rideA = await complete(rideA);
    ok(rideA.status === 'completed' && rideA.commission === comm(rideA.fare) && rideA.captainShare === rideA.fare - comm(rideA.fare), `online ride completed: commission Rs ${rideA.commission} kept, captain share Rs ${rideA.captainShare}`);
  } else console.log('SKIP JazzCash checkout (JAZZCASH_ENABLED not set on the test server)');

  // ---- B: JazzCash mobile wallet (pending -> approved on phone -> inquiry says paid) ----
  let rideB = null;
  if (jcOn && mock) {
    r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car', paymentMethod: 'jazzcash' }, P.token); rideB = r.ride; await accept(rideB);
    r = await call('POST', `/rides/${rideB.id}/pay/jazzcash`, { mode: 'wallet', mobile: '03001234567', cnicLast6: '12345' }, P.token);
    ok(r.status === 400, 'wallet needs 6 CNIC digits');
    r = await call('POST', `/rides/${rideB.id}/pay/jazzcash`, { mode: 'wallet', mobile: '0300123456', cnicLast6: '123456' }, P.token);
    ok(r.status === 400, 'wallet needs a valid mobile number');
    r = await call('POST', `/rides/${rideB.id}/pay/jazzcash`, { mode: 'wallet', mobile: '03001234560', cnicLast6: '123456' }, P.token);
    ok(r.status === 201 && r.payment.status === 'failed' && r.ride.payment.status === 'failed' && /balance/i.test(r.payment.reason || ''), 'wallet low balance -> failed with reason');
    const sent = mock.seen.filter(x => x.path.endsWith('DoMWalletTransaction')).pop();
    ok(sent && sent.body.pp_SecureHash === jcHash(sent.body) && sent.body.pp_CNIC === '123456' && sent.body.pp_Amount === String(rideB.fare * 100), 'wallet request is signed and carries CNIC last 6 + paisa amount');
    r = await call('POST', `/rides/${rideB.id}/pay/jazzcash`, { mode: 'wallet', mobile: '03001234567', cnicLast6: '123456' }, P.token);
    ok(r.payment.status === 'pending' && r.ride.payment.status === 'pending', 'wallet approval pending (157)');
    r = await call('POST', `/rides/${rideB.id}/pay/jazzcash`, { mode: 'checkout' }, P.token);
    ok(r.status === 409, 'no second payment while one is pending');
    r = await call('POST', `/rides/${rideB.id}/pay/check`, {}, P.token);
    ok(r.ride.payment.status === 'paid' && r.payment.status === 'paid', 'status inquiry -> paid');
    rideB = await complete(rideB);
    ok(rideB.captainShare === rideB.fare - comm(rideB.fare), 'wallet ride share recorded');
  }

  // ---- C: Easypaisa TID rejected -> captain collects cash ----
  r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car', paymentMethod: 'easypaisa' }, P.token); let rideC = r.ride; await accept(rideC);
  const tidC = 'EP' + String(Date.now()).slice(-9);
  r = await call('POST', `/rides/${rideC.id}/pay/easypaisa`, { tid: 'x' }, P.token);
  ok(r.status === 400, 'rider: bad TID refused');
  r = await call('POST', `/rides/${rideC.id}/pay/easypaisa`, { tid: tidC }, P.token);
  ok(r.status === 201 && r.ride.payment.status === 'pending' && r.payment.status === 'pending', 'rider Easypaisa TID -> pending review');
  r = await call('GET', '/admin/ride-payments?status=pending', null, A);
  const pc = r.payments && r.payments.find(p => p.tid === tidC);
  ok(pc && pc.amount === rideC.fare && pc.passenger && pc.ride.id === rideC.id, 'admin sees rider payment to review');
  r = await call('POST', `/admin/ride-payments/${pc.id}/reject`, { reason: '' }, A);
  ok(r.status === 400, 'reject needs a reason');
  r = await call('POST', `/admin/ride-payments/${pc.id}/reject`, { reason: 'TID not found' }, A);
  ok(r.ok && r.payment.status === 'rejected', 'admin rejected rider TID');
  r = await call('GET', `/rides/${rideC.id}`, null, P.token);
  ok(r.ride.payment.status === 'failed', 'rider sees payment failed');
  r = await call('POST', `/captain/rides/${rideC.id}/cash-collected`, null, C.token);
  ok(r.status === 400, 'cash-collected only after the trip starts');
  for (const s of ['arriving', 'ontrip']) await call('POST', `/captain/rides/${rideC.id}/status`, { status: s }, C.token);
  r = await call('POST', `/captain/rides/${rideC.id}/cash-collected`, null, C.token);
  ok(r.ride && r.ride.payment.method === 'cash', 'captain marked cash collected');
  r = await call('POST', `/captain/rides/${rideC.id}/status`, { status: 'completed' }, C.token); rideC = r.ride;
  ok(rideC.payment.status === 'paid' && rideC.payment.collectedBy === 'captain' && rideC.captainShare === undefined, 'cash ride: captain collected, no share payable');

  // ---- D: Easypaisa TID approved ----
  r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car', paymentMethod: 'easypaisa' }, P.token); let rideD = r.ride; await accept(rideD);
  const tidD = 'ED' + String(Date.now()).slice(-9);
  r = await call('POST', `/rides/${rideD.id}/pay/easypaisa`, { tid: tidC }, P.token);
  ok(r.status === 201, 'rejected TID can be used again');
  r = await call('POST', `/rides/${rideD.id}/payment`, { method: 'cash' }, P.token);
  ok(r.status === 409, 'cannot switch method while a payment is under review');
  const pd0 = (await call('GET', '/admin/ride-payments?status=pending', null, A)).payments.find(p => p.ride.id === rideD.id);
  await call('POST', `/admin/ride-payments/${pd0.id}/reject`, { reason: 'Duplicate TID' }, A);
  r = await call('POST', `/rides/${rideD.id}/pay/easypaisa`, { tid: tidD }, P.token);
  const pd = (await call('GET', '/admin/ride-payments?status=pending', null, A)).payments.find(p => p.tid === tidD);
  r = await call('POST', `/admin/ride-payments/${pd.id}/approve`, null, A);
  ok(r.ok && r.ridePayment === 'paid' && !r.duplicate, 'admin approved rider TID -> ride paid');
  r = await call('POST', `/admin/ride-payments/${pd.id}/approve`, null, A);
  ok(r.status === 400, 'cannot approve twice');
  rideD = await complete(rideD);
  ok(rideD.payment.status === 'paid' && rideD.payment.method === 'easypaisa' && rideD.captainShare === rideD.fare - comm(rideD.fare), 'Easypaisa ride: commission kept, share payable');

  // ---- captain view: auto-deduction ----
  const onlineRides = [rideA, rideB, rideD].filter(Boolean);
  const shareSum = onlineRides.reduce((s, x) => s + x.captainShare, 0);
  const keptSum = onlineRides.reduce((s, x) => s + x.commission, 0);
  let s = await call('GET', '/captain/commission', null, C.token);
  ok(s.commission.owed === before.commission.owed + comm(rideC.fare), `captain owes only the cash ride's commission (Rs ${s.commission.owed})`);
  ok(s.online.kept === before.online.kept + keptSum && s.online.shareDue === shareSum && s.online.trips === before.online.trips + onlineRides.length, `online: kept Rs ${s.online.kept}, SkarduRide owes captain Rs ${s.online.shareDue}`);
  ok(s.overdue && !s.overdue.blocked && s.overdue.owed === Math.max(0, s.commission.payable - shareSum), 'overdue nets the share SkarduRide owes');

  // ---- owner Earnings dashboard ----
  r = await call('GET', '/admin/earnings?period=today');
  ok(r.status === 401, 'earnings requires admin');
  const e = await call('GET', '/admin/earnings?period=today', null, A);
  const capRow = e.captains && e.captains.find(c => String(c.id) === C.user.id);
  const t = e.periods && e.periods.today;
  ok(t && t.earned >= keptSum + comm(rideC.fare) && t.earned === t.collected + t.outstanding, `today: earned ${t && t.earned} = collected ${t && t.collected} + outstanding ${t && t.outstanding}`);
  ok(['week', 'month', 'all'].every(p => e.periods[p].earned >= t.earned), 'week/month/all include today');
  ok(capRow && capRow.shareDue === shareSum && capRow.onlineTrips >= onlineRides.length && capRow.cashTrips >= 1 && capRow.overdue, 'per-captain breakdown');
  const mk = Object.fromEntries((e.methods || []).map(m => [m.key, m.amount]));
  ok(mk.online_easypaisa >= comm(rideD.fare) && (!jcOn || mk.online_jazzcash >= comm(rideA.fare)) && (e.methods.reduce((x, m) => x + m.amount, 0) === t.collected), 'collection-method split adds up to collected');
  ok(e.series.daily.length === 30 && e.series.monthly.length === 12 && e.series.daily[29].earned >= t.earned, 'daily (30) + monthly (12) chart series');
  r = await call('GET', '/admin/earnings?period=bogus', null, A);
  ok(r.period === 'month', 'unknown period falls back to month');

  // ---- CSV ----
  let res = await fetch(BASE + '/admin/earnings/export.csv?period=today');
  ok(res.status === 401, 'CSV export requires admin');
  res = await fetch(BASE + '/admin/earnings/export.csv?period=today', { headers: { Authorization: 'Bearer ' + A } });
  const csv = await res.text();
  ok(res.headers.get('content-type').startsWith('text/csv') && /attachment; filename="skarduride-rides-today-/.test(res.headers.get('content-disposition')), 'CSV download headers');
  ok(csv.includes('Commission (PKR)') && csv.includes(rideD.id) && csv.includes(rideC.id), 'rides CSV has header + today\'s rides');
  res = await fetch(BASE + '/admin/earnings/export.csv?period=month&type=captains', { headers: { Authorization: 'Bearer ' + A } });
  ok((await res.text()).includes('Payout due to captain (PKR)'), 'captains CSV');

  // ---- payouts (with commission offset) ----
  r = await call('GET', '/admin/payouts', null, A);
  let row = r.captains && r.captains.find(c => String(c.id) === C.user.id);
  ok(row && row.share === shareSum && row.rides === onlineRides.length && row.offsetPossible === Math.min(s.commission.payable, shareSum), `payout list: Rs ${row && row.share} due to captain`);
  r = await call('POST', '/admin/payouts', { captainId: C.user.id, method: 'easypaisa' }, A);
  ok(r.status === 400, 'payout needs a TID');
  r = await call('POST', '/admin/payouts', { captainId: C.user.id, method: 'paypal', tid: 'X1234' }, A);
  ok(r.status === 400, 'unknown payout method refused');
  const owedBefore = s.commission.payable;
  r = await call('POST', '/admin/payouts', { captainId: C.user.id, method: 'easypaisa', tid: 'PO' + String(Date.now()).slice(-8), offsetCommission: true, note: 'weekly' }, A);
  ok(r.status === 201 && r.payout.share === shareSum && r.payout.offset === Math.min(owedBefore, shareSum) && r.payout.amount === shareSum - r.payout.offset, `payout marked: share ${r.payout && r.payout.share} - offset ${r.payout && r.payout.offset} = sent ${r.payout && r.payout.amount}`);
  r = await call('POST', '/admin/payouts', { captainId: C.user.id, method: 'cash' }, A);
  ok(r.status === 400, 'nothing left to pay out');
  s = await call('GET', '/captain/commission', null, C.token);
  ok(s.online.shareDue === 0 && s.online.payouts.length >= 1 && s.commission.owed === Math.max(0, owedBefore - Math.min(owedBefore, shareSum)), 'captain: payout recorded, commission offset');
  r = await call('GET', '/admin/payouts/history', null, A);
  ok(r.payouts && r.payouts[0].captain && r.payouts[0].captain.id === C.user.id, 'payout history');

  // ---- overdue limit blocks new rides ----
  r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token); let rideE = r.ride; await accept(rideE); rideE = await complete(rideE);
  ok(rideE.payment.method === 'cash' && rideE.payment.status === 'paid', 'old-style request (no method) = cash');
  r = await call('PUT', '/admin/commission/settings', { overdueMaxPkr: -5 }, A);
  ok(r.status === 400, 'negative overdue limit refused');
  r = await call('PUT', '/admin/commission/settings', { overdueMaxPkr: 1, overdueMaxDays: 7 }, A);
  ok(r.settings && r.settings.overdueMaxPkr === 1, 'admin sets overdue limit Rs 1');
  s = await call('GET', '/captain/commission', null, C.token);
  ok(s.overdue.blocked && s.overdue.reason === 'amount', `captain blocked (owes Rs ${s.overdue.owed})`);
  r = await call('POST', '/captain/status', { online: true }, C.token);
  ok(r.status === 403 && r.overdue && r.overdue.blocked && /commission/i.test(r.error), 'blocked captain cannot go online');
  r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token); const rideF = r.ride;
  r = await call('GET', '/captain/requests', null, C.token);
  ok(r.overdue && r.overdue.blocked && r.requests.length === 0 && r.blockedMessage, 'blocked captain gets no requests + message');
  r = await call('POST', `/captain/rides/${rideF.id}/accept`, null, C.token);
  ok(r.status === 403 && r.overdue, 'blocked captain cannot accept');
  r = await call('POST', '/captain/status', { online: false }, C.token);
  ok(r.user && r.user.online === false, 'blocked captain can still go offline');
  r = await call('PUT', '/admin/commission/settings', { overdueMaxPkr: 0, overdueMaxDays: 0 }, A);
  s = await call('GET', '/captain/commission', null, C.token);
  ok(!s.overdue.blocked && !s.overdue.warn, 'limits 0 = rule off');
  r = await call('PUT', '/admin/commission/settings', { overdueMaxPkr: 2000, overdueMaxDays: 7 }, A);
  s = await call('GET', '/captain/commission', null, C.token);
  ok(r.settings.overdueMaxPkr === 2000 && !s.overdue.blocked, 'defaults restored, captain unblocked');
  r = await call('POST', '/captain/status', { online: true, location: { lat: 35.30, lng: 75.62 } }, C.token);
  ok(r.user && r.user.online, 'captain online again');
  await call('POST', `/rides/${rideF.id}/cancel`, { reason: 'test' }, P.token);

  const st = await call('GET', '/admin/stats', null, A);
  ok(typeof st.commissionKeptPkr === 'number' && typeof st.payoutsDuePkr === 'number' && typeof st.ridePaymentsPending === 'number', 'stats: kept / payouts due / rider payments pending');
  if (mock) mock.srv.close();
};
