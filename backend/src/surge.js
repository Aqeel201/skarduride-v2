// Demand pricing ("surge", 18 Dec 2026) - like Uber surge / Careem "high demand" / Yango busy areas.
// Admin-editable (Setting 'surge'), defaults below.
//
// HOW IT WORKS
//   Around the rider's pickup (radiusKm, default 3 km) we count
//     demand = ride requests booked in the last `windowMin` (default 10) minutes
//     supply = idle captains: online, KYC-approved, seen in the last 3 minutes, not on a ride
//   More riders than captains -> fares go UP: multiplier = 1 + (demand/supply - 1) * stepPerRatio, rounded down to
//   0.05, capped at maxMultiplier (default 1.5x). It needs at least `minDemand` requests (default 2) so one rider never
//   triggers it. Many idle captains and few riders (supply >= minIdle and supply >= idleRatio x demand) -> "quiet time":
//   the rider gets up to (1 - minMultiplier) off (default 10%).
//
// MONEY RULE (user, Dec 2026): the captain's earning is never reduced.
//   surge up   -> ride.fare is the higher fare; the captain earns it (commission is the normal % of it).
//   quiet time -> ride.fare stays the normal fare (what the captain earns); the rider's discount is paid from
//                 SkarduRide's share, exactly like the welcome offer (ride.discount + reward.kind 'quiet'), and it is
//                 never bigger than SkarduRide's commission on that ride, so SkarduRide never pays out of pocket.
//                 A ride that already has the welcome offer gets no extra quiet discount.
//
// RIDER CONSENT: the rider app sends the multiplier it showed (surgeAccepted). If demand went up since the estimate the
// booking is refused with 409 { surgeChanged, surge } so the rider sees the new fare first. A lower multiplier is
// always fine.
//
// BACKWARD COMPATIBILITY (mandatory): only apps sending X-SR-Features: ...,surge get demand pricing (Rider 2.3.3+).
// Rider 2.1.5 / 2.2 / 2.3.0-2.3.2 always book at the normal fare. Older Captain apps simply see the ride's fare
// (higher on a surge ride) and the existing "rider pays / you earn" line on a quiet-time ride.
const Setting = require('./models/Setting');

const KEY = 'surge';
const FEATURE = 'surge';
const DEFAULTS = Object.freeze({
  enabled: true, maxMultiplier: 1.5, stepPerRatio: 0.25, minDemand: 2,
  quietEnabled: true, minMultiplier: 0.9, minIdle: 3, idleRatio: 3,
  radiusKm: 3, windowMin: 10,
});
const NUMS = {
  maxMultiplier: [1, 2, 'Highest multiplier must be between 1.0x and 2.0x'],
  stepPerRatio: [0.05, 1, 'Increase per extra rider must be between 0.05 and 1'],
  minDemand: [1, 50, 'Minimum requests must be between 1 and 50'],
  minMultiplier: [0.8, 1, 'Quiet-time multiplier must be between 0.8x and 1.0x'],
  minIdle: [1, 50, 'Minimum idle captains must be between 1 and 50'],
  idleRatio: [1, 20, 'Idle captains per request must be between 1 and 20'],
  radiusKm: [1, 15, 'Area radius must be between 1 and 15 km'],
  windowMin: [3, 60, 'Demand window must be between 3 and 60 minutes'],
};
const DECIMALS = { maxMultiplier: 2, stepPerRatio: 2, minMultiplier: 2, radiusKm: 1 };
const BOOLS = ['enabled', 'quietEnabled'];
const SUPPLY_FRESH_MS = 3 * 60 * 1000;
const bad = msg => Object.assign(new Error(msg), { status: 400 });
const wants = req => new RegExp(`(^|,)\\s*${FEATURE}\\s*(,|$)`).test(String((req && req.headers && req.headers['x-sr-features']) || ''));
const roundTo = (n, d) => Math.round(n * 10 ** d) / 10 ** d;

