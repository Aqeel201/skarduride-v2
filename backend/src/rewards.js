// v2.3 P5 rewards: rider welcome offer + captain challenge bonus. Admin-editable (Setting 'rewards').
//
// RIDER WELCOME OFFER (like Careem / Uber "first rides" promos)
//   Rs 150 off each of the rider's first 3 COMPLETED rides. Applied automatically when the ride is booked (reserved on
//   the ride), counted only when the ride completes, so a cancelled ride never uses it up. The discount never makes the
//   fare go below `minRiderPays` (default Rs 50). One offer per phone number: usage is kept against a keyed hash of the
//   phone (RewardClaim), so deleting the account and signing up again with the same number does not get it again.
//   Only apps that understand it (X-SR-Features: rewards, Rider 2.3+) get it, so older apps never show a fare that differs.
//
// CAPTAIN CHALLENGE (like Careem / Yango "quests")
//   Weekly (Mon 00:00 - Sun 23:59 PKT) tiers: 10 rides -> Rs 200, 20 rides -> +Rs 300, 30 rides -> +Rs 500 (Rs 1,000 max).
//   A ride counts when completed, at least `captainMinKm` long, and at most `captainMaxPerRider` rides with the same rider
//   count per period (stops two friends farming rides). Each tier is credited once (unique index on CaptainBonus).
//
// MONEY RULE: both are paid from SkarduRide's share. The captain still earns the FULL fare minus the normal commission:
//   cash ride with discount   -> rider pays fare - discount in cash; SkarduRide owes the captain the discount
//   online ride with discount -> rider pays SkarduRide fare - discount; captain share stays fare - commission
//   bonus                     -> SkarduRide owes the captain the bonus
// Everything SkarduRide owes a captain is netted against commission they owe and paid in a captain payout.
const crypto = require('crypto');
const Setting = require('./models/Setting');
const Ride = require('./models/Ride');
const User = require('./models/User');
const RewardClaim = require('./models/RewardClaim');
const CaptainBonus = require('./models/CaptainBonus');
const { isOnlinePaid, periodRange, pkDayKey } = require('./ledger');

const KEY = 'rewards';
const DEFAULTS = Object.freeze({
  riderEnabled: true, riderAmount: 150, riderRides: 3, minRiderPays: 50,
  captainEnabled: true, captainPeriod: 'week',
  captainTiers: [{ rides: 10, bonus: 200 }, { rides: 20, bonus: 300 }, { rides: 30, bonus: 500 }],
  captainMinKm: 1, captainMaxPerRider: 3,
});
const PERIODS = ['day', 'week', 'month'];
const bad = msg => Object.assign(new Error(msg), { status: 400 });
const int = v => Math.round(Number(v));

