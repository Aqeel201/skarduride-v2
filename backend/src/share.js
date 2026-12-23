// "Share trip link + safety check-in" (24 Dec 2026) - Uber "Share my trip" / Careem / inDrive "Trusted contact" style.
// Admin-editable (Setting 'tripShare'), defaults below.
//
// SHARE LINK
//   - The rider taps "Share trip" during a live ride; the server makes a long random link  https://<site>/t/<token>.
//     Anyone with the link (family, no app, no login) sees: the route, the captain's first name, car + plate, the car
//     moving on the map link and the ETA. NEVER phone numbers, fare, payment or ids. The rider can stop sharing any time.
//   - The link works while the ride is live and for `afterEndMin` minutes after it ends, then it is gone.
// SAFETY CHECK-IN
//   - While a trip is running the server watches the captain's position. If the car has stayed (almost) still for
//     `stopMin` minutes, or the trip takes much longer than estimated (`overrunMin` extra), the RIDER is asked
//     "Are you OK?" (in the app + push). "I'm OK" snoozes it `snoozeMin` minutes; "I need help" opens a safety alert in the
//     admin panel at once; no answer for `escalateMin` minutes also opens an alert (kind no_reply).
//   - Nothing here touches fares, commission or the captain's earnings.
// BACKWARD COMPATIBILITY: only apps sending X-SR-Features: ...,share (Rider 2.3.12 / Captain 1.1.13) get the share /
// check-in fields. Older apps never see them and are never asked; the new fields on rides are additive.
const crypto = require('crypto');
const Setting = require('./models/Setting');

const KEY = 'tripShare';
const FEATURE = 'share';
const DEFAULTS = Object.freeze({ enabled: true, afterEndMin: 30, checkInEnabled: true, stopMin: 5, overrunMin: 15, snoozeMin: 10, escalateMin: 3 });
const NUMS = {
  afterEndMin: [0, 240, 'Link stays open after the trip for 0 to 240 minutes'],
  stopMin: [2, 60, 'Standing-still check must be between 2 and 60 minutes'],
  overrunMin: [5, 120, 'Late-trip check must be between 5 and 120 extra minutes'],
  snoozeMin: [2, 60, 'Quiet time after "I am OK" must be between 2 and 60 minutes'],
  escalateMin: [1, 30, 'No-answer alert must be between 1 and 30 minutes'],
};
const MOVE_KM = 0.15;       // the car counts as "moved" when it is more than 150 m from where it was last seen standing
const FRESH_MS = 3 * 60e3;  // a captain position older than this says nothing about standing still
const bad = msg => Object.assign(new Error(msg), { status: 400 });
const wants = req => wantsFeatures(req && req.headers && req.headers['x-sr-features']);
const wantsFeatures = str => new RegExp(`(^|,)\\s*${FEATURE}\\s*(,|$)`).test(String(str || ''));

function normalize(v = {}) {
  const c = { ...DEFAULTS };
  if (typeof v.enabled === 'boolean') c.enabled = v.enabled;
  if (typeof v.checkInEnabled === 'boolean') c.checkInEnabled = v.checkInEnabled;
  for (const k of Object.keys(NUMS)) if (typeof v[k] === 'number' && Number.isFinite(v[k])) c[k] = Math.round(v[k]);
  return c;
}
const truthy = x => x === true || x === 'true' || x === 1 || x === '1';
/** Validate an admin edit (partial body). Pure: returns the new config or throws a 400. */
function validate(body = {}, cur = DEFAULTS) {
  const next = normalize(cur);
  if (body.enabled !== undefined) next.enabled = truthy(body.enabled);
  if (body.checkInEnabled !== undefined) next.checkInEnabled = truthy(body.checkInEnabled);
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

// ---------------- pure helpers (unit-tested) ----------------
const MIN = 60 * 1000;
const newToken = () => crypto.randomBytes(18).toString('base64url');
const validToken = t => typeof t === 'string' && /^[A-Za-z0-9_-]{20,40}$/.test(t);
const shareUrl = (base, token) => `${String(base).replace(/\/$/, '')}/t/${token}`;
const firstName = n => String(n || '').trim().split(/\s+/)[0].slice(0, 20) || 'Rider';
const RUNNING = ['searching', 'accepted', 'arriving', 'ontrip'];
/** Is the share link still open? ride.share = { token, revokedAt }. */
function linkOpen(ride, cfg = DEFAULTS, now = Date.now()) {
  const s = ride && ride.share;
  if (!s || !s.token || s.revokedAt) return false;
  if (RUNNING.includes(ride.status)) return true;
  const end = ride.times && (ride.status === 'completed' ? ride.times.completed : ride.times.cancelled);
  const endMs = end ? new Date(end).getTime() : new Date(ride.updatedAt || now).getTime();
  return now <= endMs + cfg.afterEndMin * MIN;
}
const ETA_STATUS = { searching: 'Finding a captain', accepted: 'Captain is on the way to pickup', arriving: 'Captain has arrived at pickup', ontrip: 'On the trip', completed: 'Trip finished', cancelled: 'Trip cancelled' };
const statusText = status => ETA_STATUS[status] || status;

/**
 * Standing-still tracker. `anchor` = { lat, lng, at } is where the car was last seen and since when it has stayed there.
 * Returns { anchor, stoppedMin, changed }. A moved car resets the anchor; a stale or missing position changes nothing.
 */
function trackAnchor(anchor, loc, locAt, now = Date.now(), haversine) {
  if (!loc || loc.lat == null || loc.lng == null) return { anchor: anchor || null, stoppedMin: 0, changed: false };
  const atMs = locAt ? new Date(locAt).getTime() : now;
  if (now - atMs > FRESH_MS) return { anchor: anchor || null, stoppedMin: 0, changed: false, stale: true };
  if (!anchor || anchor.lat == null || haversine(anchor, loc) > MOVE_KM) return { anchor: { lat: loc.lat, lng: loc.lng, at: new Date(now) }, stoppedMin: 0, changed: true };
  return { anchor, stoppedMin: Math.floor((now - new Date(anchor.at).getTime()) / MIN), changed: false };
}
/** Why should the rider be asked "are you OK?" right now (or null). Only on a running trip. */
function checkInReason(ride, stoppedMin, cfg = DEFAULTS, now = Date.now()) {
  if (!cfg.enabled || !cfg.checkInEnabled || !ride || ride.status !== 'ontrip') return null;
  const ci = ride.checkIn || {};
  if (ci.snoozeUntil && new Date(ci.snoozeUntil).getTime() > now) return null;
  if (stoppedMin >= cfg.stopMin) return 'stopped';
  const started = ride.times && ride.times.ontrip ? new Date(ride.times.ontrip).getTime() : null;
  if (started) {
    const est = Math.max(1, Number(ride.durationMin) || 10);
    const limit = Math.max(est * 1.5, est + cfg.overrunMin);
    if ((now - started) / MIN > limit) return 'overrun';
  }
  return null;
}
/** The check-in has been waiting for an answer longer than escalateMin. */
const overdue = (ci, cfg = DEFAULTS, now = Date.now()) => !!ci && ci.pending === true && !ci.escalatedAt && !!ci.askedAt && now - new Date(ci.askedAt).getTime() >= cfg.escalateMin * MIN;

module.exports = { KEY, FEATURE, DEFAULTS, MOVE_KM, wants, wantsFeatures, normalize, validate, getConfig, saveConfig, clearCache,
  newToken, validToken, shareUrl, firstName, linkOpen, statusText, trackAnchor, checkInReason, overdue };
