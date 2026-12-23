// 23 Dec 2026 "Add a stop" (multi-stop rides): pure helpers (app/src/stops/logic.ts) + wiring checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { canAddStop, hasStops, removeStopAt, reverseStops, setStopAt, stopsBody, stopsRules, stopsSummary, tripPoints } from '../src/stops/logic.ts';
import { en, ur } from '../src/i18n/strings.ts';

const A = { name: 'Skardu Bazaar, Skardu', lat: 35.295, lng: 75.63 };
const B = { name: 'Sadpara Road', lat: 35.31, lng: 75.6 };
const pick = { name: 'Yadgar Chowk', lat: 35.2975, lng: 75.6335 }, drop = { name: 'Airport', lat: 35.3355, lng: 75.5361 };

test('rules: only when the server offers stops', () => {
  assert.equal(stopsRules(null), null);
  assert.equal(stopsRules({}), null);
  assert.equal(stopsRules({ stops: { enabled: false, max: 2, fee: 30, count: 0, feeTotal: 0 } }), null);
  assert.equal(stopsRules({ stops: { enabled: true, max: 0, fee: 30, count: 0, feeTotal: 0 } }), null);
  assert.deepEqual(stopsRules({ stops: { enabled: true, max: 2, fee: 30, count: 1, feeTotal: 30 } }), { enabled: true, max: 2, fee: 30, count: 1, feeTotal: 30 });
  assert.equal(stopsRules({ stops: { enabled: true, max: 9, fee: 5, count: 0, feeTotal: 0 } })!.max, 2);
});
test('canAddStop respects the maximum', () => {
  const r = stopsRules({ stops: { enabled: true, max: 2, fee: 30, count: 0, feeTotal: 0 } });
  assert.ok(canAddStop(r, [])); assert.ok(canAddStop(r, [A])); assert.ok(!canAddStop(r, [A, B])); assert.ok(!canAddStop(null, []));
});
test('stopsBody: nothing for no stops, rounded + trimmed otherwise, junk dropped', () => {
  assert.equal(stopsBody([]), undefined);
  assert.deepEqual(stopsBody([{ name: '  Bazaar ', lat: 35.29500012, lng: 75.63 }]), [{ name: 'Bazaar', lat: 35.295, lng: 75.63 }]);
  assert.deepEqual(stopsBody([{ name: '', lat: 1, lng: 2 }]), [{ name: 'Pinned location', lat: 1, lng: 2 }]);
  assert.equal(stopsBody([{ name: 'x', lat: NaN, lng: 2 } as any]), undefined);
});
test('setStopAt / removeStopAt / reverseStops / tripPoints', () => {
  assert.deepEqual(setStopAt([], 0, A), [A]);
  assert.deepEqual(setStopAt([A], 1, B), [A, B]);
  assert.deepEqual(setStopAt([A, B], 0, pick), [pick, B], 'edit replaces');
  assert.deepEqual(setStopAt([A, B], 2, pick), [A, B], 'a third stop is ignored');
  assert.deepEqual(setStopAt([A], 1, B, 1), [A], 'max 1');
  assert.deepEqual(removeStopAt([A, B], 0), [B]);
  assert.deepEqual(reverseStops([A, B]), [B, A]);
  assert.deepEqual(tripPoints(pick, [A, B], drop), [pick, A, B, drop]);
  assert.deepEqual(tripPoints(pick, [], drop), [pick, drop]);
});
test('summary + hasStops', () => {
  const labels = { one: '{n} stop', many: '{n} stops' };
  assert.equal(stopsSummary(undefined, labels), '');
  assert.equal(stopsSummary([A], labels), '1 stop: Skardu Bazaar');
  assert.equal(stopsSummary([A, B], labels), '2 stops: Skardu Bazaar, Sadpara Road');
  assert.ok(hasStops({ stops: [A] })); assert.ok(!hasStops({ stops: [] })); assert.ok(!hasStops({})); assert.ok(!hasStops(null));
});
test('every stops string exists in English and Roman Urdu', () => {
  const keys = ['st.add', 'st.addFee', 'st.placeholder', 'st.pickTitle', 'st.remove', 'st.one', 'st.many', 'st.fee', 'st.capTitle', 'st.capHint'];
  for (const k of keys) assert.ok((en as any)[k], `en ${k}`);
  for (const k of keys) assert.ok((ur as any)[k], `ur ${k}`);
});
test('apps announce the stops feature and send the stops', () => {
  const client = fs.readFileSync(new URL('../src/api/client.ts', import.meta.url), 'utf8');
  assert.match(client, /X-SR-Features': '[^']*,places,stops(,share)?'/);
  assert.match(client, /'\/fare\/estimate', \{ pickup, drop, \.\.\.\(stops \? \{ stops \} : \{\}\) \}/);
  assert.equal(client.split('...(stops ? { stops } : {})').length - 1, 2, 'estimate + booking both send the stops');
});
test('rider screen wires the stop rows, estimate + booking; captain screen shows the stops', () => {
  const p = fs.readFileSync(new URL('../src/screens/PassengerScreen.tsx', import.meta.url), 'utf8');
  assert.match(p, /<StopRows /);
  assert.match(p, /api\.estimate\(pickup, drop, stopsBody\(stops\)\)/);
  assert.match(p, /api\.requestRide\([^)]*stopsBody\(stops\)\)/);
  const c = fs.readFileSync(new URL('../src/screens/CaptainScreen.tsx', import.meta.url), 'utf8');
  assert.match(c, /<CaptainStopLines r=\{r\} \/>/);
  assert.match(c, /<CaptainStopLines r=\{current\}/);
});
