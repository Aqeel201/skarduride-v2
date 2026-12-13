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
const fees = require('./fees');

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
const jsonSmall = express.json({ limit: '100kb' }), jsonUpload = express.json({ limit: '3mb' });
app.use((req, res, next) => (req.path === '/api/kyc/image' ? jsonUpload : jsonSmall)(req, res, next));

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
function publicUser(u) {
  if (!u) return null;
  return {
    id: u._id, phone: u.phone, name: u.name, email: u.email || undefined, google: !!u.googleId, isCaptain: u.isCaptain, vehicle: u.vehicle,
    online: u.online, rating: Math.round((u.rating || 5) * 10) / 10, ratingCount: u.ratingCount || 0, createdAt: u.createdAt,
    kyc: { status: kycStatus(u), reason: (u.kyc && u.kyc.reason) || undefined },
    fee: u.isCaptain ? feeLite(u) : undefined,
  };
}
function feeLite(u) {
  const f = fees.feeStatus(u);
  return { status: f.status, paidUntil: f.paidUntil || undefined, daysLeft: f.daysLeft, daysOverdue: f.daysOverdue };
}
function captainCard(u) {
  if (!u) return null;
  return { id: u._id, name: u.name, phone: u.phone, vehicle: u.vehicle, rating: Math.round((u.rating || 5) * 10) / 10, location: u.location };
}
async function rideView(r) {
  await r.populate([{ path: 'captain' }, { path: 'passenger' }]);
  return {
    id: r._id, status: r.status, vehicleType: r.vehicleType, pickup: r.pickup, drop: r.drop,
    distanceKm: r.distanceKm, durationMin: r.durationMin, fare: r.fare, rating: r.rating,
    cancelledBy: r.cancelledBy, createdAt: r.createdAt, times: r.times,
    captain: captainCard(r.captain),
    passenger: r.passenger ? { id: r.passenger._id, name: r.passenger.name, phone: r.passenger.phone, rating: Math.round((r.passenger.rating || 5) * 10) / 10 } : null,
  };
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
  res.set('Cache-Control', 'public, max-age=300');
  res.json(APP_VERSION);
});

app.use('/api', wrap(async (req, res, next) => { await connect(); next(); }));

