// 20 Dec 2026 "Offer your fare": range, stepper, hint, what the booking sends, counters, raise picks, captain chip, strings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clampOffer, counterList, counterPicks, isCustomOffer, isRiderOffer, offerDiff, offerHint, offerPct, offerRange, offerRangeError, offerToSend, raisePicks, stepOffer } from '../src/offerFare/logic.ts';
import { en, ur, urErrors } from '../src/i18n/strings.ts';

const opt = { fare: 250, offerMin: 200, offerMax: 370, offerPicks: [230, 240, 250, 270, 300] };

test('range comes from the estimate; missing / broken = feature off', () => {
  assert.deepEqual(offerRange(opt), { min: 200, max: 370, picks: [230, 240, 250, 270, 300] });
  assert.equal(offerRange({ fare: 250 }), null);
  assert.equal(offerRange(null), null);
  assert.equal(offerRange({ fare: 250, offerMin: 400, offerMax: 300 }), null);
  assert.deepEqual(offerRange({ fare: 250, offerMin: 200, offerMax: 370 })!.picks, [250]);
  assert.deepEqual(offerRange({ fare: 250, offerMin: 200, offerMax: 370, offerPicks: [100, 900] })!.picks, [250]);
});

test('stepper moves Rs 10 and stops at the range', () => {
  assert.equal(stepOffer(250, 1, 200, 370), 260); assert.equal(stepOffer(250, -1, 200, 370), 240);
  assert.equal(stepOffer(200, -1, 200, 370), 200); assert.equal(stepOffer(370, 1, 200, 370), 370);
  assert.equal(clampOffer(214, 200, 370), 210); assert.equal(clampOffer(5000, 200, 370), 370); assert.equal(clampOffer(NaN, 200, 370), 200);
});

test('percent and hint: under 90% warns, normal, above normal', () => {
  assert.equal(offerPct(225, 250), 90); assert.equal(offerPct(250, 0), 100);
  assert.equal(offerHint(200, 250).tone, 'low'); assert.equal(offerHint(230, 250).tone, 'fair');
  assert.equal(offerHint(250, 250).tone, 'normal'); assert.equal(offerHint(300, 250).tone, 'high');
});

test('booking sends an offer only when it differs from the normal fare', () => {
  const rg = offerRange(opt);
  assert.equal(offerToSend(null, 250, rg), undefined);
  assert.equal(offerToSend(250, 250, rg), undefined);
  assert.equal(offerToSend(230, 250, rg), 230);
  assert.equal(offerToSend(9999, 250, rg), 370);
  assert.equal(offerToSend(230, 250, null), undefined);
});

test('range error (400 offerRange) is parsed', () => {
  assert.deepEqual(offerRangeError({ status: 400, data: { offerRange: { min: 200, max: 370 } } }), { min: 200, max: 370 });
  assert.equal(offerRangeError({ status: 400, data: { error: 'x' } }), null);
  assert.equal(offerRangeError({ status: 409, data: { offerRange: { min: 1, max: 2 } } }), null);
  assert.equal(offerRangeError(null), null);
});

test('rider: counters only while searching, cheapest first; custom offer detection', () => {
  const ride: any = { status: 'searching', fare: 230, fareFull: 230, offer: { amount: 230, baseFare: 250, pct: 92, max: 370, counters: [{ id: 'b', amount: 300 }, { id: 'a', amount: 260 }] } };
  assert.deepEqual(counterList(ride).map(c => c.id), ['a', 'b']);
  assert.deepEqual(counterList({ ...ride, status: 'accepted' }), []);
  assert.deepEqual(counterList({ status: 'searching' } as any), []);
  assert.equal(isCustomOffer(ride), true);
  assert.equal(isCustomOffer({ offer: { amount: 250, baseFare: 250 } } as any), false);
  assert.equal(isCustomOffer({} as any), false);
});

test('rider: raise quick picks stay inside the ceiling', () => {
  assert.deepEqual(raisePicks({ fare: 230, fareFull: 230, offer: { amount: 230, baseFare: 250, pct: 92, max: 370 } } as any), [240, 250, 280]);
  assert.deepEqual(raisePicks({ fare: 365, fareFull: 365, offer: { amount: 365, baseFare: 250, pct: 146, max: 370 } } as any), []);
  assert.deepEqual(raisePicks({ fare: 230 } as any), []);
});

test('captain: rider price vs normal, counter picks, never shown without an offer', () => {
  const r: any = { offer: { amount: 220, baseFare: 250, pct: 88, max: 370, picks: [250, 230, 270, 230] } };
  assert.equal(isRiderOffer(r), true); assert.equal(offerDiff(r.offer), -30);
  assert.deepEqual(counterPicks(r.offer), [230, 250, 270]);
  assert.equal(isRiderOffer({ offer: { amount: 250, baseFare: 250 } } as any), false);
  assert.equal(isRiderOffer({} as any), false);
  assert.deepEqual(counterPicks(undefined), []);
});

test('both apps send the offerfare feature header', () => {
  const src = readFileSync(new URL('../src/api/client.ts', import.meta.url), 'utf8');
  assert.match(src, /'X-SR-Features': '[^']*,offerfare[,']/);
  assert.match(src, /offerFare\?: number/);
  assert.match(src, /\/offer\/accept/); assert.match(src, /\/offer\/raise/); assert.match(src, /\/offer\/decline/); assert.match(src, /\/counter`/);
});

test('every offer string exists in English and Roman Urdu, same placeholders', () => {
  const keys = Object.keys(en).filter(k => k.startsWith('of.'));
  assert.ok(keys.length >= 20);
  for (const k of keys) {
    assert.ok((ur as any)[k], 'missing ur ' + k);
    const ph = (s: string) => (s.match(/\{\w+\}/g) || []).sort().join();
    assert.equal(ph((en as any)[k]), ph((ur as any)[k]), 'placeholders ' + k);
  }
  for (const k of Object.keys(ur).filter(k => k.startsWith('of.'))) assert.ok((en as any)[k], 'ur only ' + k);
});

test('new server errors have a Roman Urdu line', () => {
  for (const m of ['Enter a valid fare', 'Counter offers are switched off right now', 'This offer is no longer available', 'The rider declined your offer for this ride', 'The new fare must be higher than your current offer'])
    assert.ok(urErrors[m], m);
});
