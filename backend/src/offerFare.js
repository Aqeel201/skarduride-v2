// "Offer your fare" (20 Dec 2026) - inDrive / Yango style: the rider proposes their own price for the trip, nearby
// captains accept it as it is or counter with a higher price, and the rider picks (or raises the offer). Admin-editable
// (Setting 'offerFare'), defaults below.
//
// HOW IT WORKS
//   1. Estimate (apps sending X-SR-Features offerfare) returns, per vehicle, the allowed range: offerMin..offerMax
//      (minPct..maxPct of the normal fare, default 80%..150%, steps of Rs 10).
//   2. Booking with `offerFare` puts that price in ride.fare. ride.offer = { amount (rider's current offer), baseFare
//      (the normal fare it is measured against), counters[] }. Every captain app, old or new, sees ride.fare as the
//      price and can simply Accept it, exactly like any ride.
//   3. Captains on Captain 1.1.8+ can also COUNTER (a higher price than the current offer, up to maxPct). The rider sees
//      the counters (captain, rating, car, distance, price) and accepts one (that price becomes the fare) or declines it.
//   4. The rider can RAISE the offer while searching (never lower: captains already saw it).
//
// MONEY RULES
//   - The price only changes while the ride is still 'searching'. After a captain is assigned fare is final; commission,
//     ledger, payouts and receipts work on ride.fare exactly as for every other ride.
//   - The captain earns the agreed fare minus the normal commission %. A captain only ever gets less than the normal
//     fare by choosing to accept a lower offer himself; a counter or a raise can only increase the price.
//   - A custom price carries no SkarduRide discount (welcome offer / quiet time are not stacked on a rider-chosen price)
//     and no surge multiplier (the rider chose the number). Offering exactly the normal fare is an ordinary booking.
//   - If a captain backs out the ride goes back to searching at the rider's own offer (counters cleared).
//
// BACKWARD COMPATIBILITY (mandatory): only apps sending X-SR-Features: ...,offerfare can offer / counter / raise
// (Rider 2.3.7+, Captain 1.1.8+). Older riders always book the normal fare; older captains just see the offered fare.
const Setting = require('./models/Setting');

const KEY = 'offerFare';
const FEATURE = 'offerfare';
const STEP = 10;
const DEFAULTS = Object.freeze({ enabled: true, minPct: 80, maxPct: 150, maxCounters: 8 });
const NUMS = {
  minPct: [50, 100, 'Lowest offer must be between 50% and 100% of the normal fare'],
  maxPct: [100, 300, 'Highest offer must be between 100% and 300% of the normal fare'],
  maxCounters: [1, 30, 'Counter-offers per ride must be between 1 and 30'],
};
const bad = msg => Object.assign(new Error(msg), { status: 400 });
const wants = req => new RegExp(`(^|,)\\s*${FEATURE}\\s*(,|$)`).test(String((req && req.headers && req.headers['x-sr-features']) || ''));

function normalize(v = {}) {
  const c = { ...DEFAULTS };
  if (typeof v.enabled === 'boolean') c.enabled = v.enabled;
  for (const k of Object.keys(NUMS)) if (typeof v[k] === 'number' && Number.isFinite(v[k])) c[k] = Math.round(v[k]);
  if (c.minPct > 100) c.minPct = 100;
  if (c.maxPct < 100) c.maxPct = 100;
  return c;
}
/** Validate an admin edit (partial body). Pure: returns the new config or throws a 400. */
function validate(body = {}, cur = DEFAULTS) {
  const next = normalize(cur);
  if (body.enabled !== undefined) next.enabled = body.enabled === true || body.enabled === 'true' || body.enabled === 1 || body.enabled === '1';
  for (const [k, [min, max, msg]] of Object.entries(NUMS)) {
    if (body[k] === undefined || body[k] === '') continue;
    const n = Math.round(Number(body[k]));
    if (!(Number.isFinite(n) && n >= min && n <= max && String(body[k]).trim() !== '')) throw bad(msg);
    next[k] = n;
  }
  if (next.minPct > 100 || next.maxPct < 100) throw bad('Lowest offer cannot be above 100% and highest cannot be below 100%');
  return next;
}
let cache = null;
const CACHE_MS = 15 * 1000;
async function getConfig() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.cfg;
  const s = await Setting.findOne({ key: KEY }).lean();
  const cfg = { ...normalize((s && s.value) || {}), updatedAt: s ? s.updatedAt : undefined };
  cache = { at: Date.now(), cfg };
  return cfg;
}
async function saveConfig(body) {
  const next = validate(body || {}, await getConfig());
  await Setting.findOneAndUpdate({ key: KEY }, { $set: { value: next } }, { upsert: true, new: true });
  cache = null;
  return getConfig();
}
const clearCache = () => { cache = null; };

