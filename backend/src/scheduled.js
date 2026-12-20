// "Scheduled rides" (21 Dec 2026) - Uber / Careem / Yango style: the rider books a trip for LATER (30 min to 7 days ahead).
// Admin-editable (Setting 'scheduledRides'), defaults below.
//
// HOW IT WORKS
//   1. A booking is saved as a ScheduledRide (its own collection: it is NOT a Ride yet, so captains never see it and
//      none of the live-ride code is affected). It stores the pickup, drop, vehicle, the time and the quoted fare.
//   2. `dispatchLeadMin` (default 15) minutes before the pickup time the server turns it into a normal Ride (status
//      searching, ride.scheduledFor = pickup time) and alerts captains nearby. From then on it is an ordinary ride.
//      Dispatch runs lazily (rider / captain / admin polls, every 20 s per instance) - no cron needed.
//   3. The rider can cancel for free until dispatch. After dispatch the normal ride cancel applies.
//   4. If the rider has another active ride when the time comes, dispatch waits (retries) until `graceMin` after the
//      pickup time, then the booking is marked missed and the rider is told.
//
// MONEY RULES
//   - The fare is the NORMAL fare quoted when booking (price lock: no surge added later). Captain earns that fare minus
//     the normal commission % exactly like any ride. No discount is added and nothing is charged at booking time.
//   - Cash only in this first version (payment is settled on the ride itself like any cash ride).
//
// BACKWARD COMPATIBILITY: only apps sending X-SR-Features: ...,schedule (Rider 2.3.9+) can book; older riders never see the
// feature. Older captains see the dispatched ride as a normal request (the scheduledFor field is ignored by them).
const Setting = require('./models/Setting');

const KEY = 'scheduledRides';
const FEATURE = 'schedule';
const DEFAULTS = Object.freeze({ enabled: true, minLeadMin: 30, maxDays: 7, dispatchLeadMin: 15, maxPerRider: 3, graceMin: 10 });
const NUMS = {
  minLeadMin: [10, 360, 'Minimum notice must be between 10 and 360 minutes'],
  maxDays: [1, 30, 'Furthest day ahead must be between 1 and 30 days'],
  dispatchLeadMin: [5, 60, 'Captains are alerted between 5 and 60 minutes before pickup'],
  maxPerRider: [1, 10, 'Scheduled rides per rider must be between 1 and 10'],
  graceMin: [0, 60, 'Waiting for a busy rider must be between 0 and 60 minutes'],
};
const CLASH_MIN = 45; // two bookings of one rider must be at least this far apart
const bad = msg => Object.assign(new Error(msg), { status: 400 });
const wants = req => new RegExp(`(^|,)\\s*${FEATURE}\\s*(,|$)`).test(String((req && req.headers && req.headers['x-sr-features']) || ''));

function normalize(v = {}) {
  const c = { ...DEFAULTS };
  if (typeof v.enabled === 'boolean') c.enabled = v.enabled;
  for (const k of Object.keys(NUMS)) if (typeof v[k] === 'number' && Number.isFinite(v[k])) c[k] = Math.round(v[k]);
  if (c.dispatchLeadMin >= c.minLeadMin) c.dispatchLeadMin = Math.max(5, c.minLeadMin - 5);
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
  if (next.dispatchLeadMin >= next.minLeadMin) throw bad('Captains must be alerted before the minimum notice (alert lead must be smaller than minimum notice)');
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
const MIN = 60 * 1000;
/** Parse the pickup time a rider sent (ISO string or ms). Returns a ms number or NaN. */
function parseWhen(raw) {
  if (raw == null || raw === '') return NaN;
  const t = typeof raw === 'number' ? raw : /^\d{10,}$/.test(String(raw)) ? Number(raw) : Date.parse(String(raw));
  return Number.isFinite(t) ? t : NaN;
}
/** Check a pickup time against the admin window. Returns { whenMs } or { error }. Times are rounded DOWN to the minute. */
function checkWhen(raw, now = Date.now(), cfg = DEFAULTS) {
  const t = parseWhen(raw);
  if (!Number.isFinite(t)) return { error: 'Choose a pickup date and time' };
  const whenMs = Math.floor(t / MIN) * MIN;
  if (whenMs < now + cfg.minLeadMin * MIN) return { error: `Please book at least ${cfg.minLeadMin} minutes ahead. For a ride sooner, book it as a normal ride.`, code: 'tooSoon' };
  if (whenMs > now + cfg.maxDays * 24 * 60 * MIN) return { error: `You can schedule up to ${cfg.maxDays} day${cfg.maxDays === 1 ? '' : 's'} ahead`, code: 'tooFar' };
  return { whenMs };
}
/** When captains get alerted. */
const dispatchAt = (whenMs, cfg = DEFAULTS) => whenMs - cfg.dispatchLeadMin * MIN;
/** Another booking of the same rider too close in time? `others` = [{ when }]. */
const clashes = (whenMs, others = []) => others.some(o => Math.abs(new Date(o.when).getTime() - whenMs) < CLASH_MIN * MIN);
/** Is a stored booking due for dispatch? */
const isDue = (b, now = Date.now()) => !!b && b.status === 'scheduled' && new Date(b.dispatchAt).getTime() <= now;
/** A due booking whose rider stayed busy: give up this long after the pickup time. */
const isMissed = (b, now = Date.now(), cfg = DEFAULTS) => !!b && new Date(b.when).getTime() + cfg.graceMin * MIN < now;
/** Minutes until pickup (negative = past). */
const minutesUntil = (whenMs, now = Date.now()) => Math.round((new Date(whenMs).getTime() - now) / MIN);

module.exports = { KEY, FEATURE, DEFAULTS, CLASH_MIN, wants, normalize, validate, getConfig, saveConfig, clearCache, parseWhen, checkWhen, dispatchAt, clashes, isDue, isMissed, minutesUntil };
