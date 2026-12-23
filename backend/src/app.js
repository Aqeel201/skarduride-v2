const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const connect = require('./db');
const User = require('./models/User');
const Ride = require('./models/Ride');
const Otp = require('./models/Otp');
const KycImage = require('./models/KycImage');
const { getOtpProvider, sendOtp, hashOtp, checkOtp } = require('./otp');
const OtpSend = require('./models/OtpSend');
const OTP_TTL_MS = 5 * 60 * 1000, OTP_MAX_SENDS = 3, OTP_SEND_WINDOW_MS = 10 * 60 * 1000;
const { sign, requireUser, requireAdmin } = require('./auth');
const { RATES, haversineKm, fareFor, routeInfo, estimates } = require('./fare');
const { OAuth2Client } = require('google-auth-library');
const APP_VERSION = require('./appVersion');
const commission = require('./commission');
const safepay = require('./safepay');
const CommissionPayment = require('./models/CommissionPayment');
const RidePayment = require('./models/RidePayment');
const ridePayments = require('./ridePayments');
const paymentRoutes = require('./routes/payments');
const adminMoneyRoutes = require('./routes/admin');
const pushRoutes = require('./routes/push');
const push = require('./push');
const media = require('./media');
const mediaRoutes = require('./routes/media');
const PushToken = require('./models/PushToken');
const tracking = require('./tracking');
const presence = require('./presence');
const chatRoutes = require('./routes/chat');
const rewards = require('./rewards');
const manualPay = require('./manualPay');
const rideRules = require('./rideRules');
const surge = require('./surge');
const offerFare = require('./offerFare');
const scheduled = require('./scheduled');
const ScheduledRide = require('./models/ScheduledRide');
const stops = require('./stops'); // 23 Dec 2026 multi-stop rides
const share = require('./share'); // 24 Dec 2026 share trip link + safety check-in
const SafetyAlert = require('./models/SafetyAlert');
const savedPlaces = require('./savedPlaces'); // 22 Dec 2026 saved places + recent destinations
const SavedPlace = require('./models/SavedPlace');
const cnicVerify = require('./cnicVerify');
// 19 Dec 2026: Captain apps that auto-read the CNIC and send its expiry / birth date send X-SR-Features: ...,cnicauto
const wantsCnicAuto = req => /(^|,)\s*cnicauto\s*(,|$)/.test(String(req.headers['x-sr-features'] || ''));
const { AsyncLocalStorage } = require('async_hooks');
const CaptainBonus = require('./models/CaptainBonus');
const rewardRoutes = require('./routes/rewards');
const { peek } = require('./auth');
// v2.3 P5: apps that show rewards (strikethrough fare, progress) send X-SR-Features: ...,rewards
const wantsRewards = req => /(^|,)\s*rewards\s*(,|$)/.test(String(req.headers['x-sr-features'] || ''));
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || 'https://skarduride-v2.vercel.app').replace(/\/$/, '');

// Google Sign-In: the app sends a Google ID token whose audience is our Web OAuth client ID.
const GOOGLE_WEB_CLIENT_ID = process.env.GOOGLE_WEB_CLIENT_ID || '884166827230-so5q7nr96theko8ohvbqqdn5v1026l3h.apps.googleusercontent.com';
const googleClient = new OAuth2Client();
async function verifyGoogleIdToken(idToken) {
  // Test hook: only when GOOGLE_TEST_MODE=true (never set in production) accept 'test:<sub>:<email>:<name>' tokens.
  if (process.env.GOOGLE_TEST_MODE === 'true' && typeof idToken === 'string' && idToken.startsWith('test:')) {
    const [, sub, email, name] = idToken.split(':');
    return { sub, email, email_verified: true, name };
  }
  const ticket = await googleClient.verifyIdToken({ idToken, audience: GOOGLE_WEB_CLIENT_ID });
  return ticket.getPayload();
}

const app = express();
app.disable('x-powered-by');
app.use(cors());
// KYC photo uploads are compressed in the app (~1000px JPEG); each request stays far below Vercel's 4.5 MB body limit.
// v2.3 media uploads: one request carries at most 2.5 MB of file (≈3.4 MB base64); bigger files are chunked (src/media.js).
const jsonSmall = express.json({ limit: '100kb' }), jsonUpload = express.json({ limit: '3mb' }), jsonMedia = express.json({ limit: '3600kb' });
const isMediaUpload = p => p === '/api/media' || p.startsWith('/api/media/uploads') || p === '/api/me/avatar' || p === '/api/me/vehicle-photo';
const rawWebhook = express.text({ type: '*/*', limit: '100kb' });
// JazzCash posts its result as an HTML form (application/x-www-form-urlencoded).
const formSmall = express.urlencoded({ extended: false, limit: '50kb' });
app.use((req, res, next) => {
  if (req.path === '/api/pay/safepay/webhook') return rawWebhook(req, res, next);
  if (req.path.startsWith('/api/pay/jazzcash/')) return formSmall(req, res, err => (err ? next(err) : jsonSmall(req, res, next)));
  return (req.path === '/api/kyc/image' ? jsonUpload : isMediaUpload(req.path) ? jsonMedia : jsonSmall)(req, res, next);
});
// Per-request context (2026-12-16): lets rideView know whether the calling app understands manual transfers
// (X-SR-Features: manualpay). Older apps see a 'manual' ride as 'easypaisa' (an online TID payment they can draw).
const reqCtx = new AsyncLocalStorage();
app.use((req, res, next) => reqCtx.run({ manualPay: manualPay.wants(req) || req.path.startsWith('/api/admin'), req }, next));
const knowsManualPay = () => !!(reqCtx.getStore() || {}).manualPay;

const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const DEMO_OTP = () => getOtpProvider().demo;
const ACTIVE = ['searching', 'accepted', 'arriving', 'ontrip'];
const SEARCH_RADIUS_KM = 25;
const ONLINE_WINDOW_MS = 3 * 60 * 1000;

// tiny in-memory rate limiter (per instance; fine for serverless free tier)
const hits = new Map();
function limit(max, windowMs) {
  return (req, res, next) => {
    const key = req.path + '|' + (req.headers['x-forwarded-for'] || req.ip || '').split(',')[0];
    const now = Date.now(); const h = hits.get(key) || { n: 0, t: now };
    if (now - h.t > windowMs) { h.n = 0; h.t = now; }
    h.n++; hits.set(key, h);
    if (h.n > max) return res.status(429).json({ error: 'Too many requests, please wait a moment' });
    next();
  };
}

// App-store reviewer login (e.g. Amazon Appstore): ONE fixed test number + fixed code, no SMS sent.
// Env REVIEWER_LOGIN="03XXXXXXXXX:NNNNNN" (unset = off). Real users are unaffected; global demo OTP stays off.
function reviewerLogin() {
  const m = String(process.env.REVIEWER_LOGIN || '').trim().match(/^(\+?\d[\d\s-]*):(\d{6})$/);
  if (!m) return null;
  const phone = normPhone(m[1]);
  return phone ? { phone, code: m[2] } : null;
}
const isReviewerPhone = phone => { const r = reviewerLogin(); return !!r && r.phone === phone; };

function normPhone(p) {
  let d = String(p || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+92')) d = '0' + d.slice(3);
  else if (d.startsWith('92') && d.length === 12) d = '0' + d.slice(2);
  if (!/^03\d{9}$/.test(d)) return null;
  return d;
}
const validPlace = p => p && typeof p.lat === 'number' && typeof p.lng === 'number' && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
const cleanPlace = p => ({ name: String(p.name || 'Pinned location').slice(0, 120), lat: +p.lat, lng: +p.lng });

const kycStatus = u => (u && u.kyc && u.kyc.status) || 'not_submitted';
// v2.3: photo URLs are signed (see src/media.js); fields are new, so v2.1.5 / v2.2 apps simply ignore them.
const avatarUrl = u => (u && u.photo && u.photo.avatar ? media.signedPath(u.photo.avatar) : undefined);
const vehiclePhotoUrl = u => (u && u.isCaptain && u.photo && u.photo.vehicle ? media.signedPath(u.photo.vehicle) : undefined);
const rating1 = u => Math.round(((u && u.rating) || 5) * 10) / 10;
const riderRating = require('./riderRating');
const riderRating1 = riderRating.riderRating1;
function publicUser(u) {
  if (!u) return null;
  const ec = u.emergencyContact || {};
  return {
    id: u._id, phone: u.phone, name: u.name, email: u.email || undefined, google: !!u.googleId, isCaptain: u.isCaptain, vehicle: u.vehicle,
    online: u.online, rating: rating1(u), ratingCount: u.ratingCount || 0, createdAt: u.createdAt,
    riderRating: riderRating1(u), riderRatingCount: u.riderRatingCount || 0, // Dec 2026: as a rider (new fields)
    kyc: { status: kycStatus(u), reason: (u.kyc && u.kyc.reason) || undefined },
    avatarUrl: avatarUrl(u), vehiclePhotoUrl: vehiclePhotoUrl(u),
    emergencyContact: ec.phone ? { name: ec.name || '', phone: ec.phone } : undefined,
  };
}
const LIVE_STATES = ['accepted', 'arriving', 'ontrip'];
// v2.3 P3: the captain's position is shared with the rider only while the ride is live (it used to be in every
// history row too). heading / locationAt are new fields; older apps only read `location` on the live ride.
function captainCard(u, live = true) {
  if (!u) return null;
  return {
    id: u._id, name: u.name, phone: u.phone, vehicle: u.vehicle, rating: rating1(u), ratingCount: u.ratingCount || 0,
    location: live ? u.location : undefined,
    heading: live && u.live && u.live.heading != null ? u.live.heading : undefined,
    locationAt: live && u.live && u.live.at ? u.live.at : undefined,
    avatarUrl: avatarUrl(u), vehiclePhotoUrl: vehiclePhotoUrl(u),
  };
}
async function rideView(r, opts = {}) {
  opts = opts && typeof opts === 'object' ? opts : {};
  await r.populate([{ path: 'captain' }, { path: 'passenger' }]);
  const rules = await rideRuleFields(r);
  const shareF = await shareFields(r).catch(e => { console.warn('share fields failed:', e.message); return {}; }); // 24 Dec 2026 (new fields, only for apps sending the feature)
  return {
    ...rules, ...shareF,
    id: r._id, status: r.status, vehicleType: r.vehicleType, pickup: r.pickup, drop: r.drop,
    // v2.3 P5: `fare` is what the RIDER pays (so every app, old or new, collects / charges the right amount);
    // fareFull is the full fare the captain earns, discount what SkarduRide pays from its share.
    distanceKm: r.distanceKm, durationMin: r.durationMin, fare: rewards.riderPays(r), rating: r.rating,
    fareFull: r.fare, discount: r.discount > 0 ? r.discount : undefined, reward: r.discount > 0 && r.reward && r.reward.kind ? { kind: r.reward.kind, n: r.reward.n, of: r.reward.of } : undefined,
    cancelledBy: r.cancelledBy, createdAt: r.createdAt, times: r.times,
    payment: paymentView(r.payment),
    commission: r.status === 'completed' ? r.commission : undefined, captainShare: r.captainShare != null ? r.captainShare : undefined,
    captain: captainCard(r.captain, LIVE_STATES.includes(r.status)),
    tracking: LIVE_STATES.includes(r.status) ? tracking.tracking(r, r.captain) : undefined, // v2.3 P3: live distance / ETA to pickup or drop
    // Dec 2026: passenger.rating is the rating the rider got FROM CAPTAINS (it used to show the captain-side number).
    passenger: r.passenger ? { id: r.passenger._id, name: r.passenger.name, phone: r.passenger.phone, rating: riderRating1(r.passenger), ratingCount: r.passenger.riderRatingCount || 0, avatarUrl: avatarUrl(r.passenger) } : null,
    // Dec 2026: has the captain rated (or skipped rating) this rider? Stars + tags only for the captain's history / admin.
    riderRated: r.status === 'completed' ? riderRating.isRated(r) : undefined,
    riderRating: opts.riderStars && r.riderRating && r.riderRating.stars ? { stars: r.riderRating.stars, tags: r.riderRating.tags || [], comment: r.riderRating.comment || undefined, at: r.riderRating.at } : undefined,
    chat: chatRoutes.rideChatSummary(r), // v2.3 P4: unread badge, open / read-only, ringing call (new field)
    // 18 Dec 2026 demand pricing (src/surge.js): multiplier + level the ride was booked at; baseFare = normal fare (new fields)
    surge: r.surge && r.surge.multiplier && r.surge.multiplier !== 1 ? { multiplier: r.surge.multiplier, level: r.surge.level, baseFare: r.surge.baseFare } : undefined,
    offer: await offerView(r), // 20 Dec 2026 "Offer your fare" (new field)
    stops: r.stops && r.stops.length ? r.stops.map(x => ({ name: x.name, lat: x.lat, lng: x.lng })) : undefined, // 23 Dec 2026 "Add a stop" (new field)
    stopFee: r.stops && r.stops.length ? r.stopFee || 0 : undefined,
  };
}
// 20 Dec 2026 "Offer your fare" (src/offerFare.js): what the rider offered and, while searching, the captains' counters
// (shown to the ride's rider only). Rides without an offer return undefined.
async function offerView(r) {
  const o = r.offer;
  if (!o || !o.amount) return undefined;
  const req = (reqCtx.getStore() || {}).req;
  const viewer = req && req.user ? String(req.user._id) : null;
  const pid = r.passenger && (r.passenger._id || r.passenger);
  const out = { amount: o.amount, baseFare: o.baseFare, pct: offerFare.pctOf(r.fare, o.baseFare), agreed: r.status === 'searching' ? undefined : r.fare };
  if (r.status === 'searching' && viewer && String(pid) === viewer) {
    const cfg = await offerFare.getConfig();
    const b = offerFare.bounds(o.baseFare, cfg);
    out.max = b.max; out.min = b.min;
    const pend = (o.counters || []).filter(c => c.status === 'pending' && c.amount >= r.fare);
    const caps = pend.length ? await User.find({ _id: { $in: pend.map(c => c.captain) }, online: true, blocked: { $ne: true } }).select('name rating ratingCount vehicle location photo avatarUrl').lean() : [];
    const byId = new Map(caps.map(c => [String(c._id), c]));
    out.counters = pend.filter(c => byId.has(String(c.captain))).map(c => {
      const u = byId.get(String(c.captain));
      return { id: c._id, amount: c.amount, at: c.at, captain: { name: u.name, rating: u.rating || 5, ratingCount: u.ratingCount || 0, avatarUrl: avatarUrl(u),
        vehicle: u.vehicle ? { type: u.vehicle.type, model: u.vehicle.model, color: u.vehicle.color } : undefined,
        awayKm: u.location && u.location.lat != null && r.pickup ? +haversineKm(u.location, r.pickup).toFixed(1) : null } };
    }).sort((a, b2) => a.amount - b2.amount);
  }
  return out;
}
// OTA 2026-12-17 (src/rideRules.js): new ride fields. Older apps ignore unknown fields, and the OTP code is shown ONLY to
// the ride's rider (never to the captain, never in lists of other people's rides).
async function rideRuleFields(r) {
  const out = { serverTime: new Date() };
  const req = (reqCtx.getStore() || {}).req;
  const viewer = req && req.user ? String(req.user._id) : null;
  const pid = r.passenger && (r.passenger._id || r.passenger), cid = r.captain && (r.captain._id || r.captain);
  const isRider = !!viewer && String(pid) === viewer, isCaptain = !!viewer && !!cid && String(cid) === viewer;
  if (r.scheduledFor) out.scheduledFor = r.scheduledFor; // 21 Dec 2026 scheduled rides
  if (r.waitCharge > 0) { out.fareBase = r.fareBase; out.waitCharge = r.waitCharge; }
  if (r.status === 'searching') {
    const cfg = await rideRules.getConfig();
    out.searchExpiresAt = rideRules.searchDeadline(r, cfg); out.searchTimeoutMin = cfg.searchTimeoutMin;
  }
  if (r.status === 'cancelled' && r.cancelledBy === 'system') out.cancelReason = r.cancelReason || 'No captain found';
  const st = r.status !== 'searching' ? rideRules.waitState(r) : null;
  if (st) {
    const done = !!(r.times && r.times.ontrip);
    out.waiting = { ...st, charge: done ? r.waitCharge || 0 : st.charge, minutes: done ? (r.wait && r.wait.minutes) || 0 : undefined,
      waived: (r.wait && r.wait.waived) || undefined, canAskMore: isRider && ['accepted', 'arriving'].includes(r.status) && st.extend === 'none' && st.extendedMin > st.baseFreeMin };
  }
  const o = r.startOtp;
  if (o && o.required) {
    if (['accepted', 'arriving'].includes(r.status)) {
      if (isRider) out.startOtp = { required: true, code: o.code };
      else if (isCaptain) out.startOtp = { required: true, attemptsLeft: Math.max(0, (o.maxAttempts || 5) - (o.attempts || 0)), lockedUntil: o.lockedUntil && o.lockedUntil > new Date() ? o.lockedUntil : undefined };
      else out.startOtp = { required: true };
    } else out.startOtp = { required: true, verified: !!o.verifiedAt };
  }
  return out;
}
// Search auto-cancel: a ride nobody accepted within searchTimeoutMin (default 15) is cancelled by the server, no fee.
async function expireRide(ride, cfg) {
  if (!ride || !rideRules.searchExpired(ride, cfg)) return ride;
  const r = await Ride.findOneAndUpdate({ _id: ride._id, status: 'searching' },
    { $set: { status: 'cancelled', cancelledBy: 'system', cancelReason: 'No captain found', 'times.cancelled': new Date() } }, { new: true });
  if (!r) return (await Ride.findById(ride._id)) || ride;
  await push.notify(r.passenger, 'customer', 'rideExpired', { min: cfg.searchTimeoutMin }, { rideId: String(r._id) });
  return r;
}
let lastSweep = 0;
async function expireSearches() {
  if (Date.now() - lastSweep < 20 * 1000) return; // at most every 20 s per instance
  lastSweep = Date.now();
  await dispatchScheduled().catch(e => console.warn('scheduled dispatch failed:', e.message));
  await escalateCheckIns().catch(e => console.warn('check-in escalation failed:', e.message));
  const cfg = await rideRules.getConfig();
  const stale = await Ride.find({ status: 'searching', createdAt: { $lte: new Date(Date.now() - cfg.searchTimeoutMin * 60e3) } }).limit(20);
  for (const r of stale) await expireRide(r, cfg).catch(e => console.warn('expire failed:', e.message));
}
// Ride payment as the app sees it. channel (manual transfer: bank / easypaisa / jazzcash) is a new field.
function paymentView(p) {
  p = p || {};
  const method = p.method || 'cash', manual = method === 'manual', knows = knowsManualPay();
  return { method: manual && !knows ? 'easypaisa' : method, channel: manual && knows ? p.channel || undefined : undefined,
    status: p.status || 'unpaid', collectedBy: p.collectedBy || undefined, paidAt: p.paidAt || undefined };
}

// ---------- public ----------
app.get(['/api', '/api/health'], wrap(async (req, res) => {
  let db = 'down';
  try { await connect(); db = 'up'; } catch (e) { db = 'down: ' + e.message; }
  res.json({ ok: true, service: 'SkarduRide API v2', db, demoOtp: DEMO_OTP(), otpProvider: getOtpProvider().name, time: new Date().toISOString() });
}));
app.get('/api/config', (req, res) => res.json({
  rates: RATES, demoOtp: DEMO_OTP(), demoOtpCode: DEMO_OTP() ? '123456' : undefined,
  city: { name: 'Skardu', center: { lat: 35.2971, lng: 75.6333 } }, searchRadiusKm: SEARCH_RADIUS_KM,
}));

// Latest Android build, used by the app's "Check for updates".
app.get('/api/app/version', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { captain, ...customer } = APP_VERSION;
  res.json(req.query.app === 'captain' ? captain : customer); // rider app (default, also old builds) or Captain app
});