// ---------- auth ----------
app.post('/api/auth/request-otp', limit(8, 10 * 60 * 1000), wrap(async (req, res) => {
  const phone = normPhone(req.body.phone);
  if (!phone) return res.status(400).json({ error: 'Enter a valid Pakistani mobile number (03XXXXXXXXX)' });
  // Per-number limit (on top of the per-IP limit): at most 3 codes per 10 minutes.
  const recent = await OtpSend.countDocuments({ phone, createdAt: { $gte: new Date(Date.now() - OTP_SEND_WINDOW_MS) } });
  if (recent >= OTP_MAX_SENDS) return res.status(429).json({ error: 'Too many codes requested for this number. Please wait 10 minutes.' });
  let sent;
  try { sent = await sendOtp(phone); } catch (e) {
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
    const name = String(req.body.name || '').trim();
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
  if (req.body.name) u.name = String(req.body.name).trim().slice(0, 60);
  if (req.body.vehicle && !kycLocked(u)) { // vehicle is part of driver verification; locked while pending/approved
    const v = req.body.vehicle;
    if (v.type && RATES[v.type]) u.vehicle.type = v.type;
    ['model', 'plate', 'color'].forEach(k => { if (typeof v[k] === 'string') u.vehicle[k] = v[k].trim().slice(0, 40); });
  }
  await u.save();
  res.json({ user: publicUser(u) });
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
  res.json({ ok: true, kind, size: buf.length });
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
  const taken = await User.exists({ _id: { $ne: u._id }, 'kyc.cnic': cnic, 'kyc.status': { $in: ['pending', 'approved'] } });
  if (taken) return res.status(409).json({ error: 'This CNIC is already registered with another driver account' });
  const have = (await KycImage.find({ user: u._id }).select('kind')).map(i => i.kind);
  const missing = KYC_KINDS.filter(k => !have.includes(k));
  if (missing.length) return res.status(400).json({ error: 'Please add all required photos', missing });
  u.isCaptain = true;
  u.online = false;
  u.vehicle = { type: v.type, model: String(v.model || '').trim().slice(0, 40), plate: String(v.plate).trim().toUpperCase().slice(0, 20), color: String(v.color || '').trim().slice(0, 20) };
  u.kyc = { status: 'pending', fullName: fullName.slice(0, 60), cnic, reason: '', submittedAt: new Date(), reviewedAt: undefined };
  await u.save();
  res.json({ user: publicUser(u), kyc: await kycView(u) });
}));

// ---------- fare ----------
app.post('/api/fare/estimate', limit(60, 60 * 1000), wrap(async (req, res) => {
  const { pickup, drop } = req.body;
  if (!validPlace(pickup) || !validPlace(drop)) return res.status(400).json({ error: 'Choose pickup and drop' });
  const r = await routeInfo(pickup, drop);
  res.json({ distanceKm: r.km, durationMin: r.min, source: r.source, options: estimates(r.km, r.min) });
}));

// ---------- passenger rides ----------
app.post('/api/rides', requireUser, limit(15, 60 * 1000), wrap(async (req, res) => {
  const { pickup, drop, vehicleType } = req.body;
  if (!validPlace(pickup) || !validPlace(drop)) return res.status(400).json({ error: 'Choose pickup and drop' });
  if (!RATES[vehicleType]) return res.status(400).json({ error: 'Choose a vehicle type' });
  if (haversineKm(pickup, drop) < 0.2) return res.status(400).json({ error: 'Pickup and drop are too close together' });
  const existing = await Ride.findOne({ passenger: req.user._id, status: { $in: ACTIVE } });
  if (existing) return res.status(409).json({ error: 'You already have an active ride', ride: await rideView(existing) });
  const r = await routeInfo(pickup, drop);
  const ride = await Ride.create({
    passenger: req.user._id, pickup: cleanPlace(pickup), drop: cleanPlace(drop), vehicleType,
    distanceKm: r.km, durationMin: r.min, fare: fareFor(vehicleType, r.km, r.min),
  });
  res.status(201).json({ ride: await rideView(ride) });
}));
app.get('/api/rides/active', requireUser, wrap(async (req, res) => {
  const ride = await Ride.findOne({ passenger: req.user._id, status: { $in: ACTIVE } }).sort({ createdAt: -1 });
  if (ride && ride.status === 'searching' && Date.now() - ride.createdAt.getTime() > 15 * 60 * 1000) {
    ride.status = 'cancelled'; ride.cancelledBy = 'system'; ride.cancelReason = 'No captain found'; ride.times.cancelled = new Date(); await ride.save();
    return res.json({ ride: await rideView(ride), expired: true });
  }
  res.json({ ride: ride ? await rideView(ride) : null });
}));
app.get('/api/rides/history', requireUser, wrap(async (req, res) => {
  const as = req.query.as === 'captain' ? 'captain' : 'passenger';
  const rides = await Ride.find({ [as]: req.user._id }).sort({ createdAt: -1 }).limit(50);
  res.json({ rides: await Promise.all(rides.map(rideView)) });
}));
app.get('/api/rides/:id', requireUser, wrap(async (req, res) => {
  const ride = await Ride.findById(req.params.id).catch(() => null);
  if (!ride || (String(ride.passenger) !== String(req.user._id) && String(ride.captain) !== String(req.user._id))) return res.status(404).json({ error: 'Ride not found' });
  res.json({ ride: await rideView(ride) });
}));
app.post('/api/rides/:id/cancel', requireUser, wrap(async (req, res) => {
  const ride = await Ride.findById(req.params.id).catch(() => null);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });
  const isP = String(ride.passenger) === String(req.user._id), isC = ride.captain && String(ride.captain) === String(req.user._id);
  if (!isP && !isC) return res.status(403).json({ error: 'Not your ride' });
  if (!['searching', 'accepted', 'arriving'].includes(ride.status)) return res.status(400).json({ error: 'The trip has already started and can no longer be cancelled' });
  if (isC) { // captain backs out: put the ride back in the queue
    ride.status = 'searching'; ride.captain = undefined; ride.times.accepted = undefined; ride.times.arriving = undefined;
  } else {
    ride.status = 'cancelled'; ride.cancelledBy = 'passenger'; ride.cancelReason = String(req.body.reason || '').slice(0, 100); ride.times.cancelled = new Date();
  }
  await ride.save();
  res.json({ ride: await rideView(ride) });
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
app.post('/api/captain/status', requireUser, requireCaptain, (req, res, next) => (req.body.online ? requireApproved(req, res, next) : next()), wrap(async (req, res) => {
  const u = req.user;
  u.online = !!req.body.online;
  if (validPlace(req.body.location)) u.location = { lat: req.body.location.lat, lng: req.body.location.lng };
  u.lastSeen = new Date(); await u.save();
  res.json({ user: publicUser(u) });
}));
app.post('/api/captain/location', requireUser, requireCaptain, wrap(async (req, res) => {
  if (!validPlace(req.body.location)) return res.status(400).json({ error: 'bad location' });
  req.user.location = { lat: req.body.location.lat, lng: req.body.location.lng }; req.user.lastSeen = new Date();
  await req.user.save(); res.json({ ok: true });
}));
app.get('/api/captain/requests', requireUser, requireCaptain, wrap(async (req, res) => {
  const u = req.user;
  u.lastSeen = new Date(); await u.save();
  const current = await Ride.findOne({ captain: u._id, status: { $in: ['accepted', 'arriving', 'ontrip'] } });
  if (current) return res.json({ current: await rideView(current), requests: [] });
  if (!u.online || kycStatus(u) !== 'approved') return res.json({ current: null, requests: [] });
  const since = new Date(Date.now() - 15 * 60 * 1000);
  const rides = await Ride.find({ status: 'searching', vehicleType: u.vehicle.type, createdAt: { $gte: since }, passenger: { $ne: u._id } }).sort({ createdAt: 1 }).limit(30).populate('passenger');
  const here = u.location && u.location.lat != null ? u.location : null;
  const list = rides.map(r => ({
    id: r._id, pickup: r.pickup, drop: r.drop, fare: r.fare, distanceKm: r.distanceKm, durationMin: r.durationMin, vehicleType: r.vehicleType, createdAt: r.createdAt,
    passenger: r.passenger ? { name: r.passenger.name, rating: Math.round((r.passenger.rating || 5) * 10) / 10 } : null,
    awayKm: here ? +haversineKm(here, r.pickup).toFixed(1) : null,
  })).filter(x => x.awayKm == null || x.awayKm <= SEARCH_RADIUS_KM).sort((a, b) => (a.awayKm ?? 0) - (b.awayKm ?? 0));
  res.json({ current: null, requests: list });
}));
app.post('/api/captain/rides/:id/accept', requireUser, requireCaptain, requireApproved, wrap(async (req, res) => {
  const busy = await Ride.exists({ captain: req.user._id, status: { $in: ['accepted', 'arriving', 'ontrip'] } });
  if (busy) return res.status(409).json({ error: 'Please complete your current ride first' });
  const ride = await Ride.findOneAndUpdate(
    { _id: req.params.id, status: 'searching', passenger: { $ne: req.user._id } },
    { $set: { status: 'accepted', captain: req.user._id, 'times.accepted': new Date() } }, { new: true },
  ).catch(() => null);
  if (!ride) return res.status(409).json({ error: 'This ride was taken by another captain or cancelled' });
  res.json({ ride: await rideView(ride) });
}));
const NEXT = { accepted: 'arriving', arriving: 'ontrip', ontrip: 'completed' };
app.post('/api/captain/rides/:id/status', requireUser, requireCaptain, wrap(async (req, res) => {
  const ride = await Ride.findOne({ _id: req.params.id, captain: req.user._id }).catch(() => null);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });
  const to = req.body.status;
  if (NEXT[ride.status] !== to && !(ride.status === 'accepted' && to === 'ontrip')) return res.status(400).json({ error: `Cannot change status from ${ride.status} to ${to}` });
  ride.status = to; ride.times[to] = new Date(); await ride.save();
  res.json({ ride: await rideView(ride) });
}));
app.get('/api/captain/earnings', requireUser, requireCaptain, wrap(async (req, res) => {
  const PK = 5 * 3600e3; // midnight Pakistan time
  const startOfDay = new Date(Math.floor((Date.now() + PK) / 864e5) * 864e5 - PK);
  const weekAgo = new Date(Date.now() - 7 * 864e5);
  const agg = async since => {
    const r = await Ride.aggregate([{ $match: { captain: req.user._id, status: 'completed', ...(since ? { 'times.completed': { $gte: since } } : {}) } },
      { $group: { _id: null, total: { $sum: '$fare' }, trips: { $sum: 1 }, km: { $sum: '$distanceKm' } } }]);
    const x = r[0] || { total: 0, trips: 0, km: 0 };
    return { gross: x.total, commission: Math.round(x.total * 0.1), net: x.total - Math.round(x.total * 0.1), trips: x.trips, km: Math.round(x.km * 10) / 10 };
  };
  res.json({ today: await agg(startOfDay), week: await agg(weekAgo), all: await agg(null), commissionRate: 0.1, rating: Math.round((req.user.rating || 5) * 10) / 10 });
}));

