const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const connect = require('./db');
const User = require('./models/User');
const Ride = require('./models/Ride');
const Otp = require('./models/Otp');
const { sign, requireUser, requireAdmin } = require('./auth');
const { RATES, haversineKm, fareFor, routeInfo, estimates } = require('./fare');
const { OAuth2Client } = require('google-auth-library');
const APP_VERSION = require('./appVersion');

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
app.use(express.json({ limit: '100kb' }));

const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const DEMO_OTP = () => (process.env.DEMO_OTP || 'true') !== 'false';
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

function publicUser(u) {
  if (!u) return null;
  return {
    id: u._id, phone: u.phone, name: u.name, email: u.email || undefined, google: !!u.googleId, isCaptain: u.isCaptain, vehicle: u.vehicle,
    online: u.online, rating: Math.round((u.rating || 5) * 10) / 10, ratingCount: u.ratingCount || 0, createdAt: u.createdAt,
  };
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
  res.json({ ok: true, service: 'SkarduRide API v2', db, demoOtp: DEMO_OTP(), time: new Date().toISOString() });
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
  const code = DEMO_OTP() ? '123456' : String(crypto.randomInt(100000, 999999));
  await Otp.deleteMany({ phone });
  await Otp.create({ phone, code, expiresAt: new Date(Date.now() + 10 * 60 * 1000) });
  const exists = !!(await User.exists({ phone }));
  // No SMS provider on the free tier: in demo mode the code is returned so the app can show it.
  res.json({ ok: true, phone, isNewUser: !exists, demo: DEMO_OTP(), demoCode: DEMO_OTP() ? code : undefined });
}));

app.post('/api/auth/verify-otp', limit(20, 10 * 60 * 1000), wrap(async (req, res) => {
  const phone = normPhone(req.body.phone);
  const code = String(req.body.code || '').trim();
  if (!phone) return res.status(400).json({ error: 'Invalid phone number' });
  const otp = await Otp.findOne({ phone });
  if (!otp || otp.expiresAt < new Date()) return res.status(400).json({ error: 'Code expired. Please request a new code.' });
  if (otp.attempts >= 5) return res.status(429).json({ error: 'Too many wrong attempts. Please request a new code.' });
  if (otp.code !== code) { otp.attempts++; await otp.save(); return res.status(400).json({ error: 'Wrong code' }); }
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
  if (req.body.vehicle) {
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
app.post('/api/captain/status', requireUser, requireCaptain, wrap(async (req, res) => {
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
  if (!u.online) return res.json({ current: null, requests: [] });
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
app.post('/api/captain/rides/:id/accept', requireUser, requireCaptain, wrap(async (req, res) => {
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
  res.json({ users, captains, onlineCaptains: online, rides, completed, active, cancelled, rides24h: rides24, grossPkr: gross, commissionPkr: Math.round(gross * 0.1) });
}));
app.get('/api/admin/users', requireAdmin, wrap(async (req, res) => {
  const q = req.query.captains === '1' ? { isCaptain: true } : {};
  const users = await User.find(q).sort({ createdAt: -1 }).limit(300);
  res.json({ users: users.map(u => ({ ...publicUser(u), blocked: u.blocked, lastSeen: u.lastSeen })) });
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
  console.error(err);
  res.status(500).json({ error: err.message && err.message.includes('configured') ? err.message : 'Server error, please try again' });
});

module.exports = app;