// ---------------- config ----------------
function normalize(v = {}) {
  const c = { ...DEFAULTS, captainTiers: DEFAULTS.captainTiers.map(t => ({ ...t })) };
  for (const k of ['riderEnabled', 'captainEnabled']) if (typeof v[k] === 'boolean') c[k] = v[k];
  for (const k of ['riderAmount', 'riderRides', 'minRiderPays', 'captainMinKm', 'captainMaxPerRider']) if (typeof v[k] === 'number' && Number.isFinite(v[k])) c[k] = v[k];
  if (PERIODS.includes(v.captainPeriod)) c.captainPeriod = v.captainPeriod;
  if (Array.isArray(v.captainTiers)) c.captainTiers = v.captainTiers.map(t => ({ rides: t.rides, bonus: t.bonus }));
  return c;
}
async function getConfig() {
  const s = await Setting.findOne({ key: KEY }).lean();
  return { ...normalize((s && s.value) || {}), updatedAt: s ? s.updatedAt : undefined };
}
/** Validate an admin edit (partial body). Pure: returns the new config or throws a 400. */
function validate(body = {}, cur = DEFAULTS) {
  const next = normalize(cur);
  const bool = k => { if (body[k] !== undefined) next[k] = body[k] === true || body[k] === 'true' || body[k] === 1 || body[k] === '1'; };
  bool('riderEnabled'); bool('captainEnabled');
  const num = (k, min, max, msg) => {
    if (body[k] === undefined || body[k] === '') return;
    const n = k === 'captainMinKm' ? Math.round(Number(body[k]) * 10) / 10 : int(body[k]);
    if (!(Number.isFinite(n) && n >= min && n <= max)) throw bad(msg);
    next[k] = n;
  };
  num('riderAmount', 0, 1000, 'Rider discount must be between Rs 0 and Rs 1,000');
  num('riderRides', 0, 20, 'Number of discounted rides must be between 0 and 20');
  num('minRiderPays', 0, 500, 'Minimum the rider pays must be between Rs 0 and Rs 500');
  num('captainMinKm', 0, 20, 'Minimum ride length must be between 0 and 20 km');
  num('captainMaxPerRider', 1, 50, 'Rides per rider must be between 1 and 50');
  if (body.captainPeriod !== undefined) {
    if (!PERIODS.includes(body.captainPeriod)) throw bad('Challenge window must be day, week or month');
    next.captainPeriod = body.captainPeriod;
  }
  if (body.captainTiers !== undefined) {
    if (!Array.isArray(body.captainTiers) || body.captainTiers.length < 1 || body.captainTiers.length > 5) throw bad('Add 1 to 5 challenge tiers');
    const tiers = body.captainTiers.map(t => ({ rides: int(t && t.rides), bonus: int(t && t.bonus) }));
    for (const t of tiers) {
      if (!(t.rides >= 1 && t.rides <= 500)) throw bad('Each tier needs 1 to 500 rides');
      if (!(t.bonus >= 0 && t.bonus <= 20000)) throw bad('Each tier bonus must be between Rs 0 and Rs 20,000');
    }
    tiers.sort((a, b) => a.rides - b.rides);
    if (new Set(tiers.map(t => t.rides)).size !== tiers.length) throw bad('Two tiers cannot need the same number of rides');
    next.captainTiers = tiers;
  }
  return next;
}
async function saveConfig(body) {
  const next = validate(body, await getConfig());
  await Setting.findOneAndUpdate({ key: KEY }, { $set: { value: next } }, { upsert: true, new: true });
  return getConfig();
}

// ---------------- pure math (unit-tested) ----------------
/** Discount for one ride: the offer amount, never more than fare - minRiderPays, 0 when used up or switched off. */
function welcomeDiscount(fare, cfg, used) {
  if (!cfg.riderEnabled || !(cfg.riderAmount > 0) || used >= cfg.riderRides) return 0;
  return Math.max(0, Math.min(Math.round(cfg.riderAmount), Math.round((Number(fare) || 0) - (cfg.minRiderPays || 0))));
}
const riderPays = r => Math.max(0, (r.fare || 0) - (r.discount || 0));
/** Part of a ride's discount SkarduRide owes the captain: cash (captain collected less). Online: share already full. */
const discountOwed = r => (r && r.status !== 'cancelled' && !isOnlinePaid(r) ? r.discount || 0 : 0);

/** How many of these completed rides count for the challenge (min length, max N per rider). */
function qualifyingCount(rides, cfg) {
  const per = {};
  let n = 0;
  for (const r of [...rides].sort((a, b) => new Date((a.times && a.times.completed) || a.createdAt) - new Date((b.times && b.times.completed) || b.createdAt))) {
    if ((r.distanceKm || 0) < (cfg.captainMinKm || 0)) continue;
    const k = String(r.passenger);
    per[k] = (per[k] || 0) + 1;
    if (per[k] > (cfg.captainMaxPerRider || Infinity)) continue;
    n++;
  }
  return n;
}
/** Tiers with progress: reached, next goal, how far along (0..1) towards the next tier. */
function challengeProgress(count, tiers) {
  const ts = [...tiers].sort((a, b) => a.rides - b.rides);
  const list = ts.map(t => ({ rides: t.rides, bonus: t.bonus, reached: count >= t.rides }));
  const next = list.find(t => !t.reached) || null;
  const prevRides = next ? (list.filter(t => t.reached).pop() || { rides: 0 }).rides : (ts.length ? ts[ts.length - 1].rides : 0);
  const progress = next ? Math.max(0, Math.min(1, (count - prevRides) / Math.max(1, next.rides - prevRides))) : 1;
  return {
    count, tiers: list, next: next ? { rides: next.rides, bonus: next.bonus, left: next.rides - count } : null, progress,
    earned: list.filter(t => t.reached).reduce((s, t) => s + t.bonus, 0), max: list.reduce((s, t) => s + t.bonus, 0),
    done: !next && list.length > 0,
  };
}
function periodInfo(period, now = Date.now()) {
  const p = PERIODS.includes(period) ? period : 'week';
  const rg = periodRange(p === 'day' ? 'today' : p, now);
  const from = rg.from;
  const d = new Date(from.getTime() + 5 * 3600e3);
  let to;
  if (p === 'day') to = new Date(from.getTime() + 864e5);
  else if (p === 'week') to = new Date(from.getTime() + 7 * 864e5);
  else to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - 5 * 3600e3);
  return { period: p, from, to, key: `${p}:${pkDayKey(from)}` };
}

