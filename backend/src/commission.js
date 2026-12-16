// SkarduRide commission: a share of each completed ride's fare.
// Rate: admin setting (Setting 'commission'), else env COMMISSION_RATE_PCT, else 10%.
// Each ride stores the commission at completion, so changing the rate never rewrites past rides.
//  - Cash ride: the captain collected the fare, so the captain owes the commission (pays by Easypaisa TID / Safepay).
//  - Online-paid ride: SkarduRide already holds the fare, keeps the commission automatically and owes the captain
//    the rest (captainShare), paid out by an admin (CaptainPayout).
// What a captain owes = commission on cash rides - approved payments (incl. offsets). Nothing else (no flat fee).
// Overdue limit (default Rs 2,000 or 7 days) blocks new rides until they pay (see ledger.overdueStatus).
const Setting = require('./models/Setting');
const Ride = require('./models/Ride');
const CommissionPayment = require('./models/CommissionPayment');
const CaptainPayout = require('./models/CaptainPayout');
const { isOnlinePaid, onlinePaidExpr, allocate, overdueStatus, completedAt } = require('./ledger');

const KEY = 'commission';
const envNum = (name, def, min, max) => { const n = Number(process.env[name]); return process.env[name] !== undefined && process.env[name] !== '' && Number.isFinite(n) && n >= min && n <= max ? n : def; };
const envPct = () => envNum('COMMISSION_RATE_PCT', 10, 0, 50);
const DEFAULT_PAY_TO = { easypaisaName: 'Aqeel', easypaisaNumber: '03169166529' };

async function getSettings() {
  const s = await Setting.findOne({ key: KEY }).lean();
  const v = (s && s.value) || {};
  return {
    ratePct: typeof v.ratePct === 'number' ? v.ratePct : envPct(),
    easypaisaName: v.easypaisaName || DEFAULT_PAY_TO.easypaisaName,
    easypaisaNumber: v.easypaisaNumber || DEFAULT_PAY_TO.easypaisaNumber,
    overdueMaxPkr: typeof v.overdueMaxPkr === 'number' ? v.overdueMaxPkr : envNum('OVERDUE_MAX_PKR', 2000, 0, 1e6),
    overdueMaxDays: typeof v.overdueMaxDays === 'number' ? v.overdueMaxDays : envNum('OVERDUE_MAX_DAYS', 7, 0, 365),
    updatedAt: s ? s.updatedAt : undefined,
  };
}
const bad = msg => Object.assign(new Error(msg), { status: 400 });
async function saveSettings(body) {
  const cur = await getSettings();
  const next = { ratePct: cur.ratePct, easypaisaName: cur.easypaisaName, easypaisaNumber: cur.easypaisaNumber, overdueMaxPkr: cur.overdueMaxPkr, overdueMaxDays: cur.overdueMaxDays };
  if (body.ratePct !== undefined && body.ratePct !== '') {
    const n = Math.round(Number(body.ratePct) * 10) / 10;
    if (!(n >= 0 && n <= 50)) throw bad('Commission must be between 0% and 50%');
    next.ratePct = n;
  }
  if (typeof body.easypaisaName === 'string' && body.easypaisaName.trim()) next.easypaisaName = body.easypaisaName.trim().slice(0, 60);
  if (typeof body.easypaisaNumber === 'string' && body.easypaisaNumber.trim()) {
    const num = body.easypaisaNumber.replace(/[^\d]/g, '');
    if (!/^03\d{9}$/.test(num)) throw bad('Easypaisa number must look like 03XXXXXXXXX');
    next.easypaisaNumber = num;
  }
  if (body.overdueMaxPkr !== undefined && body.overdueMaxPkr !== '') {
    const n = Math.round(Number(body.overdueMaxPkr));
    if (!(n >= 0 && n <= 1e6)) throw bad('Overdue limit must be between Rs 0 (off) and Rs 1,000,000');
    next.overdueMaxPkr = n;
  }
  if (body.overdueMaxDays !== undefined && body.overdueMaxDays !== '') {
    const n = Math.round(Number(body.overdueMaxDays));
    if (!(n >= 0 && n <= 365)) throw bad('Overdue days must be between 0 (off) and 365');
    next.overdueMaxDays = n;
  }
  await Setting.findOneAndUpdate({ key: KEY }, { $set: { value: next } }, { upsert: true, new: true });
  return getSettings();
}
const commissionFor = (fare, ratePct) => Math.round((Number(fare) || 0) * ratePct / 100);

