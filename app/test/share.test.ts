// 24 Dec 2026 "Share trip + safety check-in": pure helpers (app/src/share/logic.ts) + wiring checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { canAskHelp, canShare, captainSafetyLine, checkInPending, checkInReasonKey, isShared, secondsToAlert, shareMessage } from '../src/share/logic.ts';
import { en, ur, urErrors } from '../src/i18n/strings.ts';

const ride = (o: any = {}) => ({ status: 'ontrip', ...o });

test('canShare: only when the server offers it and the ride is running', () => {
  assert.ok(!canShare(null)); assert.ok(!canShare(ride()));
  assert.ok(canShare(ride({ share: { available: true } })));
  assert.ok(canShare(ride({ status: 'searching', share: { available: true } })));
  assert.ok(!canShare(ride({ status: 'completed', share: { available: true } })));
  assert.ok(!canShare(ride({ share: { available: false } })));
});
test('isShared / canAskHelp / checkInPending', () => {
  assert.ok(isShared(ride({ share: { active: true } }))); assert.ok(!isShared(ride({ share: { active: false } }))); assert.ok(!isShared(undefined));
  assert.ok(canAskHelp(ride())); assert.ok(canAskHelp(ride({ status: 'accepted' }))); assert.ok(!canAskHelp(ride({ status: 'searching' }))); assert.ok(!canAskHelp(ride({ status: 'completed' })));
  assert.ok(checkInPending(ride({ checkIn: { pending: true } })));
  assert.ok(!checkInPending(ride({ checkIn: { pending: false } })));
  assert.ok(!checkInPending(ride({ status: 'completed', checkIn: { pending: true } })), 'only while on the trip');
  assert.ok(!checkInPending(ride()));
});
test('shareMessage puts the link last', () => {
  const m = shareMessage('https://x.app/t/abc', { intro: 'Follow me:' });
  assert.equal(m, 'Follow me:\nhttps://x.app/t/abc');
});
test('check-in reason text', () => {
  assert.equal(checkInReasonKey('stopped'), 'sh.askStopped'); assert.equal(checkInReasonKey('overrun'), 'sh.askLate'); assert.equal(checkInReasonKey(undefined), 'sh.askStopped');
});
test('secondsToAlert counts down to the support alert and stops at 0', () => {
  const asked = new Date(1_000_000).toISOString();
  assert.equal(secondsToAlert({ askedAt: asked, escalateMin: 3 }, 1_000_000 + 60_000), 120);
  assert.equal(secondsToAlert({ askedAt: asked, escalateMin: 3 }, 1_000_000 + 999_000), 0);
  assert.equal(secondsToAlert(undefined), null); assert.equal(secondsToAlert({ askedAt: 'nope', escalateMin: 3 }), null); assert.equal(secondsToAlert({ askedAt: asked }), null);
});
test('captain safety line: check-in first, then shared, else nothing', () => {
  assert.equal(captainSafetyLine(ride({ checkIn: { pending: true }, share: { active: true } })), 'sh.capCheckIn');
  assert.equal(captainSafetyLine(ride({ share: { active: true } })), 'sh.capShared');
  assert.equal(captainSafetyLine(ride({ status: 'accepted', share: { active: true } })), 'sh.capShared');
  assert.equal(captainSafetyLine(ride({ status: 'completed', share: { active: true } })), null);
  assert.equal(captainSafetyLine(ride()), null); assert.equal(captainSafetyLine(null), null);
});
test('strings: every sh.* key in English and Roman Urdu; server errors translated', () => {
  const keys = Object.keys(en).filter(k => k.startsWith('sh.'));
  assert.ok(keys.length >= 20);
  for (const k of keys) { assert.ok((ur as any)[k], 'ur ' + k); assert.notEqual((ur as any)[k], (en as any)[k], 'ur differs ' + k); }
  assert.ok((en as any)['sh.alertIn'].includes('{sec}') && (ur as any)['sh.alertIn'].includes('{sec}'));
  for (const e of ['Please update the app to share your trip', 'Trip sharing is switched off right now', 'This trip has ended, so it can no longer be shared', 'Please update the app to use safety check-in', 'There is no trip running right now']) assert.ok(urErrors[e], e);
});
test('wiring: feature header, API calls, screens, versions', () => {
  const client = fs.readFileSync(new URL('../src/api/client.ts', import.meta.url), 'utf8');
  assert.match(client, /'X-SR-Features': '[^']*,share'/);
  assert.match(client, /\/rides\/\$\{id\}\/share/); assert.match(client, /\/rides\/\$\{id\}\/checkin/);
  const pass = fs.readFileSync(new URL('../src/screens/PassengerScreen.tsx', import.meta.url), 'utf8');
  assert.match(pass, /<ShareTripBox ride=\{ride\}/); assert.match(pass, /<CheckInCard ride=\{ride\}/);
  const cap = fs.readFileSync(new URL('../src/screens/CaptainScreen.tsx', import.meta.url), 'utf8');
  assert.match(cap, /<CaptainSafetyLine r=\{current\}/);
  const cfg = fs.readFileSync(new URL('../app.config.js', import.meta.url), 'utf8');
  assert.match(cfg, /version: '2\.3\.12',\s*\n\s*versionCode: 30/); assert.match(cfg, /version: '1\.1\.13',\s*\n\s*versionCode: 17/);
});
