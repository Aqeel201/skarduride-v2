// "Add a stop" (multi-stop rides, 23 Dec 2026) - inDrive / Uber / Careem style: the rider adds 1-2 stops between pickup and drop.
// Admin-editable (Setting 'stops'), defaults below.
//
// HOW IT WORKS
//   - The rider app sends `stops: [{name, lat, lng}]` (max `maxStops`) with the fare estimate and the ride request.
//   - The fare is worked out on the FULL OSRM route pickup -> stop 1 -> (stop 2) -> drop (distance + time), plus a small
//     flat `stopFee` per stop (the captain's waiting / detour time). Everything after that (surge, offer your fare,
//     welcome discount) works on this fare exactly like any other ride.
//   - The stops are saved on the ride (additive fields `stops`, `stopFee`) and shown to the captain on the request and
//     on the trip screen, in order.
//
// MONEY RULES: the captain earns the whole (longer) fare - stop fee included - minus the normal commission %.
// No discount is ever taken from the captain. A discount (welcome / quiet) still comes from SkarduRide's share.
//
// BACKWARD COMPATIBILITY: only apps sending X-SR-Features: ...,stops (Rider 2.3.10+ / Captain 1.1.11+) can add stops.
// A ride with stops is shown / accepted only by captains whose app sends `stops` (an old captain app would not show the
// stops and the rider would be surprised). Old riders book normal rides; old captains see only normal rides.
const Setting = require('./models/Setting');
const { haversineKm } = require('./fare');

const KEY = 'stops';
const FEATURE = 'stops';
const DEFAULTS = Object.freeze({ enabled: true, maxStops: 2, stopFee: 30 });
const NUMS = {
  maxStops: [1, 2, 'Stops per ride must be 1 or 2'],
  stopFee: [0, 500, 'Fee per stop must be between Rs 0 and Rs 500'],
};
const MIN_GAP_KM = 0.05; // a stop on top of the previous point (50 m) makes no sense
const bad = msg => Object.assign(new Error(msg), { status: 400 });
const wants = req => new RegExp(`(^|,)\\s*${FEATURE}\\s*(,|$)`).test(String((req && req.headers && req.headers['x-sr-features']) || ''));
const wantsFeatures = str => new RegExp(`(^|,)\\s*${FEATURE}\\s*(,|$)`).test(String(str || ''));

function normalize(v = {}) {
  const c = { ...DEFAULTS };
  if (typeof v.enabled === 'boolean') c.enabled = v.enabled;
  for (const k of Object.keys(NUMS)) if (typeof v[k] === 'number' && Number.isFinite(v[k])) c[k] = Math.round(v[k]);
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

const validLatLng = p => p && typeof p.lat === 'number' && typeof p.lng === 'number' && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
/**
 * Check the stops a rider sent. Returns { stops } (cleaned, maybe empty) or { error }.
 * Rules: array, at most cfg.maxStops, each a real place, not on top of the point before it, never the same as the pickup / drop.
 */
function checkStops(raw, pickup, drop, cfg = DEFAULTS) {
  if (raw == null || (Array.isArray(raw) && raw.length === 0)) return { stops: [] };
  if (!Array.isArray(raw)) return { error: 'Stops must be a list of places' };
  if (!cfg.enabled) return { error: 'Adding stops is switched off right now. Please book a ride without a stop.' };
  if (raw.length > cfg.maxStops) return { error: `You can add up to ${cfg.maxStops} stop${cfg.maxStops === 1 ? '' : 's'} per ride` };
  const out = [];
  let prev = pickup;
  for (const s of raw) {
    if (!validLatLng(s)) return { error: 'Choose a place for each stop' };
    if (haversineKm(prev, s) < MIN_GAP_KM) return { error: 'A stop is too close to the previous point' };
    out.push({ name: String(s.name || 'Pinned location').slice(0, 120), lat: +s.lat, lng: +s.lng });
    prev = s;
  }
  if (haversineKm(prev, drop) < MIN_GAP_KM) return { error: 'The last stop is too close to the drop-off' };
  return { stops: out };
}
/** The flat fee for the stops of a ride. */
const feeFor = (n, cfg = DEFAULTS) => Math.max(0, n | 0) * (cfg.stopFee || 0);
/** The points of the whole trip in order: pickup, stops..., drop. */
const path = (pickup, stops, drop) => [pickup, ...(stops || []), drop];

module.exports = { KEY, FEATURE, DEFAULTS, MIN_GAP_KM, wants, wantsFeatures, normalize, validate, getConfig, saveConfig, clearCache, checkStops, feeFor, path };
