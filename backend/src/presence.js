// 19 Dec 2026: Captain presence with background location (Captain 1.1.7+).
// The Captain app now keeps sending its GPS fix from an Android foreground service ("SkarduRide Captain: Aap online
// hain") while the app is in the background or swiped away: POST /api/captain/location { location, bg: true }.
// Pure functions only (no database), unit-tested in test/unit.js.
//
//   fresh      last contact < 2 min        -> car on the rider's map, counted for surge (tracking.NEARBY.freshMs)
//   reachable  last contact < 8 h          -> still gets "New ride request" pushes (push.PUSH_ONLINE_WINDOW_MS)
//   stale      see staleReason()           -> the server switches the captain Offline (and tells him by push)
//
// Older Captain apps (no background service) stop sending as soon as they leave the screen, so for them only the long
// push window applies: going Offline after 8 h of silence, exactly as before this change. A captain whose LAST contact
// was a background heartbeat (live.bg) had the service running; if that goes quiet for an hour the phone is off, out
// of data or the app was force-stopped, so he is switched Offline then instead of looking available for 8 h.
const FRESH_MS = 2 * 60 * 1000;
const BG_SILENT_MS = 60 * 60 * 1000;   // background service stopped talking for 1 h
const SILENT_MS = 8 * 3600e3;          // anyone: 8 h without any contact (= push window)

const ms = d => (d ? new Date(d).getTime() : NaN);

/** How long since we last heard from this captain (Infinity when never). */
function ageMs(c, now = Date.now()) {
  const t = ms(c && c.lastSeen);
  return Number.isFinite(t) ? Math.max(0, now - t) : Infinity;
}

/** Why an online captain should now be switched Offline, or null while he is still fine. */
function staleReason(c, now = Date.now(), o = {}) {
  if (!c || !c.online) return null;
  const age = ageMs(c, now);
  if (age > (o.silentMs || SILENT_MS)) return 'silent';
  if (c.live && c.live.bg && age > (o.bgSilentMs || BG_SILENT_MS)) return 'bg_silent';
  return null;
}

/** MongoDB filter for the same rule (used by the sweep). */
function staleFilter(now = Date.now(), o = {}) {
  const silent = new Date(now - (o.silentMs || SILENT_MS));
  const bgSilent = new Date(now - (o.bgSilentMs || BG_SILENT_MS));
  return { isCaptain: true, online: true, $or: [
    { lastSeen: { $lt: silent } }, { lastSeen: null },
    { 'live.bg': true, lastSeen: { $lt: bgSilent } },
  ] };
}

/** Admin / debug view: 'live' (app open or background service sending), 'quiet' (only push reaches him), 'offline'. */
function presence(c, now = Date.now()) {
  if (!c || !c.online) return { state: 'offline' };
  const age = ageMs(c, now);
  if (staleReason(c, now)) return { state: 'offline', stale: true, ageMs: age };
  return { state: age <= FRESH_MS ? 'live' : 'quiet', bg: !!(c.live && c.live.bg), ageMs: age };
}

/**
 * Should the Captain app's background service keep running? Sent back on every heartbeat so the service stops
 * itself when the captain went Offline elsewhere (other phone, admin block, KYC revoked, auto-offline).
 */
function keepSending(u, kycStatus) {
  return !!(u && u.isCaptain && u.online && !u.blocked && !u.deletedAt && kycStatus === 'approved');
}

module.exports = { FRESH_MS, BG_SILENT_MS, SILENT_MS, ageMs, staleReason, staleFilter, presence, keepSending };
