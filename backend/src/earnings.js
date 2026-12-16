// Owner "Earnings" dashboard: SkarduRide's commission earned / collected / outstanding, per period and per captain,
// how it was collected, daily/monthly series, CSV export, and captain payouts for online-paid rides.
//   earned      = commission on rides completed in the period
//   collected   = part of that already in SkarduRide's hands (online-paid rides + captain payments, oldest rides first)
//   outstanding = earned - collected (commission captains still have to pay on cash rides)
const Ride = require('./models/Ride');
const User = require('./models/User');
const CommissionPayment = require('./models/CommissionPayment');
const CaptainPayout = require('./models/CaptainPayout');
const commission = require('./commission');
const rewards = require('./rewards');
const CaptainBonus = require('./models/CaptainBonus');
const { ONLINE_METHODS, isOnlinePaid, allocate, overdueStatus, completedAt, periodRange, pkDayKey, pkMonthKey, lastDays, lastMonths, toCsv } = require('./ledger');

const PERIODS = ['today', 'week', 'month', 'all'];
const METHOD_LABELS = {
  online_jazzcash: 'Rider paid online · JazzCash', online_easypaisa: 'Rider paid online · Easypaisa', online_safepay: 'Rider paid online · Card (Safepay)', online_manual: 'Rider paid online · Bank / wallet transfer',
  captain_easypaisa: 'Captain paid · Easypaisa', captain_safepay: 'Captain paid · Card (Safepay)', captain_offset: 'Deducted from captain payout',
};
// v2.3 P5: discounts = rider welcome discounts SkarduRide absorbed, bonuses = captain challenge bonuses; net = earned - both.
const blank = () => ({ earned: 0, collected: 0, outstanding: 0, gross: 0, trips: 0, onlineTrips: 0, cashTrips: 0, discounts: 0, discountRides: 0, bonuses: 0, net: 0 });
const add = (t, r) => { t.earned += r.c; t.collected += r.covered; t.outstanding += r.due; t.gross += r.fare; t.trips++; r.online ? t.onlineTrips++ : t.cashTrips++; if (r.d > 0) { t.discounts += r.d; t.discountRides++; } t.net = t.earned - t.discounts - t.bonuses; };
const addBonus = (t, b) => { t.bonuses += b.amount; t.net = t.earned - t.discounts - t.bonuses; };
const groupBy = (arr, key) => arr.reduce((m, x) => { const k = String(key(x)); (m[k] = m[k] || []).push(x); return m; }, {});

/** Every completed ride with what part of its commission is collected and how (the one ledger the dashboard reads). */
async function ledgerRows() {
  const set = await commission.getSettings();
  await commission.stampMissing({}, set.ratePct);
  const [rides, pays] = await Promise.all([
    Ride.find({ status: 'completed', captain: { $ne: null } }).select('captain passenger fare discount reward commission commissionRatePct payment captainShare payout times createdAt pickup drop vehicleType distanceKm status').lean(),
    CommissionPayment.find({ status: { $in: ['approved', 'pending'] } }).select('captain amount method status reviewedAt createdAt').lean(),
  ]);
  const [rwDue, bonuses] = await Promise.all([rewards.rewardsDueByCaptain(), CaptainBonus.find().select('captain amount createdAt payout').lean()]);
  const ridesBy = groupBy(rides, r => r.captain), paysBy = groupBy(pays, p => p.captain);
  const rows = [], perCaptain = {};
  for (const [cap, list] of Object.entries(ridesBy)) {
    const cash = list.filter(r => !isOnlinePaid(r));
    const ps = paysBy[cap] || [];
    const approved = ps.filter(p => p.status === 'approved').map(p => ({ amount: p.amount, method: 'captain_' + p.method, at: p.reviewedAt || p.createdAt }));
    const pendingAmt = ps.filter(p => p.status === 'pending').reduce((s, p) => s + p.amount, 0);
    const { rows: alloc } = allocate(cash, approved);
    const withPending = allocate(cash, [...approved, ...ps.filter(p => p.status === 'pending').map(p => ({ amount: p.amount, method: 'pending', at: p.createdAt }))]).rows;
    let owedNow = 0, shareDue = 0;
    for (const r of list) {
      const online = isOnlinePaid(r), c = r.commission || 0;
      const a = online ? { covered: c, due: 0, byMethod: { ['online_' + r.payment.method]: c } } : alloc.get(String(r._id));
      if (!online) owedNow += a.due;
      if (online && !r.payout) shareDue += r.captainShare || 0;
      rows.push({ r, cap, online, c, d: r.discount || 0, fare: r.fare || 0, covered: a.covered, due: a.due, byMethod: a.byMethod, at: completedAt(r) });
    }
    const oldest = [...cash].sort((x, y) => completedAt(x) - completedAt(y)).find(r => withPending.get(String(r._id)).due > 0);
    shareDue += (rwDue.get(cap) || { due: 0 }).due; // v2.3 P5: rewards SkarduRide owes the captain count like a share due
    perCaptain[cap] = { owedNow, pending: pendingAmt, shareDue,
      overdue: overdueStatus({ payable: Math.max(0, owedNow - pendingAmt), shareDue, oldestDueAt: oldest ? completedAt(oldest) : null }, { maxPkr: set.overdueMaxPkr, maxDays: set.overdueMaxDays }) };
  }
  return { set, rows, perCaptain, bonuses };
}
const inRange = (at, rg) => (!rg.from || at >= rg.from) && at <= rg.to;

