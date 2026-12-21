// "Saved places (Home / Work) + recent destinations" (22 Dec 2026) - Uber / Careem / Yango style.
// Admin-editable (Setting 'savedPlaces'), defaults below.
//
// HOW IT WORKS
//   - Every user (rider or captain, same login) can save a Home and a Work place plus a few named places
//     ("Ammi ka ghar", "Office 2"). They live in their own collection (SavedPlace) - additive, nothing else changes.
//   - Recent destinations are NOT stored: they are worked out from the rider's own last rides (drop places), newest
//     first, near-duplicates (within 150 m) merged, saved places left out. "Clear recent" only stamps
//     user.placesRecentClearedAt (additive field); rides are never touched.
//   - Captain: with a Home saved, a request whose drop is clearly closer to his home than its pickup gets
//     towardHome: true ("🏠 Ghar ki taraf") so at the end of the day he can pick rides that take him home.
//     Information only: fares, commission and bonuses are exactly the same.
//
// MONEY RULES: none. No fare, commission or bonus changes.
// BACKWARD COMPATIBILITY: only apps sending X-SR-Features: ...,places (Rider 2.3.9+ / Captain 1.1.10+) get the new
// fields or can call the endpoints. Older apps never see anything new.
const Setting = require('./models/Setting');
const { haversineKm } = require('./fare');

const KEY = 'savedPlaces';
const FEATURE = 'places';
const KINDS = ['home', 'work', 'other'];
const DEFAULTS = Object.freeze({ enabled: true, maxOther: 5, recentCount: 5, recentDays: 90, towardHome: true, towardHomeMinKm: 1 });
const NUMS = {
  maxOther: [0, 20, 'Other saved places must be between 0 and 20'],
  recentCount: [0, 10, 'Recent destinations must be between 0 and 10'],
  recentDays: [7, 365, 'Recent destinations look-back must be between 7 and 365 days'],
  towardHomeMinKm: [0.5, 20, 'Toward-home distance must be between 0.5 and 20 km'],
};
const DUP_KM = 0.15; // two places closer than 150 m are the same place
const bad = msg => Object.assign(new Error(msg), { status: 400 });
const wants = req => new RegExp(`(^|,)\\s*${FEATURE}\\s*(,|$)`).test(String((req && req.headers && req.headers['x-sr-features']) || ''));

function normalize(v = {}) {
  const c = { ...DEFAULTS };
  for (const k of ['enabled', 'towardHome']) if (typeof v[k] === 'boolean') c[k] = v[k];
  for (const k of Object.keys(NUMS)) if (typeof v[k] === 'number' && Number.isFinite(v[k])) c[k] = k === 'towardHomeMinKm' ? Math.round(v[k] * 10) / 10 : Math.round(v[k]);
  return c;
}
const truthy = x => x === true || x === 'true' || x === 1 || x === '1';
/** Validate an admin edit (partial body). Pure: returns the new config or throws a 400. */
function validate(body = {}, cur = DEFAULTS) {
  const next = normalize(cur);
  for (const k of ['enabled', 'towardHome']) if (body[k] !== undefined) next[k] = truthy(body[k]);
  for (const [k, [min, max, msg]] of Object.entries(NUMS)) {
    if (body[k] === undefined || body[k] === '') continue;
    const raw = Number(body[k]);
    const n = k === 'towardHomeMinKm' ? Math.round(raw * 10) / 10 : Math.round(raw);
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

// ---------------- pure helpers (unit-tested) ----------------
const validLatLng = p => p && typeof p.lat === 'number' && typeof p.lng === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
const clean = s => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim();
/** Check what the app sent for a saved place. Returns { kind, label, name, lat, lng } or throws a 400. */
function checkPlace(body = {}, kind) {
  if (!KINDS.includes(kind)) throw bad('Unknown place type');
  const lat = Number(body.lat), lng = Number(body.lng);
  if (!validLatLng({ lat, lng })) throw bad('Choose a place on the map');
  const name = clean(body.name).slice(0, 120) || 'Pinned location';
  let label = clean(body.label).slice(0, 30);
  if (kind === 'other' && !label) throw bad('Give this place a name');
  if (kind !== 'other') label = kind === 'home' ? 'Home' : 'Work';
  return { kind, label, name, lat: +lat.toFixed(6), lng: +lng.toFixed(6) };
}
const view = p => ({ id: String(p._id), kind: p.kind, label: p.label, name: p.name, lat: p.lat, lng: p.lng, updatedAt: p.updatedAt });
/** Home first, then Work, then the others by name. */
const sortSaved = list => [...list].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || String(a.label).localeCompare(String(b.label)));
const near = (a, b) => haversineKm(a, b) < DUP_KM;
/**
 * Recent destinations from rides (newest first): drops only, near-duplicates merged (count + newest time),
 * saved places and rides before `clearedAt` left out, at most `max`.
 */
function recentFrom(rides, saved = [], { max = DEFAULTS.recentCount, clearedAt } = {}) {
  const out = [];
  const cut = clearedAt ? new Date(clearedAt).getTime() : 0;
  for (const r of rides || []) {
    const d = r && r.drop;
    if (!d || !validLatLng(d)) continue;
    const at = new Date(r.createdAt || 0).getTime();
    if (cut && at <= cut) continue;
    if (saved.some(s => near(s, d))) continue;
    const same = out.find(x => near(x, d));
    if (same) { same.count++; continue; }
    out.push({ name: clean(d.name) || 'Pinned location', lat: d.lat, lng: d.lng, lastAt: new Date(at).toISOString(), count: 1 });
  }
  return out.slice(0, Math.max(0, max));
}
/** Captain heading home: the drop is at least `minKm` closer to home than the pickup is. */
function towardHome(home, pickup, drop, minKm = DEFAULTS.towardHomeMinKm) {
  if (!validLatLng(home) || !validLatLng(pickup) || !validLatLng(drop)) return false;
  return haversineKm(pickup, home) - haversineKm(drop, home) >= minKm;
}

module.exports = { KEY, FEATURE, KINDS, DEFAULTS, DUP_KM, wants, normalize, validate, getConfig, saveConfig, clearCache, checkPlace, view, sortSaved, recentFrom, towardHome };
