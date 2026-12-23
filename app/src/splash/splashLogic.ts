// Animated launch splash (23 Dec 2026): pure helpers, unit-tested in test/splash.test.ts.
// Story (~2.7 s, then a short fade into the app):
//   brand colour -> logo pops in with a bounce -> quick zoom into a light Skardu map where a small car drives the
//   route line -> white screen with the logo + "Skardu Ride" wordmark sliding in.
// Everything is driven by ONE Animated.Value (0..TOTAL ms) so it runs on the native driver at 60 fps.

/** Phase lengths in ms. */
export const PHASES = { pop: 600, zoom: 350, drive: 1000, reveal: 500, hold: 250 } as const;
export const FADE_OUT_MS = 250;
/** Reduced motion: static logo screen, then fade. */
export const STATIC_HOLD_MS = 700;
/** Never block the app longer than this, whatever happens (slow device, animation callback lost). */
export const MAX_SPLASH_MS = 6000;

export const T_POP_END = PHASES.pop;
export const T_ZOOM_END = T_POP_END + PHASES.zoom;
export const T_DRIVE_END = T_ZOOM_END + PHASES.drive;
export const T_REVEAL_END = T_DRIVE_END + PHASES.reveal;
export const TOTAL_MS = T_REVEAL_END + PHASES.hold;

/** The bundled map image (assets/splash/map-skardu.jpg) size in px. */
export const MAP_W = 720;
export const MAP_H = 1280;

/** Route drawn on the map image (OSRM driving route through Skardu town), as fractions of the image (x, y). */
export const ROUTE: [number, number][] = [
  [0.1876, 0.7837], [0.1846, 0.7706], [0.2196, 0.742], [0.3983, 0.7685], [0.4776, 0.763], [0.6256, 0.7466],
  [0.7613, 0.7372], [0.7558, 0.7189], [0.7629, 0.6824], [0.7558, 0.6446], [0.7478, 0.6262], [0.7209, 0.6078],
  [0.7214, 0.5709], [0.6944, 0.4688], [0.6952, 0.4643], [0.7133, 0.4571], [0.7163, 0.4495], [0.7285, 0.4412],
  [0.7532, 0.4477], [0.7725, 0.4496], [0.7783, 0.4141], [0.7961, 0.3958],
];

/** Where the map image lands on a screen with resizeMode "cover" (centred, cropped). */
export function coverRect(screenW: number, screenH: number, imgW = MAP_W, imgH = MAP_H) {
  const scale = Math.max(screenW / imgW, screenH / imgH);
  const w = imgW * scale, h = imgH * scale;
  return { x: (screenW - w) / 2, y: (screenH - h) / 2, w, h, scale };
}

/** Route points in screen px for a full-screen cover map. */
export function routeOnScreen(screenW: number, screenH: number, route: [number, number][] = ROUTE) {
  const r = coverRect(screenW, screenH);
  return route.map(([fx, fy]) => ({ x: r.x + fx * r.w, y: r.y + fy * r.h }));
}

/** Heading in degrees (0 = east / right, 90 = south / down: screen coordinates, matches RN rotate). */
export function heading(a: { x: number; y: number }, b: { x: number; y: number }) {
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}

/** Make consecutive angles continuous (350 -> 10 becomes 350 -> 370) so the car never spins the long way round. */
export function unwrapAngles(angles: number[]) {
  const out: number[] = [];
  for (const a of angles) {
    if (!out.length) { out.push(a); continue; }
    let v = a; const prev = out[out.length - 1];
    while (v - prev > 180) v -= 360;
    while (v - prev < -180) v += 360;
    out.push(v);
  }
  return out;
}

/**
 * Keyframes for Animated.interpolate over the drive phase: inputRange in ms (strictly increasing), car centre x/y and
 * rotation (deg). Points are spaced by distance, so the car moves at an even speed. Turns ease over a short window
 * (turnMs) around each corner instead of snapping.
 */
export function carKeyframes(points: { x: number; y: number }[], start = T_ZOOM_END, duration = PHASES.drive, turnMs = 60) {
  if (points.length < 2) {
    const p = points[0] || { x: 0, y: 0 };
    return { input: [start, start + duration], x: [p.x, p.x], y: [p.y, p.y], rotInput: [start, start + duration], rot: [0, 0] };
  }
  const seg: number[] = [];
  for (let i = 1; i < points.length; i++) seg.push(Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  const total = seg.reduce((s, d) => s + d, 0) || 1;
  const times = [start];
  for (const d of seg) times.push(times[times.length - 1] + (d / total) * duration);
  times[times.length - 1] = start + duration;
  const segAngles = unwrapAngles(seg.map((_, i) => heading(points[i], points[i + 1])));

  // position: one keyframe per route point
  const posIn = [...times], xs = points.map(p => p.x), ys = points.map(p => p.y);
  // rotation: hold each segment's angle, ease into the next around the corner
  const rotIn: number[] = [start], rot: number[] = [segAngles[0]];
  for (let i = 1; i < segAngles.length; i++) {
    const t = times[i];
    const half = Math.min(turnMs / 2, (times[i] - times[i - 1]) / 2, (times[i + 1] - times[i]) / 2);
    const a = t - half, b = t + half;
    if (a > rotIn[rotIn.length - 1]) { rotIn.push(a); rot.push(segAngles[i - 1]); }
    if (b > rotIn[rotIn.length - 1]) { rotIn.push(b); rot.push(segAngles[i]); }
  }
  if (start + duration > rotIn[rotIn.length - 1]) { rotIn.push(start + duration); rot.push(segAngles[segAngles.length - 1]); }
  return { input: posIn, x: xs, y: ys, rotInput: rotIn, rot };
}

/** Logo pop: scale keyframes over the pop phase (from nothing, overshoot, settle). */
export const POP_INPUT = [0, 120, 330, 450, 540, T_POP_END];
export const POP_SCALE = [0, 0, 1.18, 0.94, 1.03, 1];

/** True when the splash should play: first JS start of this process only (warm start / remount = skip). */
let played = false;
export function shouldPlaySplash() { if (played) return false; played = true; return true; }
/** test hook */
export function _resetSplashForTest() { played = false; }

/** Display names (Android label / launcher name). Package names, slugs and URLs never change. */
export const DISPLAY_NAME = { customer: 'Skardu Ride', captain: 'Skardu Ride Captain' } as const;
