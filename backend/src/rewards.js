// v2.3 P5 rewards: rider welcome offer + captain challenge bonus. Admin-editable (Setting 'rewards').
//
// RIDER WELCOME OFFER (like Careem / Uber "first rides" promos)
//   Rs 150 off each of the rider's first 3 COMPLETED rides. Applied automatically when the ride is booked (reserved on
//   the ride), counted only when the ride completes, so a cancelled ride never uses it up. The discount never makes the
//   fare go below `minRiderPays` (default Rs 50). One offer per phone number: usage is kept against a keyed hash of the
//   phone (RewardClaim), so deleting the account and signing up again with the same number does not get it again.
//   Only apps that understand it (X-SR-Features: rewards, Rider 2.3+) get it, so older apps never show a fare that differs.
//
// CAPTAIN OFFERS (19 Dec 2026): several offers at once (Daily quest, Weekly challenge, New captain welcome, admin-made
//   ones), each auto-restarting per captain; see the 'captain' section below and docs/CAPTAIN_OFFERS.md. The text below
//   describes the Weekly challenge offer (the old single challenge, kept with the same keys).
// CAPTAIN CHALLENGE (like Careem / Yango "quests")
//   Tiers: 10 rides -> Rs 200, 20 rides -> +Rs 300, 30 rides -> +Rs 500 (Rs 1,000 max) per challenge cycle.
//   PER-CAPTAIN WINDOW (fix 19 Dec 2026): every captain has their OWN cycle, not the calendar week. Cycle 1 starts at
//   00:00 PKT on the day they became a captain (captainSince = first KYC approval; falls back to kyc.reviewedAt when
//   approved, else the account's createdAt) and cycles repeat back to back: day = 24 h, week = 7 days, month = 30 days
//   (fixed 30, not calendar months, so every cycle is the same length). A captain approved today sees "7 days left",
//   one approved 5 days ago "2 days left"; when a cycle ends a fresh one starts for that captain only.
//   periodKey = 'cap:<period>:<cycle start day PKT>' (unique per captain via the captain+periodKey+tier index).
//   Migration: bonuses credited before this fix used calendar keys ('week:2026-12-14'). A tier already paid under an
//   old key inside the captain's current cycle counts as credited for that cycle, so it is never paid twice.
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
const CYCLE_DAYS = { day: 1, week: 7, month: 30 };
const LEGACY_WORD = { 1: 'day', 7: 'week', 30: 'month' };
const DAY = 864e5, PK = 5 * 3600e3;
const pkMidnightOf = t => new Date(Math.floor((new Date(t).getTime() + PK) / DAY) * DAY - PK);
const isCycleKey = k => typeof k === 'string' && k.startsWith('cap:');
const bad = msg => Object.assign(new Error(msg), { status: 400 });
const int = v => Math.round(Number(v));