function normalize(v = {}) {
  const c = { ...DEFAULTS };
  for (const k of BOOLS) if (typeof v[k] === 'boolean') c[k] = v[k];
  for (const k of Object.keys(NUMS)) if (typeof v[k] === 'number' && Number.isFinite(v[k])) c[k] = v[k];
  return c;
}
/** Validate an admin edit (partial body). Pure: returns the new config or throws a 400. */
function validate(body = {}, cur = DEFAULTS) {
  const next = normalize(cur);
  for (const k of BOOLS) if (body[k] !== undefined) next[k] = body[k] === true || body[k] === 'true' || body[k] === 1 || body[k] === '1';
  for (const [k, [min, max, msg]] of Object.entries(NUMS)) {
    if (body[k] === undefined || body[k] === '') continue;
    const raw = Number(body[k]);
    const n = DECIMALS[k] != null ? roundTo(raw, DECIMALS[k]) : Math.round(raw);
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
  cache = null; zoneCache.clear();
  return getConfig();
}
const clearCache = () => { cache = null; zoneCache.clear(); };

// ---------------- pure math (unit-tested) ----------------
/**
 * Multiplier for an area. Returns { multiplier, level, demand, supply }.
 * level: 'high' (>= 1.3x), 'busy' (> 1x), 'normal', 'quiet' (< 1x).
 */
function multiplierFor({ demand = 0, supply = 0 } = {}, cfg = DEFAULTS) {
  demand = Math.max(0, Math.floor(Number(demand) || 0)); supply = Math.max(0, Math.floor(Number(supply) || 0));
  const out = m => ({ multiplier: m, level: m >= 1.3 ? 'high' : m > 1 ? 'busy' : m < 1 ? 'quiet' : 'normal', demand, supply });
  if (!cfg.enabled) return out(1);
  if (demand >= cfg.minDemand && demand > supply) {
    const ratio = demand / Math.max(1, supply);
    const raw = 1 + (ratio - 1) * cfg.stepPerRatio;
    const m = Math.min(cfg.maxMultiplier, Math.floor(roundTo(raw, 4) * 20) / 20); // round DOWN to 0.05
    return out(Math.max(1, roundTo(m, 2)));
  }
  if (cfg.quietEnabled && cfg.minMultiplier < 1 && supply >= cfg.minIdle && supply >= cfg.idleRatio * Math.max(1, demand)) return out(roundTo(cfg.minMultiplier, 2));
  return out(1);
}
/** Fare after a surge multiplier (> 1 only), rounded to Rs 10 like every fare, never below the normal fare. */
function surgedFare(fare, m) {
  fare = Number(fare) || 0;
  if (!(m > 1)) return fare;
  return Math.max(fare, Math.round((fare * m) / 10) * 10);
}
/**
 * Quiet-time discount for one ride: fare x (1 - m), rounded DOWN to Rs 10, never more than SkarduRide's commission on
 * the ride (so it is always paid from SkarduRide's share) and never leaving the rider below `minRiderPays`.
 */
function quietDiscount(fare, m, ratePct, minRiderPays = 50) {
  fare = Number(fare) || 0;
  if (!(m < 1) || !(fare > 0)) return 0;
  const want = fare * (1 - m);
  const cap = Math.floor((fare * (Number(ratePct) || 0)) / 100);
  const d = Math.floor(Math.min(want, cap, fare - (minRiderPays || 0)) / 10) * 10;
  return Math.max(0, d);
}

// ---------------- measuring (DB) ----------------
const km = (a, b) => {
  const R = 6371, r = x => (x * Math.PI) / 180;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
// Box around a point (fast Mongo filter), then exact distance in JS.
const box = (p, radiusKm) => {
  const dLat = radiusKm / 111, dLng = radiusKm / (111 * Math.cos((p.lat * Math.PI) / 180));
  return { lat: [p.lat - dLat, p.lat + dLat], lng: [p.lng - dLng, p.lng + dLng] };
};
const zoneCache = new Map(); // ~550 m cells, 20 s, so a burst of estimates / polls costs one query pair
const ZONE_MS = 20 * 1000;
async function idleCaptains(Ride, User, since) {
  const caps = await User.find({ isCaptain: true, online: true, blocked: { $ne: true }, deletedAt: null, 'kyc.status': 'approved',
    lastSeen: { $gte: since }, 'location.lat': { $ne: null } }).select('location').limit(500).lean();
  if (!caps.length) return [];
  const busy = new Set((await Ride.distinct('captain', { status: { $in: ['accepted', 'arriving', 'ontrip'] }, captain: { $in: caps.map(c => c._id) } })).map(String));
  return caps.filter(c => !busy.has(String(c._id)));
}
/** Demand + supply around a point and its multiplier. `opts.excludePassenger` leaves the rider's own requests out (same number at estimate and booking). */
async function measure(point, { Ride, User }, cfg, opts = {}) {
  cfg = cfg || (await getConfig());
  if (!cfg.enabled || !point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return multiplierFor({}, { ...cfg, enabled: false });
  const ck = `${Math.round(point.lat / 0.005)}:${Math.round(point.lng / 0.005)}:${opts.excludePassenger || ''}`;
  const hit = zoneCache.get(ck);
  if (hit && Date.now() - hit.at < ZONE_MS) return hit.v;
  const b = box(point, cfg.radiusKm);
  const since = new Date(Date.now() - cfg.windowMin * 60e3);
  const reqs = await Ride.find({ createdAt: { $gte: since }, 'pickup.lat': { $gte: b.lat[0], $lte: b.lat[1] }, 'pickup.lng': { $gte: b.lng[0], $lte: b.lng[1] },
    ...(opts.excludePassenger ? { passenger: { $ne: opts.excludePassenger } } : {}), cancelledBy: { $nin: ['rider', 'passenger'] } }).select('pickup passenger').limit(1000).lean();
  // one rider re-booking several times counts once
  const demand = new Set(reqs.filter(r => km(point, r.pickup) <= cfg.radiusKm).map(r => String(r.passenger))).size;
  const caps = await idleCaptains(Ride, User, new Date(Date.now() - SUPPLY_FRESH_MS));
  const supply = caps.filter(c => km(point, c.location) <= cfg.radiusKm).length;
  const v = multiplierFor({ demand, supply }, cfg);
  zoneCache.set(ck, { at: Date.now(), v });
  if (zoneCache.size > 500) zoneCache.delete(zoneCache.keys().next().value);
  return v;
}
/**
 * Busy areas for captains (and the admin live view): recent requests grouped into ~2 km cells, each measured with the
 * same formula. Sorted hottest first. Only area names riders picked (pickup place names) and cell centres are shown:
 * never a rider, a phone or an exact address.
 */
async function heat({ Ride, User }, cfg, opts = {}) {
  cfg = cfg || (await getConfig());
  const since = new Date(Date.now() - cfg.windowMin * 60e3);
  const reqs = await Ride.find({ createdAt: { $gte: since }, 'pickup.lat': { $ne: null }, cancelledBy: { $nin: ['rider', 'passenger'] } })
    .select('pickup passenger').limit(2000).lean();
  const caps = await idleCaptains(Ride, User, new Date(Date.now() - SUPPLY_FRESH_MS));
  const CELL = 0.02; // ~2.2 km N-S
  const cells = new Map();
  for (const r of reqs) {
    const k = `${Math.round(r.pickup.lat / CELL)}:${Math.round(r.pickup.lng / CELL)}`;
    const c = cells.get(k) || { lat: 0, lng: 0, n: 0, riders: new Set(), names: {} };
    c.lat += r.pickup.lat; c.lng += r.pickup.lng; c.n++; c.riders.add(String(r.passenger));
    if (r.pickup.name) c.names[r.pickup.name] = (c.names[r.pickup.name] || 0) + 1;
    cells.set(k, c);
  }
  const out = [];
  for (const c of cells.values()) {
    const centre = { lat: roundTo(c.lat / c.n, 3), lng: roundTo(c.lng / c.n, 3) };
    const supply = caps.filter(x => km(centre, x.location) <= cfg.radiusKm).length;
    const m = multiplierFor({ demand: c.riders.size, supply }, cfg);
    const name = Object.entries(c.names).sort((a, b) => b[1] - a[1])[0];
    const here = opts.near ? roundTo(km(opts.near, centre), 1) : undefined;
    out.push({ ...centre, name: name ? String(name[0]).slice(0, 60) : 'Skardu', ...m, awayKm: here });
  }
  out.sort((a, b) => b.multiplier - a.multiplier || b.demand - a.demand);
  return { zones: out.slice(0, opts.max || 10), idleCaptains: caps.length, requests: reqs.length, windowMin: cfg.windowMin };
}
const view = s => (s && s.multiplier ? { multiplier: s.multiplier, level: s.level } : undefined);

module.exports = { KEY, FEATURE, DEFAULTS, wants, normalize, validate, getConfig, saveConfig, clearCache, multiplierFor, surgedFare, quietDiscount, measure, heat, view };
