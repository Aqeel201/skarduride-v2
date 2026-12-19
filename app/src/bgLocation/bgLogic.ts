// 19 Dec 2026 (Captain 1.1.7): Captain stays visible while the app is in the background or swiped away.
// Pure rules (no React Native imports) so node --test can check them; the native side is backgroundLocation.ts.
//
// While the captain is Online an Android foreground service ("SkarduRide Captain: Aap online hain") keeps getting GPS
// fixes from expo-location and posts them to POST /api/captain/location { location, bg: true }. The server keeps him
// on the riders' map while the last fix is < 2 min old, sends ride requests by push, and answers online:false once he
// is Offline (switched off elsewhere, blocked, auto-offline) so the service stops itself.

export const BG_TASK = 'skarduride-captain-location';
export type BgMode = 'online' | 'ride';

/**
 * How often the service wakes up. Online + idle: every ~15 s. On a ride (e.g. captain navigating in Google Maps): ~5 s.
 * distanceInterval must stay 0: with a minimum distance Android sends nothing while the captain is parked, and a parked
 * captain waiting for a ride is exactly who must stay on the map (the server hides captains silent for 2 min).
 */
export const BG_OPTIONS: Record<BgMode, { timeInterval: number; distanceInterval: number; minSendMs: number; high: boolean }> = {
  online: { timeInterval: 15000, distanceInterval: 0, minSendMs: 12000, high: false },
  ride: { timeInterval: 5000, distanceInterval: 0, minSendMs: 4000, high: true },
};
/** Server-side freshness: a captain silent longer than this is hidden from the riders' map (backend tracking.NEARBY.freshMs). */
export const SERVER_FRESH_MS = 2 * 60 * 1000;

/** Which background mode the Captain app needs now (null = service off). */
export function bgMode(s: { captainApp: boolean; approved: boolean; online: boolean; onRide: boolean }): BgMode | null {
  if (!s.captainApp || !s.approved) return null;
  if (s.onRide) return 'ride';
  return s.online ? 'online' : null;
}

export type BgLoc = { timestamp: number; coords: { latitude: number; longitude: number; heading?: number | null; speed?: number | null; accuracy?: number | null } };

/** Android can hand the task a batch of fixes: only the newest one matters. */
export function pickLatest<T extends { timestamp: number }>(locs: T[] | null | undefined): T | null {
  if (!locs || !locs.length) return null;
  return locs.reduce((a, b) => ((b.timestamp || 0) >= (a.timestamp || 0) ? b : a));
}

/** Body for POST /captain/location (same shape as the foreground fix; heading only while moving). */
export function heartbeatBody(l: BgLoc) {
  const c = l.coords;
  const moving = (c.speed ?? 0) > 0.8;
  const location: { lat: number; lng: number; heading?: number; speed?: number; accuracy?: number } = { lat: c.latitude, lng: c.longitude };
  if (moving && c.heading != null && c.heading >= 0) location.heading = Math.round(c.heading);
  if (c.speed != null && c.speed >= 0) location.speed = +c.speed.toFixed(1);
  if (c.accuracy != null && c.accuracy >= 0) location.accuracy = Math.round(c.accuracy);
  return { location, bg: true as const };
}

/** Throttle: the OS may deliver fixes faster than asked (other apps using GPS); never post more often than minSendMs. */
export function shouldSend(lastSentAt: number | null, now: number, mode: BgMode = 'online'): boolean {
  if (lastSentAt == null) return true;
  return now - lastSentAt >= BG_OPTIONS[mode].minSendMs;
}

/**
 * What the service does after a heartbeat. stop = the captain is not Online any more (server says online:false),
 * signed out (401) or not a captain (403). Network errors / 5xx keep going (mountain roads lose data all the time).
 */
export function afterReply(status: number, body: any): 'keep' | 'stop' {
  if (status === 401 || status === 403) return 'stop';
  if (status >= 200 && status < 300 && body && body.online === false) return 'stop';
  return 'keep';
}

export type PermState = 'granted' | 'denied' | 'undetermined';
/** Permission step before starting: background location needs "Allow all the time" on Android 10+. */
export function permissionStep(fg: PermState, bg: PermState, canAskBg = true): 'ok' | 'ask-fg' | 'ask-bg' | 'settings' {
  if (fg !== 'granted') return 'ask-fg';
  if (bg === 'granted') return 'ok';
  return canAskBg ? 'ask-bg' : 'settings';
}

/** Battery tip: only when Android says we are optimised, and at most once a week. */
export const BATTERY_ASK_EVERY_MS = 7 * 864e5;
export function shouldAskBattery(ignoring: boolean | null, lastAskedAt: number | null, now: number): boolean {
  if (ignoring !== false) return false; // already allowed, or this build can't tell
  return lastAskedAt == null || now - lastAskedAt >= BATTERY_ASK_EVERY_MS;
}

/** The requests poll says the server switched us Offline; ignore it for a few seconds after the captain's own toggle. */
export const TOGGLE_GRACE_MS = 6000;
export function serverSaysOffline(reply: { online?: boolean } | null | undefined, localOnline: boolean, toggledAt: number, now: number): boolean {
  return !!reply && reply.online === false && localOnline && now - toggledAt > TOGGLE_GRACE_MS;
}
