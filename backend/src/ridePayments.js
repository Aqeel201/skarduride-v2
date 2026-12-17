// Rider fare payments: which methods are on, and what happens to a ride when money arrives.
// Cash is always available. Easypaisa (rider pays the SkarduRide Easypaisa account + TID, admin approves) is on unless
// RIDER_EASYPAISA_ENABLED=false. JazzCash and Safepay show only when their env flags + keys are set.
const crypto = require('crypto');
const Ride = require('./models/Ride');
const RidePayment = require('./models/RidePayment');
const commission = require('./commission');
const jazzcash = require('./jazzcash');
const safepay = require('./safepay');
const { ONLINE_METHODS, isOnlinePaid } = require('./ledger');
const riderPays = r => Math.max(0, (r.fare || 0) - (r.discount || 0)); // v2.3 P5: what the rider pays after a discount
const push = require('./push');
const manualPay = require('./manualPay');

const easypaisaOn = () => process.env.RIDER_EASYPAISA_ENABLED !== 'false';

// opts.manualPay: the app understands the 'manual' option (X-SR-Features: manualpay). Older apps (v2.1.5 / v2.2 / v2.3)
// draw a badge per method id and would crash on an unknown id, so they never get it.
async function methods(opts = {}) {
  const set = await commission.getSettings();
  const list = [{ id: 'cash' }];
  if (opts.manualPay) { const m = await manualPay.option(); if (m) list.push(m); }
  if (easypaisaOn()) list.push({ id: 'easypaisa', payTo: { name: set.easypaisaName, number: set.easypaisaNumber, androidPackage: 'pk.com.telenor.phoenix' } });
  if (jazzcash.enabled()) list.push({ id: 'jazzcash', env: jazzcash.env(), checkout: true, wallet: true });
  if (safepay.enabled()) list.push({ id: 'safepay', env: safepay.env() });
  return list;
}
// Server-side check (what the server accepts), independent of which app asks.
async function isAvailable(method) { return (await methods({ manualPay: true })).some(m => m.id === method); }

/** After completion or payment: online-paid rides keep the commission and record the captain's share. */
function settle(ride) {
  if (!ride.payment) ride.payment = { method: 'cash', status: 'unpaid' };
  if (ride.status !== 'completed') return ride;
  if (isOnlinePaid(ride)) {
    ride.payment.collectedBy = 'skarduride';
    if (ride.commission != null) {
      // v2.3 P5: the captain's share is always the FULL fare - commission, even when the rider got a discount
      // (SkarduRide received fare - discount and absorbs the discount).
      let share = (ride.fare || 0) - ride.commission;
      // Rare: the ride first counted as cash and its discount was already paid to the captain in a payout, then the
      // rider paid online. The captain already has the discount, so the share is reduced by it and becomes due again.
      if (ride.payout && ride.discount > 0 && ride.captainShare == null) { share -= ride.discount; ride.payout = null; }
      ride.captainShare = Math.max(0, share);
    }
  } else if ((ride.payment.method || 'cash') === 'cash' && ride.payment.status !== 'paid') {
    ride.payment.status = 'paid'; ride.payment.collectedBy = 'captain'; ride.payment.amount = riderPays(ride); ride.payment.paidAt = new Date();
  }
  return ride;
}

/** Money for this attempt is confirmed. Returns { ride, duplicate }. */
async function markPaid(txn, by, extra = {}) {
  const ride = await Ride.findById(txn.ride);
  txn.status = 'paid'; txn.reviewedBy = by; txn.reviewedAt = new Date(); Object.assign(txn, extra);
  if (!ride) { await txn.save(); return { ride: null, duplicate: false }; }
  if (ride.payment && ride.payment.status === 'paid' && String(ride.payment.txn || '') !== String(txn._id)) {
    // Ride was already settled (paid another way or cash collected): keep the record so the admin can refund it.
    txn.reason = 'Ride was already paid. Refund this payment to the rider.';
    await txn.save();
    return { ride, duplicate: true };
  }
  ride.payment = { method: txn.method, channel: txn.channel || undefined, status: 'paid', collectedBy: 'skarduride',
    amount: txn.amount, reference: txn.txnRef || txn.tid || txn.tracker, paidAt: new Date(), txn: txn._id };
  settle(ride);
  await Promise.all([txn.save(), ride.save()]);
  // Rider: "approved" for an Easypaisa TID an admin checked, "received" for JazzCash/Safepay. Captain: don't take cash.
  const method = methodLabel(txn), data = { rideId: String(ride._id) };
  await push.safe(Promise.all([
    push.toUsers([ride.passenger], 'customer', by === 'admin' ? 'paymentApproved' : 'paymentReceived', { amount: txn.amount, method, tid: txn.tid || '' }, data),
    ride.captain ? push.toUsers([ride.captain], 'captain', 'riderPaidOnline', { amount: txn.amount, method }, data) : null,
  ]));
  return { ride, duplicate: false };
}