app.use('/api', wrap(async (req, res, next) => { await connect(); next(); }));

// ---------- auth ----------
app.post('/api/auth/request-otp', limit(8, 10 * 60 * 1000), wrap(async (req, res) => {
  const phone = normPhone(req.body.phone);
  if (!phone) return res.status(400).json({ error: 'Enter a valid Pakistani mobile number (03XXXXXXXXX)' });
  // Per-number limit (on top of the per-IP limit): at most 3 codes per 10 minutes.
  const recent = await OtpSend.countDocuments({ phone, createdAt: { $gte: new Date(Date.now() - OTP_SEND_WINDOW_MS) } });
  if (recent >= OTP_MAX_SENDS && !isReviewerPhone(phone)) return res.status(429).json({ error: 'Too many codes requested for this number. Please wait 10 minutes.' });
  let sent;
  const reviewer = reviewerLogin();
  if (reviewer && reviewer.phone === phone) sent = { code: reviewer.code, provider: 'reviewer', demo: false }; // store review: no SMS, code never returned
  else try { sent = await sendOtp(phone); } catch (e) {
    console.error('OTP not sent:', e.message);
    return res.status(503).json({ error: 'Could not send the code right now. Please try again shortly.' });
  }
  await Otp.deleteMany({ phone });
  await Otp.create({ phone, codeHash: hashOtp(phone, sent.code), expiresAt: new Date(Date.now() + OTP_TTL_MS) });
  await OtpSend.create({ phone, provider: sent.provider });
  const exists = !!(await User.exists({ phone }));
  // Demo provider (no SMS gateway, or the gateway failed): the code is returned so the app can show it.
  res.json({ ok: true, phone, isNewUser: !exists, demo: sent.demo, demoCode: sent.demo ? sent.code : undefined, expiresInSec: OTP_TTL_MS / 1000 });
}));

app.post('/api/auth/verify-otp', limit(20, 10 * 60 * 1000), wrap(async (req, res) => {
  const phone = normPhone(req.body.phone);
  const code = String(req.body.code || '').trim();
  if (!phone) return res.status(400).json({ error: 'Invalid phone number' });
  const otp = await Otp.findOne({ phone });
  if (!otp || otp.expiresAt < new Date()) return res.status(400).json({ error: 'Code expired. Please request a new code.' });
  if (otp.attempts >= 5) return res.status(429).json({ error: 'Too many wrong attempts. Please request a new code.' });
  if (!checkOtp(phone, code, otp.codeHash)) { otp.attempts++; await otp.save(); return res.status(400).json({ error: 'Wrong code' }); }
  let user = await User.findOne({ phone });
  if (!user) {
    const name = String(req.body.name || '').trim() || (isReviewerPhone(phone) ? 'App Reviewer' : '');
    if (name.length < 2) return res.status(400).json({ error: 'New account: please enter your name', needName: true });
    user = await User.create({ phone, name });
  }
  await Otp.deleteMany({ phone });
  res.json({ token: sign({ uid: String(user._id) }), user: publicUser(user) });
}));

// Google Sign-In. New users also give a mobile number (captains and passengers call each other) and a name.
app.post('/api/auth/google', limit(20, 10 * 60 * 1000), wrap(async (req, res) => {
  const idToken = String(req.body.idToken || '');
  if (!idToken) return res.status(400).json({ error: 'Google sign-in failed. Please try again.' });
  let g;
  try { g = await verifyGoogleIdToken(idToken); } catch (e) { return res.status(401).json({ error: 'Google sign-in failed. Please try again.' }); }
  if (!g || !g.sub || !g.email || g.email_verified === false) return res.status(401).json({ error: 'Google sign-in failed. Please try again.' });
  const email = String(g.email).toLowerCase();
  let user = await User.findOne({ googleId: g.sub }) || await User.findOne({ email });
  if (user) {
    if (user.blocked) return res.status(403).json({ error: 'Account blocked. Contact support.' });
    if (!user.googleId) { user.googleId = g.sub; user.email = email; await user.save(); }
    return res.json({ token: sign({ uid: String(user._id) }), user: publicUser(user) });
  }
  const suggestedName = String(g.name || '').trim().slice(0, 60);
  const phone = req.body.phone ? normPhone(req.body.phone) : null;
  const name = String(req.body.name || suggestedName).trim().slice(0, 60);
  if (!req.body.phone) return res.json({ needProfile: true, email, name: suggestedName });
  if (!phone) return res.status(400).json({ error: 'Enter a valid Pakistani mobile number (03XXXXXXXXX)' });
  if (name.length < 2) return res.status(400).json({ error: 'New account: please enter your name', needName: true });
  if (await User.exists({ phone })) return res.status(409).json({ error: 'This mobile number already has an account. Log in with your phone number.' });
  user = await User.create({ phone, name, email, googleId: g.sub });
  res.json({ token: sign({ uid: String(user._id) }), user: publicUser(user) });
}));

// ---------- profile ----------
app.get('/api/me', requireUser, wrap(async (req, res) => res.json({ user: publicUser(req.user) })));
app.patch('/api/me', requireUser, wrap(async (req, res) => {
  const u = req.user;
  if (req.body.name !== undefined) {
    const name = String(req.body.name || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2) return res.status(400).json({ error: 'Please enter your name' });
    u.name = name.slice(0, 60);
  }
  if (req.body.emergencyContact !== undefined) { // v2.3: { name, phone } or null to remove
    const ec = req.body.emergencyContact || {};
    if (!ec.phone) u.emergencyContact = { name: '', phone: '' };
    else {
      const phone = normPhone(ec.phone);
      if (!phone) return res.status(400).json({ error: 'Enter a valid mobile number for your emergency contact' });
      if (phone === u.phone) return res.status(400).json({ error: 'Emergency contact must be someone else\'s number' });
      u.emergencyContact = { name: String(ec.name || '').trim().slice(0, 40), phone };
    }
  }
  if (req.body.vehicle && !kycLocked(u)) { // vehicle is part of driver verification; locked while pending/approved
    const v = req.body.vehicle;
    if (v.type && RATES[v.type]) u.vehicle.type = v.type;
    ['model', 'plate', 'color'].forEach(k => { if (typeof v[k] === 'string') u.vehicle[k] = v[k].trim().slice(0, 40); });
  }
  await u.save();
  res.json({ user: publicUser(u) });
}));
// v2.3 profile summary: completed rides on each side, km, member since.
app.get('/api/me/stats', requireUser, wrap(async (req, res) => {
  const u = req.user;
  const agg = side => Ride.aggregate([{ $match: { [side]: u._id, status: 'completed' } }, { $group: { _id: null, n: { $sum: 1 }, km: { $sum: '$distanceKm' } } }]);
  const [p, c] = await Promise.all([agg('passenger'), u.isCaptain ? agg('captain') : []]);
  res.json({
    ridesTaken: (p[0] && p[0].n) || 0, kmRidden: Math.round(((p[0] && p[0].km) || 0) * 10) / 10,
    tripsDriven: (c[0] && c[0].n) || 0, kmDriven: Math.round(((c[0] && c[0].km) || 0) * 10) / 10,
    rating: rating1(u), ratingCount: u.ratingCount || 0, memberSince: u.createdAt,
    riderRating: riderRating1(u), riderRatingCount: u.riderRatingCount || 0, // Dec 2026: as a rider
  });
}));
// v2.3 account deletion (Google Play requires it). Rides stay for the captain's / rider's records and money
// ledgers, but the account is anonymised: name, phone, email, photos, emergency contact, KYC photos, push tokens.
app.post('/api/me/delete', requireUser, limit(5, 10 * 60 * 1000), wrap(async (req, res) => {
  const u = req.user;
  if (req.body.confirm !== 'DELETE') return res.status(400).json({ error: 'Please confirm account deletion' });
  const active = await Ride.exists({ $or: [{ passenger: u._id }, { captain: u._id }], status: { $in: ACTIVE } });
  if (active) return res.status(409).json({ error: 'Finish or cancel your current ride before deleting your account' });
  if (u.isCaptain) {
    const s = await commission.summary(u._id);
    if (s.commission.owed > 0) return res.status(409).json({ error: 'Please pay your pending commission before deleting your account', owed: s.commission.owed });
  }
  await media.removeOwned(u._id);
  await Promise.all([KycImage.deleteMany({ user: u._id }), PushToken.deleteMany({ user: u._id }), SavedPlace.deleteMany({ user: u._id })]);
  u.name = 'Deleted user'; u.phone = `deleted-${u._id}`; u.email = undefined; u.googleId = undefined;
  u.photo = {}; u.emergencyContact = { name: '', phone: '' }; u.online = false; u.blocked = true; u.deletedAt = new Date();
  if (u.kyc) { u.kyc.cnic = ''; u.kyc.fullName = ''; }
  await u.save();
  res.json({ ok: true });
}));
app.post('/api/me/captain', requireUser, wrap(async (req, res) => {
  const v = req.body.vehicle || {};
  if (!RATES[v.type]) return res.status(400).json({ error: 'Choose a vehicle type (bike / mini / car)' });
  if (!v.plate || String(v.plate).trim().length < 3) return res.status(400).json({ error: 'Enter the number plate' });
  const u = req.user;
  u.isCaptain = true;
  u.vehicle = { type: v.type, model: String(v.model || '').slice(0, 40), plate: String(v.plate).trim().toUpperCase().slice(0, 20), color: String(v.color || '').slice(0, 20) };
  await u.save();
  res.json({ user: publicUser(u) });
}));

// ---------- driver verification (KYC) ----------
const KYC_KINDS = ['cnicFront', 'cnicBack', 'selfie', 'license', 'vehicleReg'];
const MAX_IMAGE_BYTES = 2.5 * 1024 * 1024;
const normCnic = c => { const d = String(c || '').replace(/\D/g, ''); return d.length === 13 ? d : null; };
const fmtCnic = d => d ? `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}` : '';
function imageType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}
async function kycView(u) {
  const imgs = await KycImage.find({ user: u._id }).select('kind size updatedAt');
  return {
    status: kycStatus(u), reason: (u.kyc && u.kyc.reason) || undefined,
    fullName: (u.kyc && u.kyc.fullName) || '', cnic: fmtCnic(u.kyc && u.kyc.cnic),
    submittedAt: u.kyc && u.kyc.submittedAt, reviewedAt: u.kyc && u.kyc.reviewedAt,
    expiry: (u.kyc && u.kyc.expiry) || '', lifetime: !!(u.kyc && u.kyc.lifetime), dob: (u.kyc && u.kyc.dob) || '',
    vehicle: u.vehicle, images: Object.fromEntries(KYC_KINDS.map(k => [k, imgs.some(i => i.kind === k)])),
  };
}
const kycLocked = u => ['pending', 'approved'].includes(kycStatus(u));
app.get('/api/kyc', requireUser, wrap(async (req, res) => res.json({ kyc: await kycView(req.user) })));
app.post('/api/kyc/image', requireUser, limit(40, 10 * 60 * 1000), wrap(async (req, res) => {
  const u = req.user;
  if (kycLocked(u)) return res.status(409).json({ error: kycStatus(u) === 'approved' ? 'Your verification is already approved' : 'Your verification is under review' });
  const kind = String(req.body.kind || '');
  if (!KYC_KINDS.includes(kind)) return res.status(400).json({ error: 'Unknown document type' });
  const b64 = String(req.body.data || '').replace(/^data:image\/\w+;base64,/, '');
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) return res.status(400).json({ error: 'Photo is missing' });
  if (buf.length > MAX_IMAGE_BYTES) return res.status(413).json({ error: 'Photo is too large' });
  const type = imageType(buf);
  if (!type) return res.status(400).json({ error: 'Photo must be a JPEG or PNG image' });
  await KycImage.findOneAndUpdate({ user: u._id, kind }, { $set: { data: buf, contentType: type, size: buf.length } }, { upsert: true, new: true, setDefaultsOnInsert: true });
  if ((kind === 'cnicFront' || kind === 'cnicBack') && u.kyc && u.kyc.ocr && u.kyc.ocr[kind]) { // new photo: old reading is stale
    await User.updateOne({ _id: u._id }, { $unset: { ['kyc.ocr.' + kind]: 1 } });
  }
  res.json({ ok: true, kind, size: buf.length });
}));
// ---- 19 Dec 2026 CNIC half-auto verification (src/cnicVerify.js) ----
// Reads one CNIC side (cached per uploaded photo). Returns null when the photo can't be read.
async function readCnicSide(u, kind, { fresh = false } = {}) {
  const cached = u.kyc && u.kyc.ocr && u.kyc.ocr[kind];
  if (cached && !fresh) return cached;
  const img = await KycImage.findOne({ user: u._id, kind }).select('data');
  if (!img) return null;
  try {
    const r = await cnicVerify.ocrCnic(img.data);
    const { text, ...fields } = r;
    const val = { ...fields, at: new Date().toISOString() };
    await User.updateOne({ _id: u._id }, { $set: { ['kyc.ocr.' + kind]: val } });
    if (!u.kyc) u.kyc = {};
    u.kyc.ocr = { ...(u.kyc.ocr || {}), [kind]: val };
    return val;
  } catch (e) {
    console.warn('cnic ocr failed:', e && e.message);
    return null;
  }
}
const driverLabel = d => `${(d.kyc && d.kyc.fullName) || d.name || 'driver'} · ${d.phone || ''}`.trim();
// Runs every automatic check and stores the result on u.kyc.auto (caller saves). Never throws.
async function runAutoCheck(u) {
  try {
    const front = await readCnicSide(u, 'cnicFront');
    const back = await readCnicSide(u, 'cnicBack');
    const ocr = cnicVerify.mergeOcr(front, back);
    const [selfie, cnicFront] = await Promise.all(['selfie', 'cnicFront'].map(kind => KycImage.findOne({ user: u._id, kind }).select('data')));
    const face = selfie && cnicFront ? await cnicVerify.compareFaces(selfie.data, cnicFront.data) : { error: 'photos missing' };
    const k = u.kyc || {};
    const dupe = k.cnic ? await User.findOne({ _id: { $ne: u._id }, 'kyc.cnic': k.cnic, 'kyc.status': { $in: ['pending', 'approved'] } }).select('name phone kyc.fullName') : null;
    const ocrDupe = ocr.cnic && ocr.cnic !== k.cnic ? await User.findOne({ _id: { $ne: u._id }, 'kyc.cnic': ocr.cnic, 'kyc.status': { $in: ['pending', 'approved'] } }).select('name phone kyc.fullName') : null;
    const res = cnicVerify.buildChecks({
      entered: { fullName: k.fullName, cnic: k.cnic, expiry: k.expiry, lifetime: k.lifetime, dob: k.dob },
      ocr: front || back ? ocr : null, face,
      duplicateOf: dupe ? driverLabel(dupe) : null, ocrDuplicateOf: ocrDupe ? driverLabel(ocrDupe) : null,
    });
    u.kyc.auto = { ...res, face, ocr: front || back ? ocr : null, ocrConfidence: Math.max((front && front.confidence) || 0, (back && back.confidence) || 0), ranAt: new Date().toISOString() };
  } catch (e) {
    console.warn('kyc auto-check failed:', e && e.message);
    u.kyc.auto = { error: 'Auto-check could not run', ranAt: new Date().toISOString() };
  }
  u.markModified('kyc');
  return u.kyc.auto;
}
// The Captain app asks this right after uploading a CNIC side, to auto-fill name / number / dates.
app.post('/api/kyc/scan', requireUser, limit(30, 10 * 60 * 1000), wrap(async (req, res) => {
  const u = req.user;
  if (kycLocked(u)) return res.status(409).json({ error: kycStatus(u) === 'approved' ? 'Your verification is already approved' : 'Your verification is under review' });
  const kind = String(req.body.kind || 'cnicFront');
  if (!['cnicFront', 'cnicBack'].includes(kind)) return res.status(400).json({ error: 'Only CNIC photos can be read' });
  const r = await readCnicSide(u, kind);
  if (!r) return res.json({ ok: false, kind });
  const expired = !r.lifetime && cnicVerify.isExpired(r.expiry);
  res.json({ ok: true, kind, fields: {
    cnic: cnicVerify.fmtCnic(r.cnic), name: r.name, fatherName: r.fatherName,
    dob: cnicVerify.showDate(r.dob), issue: cnicVerify.showDate(r.issue), expiry: cnicVerify.showDate(r.expiry), lifetime: !!r.lifetime,
  }, expired, confidence: r.confidence });
}));
app.post('/api/kyc/submit', requireUser, limit(10, 10 * 60 * 1000), wrap(async (req, res) => {
  const u = req.user;
  if (kycLocked(u)) return res.status(409).json({ error: kycStatus(u) === 'approved' ? 'Your verification is already approved' : 'Your verification is under review' });
  const fullName = String(req.body.fullName || '').trim().replace(/\s+/g, ' ');
  if (fullName.length < 3 || fullName.length > 60) return res.status(400).json({ error: 'Enter your full name as on your CNIC' });
  const cnic = normCnic(req.body.cnic);
  if (!cnic) return res.status(400).json({ error: 'CNIC number must be 13 digits' });
  const v = req.body.vehicle || {};
  if (!RATES[v.type]) return res.status(400).json({ error: 'Choose a vehicle type (bike / mini / car)' });
  if (!v.plate || String(v.plate).trim().length < 3) return res.status(400).json({ error: 'Enter the number plate' });
  // 19 Dec 2026: expiry / birth date ('DD.MM.YYYY'), required from apps that auto-read the CNIC; older apps send none.
  const lifetime = req.body.lifetime === true;
  const expiry = lifetime ? '' : cnicVerify.normDate(req.body.expiry);
  const dob = cnicVerify.normDate(req.body.dob);
  if (req.body.expiry && !lifetime && !expiry) return res.status(400).json({ error: 'Enter the CNIC expiry date as DD.MM.YYYY' });
  if (req.body.dob && !dob) return res.status(400).json({ error: 'Enter the date of birth as DD.MM.YYYY' });
  if (wantsCnicAuto(req) && !expiry && !lifetime) return res.status(400).json({ error: 'Enter the CNIC expiry date (DD.MM.YYYY)' });
  const blocked = cnicVerify.blockReason({ expiry, lifetime, dob });
  if (blocked) return res.status(400).json({ error: blocked, code: 'cnic_blocked' });
  const taken = await User.exists({ _id: { $ne: u._id }, 'kyc.cnic': cnic, 'kyc.status': { $in: ['pending', 'approved'] } });
  if (taken) return res.status(409).json({ error: 'This CNIC is already registered with another driver account' });
  const have = (await KycImage.find({ user: u._id }).select('kind')).map(i => i.kind);
  const missing = KYC_KINDS.filter(k => !have.includes(k));
  if (missing.length) return res.status(400).json({ error: 'Please add all required photos', missing });
  u.isCaptain = true;
  u.online = false;
  u.vehicle = { type: v.type, model: String(v.model || '').trim().slice(0, 40), plate: String(v.plate).trim().toUpperCase().slice(0, 20), color: String(v.color || '').trim().slice(0, 20) };
  const ocrCache = u.kyc && u.kyc.ocr; // keep readings of the photos already on the server
  u.kyc = { status: 'pending', fullName: fullName.slice(0, 60), cnic, reason: '', submittedAt: new Date(), reviewedAt: undefined, expiry, lifetime, dob, ocr: ocrCache };
  await runAutoCheck(u); // for the admin only; never blocks (the admin gives the final approval)
  await u.save();
  res.json({ user: publicUser(u), kyc: await kycView(u) });
}));

