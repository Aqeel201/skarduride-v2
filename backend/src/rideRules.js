// Ride rules (OTA 2026-12-17): waiting charge, "please give me 5 more minutes", search auto-cancel, ride-start OTP.
// Admin-editable (Setting 'rideRules'), defaults below.
//
// WAITING CHARGE
//   The captain taps "I've arrived" (ride status 'arriving', times.arriving). The rider gets a push. The first
//   `freeWaitMin` minutes (default 5) are free; after that every FULL minute costs `waitRatePkr` (default Rs 5) until the
//   captain starts the trip. Optional cap `waitMaxPkr` (0 = no cap). When the trip starts the charge is frozen and added to
//   ride.fare (ride.fareBase keeps the fare before it, ride.waitCharge the charge), so commission, captain share, payouts and
//   receipts treat it exactly like the rest of the fare. A rider who already paid / submitted an online payment before the
//   trip started is not charged extra (the amount they paid can't grow) - recorded as wait.waived = 'prepaid'.
//
// "PLEASE GIVE ME 5 MIN"
//   Once per ride the rider can ask; the captain answers Yes / No. Yes = free waiting becomes `extendedFreeWaitMin`
//   (default 10) instead of 5. No answer = still 5.
//
// SEARCH AUTO-CANCEL
//   A ride still 'searching' after `searchTimeoutMin` (default 15) is cancelled by the server (cancelledBy 'system',
//   no fee) on the next request that touches rides (rider / captain polls, booking, admin), and the rider gets a push.
//
// RIDE-START OTP
//   When the captain accepts, a 4-digit code is made. The rider sees it in the app (and in the "captain arrived" push);
//   the captain must type it to start the trip. Wrong codes are counted: after `otpMaxAttempts` (default 5) wrong codes
//   the captain must wait OTP_LOCK_MS before trying again.
//
// BACKWARD COMPATIBILITY (mandatory): apps that understand these send X-SR-Features: ...,waitotp. A waiting charge and
// the OTP apply only when BOTH the rider app (at booking) and the captain app (at acceptance) sent it, and the OTP is
// only demanded from a request that sends it. Rider 2.1.5 / 2.2 / 2.3.x without this OTA and Captain 1.0.x / 1.1.x
// without it never see a different fare and never need a code.
const crypto = require('crypto');
const Setting = require('./models/Setting');

const KEY = 'rideRules';
const FEATURE = 'waitotp';
const DEFAULTS = Object.freeze({
  waitEnabled: true, freeWaitMin: 5, extendedFreeWaitMin: 10, waitRatePkr: 5, waitMaxPkr: 0,
  searchTimeoutMin: 15, otpEnabled: true, otpMaxAttempts: 5,
});
const OTP_LOCK_MS = 5 * 60 * 1000;
const NUMS = {
  freeWaitMin: [0, 30], extendedFreeWaitMin: [0, 60], waitRatePkr: [0, 100], waitMaxPkr: [0, 5000],
  searchTimeoutMin: [3, 60], otpMaxAttempts: [3, 10],
};
const BOOLS = ['waitEnabled', 'otpEnabled'];
const bad = msg => Object.assign(new Error(msg), { status: 400 });

const wants = req => new RegExp(`(^|,)\\s*${FEATURE}\\s*(,|$)`).test(String((req && req.headers && req.headers['x-sr-features']) || ''));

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
  const label = { freeWaitMin: 'Free waiting minutes', extendedFreeWaitMin: 'Free minutes after "5 more min"', waitRatePkr: 'Waiting charge per minute',
    waitMaxPkr: 'Waiting charge cap', searchTimeoutMin: 'Search auto-cancel minutes', otpMaxAttempts: 'Wrong OTP attempts' };
  for (const [k, [min, max]] of Object.entries(NUMS)) {
    if (body[k] === undefined || body[k] === '') continue;
    const n = Math.round(Number(body[k]));
    if (!(Number.isFinite(n) && n >= min && n <= max && String(body[k]).trim() !== '')) throw bad(`${label[k]} must be between ${min} and ${max}`);
    next[k] = n;
  }
  if (next.extendedFreeWaitMin < next.freeWaitMin) throw bad('Free minutes after "5 more min" must be at least the normal free minutes');
  return next;
}

// Small per-instance cache: rideView asks for the rules for every ride in a list.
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
  const cur = await getConfig();
  const next = validate(body || {}, cur);
  await Setting.findOneAndUpdate({ key: KEY }, { $set: { value: next } }, { upsert: true, new: true });
  cache = null;
  return getConfig();
}
const clearCache = () => { cache = null; };

// ---------------- waiting ----------------
/** Stamp the waiting rules on the ride when a captain accepts (so later admin edits don't move a running ride). */
function waitTerms(cfg, riderApp, captainApp) {
  const applies = !!(cfg.waitEnabled && riderApp && captainApp);
  return { applies, freeMin: cfg.freeWaitMin, extendedMin: cfg.extendedFreeWaitMin, ratePkr: cfg.waitRatePkr, maxPkr: cfg.waitMaxPkr };
}
const freeMinutes = w => (w.extend && w.extend.status === 'accepted' ? w.extendedMin : w.freeMin);
const ms = d => (d ? new Date(d).getTime() : null);
/**
 * Pure: the waiting state of a ride at `now`. null when no waiting charge applies to this ride.
 * phase: 'enroute' (captain not there yet), 'free', 'charging', 'done' (trip started / ride ended).
 */
