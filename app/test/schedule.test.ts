// 21 Dec 2026 scheduled rides: pure helpers (app/src/schedule/logic.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertInMin, bookingBody, clampWhen, dateLabel, dayOffset, dayOptions, defaultWhen, requestWhen, scheduleError, scheduleWindow, setDay, stepWhen, timeLabel, upcoming, whenBounds, whenText } from '../src/schedule/logic.ts';
import { en, ur } from '../src/i18n/strings.ts';
import fs from 'node:fs';

const MIN = 60e3;
const win = { minLeadMin: 30, maxDays: 7, dispatchLeadMin: 15 };
const NOW = new Date(2026, 11, 21, 10, 7, 0).getTime(); // 21 Dec 2026 10:07 local

test('window comes from the estimate only when the feature is on', () => {
  assert.deepEqual(scheduleWindow({ schedule: { enabled: true, ...win } }), win);
  assert.equal(scheduleWindow({}), null);
  assert.equal(scheduleWindow(null), null);
  assert.equal(scheduleWindow({ schedule: { enabled: false, ...win } }), null);
});
test('earliest time is the minimum notice rounded up to 15 min; default is one hour ahead', () => {
  const b = whenBounds(NOW, win);
  assert.equal(new Date(b.min).getHours() * 60 + new Date(b.min).getMinutes(), 10 * 60 + 45);
  assert.ok(b.min >= NOW + 30 * MIN);
  assert.equal(timeLabel(defaultWhen(NOW, win)), '11:15 am');
  assert.ok(b.max <= NOW + 7 * 24 * 60 * MIN);
  assert.equal(b.max % (15 * MIN), 0);
});
test('steps move 15 min / 1 h and stay inside the window', () => {
  const d = defaultWhen(NOW, win);
  assert.equal(stepWhen(d, 15, NOW, win) - d, 15 * MIN);
  assert.equal(stepWhen(d, 60, NOW, win) - d, 60 * MIN);
  assert.equal(stepWhen(d, -600, NOW, win), whenBounds(NOW, win).min);
  assert.equal(stepWhen(d, 60 * 24 * 30, NOW, win), whenBounds(NOW, win).max);
  assert.equal(clampWhen(NOW + 5 * MIN, NOW, win), whenBounds(NOW, win).min);
});
test('day chips: today, tomorrow, then dates within the window', () => {
  const d = dayOptions(NOW, win);
  assert.equal(d[0].offset, 0); assert.equal(d[1].offset, 1);
  assert.ok(d.length >= 7 && d.length <= 8);
  assert.equal(dayOptions(NOW, { ...win, maxDays: 1 }).length <= 2, true);
  const late = new Date(2026, 11, 21, 23, 50).getTime(); // too late for today: first chip is tomorrow
  assert.equal(dayOptions(late, win)[0].offset, 1);
});
test('choosing another day keeps the time of day', () => {
  const d = new Date(2026, 11, 21, 15, 30).getTime();
  const tomorrow = dayOptions(NOW, win)[1].day;
  const r = setDay(d, tomorrow, NOW, win);
  assert.equal(timeLabel(r), '3:30 pm'); assert.equal(dayOffset(r, NOW), 1);
});
test('labels', () => {
  assert.equal(timeLabel(new Date(2026, 11, 22, 0, 5).getTime()), '12:05 am');
  assert.equal(timeLabel(new Date(2026, 11, 22, 12, 0).getTime()), '12:00 pm');
  assert.equal(dateLabel(new Date(2026, 11, 22).getTime()), 'Tue 22 Dec');
  assert.equal(whenText(new Date(2026, 11, 21, 18, 0).getTime(), NOW), 'Today, 6:00 pm');
  assert.equal(whenText(new Date(2026, 11, 22, 9, 30).getTime(), NOW), 'Tomorrow, 9:30 am');
  assert.equal(whenText(new Date(2026, 11, 25, 9, 30).getTime(), NOW, { today: 'Aaj', tomorrow: 'Kal' }), 'Fri 25 Dec, 9:30 am');
  assert.equal(whenText(new Date(2026, 11, 22, 9, 30).getTime(), NOW, { today: 'Aaj', tomorrow: 'Kal' }), 'Kal, 9:30 am');
});
test('booking body is an ISO time; server errors are read with their code', () => {
  const w = defaultWhen(NOW, win);
  assert.equal(bookingBody(w).when, new Date(w).toISOString());
  assert.deepEqual(scheduleError({ status: 400, data: { error: 'Please book at least 30 minutes ahead.', code: 'tooSoon' } }), { code: 'tooSoon', message: 'Please book at least 30 minutes ahead.' });
  assert.equal(scheduleError({ status: 500, data: {} }), null);
  assert.equal(scheduleError(null), null);
});
test('upcoming list: only not-yet-started bookings, soonest first; alert countdown', () => {
  const b = (id: string, status: any, when: number, dispatchAt: number) => ({ id, status, when: new Date(when).toISOString(), dispatchAt: new Date(dispatchAt).toISOString() }) as any;
  const l = upcoming([b('b', 'scheduled', NOW + 200 * MIN, NOW + 185 * MIN), b('a', 'scheduled', NOW + 100 * MIN, NOW + 85 * MIN), b('c', 'dispatched', NOW, NOW)]);
  assert.deepEqual(l.map(x => x.id), ['a', 'b']);
  assert.equal(alertInMin(l[0], NOW), 85);
  assert.equal(alertInMin(b('x', 'scheduled', NOW, NOW - 5 * MIN), NOW), 0);
  assert.deepEqual(upcoming(null), []);
});
test('captain request time', () => {
  assert.equal(requestWhen({}), null);
  assert.equal(requestWhen({ scheduledFor: '2026-12-21T12:00:00.000Z' }), Date.parse('2026-12-21T12:00:00.000Z'));
});
test('Rider sends the schedule feature header; strings exist in English and Roman Urdu', () => {
  const client = fs.readFileSync(new URL('../src/api/client.ts', import.meta.url), 'utf8');
  assert.match(client, /X-SR-Features': '[^']*,schedule(,|')/); // 22 Dec 2026: places comes after it
  for (const k of Object.keys(en).filter(k => k.startsWith('sc.'))) { assert.ok((ur as any)[k], k); }
  assert.ok(Object.keys(en).filter(k => k.startsWith('sc.')).length >= 14);
});