// ---------------- config ----------------
// Captain offers seeded when the admin has not made any (amounts modest; all admin-editable in Rewards).
// The weekly offer takes the old single-challenge settings (captainPeriod/captainTiers/captainEnabled), so nothing is lost.
const DEFAULT_OFFERS = Object.freeze([
  { id: 'daily', name: 'Daily quest', nameUr: 'Aaj ka quest', days: 1, tiers: [{ rides: 3, bonus: 30 }, { rides: 6, bonus: 50 }], enabled: true, oneTime: false, hours: null },
  { id: 'weekly', name: 'Weekly challenge', nameUr: 'Hafta-war challenge', days: 7, tiers: null, enabled: true, oneTime: false, hours: null },
  { id: 'welcome', name: 'New captain welcome', nameUr: 'Naye captain ka welcome', days: 7, tiers: [{ rides: 5, bonus: 300 }], enabled: true, oneTime: true, hours: null },
]);
const MAX_OFFERS = 8;
const cleanTiers = ts => ts.map(t => ({ rides: t.rides, bonus: t.bonus }));
function defaultOffers(legacy = {}) {
  const tiers = Array.isArray(legacy.captainTiers) && legacy.captainTiers.length ? cleanTiers(legacy.captainTiers) : cleanTiers(DEFAULTS.captainTiers);
  const days = CYCLE_DAYS[PERIODS.includes(legacy.captainPeriod) ? legacy.captainPeriod : 'week'];
  return DEFAULT_OFFERS.map(o => (o.id === 'weekly' ? { ...o, days, tiers } : { ...o, tiers: cleanTiers(o.tiers) }));
}
/** Keep the old fields in step with the weekly offer (old admin pages / old apps / reports read them). */
function mirrorLegacy(c) {
  const w = c.captainOffers.find(o => o.id === 'weekly');
  if (w) { c.captainTiers = cleanTiers(w.tiers); c.captainPeriod = LEGACY_WORD[w.days] || 'week'; }
  return c;
}
function normalize(v = {}) {
  const c = { ...DEFAULTS, captainTiers: DEFAULTS.captainTiers.map(t => ({ ...t })) };
  for (const k of ['riderEnabled', 'captainEnabled']) if (typeof v[k] === 'boolean') c[k] = v[k];
  for (const k of ['riderAmount', 'riderRides', 'minRiderPays', 'captainMinKm', 'captainMaxPerRider']) if (typeof v[k] === 'number' && Number.isFinite(v[k])) c[k] = v[k];
  if (PERIODS.includes(v.captainPeriod)) c.captainPeriod = v.captainPeriod;
  if (Array.isArray(v.captainTiers)) c.captainTiers = v.captainTiers.map(t => ({ rides: t.rides, bonus: t.bonus }));
  c.captainOffers = Array.isArray(v.captainOffers)
    ? v.captainOffers.map(o => ({ id: o.id, name: o.name, nameUr: o.nameUr || '', days: o.days, tiers: cleanTiers(o.tiers || []), enabled: o.enabled !== false, oneTime: !!o.oneTime, hours: o.hours ? { from: o.hours.from, to: o.hours.to } : null }))
    : defaultOffers(c);
  return mirrorLegacy(c);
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
  if (body.captainOffers === 'default') next.captainOffers = defaultOffers(next);
  else if (body.captainOffers !== undefined) {
    if (!Array.isArray(body.captainOffers) || body.captainOffers.length > MAX_OFFERS) throw bad(`Add up to ${MAX_OFFERS} captain offers`);
    const seen = new Set();
    next.captainOffers = body.captainOffers.map((o, i) => {
      o = o || {};
      let id = String(o.id || '').trim().toLowerCase();
      if (!/^[a-z0-9_-]{1,24}$/.test(id)) id = 'o' + Date.now().toString(36) + i;
      if (seen.has(id)) throw bad('Two offers cannot have the same id');
      seen.add(id);
      const name = String(o.name || '').trim().slice(0, 40);
      if (!name) throw bad('Each offer needs a name');
      const days = int(o.days);
      if (!(days >= 1 && days <= 90)) throw bad(`${name}: length must be 1 to 90 days`);
      let hours = null;
      if (o.hours && o.hours.from !== undefined && o.hours.from !== '' && o.hours.from !== null) {
        const from = int(o.hours.from), to = int(o.hours.to);
        if (!(from >= 0 && from <= 23 && to >= 0 && to <= 23 && from !== to)) throw bad(`${name}: peak hours must be two different hours 0-23`);
        hours = { from, to };
      }
      return { id, name, nameUr: String(o.nameUr || '').trim().slice(0, 40), days, tiers: checkTiers(o.tiers, name), enabled: o.enabled !== false && o.enabled !== 'false', oneTime: o.oneTime === true || o.oneTime === 'true', hours };
    });
  }
  if ((body.captainOffers === undefined || body.captainOffers === 'default') && (body.captainTiers !== undefined || body.captainPeriod !== undefined)) {
    // old admin page / old callers: the single challenge = the weekly offer
    let w = next.captainOffers.find(o => o.id === 'weekly');
    if (!w) { w = { ...DEFAULT_OFFERS[1], tiers: cleanTiers(next.captainTiers) }; next.captainOffers.push(w); }
    if (body.captainTiers !== undefined) w.tiers = checkTiers(body.captainTiers);
    if (body.captainPeriod !== undefined) w.days = CYCLE_DAYS[next.captainPeriod];
  }
  return mirrorLegacy(next);
}
function checkTiers(list, name) {
  const pre = name ? `${name}: ` : '';
  if (!Array.isArray(list) || list.length < 1 || list.length > 5) throw bad(pre + 'Add 1 to 5 challenge tiers');
  const tiers = list.map(t => ({ rides: int(t && t.rides), bonus: int(t && t.bonus) }));
  for (const t of tiers) {
    if (!(t.rides >= 1 && t.rides <= 500)) throw bad(pre + 'Each tier needs 1 to 500 rides');
    if (!(t.bonus >= 0 && t.bonus <= 20000)) throw bad(pre + 'Each tier bonus must be between Rs 0 and Rs 20,000');
  }
  tiers.sort((a, b) => a.rides - b.rides);
  if (new Set(tiers.map(t => t.rides)).size !== tiers.length) throw bad(pre + 'Two tiers cannot need the same number of rides');
  return tiers;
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

/** When this captain's challenge clock starts: first approval as a captain, else KYC approval time, else account creation. */
function captainStart(u, now = Date.now()) {
  const pick = [u && u.captainSince, u && u.kyc && u.kyc.status === 'approved' && u.kyc.reviewedAt, u && u.createdAt]
    .map(d => (d ? new Date(d).getTime() : NaN)).find(Number.isFinite);
  return new Date(Number.isFinite(pick) ? Math.min(pick, now) : now);
}
/** The captain's own current cycle: cycles of 1 / 7 / 30 days starting 00:00 PKT on their start day. Pure. */
function captainWindow(start, period, now = Date.now()) {
  // period: 'day' | 'week' | 'month' or a number of days (multi offers, 19 Dec 2026)
  const nd = typeof period === 'number' && period >= 1 ? Math.round(period) : CYCLE_DAYS[PERIODS.includes(period) ? period : 'week'];
  const p = typeof period === 'number' ? (LEGACY_WORD[nd] || `${nd}d`) : (PERIODS.includes(period) ? period : 'week');
  const len = nd * DAY;
  const s0 = pkMidnightOf(start || now).getTime();
  const k = Math.max(0, Math.floor((now - s0) / len));
  const from = new Date(s0 + k * len), to = new Date(s0 + (k + 1) * len);
  return { period: p, from, to, key: `cap:${p}:${pkDayKey(from)}`, cycle: k + 1, cycleDays: nd, startedAt: new Date(s0),
    daysLeft: Math.max(0, Math.ceil((to.getTime() - now) / DAY)), msLeft: Math.max(0, to.getTime() - now) };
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
// MULTI OFFERS (19 Dec 2026, like Uber Quest / Yango goals / inDrive bonuses): instead of one challenge, captains see
// SEVERAL bonus offers running AT THE SAME TIME, and they never disappear. Each offer has a length (1, 3, 7, 30 or N
// days), 1-5 tiers (rides -> bonus), optional peak hours (only rides completed in those PKT hours count) and an
// on/off switch. A recurring offer starts its next round the moment one ends (per captain: round 1 starts 00:00 PKT on
// the day they became a captain, so a new captain always gets the full length; a 1-day offer = the calendar day PKT).
// A one-time offer (New captain welcome) runs only round 1, then it is gone for that captain.
// Every ride counts towards every running offer (overlap is allowed, like Uber). Each tier is paid once per round.
// Keys: the 'weekly' offer keeps the old keys (cap:week:<round start>, cap:day:/cap:month: for 1/30 days) so bonuses
// paid before this change are recognised and never paid again; other offers use off:<id>:<days>d:<round start>.
const CAP_FIELDS = 'captainSince createdAt kyc.status kyc.reviewedAt';
/** Load the fields the window needs; remember captainSince the first time an approved captain is seen (so a later
 *  re-review never moves their cycle). Accepts a user id or an already-loaded user. */
async function captainUser(captainOrId) {
  let u = captainOrId && captainOrId._id && (captainOrId.createdAt || captainOrId.captainSince) ? captainOrId : null;
  const id = u ? u._id : captainOrId;
  if (!u) u = await User.findById(id).select(CAP_FIELDS).lean();
  if (u && !u.captainSince && u.kyc && u.kyc.status === 'approved') {
    const since = captainStart(u);
    await User.updateOne({ _id: id, captainSince: null }, { $set: { captainSince: since } }).catch(() => {});
    u = { ...(u.toObject ? u.toObject() : u), captainSince: since };
  }
  return { id, user: u };
}
/** Round key for an offer starting at `from`. Pure. */
function offerKey(o, from) {
  const day = pkDayKey(from);
  if (o.id === 'weekly' && LEGACY_WORD[o.days]) return `cap:${LEGACY_WORD[o.days]}:${day}`;
  return `off:${o.id}:${o.days}d:${day}`;
}
/** The captain's current round of one offer (null = one-time offer already over). Pure. */
function offerWindow(o, start, now = Date.now()) {
  const w = captainWindow(start, o.days, now);
  if (o.oneTime && w.cycle > 1) return null;
  return { ...w, key: offerKey(o, w.from), round: w.cycle, nextStartsAt: o.oneTime ? null : w.to };
}
/** Does a ride completed at `t` fall in the offer's peak hours (PKT)? No hours = always. Pure. */
function inHours(o, t) {
  if (!o.hours) return true;
  const h = Math.floor(((new Date(t).getTime() + PK) % DAY) / 3600e3);
  const { from, to } = o.hours;
  return from < to ? h >= from && h < to : h >= from || h < to;
}
const isLegacyKey = k => !/^(cap|off):/.test(String(k || ''));
/** Every enabled offer for this captain with progress (ended one-time offers left out). */
async function captainOffers(captainOrId, cfg, now = Date.now()) {
  cfg = cfg || await getConfig();
  const { id: captainId, user } = await captainUser(captainOrId);
  const start = captainStart(user, now);
  const list = cfg.captainOffers.filter(o => o.enabled).map(o => ({ o, w: offerWindow(o, start, now) })).filter(x => x.w);
  if (!list.length) return { captainId, offers: [] };
  const from = new Date(Math.min(...list.map(x => x.w.from.getTime()))), to = new Date(Math.max(...list.map(x => x.w.to.getTime())));
  const [rides, bonuses] = await Promise.all([
    Ride.find({ captain: captainId, status: 'completed', 'times.completed': { $gte: from, $lt: to } }).select('passenger distanceKm times createdAt').lean(),
    CaptainBonus.find({ captain: captainId, $or: [{ periodKey: { $in: list.map(x => x.w.key) } }, { periodKey: { $not: /^(cap|off):/ }, createdAt: { $gte: from, $lt: to } }] }).lean(),
  ]);
  const offers = list.map(({ o, w }) => {
    const mine = rides.filter(r => { const t = new Date(r.times.completed).getTime(); return t >= w.from.getTime() && t < w.to.getTime() && inHours(o, t); });
    const paid = bonuses.filter(b => b.periodKey === w.key || (o.id === 'weekly' && isLegacyKey(b.periodKey) && new Date(b.createdAt) >= w.from && new Date(b.createdAt) < w.to));
    const prog = challengeProgress(qualifyingCount(mine, cfg), o.tiers);
    return { id: o.id, name: o.name, nameUr: o.nameUr || o.name, kind: o.oneTime ? 'welcome' : 'quest', oneTime: !!o.oneTime, days: o.days, hours: o.hours || null,
      period: LEGACY_WORD[o.days] || `${o.days}d`, key: w.key, round: w.round, from: w.from, to: w.to, startsAt: w.from, endsAt: w.to, nextStartsAt: w.nextStartsAt,
      daysLeft: w.daysLeft, msLeft: w.msLeft, completed: mine.length, ...prog, paidTiers: [...new Set(paid.map(b => b.tier))], credited: paid.reduce((s, b) => s + b.amount, 0) };
  });
  return { captainId, offers };
}
/** The old single challenge (what Captain apps before 1.1.7 OTA read): the weekly offer, else the first recurring one. */
function legacyChallenge(offers, cfg) {
  const ch = offers.find(x => x.id === 'weekly') || offers.find(x => !x.oneTime);
  const base = { minKm: cfg.captainMinKm, maxPerRider: cfg.captainMaxPerRider, perCaptain: true };
  if (!ch) {
    const t = challengeProgress(0, cfg.captainTiers);
    return { ...base, enabled: false, period: cfg.captainPeriod, from: null, to: null, key: null, completed: 0, ...t, paidTiers: [], credited: 0 };
  }
  return { ...base, enabled: !!cfg.captainEnabled, period: LEGACY_WORD[ch.days] || 'week', from: ch.from, to: ch.to, key: ch.key,
    endsAt: ch.to, startsAt: ch.from, daysLeft: ch.daysLeft, cycle: ch.round, cycleDays: ch.days,
    completed: ch.completed, count: ch.count, tiers: ch.tiers, next: ch.next, progress: ch.progress, earned: ch.earned, max: ch.max, done: ch.done,
    paidTiers: ch.paidTiers, credited: ch.credited };
}
async function captainChallenge(captainOrId, cfg, now = Date.now()) {
  cfg = cfg || await getConfig();
  const { offers } = await captainOffers(captainOrId, cfg, now);
  return legacyChallenge(offers, cfg);
}
/** After a ride completes: credit every newly reached tier of every running offer (once per round). */
async function creditCaptain(captainId, ride, cfg) {
  cfg = cfg || await getConfig();
  if (!cfg.captainEnabled) return [];
  const { offers } = await captainOffers(captainId, cfg, new Date((ride.times && ride.times.completed) || Date.now()).getTime());
  const out = [];
  for (const o of offers) {
    for (const t of o.tiers.filter(x => x.reached && x.bonus > 0 && !o.paidTiers.includes(x.rides))) {
      try {
        out.push(await CaptainBonus.create({ captain: captainId, period: o.period, periodKey: o.key, offer: o.id, offerName: o.name, offerNameUr: o.nameUr, tier: t.rides, amount: t.bonus, rides: o.count, ride: ride._id }));
      } catch (e) { if (!(e && e.code === 11000)) throw e; } // already credited
    }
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
  return list.map(b => ({ id: b._id, amount: b.amount, tier: b.tier, period: b.period, periodKey: b.periodKey, offer: b.offer || 'weekly', offerName: b.offerName || 'Weekly challenge', offerNameUr: b.offerNameUr || b.offerName || 'Hafta-war challenge', at: b.createdAt, paid: !!b.payout }));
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
    caps[k].bonuses++; caps[k].amount += b.amount; if (b.payout) caps[k].paid += b.amount; caps[k].tiers.push(b.tier); (caps[k].offers = caps[k].offers || {})[b.offerName || 'Weekly challenge'] = ((caps[k].offers || {})[b.offerName || 'Weekly challenge'] || 0) + b.amount;
  }
  const ids = [...Object.keys(riders), ...Object.keys(caps)];
  const users = await User.find({ _id: { $in: ids } }).select('name phone').lean();
  const um = Object.fromEntries(users.map(u => [String(u._id), u]));
  // usage per rider counts all-time welcome rides (not only this period)
  const allTime = await Ride.aggregate([{ $match: { status: 'completed', 'reward.kind': 'welcome', passenger: { $in: [...new Map(discRides.map(r => [String(r.passenger), r.passenger])).values()] } } }, { $group: { _id: '$passenger', n: { $sum: 1 } } }]);
  const usedAll = Object.fromEntries(allTime.map(x => [String(x._id), x.n]));
  // live offers: every captain has their own rounds, so look at anyone with a ride in the longest running offer
  const on = cfg.captainOffers.filter(o => o.enabled);
  const len = Math.min(30, Math.max(1, ...on.map(o => o.days))) * DAY;
  const since = new Date(now - len);
  const active = await Ride.aggregate([{ $match: { status: 'completed', captain: { $ne: null }, 'times.completed': { $gte: since } } }, { $group: { _id: '$captain', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 60 }]);
  const activeUsers = await User.find({ _id: { $in: active.map(a => a._id) } }).select('name phone ' + CAP_FIELDS).lean();
  const au = Object.fromEntries(activeUsers.map(u => [String(u._id), u]));
  const progress = (await Promise.all(active.map(async a => {
    const u = au[String(a._id)];
    const { offers } = await captainOffers(u || a._id, cfg, now);
    const ch = legacyChallenge(offers, cfg);
    return { id: a._id, name: (u && u.name) || '(deleted)', phone: (u && u.phone) || '', completed: ch.completed, counted: ch.count, next: ch.next, earned: ch.credited,
      from: ch.from, to: ch.to, daysLeft: ch.daysLeft, cycle: ch.cycle,
      offers: offers.map(o => ({ id: o.id, name: o.name, oneTime: o.oneTime, days: o.days, count: o.count, next: o.next, done: o.done, credited: o.credited, max: o.max, round: o.round, to: o.to, daysLeft: o.daysLeft, msLeft: o.msLeft })),
      active: a.n };
  }))).filter(x => x.active > 0).sort((a, b) => b.offers.reduce((s, o) => s + o.count, 0) - a.offers.reduce((s, o) => s + o.count, 0)).slice(0, 30);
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
    captains: Object.entries(caps).map(([id, x]) => ({ id, name: (um[id] || {}).name || '(deleted)', phone: (um[id] || {}).phone || '', bonuses: x.bonuses, amount: x.amount, paid: x.paid, tiers: x.tiers.sort((a, b) => a - b), offers: x.offers || {} }))
      .sort((a, b) => b.amount - a.amount).slice(0, 200),
    challenge: { period: cfg.captainPeriod, perCaptain: true, cycleDays: CYCLE_DAYS[cfg.captainPeriod] || 7, from: since, to: new Date(now), captains: progress,
      offers: cfg.captainOffers.map(o => ({ id: o.id, name: o.name, days: o.days, enabled: o.enabled, oneTime: o.oneTime, hours: o.hours })) },
    recentBonuses: bonuses.slice(0, 30).map(b => ({ id: b._id, captain: (um[String(b.captain)] || {}).name || '(deleted)', amount: b.amount, tier: b.tier, periodKey: b.periodKey, offer: b.offer || 'weekly', offerName: b.offerName || 'Weekly challenge', at: b.createdAt, paid: !!b.payout })),
  };
}

module.exports = {
  DEFAULTS, PERIODS, DEFAULT_OFFERS, defaultOffers, offerKey, offerWindow, inHours, captainOffers, legacyChallenge, getConfig, saveConfig, validate, normalize,
  welcomeDiscount, riderPays, discountOwed, qualifyingCount, challengeProgress, periodInfo, captainStart, captainWindow, CYCLE_DAYS, isCycleKey, phoneHash,
  welcomeUsed, riderStatus, applyWelcome, consumeWelcome, captainChallenge, creditCaptain, captainRewardsDue, rewardsDueByCaptain, bonusHistory, report,
};
