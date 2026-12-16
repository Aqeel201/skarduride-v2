// v2.3 P4: in-ride chat + in-app call rules: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  badgeText, callLabelKey, clock, docBadge, docTypeFor, fileSize, fmtDuration, lastServerTime, mapsUrl, mergeMessages, newClientId,
  QUICK_REPLIES, tickFor, unreadFor, withDays,
} from '../src/chat/chatLogic.ts';
import { callPollMs, createIceBatcher, endReason, isIncoming, statusKey, RING_TIMEOUT_MS } from '../src/call/callLogic.ts';
import type { ChatMessage } from '../src/types.ts';

const msg = (p: Partial<ChatMessage>): ChatMessage => ({ id: 'm1', from: 'rider', mine: true, type: 'text', text: 'hi', createdAt: '2026-12-16T10:00:00.000Z', ...p });

test('ticks: pending, failed, sent, delivered, seen; none on their messages', () => {
  assert.equal(tickFor(msg({ pending: true }), {}), 'pending');
  assert.equal(tickFor(msg({ failed: true }), {}), 'failed');
  assert.equal(tickFor(msg({}), {}), 'sent');
  assert.equal(tickFor(msg({}), { deliveredUpTo: '2026-12-16T10:00:01Z' }), 'delivered');
  assert.equal(tickFor(msg({}), { deliveredUpTo: '2026-12-16T10:00:01Z', seenUpTo: '2026-12-16T10:00:00Z' }), 'seen');
  assert.equal(tickFor(msg({}), { seenUpTo: '2026-12-16T09:59:59Z' }), 'sent');
  assert.equal(tickFor(msg({ mine: false }), { seenUpTo: '2026-12-16T11:00:00Z' }), null);
});

test('merge: server copy replaces my optimistic message, dedupes, keeps order and the local photo', () => {
  const local = msg({ id: 'local-c1', clientId: 'c1', pending: true, localUri: 'file://a.jpg', createdAt: '2026-12-16T10:00:05Z' });
  const other = msg({ id: 's0', mine: false, from: 'captain', createdAt: '2026-12-16T10:00:00Z' });
  let list = mergeMessages([local], [other]);
  assert.deepEqual(list.map(m => m.id), ['s0', 'local-c1']);
  list = mergeMessages(list, [msg({ id: 's1', clientId: 'c1', createdAt: '2026-12-16T10:00:06Z' })]);
  assert.deepEqual(list.map(m => m.id), ['s0', 's1']);
  assert.equal(list[1].pending, false);
  list = mergeMessages(list, [msg({ id: 's1', clientId: 'c1', createdAt: '2026-12-16T10:00:06Z', text: 'edited' })]);
  assert.equal(list.length, 2);
  assert.equal(mergeMessages(list, []), list, 'no incoming: same array (no re-render)');
});

test('next poll asks only after the newest confirmed message', () => {
  const list = [msg({ id: 's1', createdAt: '2026-12-16T10:00:00Z' }), msg({ id: 's2', createdAt: '2026-12-16T10:05:00Z' }), msg({ id: 'local-x', pending: true, createdAt: '2026-12-16T10:09:00Z' })];
  assert.equal(lastServerTime(list), '2026-12-16T10:05:00Z');
  assert.equal(lastServerTime([]), undefined);
});

test('client ids are unique', () => {
  const s = new Set(Array.from({ length: 200 }, () => newClientId(1000)));
  assert.equal(s.size, 200);
});

test('day separators and bubble grouping (Pakistan time)', () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  const list = [
    msg({ id: 'a', createdAt: '2026-12-14T08:00:00Z' }),
    msg({ id: 'b', createdAt: '2026-12-15T08:00:00Z' }),
    msg({ id: 'c', createdAt: '2026-12-16T08:00:00Z' }),
    msg({ id: 'd', createdAt: '2026-12-16T08:01:00Z' }),
    msg({ id: 'e', from: 'captain', mine: false, createdAt: '2026-12-16T08:02:00Z' }),
  ];
  const items = withDays(list, { today: 'Today', yesterday: 'Yesterday' }, now);
  assert.deepEqual(items.filter(i => i.kind === 'day').map(i => (i as any).label), ['14 Dec 2026', 'Yesterday', 'Today']);
  const c = items.find(i => i.key === 'c') as any, d = items.find(i => i.key === 'd') as any, e = items.find(i => i.key === 'e') as any;
  assert.equal(c.first, true); assert.equal(c.last, false);
  assert.equal(d.first, false); assert.equal(d.last, true);
  assert.equal(e.first, true);
  // 19:30 UTC on the 15th is already the 16th in Pakistan
  assert.equal((withDays([msg({ createdAt: '2026-12-15T19:30:00Z' })], { today: 'T', yesterday: 'Y' }, now)[0] as any).label, 'T');
});