// ---------- fare ----------
app.post('/api/fare/estimate', limit(60, 60 * 1000), wrap(async (req, res) => {
  const { pickup, drop } = req.body;
  if (!validPlace(pickup) || !validPlace(drop)) return res.status(400).json({ error: 'Choose pickup and drop' });
  // 23 Dec 2026 "Add a stop": apps sending X-SR-Features stops can add stops; the fare is the full route + a small fee per stop
  let stopsInfo, stopList = [];
  if (stops.wants(req)) {
    const stcfg = await stops.getConfig();
    if (stcfg.enabled) {
      const c = stops.checkStops(req.body.stops, pickup, drop, stcfg);
      if (c.error) return res.status(400).json({ error: c.error });
      stopList = c.stops;
      stopsInfo = { enabled: true, max: stcfg.maxStops, fee: stcfg.stopFee, count: stopList.length, feeTotal: stops.feeFor(stopList.length, stcfg) };
    }
  }
  const r = await routeInfo(pickup, drop, stopList);
  const options = estimates(r.km, r.min);
  if (stopsInfo && stopsInfo.feeTotal) options.forEach(o => { o.fare += stopsInfo.feeTotal; });
  // 18 Dec 2026 demand pricing: only apps that send X-SR-Features surge (Rider 2.3.3+). Older apps: normal fares.
  let surgeInfo;
  const surgeTok = surge.wants(req) ? peek(req) : null;
  if (surge.wants(req)) {
    const s = await surge.measure(pickup, { Ride, User }, null, { excludePassenger: surgeTok && surgeTok.uid && !surgeTok.admin ? surgeTok.uid : undefined });
    surgeInfo = { multiplier: s.multiplier, level: s.level };
    if (s.multiplier > 1) options.forEach(o => { o.fareBase = o.fare; o.fare = surge.surgedFare(o.fare, s.multiplier); });
  }
  // v2.3 P5: a signed-in rider on a rewards-aware app sees the welcome discount on every option (strikethrough fare).
  let reward;
  const tok = wantsRewards(req) ? peek(req) : null;
  if (tok && tok.uid && !tok.admin) {
    const u = await User.findById(tok.uid).select('phone blocked').lean().catch(() => null);
    if (u && !u.blocked) {
      const cfg = await rewards.getConfig();
      const st = await rewards.riderStatus(u, cfg);
      if (st.active) {
        reward = { kind: 'welcome', amount: st.amount, n: st.used + 1, of: st.total, left: st.left };
        options.forEach(o => { const d = rewards.welcomeDiscount(o.fare, cfg, st.used); if (d > 0) { o.discount = d; o.payable = o.fare - d; } });
      }
    }
  }
  if (surgeInfo && surgeInfo.multiplier < 1 && reward) surgeInfo = { multiplier: 1, level: 'normal' }; // welcome offer wins, no stacking
  if (surgeInfo && surgeInfo.multiplier < 1) { // quiet time: discount from SkarduRide's share (capped at its commission)
    const [{ ratePct }, rw] = await Promise.all([commission.getSettings(), rewards.getConfig()]);
    options.forEach(o => { const d = surge.quietDiscount(o.fare, surgeInfo.multiplier, ratePct, rw.minRiderPays); if (d > 0) { o.discount = d; o.payable = o.fare - d; o.quiet = true; } });
    if (!options.some(o => o.quiet)) surgeInfo = { multiplier: 1, level: 'normal' };
  }
  // 20 Dec 2026 "Offer your fare": allowed range per vehicle (apps sending X-SR-Features offerfare only)
  let offer;
  if (offerFare.wants(req)) {
    const ocfg = await offerFare.getConfig();
    if (ocfg.enabled) {
      offer = { enabled: true, minPct: ocfg.minPct, maxPct: ocfg.maxPct, step: offerFare.STEP };
      options.forEach(o => { const b = offerFare.bounds(o.fare, ocfg); o.offerMin = b.min; o.offerMax = b.max; o.offerPicks = offerFare.suggestions(o.fare, ocfg); });
    }
  }
  let schedule; // 21 Dec 2026 scheduled rides: window for the rider app
  if (scheduled.wants(req)) { const scfg = await scheduled.getConfig(); if (scfg.enabled) schedule = { enabled: true, minLeadMin: scfg.minLeadMin, maxDays: scfg.maxDays, dispatchLeadMin: scfg.dispatchLeadMin }; }
  res.json({ distanceKm: r.km, durationMin: r.min, source: r.source, options, reward, surge: surgeInfo, offer, schedule, stops: stopsInfo });
}));

// ---------- passenger rides ----------
app.post('/api/rides', requireUser, limit(15, 60 * 1000), wrap(async (req, res) => {
  const { pickup, drop, vehicleType } = req.body;
  if (!validPlace(pickup) || !validPlace(drop)) return res.status(400).json({ error: 'Choose pickup and drop' });
  if (!RATES[vehicleType]) return res.status(400).json({ error: 'Choose a vehicle type' });
  const paymentMethod = req.body.paymentMethod ? String(req.body.paymentMethod) : 'cash'; // old apps send nothing = cash
  if (paymentMethod !== 'cash' && !(await ridePayments.isAvailable(paymentMethod))) return res.status(400).json({ error: 'This payment method is not available' });
  if (haversineKm(pickup, drop) < 0.2) return res.status(400).json({ error: 'Pickup and drop are too close together' });
  let existing = await Ride.findOne({ passenger: req.user._id, status: { $in: ACTIVE } });
  if (existing && existing.status === 'searching') { existing = await expireRide(existing, await rideRules.getConfig()); if (existing.status === 'cancelled') existing = null; }
  if (existing) return res.status(409).json({ error: 'You already have an active ride', ride: await rideView(existing) });
  let stopList = [], stopFee = 0;
  if (stops.wants(req) && req.body.stops != null) { // 23 Dec 2026 "Add a stop"
    const stcfg = await stops.getConfig();
    const c = stops.checkStops(req.body.stops, pickup, drop, stcfg);
    if (c.error) return res.status(400).json({ error: c.error });
    stopList = c.stops; stopFee = stops.feeFor(stopList.length, stcfg);
  }
  const r = await routeInfo(pickup, drop, stopList);
  const baseFare = fareFor(vehicleType, r.km, r.min) + stopFee;
  // 18 Dec 2026 demand pricing (src/surge.js), only for apps sending X-SR-Features surge. The rider app sends the
  // multiplier it showed (surgeAccepted); if demand rose since then the rider must see the new fare first (409).
  let sg = null;
  // 20 Dec 2026 "Offer your fare": the rider names the price (inside the admin range around today's normal fare)
  let custom = null;
  const ocfgB = offerFare.wants(req) ? await offerFare.getConfig() : null;
  if (ocfgB && req.body.offerFare != null && req.body.offerFare !== '') {
    const ocfg = ocfgB;
    if (!ocfg.enabled) return res.status(400).json({ error: 'Offering your own fare is switched off right now. Please book at the normal fare.' });
    let refFare = baseFare;
    if (surge.wants(req)) { const m = await surge.measure(pickup, { Ride, User }, null, { excludePassenger: req.user._id }); if (m.multiplier > 1) refFare = surge.surgedFare(baseFare, m.multiplier); }
    const c = offerFare.cleanOffer(req.body.offerFare, refFare, ocfg);
    if (c.error) return res.status(400).json({ error: c.error, offerRange: c.min != null ? { min: c.min, max: c.max } : undefined });
    if (c.amount !== refFare) custom = { amount: c.amount, baseFare: refFare };
  }
  if (surge.wants(req) && !custom) {
    sg = await surge.measure(pickup, { Ride, User }, null, { excludePassenger: req.user._id });
    const seen = Number(req.body.surgeAccepted);
    if (sg.multiplier > 1 && !(Number.isFinite(seen) && seen + 1e-9 >= sg.multiplier)) {
      return res.status(409).json({ error: 'Fares went up because of high demand. Please check the new fare.', surgeChanged: true,
        surge: { multiplier: sg.multiplier, level: sg.level, fare: surge.surgedFare(baseFare, sg.multiplier), baseFare } });
    }
  }
  const ride = await Ride.create({
    passenger: req.user._id, pickup: cleanPlace(pickup), drop: cleanPlace(drop), vehicleType,
    ...(stopList.length ? { stops: stopList, stopFee } : {}),
    distanceKm: r.km, durationMin: r.min, fare: custom ? custom.amount : sg && sg.multiplier > 1 ? surge.surgedFare(baseFare, sg.multiplier) : baseFare,
    payment: { method: paymentMethod, status: 'unpaid' },
    ...(custom ? { offer: { amount: custom.amount, baseFare: custom.baseFare, counters: [] } } : {}),
    feat: { rider: rideRules.wants(req) }, // OTA 2026-12-17: this rider app shows waiting charge + ride code
    ...(sg && sg.multiplier !== 1 ? { surge: { multiplier: sg.multiplier, level: sg.level, baseFare, demand: sg.demand, supply: sg.supply } } : {}),
  });
  if (!custom && ocfgB && ocfgB.enabled) { ride.offer = { amount: ride.fare, baseFare: ride.fare, counters: [] }; await ride.save(); } // new apps can see counters
  if (!custom && wantsRewards(req) && await rewards.applyWelcome(ride, req.user)) await ride.save(); // v2.3 P5: reserve the welcome offer (a rider-chosen price carries no discount)
  if (sg && sg.multiplier < 1) { // quiet time: SkarduRide pays the discount from its share; captain still earns the full fare
    if (ride.discount > 0) ride.surge = undefined; // welcome offer already applies: no stacking
    else {
      const [{ ratePct }, rw] = await Promise.all([commission.getSettings(), rewards.getConfig()]);
      const d = surge.quietDiscount(ride.fare, sg.multiplier, ratePct, rw.minRiderPays);
      if (d > 0) { ride.discount = d; ride.reward = { kind: 'quiet' }; } else ride.surge = undefined;
    }
    await ride.save();
  }
  await push.safe(() => alertCaptains(ride));
  res.status(201).json({ ride: await rideView(ride) });
}));

// ---------- 21 Dec 2026 scheduled rides (src/scheduled.js) ----------
const schedView = (b, ride) => ({ id: b._id, pickup: b.pickup, drop: b.drop, vehicleType: b.vehicleType, distanceKm: b.distanceKm, durationMin: b.durationMin,
  fare: b.fare, when: b.when, dispatchAt: b.dispatchAt, status: b.status === 'dispatching' ? 'scheduled' : b.status, rideId: b.ride || undefined, rideStatus: ride ? ride.status : undefined, createdAt: b.createdAt });
