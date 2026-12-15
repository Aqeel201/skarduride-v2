// Live-tracking geometry: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { angleDelta, bearing, etaMinutes, glideMs, lineKm, progressOnRoute, shouldReroute, TRACK_JS, trimRoute, type Line } from '../src/map/track.ts';
import { rankPlaces, SearchCache } from '../src/utils/placeSearch.ts';

// An L-shaped road: 1.1 km north, then ~0.9 km east (Skardu latitude).
const route: Line = [[75.63, 35.29], [75.63, 35.30], [75.64, 35.30]];

test('bearing + shortest turn', () => {
  assert.ok(Math.abs(bearing({ lat: 35.29, lng: 75.63 }, { lat: 35.30, lng: 75.63 })) < 0.5);
  assert.ok(Math.abs(bearing({ lat: 35.30, lng: 75.63 }, { lat: 35.30, lng: 75.64 }) - 90) < 0.5);
  assert.equal(angleDelta(350, 10), 20);
  assert.equal(angleDelta(10, 350), -20);
  assert.equal(angleDelta(0, 180), 180);
  assert.equal(angleDelta(90, 90), 0);
});

test('car snapped onto the route: remaining distance shrinks as it drives', () => {
  const start = progressOnRoute(route, { lat: 35.29, lng: 75.63 })!;
  const mid = progressOnRoute(route, { lat: 35.295, lng: 75.6301 })!; // ~9 m beside the road, half way up
  const corner = progressOnRoute(route, { lat: 35.30, lng: 75.635 })!;
  assert.ok(Math.abs(start.remainingKm - lineKm(route)) < 1e-9);
  assert.ok(start.remainingKm > mid.remainingKm && mid.remainingKm > corner.remainingKm);
  assert.equal(mid.index, 0); assert.equal(corner.index, 1);
  assert.ok(mid.offRouteM > 5 && mid.offRouteM < 15, String(mid.offRouteM));
  assert.ok(Math.abs(corner.remainingKm - 0.454) < 0.02, String(corner.remainingKm));
  assert.equal(progressOnRoute([[75.6, 35.3]], { lat: 35.3, lng: 75.6 }), null);
});

test('trimRoute keeps only the road ahead of the car', () => {
  const ahead = trimRoute(route, { lat: 35.30, lng: 75.635 });
  assert.equal(ahead.length, 2);
  assert.ok(Math.abs(ahead[0][0] - 75.635) < 1e-6 && Math.abs(ahead[0][1] - 35.30) < 1e-6);
  assert.deepEqual(ahead[1], [75.64, 35.30]);
});

test('map page JS (TRACK_JS) projects exactly like the app', () => {
  const ctx: Record<string, any> = {};
  vm.runInNewContext(TRACK_JS, ctx);
  for (const p of [{ lat: 35.295, lng: 75.6301 }, { lat: 35.30, lng: 75.635 }, { lat: 35.31, lng: 75.66 }, { lat: 35.28, lng: 75.62 }]) {
    const a = progressOnRoute(route, p)!, b = ctx.trProgress(route, p);
    assert.equal(b.index, a.index); assert.ok(Math.abs(b.offRouteM - a.offRouteM) < 1e-6);
    assert.deepEqual(JSON.parse(JSON.stringify(ctx.trTrim(route, p))), trimRoute(route, p));
    assert.ok(Math.abs(ctx.trBearing(p, { lat: 35.3, lng: 75.64 }) - bearing(p, { lat: 35.3, lng: 75.64 })) < 1e-9);
  }
  assert.equal(ctx.trDelta(350, 10), angleDelta(350, 10));
});

test('ETA uses the route speed, clamped; 0 at the door', () => {
  assert.equal(etaMinutes(5, { distanceKm: 10, durationMin: 20 }), 10);   // 30 km/h
  assert.equal(etaMinutes(5, { distanceKm: 10, durationMin: 5 }), 7);     // 120 km/h clamped to 45
  assert.equal(etaMinutes(5, { distanceKm: 10, durationMin: 200 }), 25);  // 3 km/h clamped to 12
  assert.equal(etaMinutes(2.2, null), 6);                                 // default 22 km/h
  assert.equal(etaMinutes(0.3, null), 1);
  assert.equal(etaMinutes(0.05, null), 0);
});

test('re-route only when off the line, at most every 20 s', () => {
  const on = progressOnRoute(route, { lat: 35.295, lng: 75.6301 });
  const off = progressOnRoute(route, { lat: 35.295, lng: 75.635 }); // ~450 m away
  assert.equal(shouldReroute(on, 0, 60000), false);
  assert.equal(shouldReroute(off, 0, 60000), true);
  assert.equal(shouldReroute(off, 50000, 60000), false);
  assert.equal(shouldReroute(null, 0, 60000), true);
});

test('car glides over the poll gap, within limits', () => {
  assert.equal(glideMs(2500), 2500); assert.equal(glideMs(100), 600); assert.equal(glideMs(30000), 4000); assert.equal(glideMs(0), 2500);
});

test('place search: online results ranked by distance from Skardu, deduped against the local list', () => {
  const local = [{ name: 'Skardu Airport', lat: 35.3355, lng: 75.5361 }];
  const online = [
    { name: 'Far Place', area: 'Ghanche', lat: 35.2, lng: 76.3 },
    { name: 'skardu airport', area: 'Skardu', lat: 35.3356, lng: 75.5362 },
    { name: 'Near Hotel', area: 'Skardu', lat: 35.30, lng: 75.64 },
    { name: 'Near Hotel', area: 'Skardu', lat: 35.30005, lng: 75.64005 },
  ];
  const r = rankPlaces(online, local);
  assert.deepEqual(r.map(p => p.name), ['Near Hotel', 'Far Place']);
});

test('place search cache: hit, normalised keys, size cap, expiry', () => {
  const c = new SearchCache<number>(2, 1000);
  c.set('Shangrila ', 1, 0);
  assert.equal(c.get('shangrila', 10), 1);
  c.set('b', 2, 0); c.set('c', 3, 0);
  assert.equal(c.get('shangrila', 10), undefined); // oldest evicted
  assert.equal(c.get('c', 2000), undefined);       // expired
});
