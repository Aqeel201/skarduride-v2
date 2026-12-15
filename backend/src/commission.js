// SkarduRide commission: a share of each completed ride's fare that the captain owes SkarduRide.
// Rate: admin setting (Setting 'commission'), else env COMMISSION_RATE_PCT, else 10%.
// Each ride stores the commission at completion, so changing the rate never rewrites past rides.
// What a captain owes = commission on completed rides - approved payments. Nothing else (no flat fee).
const Setting = require('./models/Setting');
const Ride = require('./models/Ride');
const CommissionPayment = require('./models/CommissionPayment');

const KEY = 'commission';
const envPct = () => { const n = Number(process.env.COMMISSION_RATE_PCT); return Number.isFinite(n) && n >= 0 && n <= 50 ? n : 10; };
const DEFAULT_PAY_TO = { easypaisaName: 'Aqeel', easypaisaNumber: '03169166529' };

async function getSettings() {
  const s = await Setting.findOne({ key: KEY }).lean();
  const v = (s && s.value) || {};
  return {
    ratePct: typeof v.ratePct === 'number' ? v.ratePct : envPct(),
    easypaisaName: v.easypaisaName || DEFAULT_PAY_TO.easypaisaName,
    easypaisaNumber: v.easypaisaNumber || DEFAULT_PAY_TO.easypaisaNumber,
    updatedAt: s ? s.updatedAt : undefined,
  };
}
async function saveSettings(body) {
  const cur = await getSettings();
  const next = { ratePct: cur.ratePct, easypaisaName: cur.easypaisaName, easypaisaNumber: cur.easypaisaNumber };
  if (body.ratePct !== undefined && body.ratePct !== '') {
    const n = Math.round(Number(body.ratePct) * 10) / 10;
    if (!(n >= 0 && n <= 50)) throw Object.assign(new Error('Commission must be between 0% and 50%'), { status: 400 });
    next.ratePct = n;
  }
  if (typeof body.easypaisaName === 'string' && body.easypaisaName.trim()) next.easypaisaName = body.easypaisaName.trim().slice(0, 60);
  if (typeof body.easypaisaNumber === 'string' && body.easypaisaNumber.trim()) {
    const num = body.easypaisaNumber.replace(/[^\d]/g, '');
    if (!/^03\d{9}$/.test(num)) throw Object.assign(new Error('Easypaisa number must look like 03XXXXXXXXX'), { status: 400 });
    next.easypaisaNumber = num;
  }
  await Setting.findOneAndUpdate({ key: KEY }, { $set: { value: next } }, { upsert: true, new: true });
  return getSettings();
}
const commissionFor = (fare, ratePct) => Math.round((Number(fare) || 0) * ratePct / 100);

// Stamp commission on completed rides that don't have it yet (rides from before v2.1.5), at the current rate.
async function stampMissing(filter, ratePct) {
  const rides = await Ride.find({ ...filter, status: 'completed', commission: null }).select('fare').lean();
  if (!rides.length) return;
  await Ride.bulkWrite(rides.map(r => ({ updateOne: { filter: { _id: r._id }, update: { $set: { commission: commissionFor(r.fare, ratePct), commissionRatePct: ratePct } } } })));
}

const paymentView = (p, admin) => ({
  id: p._id, amount: p.amount, method: p.method, status: p.status, tid: p.tid || undefined, reason: p.reason || undefined,
  createdAt: p.createdAt, reviewedAt: p.reviewedAt || undefined,
  ...(admin ? { reviewedBy: p.reviewedBy || undefined, owedAtSubmit: p.owedAtSubmit, tracker: p.tracker || undefined, safepayEnv: p.safepayEnv || undefined } : {}),
});

