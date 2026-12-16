// App live-data rules: node --test test/   (Node 22 strips TypeScript types itself)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBus, keysForPush, LIVE_MS, optimistic, pollInterval, shouldRefetchOnFocus } from '../src/live/policy.ts';

const on = { appActive: true, focused: true }, hidden = { appActive: true, focused: false }, bg = { appActive: false, focused: true };

test('active ride polls every 2.5 s on screen, slower on another tab', () => {
  assert.equal(pollInterval('rideActive', on), 2500);
  assert.equal(pollInterval('rideActive', hidden), LIVE_MS.rideActiveHidden);
  assert.equal(pollInterval('captainCurrent', on), 2500);
  assert.equal(pollInterval('captainOnline', on), 3000);
});
test('nothing polls while the app is in the background', () => {
  for (const k of ['rideActive', 'rideIdle', 'captainCurrent', 'captainOnline', 'captainOffline', 'list', 'nearby'] as const) assert.equal(pollInterval(k, bg), null, k);
});
test('idle lists poll lightly and only while visible; offline captain never polls', () => {
  assert.equal(pollInterval('list', on), 30000);
  assert.equal(pollInterval('list', hidden), null);
  assert.equal(pollInterval('rideIdle', hidden), null);
  assert.equal(pollInterval('captainOffline', on), null);
});
test('focus refetch is skipped right after a fetch', () => {
  assert.equal(shouldRefetchOnFocus(1000, 1500), false);
  assert.equal(shouldRefetchOnFocus(1000, 3000), true);
  assert.equal(shouldRefetchOnFocus(0, Date.now()), true);
});
test('bus: invalidating keys runs each subscriber once; unsubscribe works; errors are contained', () => {
  const bus = createBus(); let a = 0, b = 0;
  const offA = bus.subscribe(['history', 'ride'], () => { a++; });
  bus.subscribe(['earnings'], () => { b++; });
  bus.subscribe(['earnings'], () => { throw new Error('boom'); });
  assert.equal(bus.invalidate('history', 'ride'), 1); assert.equal(a, 1); assert.equal(b, 0);
  bus.invalidate('earnings'); assert.equal(b, 1);
  bus.invalidate(); assert.equal(a, 2); assert.equal(b, 2); // no keys = everything
  offA(); bus.invalidate('history'); assert.equal(a, 2);
});
test('push kinds map to the screens that must reload', () => {
  assert.deepEqual(keysForPush('rideAccepted'), ['ride']);
  assert.ok(keysForPush('rideCompleted').includes('history'));
  assert.deepEqual(keysForPush('rideRequest'), ['requests']);
  assert.ok(keysForPush('payoutSent').includes('earnings'));
  assert.equal(keysForPush('custom').length, 8); // every key (v2.3 P4 added 'chat', P5 'rewards')
  assert.ok(keysForPush('chatMessage').includes('chat') && keysForPush('chatMessage').includes('ride') && keysForPush('incomingCall').includes('requests'));
});
test('optimistic: shows the change at once and rolls back on error', async () => {
  let v = 'searching';
  const r = await optimistic(v, 'cancelled', x => { v = x; }, async () => 'ok');
  assert.equal(r, 'ok'); assert.equal(v, 'cancelled');
  v = 'accepted';
  await assert.rejects(optimistic(v, 'arriving', x => { v = x; }, async () => { assert.equal(v, 'arriving'); throw new Error('net'); }));
  assert.equal(v, 'accepted');
});

test('nearby cars on the rider map: every 15 s, only while the Ride tab is on screen', () => {
  assert.equal(pollInterval('nearby', on), 15000);
  assert.equal(pollInterval('nearby', hidden), null);
  assert.equal(pollInterval('nearby', bg), null);
});