test('formatting: clock, duration, file size', () => {
  assert.equal(clock('2026-12-16T10:41:00Z'), '3:41 PM');
  assert.equal(clock('2026-12-16T19:05:00Z'), '12:05 AM');
  assert.equal(fmtDuration(0), '0:00');
  assert.equal(fmtDuration(75), '1:15');
  assert.equal(fmtDuration(3725), '1:02:05');
  assert.equal(fileSize(500), '500 B');
  assert.equal(fileSize(2048), '2 KB');
  assert.equal(fileSize(3.5 * 1024 * 1024), '3.5 MB');
  assert.equal(fileSize(undefined), '');
});

test('documents: badge and accepted types', () => {
  assert.equal(docBadge('application/pdf').ext, 'PDF');
  assert.equal(docBadge(undefined, 'notes.docx').ext, 'DOC');
  assert.equal(docBadge('image/png').ext, 'IMG');
  assert.equal(docTypeFor('Fare.PDF'), 'application/pdf');
  assert.equal(docTypeFor('x.bin', 'application/octet-stream'), null);
  assert.equal(docTypeFor('x', 'text/plain'), 'text/plain');
  assert.equal(docTypeFor('virus.exe'), null);
});

test('maps link, quick replies, unread badge', () => {
  assert.equal(mapsUrl(35.2971, 75.6333), 'https://www.google.com/maps/search/?api=1&query=35.297100,75.633300');
  assert.ok(QUICK_REPLIES.rider.some(q => q.key === 'here'));
  assert.ok(QUICK_REPLIES.captain.some(q => q.key === 'traffic'));
  assert.equal(unreadFor({ unread: { rider: 3, captain: 0 } }, 'rider'), 3);
  assert.equal(unreadFor({ unread: { rider: 3, captain: 0 } }, 'captain'), 0);
  assert.equal(unreadFor(undefined, 'rider'), 0);
  assert.equal(badgeText(4), '4');
  assert.equal(badgeText(12), '9+');
});

test('call lines in the chat from each side', () => {
  assert.equal(callLabelKey('ended', true), 'call.line.ended');
  assert.equal(callLabelKey('missed', true), 'call.line.noAnswer');
  assert.equal(callLabelKey('missed', false), 'call.line.missed');
  assert.equal(callLabelKey('declined', true), 'call.line.declinedMine');
  assert.equal(callLabelKey('failed', false), 'call.line.failed');
});

test('call: poll speed per phase', () => {
  assert.equal(callPollMs('outgoing'), 800);
  assert.equal(callPollMs('connecting'), 800);
  assert.equal(callPollMs('incoming'), 1500);
  assert.equal(callPollMs('active'), 3000);
  assert.equal(callPollMs('idle'), null);
  assert.equal(callPollMs('ended'), null);
});

test('call: end reason from the caller and callee side', () => {
  assert.equal(endReason('ended', true), 'ended');
  assert.equal(endReason('missed', true), 'noAnswer');
  assert.equal(endReason('missed', false), 'missed');
  assert.equal(endReason('cancelled', true), 'cancelled');
  assert.equal(endReason('cancelled', false), 'missed');
  assert.equal(endReason('ringing', true), null);
  assert.equal(endReason('accepted', false), null);
});

test('call: incoming rings once, only for the other side, only while fresh', () => {
  const now = Date.parse('2026-12-16T10:00:30Z');
  const c = { id: 'k1', from: 'captain' as const, status: 'ringing', at: '2026-12-16T10:00:20Z' };
  const handled = new Set<string>();
  assert.equal(isIncoming(c, 'rider', handled, now), true);
  assert.equal(isIncoming(c, 'captain', handled, now), false, 'my own call');
  assert.equal(isIncoming({ ...c, status: 'accepted' }, 'rider', handled, now), false);
  assert.equal(isIncoming(c, 'rider', new Set(['k1']), now), false, 'already handled');
  assert.equal(isIncoming(c, 'rider', handled, Date.parse(c.at) + RING_TIMEOUT_MS + 1), false, 'too old');
  assert.equal(isIncoming(null, 'rider', handled, now), false);
});

test('call: status line keys', () => {
  assert.equal(statusKey('outgoing', null, false), 'call.calling');
  assert.equal(statusKey('outgoing', null, true), 'call.ringing');
  assert.equal(statusKey('incoming', null, false), 'call.incoming');
  assert.equal(statusKey('ended', 'micDenied', false), 'call.end.micDenied');
  assert.equal(statusKey('ended', null, false), 'call.end.ended');
  assert.equal(statusKey('active', null, false), 'call.active');
});

test('call: ICE candidates go out in batches', async () => {
  const sent: object[][] = [];
  const b = createIceBatcher(async l => { sent.push(l); }, 20);
  b.add({ a: 1 }); b.add({ a: 2 }); b.add({ a: 3 });
  assert.equal(b.size(), 3);
  await new Promise(r => setTimeout(r, 40));
  assert.equal(sent.length, 1); assert.equal(sent[0].length, 3);
  b.add({ a: 4 }); b.flush();
  assert.equal(sent.length, 2);
  b.add({ a: 5 }); b.stop();
  await new Promise(r => setTimeout(r, 40));
  assert.equal(sent.length, 2, 'stopped: dropped');
});