// Stamp commission on completed rides that don't have it yet (rides from before v2.1.5), at the current rate.
async function stampMissing(filter, ratePct) {
  const rides = await Ride.find({ ...filter, status: 'completed', commission: null }).select('fare payment').lean();
  if (!rides.length) return;
  await Ride.bulkWrite(rides.map(r => {
    const c = commissionFor(r.fare, ratePct);
    const set = { commission: c, commissionRatePct: ratePct };
    if (isOnlinePaid(r)) set.captainShare = Math.max(0, (r.fare || 0) - c);
    return { updateOne: { filter: { _id: r._id }, update: { $set: set } } };
  }));
}

const paymentView = (p, admin) => ({
  id: p._id, amount: p.amount, method: p.method, status: p.status, tid: p.tid || undefined, reason: p.reason || undefined,
  createdAt: p.createdAt, reviewedAt: p.reviewedAt || undefined,
  ...(admin ? { reviewedBy: p.reviewedBy || undefined, owedAtSubmit: p.owedAtSubmit, tracker: p.tracker || undefined, safepayEnv: p.safepayEnv || undefined } : {}),
});
const payoutView = p => ({ id: p._id, share: p.share, offset: p.offset || 0, discounts: p.discounts || 0, bonuses: p.bonuses || 0, amount: p.amount, method: p.method, tid: p.tid || undefined, note: p.note || undefined, rides: (p.rides || []).length, paidAt: p.paidAt });
const payAt = p => p.reviewedAt || p.createdAt;

// Full picture for one captain. Approved payments cover the oldest cash rides first.
async function summary(captainId, opts = {}) {
  const set = opts.settings || await getSettings();
  await stampMissing({ captain: captainId }, set.ratePct);
  const [rides, payments, payouts] = await Promise.all([
    Ride.find({ captain: captainId, status: 'completed' }).sort({ 'times.completed': 1, createdAt: 1 })
      .select('fare commission commissionRatePct pickup drop distanceKm vehicleType times createdAt payment captainShare payout').lean(),
    CommissionPayment.find({ captain: captainId, status: { $ne: 'failed' } }).sort({ createdAt: -1 }).lean(),
    CaptainPayout.find({ captain: captainId }).sort({ paidAt: -1 }).limit(20).lean(),
  ]);
  const cash = rides.filter(r => !isOnlinePaid(r)), online = rides.filter(isOnlinePaid);
  const gross = rides.reduce((s, r) => s + (r.fare || 0), 0);
  const total = cash.reduce((s, r) => s + (r.commission || 0), 0);
  const kept = online.reduce((s, r) => s + (r.commission || 0), 0);
  const approvedList = payments.filter(p => p.status === 'approved');
  const pendingList = payments.filter(p => p.status === 'pending');
  const approved = approvedList.reduce((s, p) => s + p.amount, 0);
  const pending = pendingList.reduce((s, p) => s + p.amount, 0);
  const owed = Math.max(0, total - approved);
  const payable = Math.max(0, owed - pending);

  const counted = approvedList.map(p => ({ amount: p.amount, method: p.method, at: payAt(p) }));
  const { rows } = allocate(cash, counted);
  const unpaid = cash.filter(r => rows.get(String(r._id)).due > 0).map(r => ({
    id: r._id, fare: r.fare, commission: r.commission || 0, due: rows.get(String(r._id)).due, ratePct: r.commissionRatePct, pickup: r.pickup && r.pickup.name, drop: r.drop && r.drop.name,
    distanceKm: r.distanceKm, vehicleType: r.vehicleType, completedAt: completedAt(r),
  })).reverse(); // newest first
  // For the overdue clock, payments under review also count (the captain already paid, the admin hasn't checked yet).
  const withPending = allocate(cash, [...counted, ...pendingList.map(p => ({ amount: p.amount, method: p.method, at: p.createdAt }))]).rows;
  const oldest = cash.find(r => withPending.get(String(r._id)).due > 0);
  const rideShareDue = online.filter(r => !r.payout).reduce((s, r) => s + (r.captainShare || 0), 0);
  // v2.3 P5: rider discounts on cash rides + challenge bonuses are also money SkarduRide owes the captain.
  const rw = await require('./rewards').captainRewardsDue(captainId);
  const shareDue = rideShareDue + rw.due;
  const overdue = overdueStatus({ payable, shareDue, oldestDueAt: oldest ? completedAt(oldest) : null }, { maxPkr: set.overdueMaxPkr, maxDays: set.overdueMaxDays });

  return {
    ratePct: set.ratePct,
    // gross = FULL fares (rider discounts never reduce what the captain earns); net adds challenge bonuses.
    earnings: { gross, trips: rides.length, net: gross - total - kept + rw.bonusesTotal, cashTrips: cash.length, onlineTrips: online.length, bonuses: rw.bonusesTotal },
    commission: { total, paid: approved, pending, owed, payable, credit: Math.max(0, approved - total), kept },
    // shareDue (shown as "SkarduRide owes you", also by Captain 1.0) = online-ride shares + rewards owed; rideShareDue = online shares only.
    online: { trips: online.length, kept, shareDue, rideShareDue, rewardsDue: rw.due, paidOut: payouts.reduce((s, p) => s + (p.share || 0), 0), payouts: payouts.map(payoutView) },
    overdue,
    rewards: rw,
    unpaidRides: unpaid.slice(0, 50), unpaidCount: unpaid.length,
    payments: payments.filter(p => p.status !== 'initiated').slice(0, 30).map(p => paymentView(p, false)),
    payTo: { easypaisaName: set.easypaisaName, easypaisaNumber: set.easypaisaNumber, androidPackage: 'pk.com.telenor.phoenix' },
  };
}