// ---------------- phone hash (abuse guard) ----------------
const salt = () => process.env.REWARD_SALT || process.env.JWT_SECRET || 'skarduride';
const phoneHash = phone => crypto.createHmac('sha256', salt()).update('welcome:' + String(phone || '').replace(/\D/g, '')).digest('hex');
const realPhone = p => /^03\d{9}$/.test(String(p || ''));

// ---------------- rider ----------------
/** How many welcome rides this rider has used (the larger of: their account's rides, their phone number's record). */
async function welcomeUsed(user) {
  const [mine, claim] = await Promise.all([
    Ride.countDocuments({ passenger: user._id, status: 'completed', 'reward.kind': 'welcome' }),
    realPhone(user.phone) ? RewardClaim.findOne({ phoneHash: phoneHash(user.phone) }).lean() : null,
  ]);
  return Math.max(mine, (claim && claim.welcomeUsed) || 0);
}
async function riderStatus(user, cfg) {
  cfg = cfg || await getConfig();
  const used = await welcomeUsed(user);
  const reserved = await Ride.findOne({ passenger: user._id, status: { $in: ['searching', 'accepted', 'arriving', 'ontrip'] }, 'reward.kind': 'welcome' }).select('discount reward').lean();
  const total = cfg.riderRides;
  const left = Math.max(0, total - used);
  return {
    enabled: !!cfg.riderEnabled && cfg.riderAmount > 0 && total > 0,
    active: !!cfg.riderEnabled && cfg.riderAmount > 0 && left > 0,
    amount: cfg.riderAmount, total, used: Math.min(used, total), left, minRiderPays: cfg.minRiderPays,
    onCurrentRide: reserved ? { discount: reserved.discount, n: reserved.reward && reserved.reward.n } : null,
  };
}
/** At booking: reserve the offer on this ride (sets ride.discount + ride.reward). Returns the discount. */
async function applyWelcome(ride, user, cfg) {
  if (!realPhone(user.phone)) return 0; // deleted / placeholder accounts never get it
  cfg = cfg || await getConfig();
  const used = await welcomeUsed(user);
  const d = welcomeDiscount(ride.fare, cfg, used);
  if (d > 0) { ride.discount = d; ride.reward = { kind: 'welcome', n: used + 1, of: cfg.riderRides }; }
  return d;
}
/** At completion: count the offer against the phone number (idempotent per ride). */
async function consumeWelcome(ride, rider) {
  if (!ride.reward || ride.reward.kind !== 'welcome' || !(ride.discount > 0) || !rider || !realPhone(rider.phone)) return;
  await RewardClaim.updateOne({ phoneHash: phoneHash(rider.phone), rides: { $ne: ride._id } },
    { $inc: { welcomeUsed: 1 }, $push: { rides: { $each: [ride._id], $slice: -50 } } }, { upsert: true }).catch(e => {
    if (e && e.code === 11000) return; // the ride was already counted (upsert race on the unique hash)
    throw e;
  });
}

// ---------------- captain ----------------
async function captainChallenge(captainId, cfg, now = Date.now()) {
  cfg = cfg || await getConfig();
  const pi = periodInfo(cfg.captainPeriod, now);
  const [rides, bonuses] = await Promise.all([
    Ride.find({ captain: captainId, status: 'completed', 'times.completed': { $gte: pi.from, $lt: pi.to } }).select('passenger distanceKm times createdAt').lean(),
    CaptainBonus.find({ captain: captainId, periodKey: pi.key }).lean(),
  ]);
  const count = qualifyingCount(rides, cfg);
  const prog = challengeProgress(count, cfg.captainTiers);
  return { enabled: !!cfg.captainEnabled, period: pi.period, from: pi.from, to: pi.to, key: pi.key, completed: rides.length, ...prog,
    credited: bonuses.reduce((s, b) => s + b.amount, 0), minKm: cfg.captainMinKm, maxPerRider: cfg.captainMaxPerRider };
}
/** After a ride completes: credit every newly reached tier (once). Returns the new CaptainBonus docs. */
async function creditCaptain(captainId, ride, cfg) {
  cfg = cfg || await getConfig();
  if (!cfg.captainEnabled) return [];
  const ch = await captainChallenge(captainId, cfg, new Date((ride.times && ride.times.completed) || Date.now()).getTime());
  const out = [];
  for (const t of ch.tiers.filter(x => x.reached && x.bonus > 0)) {
    try {
      out.push(await CaptainBonus.create({ captain: captainId, period: ch.period, periodKey: ch.key, tier: t.rides, amount: t.bonus, rides: ch.count, ride: ride._id }));
    } catch (e) { if (!(e && e.code === 11000)) throw e; } // already credited
  }
  return out;
}