async function dashboard(period = 'month', now = Date.now()) {
  if (!PERIODS.includes(period)) period = 'month';
  const { set, rows, perCaptain, bonuses } = await ledgerRows();
  const ranges = Object.fromEntries(PERIODS.map(p => [p, periodRange(p, now)]));
  const periods = Object.fromEntries(PERIODS.map(p => [p, blank()]));
  for (const x of rows) for (const p of PERIODS) if (inRange(x.at, ranges[p])) add(periods[p], x);
  for (const b of bonuses) for (const p of PERIODS) if (inRange(new Date(b.createdAt), ranges[p])) addBonus(periods[p], b);

  const rg = ranges[period];
  const sel = rows.filter(x => inRange(x.at, rg));
  const methods = {};
  sel.forEach(x => Object.entries(x.byMethod).forEach(([k, v]) => { methods[k] = (methods[k] || 0) + v; }));
  const capRows = groupBy(sel, x => x.cap);
  const capIds = [...new Set([...Object.keys(capRows), ...Object.keys(perCaptain)])];
  const users = await User.find({ _id: { $in: capIds } }).select('name phone vehicle').lean();
  const um = Object.fromEntries(users.map(u => [String(u._id), u]));
  const captains = capIds.map(id => {
    const t = blank(); (capRows[id] || []).forEach(x => add(t, x));
    bonuses.filter(b => String(b.captain) === id && inRange(new Date(b.createdAt), rg)).forEach(b => addBonus(t, b));
    const pc = perCaptain[id] || { owedNow: 0, pending: 0, shareDue: 0, overdue: null };
    const u = um[id] || {};
    return { id, name: u.name || '(deleted)', phone: u.phone || '', plate: (u.vehicle && u.vehicle.plate) || '', ...t, owedNow: pc.owedNow, pending: pc.pending, shareDue: pc.shareDue, overdue: pc.overdue };
  }).filter(c => c.trips > 0 || c.owedNow > 0 || c.shareDue > 0).sort((a, b) => b.earned - a.earned || b.owedNow - a.owedNow);

  const days = lastDays(30, now), months = lastMonths(12, now);
  const daily = Object.fromEntries(days.map(d => [d, { date: d, earned: 0, collected: 0, outstanding: 0, trips: 0 }]));
  const monthly = Object.fromEntries(months.map(m => [m, { month: m, earned: 0, collected: 0, outstanding: 0, trips: 0 }]));
  for (const x of rows) {
    const d = daily[pkDayKey(x.at)], m = monthly[pkMonthKey(x.at)];
    for (const b of [d, m]) if (b) { b.earned += x.c; b.collected += x.covered; b.outstanding += x.due; b.trips++; }
  }
  const totalsNow = Object.values(perCaptain).reduce((t, c) => ({ owed: t.owed + c.owedNow, pending: t.pending + c.pending, shareDue: t.shareDue + c.shareDue, blocked: t.blocked + (c.overdue && c.overdue.blocked ? 1 : 0), warned: t.warned + (c.overdue && c.overdue.warn ? 1 : 0) }), { owed: 0, pending: 0, shareDue: 0, blocked: 0, warned: 0 });
  return {
    period, from: rg.from, to: rg.to, ratePct: set.ratePct, overdueLimit: { maxPkr: set.overdueMaxPkr, maxDays: set.overdueMaxDays },
    periods, captains,
    methods: Object.entries(methods).filter(([, v]) => v > 0).map(([key, amount]) => ({ key, label: METHOD_LABELS[key] || key, amount })).sort((a, b) => b.amount - a.amount),
    series: { daily: Object.values(daily), monthly: Object.values(monthly) },
    now: totalsNow,
  };
}