// Owed per captain for the admin "Commission Payments" tab (one aggregation per collection).
async function overview(User) {
  const set = await getSettings();
  await stampMissing({}, set.ratePct);
  const [byRide, byPay] = await Promise.all([
    Ride.aggregate([{ $match: { status: 'completed', captain: { $ne: null } } }, { $group: {
      _id: '$captain', trips: { $sum: 1 }, gross: { $sum: '$fare' },
      total: { $sum: { $cond: [onlinePaidExpr, 0, { $ifNull: ['$commission', 0] }] } },
      kept: { $sum: { $cond: [onlinePaidExpr, { $ifNull: ['$commission', 0] }, 0] } },
      shareDue: { $sum: { $cond: [{ $and: [onlinePaidExpr, { $eq: [{ $ifNull: ['$payout', null] }, null] }] }, { $ifNull: ['$captainShare', 0] }, 0] } },
    } }]),
    CommissionPayment.aggregate([{ $match: { status: { $in: ['approved', 'pending'] } } }, { $group: { _id: { c: '$captain', s: '$status' }, sum: { $sum: '$amount' } } }]),
  ]);
  const pay = {};
  byPay.forEach(x => { const k = String(x._id.c); pay[k] = pay[k] || { approved: 0, pending: 0 }; pay[k][x._id.s] = x.sum; });
  const users = await User.find({ _id: { $in: byRide.map(r => r._id) } }).select('name phone vehicle').lean();
  const um = Object.fromEntries(users.map(u => [String(u._id), u]));
  const rwDue = await require('./rewards').rewardsDueByCaptain(); // v2.3 P5: discounts on cash rides + bonuses owed
  const rows = byRide.map(r => {
    const p = pay[String(r._id)] || { approved: 0, pending: 0 };
    const u = um[String(r._id)] || {};
    const rw = rwDue.get(String(r._id));
    return { id: r._id, name: u.name || '(deleted)', phone: u.phone || '', vehicle: u.vehicle, trips: r.trips, gross: r.gross, total: r.total, kept: r.kept, shareDue: r.shareDue + (rw ? rw.due : 0), rewardsDue: rw ? rw.due : 0, paid: p.approved, pending: p.pending, owed: Math.max(0, r.total - p.approved) };
  }).sort((a, b) => b.owed - a.owed);
  return { ratePct: set.ratePct, captains: rows, totals: rows.reduce((t, r) => ({ owed: t.owed + r.owed, paid: t.paid + r.paid, pending: t.pending + r.pending, total: t.total + r.total, kept: t.kept + r.kept, shareDue: t.shareDue + r.shareDue }), { owed: 0, paid: 0, pending: 0, total: 0, kept: 0, shareDue: 0 }) };
}

module.exports = { getSettings, saveSettings, commissionFor, summary, overview, paymentView, payoutView, stampMissing };