// ---------------- pure helpers (unit-tested) ----------------
const roundStep = n => Math.round((Number(n) || 0) / STEP) * STEP;
/** Allowed offer range for a normal fare: { min, max } in whole Rs 10 steps (min rounded up, max rounded down). */
function bounds(baseFare, cfg = DEFAULTS) {
  const f = Number(baseFare) || 0;
  const min = Math.ceil((f * cfg.minPct) / 100 / STEP - 1e-9) * STEP;
  const max = Math.floor((f * cfg.maxPct) / 100 / STEP + 1e-9) * STEP;
  return { min: Math.min(min, Math.max(STEP, roundStep(f))), max: Math.max(max, roundStep(f)) };
}
/** Clean a rider's offer: { amount } rounded to Rs 10, or { error }. */
function cleanOffer(raw, baseFare, cfg = DEFAULTS) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return { error: 'Enter a valid fare' };
  const amount = roundStep(n), b = bounds(baseFare, cfg);
  if (amount < b.min) return { error: `The lowest fare you can offer for this trip is Rs ${b.min}`, min: b.min, max: b.max };
  if (amount > b.max) return { error: `The highest fare you can offer for this trip is Rs ${b.max}`, min: b.min, max: b.max };
  return { amount };
}
/** A captain's counter must beat the rider's current offer and stay inside the range. */
function cleanCounter(raw, currentFare, baseFare, cfg = DEFAULTS) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return { error: 'Enter a valid fare' };
  const amount = roundStep(n), b = bounds(baseFare, cfg);
  if (amount <= currentFare) return { error: `Your counter must be higher than the rider's offer (Rs ${currentFare}). You can accept the offer instead.` };
  if (amount > b.max) return { error: `The highest fare you can ask for is Rs ${b.max}`, max: b.max };
  return { amount };
}
/** Raising the offer while searching: higher than now, inside the range. */
function cleanRaise(raw, currentFare, baseFare, cfg = DEFAULTS) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return { error: 'Enter a valid fare' };
  const amount = roundStep(n), b = bounds(baseFare, cfg);
  if (amount <= currentFare) return { error: 'The new fare must be higher than your current offer' };
  if (amount > b.max) return { error: `The highest fare you can offer for this trip is Rs ${b.max}`, max: b.max };
  return { amount };
}
/** Fare when a counter is accepted: never below what the rider has offered by now (a raise after the counter wins). */
const agreedFare = (counterAmount, currentFare) => Math.max(Number(counterAmount) || 0, Number(currentFare) || 0);
/** Offer as % of the normal fare. */
const pctOf = (fare, base) => (base > 0 ? Math.round((fare / base) * 100) : 100);
/** Quick-pick amounts for the rider (and captain counters): normal fare steps around it, inside the range. */
function suggestions(baseFare, cfg = DEFAULTS) {
  const b = bounds(baseFare, cfg), f = roundStep(baseFare);
  return [...new Set([f - 20, f - 10, f, f + 20, f + 50].map(x => Math.min(b.max, Math.max(b.min, x))))].sort((x, y) => x - y);
}
/** Captain's take-home for a fare at a commission rate (the same rounding the ledger uses is in commission.js; this is only for display). */
const takeHome = (fare, ratePct) => Math.max(0, Math.round(fare - (fare * (Number(ratePct) || 0)) / 100));

module.exports = { KEY, FEATURE, STEP, DEFAULTS, wants, normalize, validate, getConfig, saveConfig, clearCache, bounds, cleanOffer, cleanCounter, cleanRaise, agreedFare, pctOf, suggestions, takeHome, roundStep };