// Full picture for one captain. Approved payments cover the oldest rides first.
async function summary(captainId) {
  const set = await getSettings();
  await stampMissing({ captain: captainId }, set.ratePct);
  const [rides, payments] = await Promise.all([
    Ride.find({ captain: captainId, status: 'completed' }).sort({ 'times.completed': 1, createdAt: 1 })
      .select('fare commission commissionRatePct pickup drop distanceKm vehicleType times createdAt').lean(),
    CommissionPayment.find({ captain: captainId, status: { $ne: 'failed' } }).sort({ createdAt: -1 }).limit(100).lean(),
  ]);
  const gross = rides.reduce((s, r) => s + (r.fare || 0), 0);
  const total = rides.reduce((s, r) => s + (r.commission || 0), 0);
  const approved = payments.filter(p => p.status === 'approved').reduce((s, p) => s + p.amount, 0);
  const pending = payments.filter(p => p.status === 'pending').reduce((s, p) => s + p.amount, 0);
  const owed = Math.max(0, total - approved);
  let cover = approved;
  const unpaid = [];
  for (const r of rides) {
    const c = r.commission || 0;
    if (cover >= c) { cover -= c; continue; }
    unpaid.push({ id: r._id, fare: r.fare, commission: c, due: c - cover, ratePct: r.commissionRatePct, pickup: r.pickup && r.pickup.name, drop: r.drop && r.drop.name,
      distanceKm: r.distanceKm, vehicleType: r.vehicleType, completedAt: (r.times && r.times.completed) || r.createdAt });
    cover = 0;
  }
  unpaid.reverse(); // newest first
  return {
    ratePct: set.ratePct,
    earnings: { gross, trips: rides.length, net: gross - total },
    commission: { total, paid: approved, pending, owed, payable: Math.max(0, owed - pending), credit: Math.max(0, approved - total) },
    unpaidRides: unpaid.slice(0, 50), unpaidCount: unpaid.length,
    payments: payments.filter(p => p.status !== 'initiated').slice(0, 30).map(p => paymentView(p, false)),
    payTo: { easypaisaName: set.easypaisaName, easypaisaNumber: set.easypaisaNumber, androidPackage: 'pk.com.telenor.phoenix' },
  };
}

// Owed per captain for the admin panel (one aggregation per collection).
async function overview(User) {
  const set = await getSettings();
  await stampMissing({}, set.ratePct);
  const [byRide, byPay] = await Promise.all([
    Ride.aggregate([{ $match: { status: 'completed', captain: { $ne: null } } }, { $group: { _id: '$captain', trips: { $sum: 1 }, gross: { $sum: '$fare' }, total: { $sum: { $ifNull: ['$commission', 0] } } } }]),
    CommissionPayment.aggregate([{ $match: { status: { $in: ['approved', 'pending'] } } }, { $group: { _id: { c: '$captain', s: '$status' }, sum: { $sum: '$amount' } } }]),
  ]);
  const pay = {};
  byPay.forEach(x => { const k = String(x._id.c); pay[k] = pay[k] || { approved: 0, pending: 0 }; pay[k][x._id.s] = x.sum; });
  const users = await User.find({ _id: { $in: byRide.map(r => r._id) } }).select('name phone vehicle').lean();
  const um = Object.fromEntries(users.map(u => [String(u._id), u]));
  const rows = byRide.map(r => {
    const p = pay[String(r._id)] || { approved: 0, pending: 0 };
    const u = um[String(r._id)] || {};
    return { id: r._id, name: u.name || '(deleted)', phone: u.phone || '', vehicle: u.vehicle, trips: r.trips, gross: r.gross, total: r.total, paid: p.approved, pending: p.pending, owed: Math.max(0, r.total - p.approved) };
  }).sort((a, b) => b.owed - a.owed);
  return { ratePct: set.ratePct, captains: rows, totals: rows.reduce((t, r) => ({ owed: t.owed + r.owed, paid: t.paid + r.paid, pending: t.pending + r.pending, total: t.total + r.total }), { owed: 0, paid: 0, pending: 0, total: 0 }) };
}

module.exports = { getSettings, saveSettings, commissionFor, summary, overview, paymentView, stampMissing };