function waitState(ride, now = Date.now(), opts = {}) {
  const w = ride && ride.wait;
  if (!w || !w.applies) return null;
  const t = ride.times || {};
  const freeMin = freeMinutes(w);
  const base = { freeMin, baseFreeMin: w.freeMin, extendedMin: w.extendedMin, ratePkr: w.ratePkr, maxPkr: w.maxPkr || 0,
    extend: w.extend && w.extend.status ? w.extend.status : 'none' };
  const arrived = ms(t.arriving);
  if (!arrived) return { ...base, phase: ride.status === 'accepted' ? 'enroute' : 'done', waitedSec: 0, chargeableMin: 0, charge: 0 };
  const endMs = opts.end != null ? opts.end : ms(t.ontrip) || ms(t.cancelled) || ms(t.completed) || now;
  const waitedSec = Math.max(0, Math.floor((endMs - arrived) / 1000));
  const chargeableMin = Math.max(0, Math.floor((waitedSec - freeMin * 60) / 60));
  let charge = chargeableMin * (w.ratePkr || 0);
  if (w.maxPkr > 0) charge = Math.min(charge, w.maxPkr);
  const running = ride.status === 'arriving' && !t.ontrip && opts.end == null;
  return { ...base, phase: !running ? 'done' : waitedSec < freeMin * 60 ? 'free' : 'charging',
    arrivedAt: new Date(arrived), freeUntil: new Date(arrived + freeMin * 60e3), waitedSec, chargeableMin, charge };
}
/** Trip starts: freeze the waiting charge into the fare. Mutates the ride; returns the charge added. */
const putWait = (ride, k, v) => (ride.set ? ride.set('wait.' + k, v) : (ride.wait[k] = v));
function applyWaitCharge(ride, now = Date.now()) {
  if (!ride.wait || !ride.wait.applies || ride.waitCharge > 0) return 0;
  const st = waitState(ride, now, { end: now });
  if (!st || !st.arrivedAt) return 0;
  putWait(ride, 'minutes', st.chargeableMin);
  if (st.charge <= 0) return 0;
  const p = ride.payment || {};
  if (p.method && p.method !== 'cash' && ['paid', 'pending'].includes(p.status)) { // already paid online: the amount can't grow
    putWait(ride, 'waived', 'prepaid');
    return 0;
  }
  ride.fareBase = ride.fare;
  ride.waitCharge = st.charge;
  ride.fare = (ride.fare || 0) + st.charge;
  return st.charge;
}

// ---------------- OTP ----------------
const newOtp = () => String(crypto.randomInt(0, 10000)).padStart(4, '0');
const cleanOtp = v => String(v == null ? '' : v).replace(/\D/g, '').slice(0, 4);
function otpTerms(cfg, riderApp, captainApp) {
  if (!(cfg.otpEnabled && riderApp && captainApp)) return { required: false };
  return { required: true, code: newOtp(), attempts: 0, maxAttempts: cfg.otpMaxAttempts };
}
/**
 * Pure check of a typed code. Returns { ok } or { ok:false, status, error, attemptsLeft?, lockedUntil? } and the new
 * otp state in `next` (attempts / lock) for the caller to save.
 */
function checkOtp(otp, typed, now = Date.now()) {
  const max = otp.maxAttempts || DEFAULTS.otpMaxAttempts;
  if (otp.lockedUntil && ms(otp.lockedUntil) > now) {
    const mins = Math.max(1, Math.ceil((ms(otp.lockedUntil) - now) / 60e3));
    return { ok: false, status: 429, error: `Too many wrong ride codes. Try again in ${mins} min.`, lockedUntil: otp.lockedUntil, next: null };
  }
  const code = cleanOtp(typed);
  if (code.length !== 4) return { ok: false, status: 400, error: 'Enter the 4-digit ride code from the rider', needOtp: true, attemptsLeft: max - (otp.attempts || 0), next: null };
  const a = Buffer.from(code), b = Buffer.from(String(otp.code || ''));
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return { ok: true, next: { attempts: 0, lockedUntil: null, verifiedAt: new Date(now) } };
  const attempts = (otp.attempts || 0) + 1;
  if (attempts >= max) {
    const lockedUntil = new Date(now + OTP_LOCK_MS);
    return { ok: false, status: 429, error: 'Too many wrong ride codes. Try again in 5 min.', lockedUntil, next: { attempts: 0, lockedUntil } };
  }
  return { ok: false, status: 400, error: 'Wrong ride code', needOtp: true, attemptsLeft: max - attempts, next: { attempts } };
}

// ---------------- search timeout ----------------
const searchDeadline = (ride, cfg) => new Date(new Date(ride.createdAt).getTime() + cfg.searchTimeoutMin * 60e3);
const searchExpired = (ride, cfg, now = Date.now()) => ride.status === 'searching' && searchDeadline(ride, cfg).getTime() <= now;

module.exports = {
  KEY, FEATURE, DEFAULTS, OTP_LOCK_MS, wants, normalize, validate, getConfig, saveConfig, clearCache,
  waitTerms, waitState, freeMinutes, applyWaitCharge, newOtp, cleanOtp, otpTerms, checkOtp, searchDeadline, searchExpired,
};
