// Live-tracking geometry (pure, no React Native imports, so it runs in plain `node --test`).
// Used by the screens for the live ETA / distance and the "re-route?" decision. The map page (mapHtml.ts) runs the
// same projection math in plain JS (TRACK_JS below) to shrink the route line under the moving car every frame;
// test/track.test.ts checks both give the same answer.

export type Pt = { lat: number; lng: number };
export type Line = [number, number][]; // [lng, lat] like GeoJSON / OSRM

const R = 6371;
const rad = (x: number) => (x * Math.PI) / 180;
export function haversineKm(a: Pt, b: Pt): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export function bearing(a: Pt, b: Pt): number {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
/** Shortest turn from a to b in degrees (-180..180], so a car turning 350 -> 10 rotates 20 deg, not 340. */
export function angleDelta(a: number, b: number): number {
  let d = ((b - a) % 360 + 540) % 360 - 180;
  if (d === -180) d = 180;
  return d;
}

export type Progress = {
  index: number;        // segment the car is on (route[index] -> route[index + 1])
  point: [number, number]; // car snapped onto the route [lng, lat]
  offRouteM: number;    // how far the car is from the route line
  remainingKm: number;  // along the route from the snapped point to the end
};

/** Snap a position onto a route line (local flat projection, fine for a town). */
export function progressOnRoute(route: Line, p: Pt): Progress | null {
  if (!route || route.length < 2) return null;
  const kx = Math.cos(rad(p.lat)) * 111.32, ky = 110.574; // km per degree
  let best = { i: 0, t: 0, d: Infinity };
  for (let i = 0; i < route.length - 1; i++) {
    const ax = route[i][0] * kx, ay = route[i][1] * ky, bx = route[i + 1][0] * kx, by = route[i + 1][1] * ky;
    const px = p.lng * kx, py = p.lat * ky;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
    const qx = ax + t * dx, qy = ay + t * dy;
    const d = (px - qx) ** 2 + (py - qy) ** 2;
    if (d < best.d) best = { i, t, d };
  }
  const a = route[best.i], b = route[best.i + 1];
  const point: [number, number] = [a[0] + (b[0] - a[0]) * best.t, a[1] + (b[1] - a[1]) * best.t];
  let rem = haversineKm({ lng: point[0], lat: point[1] }, { lng: b[0], lat: b[1] });
  for (let i = best.i + 1; i < route.length - 1; i++) rem += haversineKm({ lng: route[i][0], lat: route[i][1] }, { lng: route[i + 1][0], lat: route[i + 1][1] });
  return { index: best.i, point, offRouteM: Math.sqrt(best.d) * 1000, remainingKm: rem };
}

/** The part of the route still ahead of the car (starts at the car's snapped position). */
export function trimRoute(route: Line, p: Pt): Line {
  const pr = progressOnRoute(route, p);
  if (!pr) return route;
  return [pr.point, ...route.slice(pr.index + 1)];
}

export function lineKm(route: Line): number {
  let s = 0;
  for (let i = 0; i < route.length - 1; i++) s += haversineKm({ lng: route[i][0], lat: route[i][1] }, { lng: route[i + 1][0], lat: route[i + 1][1] });
  return s;
}

const MIN_KMH = 12, MAX_KMH = 45, DEFAULT_KMH = 22;
/** Minutes for the remaining distance at the route's own average speed (OSRM), clamped to sane town speeds. */
export function etaMinutes(remainingKm: number, route?: { distanceKm: number; durationMin: number } | null): number {
  let kmh = DEFAULT_KMH;
  if (route && route.durationMin > 0 && route.distanceKm > 0) kmh = (route.distanceKm / route.durationMin) * 60;
  kmh = Math.max(MIN_KMH, Math.min(MAX_KMH, kmh));
  return Math.max(remainingKm < 0.08 ? 0 : 1, Math.round((remainingKm / kmh) * 60));
}

/** Fetch a new route when the car left the line, but never more than once per minGapMs (free OSRM server). */
export const REROUTE = { offRouteM: 120, minGapMs: 20000 };
export function shouldReroute(pr: Progress | null, lastFetchAt: number, now: number, o = REROUTE): boolean {
  if (now - lastFetchAt < o.minGapMs) return false;
  return !pr || pr.offRouteM > o.offRouteM;
}

/** How long the car glides between two GPS updates: the gap between polls, within limits. */
export function glideMs(gapMs: number): number {
  return Math.max(600, Math.min(4000, gapMs || 2500));
}

/** Same projection, as plain ES5 for the map WebView (kept in sync by test/track.test.ts). */
export const TRACK_JS = `
function trProgress(route, p) {
  if (!route || route.length < 2) return null;
  var r = Math.PI / 180, kx = Math.cos(p.lat * r) * 111.32, ky = 110.574, best = { i: 0, t: 0, d: Infinity };
  for (var i = 0; i < route.length - 1; i++) {
    var ax = route[i][0] * kx, ay = route[i][1] * ky, bx = route[i + 1][0] * kx, by = route[i + 1][1] * ky, px = p.lng * kx, py = p.lat * ky;
    var dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    var t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
    var qx = ax + t * dx, qy = ay + t * dy, d = (px - qx) * (px - qx) + (py - qy) * (py - qy);
    if (d < best.d) best = { i: i, t: t, d: d };
  }
  var a = route[best.i], b = route[best.i + 1];
  return { index: best.i, point: [a[0] + (b[0] - a[0]) * best.t, a[1] + (b[1] - a[1]) * best.t], offRouteM: Math.sqrt(best.d) * 1000 };
}
function trTrim(route, p) { var pr = trProgress(route, p); return pr ? [pr.point].concat(route.slice(pr.index + 1)) : route; }
function trBearing(a, b) {
  var r = Math.PI / 180, y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
  var x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
function trDelta(a, b) { var d = ((b - a) % 360 + 540) % 360 - 180; return d === -180 ? 180 : d; }
`;