const fmtWhen = d => new Date(d).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
// Turn due bookings into normal rides (called from expireSearches, every 20 s per instance at most).
async function dispatchScheduled() {
  const cfg = await scheduled.getConfig(), now = Date.now();
  const due = await ScheduledRide.find({ status: 'scheduled', dispatchAt: { $lte: new Date(now) } }).sort({ dispatchAt: 1 }).limit(20);
  for (const b of due) {
    const claimed = await ScheduledRide.findOneAndUpdate({ _id: b._id, status: 'scheduled' }, { $set: { status: 'dispatching' } }, { new: true });
    if (!claimed) continue; // another instance has it
    try {
      const u = await User.findById(b.passenger).select('blocked deletedAt').lean();
      const busy = await Ride.findOne({ passenger: b.passenger, status: { $in: ACTIVE } }).select('_id').lean();
      if (!u || u.blocked || u.deletedAt) { await ScheduledRide.updateOne({ _id: b._id }, { $set: { status: 'cancelled', cancelledBy: 'system', note: 'account unavailable' } }); continue; }
      if (busy) {
        if (scheduled.isMissed(b, now, cfg)) {
          await ScheduledRide.updateOne({ _id: b._id }, { $set: { status: 'missed', note: 'rider had another active ride' } });
          await push.notify(b.passenger, 'customer', 'scheduledMissed', { time: fmtWhen(b.when) }, {});
        } else await ScheduledRide.updateOne({ _id: b._id }, { $set: { status: 'scheduled' } }); // try again on the next sweep
        continue;
      }
      if (scheduled.isMissed(b, now, cfg)) { await ScheduledRide.updateOne({ _id: b._id }, { $set: { status: 'missed', note: 'dispatch came too late' } }); await push.notify(b.passenger, 'customer', 'scheduledMissed', { time: fmtWhen(b.when) }, {}); continue; }
      const ride = await Ride.create({ passenger: b.passenger, pickup: b.pickup, drop: b.drop, vehicleType: b.vehicleType, distanceKm: b.distanceKm, durationMin: b.durationMin,
        fare: b.fare, payment: { method: 'cash', status: 'unpaid' }, feat: { rider: true }, scheduledFor: b.when });
      await ScheduledRide.updateOne({ _id: b._id }, { $set: { status: 'dispatched', ride: ride._id } });
      await push.notify(b.passenger, 'customer', 'scheduledStarted', { time: fmtWhen(b.when), pickup: b.pickup && b.pickup.name }, { rideId: String(ride._id) });
      await push.safe(() => alertCaptains(ride));
    } catch (e) {
      console.warn('dispatch failed for', String(b._id), e.message);
      await ScheduledRide.updateOne({ _id: b._id, status: 'dispatching' }, { $set: { status: 'scheduled' } }).catch(() => {});
    }
  }
}
app.post('/api/scheduled-rides', requireUser, limit(30, 60 * 1000), wrap(async (req, res) => {
  if (!scheduled.wants(req)) return res.status(400).json({ error: 'Please update the app to schedule rides' });
  const cfg = await scheduled.getConfig();
  if (!cfg.enabled) return res.status(400).json({ error: 'Scheduled rides are switched off right now. Please book a normal ride.' });
  const { pickup, drop, vehicleType } = req.body;
  if (!validPlace(pickup) || !validPlace(drop)) return res.status(400).json({ error: 'Choose pickup and drop' });
  if (!RATES[vehicleType]) return res.status(400).json({ error: 'Choose a vehicle type' });
  if (haversineKm(pickup, drop) < 0.2) return res.status(400).json({ error: 'Pickup and drop are too close together' });
  const w = scheduled.checkWhen(req.body.when, Date.now(), cfg);
  if (w.error) return res.status(400).json({ error: w.error, code: w.code });
  const mine = await ScheduledRide.find({ passenger: req.user._id, status: 'scheduled' }).select('when').lean();
  if (mine.length >= cfg.maxPerRider) return res.status(400).json({ error: `You can have ${cfg.maxPerRider} scheduled rides at a time. Cancel one to add another.`, code: 'tooMany' });
  if (scheduled.clashes(w.whenMs, mine)) return res.status(400).json({ error: `You already have a scheduled ride within ${scheduled.CLASH_MIN} minutes of this time`, code: 'clash' });
  const r = await routeInfo(pickup, drop);
  const fare = fareFor(vehicleType, r.km, r.min);
  const b = await ScheduledRide.create({ passenger: req.user._id, pickup: cleanPlace(pickup), drop: cleanPlace(drop), vehicleType, distanceKm: r.km, durationMin: r.min,
    fare, when: new Date(w.whenMs), dispatchAt: new Date(scheduled.dispatchAt(w.whenMs, cfg)) });
  res.status(201).json({ scheduled: schedView(b) });
}));
app.get('/api/scheduled-rides', requireUser, wrap(async (req, res) => {
  await push.safe(expireSearches, 4000);
  const list = await ScheduledRide.find({ passenger: req.user._id, status: { $in: ['scheduled', 'dispatching', 'dispatched'] }, when: { $gte: new Date(Date.now() - 6 * 3600e3) } }).sort({ when: 1 }).limit(20);
  const rides = await Ride.find({ _id: { $in: list.map(b => b.ride).filter(Boolean) } }).select('status').lean();
  const st = new Map(rides.map(x => [String(x._id), x]));
  res.json({ scheduled: list.map(b => schedView(b, b.ride && st.get(String(b.ride)))).filter(x => x.status === 'scheduled' || (x.rideStatus && ['searching', 'accepted', 'arriving', 'ontrip'].includes(x.rideStatus))) });
}));
app.post('/api/scheduled-rides/:id/cancel', requireUser, wrap(async (req, res) => {
  const b = await ScheduledRide.findOne({ _id: req.params.id, passenger: req.user._id }).catch(() => null);
  if (!b) return res.status(404).json({ error: 'Scheduled ride not found' });
  if (b.status === 'cancelled') return res.json({ scheduled: schedView(b) });
  if (b.status !== 'scheduled') return res.status(400).json({ error: b.status === 'dispatched' ? 'Captains are already being alerted. Cancel the ride from the ride screen.' : 'This ride can no longer be cancelled here', ride: b.ride });
  const done = await ScheduledRide.findOneAndUpdate({ _id: b._id, status: 'scheduled' }, { $set: { status: 'cancelled', cancelledBy: 'passenger' } }, { new: true });
  if (!done) return res.status(409).json({ error: 'Captains are already being alerted. Cancel the ride from the ride screen.' });
  res.json({ scheduled: schedView(done) });
}));
// ---------- 22 Dec 2026 saved places + recent destinations (src/savedPlaces.js) ----------
async function placesFor(u, cfg) {
  const saved = savedPlaces.sortSaved((await SavedPlace.find({ user: u._id }).lean()).map(savedPlaces.view));
  let recent = [];
  if (cfg.recentCount > 0) {
    const rides = await Ride.find({ passenger: u._id, status: { $ne: 'cancelled' }, createdAt: { $gte: new Date(Date.now() - cfg.recentDays * 864e5) } }).sort({ createdAt: -1 }).limit(40).select('drop createdAt').lean();
    recent = savedPlaces.recentFrom(rides, saved, { max: cfg.recentCount, clearedAt: u.placesRecentClearedAt });
  }
  return { enabled: true, saved, recent, maxOther: cfg.maxOther };
}
async function placesGate(req, res) {
  if (!savedPlaces.wants(req)) { res.status(400).json({ error: 'Please update the app to save places' }); return null; }
  const cfg = await savedPlaces.getConfig();
  if (!cfg.enabled) { res.status(400).json({ error: 'Saved places are switched off right now' }); return null; }
  return cfg;
}
app.get('/api/places', requireUser, wrap(async (req, res) => {
  const cfg = await savedPlaces.getConfig();
  if (!savedPlaces.wants(req) || !cfg.enabled) return res.json({ enabled: false, saved: [], recent: [] });
  res.json(await placesFor(req.user, cfg));
}));
app.put('/api/places/:kind(home|work)', requireUser, limit(30, 60 * 1000), wrap(async (req, res) => {
  const cfg = await placesGate(req, res); if (!cfg) return;
  let p; try { p = savedPlaces.checkPlace(req.body || {}, req.params.kind); } catch (e) { return res.status(e.status || 400).json({ error: e.message }); }
  await SavedPlace.findOneAndUpdate({ user: req.user._id, kind: p.kind }, { $set: p }, { upsert: true, new: true, setDefaultsOnInsert: true });
  res.json(await placesFor(req.user, cfg));
}));
app.post('/api/places', requireUser, limit(30, 60 * 1000), wrap(async (req, res) => {
  const cfg = await placesGate(req, res); if (!cfg) return;
  let p; try { p = savedPlaces.checkPlace(req.body || {}, 'other'); } catch (e) { return res.status(e.status || 400).json({ error: e.message }); }
  const n = await SavedPlace.countDocuments({ user: req.user._id, kind: 'other' });
  if (n >= cfg.maxOther) return res.status(400).json({ error: `You can save ${cfg.maxOther} other places. Remove one to add another.`, code: 'tooMany' });
  await SavedPlace.create({ user: req.user._id, ...p });
  res.status(201).json(await placesFor(req.user, cfg));
}));
app.delete('/api/places/:id', requireUser, limit(30, 60 * 1000), wrap(async (req, res) => {
  const cfg = await placesGate(req, res); if (!cfg) return;
  const id = String(req.params.id);
  if (savedPlaces.KINDS.includes(id)) await SavedPlace.deleteMany({ user: req.user._id, kind: id === 'other' ? '__none__' : id });
  else if (/^[a-f0-9]{24}$/.test(id)) await SavedPlace.deleteOne({ _id: id, user: req.user._id }); // only your own
  else return res.status(400).json({ error: 'Unknown place' });
  res.json(await placesFor(req.user, cfg));
}));
app.post('/api/places/recent/clear', requireUser, limit(10, 60 * 1000), wrap(async (req, res) => {
  const cfg = await placesGate(req, res); if (!cfg) return;
  req.user.placesRecentClearedAt = new Date(); await req.user.save();
  res.json(await placesFor(req.user, cfg));
}));
app.get('/api/admin/saved-places', requireAdmin, wrap(async (req, res) => {
  const since = new Date(Date.now() - 864e5);
  const [byKind, users, new24h] = await Promise.all([
    SavedPlace.aggregate([{ $group: { _id: '$kind', n: { $sum: 1 } } }]),
    SavedPlace.distinct('user'),
    SavedPlace.countDocuments({ createdAt: { $gte: since } }),
  ]);
  const k = Object.fromEntries(byKind.map(x => [x._id, x.n]));
  res.json({ settings: await savedPlaces.getConfig(), defaults: savedPlaces.DEFAULTS,
    live: { home: k.home || 0, work: k.work || 0, other: k.other || 0, users: users.length, new24h } });
}));
app.put('/api/admin/saved-places', requireAdmin, wrap(async (req, res) => {
  try { res.json({ settings: await savedPlaces.saveConfig(req.body || {}) }); }
  catch (e) { res.status(e.status || 400).json({ error: e.message }); }
}));
app.get('/api/admin/scheduled-settings', requireAdmin, wrap(async (req, res) => res.json({ settings: await scheduled.getConfig(), defaults: scheduled.DEFAULTS })));
app.put('/api/admin/scheduled-settings', requireAdmin, wrap(async (req, res) => {
  try { res.json({ settings: await scheduled.saveConfig(req.body || {}) }); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
}));
app.get('/api/admin/scheduled-rides', requireAdmin, wrap(async (req, res) => {
  await expireSearches();
  const since = new Date(Date.now() - 24 * 3600e3);
  const list = await ScheduledRide.find({ $or: [{ status: { $in: ['scheduled', 'dispatching'] } }, { updatedAt: { $gte: since } }] }).sort({ when: 1 }).limit(200).populate('passenger', 'name phone');
  const count = async s => ScheduledRide.countDocuments({ status: s });
  res.json({ settings: await scheduled.getConfig(), live: { upcoming: await count('scheduled'), dispatched24h: await ScheduledRide.countDocuments({ status: 'dispatched', updatedAt: { $gte: since } }),
    cancelled24h: await ScheduledRide.countDocuments({ status: 'cancelled', updatedAt: { $gte: since } }), missed24h: await ScheduledRide.countDocuments({ status: 'missed', updatedAt: { $gte: since } }) },
    rides: list.map(b => ({ ...schedView(b), passenger: b.passenger ? { name: b.passenger.name, phone: b.passenger.phone } : null, note: b.note })) });
}));
// 23 Dec 2026 "Add a stop": does this captain's app show stops? (the app sends the header on every call)
const stopsCapable = async req => stops.wants(req);
app.get('/api/admin/stops-settings', requireAdmin, wrap(async (req, res) => {
  const since = new Date(Date.now() - 24 * 3600e3), q = { 'stops.0': { $exists: true } };
  const [total, last24, active] = await Promise.all([Ride.countDocuments(q), Ride.countDocuments({ ...q, createdAt: { $gte: since } }), Ride.countDocuments({ ...q, status: { $in: ACTIVE } })]);
  const done = await Ride.find({ ...q, status: 'completed', createdAt: { $gte: new Date(Date.now() - 30 * 24 * 3600e3) } }).select('stopFee stops').lean();
  res.json({ settings: await stops.getConfig(), defaults: stops.DEFAULTS, live: { total, last24h: last24, active, completed30d: done.length, stopFees30d: done.reduce((a, x) => a + (x.stopFee || 0), 0) } });
}));
app.put('/api/admin/stops-settings', requireAdmin, wrap(async (req, res) => {
  try { res.json({ settings: await stops.saveConfig(req.body || {}) }); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
}));
// Push "New ride request" to approved captains who are online nearby with the right vehicle.
async function alertCaptains(ride, exclude = []) {
  const caps = await User.find({ isCaptain: true, online: true, blocked: { $ne: true }, 'kyc.status': 'approved', 'vehicle.type': ride.vehicleType,
    lastSeen: { $gte: new Date(Date.now() - push.PUSH_ONLINE_WINDOW_MS) }, _id: { $ne: ride.passenger } }).select('location lastSeen').limit(200).lean();
  const near = push.pickCaptains(caps, ride, { radiusKm: SEARCH_RADIUS_KM, distKm: haversineKm, exclude });
  return push.toUsers(near, 'captain', 'rideRequest', { fare: ride.fare, pickup: ride.pickup.name, drop: ride.drop.name }, { rideId: String(ride._id) });
}
// v2.3 P3: approximate online captains for the rider's home map. Anonymous (no id / name / plate), snapped to a
// ~150 m grid, max 10, only captains seen in the last 2 min and not on a ride. Cached 10 s per user.
app.get('/api/captains/nearby', requireUser, wrap(async (req, res) => {
  const at = tracking.cleanFix(req.query);
  if (!at) return res.status(400).json({ error: 'lat and lng required' });
  const type = ['bike', 'car', 'mini'].includes(req.query.type) ? req.query.type : undefined;
  await push.safe(expireStaleCaptains, 3000);
  const since = new Date(Date.now() - tracking.NEARBY.freshMs);
  const caps = await User.find({ isCaptain: true, online: true, blocked: { $ne: true }, deletedAt: null, 'kyc.status': 'approved',
    lastSeen: { $gte: since }, _id: { $ne: req.user._id }, 'location.lat': { $ne: null } }).select('location live vehicle lastSeen').limit(300).lean();
  const busy = new Set((await Ride.distinct('captain', { status: { $in: LIVE_STATES }, captain: { $in: caps.map(c => c._id) } })).map(String));
  const out = tracking.nearbyCars(caps.filter(c => !busy.has(String(c._id))), at, { type });
  res.set('Cache-Control', 'private, max-age=10');
  res.json(out);
}));
const vehicleLine = v => (v ? [v.color, v.model].filter(Boolean).join(' ') + (v.plate ? ` · ${v.plate}` : '') : '');
app.get('/api/rides/active', requireUser, wrap(async (req, res) => {
  const ride = await Ride.findOne({ passenger: req.user._id, status: { $in: ACTIVE } }).sort({ createdAt: -1 });
  await chatRoutes.stampFeatures(req);
  await push.safe(expireSearches, 4000); // other riders' stale searches too (throttled)
  if (ride && ride.captain) { await chatRoutes.settleStaleCall(ride); await chatRoutes.markDelivered(ride, 'rider'); } // v2.3 P4
  if (ride && ride.status === 'searching') { // auto-cancel after searchTimeoutMin (admin setting, default 15)
    const r = await expireRide(ride, await rideRules.getConfig());
    if (r.status === 'cancelled') return res.json({ ride: await rideView(r), expired: true });
  }
  res.json({ ride: ride ? await rideView(ride) : null });
}));
app.get('/api/rides/history', requireUser, wrap(async (req, res) => {
  const as = req.query.as === 'captain' ? 'captain' : 'passenger';
  const rides = await Ride.find({ [as]: req.user._id }).sort({ createdAt: -1 }).limit(50);
  res.json({ rides: await Promise.all(rides.map(r => rideView(r, { riderStars: as === 'captain' }))) }); // captain sees the stars they gave
}));
// ---------- 24 Dec 2026 share trip link + safety check-in (src/share.js) ----------
const baseUrl = () => (process.env.PUBLIC_BASE_URL || PUBLIC_BASE_URL).replace(/\/$/, '');
/** Asks the rider "are you OK?" when the car stood still / the trip runs long. Returns the check-in state to show. */
async function evalCheckIn(r, cfg) {
  const ci = (r.checkIn && (r.checkIn.toObject ? r.checkIn.toObject() : r.checkIn)) || {};
  if (r.status !== 'ontrip' || !cfg.checkInEnabled) return ci.pending && r.status === 'ontrip' ? ci : {};
  const c = r.captain;
  const tr = share.trackAnchor(ci.anchor && ci.anchor.lat != null ? ci.anchor : null, c && c.location, c && c.live && c.live.at, Date.now(), haversineKm);
  if (tr.changed) { ci.anchor = tr.anchor; await Ride.updateOne({ _id: r._id }, { $set: { 'checkIn.anchor': tr.anchor } }); }
  if (ci.pending) return ci;
  const reason = share.checkInReason({ status: r.status, times: r.times, durationMin: r.durationMin, checkIn: ci }, tr.stoppedMin, cfg);
  if (!reason) return {};
  const now = new Date();
  const done = await Ride.updateOne({ _id: r._id, status: 'ontrip', 'checkIn.pending': { $ne: true } }, { $set: { 'checkIn.pending': true, 'checkIn.reason': reason, 'checkIn.askedAt': now }, $unset: { 'checkIn.escalatedAt': 1, 'checkIn.answer': 1 }, $inc: { 'checkIn.count': 1 } });
  if (!done.modifiedCount) return {};
  await push.notify(r.passenger._id || r.passenger, 'customer', 'safetyCheckIn', {}, { rideId: String(r._id) });
  return { ...ci, pending: true, reason, askedAt: now };
}
async function shareFields(r) {
  const req = (reqCtx.getStore() || {}).req;
  if (!req || !req.user || !share.wants(req)) return {};
  const viewer = String(req.user._id);
  const pid = r.passenger && (r.passenger._id || r.passenger), cid = r.captain && (r.captain._id || r.captain);
  const isRider = String(pid) === viewer, isCaptain = !!cid && String(cid) === viewer;
  if (!isRider && !isCaptain) return {};
  const cfg = await share.getConfig();
  if (!cfg.enabled) return {};
  const live = ['searching', 'accepted', 'arriving', 'ontrip'].includes(r.status);
  const open = share.linkOpen(r, cfg);
  const out = {};
  if (isRider) {
    out.share = { available: live, active: open, url: open ? share.shareUrl(baseUrl(), r.share.token) : undefined };
    const ci = await evalCheckIn(r, cfg);
    if (ci.pending && r.status === 'ontrip') out.checkIn = { pending: true, reason: ci.reason, askedAt: ci.askedAt, escalateMin: cfg.escalateMin };
    else if (live) out.checkIn = { pending: false };
  } else {
    if (open && live) out.share = { active: true };
    if (r.status === 'ontrip' && r.checkIn && r.checkIn.pending) out.checkIn = { pending: true };
  }
  return out;
}
async function escalateCheckIns() {
  const cfg = await share.getConfig();
  if (!cfg.enabled || !cfg.checkInEnabled) return;
  const due = await Ride.find({ status: 'ontrip', 'checkIn.pending': true, 'checkIn.escalatedAt': { $exists: false }, 'checkIn.askedAt': { $lte: new Date(Date.now() - cfg.escalateMin * 60e3) } }).limit(20).populate('captain', 'location');
  for (const r of due) {
    const claimed = await Ride.updateOne({ _id: r._id, 'checkIn.pending': true, 'checkIn.escalatedAt': { $exists: false } }, { $set: { 'checkIn.escalatedAt': new Date() } });
    if (!claimed.modifiedCount) continue;
    await SafetyAlert.create({ ride: r._id, rider: r.passenger, captain: r.captain && (r.captain._id || r.captain), kind: 'no_reply', reason: r.checkIn.reason, location: r.captain && r.captain.location && r.captain.location.lat != null ? { lat: r.captain.location.lat, lng: r.captain.location.lng } : undefined });
  }
}
app.post('/api/rides/:id/share', requireUser, limit(30, 60 * 1000), wrap(async (req, res) => {
  if (!share.wants(req)) return res.status(400).json({ error: 'Please update the app to share your trip' });
  const cfg = await share.getConfig();
  if (!cfg.enabled) return res.status(400).json({ error: 'Trip sharing is switched off right now' });
  const ride = await Ride.findOne({ _id: req.params.id, passenger: req.user._id }).catch(() => null);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });
  if (!ACTIVE.includes(ride.status)) return res.status(400).json({ error: 'This trip has ended, so it can no longer be shared' });
  if (!share.linkOpen(ride, cfg)) { ride.set('share', { token: share.newToken(), createdAt: new Date(), views: 0 }); await ride.save(); }
  res.json({ url: share.shareUrl(baseUrl(), ride.share.token), ride: await rideView(ride) });
}));
app.delete('/api/rides/:id/share', requireUser, wrap(async (req, res) => {
  const ride = await Ride.findOne({ _id: req.params.id, passenger: req.user._id }).catch(() => null);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });
  if (ride.share && ride.share.token && !ride.share.revokedAt) { ride.share.revokedAt = new Date(); await ride.save(); }
  res.json({ ride: await rideView(ride) });
}));
app.post('/api/rides/:id/checkin', requireUser, limit(30, 60 * 1000), wrap(async (req, res) => {
  if (!share.wants(req)) return res.status(400).json({ error: 'Please update the app to use safety check-in' });
  const cfg = await share.getConfig();
  const ride = await Ride.findOne({ _id: req.params.id, passenger: req.user._id }).catch(() => null);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });
  const answer = req.body && req.body.answer;
  if (!['ok', 'help'].includes(answer)) return res.status(400).json({ error: 'Answer must be ok or help' });
  if (!['accepted', 'arriving', 'ontrip'].includes(ride.status)) return res.status(400).json({ error: 'There is no trip running right now' });
  const ci = ride.checkIn || {}, now = new Date();
  const set = { 'checkIn.pending': false, 'checkIn.answeredAt': now, 'checkIn.answer': answer, 'checkIn.snoozeUntil': new Date(Date.now() + cfg.snoozeMin * 60e3), 'checkIn.anchor.at': now };
  await Ride.updateOne({ _id: ride._id }, { $set: set });
  if (answer === 'help') {
    const cap = await User.findById(ride.captain).select('location').lean();
    const open = await SafetyAlert.findOne({ ride: ride._id, kind: 'help', status: 'open' });
    if (!open) await SafetyAlert.create({ ride: ride._id, rider: ride.passenger, captain: ride.captain, kind: 'help', reason: ci.pending ? ci.reason : 'manual', location: cap && cap.location && cap.location.lat != null ? { lat: cap.location.lat, lng: cap.location.lng } : undefined });
  }
  res.json({ ok: true, ride: await rideView(await Ride.findById(ride._id)) });
}));
// Public trip page data: no login. Only first names, car + plate, route and the car's position. Never phones, fare or ids.
app.get('/api/share/:token', limit(120, 60 * 1000), wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const gone = () => res.status(404).json({ error: 'This trip link has ended or does not exist' });
  if (!share.validToken(req.params.token)) return gone();
  const ride = await Ride.findOne({ 'share.token': req.params.token }).populate('captain', 'name vehicle location live ratingSum ratingCount rating').populate('passenger', 'name');
  const cfg = await share.getConfig();
  if (!ride || !cfg.enabled || !share.linkOpen(ride, cfg)) return gone();
  await Ride.updateOne({ _id: ride._id }, { $inc: { 'share.views': 1 } }).catch(() => {});
  const live = LIVE_STATES.includes(ride.status), c = ride.captain;
  const t = live && c ? tracking.tracking(ride, c) : null;
  const ended = ['completed', 'cancelled'].includes(ride.status);
  res.json({
    status: ride.status, statusText: share.statusText(ride.status), ended,
    rider: share.firstName(ride.passenger && ride.passenger.name),
    pickup: ride.pickup, drop: ride.drop, stops: ride.stops && ride.stops.length ? ride.stops.map(x => ({ name: x.name, lat: x.lat, lng: x.lng })) : undefined,
    captain: c ? { name: share.firstName(c.name), vehicle: c.vehicle ? { type: c.vehicle.type, model: c.vehicle.model, color: c.vehicle.color, plate: c.vehicle.plate } : undefined,
      location: live ? c.location : undefined, heading: live && c.live && c.live.heading != null ? c.live.heading : undefined, locationAt: live && c.live ? c.live.at : undefined } : undefined,
    eta: t ? { target: t.target, etaMin: t.etaMin, distanceKm: t.distanceKm, stale: t.stale } : undefined,
    startedAt: ride.times && ride.times.ontrip, updatedAt: new Date(),
  });
}));
app.get('/api/admin/share-settings', requireAdmin, wrap(async (req, res) => {
  const since = new Date(Date.now() - 24 * 3600e3);
  res.json({ settings: await share.getConfig(), defaults: share.DEFAULTS, live: {
    shared24h: await Ride.countDocuments({ 'share.createdAt': { $gte: since } }),
    sharedTotal: await Ride.countDocuments({ 'share.token': { $exists: true } }),
    checkIns24h: await Ride.countDocuments({ 'checkIn.askedAt': { $gte: since } }),
    helpOpen: await SafetyAlert.countDocuments({ status: 'open' }),
    alerts24h: await SafetyAlert.countDocuments({ createdAt: { $gte: since } }) } });
}));
app.put('/api/admin/share-settings', requireAdmin, wrap(async (req, res) => {
  try { res.json({ settings: await share.saveConfig(req.body || {}) }); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
}));
app.get('/api/admin/safety-alerts', requireAdmin, wrap(async (req, res) => {
  await escalateCheckIns().catch(() => {});
  const since = new Date(Date.now() - 7 * 24 * 3600e3);
  const list = await SafetyAlert.find({ $or: [{ status: 'open' }, { createdAt: { $gte: since } }] }).sort({ status: -1, createdAt: -1 }).limit(100).populate('rider', 'name phone emergencyContact').populate('captain', 'name phone vehicle').populate('ride', 'pickup drop status');
  res.json({ alerts: list.map(a => ({ id: a._id, kind: a.kind, reason: a.reason, status: a.status, createdAt: a.createdAt, resolvedAt: a.resolvedAt, note: a.note, location: a.location,
    rider: a.rider ? { name: a.rider.name, phone: a.rider.phone, emergency: a.rider.emergencyContact && a.rider.emergencyContact.phone ? { name: a.rider.emergencyContact.name, phone: a.rider.emergencyContact.phone } : undefined } : null,
    captain: a.captain ? { name: a.captain.name, phone: a.captain.phone, plate: a.captain.vehicle && a.captain.vehicle.plate } : null,
    ride: a.ride ? { id: a.ride._id, status: a.ride.status, pickup: a.ride.pickup && a.ride.pickup.name, drop: a.ride.drop && a.ride.drop.name } : null })) });
}));
app.post('/api/admin/safety-alerts/:id/resolve', requireAdmin, wrap(async (req, res) => {
  const a = await SafetyAlert.findOneAndUpdate({ _id: req.params.id, status: 'open' }, { $set: { status: 'resolved', resolvedAt: new Date(), note: String((req.body && req.body.note) || '').slice(0, 300) } }, { new: true }).catch(() => null);
  if (!a) return res.status(404).json({ error: 'Open alert not found' });
  res.json({ ok: true });
}));
app.get('/api/rides/:id', requireUser, wrap(async (req, res) => {
  let ride = await Ride.findById(req.params.id).catch(() => null);
  if (!ride || (String(ride.passenger) !== String(req.user._id) && String(ride.captain) !== String(req.user._id))) return res.status(404).json({ error: 'Ride not found' });
  if (ride.status === 'searching') ride = await expireRide(ride, await rideRules.getConfig());
  res.json({ ride: await rideView(ride) });
}));
app.post('/api/rides/:id/cancel', requireUser, wrap(async (req, res) => {
  const ride = await Ride.findById(req.params.id).catch(() => null);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });
  const isP = String(ride.passenger) === String(req.user._id), isC = ride.captain && String(ride.captain) === String(req.user._id);
  if (!isP && !isC) return res.status(403).json({ error: 'Not your ride' });
  if (!['searching', 'accepted', 'arriving'].includes(ride.status)) return res.status(400).json({ error: 'The trip has already started and can no longer be cancelled' });
  const prevCaptain = ride.captain;
  if (isC) { // captain backs out: put the ride back in the queue
    ride.status = 'searching'; ride.captain = undefined; ride.times.accepted = undefined; ride.times.arriving = undefined;
    if (ride.offer && ride.offer.amount) { ride.fare = ride.offer.amount; ride.offer.counters = []; } // 20 Dec 2026: back to the rider's own offer
    ride.set('feat.captain', undefined); ride.set('wait', undefined); ride.set('startOtp', undefined); // OTA 2026-12-17: next captain gets fresh terms + a new code
    ride.set('chat', { count: 0, unread: { rider: 0, captain: 0 }, reports: ride.chat && ride.chat.reports ? ride.chat.reports : 0 }); ride.liveCall = undefined; // v2.3 P4: next captain starts a fresh chat
  } else {
    ride.status = 'cancelled'; ride.cancelledBy = 'passenger'; ride.cancelReason = String(req.body.reason || '').slice(0, 100); ride.times.cancelled = new Date();
  }
  await ride.save();
  if (isC) {
    await push.notify(ride.passenger, 'customer', 'rideRequeued', {}, { rideId: String(ride._id) });
    await push.safe(() => alertCaptains(ride, [req.user._id])); // the ride is open again: tell other nearby captains
  } else if (prevCaptain) {
    await push.notify(prevCaptain, 'captain', 'rideCancelledByRider', { pickup: ride.pickup.name }, { rideId: String(ride._id) });
  }
  res.json({ ride: await rideView(ride) });
}));
// OTA 2026-12-17: rider asks "Please give me 5 min" (once per ride); the captain answers Yes / No.
app.post('/api/rides/:id/wait-more', requireUser, limit(10, 60 * 1000), wrap(async (req, res) => {
  const ride = await Ride.findById(req.params.id).catch(() => null);
  if (!ride || String(ride.passenger) !== String(req.user._id)) return res.status(404).json({ error: 'Ride not found' });
  if (!['accepted', 'arriving'].includes(ride.status)) return res.status(400).json({ error: 'You can ask for more time only before the trip starts' });
  const w = ride.wait;
  if (!w || !w.applies || !(w.extendedMin > w.freeMin)) return res.status(400).json({ error: 'Extra waiting time is not available for this ride' });
  if (w.extend && w.extend.status) return res.status(409).json({ error: 'You already asked for more time on this ride', ride: await rideView(ride) });
  const done = await Ride.findOneAndUpdate({ _id: ride._id, status: { $in: ['accepted', 'arriving'] }, 'wait.extend.status': { $exists: false } },
    { $set: { 'wait.extend': { status: 'pending', askedAt: new Date() } } }, { new: true });
  if (!done) return res.status(409).json({ error: 'You already asked for more time on this ride' });
  await push.notify(done.captain, 'captain', 'waitMoreAsk', { name: req.user.name, extra: w.extendedMin - w.freeMin, total: w.extendedMin }, { rideId: String(done._id) });
  res.json({ ride: await rideView(done) });
}));
app.post('/api/rides/:id/rate', requireUser, wrap(async (req, res) => {
  const ride = await Ride.findById(req.params.id).catch(() => null);
  if (!ride || String(ride.passenger) !== String(req.user._id)) return res.status(404).json({ error: 'Ride not found' });
  if (ride.status !== 'completed') return res.status(400).json({ error: 'Only completed rides can be rated' });
  if (ride.rating) return res.status(400).json({ error: 'Already rated' });
  const stars = Math.round(Number(req.body.stars));
  if (!(stars >= 1 && stars <= 5)) return res.status(400).json({ error: 'Rating must be 1 to 5 stars' });
  ride.rating = stars; ride.ratingComment = String(req.body.comment || '').slice(0, 200); await ride.save();
  const cap = await User.findById(ride.captain);
  if (cap) { cap.rating = ((cap.rating || 5) * (cap.ratingCount || 0) + stars) / ((cap.ratingCount || 0) + 1); cap.ratingCount = (cap.ratingCount || 0) + 1; await cap.save(); }
  res.json({ ride: await rideView(ride) });
}));

