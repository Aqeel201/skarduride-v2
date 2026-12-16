// v2.3 Phase 3: live captain tracking (pure functions, no database, unit-tested in test/unit.js).
// - cleanFix(): validate a GPS fix sent by the Captain app (POST body or poll query string).
// - applyFix(): write it onto the captain (heading computed from movement when the phone gives none).
// - tracking(): what the rider sees for an active ride: which point the captain is heading to, distance, ETA.
// - nearbyCars(): approximate, anonymous car positions for the rider's home map (no ids, names or exact spots).

const R = 6371;
const rad = x => (x * Math.PI) / 180;
function haversineKm(a, b) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
/** Compass bearing a -> b in degrees (0 = north, 90 = east). */
function bearing(a, b) {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const num = v => (v === undefined || v === null || v === '' ? NaN : Number(v));
/**
 * A GPS fix from either `{ location: { lat, lng, heading?, speed?, accuracy? } }` (POST) or
 * `?lat=&lng=&hd=&sp=&acc=` (poll query). Returns null when there is no valid position.
 * speed is m/s (expo-location), heading degrees; negative / NaN extras are dropped.
 */
function cleanFix(src) {
  if (!src) return null;
  const lat = num(src.lat), lng = num(src.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null; // "null island": a GPS that has no fix yet
  const fix = { lat: +lat.toFixed(6), lng: +lng.toFixed(6) };
  const hd = num(src.heading ?? src.hd), sp = num(src.speed ?? src.sp), acc = num(src.accuracy ?? src.acc);
  if (Number.isFinite(hd) && hd >= 0) fix.heading = Math.round(hd % 360);
  if (Number.isFinite(sp) && sp >= 0 && sp < 90) fix.speed = +sp.toFixed(1);
  if (Number.isFinite(acc) && acc >= 0) fix.accuracy = Math.round(Math.min(acc, 5000));
  return fix;
}

const MIN_MOVE_FOR_HEADING_KM = 0.005; // 5 m: below this GPS jitter would spin the car icon
/** Writes the fix onto a captain document (mongoose doc or plain object). Returns the heading used. */
function applyFix(user, fix, now = new Date()) {
  const prev = user.location && user.location.lat != null ? user.location : null;
  let heading = fix.heading;
  // Phones report heading only while moving (and some never do): derive it from the last position instead.
  if (heading == null && prev && haversineKm(prev, fix) >= MIN_MOVE_FOR_HEADING_KM) heading = Math.round(bearing(prev, fix));
  if (heading == null && user.live && user.live.heading != null) heading = user.live.heading; // standing still: keep facing the same way
  user.location = { lat: fix.lat, lng: fix.lng };
  user.live = { heading: heading == null ? undefined : heading, speed: fix.speed, accuracy: fix.accuracy, at: now };
  return heading;
}

// ETA without a routing call (the apps refine it with the OSRM route they already draw).
const ROAD_FACTOR = 1.35;  // Skardu roads wind: straight line x 1.35 ~ road distance (checked against OSRM in tests)
const CITY_KMH = 22;       // average town speed incl. stops
function roadKm(a, b) { return haversineKm(a, b) * ROAD_FACTOR; }
function etaMin(km, kmh = CITY_KMH) {
  if (typeof km !== "number" || !(km >= 0)) return null;
  return Math.max(1, Math.round((km / kmh) * 60));
}

const STALE_MS = 60 * 1000; // no fix for a minute: the rider sees "last seen" rather than a confident ETA
/** Live tracking block for an active ride, or undefined. captain = { location, live }. */
function tracking(ride, captain, now = Date.now()) {
  if (!ride || !captain || !captain.location || captain.location.lat == null) return undefined;
  const st = ride.status;
  if (st !== 'accepted' && st !== 'arriving' && st !== 'ontrip') return undefined;
  const target = st === 'ontrip' ? 'drop' : 'pickup';
  const to = ride[target];
  const km = roadKm(captain.location, to);
  const at = captain.live && captain.live.at ? new Date(captain.live.at).getTime() : null;
  return {
    target,
    distanceKm: +km.toFixed(2),
    etaMin: st === 'arriving' && km < 0.15 ? 0 : etaMin(km), // at the pickup already
    heading: captain.live && captain.live.heading != null ? captain.live.heading : undefined,
    updatedAt: at ? new Date(at).toISOString() : undefined,
    stale: at ? now - at > STALE_MS : true,
  };
}

// ---- nearby cars on the rider's home map ----
const NEARBY = { radiusKm: 6, max: 10, freshMs: 2 * 60 * 1000, cell: 0.0015 }; // cell ~ 165 m N-S, ~135 m E-W in Skardu
/** Snap to a grid so the exact position (or home) of a captain is never revealed. */
function fuzz(p, cell = NEARBY.cell) {
  const s = v => +((Math.round(v / cell) * cell).toFixed(5));
  return { lat: s(p.lat), lng: s(p.lng) };
}
/**
 * captains: [{ location, live, vehicle, lastSeen }] (already filtered to online + approved + not busy).
 * Returns { cars: [{ lat, lng, heading, type }], nearestEtaMin } - anonymous, rounded, capped.
 */
function nearbyCars(captains, at, { type, now = Date.now(), ...o } = {}) {
  const opt = { ...NEARBY, ...o };
  const seen = new Set();
  const list = [];
  for (const c of captains || []) {
    if (!c || !c.location || c.location.lat == null) continue;
    if (!c.lastSeen || now - new Date(c.lastSeen).getTime() > opt.freshMs) continue;
    const vt = (c.vehicle && c.vehicle.type) || 'car';
    if (type && vt !== type) continue;
    const km = haversineKm(at, c.location);
    if (km > opt.radiusKm) continue;
    const f = fuzz(c.location, opt.cell);
    const key = `${f.lat},${f.lng},${vt}`;
    if (seen.has(key)) continue; // two captains in one cell show as one car
    seen.add(key);
    const hd = c.live && c.live.heading != null ? Math.round(c.live.heading / 45) * 45 % 360 : 0;
    list.push({ ...f, heading: hd, type: vt, km });
  }
  list.sort((a, b) => a.km - b.km);
  const cars = list.slice(0, opt.max);
  return {
    cars: cars.map(({ km, ...c }) => c), // eslint-disable-line no-unused-vars
    nearestEtaMin: cars.length ? etaMin(cars[0].km * ROAD_FACTOR) : null,
  };
}

module.exports = { haversineKm, bearing, cleanFix, applyFix, roadKm, etaMin, tracking, fuzz, nearbyCars, NEARBY, STALE_MS, ROAD_FACTOR, CITY_KMH };
