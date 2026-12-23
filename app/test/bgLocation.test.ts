// Captain 1.1.7 (19 Dec 2026): stay online with the app closed - background location rules + wiring. node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterReply, BG_OPTIONS, bgMode, heartbeatBody, permissionStep, pickLatest, serverSaysOffline, SERVER_FRESH_MS, shouldAskBattery, shouldSend, BATTERY_ASK_EVERY_MS, TOGGLE_GRACE_MS } from '../src/bgLocation/bgLogic.ts';

const src = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('mode: only an approved captain in the Captain app; ride beats online; offline = off', () => {
  const base = { captainApp: true, approved: true, online: true, onRide: false };
  assert.equal(bgMode(base), 'online');
  assert.equal(bgMode({ ...base, onRide: true }), 'ride');
  assert.equal(bgMode({ ...base, online: false }), null);
  assert.equal(bgMode({ ...base, online: false, onRide: true }), 'ride', 'a ride in progress keeps tracking');
  assert.equal(bgMode({ ...base, captainApp: false }), null, 'rider app never');
  assert.equal(bgMode({ ...base, approved: false }), null);
});

test('heartbeat cadence keeps a parked captain fresh on the server (no minimum distance)', () => {
  for (const m of ['online', 'ride'] as const) {
    assert.equal(BG_OPTIONS[m].distanceInterval, 0, `${m}: distanceInterval 0, else a parked captain sends nothing`);
    assert.ok(BG_OPTIONS[m].timeInterval * 4 <= SERVER_FRESH_MS, `${m}: at least 4 fixes per 2-min freshness window`);
    assert.ok(BG_OPTIONS[m].minSendMs < BG_OPTIONS[m].timeInterval);
  }
  assert.ok(BG_OPTIONS.ride.timeInterval < BG_OPTIONS.online.timeInterval);
});

test('throttle: never faster than minSendMs, first fix always sent', () => {
  assert.equal(shouldSend(null, 1000), true);
  assert.equal(shouldSend(0, 11999, 'online'), false);
  assert.equal(shouldSend(0, 12000, 'online'), true);
  assert.equal(shouldSend(0, 4000, 'ride'), true);
});

test('batch of fixes: newest wins; body = lat/lng/speed/accuracy, heading only while moving, bg flag', () => {
  const mk = (t: number, lat: number, speed = 0, heading = 90) => ({ timestamp: t, coords: { latitude: lat, longitude: 75.63, speed, heading, accuracy: 11.6 } });
  assert.equal(pickLatest([mk(1, 35.1), mk(3, 35.3), mk(2, 35.2)])!.coords.latitude, 35.3);
  assert.equal(pickLatest([]), null);
  assert.equal(pickLatest(undefined), null);
  const still = heartbeatBody(mk(1, 35.3, 0));
  assert.deepEqual(still, { location: { lat: 35.3, lng: 75.63, speed: 0, accuracy: 12 }, bg: true });
  const moving = heartbeatBody(mk(1, 35.3, 6.24, 181.7));
  assert.equal(moving.location.heading, 182); assert.equal(moving.location.speed, 6.2);
});

test('server reply: stop on online:false / 401 / 403; keep on network trouble', () => {
  assert.equal(afterReply(200, { ok: true, online: true }), 'keep');
  assert.equal(afterReply(200, { ok: true }), 'keep', 'older server without the field');
  assert.equal(afterReply(200, { ok: true, online: false }), 'stop');
  assert.equal(afterReply(401, {}), 'stop');
  assert.equal(afterReply(403, { error: 'Please register as a captain first' }), 'stop');
  assert.equal(afterReply(500, {}), 'keep');
  assert.equal(afterReply(0, null), 'keep');
  assert.equal(afterReply(400, { error: 'bad location' }), 'keep');
});

test('permission steps: foreground first, then "All the time", settings when Android stops asking', () => {
  assert.equal(permissionStep('undetermined', 'undetermined'), 'ask-fg');
  assert.equal(permissionStep('granted', 'undetermined'), 'ask-bg');
  assert.equal(permissionStep('granted', 'denied', false), 'settings');
  assert.equal(permissionStep('granted', 'granted'), 'ok');
});

test('battery tip: only when optimised, at most weekly, never on builds that cannot tell', () => {
  assert.equal(shouldAskBattery(false, null, 1e12), true);
  assert.equal(shouldAskBattery(false, 1e12, 1e12 + 1000), false);
  assert.equal(shouldAskBattery(false, 1e12, 1e12 + BATTERY_ASK_EVERY_MS), true);
  assert.equal(shouldAskBattery(true, null, 1e12), false);
  assert.equal(shouldAskBattery(null, null, 1e12), false);
});

test('UI follows the server switching us Offline, but not right after the captain\'s own toggle', () => {
  assert.equal(serverSaysOffline({ online: false }, true, 0, 100000), true);
  assert.equal(serverSaysOffline({ online: false }, true, 100000 - TOGGLE_GRACE_MS + 1, 100000), false);
  assert.equal(serverSaysOffline({}, true, 0, 100000), false, 'field missing (old server / online)');
  assert.equal(serverSaysOffline({ online: false }, false, 0, 100000), false);
});

test('config: background location + foreground service + battery permission in the Captain app only; version bumped', () => {
  const require = createRequire(import.meta.url);
  const base = JSON.parse(src('app.json')).expo;
  const mk = require('../app.config.js');
  const run = (variant?: string) => {
    const prev = process.env.APP_VARIANT;
    if (variant) process.env.APP_VARIANT = variant; else delete process.env.APP_VARIANT;
    try { return mk({ config: structuredClone(base) }); } finally { if (prev === undefined) delete process.env.APP_VARIANT; else process.env.APP_VARIANT = prev; }
  };
  const cap = run('captain'), rider = run();
  const loc = (c: any) => c.plugins.find((p: any) => Array.isArray(p) && p[0] === 'expo-location')[1];
  assert.equal(loc(cap).isAndroidBackgroundLocationEnabled, true);
  assert.equal(loc(cap).isAndroidForegroundServiceEnabled, true);
  assert.ok(!loc(rider).isAndroidBackgroundLocationEnabled && !loc(rider).isAndroidForegroundServiceEnabled, 'rider app: foreground location only');
  assert.ok(cap.android.permissions.includes('REQUEST_IGNORE_BATTERY_OPTIMIZATIONS'));
  assert.ok(!rider.android.permissions.includes('REQUEST_IGNORE_BATTERY_OPTIMIZATIONS'));
  assert.equal(cap.version, '1.1.12'); assert.equal(cap.android.versionCode, 15); // 1.1.7 (vc9) introduced it, later releases keep it
  assert.equal(rider.version, '2.3.11');
});

test('wiring: task defined at startup, stopped on sign-out, guarded for builds without the native module', () => {
  assert.match(src('index.ts'), /defineCaptainLocationTask\(\);[\s\S]*registerRootComponent/);
  assert.match(src('src/context/AuthContext.tsx'), /stopBackgroundLocation\(\)/);
  const bl = src('src/bgLocation/backgroundLocation.ts');
  assert.match(bl, /requireOptionalNativeModule\('ExpoTaskManager'\)/);
  assert.doesNotMatch(bl, /^import .*expo-task-manager/m, 'never a static import: Captain 1.1.6 has no such native module (OTA safety)');
  assert.match(bl, /killServiceOnDestroy: false/);
  assert.match(bl, /bg: true|heartbeatBody/);
  assert.match(src('src/screens/CaptainScreen.tsx'), /useBackgroundLocation\(/);
});