const PK_FMT = d => { const p = new Date(new Date(d).getTime() + 5 * 3600e3).toISOString(); return p.slice(0, 10) + ' ' + p.slice(11, 16); };
async function exportCsv(period = 'month', type = 'rides', now = Date.now()) {
  if (!PERIODS.includes(period)) period = 'month';
  if (type === 'captains') {
    const d = await dashboard(period, now);
    return toCsv(d.captains, [
      { label: 'Captain', key: 'name' }, { label: 'Phone', key: 'phone' }, { label: 'Plate', key: 'plate' }, { label: 'Completed rides', key: 'trips' },
      { label: 'Cash rides', key: 'cashTrips' }, { label: 'Online rides', key: 'onlineTrips' }, { label: 'Gross fares (PKR)', key: 'gross' },
      { label: 'Commission earned (PKR)', key: 'earned' }, { label: 'Rider discounts (PKR)', key: 'discounts' }, { label: 'Challenge bonuses (PKR)', key: 'bonuses' }, { label: 'Net after rewards (PKR)', key: 'net' }, { label: 'Collected (PKR)', key: 'collected' }, { label: 'Outstanding in period (PKR)', key: 'outstanding' },
      { label: 'Owed now, all time (PKR)', key: 'owedNow' }, { label: 'Under review (PKR)', key: 'pending' }, { label: 'Payout due to captain (PKR)', key: 'shareDue' },
      { label: 'Blocked (overdue)', get: c => (c.overdue && c.overdue.blocked ? 'yes' : 'no') },
    ]);
  }
  const { rows } = await ledgerRows();
  const rg = periodRange(period, now);
  const sel = rows.filter(x => inRange(x.at, rg)).sort((a, b) => b.at - a.at);
  const ids = [...new Set(sel.map(x => x.cap))];
  const users = await User.find({ _id: { $in: ids } }).select('name phone').lean();
  const um = Object.fromEntries(users.map(u => [String(u._id), u]));
  return toCsv(sel, [
    { label: 'Completed (PKT)', get: x => PK_FMT(x.at) }, { label: 'Ride ID', get: x => String(x.r._id) },
    { label: 'Captain', get: x => (um[x.cap] || {}).name || '' }, { label: 'Captain phone', get: x => (um[x.cap] || {}).phone || '' },
    { label: 'Pickup', get: x => (x.r.pickup && x.r.pickup.name) || '' }, { label: 'Drop', get: x => (x.r.drop && x.r.drop.name) || '' },
    { label: 'Fare (PKR)', get: x => x.fare }, { label: 'Rider discount (PKR)', get: x => x.d || 0 }, { label: 'Rider paid (PKR)', get: x => Math.max(0, x.fare - (x.d || 0)) }, { label: 'Rate %', get: x => x.r.commissionRatePct }, { label: 'Commission (PKR)', get: x => x.c },
    { label: 'Payment method', get: x => (x.r.payment && x.r.payment.method) || 'cash' }, { label: 'Payment status', get: x => (x.r.payment && x.r.payment.status) || 'paid' },
    { label: 'Fare collected by', get: x => (x.online ? 'SkarduRide' : 'Captain') },
    { label: 'Commission collected (PKR)', get: x => x.covered }, { label: 'Commission outstanding (PKR)', get: x => x.due },
    { label: 'Captain share (PKR)', get: x => (x.online ? x.r.captainShare || 0 : '') },
    { label: 'Payout', get: x => (x.online || x.d > 0 ? (x.r.payout ? 'paid' : 'due') : '') },
  ]);
}