/** What SkarduRide owes a captain from rewards (unpaid): discounts on cash rides + bonuses. */
async function captainRewardsDue(captainId) {
  const [rides, bonuses, paidBonus, allDisc] = await Promise.all([
    Ride.find({ captain: captainId, status: 'completed', discount: { $gt: 0 }, payout: null }).select('fare discount payment status').lean(),
    CaptainBonus.find({ captain: captainId, payout: null }).sort({ createdAt: -1 }).lean(),
    CaptainBonus.aggregate([{ $match: { captain: captainId } }, { $group: { _id: null, total: { $sum: '$amount' }, n: { $sum: 1 } } }]),
    Ride.find({ captain: captainId, status: 'completed', discount: { $gt: 0 } }).select('discount payment status').lean(),
  ]);
  const discountDue = rides.reduce((s, r) => s + discountOwed(r), 0);
  const bonusDue = bonuses.reduce((s, b) => s + b.amount, 0);
  return {
    discountDue, bonusDue, due: discountDue + bonusDue,
    discountRides: rides.filter(r => discountOwed(r) > 0).length,
    discountsCovered: allDisc.reduce((s, r) => s + (r.discount || 0), 0),   // all-time rider discounts SkarduRide paid on this captain's rides
    bonusesTotal: (paidBonus[0] && paidBonus[0].total) || 0, bonusesCount: (paidBonus[0] && paidBonus[0].n) || 0,
  };
}
/** Unpaid rewards SkarduRide owes every captain: Map(captainId -> { discountDue, bonusDue, due }). */
async function rewardsDueByCaptain() {
  const [rides, bonuses] = await Promise.all([
    Ride.find({ status: 'completed', captain: { $ne: null }, discount: { $gt: 0 }, payout: null }).select('captain discount payment status').lean(),
    CaptainBonus.aggregate([{ $match: { payout: null } }, { $group: { _id: '$captain', t: { $sum: '$amount' } } }]),
  ]);
  const m = new Map();
  const get = k => { if (!m.has(k)) m.set(k, { discountDue: 0, bonusDue: 0, due: 0 }); return m.get(k); };
  for (const r of rides) { const d = discountOwed(r); if (d > 0) { const x = get(String(r.captain)); x.discountDue += d; x.due += d; } }
  for (const b of bonuses) { const x = get(String(b._id)); x.bonusDue += b.t; x.due += b.t; }
  return m;
}
async function bonusHistory(captainId, limit = 20) {
  const list = await CaptainBonus.find({ captain: captainId }).sort({ createdAt: -1 }).limit(limit).lean();
  return list.map(b => ({ id: b._id, amount: b.amount, tier: b.tier, period: b.period, periodKey: b.periodKey, at: b.createdAt, paid: !!b.payout }));
}

