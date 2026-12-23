// 23 Dec 2026: animated launch splash (src/splash) + display-name rename to "Skardu Ride" / "Skardu Ride Captain".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import {
  DISPLAY_NAME, FADE_OUT_MS, MAP_H, MAP_W, MAX_SPLASH_MS, PHASES, POP_INPUT, POP_SCALE, ROUTE, T_DRIVE_END, T_REVEAL_END, T_ZOOM_END, TOTAL_MS,
  _resetSplashForTest, carKeyframes, coverRect, heading, routeOnScreen, shouldPlaySplash, unwrapAngles,
} from '../src/splash/splashLogic.ts';
const require = createRequire(import.meta.url);
const base = require('../app.json').expo;
function cfg(env: Record<string, string | undefined>) {
  const keep = { STORE: process.env.STORE, APP_VARIANT: process.env.APP_VARIANT };
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  delete require.cache[require.resolve('../app.config.js')];
  try { return require('../app.config.js')({ config: JSON.parse(JSON.stringify(base)) }); }
  finally { for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}
const inc = (a: number[]) => a.every((v, i) => i === 0 || v > a[i - 1]);

test('timeline: 2.5-3 s total (with the fade), phases in order', () => {
  assert.ok(TOTAL_MS + FADE_OUT_MS >= 2500 && TOTAL_MS + FADE_OUT_MS <= 3000, String(TOTAL_MS + FADE_OUT_MS));
  assert.equal(TOTAL_MS, PHASES.pop + PHASES.zoom + PHASES.drive + PHASES.reveal + PHASES.hold);
  assert.ok(T_ZOOM_END < T_DRIVE_END && T_DRIVE_END < T_REVEAL_END && T_REVEAL_END < TOTAL_MS);
  assert.ok(MAX_SPLASH_MS > TOTAL_MS + FADE_OUT_MS, 'safety cap above the normal length');
});
test('logo pop: from nothing, overshoots, settles at 1', () => {
  assert.ok(inc(POP_INPUT)); assert.equal(POP_INPUT.length, POP_SCALE.length);
  assert.equal(POP_SCALE[0], 0); assert.equal(POP_SCALE[POP_SCALE.length - 1], 1);
  assert.ok(Math.max(...POP_SCALE) > 1.05, 'bounce overshoot');
  assert.equal(POP_INPUT[POP_INPUT.length - 1], PHASES.pop);
});
test('cover mapping: image fills the screen, centred', () => {
  const r = coverRect(1080, 2400);
  assert.ok(r.w >= 1080 - 1e-6 && r.h >= 2400 - 1e-6);
  assert.ok(Math.abs(r.x + r.w / 2 - 540) < 1e-6 && Math.abs(r.y + r.h / 2 - 1200) < 1e-6);
  const same = coverRect(MAP_W, MAP_H); assert.equal(same.scale, 1); assert.equal(same.x, 0); assert.equal(same.y, 0);
});
test('route stays on screen on tall and short phones', () => {
  for (const [w, h] of [[360, 800], [412, 915], [393, 852], [360, 640], [800, 1280]]) {
    for (const p of routeOnScreen(w, h)) assert.ok(p.x > 0 && p.x < w && p.y > 0 && p.y < h, `${w}x${h} ${p.x},${p.y}`);
  }
  assert.ok(ROUTE.length >= 8);
});
test('heading + unwrap: never spins the long way round', () => {
  assert.equal(heading({ x: 0, y: 0 }, { x: 1, y: 0 }), 0);
  assert.equal(heading({ x: 0, y: 0 }, { x: 0, y: 1 }), 90);
  assert.deepEqual(unwrapAngles([170, -170]), [170, 190]);
  assert.deepEqual(unwrapAngles([-170, 170]), [-170, -190]);
  const u = unwrapAngles([10, 100, -160, 30]);
  for (let i = 1; i < u.length; i++) assert.ok(Math.abs(u[i] - u[i - 1]) <= 180);
});
test('car keyframes: increasing inputs inside the drive phase, start/end at the route ends, even speed', () => {
  const pts = routeOnScreen(412, 915);
  const k = carKeyframes(pts);
  assert.ok(inc(k.input) && inc(k.rotInput), 'interpolate needs strictly increasing inputRange');
  assert.equal(k.input[0], T_ZOOM_END); assert.equal(k.input[k.input.length - 1], T_DRIVE_END);
  assert.equal(k.rotInput[0], T_ZOOM_END); assert.equal(k.rotInput[k.rotInput.length - 1], T_DRIVE_END);
  assert.equal(k.x.length, k.input.length); assert.equal(k.rot.length, k.rotInput.length);
  assert.equal(k.x[0], pts[0].x); assert.equal(k.y[k.y.length - 1], pts[pts.length - 1].y);
  // even speed: px per ms roughly constant across segments
  const speeds = k.input.slice(1).map((t, i) => Math.hypot(k.x[i + 1] - k.x[i], k.y[i + 1] - k.y[i]) / (t - k.input[i]));
  const s0 = speeds[0]; for (const s of speeds) assert.ok(Math.abs(s - s0) / s0 < 1e-6);
  for (let i = 1; i < k.rot.length; i++) assert.ok(Math.abs(k.rot[i] - k.rot[i - 1]) <= 180);
  const one = carKeyframes([{ x: 5, y: 6 }]); assert.ok(inc(one.input) && inc(one.rotInput));
});
test('plays once per cold start (warm start / remount skips it)', () => {
  _resetSplashForTest();
  assert.equal(shouldPlaySplash(), true);
  assert.equal(shouldPlaySplash(), false);
});
test('display names: "Skardu Ride" / "Skardu Ride Captain" on GitHub and Amazon builds; packages, slugs, schemes unchanged', () => {
  const rider = cfg({ STORE: undefined, APP_VARIANT: undefined }), cap = cfg({ STORE: undefined, APP_VARIANT: 'captain' });
  const rAz = cfg({ STORE: 'amazon', APP_VARIANT: undefined }), cAz = cfg({ STORE: 'amazon', APP_VARIANT: 'captain' });
  for (const c of [rider, rAz]) { assert.equal(c.name, DISPLAY_NAME.customer); assert.equal(c.android.package, 'com.skarduride.app'); assert.equal(c.slug, 'skarduride'); assert.equal(c.scheme, 'skarduride'); assert.equal(c.web.name, 'Skardu Ride'); }
  for (const c of [cap, cAz]) { assert.equal(c.name, DISPLAY_NAME.captain); assert.equal(c.android.package, 'com.skarduride.captain'); assert.equal(c.slug, 'skarduride-captain'); assert.equal(c.scheme, 'skarduride-captain'); }
  assert.equal(base.name, 'Skardu Ride');
  assert.equal(rider.version, '2.3.12'); assert.equal(rider.android.versionCode, 30);
  assert.equal(cap.version, '1.1.13'); assert.equal(cap.android.versionCode, 17);
});
test('native splash = brand colour only (light + dark), so the JS splash takes over without a flash', () => {
  for (const [v, bg] of [[undefined, '#0E7C66'], ['captain', '#0B1F1A']] as const) {
    const c = cfg({ STORE: undefined, APP_VARIANT: v });
    const sp = c.plugins.find((p: any) => Array.isArray(p) && p[0] === 'expo-splash-screen')[1];
    assert.equal(sp.backgroundColor, bg); assert.equal(sp.dark.backgroundColor, bg);
    assert.match(sp.image, /splash\/blank\.png$/);
  }
  const comp = fs.readFileSync(new URL('../src/splash/AnimatedSplash.tsx', import.meta.url), 'utf8');
  assert.ok(comp.includes("'#0E7C66'") && comp.includes("'#0B1F1A'"), 'JS splash starts on the same brand colours');
  assert.ok(comp.includes('isReduceMotionEnabled'), 'reduced motion -> static logo');
  assert.ok(comp.includes('OpenStreetMap contributors'), 'OSM attribution on the map');
  assert.ok(!/google/i.test(comp), 'no Google Maps');
  for (const f of ['../assets/splash/map-skardu.jpg', '../assets/splash/car.png', '../assets/splash/blank.png']) assert.ok(fs.existsSync(new URL(f, import.meta.url)), f);
});
test('wiring: App shows the splash over the booting app and hides the native splash on its first frame', () => {
  const app = fs.readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('shouldPlaySplash()') && app.includes('<AnimatedSplash') && app.includes('ready={!booting}'));
  assert.ok(/onShown=\{\(\) => SplashScreen\.hideAsync/.test(app));
  const variant = fs.readFileSync(new URL('../src/variant.ts', import.meta.url), 'utf8');
  assert.ok(variant.includes("'Skardu Ride Captain' : 'Skardu Ride'"));
  const auth = fs.readFileSync(new URL('../src/screens/AuthScreen.tsx', import.meta.url), 'utf8');
  assert.ok(auth.includes('Skardu <Text'), 'login wordmark has the space');
});