// ---------- captain payouts (online-paid rides: SkarduRide owes the captain fare - commission) ----------
// v2.3 P5: what is due also includes rider discounts on cash rides and challenge bonuses (paid from SkarduRide's share).
const ONLINE_DUE = { status: 'completed', payout: null, captainShare: { $gt: 0 }, 'payment.status': 'paid', 'payment.method': { $in: ONLINE_METHODS } };
async function dueItems(captainId) {
  const [online, disc, bonuses] = await Promise.all([
    Ride.find({ ...ONLINE_DUE, captain: captainId }).select('_id captainShare fare times').lean(),
    Ride.find({ captain: captainId, status: 'completed', discount: { $gt: 0 }, payout: null }).select('_id discount payment status times').lean(),
    CaptainBonus.find({ captain: captainId, payout: null }).select('_id amount').lean(),
  ]);
  const discRides = disc.filter(r => rewards.discountOwed(r) > 0);
  return { online, discRides, bonuses, rideShare: online.reduce((s, r) => s + r.captainShare, 0), discounts: discRides.reduce((s, r) => s + rewards.discountOwed(r), 0), bonusTotal: bonuses.reduce((s, b) => s + b.amount, 0) };
}
async function payoutList() {
  const due = await Ride.aggregate([
    { $match: ONLINE_DUE },
    { $group: { _id: '$captain', rides: { $sum: 1 }, share: { $sum: '$captainShare' }, fares: { $sum: '$fare' }, oldest: { $min: '$times.completed' } } },
  ]);
  const rwDue = await rewards.rewardsDueByCaptain();
  const ids = [...new Set([...due.map(d => String(d._id)), ...[...rwDue.keys()]])];
  const byId = Object.fromEntries(due.map(d => [String(d._id), d]));
  const users = await User.find({ _id: { $in: ids } }).select('name phone vehicle').lean();
  const um = Object.fromEntries(users.map(u => [String(u._id), u]));
  const set = await commission.getSettings();
  const captains = await Promise.all(ids.map(async id => {
    const d = byId[id] || { rides: 0, share: 0, fares: 0, oldest: null };
    const rw = rwDue.get(id) || { discountDue: 0, bonusDue: 0, due: 0 };
    const s = await commission.summary(id, { settings: set });
    const u = um[id] || {};
    const share = d.share + rw.due;
    const offsetPossible = Math.min(s.commission.payable, share);
    return { id, name: u.name || '(deleted)', phone: u.phone || '', plate: (u.vehicle && u.vehicle.plate) || '', rides: d.rides, fares: d.fares, rideShare: d.share,
      discounts: rw.discountDue, bonuses: rw.bonusDue, share, commissionOwed: s.commission.payable, offsetPossible, netIfOffset: share - offsetPossible, oldest: d.oldest };
  }));
  const list = captains.filter(c => c.share > 0).sort((a, b) => b.share - a.share);
  return { captains: list, totals: { share: list.reduce((s, c) => s + c.share, 0), captains: list.length, discounts: list.reduce((s, c) => s + c.discounts, 0), bonuses: list.reduce((s, c) => s + c.bonuses, 0) } };
}

const PAYOUT_METHODS = ['easypaisa', 'jazzcash', 'bank', 'cash'];
async function markPayout({ captainId, method, tid, note, offsetCommission }) {
  const bad = m => Object.assign(new Error(m), { status: 400 });
  if (!PAYOUT_METHODS.includes(method)) throw bad('Choose how you paid the captain (Easypaisa, JazzCash, bank or cash)');
  const items = await dueItems(captainId);
  const rides = [...items.online, ...items.discRides];
  const share = items.rideShare + items.discounts + items.bonusTotal;
  if (!(share > 0)) throw bad('Nothing is due to this captain');
  let offset = 0;
  if (offsetCommission) { const s = await commission.summary(captainId); offset = Math.min(s.commission.payable, share); }
  const amount = share - offset;
  const cleanTid = String(tid || '').replace(/\s+/g, '').toUpperCase();
  if (amount > 0 && method !== 'cash' && !/^[A-Z0-9-]{4,30}$/.test(cleanTid)) throw bad('Enter the transaction ID (TID) of the money you sent');
  const bonusIds = items.bonuses.map(b => b._id);
  const payout = await CaptainPayout.create({ captain: captainId, rides: rides.map(r => r._id), share, offset, amount, method, tid: cleanTid, note: String(note || '').trim().slice(0, 200),
    discounts: items.discounts, bonuses: items.bonusTotal, bonusIds });
  const upd = await Ride.updateMany({ _id: { $in: rides.map(r => r._id) }, payout: null }, { $set: { payout: payout._id } });
  const updB = bonusIds.length ? await CaptainBonus.updateMany({ _id: { $in: bonusIds }, payout: null }, { $set: { payout: payout._id } }) : { modifiedCount: 0 };
  if (upd.modifiedCount !== rides.length || updB.modifiedCount !== bonusIds.length) { // another admin tab paid some of them at the same moment: undo
    await Ride.updateMany({ payout: payout._id }, { $set: { payout: null } }); await CaptainBonus.updateMany({ payout: payout._id }, { $set: { payout: null } }); await payout.deleteOne();
    throw Object.assign(new Error('These rides were just paid in another window. Refresh and try again.'), { status: 409 });
  }
  if (offset > 0) await CommissionPayment.create({ captain: captainId, amount: offset, method: 'offset', status: 'approved', reviewedBy: 'admin', reviewedAt: new Date(), payout: payout._id });
  return payout;
}
async function payoutHistory(limit = 100) {
  const list = await CaptainPayout.find().sort({ paidAt: -1 }).limit(limit).populate('captain', 'name phone').lean();
  return list.map(p => ({ ...commission.payoutView(p), captain: p.captain ? { id: p.captain._id, name: p.captain.name, phone: p.captain.phone } : null }));
}

module.exports = { dashboard, exportCsv, payoutList, markPayout, payoutHistory, PERIODS, METHOD_LABELS };
