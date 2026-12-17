// Rider fare payment routes + gateway callbacks. Mounted by app.js (after the DB-connect middleware).
const express = require('express');
const Ride = require('../models/Ride');
const RidePayment = require('../models/RidePayment');
const rp = require('../ridePayments');
const jazzcash = require('../jazzcash');
const safepay = require('../safepay');
const manualPay = require('../manualPay');
const media = require('../media');
const push = require('../push');
const CommissionPayment = require('../models/CommissionPayment');

module.exports = function paymentRoutes({ requireUser, requireCaptain, wrap, limit, rideView, publicBaseUrl }) {
  const r = express.Router();
  const base = publicBaseUrl();

  // Which ways a rider can pay right now (the app shows only these).
  r.get('/payments/methods', wrap(async (req, res) => res.json({ methods: await rp.methods({ manualPay: manualPay.wants(req) }) })));

  // Rider's own ride that can still take a payment.
  async function payableRide(req, res) {
    const ride = await Ride.findById(req.params.id).catch(() => null);
    if (!ride || String(ride.passenger) !== String(req.user._id)) { res.status(404).json({ error: 'Ride not found' }); return null; }
    if (ride.status === 'cancelled' || ride.status === 'searching') { res.status(400).json({ error: 'You can pay once a captain has accepted your ride' }); return null; }
    if (ride.payment && ride.payment.status === 'paid') { res.status(409).json({ error: 'This ride is already paid', ride: await rideView(ride) }); return null; }
    if (ride.payment && ride.payment.status === 'pending') { res.status(409).json({ error: 'A payment for this ride is being checked' }); return null; }
    return ride;
  }

  // Change how this ride will be paid (before it is paid).
  r.post('/rides/:id/payment', requireUser, wrap(async (req, res) => {
    const ride = await Ride.findById(req.params.id).catch(() => null);
    if (!ride || String(ride.passenger) !== String(req.user._id)) return res.status(404).json({ error: 'Ride not found' });
    if (ride.payment && ['paid', 'pending'].includes(ride.payment.status)) return res.status(409).json({ error: ride.payment.status === 'paid' ? 'This ride is already paid' : 'A payment for this ride is being checked' });
    const method = String(req.body.method || '');
    if (!(await rp.isAvailable(method))) return res.status(400).json({ error: 'This payment method is not available' });
    ride.payment = { method, status: 'unpaid' };
    if (ride.status === 'completed') rp.settle(ride);
    await ride.save();
    res.json({ ride: await rideView(ride) });
  }));

  // Easypaisa: rider sent the fare to the SkarduRide Easypaisa account; an admin checks the TID.
  r.post('/rides/:id/pay/easypaisa', requireUser, limit(10, 10 * 60 * 1000), wrap(async (req, res) => {
    if (!(await rp.isAvailable('easypaisa'))) return res.status(404).json({ error: 'Easypaisa payments are not available' });
    const ride = await payableRide(req, res); if (!ride) return;
    const tid = String(req.body.tid || '').replace(/\s+/g, '').toUpperCase();
    if (!/^[A-Z0-9]{6,20}$/.test(tid)) return res.status(400).json({ error: 'Enter the transaction ID (TID) from your Easypaisa receipt' });
    if (await RidePayment.exists({ tid, status: { $in: ['pending', 'paid'] } })) return res.status(409).json({ error: 'This transaction ID (TID) was already submitted' });
    const txn = await RidePayment.create({ ride: ride._id, passenger: req.user._id, method: 'easypaisa', amount: rp.riderPays(ride), status: 'pending', tid });
    await rp.attach(ride, txn, 'pending');
    res.status(201).json({ payment: rp.view(txn), ride: await rideView(ride) });
  }));

  // Manual transfer (2026-12-16): rider sent the fare to a SkarduRide bank / Raast / Easypaisa / JazzCash account
  // (details from admin settings), types the TID and may attach a screenshot. An admin verifies it in Fare Payments.
  // Body: { channel: 'bank'|'easypaisa'|'jazzcash', tid, proofMediaId? }
  r.post('/rides/:id/pay/manual', requireUser, limit(10, 10 * 60 * 1000), wrap(async (req, res) => {
    const opt = await manualPay.option();
    if (!opt) return res.status(404).json({ error: 'Online transfer is not available right now' });
    const ride = await payableRide(req, res); if (!ride) return;
    const channel = String(req.body.channel || '');
    const acct = opt.accounts.find(a => a.channel === channel);
    if (!acct) return res.status(400).json({ error: 'Choose the account you sent the money to' });
    const tid = manualPay.normTid(req.body.tid);
    if (!tid) return res.status(400).json({ error: 'Enter the transaction ID (TID) from your payment receipt' });
    const used = { tid, status: { $in: ['pending', 'paid'] } };
    if (await RidePayment.exists(used) || await CommissionPayment.exists({ tid, status: { $in: ['pending', 'approved'] } }))
      return res.status(409).json({ error: 'This transaction ID (TID) was already submitted' });
    let proof;
    if (req.body.proofMediaId) {
      const f = await media.info(req.body.proofMediaId);
      const m = (f && f.metadata) || {};
      if (!f || String(m.owner) !== String(req.user._id) || m.kind !== 'payProof') return res.status(400).json({ error: 'Screenshot not found. Please attach it again.' });
      proof = f._id;
    }
    const payTo = acct.channel === 'bank' ? { bankName: acct.bankName, title: acct.title, iban: acct.iban, raast: acct.raast } : { title: acct.title, number: acct.number };
    const txn = await RidePayment.create({ ride: ride._id, passenger: req.user._id, method: 'manual', channel, payTo, proof, amount: rp.riderPays(ride), status: 'pending', tid });
    await rp.attach(ride, txn, 'pending');
    // Captain: the rider says they paid; SkarduRide is checking. Don't take cash.
    if (ride.captain) await push.notify(ride.captain, 'captain', 'riderPaymentSubmitted', { amount: txn.amount, method: rp.methodLabel(txn) }, { rideId: String(ride._id) });
    res.status(201).json({ payment: rp.view(txn), ride: await rideView(ride) });
  }));

  // JazzCash: mode 'checkout' = hosted page in a WebView; mode 'wallet' = approve on the payer's phone.
  r.post('/rides/:id/pay/jazzcash', requireUser, limit(10, 10 * 60 * 1000), wrap(async (req, res) => {
    if (!jazzcash.enabled()) return res.status(404).json({ error: 'JazzCash payments are not available yet' });
    const ride = await payableRide(req, res); if (!ride) return;
    const mode = req.body.mode === 'wallet' ? 'wallet' : 'checkout';
    const txnRef = jazzcash.newTxnRef();
    const desc = `SkarduRide ride ${String(ride._id).slice(-6)}`;
    const billRef = 'R' + String(ride._id).slice(-12);
    if (mode === 'checkout') {
      const txn = await RidePayment.create({ ride: ride._id, passenger: req.user._id, method: 'jazzcash', mode, amount: rp.riderPays(ride), status: 'initiated', txnRef, env: jazzcash.env(), expiresAt: new Date(Date.now() + 30 * 60e3) });
      await rp.attach(ride, txn, 'unpaid');
      return res.status(201).json({ paymentId: txn._id, txnRef, env: jazzcash.env(),
        url: `${base}/api/pay/jazzcash/checkout/${txnRef}?sig=${rp.checkoutSig(txnRef)}`, returnPrefix: `${base}/api/pay/jazzcash/done` });
    }
    const mobile = String(req.body.mobile || '').replace(/[^\d]/g, '').replace(/^92/, '0');
    const cnic = String(req.body.cnicLast6 || '').replace(/\D/g, '');
    if (!/^03\d{9}$/.test(mobile)) return res.status(400).json({ error: 'Enter your JazzCash mobile number (03XXXXXXXXX)' });
    if (!/^\d{6}$/.test(cnic)) return res.status(400).json({ error: 'Enter the last 6 digits of your CNIC' });
    const txn = await RidePayment.create({ ride: ride._id, passenger: req.user._id, method: 'jazzcash', mode, amount: rp.riderPays(ride), status: 'initiated', txnRef, env: jazzcash.env() });
    await rp.attach(ride, txn, 'pending');
    let result;
    try { result = await jazzcash.walletPay({ txnRef, amountPkr: rp.riderPays(ride), billRef, description: desc, mobile, cnicLast6: cnic }); }
    catch (e) { result = { status: 'pending', code: '', message: e.message }; } // unknown outcome: keep pending and let /check ask JazzCash
    const out = await rp.applyJazzCash(txn, { ...result, amountPaisa: undefined });
    const fresh = await Ride.findById(ride._id);
    res.status(201).json({ payment: rp.view(out.txn), ride: await rideView(fresh), message: result.message || undefined });
  }));

  // Safepay card checkout for a ride fare (only when SAFEPAY_ENABLED=true).
  r.post('/rides/:id/pay/safepay', requireUser, limit(10, 10 * 60 * 1000), wrap(async (req, res) => {
    if (!safepay.enabled()) return res.status(404).json({ error: 'Card payments are not available yet' });
    const ride = await payableRide(req, res); if (!ride) return;
    const txn = new RidePayment({ ride: ride._id, passenger: req.user._id, method: 'safepay', amount: rp.riderPays(ride), status: 'initiated', env: safepay.env() });
    const back = `${base}/api/pay/safepay/ride`;
    const co = await safepay.createCheckout({ amountPkr: rp.riderPays(ride), orderId: 'ride-' + txn._id, redirectUrl: `${back}/return?rp=${txn._id}`, cancelUrl: `${back}/cancel?rp=${txn._id}` });
    txn.tracker = co.tracker; await txn.save();
    await rp.attach(ride, txn, 'unpaid');
    res.status(201).json({ paymentId: txn._id, url: co.url, returnPrefix: `${back}/`, env: co.env });
  }));

  async function recheck(txn) {
    if (!txn || !['initiated', 'pending'].includes(txn.status)) return;
    if (txn.method === 'jazzcash' && jazzcash.enabled()) {
      if (txn.mode === 'checkout' && txn.status === 'initiated' && txn.expiresAt && txn.expiresAt < new Date(Date.now() - 5 * 60e3)) { await rp.markFailed(txn, 'Expired', 'jazzcash'); return; }
      const r = await jazzcash.inquire(txn.txnRef).catch(() => null);
      if (r && r.status === 'paid') await rp.applyJazzCash(txn, r);
      else if (r && r.status === 'failed' && txn.status === 'pending') await rp.applyJazzCash(txn, r);
    } else if (txn.method === 'safepay' && safepay.enabled() && txn.tracker) {
      const s = await safepay.fetchPayment(txn.tracker).catch(() => null);
      if (s && s.paid) await rp.markPaid(txn, 'safepay');
    }
  }
  // App asks "did my payment go through?" (after the WebView closes, or while a wallet approval is pending).
  r.post('/rides/:id/pay/check', requireUser, wrap(async (req, res) => {
    const ride = await Ride.findById(req.params.id).catch(() => null);
    if (!ride || String(ride.passenger) !== String(req.user._id)) return res.status(404).json({ error: 'Ride not found' });
    const txn = ride.payment && ride.payment.txn ? await RidePayment.findById(ride.payment.txn) : null;
    await recheck(txn);
    if (txn && txn.status === 'initiated' && req.body.cancelled) await rp.markFailed(txn, 'Cancelled', 'rider');
    const fresh = await Ride.findById(ride._id);
    const t2 = txn ? await RidePayment.findById(txn._id) : null;
    res.json({ ride: await rideView(fresh), payment: rp.view(t2) });
  }));

  // Captain: the rider paid in cash after all (e.g. online payment failed). Captain then owes the commission as usual.
  r.post('/captain/rides/:id/cash-collected', requireUser, requireCaptain, wrap(async (req, res) => {
    const ride = await Ride.findOne({ _id: req.params.id, captain: req.user._id }).catch(() => null);
    if (!ride) return res.status(404).json({ error: 'Ride not found' });
    if (!['ontrip', 'completed'].includes(ride.status)) return res.status(400).json({ error: 'You can mark cash after the trip has started' });
    if (ride.payment && ride.payment.status === 'paid') return res.status(409).json({ error: 'This ride is already paid' });
    await RidePayment.updateMany({ ride: ride._id, status: { $in: ['initiated', 'pending'] } }, { $set: { status: 'failed', reason: 'Captain collected cash', reviewedBy: 'captain', reviewedAt: new Date() } });
    ride.payment = { method: 'cash', status: ride.status === 'completed' ? 'paid' : 'unpaid' };
    rp.settle(ride);
    await ride.save();
    res.json({ ride: await rideView(ride) });
  }));

  // ---------- JazzCash gateway ----------
  const page = (title, msg, ok) => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui,sans-serif;text-align:center;padding:48px 20px;color:#14211d"><div style="font-size:48px">${ok ? '✅' : 'ℹ️'}</div><h2>${title}</h2><p>${msg}</p><p style="color:#5b6b66">You can go back to the SkarduRide app.</p></body>`;
  // The app opens this signed link; it auto-POSTs the hashed form to JazzCash's hosted page.
  r.get('/pay/jazzcash/checkout/:txnRef', wrap(async (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
    if (!jazzcash.enabled()) return res.status(404).type('html').send(page('Not available', 'JazzCash payments are not available right now.'));
    const txnRef = String(req.params.txnRef);
    if (!rp.sigOk(txnRef, req.query.sig)) return res.status(403).type('html').send(page('Link not valid', 'Please start the payment again from the app.'));
    const txn = await RidePayment.findOne({ txnRef, method: 'jazzcash', mode: 'checkout' });
    if (!txn || txn.status !== 'initiated' || (txn.expiresAt && txn.expiresAt < new Date())) return res.status(410).type('html').send(page('Link expired', 'Please start the payment again from the app.'));
    const form = jazzcash.checkoutForm({ txnRef, amountPkr: txn.amount, billRef: 'R' + String(txn.ride).slice(-12), description: `SkarduRide ride ${String(txn.ride).slice(-6)}`, returnUrl: `${base}/api/pay/jazzcash/return` });
    res.type('html').send(jazzcash.checkoutPage(form));
  }));
  // JazzCash POSTs the result here (pp_ReturnURL). Hash, merchant and amount are checked before anything is marked paid.
  async function handleCallback(fields) {
    const r = jazzcash.readResult(fields || {});
    if (!r.verified) return { ok: false, status: 'bad_hash' };
    if (process.env.JAZZCASH_MERCHANT_ID && r.merchantId && r.merchantId !== process.env.JAZZCASH_MERCHANT_ID) return { ok: false, status: 'bad_merchant' };
    const txn = await RidePayment.findOne({ txnRef: String(r.txnRef || ''), method: 'jazzcash' });
    if (!txn) return { ok: false, status: 'unknown_txn' };
    const out = await rp.applyJazzCash(txn, r);
    return { ok: true, status: out.txn.status, txn: out.txn };
  }
  r.post('/pay/jazzcash/return', wrap(async (req, res) => {
    const out = await handleCallback(req.body);
    const paid = out.ok && out.status === 'paid';
    const status = paid ? 'paid' : out.ok ? out.status : 'error';
    // Land on a page under /done so the app's WebView knows the payment flow has finished.
    res.redirect(303, `${base}/api/pay/jazzcash/done?status=${encodeURIComponent(status)}${out.txn ? '&ref=' + encodeURIComponent(out.txn.txnRef) : ''}`);
  }));
  r.get('/pay/jazzcash/done', (req, res) => {
    const s = String(req.query.status || '');
    res.type('html').send(s === 'paid' ? page('Payment received', 'Thank you! Your JazzCash payment is confirmed.', true)
      : s === 'pending' ? page('Payment processing', 'We are confirming your payment with JazzCash. It will show in the app shortly.')
      : page('Payment not completed', 'No money was taken. You can try again or pay the captain in cash.'));
  });
  // Optional server-to-server notification (IPN), if configured in the JazzCash merchant portal: same checks, JSON reply.
  r.post('/pay/jazzcash/ipn', wrap(async (req, res) => {
    const out = await handleCallback(req.body);
    res.status(out.ok ? 200 : 400).json({ ok: out.ok, status: out.status });
  }));

  // ---------- Safepay return pages for ride payments ----------
  r.get('/pay/safepay/ride/return', wrap(async (req, res) => {
    const txn = await RidePayment.findById(req.query.rp).catch(() => null);
    if (txn && txn.status === 'initiated' && safepay.enabled() && txn.tracker) { const s = await safepay.fetchPayment(txn.tracker).catch(() => null); if (s && s.paid) await rp.markPaid(txn, 'safepay'); }
    const paid = txn && txn.status === 'paid';
    res.type('html').send(page(paid ? 'Payment received' : 'Payment processing', paid ? 'Thank you! Your card payment is confirmed.' : 'We are confirming your payment. It will show in the app shortly.', paid));
  }));
  r.get('/pay/safepay/ride/cancel', (req, res) => res.type('html').send(page('Payment cancelled', 'No money was taken.')));

  return r;
};