// ---------- captain ----------
function requireCaptain(req, res, next) {
  if (!req.user.isCaptain) return res.status(403).json({ error: 'Please register as a captain first' });
  next();
}
// Only drivers whose verification an admin approved can go online or take rides.
function requireApproved(req, res, next) {
  const s = kycStatus(req.user);
  if (s === 'approved') return next();
  const error = s === 'pending' ? 'Your driver verification is under review. You can go online once it is approved.'
    : s === 'rejected' ? 'Your driver verification was rejected. Please fix it and submit again.'
    : 'Please complete driver verification before going online.';
  res.status(403).json({ error, kycStatus: s });
}
// Captains whose unpaid commission passed the overdue limit (default Rs 2,000 or 7 days) can't take new rides.
async function overdueOf(user) { return (await commission.summary(user._id)).overdue; }
const overdueMsg = o => o.reason === 'days'
  ? `Your commission of Rs ${o.owed} is unpaid for ${o.oldestDays} days. Pay it to get new rides again.`
  : `Your unpaid commission is Rs ${o.owed} (limit Rs ${o.limitPkr}). Pay it to get new rides again.`;
// Push a warning / "rides paused" alert once per step up (ok -> warn -> blocked); paying resets it.
const LEVEL = { ok: 0, warn: 1, blocked: 2 };
async function overdueNudge(user, o) {
  if (!user || !o) return;
  const level = o.blocked ? 'blocked' : o.warn ? 'warn' : 'ok';
  const prev = (user.pushState && user.pushState.overdueLevel) || 'ok';
  if (level === prev) return;
  await User.updateOne({ _id: user._id }, { $set: { 'pushState.overdueLevel': level } });
  if (user.pushState) user.pushState.overdueLevel = level;
  if (LEVEL[level] > LEVEL[prev]) await push.notify(user._id, 'captain', level === 'blocked' ? 'overdueBlocked' : 'overdueWarn', { owed: o.owed, daysLeft: o.daysLeft });
}
const requireNotOverdue = wrap(async (req, res, next) => {
  const o = await overdueOf(req.user);
  if (o.blocked) return res.status(403).json({ error: overdueMsg(o), overdue: o });
  next();
});
app.post('/api/captain/status', requireUser, requireCaptain, (req, res, next) => (req.body.online ? requireApproved(req, res, next) : next()), (req, res, next) => (req.body.online ? requireNotOverdue(req, res, next) : next()), wrap(async (req, res) => {
  const u = req.user;
  u.online = !!req.body.online;
  if (validPlace(req.body.location)) u.location = { lat: req.body.location.lat, lng: req.body.location.lng };
  u.lastSeen = new Date(); await u.save();
  res.json({ user: publicUser(u) });
}));
// Body: { location: { lat, lng, heading?, speed?, accuracy? } } (v2.1.5 / v2.2 apps send only lat / lng).
// 19 Dec 2026 (Captain 1.1.7+): the background location service sends { location, bg: true } every ~15 s while the
// captain is Online with the app in the background or swiped away. The reply's `online` tells the service whether to
// keep running (false = captain went Offline elsewhere / blocked / KYC revoked / auto-offline: stop). Older apps ignore it.
app.post('/api/captain/location', requireUser, requireCaptain, wrap(async (req, res) => {
  if (!validPlace(req.body.location)) return res.status(400).json({ error: 'bad location' });
  const fix = tracking.cleanFix(req.body.location);
  if (!fix) return res.status(400).json({ error: 'bad location' });
  const u = req.user, online = presence.keepSending(u, kycStatus(u));
  if (!online && req.body.bg) return res.json({ ok: true, online: false }); // offline captain: don't move a hidden car
  const heading = tracking.applyFix(u, fix); u.lastSeen = new Date();
  if (req.body.bg) u.live.bg = true;
  await u.save(); res.json({ ok: true, heading, online });
}));
// Online captains we have not heard from for too long are switched Offline (src/presence.js): 8 h for everyone (old
// apps without the background service: same as the push window), 1 h when the background service was running and
// went quiet (phone off / no data / force-stopped). Throttled per instance; the captain gets a push about it.
let lastPresenceSweep = 0;
async function expireStaleCaptains(now = Date.now(), force = false) {
  if (!force && now - lastPresenceSweep < 5 * 60 * 1000) return 0;
  lastPresenceSweep = now;
  const stale = await User.find(presence.staleFilter(now)).select('_id online lastSeen live').limit(200).lean();
  let n = 0;
  for (const c of stale) {
    const reason = presence.staleReason(c, now);
    if (!reason) continue;
    const r = await User.updateOne({ _id: c._id, online: true, lastSeen: c.lastSeen }, { $set: { online: false } });
    if (r.modifiedCount) { n++; await push.notify(c._id, 'captain', 'autoOffline', { hours: reason === 'silent' ? 8 : 1 }); }
  }
  return n;
}
// v2.3 P3: the Captain app piggybacks its GPS fix on this poll (?lat=&lng=&hd=&sp=&acc=), so live tracking costs
// no extra request: it already runs every 2.5 s on a ride. Without the query nothing changes for older apps.
app.get('/api/captain/requests', requireUser, requireCaptain, wrap(async (req, res) => {
  const u = req.user;
  const fix = req.query.lat != null ? tracking.cleanFix(req.query) : null;
  if (fix) tracking.applyFix(u, fix);
  u.lastSeen = new Date();
  if (u.live && u.live.bg) u.live.bg = undefined; // a foreground poll: the app is open again
  await u.save();
  await push.safe(expireStaleCaptains, 3000);
  const current = await Ride.findOne({ captain: u._id, status: { $in: ['accepted', 'arriving', 'ontrip'] } });
  await chatRoutes.stampFeatures(req);
  if (current) { await chatRoutes.settleStaleCall(current); await chatRoutes.markDelivered(current, 'captain'); } // v2.3 P4
  if (current) return res.json({ current: await rideView(current), requests: [] });
  const toRate = await rideToRate(u); // Dec 2026: the last trip's rider is not rated yet (new field, older apps ignore it)
  if (!u.online || kycStatus(u) !== 'approved') return res.json({ current: null, requests: [], toRate, online: !!u.online });
  const overdue = await overdueOf(u);
  await push.safe(() => overdueNudge(u, overdue));
  if (overdue.blocked) return res.json({ current: null, requests: [], overdue, blockedMessage: overdueMsg(overdue), toRate });
  await expireSearches();
  const since = new Date(Date.now() - (await rideRules.getConfig()).searchTimeoutMin * 60 * 1000);
  const capStops = await stopsCapable(req); // 23 Dec 2026: rides with stops only for captain apps that show them
  const rides = await Ride.find({ status: 'searching', vehicleType: u.vehicle.type, createdAt: { $gte: since }, passenger: { $ne: u._id }, ...(capStops ? {} : { 'stops.0': { $exists: false } }), 'offer.counters': { $not: { $elemMatch: { captain: u._id, status: 'declined' } } } }).sort({ createdAt: 1 }).limit(30).populate('passenger');
  const here = u.location && u.location.lat != null ? u.location : null;
  const ocfg = await offerFare.getConfig();
  const pcfg = await savedPlaces.getConfig();
  const capHome = savedPlaces.wants(req) && pcfg.enabled && pcfg.towardHome && rides.length ? await SavedPlace.findOne({ user: u._id, kind: 'home' }).lean() : null;
  const list = rides.map(r => ({
    id: r._id, pickup: r.pickup, drop: r.drop, fare: r.fare, riderPays: r.discount > 0 ? rewards.riderPays(r) : undefined, discount: r.discount > 0 ? r.discount : undefined, distanceKm: r.distanceKm, durationMin: r.durationMin, vehicleType: r.vehicleType, createdAt: r.createdAt,
    passenger: r.passenger ? { name: r.passenger.name, rating: riderRating1(r.passenger), ratingCount: r.passenger.riderRatingCount || 0, avatarUrl: avatarUrl(r.passenger) } : null,
    awayKm: here ? +haversineKm(here, r.pickup).toFixed(1) : null,
    surge: r.surge && r.surge.multiplier > 1 ? { multiplier: r.surge.multiplier, level: r.surge.level, baseFare: r.surge.baseFare } : undefined, // 18 Dec 2026 (new field)
    offer: reqOffer(r, u, ocfg), // 20 Dec 2026 "Offer your fare" (new field)
    scheduledFor: r.scheduledFor || undefined, // 21 Dec 2026 scheduled rides (new field)
    stops: r.stops && r.stops.length ? r.stops.map(x => ({ name: x.name, lat: x.lat, lng: x.lng })) : undefined, // 23 Dec 2026 "Add a stop" (new field)
    towardHome: capHome && savedPlaces.towardHome(capHome, r.pickup, r.drop, pcfg.towardHomeMinKm) ? true : undefined, // 22 Dec 2026 saved places (new field)
  })).filter(x => x.awayKm == null || x.awayKm <= SEARCH_RADIUS_KM).sort((a, b) => (a.awayKm ?? 0) - (b.awayKm ?? 0));
  res.json({ current: null, requests: list, toRate });
}));
// 20 Dec 2026 "Offer your fare": what a captain sees on a request that has a rider-chosen price.
function reqOffer(r, u, ocfg) {
  const o = r.offer;
  if (!o || !o.amount) return undefined;
  const mine = (o.counters || []).find(c => String(c.captain) === String(u._id));
  const b = offerFare.bounds(o.baseFare, ocfg);
  return { amount: r.fare, baseFare: o.baseFare, pct: offerFare.pctOf(r.fare, o.baseFare), max: b.max,
    picks: [10, 30, 50, 100].map(d => r.fare + d).filter(x => x <= b.max),
    counter: mine && mine.status === 'pending' ? { amount: mine.amount, stale: mine.amount < r.fare } : undefined };
}
// 18 Dec 2026 demand pricing: busy areas for the Captain app (where riders are waiting and captains are few).
// Area names are the pickup place names riders chose; never a rider, phone or exact address. ?lat=&lng= adds awayKm.
app.get('/api/captain/demand', requireUser, requireCaptain, wrap(async (req, res) => {
  const cfg = await surge.getConfig();
  const near = req.query.lat != null ? tracking.cleanFix(req.query) : (req.user.location && req.user.location.lat != null ? req.user.location : null);
  const h = await surge.heat({ Ride, User }, cfg, { near, max: 8 });
  const here = near ? await surge.measure(near, { Ride, User }, cfg) : null;
  res.set('Cache-Control', 'private, max-age=15');
  res.json({ enabled: cfg.enabled, here: here ? { multiplier: here.multiplier, level: here.level } : undefined,
    zones: h.zones.filter(z => z.multiplier > 1).map(z => ({ name: z.name, lat: z.lat, lng: z.lng, multiplier: z.multiplier, level: z.level, requests: z.demand, captains: z.supply, awayKm: z.awayKm })),
    windowMin: h.windowMin });
}));
// Dec 2026: the captain's last completed trip (within the hour) whose rider the captain has not rated or skipped.
async function rideToRate(u) {
  const r = await Ride.findOne({ captain: u._id, status: 'completed', 'times.completed': { $gte: new Date(Date.now() - riderRating.WINDOW_MS) } })
    .sort({ 'times.completed': -1 }).populate('passenger', 'name photo');
  if (!r || riderRating.isRated(r) || !r.passenger) return undefined;
  return { id: r._id, fare: r.fare, drop: r.drop, completedAt: r.times.completed, passenger: { name: r.passenger.name, avatarUrl: avatarUrl(r.passenger) } };
}
// Dec 2026: captain rates the rider (or skips). Once per ride, completed rides only, only the ride's own captain.
app.post('/api/captain/rides/:id/rate-rider', requireUser, requireCaptain, wrap(async (req, res) => {
  const ride = await Ride.findOne({ _id: req.params.id, captain: req.user._id }).catch(() => null);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });
  if (ride.status !== 'completed') return res.status(400).json({ error: 'Only completed rides can be rated' });
  const v = riderRating.clean(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  const set = v.skip ? { 'riderRating.skipped': true, 'riderRating.at': new Date() }
    : { 'riderRating.stars': v.stars, 'riderRating.tags': v.tags, 'riderRating.comment': v.comment, 'riderRating.at': new Date() };
  // Atomic: a double tap / retry can never count twice.
  const done = await Ride.findOneAndUpdate({ _id: ride._id, 'riderRating.stars': { $exists: false }, 'riderRating.skipped': { $ne: true } }, { $set: set }, { new: true });
  if (!done) return res.status(400).json({ error: 'Already rated' });
  if (!v.skip) {
    const p = await User.findById(ride.passenger);
    if (p) { p.riderRating = riderRating.nextAverage(p.riderRating, p.riderRatingCount, v.stars); p.riderRatingCount = (p.riderRatingCount || 0) + 1; await p.save(); }
  }
  res.json({ ride: await rideView(done) });
}));
// 20 Dec 2026 "Offer your fare": the captain counters with a higher price (once per ride, can be changed while the
// rider has not answered); the rider accepts / declines it, or raises the offer.
app.post('/api/captain/rides/:id/counter', requireUser, requireCaptain, requireApproved, requireNotOverdue, limit(30, 60 * 1000), wrap(async (req, res) => {
  const cfg = await offerFare.getConfig();
  if (!cfg.enabled) return res.status(400).json({ error: 'Counter offers are switched off right now' });
  if (await Ride.exists({ captain: req.user._id, status: { $in: ['accepted', 'arriving', 'ontrip'] } })) return res.status(409).json({ error: 'Please complete your current ride first' });
  const ride = await Ride.findById(req.params.id).catch(() => null);
  const searchMin = (await rideRules.getConfig()).searchTimeoutMin;
  if (!ride || ride.status !== 'searching' || String(ride.passenger) === String(req.user._id) || ride.vehicleType !== (req.user.vehicle && req.user.vehicle.type) || ride.createdAt < new Date(Date.now() - searchMin * 60e3))
    return res.status(409).json({ error: 'This ride was taken by another captain or cancelled' });
  if (!ride.offer || !ride.offer.amount) return res.status(409).json({ error: 'This rider\'s app does not take counter-offers. You can accept the fare as it is.' });
  const base = ride.offer.baseFare || ride.fare;
  const c = offerFare.cleanCounter(req.body.amount, ride.fare, base, cfg);
  if (c.error) return res.status(400).json({ error: c.error, max: c.max });
  const counters = ride.offer.counters || [];
  const mine = counters.find(x => String(x.captain) === String(req.user._id));
  if (mine && mine.status === 'declined') return res.status(409).json({ error: 'The rider declined your offer for this ride' });
  if (!mine && counters.filter(x => x.status === 'pending').length >= cfg.maxCounters) return res.status(409).json({ error: 'This ride already has enough counter-offers' });
  await Ride.updateOne({ _id: ride._id }, { $pull: { 'offer.counters': { captain: req.user._id, status: 'pending' } } });
  const done = await Ride.findOneAndUpdate({ _id: ride._id, status: 'searching', fare: ride.fare },
    { $push: { 'offer.counters': { captain: req.user._id, amount: c.amount, feat: rideRules.wants(req), status: 'pending', at: new Date() } } }, { new: true });
  if (!done) return res.status(409).json({ error: 'The rider changed the offer. Please look at the new fare.' });
  await push.notify(ride.passenger, 'customer', 'counterOffer', { captain: req.user.name, amount: c.amount }, { rideId: String(ride._id) });
  res.json({ ok: true, counter: { amount: c.amount } });
}));
app.post('/api/rides/:id/offer/raise', requireUser, limit(12, 60 * 1000), wrap(async (req, res) => {
  const cfg = await offerFare.getConfig();
  if (!cfg.enabled) return res.status(400).json({ error: 'Changing the fare is switched off right now' });
  const ride = await Ride.findById(req.params.id).catch(() => null);
  if (!ride || String(ride.passenger) !== String(req.user._id)) return res.status(404).json({ error: 'Ride not found' });
  if (ride.status !== 'searching') return res.status(400).json({ error: 'You can change the fare only while we are finding a captain' });
  if (ride.payment && ride.payment.status && ride.payment.status !== 'unpaid') return res.status(400).json({ error: 'This ride is already being paid for online' });
  const base = (ride.offer && ride.offer.baseFare) || ride.fare;
  const c = offerFare.cleanRaise(req.body.amount, ride.fare, base, cfg);
  if (c.error) return res.status(400).json({ error: c.error, max: c.max });
  const done = await Ride.findOneAndUpdate({ _id: ride._id, status: 'searching', fare: ride.fare },
    { $set: { fare: c.amount, 'offer.amount': c.amount, 'offer.baseFare': base }, $unset: { surge: '' }, $inc: { 'offer.raises': 1 } }, { new: true });
  if (!done) return res.status(409).json({ error: 'Your ride just changed. Please check it again.', ride: await rideView(await Ride.findById(ride._id)) });
  await push.safe(() => alertCaptains(done));
  res.json({ ride: await rideView(done) });
}));
async function counterRide(req, res) {
  const ride = await Ride.findById(req.params.id).catch(() => null);
  if (!ride || String(ride.passenger) !== String(req.user._id)) { res.status(404).json({ error: 'Ride not found' }); return null; }
  if (ride.status !== 'searching') { res.status(409).json({ error: 'This ride is no longer open', ride: await rideView(ride) }); return null; }
  const c = ((ride.offer && ride.offer.counters) || []).find(x => String(x._id) === String(req.body.counterId));
  if (!c || c.status !== 'pending') { res.status(404).json({ error: 'This offer is no longer available' }); return null; }
  return { ride, c };
}
app.post('/api/rides/:id/offer/accept', requireUser, limit(20, 60 * 1000), wrap(async (req, res) => {
  const f = await counterRide(req, res); if (!f) return;
  const { ride, c } = f;
  const cap = await User.findOne({ _id: c.captain, isCaptain: true, online: true, blocked: { $ne: true }, 'kyc.status': 'approved' });
  const busy = cap && await Ride.exists({ captain: cap._id, status: { $in: ['accepted', 'arriving', 'ontrip'] } });
  if (!cap || busy) {
    await Ride.updateOne({ _id: ride._id, 'offer.counters._id': c._id }, { $set: { 'offer.counters.$.status': 'declined' } });
    return res.status(409).json({ error: 'That captain is no longer available. Please pick another offer.', ride: await rideView(await Ride.findById(ride._id)) });
  }
  const fare = offerFare.agreedFare(c.amount, ride.fare);
  const done = await Ride.findOneAndUpdate({ _id: ride._id, status: 'searching', fare: ride.fare, 'offer.counters': { $elemMatch: { _id: c._id, status: 'pending' } } },
    { $set: { status: 'accepted', captain: cap._id, fare, 'offer.counters.$.status': 'accepted', 'times.accepted': new Date() }, $unset: { surge: '' } }, { new: true });
  if (!done) return res.status(409).json({ error: 'Your ride just changed. Please check it again.', ride: await rideView(await Ride.findById(ride._id)) });
  { // same terms as a normal accept (waiting charge / ride code only when both apps understand them)
    const rcfg = await rideRules.getConfig(), riderApp = !!(done.feat && done.feat.rider), captainApp = !!c.feat;
    done.set('feat.captain', captainApp);
    done.wait = rideRules.waitTerms(rcfg, riderApp, captainApp);
    done.startOtp = rideRules.otpTerms(rcfg, riderApp, captainApp);
    await done.save();
  }
  await push.notify(cap._id, 'captain', 'counterAccepted', { amount: fare, pickup: done.pickup.name }, { rideId: String(done._id) });
  res.json({ ride: await rideView(done) });
}));
app.post('/api/rides/:id/offer/decline', requireUser, limit(30, 60 * 1000), wrap(async (req, res) => {
  const f = await counterRide(req, res); if (!f) return;
  await Ride.updateOne({ _id: f.ride._id, 'offer.counters._id': f.c._id }, { $set: { 'offer.counters.$.status': 'declined' } });
  await push.notify(f.c.captain, 'captain', 'counterDeclined', { pickup: f.ride.pickup.name }, { rideId: String(f.ride._id) });
  res.json({ ride: await rideView(await Ride.findById(f.ride._id)) });
}));
app.post('/api/captain/rides/:id/accept', requireUser, requireCaptain, requireApproved, requireNotOverdue, wrap(async (req, res) => {
  const busy = await Ride.exists({ captain: req.user._id, status: { $in: ['accepted', 'arriving', 'ontrip'] } });
  if (busy) return res.status(409).json({ error: 'Please complete your current ride first' });
  const searchMin = (await rideRules.getConfig()).searchTimeoutMin; // OTA 2026-12-17: an expired search can't be taken
  const capStopsOk = await stopsCapable(req);
  const ride = await Ride.findOneAndUpdate(
    { _id: req.params.id, status: 'searching', passenger: { $ne: req.user._id }, ...(capStopsOk ? {} : { 'stops.0': { $exists: false } }), createdAt: { $gt: new Date(Date.now() - searchMin * 60e3) } },
    { $set: { status: 'accepted', captain: req.user._id, 'times.accepted': new Date() } }, { new: true },
  ).catch(() => null);
  if (!ride) return res.status(409).json({ error: 'This ride was taken by another captain or cancelled' });
  { // OTA 2026-12-17: waiting charge + ride code only when BOTH apps understand them (X-SR-Features waitotp)
    const cfg = await rideRules.getConfig(), riderApp = !!(ride.feat && ride.feat.rider), captainApp = rideRules.wants(req);
    ride.set('feat.captain', captainApp);
    ride.wait = rideRules.waitTerms(cfg, riderApp, captainApp);
    ride.startOtp = rideRules.otpTerms(cfg, riderApp, captainApp);
    await ride.save();
  }
  await push.notify(ride.passenger, 'customer', 'rideAccepted', { captain: req.user.name, vehicle: vehicleLine(req.user.vehicle) }, { rideId: String(ride._id) });
  res.json({ ride: await rideView(ride) });
}));
app.post('/api/captain/rides/:id/wait-more', requireUser, requireCaptain, wrap(async (req, res) => {
  const ride = await Ride.findOne({ _id: req.params.id, captain: req.user._id }).catch(() => null);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });
  if (typeof req.body.accept !== 'boolean') return res.status(400).json({ error: 'Answer yes or no' });
  const status = req.body.accept ? 'accepted' : 'declined';
  const done = await Ride.findOneAndUpdate({ _id: ride._id, status: { $in: ['accepted', 'arriving'] }, 'wait.extend.status': 'pending' },
    { $set: { 'wait.extend.status': status, 'wait.extend.answeredAt': new Date() } }, { new: true });
  if (!done) return res.status(409).json({ error: 'There is no request for more time to answer', ride: await rideView(ride) });
  await push.notify(done.passenger, 'customer', req.body.accept ? 'waitMoreYes' : 'waitMoreNo', { captain: req.user.name, total: done.wait.extendedMin, free: done.wait.freeMin }, { rideId: String(done._id) });
  res.json({ ride: await rideView(done) });
}));
const NEXT = { accepted: 'arriving', arriving: 'ontrip', ontrip: 'completed' };
app.post('/api/captain/rides/:id/status', requireUser, requireCaptain, wrap(async (req, res) => {
  const ride = await Ride.findOne({ _id: req.params.id, captain: req.user._id }).catch(() => null);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });
  const to = req.body.status;
  if (NEXT[ride.status] !== to && !(ride.status === 'accepted' && to === 'ontrip')) return res.status(400).json({ error: `Cannot change status from ${ride.status} to ${to}` });
  if (to === 'ontrip' && ride.startOtp && ride.startOtp.required && rideRules.wants(req)) {
    // OTA 2026-12-17: the captain types the rider's 4-digit code. Only asked from apps that know it (an old / rolled-back
    // Captain app is never blocked).
    const c = rideRules.checkOtp(ride.startOtp, req.body.otp);
    if (c.next) { for (const [k, v] of Object.entries(c.next)) ride.set('startOtp.' + k, v); await ride.save(); }
    if (!c.ok) return res.status(c.status).json({ error: c.error, needOtp: c.needOtp || undefined, attemptsLeft: c.attemptsLeft, lockedUntil: c.lockedUntil || undefined });
  }
  ride.status = to; ride.times[to] = new Date();
  if (to === 'ontrip') rideRules.applyWaitCharge(ride, ride.times.ontrip.getTime()); // waiting charge joins the fare
  if (to === 'completed') {
    const { ratePct } = await commission.getSettings();
    ride.commission = commission.commissionFor(ride.fare, ratePct); ride.commissionRatePct = ratePct;
    ridePayments.settle(ride); // cash -> captain collected; paid online -> commission kept, captain share recorded
  }
  await ride.save();
  const data = { rideId: String(ride._id) };
  if (to === 'arriving') {
    const w = ride.wait && ride.wait.applies ? ride.wait : null, otp = ride.startOtp && ride.startOtp.required ? ride.startOtp.code : null;
    await push.notify(ride.passenger, 'customer', w || otp ? 'rideArrivingWait' : 'rideArriving',
      { captain: req.user.name, plate: req.user.vehicle && req.user.vehicle.plate, otp, freeMin: w ? rideRules.freeMinutes(w) : null, rate: w ? w.ratePkr : null }, data);
  }
  if (to === 'ontrip') await push.notify(ride.passenger, 'customer', 'rideStarted', { drop: ride.drop.name }, data);
  let celebrate;
  if (to === 'completed') {
    // v2.3 P5 rewards: count the welcome offer against the rider's phone, credit any challenge tier the captain reached.
    const rider = ride.discount > 0 ? await User.findById(ride.passenger).select('phone').lean() : null;
    if (rider) await rewards.consumeWelcome(ride, rider);
    const cfg = await rewards.getConfig();
    const newBonuses = await rewards.creditCaptain(req.user._id, ride, cfg).catch(e => { console.warn('bonus credit failed:', e.message); return []; });
    if (ride.discount > 0 && ride.reward && ride.reward.kind === 'welcome') {
      await push.notify(ride.passenger, 'customer', 'rewardUsed', { fare: rewards.riderPays(ride), saved: ride.discount, n: ride.reward.n, of: ride.reward.of }, { ...data, reward: 'welcome' });
    } else await push.notify(ride.passenger, 'customer', 'rideCompleted', { fare: rewards.riderPays(ride) }, data);
    for (const b of newBonuses) await push.notify(req.user._id, 'captain', 'bonusEarned', { amount: b.amount, rides: b.tier, period: b.period, name: b.offerName, nameUr: b.offerNameUr }, { bonusId: String(b._id), offer: b.offer || '' });
    if (newBonuses.length) celebrate = { bonuses: newBonuses.map(b => ({ amount: b.amount, tier: b.tier, period: b.period, offer: b.offer, offerName: b.offerName, offerNameUr: b.offerNameUr })) };
    await push.safe(async () => overdueNudge(req.user, await overdueOf(req.user)));
  }
  res.json({ ride: await rideView(ride), celebrate });
}));
app.get('/api/captain/earnings', requireUser, requireCaptain, wrap(async (req, res) => {
  const PK = 5 * 3600e3; // midnight Pakistan time
  const startOfDay = new Date(Math.floor((Date.now() + PK) / 864e5) * 864e5 - PK);
  const weekAgo = new Date(Date.now() - 7 * 864e5);
  const { ratePct } = await commission.getSettings();
  await commission.stampMissing({ captain: req.user._id }, ratePct);
  const agg = async since => {
    const r = await Ride.aggregate([{ $match: { captain: req.user._id, status: 'completed', ...(since ? { 'times.completed': { $gte: since } } : {}) } },
      { $group: { _id: null, total: { $sum: '$fare' }, comm: { $sum: { $ifNull: ['$commission', 0] } }, trips: { $sum: 1 }, km: { $sum: '$distanceKm' } } }]);
    const x = r[0] || { total: 0, comm: 0, trips: 0, km: 0 };
    // v2.3 P5: challenge bonuses are part of what the captain earned (gross stays the full fares, discounts never reduce it)
    const b = await CaptainBonus.aggregate([{ $match: { captain: req.user._id, ...(since ? { createdAt: { $gte: since } } : {}) } }, { $group: { _id: null, t: { $sum: '$amount' } } }]);
    const bonus = (b[0] && b[0].t) || 0;
    return { gross: x.total, commission: x.comm, net: x.total - x.comm + bonus, bonus, trips: x.trips, km: Math.round(x.km * 10) / 10 };
  };
  res.json({ today: await agg(startOfDay), week: await agg(weekAgo), all: await agg(null), commissionRate: ratePct / 100, rating: Math.round((req.user.rating || 5) * 10) / 10 });
}));