// ---------------- admin report ----------------
async function report(period = 'month', now = Date.now()) {
  const rg = periodRange(['today', 'week', 'month', 'all'].includes(period) ? period : 'month', now);
  const when = f => (rg.from ? { [f]: { $gte: rg.from, $lte: rg.to } } : {});
  const cfg = await getConfig();
  const [discRides, bonuses, dueRides, dueBonus] = await Promise.all([
    Ride.find({ status: 'completed', discount: { $gt: 0 }, ...when('times.completed') }).select('passenger captain fare discount payment status reward times').lean(),
    CaptainBonus.find(when('createdAt')).sort({ createdAt: -1 }).lean(),
    Ride.find({ status: 'completed', discount: { $gt: 0 }, payout: null }).select('discount payment status').lean(),
    CaptainBonus.aggregate([{ $match: { payout: null } }, { $group: { _id: null, t: { $sum: '$amount' } } }]),
  ]);
  const riders = {}, caps = {};
  for (const r of discRides) {
    const k = String(r.passenger); riders[k] = riders[k] || { rides: 0, discount: 0, last: null };
    riders[k].rides++; riders[k].discount += r.discount; riders[k].last = r.times && r.times.completed;
  }
  for (const b of bonuses) {
    const k = String(b.captain); caps[k] = caps[k] || { bonuses: 0, amount: 0, paid: 0, tiers: [] };
    caps[k].bonuses++; caps[k].amount += b.amount; if (b.payout) caps[k].paid += b.amount; caps[k].tiers.push(b.tier);
  }
  const ids = [...Object.keys(riders), ...Object.keys(caps)];
  const users = await User.find({ _id: { $in: ids } }).select('name phone').lean();
  const um = Object.fromEntries(users.map(u => [String(u._id), u]));
  // usage per rider counts all-time welcome rides (not only this period)
  const allTime = await Ride.aggregate([{ $match: { status: 'completed', 'reward.kind': 'welcome', passenger: { $in: [...new Map(discRides.map(r => [String(r.passenger), r.passenger])).values()] } } }, { $group: { _id: '$passenger', n: { $sum: 1 } } }]);
  const usedAll = Object.fromEntries(allTime.map(x => [String(x._id), x.n]));
  // live challenge progress for captains active in the current window
  const pi = periodInfo(cfg.captainPeriod, now);
  const active = await Ride.aggregate([{ $match: { status: 'completed', captain: { $ne: null }, 'times.completed': { $gte: pi.from, $lt: pi.to } } }, { $group: { _id: '$captain', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 30 }]);
  const activeUsers = await User.find({ _id: { $in: active.map(a => a._id) } }).select('name phone').lean();
  const au = Object.fromEntries(activeUsers.map(u => [String(u._id), u]));
  const progress = await Promise.all(active.map(async a => {
    const ch = await captainChallenge(a._id, cfg, now);
    const u = au[String(a._id)] || {};
    return { id: a._id, name: u.name || '(deleted)', phone: u.phone || '', completed: ch.completed, counted: ch.count, next: ch.next, earned: ch.credited };
  }));
  return {
    period: rg.period, from: rg.from, to: rg.to, config: cfg,
    totals: {
      discountRides: discRides.length, discounts: discRides.reduce((s, r) => s + r.discount, 0),
      discountsCash: discRides.filter(r => !isOnlinePaid(r)).reduce((s, r) => s + r.discount, 0),
      discountsOnline: discRides.filter(isOnlinePaid).reduce((s, r) => s + r.discount, 0),
      riders: Object.keys(riders).length,
      bonusesCount: bonuses.length, bonuses: bonuses.reduce((s, b) => s + b.amount, 0), bonusesPaid: bonuses.filter(b => b.payout).reduce((s, b) => s + b.amount, 0),
      captains: Object.keys(caps).length,
      owedNow: dueRides.reduce((s, r) => s + discountOwed(r), 0) + ((dueBonus[0] && dueBonus[0].t) || 0),
    },
    riders: Object.entries(riders).map(([id, x]) => ({ id, name: (um[id] || {}).name || '(deleted)', phone: (um[id] || {}).phone || '', rides: x.rides, discount: x.discount, usedAll: usedAll[id] || x.rides, of: cfg.riderRides, last: x.last }))
      .sort((a, b) => b.discount - a.discount).slice(0, 200),
    captains: Object.entries(caps).map(([id, x]) => ({ id, name: (um[id] || {}).name || '(deleted)', phone: (um[id] || {}).phone || '', bonuses: x.bonuses, amount: x.amount, paid: x.paid, tiers: x.tiers.sort((a, b) => a - b) }))
      .sort((a, b) => b.amount - a.amount).slice(0, 200),
    challenge: { period: pi.period, from: pi.from, to: pi.to, captains: progress },
    recentBonuses: bonuses.slice(0, 30).map(b => ({ id: b._id, captain: (um[String(b.captain)] || {}).name || '(deleted)', amount: b.amount, tier: b.tier, periodKey: b.periodKey, at: b.createdAt, paid: !!b.payout })),
  };
}

module.exports = {
  DEFAULTS, PERIODS, getConfig, saveConfig, validate, normalize,
  welcomeDiscount, riderPays, discountOwed, qualifyingCount, challengeProgress, periodInfo, phoneHash,
  welcomeUsed, riderStatus, applyWelcome, consumeWelcome, captainChallenge, creditCaptain, captainRewardsDue, rewardsDueByCaptain, bonusHistory, report,
};