// Push / message label: 'Easypaisa', 'JazzCash', 'card', or for a manual transfer 'bank transfer' / 'Easypaisa' / 'JazzCash'.
const methodLabel = t => (t.method === 'manual' ? (t.channel === 'bank' ? 'bank transfer' : push.METHOD[t.channel] || 'online transfer') : push.METHOD[t.method] || t.method);

async function markFailed(txn, reason, by, extra = {}) {
  txn.status = by === 'admin' ? 'rejected' : 'failed'; txn.reason = String(reason || '').slice(0, 300); txn.reviewedBy = by; txn.reviewedAt = new Date(); Object.assign(txn, extra);
  await txn.save();
  const ride = await Ride.findById(txn.ride);
  if (ride && ride.payment && String(ride.payment.txn || '') === String(txn._id) && ride.payment.status !== 'paid') {
    ride.payment.status = 'failed'; await ride.save();
  }
  if (by === 'admin') await push.notify(txn.passenger, 'customer', 'paymentRejected', { amount: txn.amount, reason: txn.reason }, { rideId: String(txn.ride) });
  return ride;
}

/** Apply a JazzCash result (callback, wallet API reply or inquiry) to an attempt. Idempotent. */
async function applyJazzCash(txn, r) {
  if (!txn || txn.status === 'paid' || txn.status === 'rejected') return { txn, ride: null };
  const extra = { responseCode: r.code, responseMessage: (r.message || '').slice(0, 200), verified: r.verified === true };
  if (r.amountPaisa !== undefined && r.amountPaisa !== null && r.amountPaisa !== '' && Number(r.amountPaisa) !== Math.round(txn.amount * 100)) {
    const ride = await markFailed(txn, 'Amount mismatch', 'jazzcash', extra); return { txn, ride };
  }
  if (r.status === 'paid') { const { ride } = await markPaid(txn, 'jazzcash', extra); return { txn, ride }; }
  if (r.status === 'pending') {
    Object.assign(txn, extra, { status: 'pending' }); await txn.save();
    const ride = await Ride.findById(txn.ride);
    if (ride && ride.payment && ride.payment.status !== 'paid') { ride.payment.status = 'pending'; ride.payment.txn = txn._id; await ride.save(); }
    return { txn, ride };
  }
  const ride = await markFailed(txn, r.message || ('JazzCash code ' + r.code), 'jazzcash', extra);
  return { txn, ride };
}

/** Link a new attempt to the ride (method + pending state). */
async function attach(ride, txn, status = 'pending') {
  ride.payment = { method: txn.method, channel: txn.channel || undefined, status, txn: txn._id, amount: txn.amount, reference: txn.txnRef || txn.tid || txn.tracker };
  await ride.save();
}

// Signed link for the hosted checkout page (so only the rider's app can open it).
const linkSecret = () => process.env.JWT_SECRET || 'dev';
const checkoutSig = txnRef => crypto.createHmac('sha256', linkSecret()).update('jc:' + txnRef).digest('hex').slice(0, 32);
const sigOk = (txnRef, sig) => { const a = Buffer.from(checkoutSig(txnRef)), b = Buffer.from(String(sig || '')); return a.length === b.length && crypto.timingSafeEqual(a, b); };

const view = p => p && ({ id: p._id, method: p.method, channel: p.channel || undefined, hasProof: p.proof ? true : undefined, mode: p.mode || undefined, amount: p.amount, status: p.status, tid: p.tid || undefined, txnRef: p.txnRef || undefined,
  reason: p.reason || undefined, responseCode: p.responseCode || undefined, createdAt: p.createdAt, reviewedAt: p.reviewedAt || undefined });

module.exports = { methodLabel, riderPays, methods, isAvailable, settle, markPaid, markFailed, applyJazzCash, attach, checkoutSig, sigOk, view, ONLINE_METHODS };