// ---------- captain: commission owed on completed rides, and paying it ----------
// A captain owes only the commission on rides they completed; with no rides they owe nothing.
app.get('/api/captain/commission', requireUser, requireCaptain, wrap(async (req, res) => {
  const s = await commission.summary(req.user._id);
  await push.safe(() => overdueNudge(req.user, s.overdue));
  res.json({ ...s, safepay: { enabled: safepay.enabled(), env: safepay.enabled() ? safepay.env() : undefined } });
}));
// Easypaisa: the captain paid to the SkarduRide Easypaisa account and submits the TID; an admin approves it.
app.post('/api/captain/commission/easypaisa', requireUser, requireCaptain, limit(10, 10 * 60 * 1000), wrap(async (req, res) => {
  const tid = String((req.body && req.body.tid) || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z0-9]{6,20}$/.test(tid)) return res.status(400).json({ error: 'Enter the transaction ID (TID) from your Easypaisa receipt' });
  const s = await commission.summary(req.user._id);
  if (s.commission.payable <= 0) return res.status(400).json({ error: s.commission.owed > 0 ? 'Your payment is already under review' : 'You have nothing to pay right now' });
  const amount = req.body.amount === undefined || req.body.amount === '' ? s.commission.payable : Math.round(Number(req.body.amount));
  if (!(amount >= 1 && amount <= s.commission.payable)) return res.status(400).json({ error: `Amount must be between Rs 1 and Rs ${s.commission.payable}` });
  if (await CommissionPayment.exists({ tid, status: { $in: ['pending', 'approved'] } })) return res.status(409).json({ error: 'This transaction ID (TID) was already submitted' });
  await CommissionPayment.create({ captain: req.user._id, amount, method: 'easypaisa', status: 'pending', tid, owedAtSubmit: s.commission.owed });
  const next = await commission.summary(req.user._id);
  res.status(201).json({ ok: true, ...next, safepay: { enabled: safepay.enabled() } });
}));
// Safepay (card/wallet): start a hosted checkout. Hidden unless SAFEPAY_ENABLED=true.
app.post('/api/captain/commission/safepay', requireUser, requireCaptain, limit(10, 10 * 60 * 1000), wrap(async (req, res) => {
  if (!safepay.enabled()) return res.status(404).json({ error: 'Card payments are not available yet' });
  const s = await commission.summary(req.user._id);
  if (s.commission.payable <= 0) return res.status(400).json({ error: 'You have nothing to pay right now' });
  const amount = req.body && req.body.amount ? Math.round(Number(req.body.amount)) : s.commission.payable;
  if (!(amount >= 1 && amount <= s.commission.payable)) return res.status(400).json({ error: `Amount must be between Rs 1 and Rs ${s.commission.payable}` });
  const p = new CommissionPayment({ captain: req.user._id, amount, method: 'safepay', status: 'initiated', owedAtSubmit: s.commission.owed, safepayEnv: safepay.env() });
  const back = `${PUBLIC_BASE_URL}/api/pay/safepay`;
  const co = await safepay.createCheckout({ amountPkr: amount, orderId: String(p._id), redirectUrl: `${back}/return?pid=${p._id}`, cancelUrl: `${back}/cancel?pid=${p._id}` });
  p.tracker = co.tracker; await p.save();
  res.status(201).json({ paymentId: p._id, url: co.url, returnPrefix: `${back}/`, env: co.env });
}));
async function commissionApprovedPush(p) {
  const s = await commission.summary(p.captain);
  const u = await User.findById(p.captain).select('pushState');
  await push.safe(async () => { await push.toUsers([p.captain], 'captain', 'commissionApproved', { amount: p.amount, owed: s.commission.owed }); await overdueNudge(u, s.overdue); });
  return s;
}
async function settleSafepay(p) {
  if (!p || p.method !== 'safepay' || !p.tracker || p.status !== 'initiated') return p;
  const r = await safepay.fetchPayment(p.tracker);
  if (r.paid) {
    if (r.amountPkr != null && Math.round(r.amountPkr) !== p.amount) p.amount = Math.round(r.amountPkr);
    p.status = 'approved'; p.reviewedBy = 'safepay'; p.reviewedAt = new Date(); await p.save();
    await commissionApprovedPush(p);
  }
  return p;
}
app.post('/api/captain/commission/safepay/:id/check', requireUser, requireCaptain, wrap(async (req, res) => {
  const p = await CommissionPayment.findOne({ _id: req.params.id, captain: req.user._id }).catch(() => null);
  if (!p) return res.status(404).json({ error: 'Payment not found' });
  if (safepay.enabled()) await settleSafepay(p);
  if (p.status === 'initiated' && req.body && req.body.cancelled) { p.status = 'failed'; p.reason = 'Cancelled'; await p.save(); }
  res.json({ payment: commission.paymentView(p, false), ...(await commission.summary(req.user._id)) });
}));
const payPage = (title, msg) => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui,sans-serif;text-align:center;padding:48px 20px;color:#14211d"><div style="font-size:48px">${title === 'Payment received' ? '✅' : 'ℹ️'}</div><h2>${title}</h2><p>${msg}</p><p style="color:#5b6b66">You can go back to the SkarduRide app.</p></body>`;
app.get('/api/pay/safepay/return', wrap(async (req, res) => {
  let p = await CommissionPayment.findById(req.query.pid).catch(() => null);
  if (p && safepay.enabled()) p = await settleSafepay(p).catch(() => p);
  const paid = p && p.status === 'approved';
  res.type('html').send(payPage(paid ? 'Payment received' : 'Payment processing', paid ? 'Thank you! Your commission payment is confirmed.' : 'We are confirming your payment. It will show in the app shortly.'));
}));
app.get('/api/pay/safepay/cancel', wrap(async (req, res) => res.type('html').send(payPage('Payment cancelled', 'No money was taken.'))));
app.post('/api/pay/safepay/webhook', wrap(async (req, res) => {
  if (!safepay.verifyWebhook(req.body, req.get('x-sfpy-signature'))) return res.status(401).json({ error: 'bad signature' });
  let ev; try { ev = JSON.parse(req.body); } catch { return res.status(400).json({ error: 'bad body' }); }
  const tracker = ev && ev.data && ev.data.tracker;
  if (ev.type === 'payment.succeeded' && tracker) {
    const p = await CommissionPayment.findOne({ tracker }); if (p) await settleSafepay(p).catch(() => null);
    const t = await RidePayment.findOne({ tracker, status: 'initiated' });
    if (t) { const s = await safepay.fetchPayment(tracker).catch(() => null); if (s && s.paid) await ridePayments.markPaid(t, 'safepay').catch(() => null); }
  }
  res.json({ ok: true });
}));

