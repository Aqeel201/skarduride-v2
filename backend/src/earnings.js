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
const { isOnlinePaid, allocate, overdueStatus, completedAt, periodRange, pkDayKey, pkMonthKey, lastDays, lastMonths, toCsv } = require('./ledger');

const PERIODS = ['today', 'week', 'month', 'all'];
const METHOD_LABELS = {
  online_jazzcash: 'Rider paid online · JazzCash', online_easypaisa: 'Rider paid online · Easypaisa', online_safepay: 'Rider paid online · Card (Safepay)',
  captain_easypaisa: 'Captain paid · Easypaisa', captain_safepay: 'Captain paid · Card (Safepay)', captain_offset: 'Deducted from captain payout',
};
const blank = () => ({ earned: 0, collected: 0, outstanding: 0, gross: 0, trips: 0, onlineTrips: 0, cashTrips: 0 });
const add = (t, r) => { t.earned += r.c; t.collected += r.covered; t.outstanding += r.due; t.gross += r.fare; t.trips++; r.online ? t.onlineTrips++ : t.cashTrips++; };
const groupBy = (arr, key) => arr.reduce((m, x) => { const k = String(key(x)); (m[k] = m[k] || []).push(x); return m; }, {});

/** Every completed ride with what part of its commission is collected and how (the one ledger the dashboard reads). */
async function ledgerRows() {
  const set = await commission.getSettings();
  await commission.stampMissing({}, set.ratePct);
  const [rides, pays] = await Promise.all([
    Ride.find({ status: 'completed', captain: { $ne: null } }).select('captain passenger fare commission commissionRatePct payment captainShare payout times createdAt pickup drop vehicleType distanceKm').lean(),
    CommissionPayment.find({ status: { $in: ['approved', 'pending'] } }).select('captain amount method status reviewedAt createdAt').lean(),
  ]);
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
      rows.push({ r, cap, online, c, fare: r.fare || 0, covered: a.covered, due: a.due, byMethod: a.byMethod, at: completedAt(r) });
    }
    const oldest = [...cash].sort((x, y) => completedAt(x) - completedAt(y)).find(r => withPending.get(String(r._id)).due > 0);
    perCaptain[cap] = { owedNow, pending: pendingAmt, shareDue,
      overdue: overdueStatus({ payable: Math.max(0, owedNow - pendingAmt), shareDue, oldestDueAt: oldest ? completedAt(oldest) : null }, { maxPkr: set.overdueMaxPkr, maxDays: set.overdueMaxDays }) };
  }
  return { set, rows, perCaptain };
}
const inRange = (at, rg) => (!rg.from || at >= rg.from) && at <= rg.to;

async function dashboard(period = 'month', now = Date.now()) {
  if (!PERIODS.includes(period)) period = 'month';
  const { set, rows, perCaptain } = await ledgerRows();
  const ranges = Object.fromEntries(PERIODS.map(p => [p, periodRange(p, now)]));
  const periods = Object.fromEntries(PERIODS.map(p => [p, blank()]));
  for (const x of rows) for (const p of PERIODS) if (inRange(x.at, ranges[p])) add(periods[p], x);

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
      { label: 'Commission earned (PKR)', key: 'earned' }, { label: 'Collected (PKR)', key: 'collected' }, { label: 'Outstanding in period (PKR)', key: 'outstanding' },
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
    { label: 'Fare (PKR)', get: x => x.fare }, { label: 'Rate %', get: x => x.r.commissionRatePct }, { label: 'Commission (PKR)', get: x => x.c },
    { label: 'Payment method', get: x => (x.r.payment && x.r.payment.method) || 'cash' }, { label: 'Payment status', get: x => (x.r.payment && x.r.payment.status) || 'paid' },
    { label: 'Fare collected by', get: x => (x.online ? 'SkarduRide' : 'Captain') },
    { label: 'Commission collected (PKR)', get: x => x.covered }, { label: 'Commission outstanding (PKR)', get: x => x.due },
    { label: 'Captain share (PKR)', get: x => (x.online ? x.r.captainShare || 0 : '') },
    { label: 'Payout', get: x => (x.online ? (x.r.payout ? 'paid' : 'due') : '') },
  ]);
}

// ---------- captain payouts (online-paid rides: SkarduRide owes the captain fare - commission) ----------
async function payoutList() {
  const due = await Ride.aggregate([
    { $match: { status: 'completed', payout: null, captainShare: { $gt: 0 }, 'payment.status': 'paid', 'payment.method': { $in: ['easypaisa', 'jazzcash', 'safepay'] } } },
    { $group: { _id: '$captain', rides: { $sum: 1 }, share: { $sum: '$captainShare' }, fares: { $sum: '$fare' }, oldest: { $min: '$times.completed' } } },
  ]);
  const users = await User.find({ _id: { $in: due.map(d => d._id) } }).select('name phone vehicle').lean();
  const um = Object.fromEntries(users.map(u => [String(u._id), u]));
  const set = await commission.getSettings();
  const captains = await Promise.all(due.map(async d => {
    const s = await commission.summary(d._id, { settings: set });
    const u = um[String(d._id)] || {};
    const offsetPossible = Math.min(s.commission.payable, d.share);
    return { id: d._id, name: u.name || '(deleted)', phone: u.phone || '', plate: (u.vehicle && u.vehicle.plate) || '', rides: d.rides, fares: d.fares, share: d.share,
      commissionOwed: s.commission.payable, offsetPossible, netIfOffset: d.share - offsetPossible, oldest: d.oldest };
  }));
  captains.sort((a, b) => b.share - a.share);
  return { captains, totals: { share: captains.reduce((s, c) => s + c.share, 0), captains: captains.length } };
}

const PAYOUT_METHODS = ['easypaisa', 'jazzcash', 'bank', 'cash'];
async function markPayout({ captainId, method, tid, note, offsetCommission }) {
  const bad = m => Object.assign(new Error(m), { status: 400 });
  if (!PAYOUT_METHODS.includes(method)) throw bad('Choose how you paid the captain (Easypaisa, JazzCash, bank or cash)');
  const rides = await Ride.find({ captain: captainId, status: 'completed', payout: null, captainShare: { $gt: 0 }, 'payment.status': 'paid', 'payment.method': { $in: ['easypaisa', 'jazzcash', 'safepay'] } }).select('_id captainShare').lean();
  if (!rides.length) throw bad('Nothing is due to this captain');
  const share = rides.reduce((s, r) => s + r.captainShare, 0);
  let offset = 0;
  if (offsetCommission) { const s = await commission.summary(captainId); offset = Math.min(s.commission.payable, share); }
  const amount = share - offset;
  const cleanTid = String(tid || '').replace(/\s+/g, '').toUpperCase();
  if (amount > 0 && method !== 'cash' && !/^[A-Z0-9-]{4,30}$/.test(cleanTid)) throw bad('Enter the transaction ID (TID) of the money you sent');
  const payout = await CaptainPayout.create({ captain: captainId, rides: rides.map(r => r._id), share, offset, amount, method, tid: cleanTid, note: String(note || '').trim().slice(0, 200) });
  const upd = await Ride.updateMany({ _id: { $in: rides.map(r => r._id) }, payout: null }, { $set: { payout: payout._id } });
  if (upd.modifiedCount !== rides.length) { // another admin tab paid some of them at the same moment: undo
    await Ride.updateMany({ payout: payout._id }, { $set: { payout: null } }); await payout.deleteOne();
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
