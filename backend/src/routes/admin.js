// Admin: owner Earnings dashboard, CSV export, captain payouts, and rider Easypaisa fare payments to review.
const express = require('express');
const RidePayment = require('../models/RidePayment');
const earnings = require('../earnings');
const rp = require('../ridePayments');
const jazzcash = require('../jazzcash');
const safepay = require('../safepay');
const push = require('../push');
const manualPay = require('../manualPay');
const media = require('../media');
// Rider payments an admin reviews by hand: Easypaisa TID (v2.2) and manual bank / Raast / wallet transfers (2026-12-16).
const REVIEWED = ['easypaisa', 'manual'];

module.exports = function adminMoneyRoutes({ requireAdmin, wrap }) {
  const r = express.Router();
  const fail = (res, e) => { if (e.status) return res.status(e.status).json({ error: e.message }); throw e; };

  r.get('/admin/earnings', requireAdmin, wrap(async (req, res) => res.json(await earnings.dashboard(String(req.query.period || 'month')))));
  r.get('/admin/earnings/export.csv', requireAdmin, wrap(async (req, res) => {
    const period = earnings.PERIODS.includes(req.query.period) ? req.query.period : 'month';
    const type = req.query.type === 'captains' ? 'captains' : 'rides';
    const csv = await earnings.exportCsv(period, type);
    const day = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="skarduride-${type}-${period}-${day}.csv"`, 'Cache-Control': 'no-store' });
    res.send('\ufeff' + csv); // BOM so Excel reads UTF-8
  }));

  // Which gateways are switched on (never the keys).
  r.get('/admin/payments/config', requireAdmin, wrap(async (req, res) => res.json({
    jazzcash: { enabled: jazzcash.enabled(), env: jazzcash.env() }, safepay: { enabled: safepay.enabled(), env: safepay.env() },
    easypaisa: { enabled: process.env.RIDER_EASYPAISA_ENABLED !== 'false' },
    manual: { enabled: !!(await manualPay.option()), env: manualPay.envOn() },
  })));

  // Manual transfer receiving accounts (bank / IBAN / Raast, Easypaisa, JazzCash). Shown to riders in the app; empty = hidden.
  r.get('/admin/manual-pay/settings', requireAdmin, wrap(async (req, res) => {
    const s = await manualPay.getSettings();
    res.json({ settings: s, accounts: manualPay.accounts(s) });
  }));
  r.put('/admin/manual-pay/settings', requireAdmin, wrap(async (req, res) => {
    try { const s = await manualPay.saveSettings(req.body || {}); res.json({ settings: s, accounts: manualPay.accounts(s) }); }
    catch (e) { fail(res, e); }
  }));

  // Captain payouts: share of online-paid rides that SkarduRide owes captains.
  r.get('/admin/payouts', requireAdmin, wrap(async (req, res) => res.json(await earnings.payoutList())));
  r.get('/admin/payouts/history', requireAdmin, wrap(async (req, res) => res.json({ payouts: await earnings.payoutHistory() })));
  r.post('/admin/payouts', requireAdmin, wrap(async (req, res) => {
    try {
      const b = req.body || {};
      const p = await earnings.markPayout({ captainId: String(b.captainId || ''), method: b.method, tid: b.tid, note: b.note, offsetCommission: !!b.offsetCommission });
      await push.notify(p.captain, 'captain', 'payoutSent', { amount: p.amount, offset: p.offset, method: push.METHOD[p.method] || p.method, tid: p.tid || '' }, { payoutId: String(p._id) });
      res.status(201).json({ ok: true, payout: { id: p._id, share: p.share, offset: p.offset, amount: p.amount, method: p.method, tid: p.tid || undefined, rides: p.rides.length } });
    } catch (e) { if (e.name === 'CastError') return res.status(400).json({ error: 'Unknown captain' }); fail(res, e); }
  }));

  // Rider fare payments (Easypaisa TIDs wait for review here; JazzCash/Safepay are settled automatically).
  r.get('/admin/ride-payments', requireAdmin, wrap(async (req, res) => {
    const status = ['pending', 'paid', 'rejected', 'failed', 'all'].includes(req.query.status) ? req.query.status : 'pending';
    const q = status === 'all' ? { status: { $ne: 'initiated' } } : { status };
    const [list, counts] = await Promise.all([
      RidePayment.find(q).sort({ createdAt: status === 'pending' ? 1 : -1 }).limit(300).populate('passenger', 'name phone').populate('ride', 'fare pickup drop status captain').lean(),
      RidePayment.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    ]);
    const c = { pending: 0, paid: 0, rejected: 0, failed: 0 }; counts.forEach(x => { if (x._id in c) c[x._id] = x.n; });
    res.json({ status, counts: c, payments: list.map(p => ({ ...rp.view(p), env: p.env || undefined, verified: p.verified, reviewedBy: p.reviewedBy || undefined,
      payTo: p.payTo || undefined, proofUrl: p.proof ? media.signedPath(p.proof) : undefined, reviewable: p.status === 'pending' && REVIEWED.includes(p.method),
      passenger: p.passenger ? { name: p.passenger.name, phone: p.passenger.phone } : null,
      ride: p.ride ? { id: p.ride._id, fare: p.ride.fare, status: p.ride.status, pickup: p.ride.pickup && p.ride.pickup.name, drop: p.ride.drop && p.ride.drop.name } : null })) });
  }));
  r.post('/admin/ride-payments/:id/approve', requireAdmin, wrap(async (req, res) => {
    const txn = await RidePayment.findOne({ _id: req.params.id, status: 'pending', method: { $in: REVIEWED } }).catch(() => null);
    if (!txn) return res.status(400).json({ error: 'Only pending Easypaisa / transfer payments can be approved' });
    const { ride, duplicate } = await rp.markPaid(txn, 'admin');
    res.json({ ok: true, payment: rp.view(txn), duplicate, ridePayment: ride ? ride.payment.status : undefined, captainShare: ride ? ride.captainShare : undefined });
  }));
  r.post('/admin/ride-payments/:id/reject', requireAdmin, wrap(async (req, res) => {
    const reason = String((req.body && req.body.reason) || '').trim().slice(0, 300);
    if (reason.length < 3) return res.status(400).json({ error: 'Write a reason so the rider knows what was wrong' });
    const txn = await RidePayment.findOne({ _id: req.params.id, status: 'pending', method: { $in: REVIEWED } }).catch(() => null);
    if (!txn) return res.status(400).json({ error: 'Only pending Easypaisa / transfer payments can be rejected' });
    await rp.markFailed(txn, reason, 'admin');
    res.json({ ok: true, payment: rp.view(txn) });
  }));
  return r;
};
