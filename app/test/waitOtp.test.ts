// OTA 2026-12-17: waiting timer, "5 more min", ride-start code, search countdown, receipt lines. node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canAskMore, cleanOtp, clockOffset, extraMinutes, fareLines, liveWait, mmss, mustAnswerMore, needsStartCode, otpReady, searchLeftSec, showRiderCode, spacedCode } from '../src/ride/waitLogic.ts';
import { keysForPush } from '../src/live/policy.ts';
import { en, ur, urErrors } from '../src/i18n/strings.ts';
import type { RideWaiting } from '../src/types.ts';

const T0 = Date.parse('2026-12-17T10:00:00Z');
const w = (o: Partial<RideWaiting> = {}): RideWaiting => ({ phase: 'free', freeMin: 5, baseFreeMin: 5, extendedMin: 10, ratePkr: 5, maxPkr: 0, extend: 'none',
  arrivedAt: new Date(T0).toISOString(), waitedSec: 0, chargeableMin: 0, charge: 0, canAskMore: true, ...o });

test('timer: free minutes count down, then Rs 5 per full minute (same as the server)', () => {
  let s = liveWait(w(), T0 + 90e3)!;
  assert.equal(s.phase, 'free'); assert.equal(s.freeLeftSec, 210); assert.equal(s.charge, 0);
  s = liveWait(w(), T0 + 5 * 60e3 + 30e3)!;
  assert.equal(s.phase, 'charging'); assert.equal(s.charge, 0); assert.equal(s.nextInSec, 30);
  s = liveWait(w(), T0 + 8 * 60e3 + 10e3)!;
  assert.equal(s.chargeableMin, 3); assert.equal(s.charge, 15); assert.equal(s.nextInSec, 50);
  assert.equal(liveWait(w({ freeMin: 10, extend: 'accepted' }), T0 + 9 * 60e3)!.phase, 'free');
  assert.equal(liveWait(w({ maxPkr: 20 }), T0 + 60 * 60e3)!.charge, 20);
});
test('timer: en route / done / none', () => {
  assert.equal(liveWait(w({ phase: 'enroute', arrivedAt: undefined }), T0)!.phase, 'enroute');
  const d = liveWait(w({ phase: 'done', charge: 15, minutes: 3 }), T0 + 99 * 60e3)!;
  assert.equal(d.phase, 'done'); assert.equal(d.charge, 15); assert.equal(d.chargeableMin, 3);
  assert.equal(liveWait(undefined, T0), null);
});
test('clock offset follows the server time', () => {
  assert.equal(clockOffset(new Date(T0 + 120e3).toISOString(), T0), 120e3);
  assert.equal(clockOffset(undefined, T0), 0); assert.equal(clockOffset('nonsense', T0), 0);
});
test('mm:ss formatting', () => {
  assert.equal(mmss(0), '0:00'); assert.equal(mmss(65), '1:05'); assert.equal(mmss(600), '10:00'); assert.equal(mmss(3723), '1:02:03'); assert.equal(mmss(-5), '0:00');
});
test('ride code: digits only, 4 long, shown to the rider only before the trip', () => {
  assert.equal(cleanOtp(' 4a8-21 9'), '4821'); assert.ok(otpReady('0427')); assert.ok(!otpReady('042'));
  assert.equal(spacedCode('0427'), '0 4 2 7'); assert.equal(spacedCode(undefined), '');
  assert.ok(showRiderCode({ status: 'arriving', startOtp: { required: true, code: '0427' } }));
  assert.ok(!showRiderCode({ status: 'ontrip', startOtp: { required: true, verified: true } }));
  assert.ok(!showRiderCode({ status: 'accepted', startOtp: { required: true } })); // captain view: no code
  assert.ok(needsStartCode({ status: 'arriving', startOtp: { required: true, attemptsLeft: 5 } }));
  assert.ok(!needsStartCode({ status: 'arriving', startOtp: undefined })); // old-app ride: no code
  assert.ok(!needsStartCode({ status: 'ontrip', startOtp: { required: true } }));
});
test('"5 more min": rider asks once, captain answers a pending request', () => {
  assert.ok(canAskMore({ status: 'arriving', waiting: w() }));
  assert.ok(!canAskMore({ status: 'arriving', waiting: w({ extend: 'pending', canAskMore: false }) }));
  assert.ok(!canAskMore({ status: 'ontrip', waiting: w() }));
  assert.ok(!canAskMore({ status: 'arriving', waiting: undefined }));
  assert.ok(mustAnswerMore({ status: 'accepted', waiting: w({ extend: 'pending' }) }));
  assert.ok(!mustAnswerMore({ status: 'arriving', waiting: w({ extend: 'accepted' }) }));
  assert.equal(extraMinutes(w()), 5); assert.equal(extraMinutes(null), 0);
});
test('search auto-cancel countdown', () => {
  const r = { status: 'searching' as const, searchExpiresAt: new Date(T0 + 15 * 60e3).toISOString() };
  assert.equal(searchLeftSec(r, T0), 900); assert.equal(searchLeftSec(r, T0 + 20 * 60e3), 0);
  assert.equal(searchLeftSec({ status: 'accepted', searchExpiresAt: r.searchExpiresAt }, T0), null);
  assert.equal(searchLeftSec({ status: 'searching' }, T0), null);
});
test('receipt lines: trip fare + waiting (+ discount) = total', () => {
  assert.deepEqual(fareLines({ fare: 415, fareFull: 415, fareBase: 400, waitCharge: 15, waiting: w({ phase: 'done', minutes: 3 }) }),
    [{ key: 'base', amount: 400 }, { key: 'wait', amount: 15, minutes: 3 }, { key: 'total', amount: 415 }]);
  assert.deepEqual(fareLines({ fare: 265, fareFull: 415, fareBase: 400, waitCharge: 15, discount: 150 }).map(l => [l.key, l.amount]),
    [['base', 400], ['wait', 15], ['discount', -150], ['total', 265]]);
  assert.deepEqual(fareLines({ fare: 400 }), []);
});
test('push kinds reload the right screens', () => {
  assert.deepEqual(keysForPush('waitMoreAsk'), ['requests']);
  assert.deepEqual(keysForPush('waitMoreYes'), ['ride']);
  assert.deepEqual(keysForPush('rideArrivingWait'), ['ride']);
  assert.ok(keysForPush('rideExpired').includes('history'));
});
test('every new text in English and Roman Urdu, same placeholders', () => {
  const keys = Object.keys(en).filter(k => k.startsWith('wt.') || k.startsWith('fare.') || ['h.inclWait', 'p.searchLeft', 'p.noCaptainAuto'].includes(k)) as (keyof typeof en)[];
  assert.ok(keys.length >= 30);
  const ph = (x: string) => (x.match(/\{\w+\}/g) || []).sort().join();
  for (const k of keys) { assert.ok(ur[k] && ur[k] !== '', k); assert.equal(ph(ur[k]), ph(en[k]), k); }
  for (const e of ['Wrong ride code', 'Enter the 4-digit ride code from the rider', 'You already asked for more time on this ride']) assert.ok(urErrors[e], e);
});