// Compatibility for app v2.1.4, which still shows a "monthly fee" card: the old flat fee is gone, so it now
// reports only the commission owed on completed rides (status 'paid' = nothing owed).
app.get('/api/captain/fee', requireUser, requireCaptain, wrap(async (req, res) => {
  const s = await commission.summary(req.user._id);
  const owed = s.commission.owed;
  const PK = 5 * 3600e3, d = new Date(Date.now() + PK), monthEnd = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - PK);
  res.json({
    fee: owed > 0 ? { status: 'due', paidUntil: null, daysLeft: 0, daysOverdue: 0 } : { status: 'paid', paidUntil: monthEnd, daysLeft: Math.max(1, Math.ceil((monthEnd - Date.now()) / 864e5)), daysOverdue: 0 },
    monthlyFeePkr: owed, graceDays: 0,
    payTo: { accountName: s.payTo.easypaisaName, accountNumber: s.payTo.easypaisaNumber,
      instructions: owed > 0 ? `This is the ${s.ratePct}% commission on your completed rides (no monthly fee). Update SkarduRide to pay it in the app with Easypaisa.` : 'No monthly fee. You only pay commission on completed rides, and you owe nothing right now.' },
    payments: [],
  });
}));

// ---------- admin ----------
app.post('/api/admin/login', limit(10, 15 * 60 * 1000), wrap(async (req, res) => {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return res.status(503).json({ error: 'Admin not configured' });
  const a = Buffer.from(String(req.body.password || '')), b = Buffer.from(pw);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Wrong password' });
  res.json({ token: sign({ admin: true }, '12h') });
}));
// 19 Dec 2026: switch silent online captains Offline right now (the same sweep the apps' polls trigger every 5 min).
app.post('/api/admin/captains/sweep-stale', requireAdmin, wrap(async (req, res) => res.json({ ok: true, switchedOffline: await expireStaleCaptains(Date.now(), true) })));
app.get('/api/admin/stats', requireAdmin, wrap(async (req, res) => {
  const since = new Date(Date.now() - 864e5);
  const [users, captains, online, rides, completed, active, cancelled, rides24, revenue] = await Promise.all([
    User.countDocuments(), User.countDocuments({ isCaptain: true }),
    User.countDocuments({ isCaptain: true, online: true, lastSeen: { $gte: new Date(Date.now() - ONLINE_WINDOW_MS) } }),
    Ride.countDocuments(), Ride.countDocuments({ status: 'completed' }), Ride.countDocuments({ status: { $in: ACTIVE } }),
    Ride.countDocuments({ status: 'cancelled' }), Ride.countDocuments({ createdAt: { $gte: since } }),
    Ride.aggregate([{ $match: { status: 'completed' } }, { $group: { _id: null, t: { $sum: '$fare' } } }]),
  ]);
  const gross = revenue[0] ? revenue[0].t : 0;
  const kycPending = await User.countDocuments({ 'kyc.status': 'pending' });
  const ov = await commission.overview(User);
  const paymentsPending = await CommissionPayment.countDocuments({ status: 'pending' });
  const ridePaymentsPending = await RidePayment.countDocuments({ status: 'pending', method: { $in: ['easypaisa', 'manual'] } });
  res.json({ users, captains, onlineCaptains: online, rides, completed, active, cancelled, rides24h: rides24, grossPkr: gross, commissionPkr: ov.totals.total + ov.totals.kept, commissionKeptPkr: ov.totals.kept, commissionOwedPkr: ov.totals.owed, commissionPaidPkr: ov.totals.paid + ov.totals.kept, payoutsDuePkr: ov.totals.shareDue, commissionRatePct: ov.ratePct, paymentsPending, ridePaymentsPending, kycPending });
}));
app.get('/api/admin/users', requireAdmin, wrap(async (req, res) => {
  const q = req.query.captains === '1' ? { isCaptain: true } : {};
  const users = await User.find(q).sort({ createdAt: -1 }).limit(300);
  res.json({ users: users.map(u => ({ ...publicUser(u), blocked: u.blocked, lastSeen: u.lastSeen })) });
}));