// Driver monthly fee: status, how to pay, and recent payments. Informational only (does not block going online).
app.get('/api/captain/fee', requireUser, requireCaptain, wrap(async (req, res) => {
  const set = await fees.getFeeSettings();
  const pays = ((req.user.subscription && req.user.subscription.payments) || []).slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 12);
  res.json({
    fee: fees.feeStatus(req.user), monthlyFeePkr: set.monthlyFeePkr, graceDays: fees.GRACE_DAYS,
    payTo: { accountName: set.accountName, accountNumber: set.accountNumber, instructions: set.instructions },
    payments: pays.map(p => fees.paymentView(p, false)),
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
  const feesDue = await User.countDocuments({ isCaptain: true, 'kyc.status': 'approved', $or: [{ 'subscription.paidUntil': null }, { 'subscription.paidUntil': { $lte: new Date() } }] });
  res.json({ feesDue, users, captains, onlineCaptains: online, rides, completed, active, cancelled, rides24h: rides24, grossPkr: gross, commissionPkr: Math.round(gross * 0.1), kycPending });
}));
app.get('/api/admin/users', requireAdmin, wrap(async (req, res) => {
  const q = req.query.captains === '1' ? { isCaptain: true } : {};
  const users = await User.find(q).sort({ createdAt: -1 }).limit(300);
  res.json({ users: users.map(u => ({ ...publicUser(u), blocked: u.blocked, lastSeen: u.lastSeen })) });
}));

// ---------- admin: driver monthly fees (marked paid manually) ----------
const FEE_ORDER = { overdue: 0, due: 1, paid: 2 };
const feeRow = u => {
  const pays = (u.subscription && u.subscription.payments) || [];
  const last = pays.length ? pays.reduce((a, b) => (a.createdAt > b.createdAt ? a : b)) : null;
  return { ...publicUser(u), blocked: u.blocked, lastSeen: u.lastSeen, kycStatus: kycStatus(u), fee: fees.feeStatus(u), payments: pays.length, lastPayment: last ? fees.paymentView(last, true) : null };
};
app.get('/api/admin/fees/settings', requireAdmin, wrap(async (req, res) => res.json({ settings: await fees.getFeeSettings(), methods: fees.METHODS, graceDays: fees.GRACE_DAYS })));
app.put('/api/admin/fees/settings', requireAdmin, wrap(async (req, res) => {
  try { res.json({ settings: await fees.saveFeeSettings(req.body || {}) }); }
  catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); throw e; }
}));
app.get('/api/admin/fees', requireAdmin, wrap(async (req, res) => {
  const filter = ['all', 'due', 'overdue', 'paid'].includes(req.query.filter) ? req.query.filter : 'all';
  const caps = await User.find({ isCaptain: true }).limit(1000);
  const rows = caps.map(feeRow);
  const counts = { all: rows.length, paid: 0, due: 0, overdue: 0 };
  rows.forEach(r => { counts[r.fee.status]++; });
  const list = rows.filter(r => filter === 'all' || (filter === 'due' ? r.fee.status !== 'paid' : r.fee.status === filter))
    .sort((a, b) => FEE_ORDER[a.fee.status] - FEE_ORDER[b.fee.status] || (a.fee.paidUntil || 0) - (b.fee.paidUntil || 0));
  const set = await fees.getFeeSettings();
  res.json({ filter, counts, monthlyFeePkr: set.monthlyFeePkr, drivers: list });
}));
app.get('/api/admin/fees/:id', requireAdmin, wrap(async (req, res) => {
  const u = await User.findById(req.params.id).catch(() => null);
  if (!u || !u.isCaptain) return res.status(404).json({ error: 'Driver not found' });
  const pays = ((u.subscription && u.subscription.payments) || []).slice().sort((a, b) => b.createdAt - a.createdAt);
  res.json({ driver: feeRow(u), history: pays.map(p => fees.paymentView(p, true)) });
}));
app.post('/api/admin/fees/:id/pay', requireAdmin, wrap(async (req, res) => {
  const u = await User.findById(req.params.id).catch(() => null);
  if (!u || !u.isCaptain) return res.status(404).json({ error: 'Driver not found' });
  const b = req.body || {};
  const months = b.months === undefined ? 1 : Number(b.months);
  if (!Number.isInteger(months) || months < 1 || months > 12) return res.status(400).json({ error: 'Months must be 1 to 12' });
  const set = await fees.getFeeSettings();
  const amount = b.amount === undefined || b.amount === '' ? set.monthlyFeePkr * months : Math.round(Number(b.amount));
  if (!(amount >= 0 && amount <= 1000000)) return res.status(400).json({ error: 'Enter a valid amount in PKR' });
  const method = String(b.method || 'easypaisa').toLowerCase();
  if (!fees.METHODS.includes(method)) return res.status(400).json({ error: 'Choose a payment method' });
  const reference = String(b.reference || '').trim().slice(0, 60);
  if (reference && await User.exists({ 'subscription.payments.reference': reference })) return res.status(409).json({ error: 'This transaction ID (TID) is already recorded' });
  let paidAt = new Date();
  if (b.paidAt) { paidAt = fees.parsePkDate(b.paidAt) || new Date(b.paidAt); if (isNaN(paidAt)) return res.status(400).json({ error: 'Invalid payment date' }); }
  const now = Date.now();
  const prev = u.subscription && u.subscription.paidUntil ? new Date(u.subscription.paidUntil) : null;
  let start = prev && prev.getTime() > now ? prev : fees.pkDayStart(now);
  if (b.startDate) { const sd = fees.parsePkDate(b.startDate); if (!sd) return res.status(400).json({ error: 'Invalid start date' }); start = sd; }
  const end = fees.addMonthsPk(start, months);
  if (end.getTime() <= now) return res.status(400).json({ error: 'That period has already ended. Pick a later start date.' });
  if (!u.subscription) u.subscription = {};
  u.subscription.payments.push({
    amount, months, month: fees.monthLabel(start), method, reference, note: String(b.note || '').trim().slice(0, 300),
    markedBy: String(b.markedBy || 'admin').trim().slice(0, 40) || 'admin', paidAt, periodStart: start, periodEnd: end, prevPaidUntil: prev || undefined,
  });
  u.subscription.paidUntil = prev && prev > end ? prev : end;
  await u.save();
  res.json({ ok: true, driver: feeRow(u) });
}));
// Undo a mistaken entry: only the latest payment can be removed, and paidUntil goes back to what it was before it.
app.delete('/api/admin/fees/:id/payments/:pid', requireAdmin, wrap(async (req, res) => {
  const u = await User.findById(req.params.id).catch(() => null);
  if (!u || !u.isCaptain) return res.status(404).json({ error: 'Driver not found' });
  const pays = (u.subscription && u.subscription.payments) || [];
  if (!pays.length) return res.status(404).json({ error: 'Payment not found' });
  const last = pays.reduce((a, b) => (a.createdAt > b.createdAt ? a : b));
  if (String(last._id) !== String(req.params.pid)) return res.status(400).json({ error: 'Only the latest payment can be undone' });
  u.subscription.paidUntil = last.prevPaidUntil || undefined;
  pays.pull(last._id);
  await u.save();
  res.json({ ok: true, driver: feeRow(u) });
}));
const adminKycRow = u => ({
  ...publicUser(u), blocked: u.blocked, kycStatus: kycStatus(u), fullName: (u.kyc && u.kyc.fullName) || '', cnic: fmtCnic(u.kyc && u.kyc.cnic),
  reason: (u.kyc && u.kyc.reason) || '', submittedAt: u.kyc && u.kyc.submittedAt, reviewedAt: u.kyc && u.kyc.reviewedAt,
});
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
  res.json({ driver: adminKycRow(u), images: imgs.map(i => ({ kind: i.kind, size: i.size, updatedAt: i.updatedAt })) });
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
  u.kyc.status = 'approved'; u.kyc.reason = ''; u.kyc.reviewedAt = new Date(); u.isCaptain = true;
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
  const q = req.query.status ? { status: req.query.status } : {};
  const rides = await Ride.find(q).sort({ createdAt: -1 }).limit(300);
  res.json({ rides: await Promise.all(rides.map(rideView)) });
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: req.path === '/api/kyc/image' ? 'Photo is too large' : 'Request is too large' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request' });
  console.error(err);
  res.status(500).json({ error: err.message && err.message.includes('configured') ? err.message : 'Server error, please try again' });
});

module.exports = app;
