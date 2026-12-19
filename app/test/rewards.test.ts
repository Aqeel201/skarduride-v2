// v2.3 P5 rewards: app-side helpers (node --test test/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captainMoney, challengeBar, challengeDaysLeft, challengeEndLabel, challengeHeadline, confettiPieces, daysLeft, onceTracker, optionPrice, ridePrice, showWelcome, welcomeDots } from '../src/rewards/logic.ts';
import { keysForPush } from '../src/live/policy.ts';
import { en, ur } from '../src/i18n/strings.ts';

const tiers = [{ rides: 10, bonus: 200, reached: false }, { rides: 20, bonus: 300, reached: false }, { rides: 30, bonus: 500, reached: false }];

test('ride option price: struck-through full fare + discounted price; plain when no discount', () => {
  assert.deepEqual(optionPrice({ fare: 520, discount: 150, payable: 370 }), { now: 370, was: 520 });
  assert.deepEqual(optionPrice({ fare: 520, discount: 150 }), { now: 370, was: 520 });
  assert.deepEqual(optionPrice({ fare: 520 }), { now: 520, was: null });
  assert.equal(optionPrice(undefined), null);
});
test('ride price: server fare is already what the rider pays; old servers (no fareFull) still work', () => {
  assert.deepEqual(ridePrice({ fare: 370, fareFull: 520, discount: 150 }), { now: 370, was: 520 });
  assert.deepEqual(ridePrice({ fare: 370, discount: 150 }), { now: 370, was: 520 });
  assert.deepEqual(ridePrice({ fare: 520 }), { now: 520, was: null });
});
test('captain view: collect what rider pays, earn the full fare, SkarduRide tops up the discount', () => {
  assert.deepEqual(captainMoney({ fare: 370, fareFull: 520, discount: 150 }), { collect: 370, earn: 520, topUp: 150 });
  assert.deepEqual(captainMoney({ fare: 520 }), { collect: 520, earn: 520, topUp: 0 });
});
test('welcome dots + banner visibility', () => {
  assert.deepEqual(welcomeDots(0, 3), ['next', 'left', 'left']);
  assert.deepEqual(welcomeDots(1, 3), ['used', 'next', 'left']);
  assert.deepEqual(welcomeDots(3, 3), ['used', 'used', 'used']);
  const w = { enabled: true, active: true, amount: 150, total: 3, used: 1, left: 2, minRiderPays: 50, onCurrentRide: null };
  assert.equal(showWelcome(w), true);
  assert.equal(showWelcome({ ...w, left: 0, active: false }), false);
  assert.equal(showWelcome(null), false);
});
test('challenge bar: fill against the last tier, tier marks positioned', () => {
  const b = challengeBar({ count: 15, tiers });
  assert.equal(b.fill, 0.5); assert.deepEqual(b.marks.map(m => m.at), [10 / 30, 20 / 30, 1]);
  assert.deepEqual(b.marks.map(m => m.reached), [true, false, false]);
  assert.equal(challengeBar({ count: 99, tiers }).fill, 1);
});
test('challenge headline changes as the captain gets close', () => {
  assert.equal(challengeHeadline({ count: 0, next: { rides: 10, bonus: 200, left: 10 }, done: false, earned: 0 }).key, 'rw.c.start');
  assert.equal(challengeHeadline({ count: 4, next: { rides: 10, bonus: 200, left: 6 }, done: false, earned: 0 }).key, 'rw.c.left');
  const close = challengeHeadline({ count: 8, next: { rides: 10, bonus: 200, left: 2 }, done: false, earned: 0 });
  assert.equal(close.key, 'rw.c.close'); assert.equal(close.n, 2); assert.equal(close.bonus, 200);
  assert.deepEqual(challengeHeadline({ count: 31, next: null, done: true, earned: 1000 }), { key: 'rw.c.done', bonus: 1000 });
});
test('days left in the window rounds up', () => {
  const now = Date.parse('2026-12-16T05:00:00Z');
  assert.equal(daysLeft('2026-12-20T19:00:00Z', now), 5);
  assert.equal(daysLeft('2026-12-16T06:00:00Z', now), 1);
  assert.equal(daysLeft('2026-12-15T06:00:00Z', now), 0);
  assert.equal(daysLeft('not a date', now), null);
});
test('celebrate once per ride / bonus', () => {
  const once = onceTracker(2);
  assert.equal(once('r1'), true); assert.equal(once('r1'), false); assert.equal(once(null), false);
  once('r2'); once('r3'); assert.equal(once('r1'), true); // oldest forgotten after the limit
});
test('confetti layout is deterministic and in range', () => {
  const a = confettiPieces(30, 7), b = confettiPieces(30, 7);
  assert.deepEqual(a, b); assert.equal(a.length, 30);
  assert.ok(a.every(p => p.x >= 0 && p.x < 1 && p.delay >= 0 && p.delay <= 600 && p.size >= 6 && p.size <= 12));
  assert.notDeepEqual(confettiPieces(30, 8), a);
});
test('reward pushes reload the right screens', () => {
  assert.ok(keysForPush('rewardUsed').includes('rewards') && keysForPush('rewardUsed').includes('history'));
  assert.ok(keysForPush('bonusEarned').includes('earnings') && keysForPush('bonusEarned').includes('rewards'));
});
test('reward copy exists in English and Roman Urdu with the same placeholders', () => {
  const keys = Object.keys(en).filter(k => k.startsWith('rw.'));
  assert.ok(keys.length >= 30);
  for (const k of keys) {
    const ph = (s: string) => (s.match(/\{\w+\}/g) || []).sort().join();
    assert.ok((ur as any)[k], k); assert.equal(ph((ur as any)[k]), ph((en as any)[k]), k);
  }
  assert.equal(ur['rw.w.title'], '{n} rides pe {amount} off 🎉');
});

test('challenge countdown uses the captain\'s own cycle end (19 Dec 2026 fix)', () => {
  const now = Date.parse('2026-12-19T09:47:00Z'); // Sat 19 Dec 14:47 PKT
  // new captain: cycle 00:00 PKT today -> 00:00 PKT Sat 26 Dec
  assert.equal(challengeDaysLeft({ to: '2026-12-25T19:00:00.000Z', endsAt: '2026-12-25T19:00:00.000Z', daysLeft: 7 }, now), 7);
  // captain who started 5 days ago: cycle ends 00:00 PKT Mon 21 Dec
  assert.equal(challengeDaysLeft({ to: '2026-12-20T19:00:00.000Z' }, now), 2);
  // endsAt wins over the old `to`; server daysLeft only when no usable end time
  assert.equal(challengeDaysLeft({ to: '2026-12-20T19:00:00.000Z', endsAt: '2026-12-25T19:00:00.000Z' }, now), 7);
  assert.equal(challengeDaysLeft({ to: 'garbage', daysLeft: 4 }, now), 4);
  assert.equal(challengeDaysLeft({ to: 'garbage' }, now), null);
  assert.equal(challengeDaysLeft({ to: '2026-12-01T00:00:00Z' }, now), 0);
});
test('challenge end label is the Pakistan date the next cycle starts', () => {
  assert.equal(challengeEndLabel('2026-12-25T19:00:00.000Z'), 'Sat 26 Dec');
  assert.equal(challengeEndLabel('2026-12-20T19:00:00.000Z'), 'Mon 21 Dec');
  assert.equal(challengeEndLabel(undefined), null);
  assert.equal(challengeEndLabel('nope'), null);
});