// v2.3: one user's profile for the admin panel (photos, stats, emergency contact).
app.get('/api/admin/users/:id', requireAdmin, wrap(async (req, res) => {
  const u = await User.findById(req.params.id).catch(() => null);
  if (!u) return res.status(404).json({ error: 'not found' });
  const count = q => Ride.countDocuments(q);
  const [ridesTaken, tripsDriven, cancelled] = await Promise.all([count({ passenger: u._id, status: 'completed' }), count({ captain: u._id, status: 'completed' }), count({ passenger: u._id, status: 'cancelled', cancelledBy: 'passenger' })]);
  res.json({ user: { ...publicUser(u), blocked: u.blocked, lastSeen: u.lastSeen, deletedAt: u.deletedAt, kycStatus: kycStatus(u), emergencyContact: u.emergencyContact && u.emergencyContact.phone ? u.emergencyContact : undefined }, stats: { ridesTaken, tripsDriven, cancelledByRider: cancelled } });
}));

// ---------- admin: commission payments ----------
// OTA 2026-12-17: ride rules (waiting charge, extra minutes, search auto-cancel, ride-start OTP)
app.get('/api/admin/ride-rules', requireAdmin, wrap(async (req, res) => res.json({ settings: await rideRules.getConfig(), defaults: rideRules.DEFAULTS })));
app.put('/api/admin/ride-rules', requireAdmin, wrap(async (req, res) => {
  try { res.json({ settings: await rideRules.saveConfig(req.body || {}) }); }
  catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); throw e; }
}));
app.get('/api/admin/surge', requireAdmin, wrap(async (req, res) => res.json({ settings: await surge.getConfig(), defaults: surge.DEFAULTS })));
app.put('/api/admin/surge', requireAdmin, wrap(async (req, res) => {
  try { res.json({ settings: await surge.saveConfig(req.body || {}) }); }
  catch (e) { if (e.status === 400) return res.status(400).json({ error: e.message }); throw e; }
}));
app.get('/api/admin/surge/live', requireAdmin, wrap(async (req, res) => {
  const cfg = await surge.getConfig();
  const h = await surge.heat({ Ride, User }, cfg, { max: 20 });
  const since = new Date(Date.now() - 24 * 3600e3);
  const [surged, quiet] = await Promise.all([
    Ride.aggregate([{ $match: { createdAt: { $gte: since }, 'surge.multiplier': { $gt: 1 } } }, { $group: { _id: null, n: { $sum: 1 }, extra: { $sum: { $subtract: ['$fare', { $ifNull: ['$surge.baseFare', '$fare'] }] } } } }]),
    Ride.aggregate([{ $match: { createdAt: { $gte: since }, 'reward.kind': 'quiet' } }, { $group: { _id: null, n: { $sum: 1 }, off: { $sum: '$discount' } } }]),
  ]);
  res.json({ ...h, last24h: { surgeRides: (surged[0] && surged[0].n) || 0, surgeExtraPkr: (surged[0] && surged[0].extra) || 0, quietRides: (quiet[0] && quiet[0].n) || 0, quietDiscountPkr: (quiet[0] && quiet[0].off) || 0 } });
}));
app.get('/api/admin/offer-fare', requireAdmin, wrap(async (req, res) => res.json({ settings: await offerFare.getConfig(), defaults: offerFare.DEFAULTS })));
app.put('/api/admin/offer-fare', requireAdmin, wrap(async (req, res) => {
  try { res.json({ settings: await offerFare.saveConfig(req.body || {}) }); }
  catch (e) { if (e.status === 400) return res.status(400).json({ error: e.message }); throw e; }
}));
app.get('/api/admin/offer-fare/live', requireAdmin, wrap(async (req, res) => {
  const since = new Date(Date.now() - 24 * 3600e3);
  const rows = await Ride.find({ createdAt: { $gte: since }, 'offer.amount': { $gt: 0 } }).select('status fare offer').lean();
  const n = rows.filter(r => r.offer.amount !== r.offer.baseFare).length, done = rows.filter(r => r.status === 'completed' || ['accepted', 'arriving', 'ontrip'].includes(r.status)), countered = rows.filter(r => (r.offer.counters || []).length);
  const custom = rows.filter(r => r.offer.amount !== r.offer.baseFare);
  const avgPct = n ? Math.round(custom.reduce((t, r) => t + offerFare.pctOf(r.offer.amount, r.offer.baseFare), 0) / n) : null;
  res.json({ last24h: { offers: n, avgOfferPct: avgPct, bookedWithFeature: rows.length, withCounters: countered.length, counters: rows.reduce((t, r) => t + (r.offer.counters || []).length, 0), raised: rows.filter(r => r.offer.raises > 0).length,
    matched: done.length, belowNormal: rows.filter(r => r.offer.amount < r.offer.baseFare).length, aboveNormal: rows.filter(r => r.offer.amount > r.offer.baseFare).length } });
}));
app.get('/api/admin/commission/settings', requireAdmin, wrap(async (req, res) => res.json({ settings: await commission.getSettings(), safepay: { enabled: safepay.enabled(), env: safepay.env() } })));
app.put('/api/admin/commission/settings', requireAdmin, wrap(async (req, res) => {
  try { res.json({ settings: await commission.saveSettings(req.body || {}) }); }
  catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); throw e; }
}));
app.get('/api/admin/commission/overview', requireAdmin, wrap(async (req, res) => res.json(await commission.overview(User))));
app.get('/api/admin/commission/payments', requireAdmin, wrap(async (req, res) => {
  const status = ['pending', 'approved', 'rejected', 'all'].includes(req.query.status) ? req.query.status : 'pending';
  const q = status === 'all' ? { status: { $in: ['pending', 'approved', 'rejected'] } } : { status };
  const [list, counts] = await Promise.all([
    CommissionPayment.find(q).sort({ createdAt: status === 'pending' ? 1 : -1 }).limit(300).populate('captain', 'name phone vehicle').lean(),
    CommissionPayment.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  const c = { pending: 0, approved: 0, rejected: 0 }; counts.forEach(x => { if (x._id in c) c[x._id] = x.n; });
  res.json({ status, counts: c, payments: list.map(p => ({ ...commission.paymentView(p, true), captain: p.captain ? { id: p.captain._id, name: p.captain.name, phone: p.captain.phone, vehicle: p.captain.vehicle } : null })) });
}));
app.post('/api/admin/commission/payments/:id/approve', requireAdmin, wrap(async (req, res) => {
  const p = await CommissionPayment.findOneAndUpdate({ _id: req.params.id, status: 'pending' }, { $set: { status: 'approved', reviewedBy: 'admin', reviewedAt: new Date(), reason: '' } }, { new: true }).catch(() => null);
  if (!p) return res.status(400).json({ error: 'Only pending payments can be approved' });
  const s = await commissionApprovedPush(p);
  res.json({ ok: true, payment: commission.paymentView(p, true), captainOwed: s.commission.owed });
}));
app.post('/api/admin/commission/payments/:id/reject', requireAdmin, wrap(async (req, res) => {
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 300);
  if (reason.length < 3) return res.status(400).json({ error: 'Write a reason so the captain knows what was wrong' });
  const p = await CommissionPayment.findOneAndUpdate({ _id: req.params.id, status: 'pending' }, { $set: { status: 'rejected', reviewedBy: 'admin', reviewedAt: new Date(), reason } }, { new: true }).catch(() => null);
  if (!p) return res.status(400).json({ error: 'Only pending payments can be rejected' });
  await push.notify(p.captain, 'captain', 'commissionRejected', { amount: p.amount, tid: p.tid || '-', reason });
  res.json({ ok: true, payment: commission.paymentView(p, true) });
}));
const adminKycRow = u => ({
  ...publicUser(u), blocked: u.blocked, kycStatus: kycStatus(u), fullName: (u.kyc && u.kyc.fullName) || '', cnic: fmtCnic(u.kyc && u.kyc.cnic),
  reason: (u.kyc && u.kyc.reason) || '', submittedAt: u.kyc && u.kyc.submittedAt, reviewedAt: u.kyc && u.kyc.reviewedAt,
  expiry: cnicVerify.showDate(u.kyc && u.kyc.expiry), lifetime: !!(u.kyc && u.kyc.lifetime), dob: cnicVerify.showDate(u.kyc && u.kyc.dob),
  auto: u.kyc && u.kyc.auto && !u.kyc.auto.error ? { verdict: u.kyc.auto.verdict, score: u.kyc.auto.score, facePct: u.kyc.auto.face && u.kyc.auto.face.pct } : undefined,
});
const adminAutoView = u => {
  const a = u.kyc && u.kyc.auto;
  if (!a) return null;
  if (a.error) return { error: a.error, ranAt: a.ranAt };
  const o = a.ocr || {};
  return { verdict: a.verdict, score: a.score, checks: a.checks, ranAt: a.ranAt, face: a.face, ocrConfidence: a.ocrConfidence,
    ocr: a.ocr ? { cnic: cnicVerify.fmtCnic(o.cnic), name: o.name, fatherName: o.fatherName, dob: cnicVerify.showDate(o.dob), issue: cnicVerify.showDate(o.issue), expiry: cnicVerify.showDate(o.expiry), lifetime: !!o.lifetime } : null };
};
app.get('/api/admin/kyc', requireAdmin, wrap(async (req, res) => {
  const status = ['pending', 'approved', 'rejected', 'not_submitted'].includes(req.query.status) ? req.query.status : 'pending';
  const q = status === 'not_submitted' ? { isCaptain: true, 'kyc.status': { $in: ['not_submitted', null] } } : { 'kyc.status': status };
  const sort = status === 'pending' ? { 'kyc.submittedAt': 1 } : { 'kyc.reviewedAt': -1, createdAt: -1 };
  const [users, pending] = await Promise.all([User.find(q).sort(sort).limit(300), User.countDocuments({ 'kyc.status': 'pending' })]);
  res.json({ status, pending, drivers: users.map(adminKycRow) });
}));
app.get('/api/admin/kyc/:id', requireAdmin, wrap(async (req, res) => {
  const u = await User.findById(req.params.id).catch(() => null);
  if (!u) return res.status(404).json({ error: 'not found' });
  const imgs = await KycImage.find({ user: u._id }).select('kind size updatedAt');
  res.json({ driver: adminKycRow(u), auto: adminAutoView(u), images: imgs.map(i => ({ kind: i.kind, size: i.size, updatedAt: i.updatedAt })) });
}));
// Re-run the automatic checks (e.g. for drivers who applied before this feature, or after new photos).
app.post('/api/admin/kyc/:id/autocheck', requireAdmin, limit(30, 10 * 60 * 1000), wrap(async (req, res) => {
  const u = await User.findById(req.params.id).catch(() => null);
  if (!u) return res.status(404).json({ error: 'not found' });
  if (kycStatus(u) === 'not_submitted') return res.status(400).json({ error: 'Nothing submitted yet' });
  if (u.kyc && u.kyc.ocr) { u.kyc.ocr = undefined; u.markModified('kyc'); } // read the photos again
  await runAutoCheck(u);
  await u.save();
  res.json({ ok: true, driver: adminKycRow(u), auto: adminAutoView(u) });
}));
app.get('/api/admin/kyc/:id/image/:kind', requireAdmin, wrap(async (req, res) => {
  if (!KYC_KINDS.includes(req.params.kind)) return res.status(404).json({ error: 'not found' });
  const img = await KycImage.findOne({ user: req.params.id, kind: req.params.kind }).catch(() => null);
  if (!img) return res.status(404).json({ error: 'not found' });
  res.set({ 'Content-Type': img.contentType || 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  res.send(img.data);
}));
app.post('/api/admin/kyc/:id/approve', requireAdmin, wrap(async (req, res) => {
  const u = await User.findById(req.params.id).catch(() => null);
  if (!u) return res.status(404).json({ error: 'not found' });
  if (kycStatus(u) !== 'pending') return res.status(400).json({ error: 'Only pending verifications can be approved' });
  // 19 Dec 2026: an expired CNIC (date confirmed by the driver) or an under-18 driver can never be approved.
  const hard = cnicVerify.blockReason({ expiry: u.kyc.expiry, lifetime: u.kyc.lifetime, dob: u.kyc.dob }, Date.now(), true);
  if (hard) return res.status(400).json({ error: 'Cannot approve: ' + hard, code: 'cnic_blocked' });
  // Checks that only come from reading the photos (could be an OCR mistake) need the admin to confirm.
  const auto = u.kyc.auto;
  const autoFails = auto && Array.isArray(auto.checks) ? auto.checks.filter(c => c.status === 'fail' && ['expiry', 'duplicate', 'ocrDuplicate', 'age'].includes(c.key)) : [];
  if (autoFails.length && req.body.confirm !== true) return res.status(409).json({ error: 'Auto-check found: ' + autoFails.map(c => c.label).join('; ') + '. Look at the photos and confirm to approve anyway.', code: 'confirm_needed', checks: autoFails });
  u.kyc.status = 'approved'; u.kyc.reason = ''; u.kyc.reviewedAt = new Date(); u.isCaptain = true;
  if (!u.captainSince) u.captainSince = u.kyc.reviewedAt; // first approval starts this captain's own challenge cycles
  await u.save();
  res.json({ ok: true, driver: adminKycRow(u) });
}));
app.post('/api/admin/kyc/:id/reject', requireAdmin, wrap(async (req, res) => {
  const reason = String(req.body.reason || '').trim().slice(0, 300);
  if (reason.length < 3) return res.status(400).json({ error: 'Write a reason so the driver knows what to fix' });
  const u = await User.findById(req.params.id).catch(() => null);
  if (!u) return res.status(404).json({ error: 'not found' });
  if (!['pending', 'approved'].includes(kycStatus(u))) return res.status(400).json({ error: 'Only pending or approved verifications can be rejected' });
  u.kyc.status = 'rejected'; u.kyc.reason = reason; u.kyc.reviewedAt = new Date(); u.online = false;
  await u.save();
  res.json({ ok: true, driver: adminKycRow(u) });
}));
app.post('/api/admin/users/:id/block', requireAdmin, wrap(async (req, res) => {
  const u = await User.findByIdAndUpdate(req.params.id, { blocked: !!req.body.blocked, ...(req.body.blocked ? { online: false } : {}) }, { new: true }).catch(() => null);
  if (!u) return res.status(404).json({ error: 'not found' });
  res.json({ ok: true, blocked: u.blocked });
}));
app.get('/api/admin/rides', requireAdmin, wrap(async (req, res) => {
  await expireSearches();
  const q = req.query.status ? { status: req.query.status } : {};
  const rides = await Ride.find(q).sort({ createdAt: -1 }).limit(300);
  res.json({ rides: await Promise.all(rides.map(async r => ({ ...(await rideView(r, { riderStars: true })), safety: (r.share && r.share.token) || (r.checkIn && r.checkIn.count) ? { shared: !!(r.share && r.share.token), views: (r.share && r.share.views) || 0, checkIns: (r.checkIn && r.checkIn.count) || 0, lastAnswer: (r.checkIn && r.checkIn.answer) || undefined } : undefined }))) });
}));

// Rider payments (Easypaisa / JazzCash / Safepay), gateway callbacks, owner Earnings + payouts.
app.use('/api', paymentRoutes({ requireUser, requireCaptain, wrap, limit, rideView, publicBaseUrl: () => (process.env.PUBLIC_BASE_URL || PUBLIC_BASE_URL).replace(/\/$/, '') }));
app.use('/api', adminMoneyRoutes({ requireAdmin, wrap }));
app.use('/api', pushRoutes({ requireUser, requireAdmin, wrap, limit }));
app.use('/api', mediaRoutes({ requireUser, requireAdmin, wrap, limit, publicUser }));
app.use('/api', chatRoutes({ requireUser, requireAdmin, wrap, limit, rideView }));
// v2.3 P5: rewards (rider welcome offer, captain challenge) for the apps + admin config / report.
app.use('/api', rewardRoutes({ requireUser, requireAdmin, wrap }));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: req.path === '/api/kyc/image' || /^\/api\/me\/(avatar|vehicle-photo)$/.test(req.path) ? 'Photo is too large' : isMediaUpload(req.path) ? 'File is too large' : 'Request is too large' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request' });
  console.error(err);
  res.status(500).json({ error: err.message && err.message.includes('configured') ? err.message : 'Server error, please try again' });
});

module.exports = app;
