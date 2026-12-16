// Themed dialog rules (OTA UI polish): node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDialog, dismissAction, DialogQueue } from '../src/dialog/dialogLogic.ts';

test('message without buttons gets one OK button, info tone', () => {
  const d = buildDialog('Saved', 'Done', undefined, {}, 'OK');
  assert.deepEqual(d.buttons.map(b => b.text), ['OK']);
  assert.equal(d.tone, 'info');
});

test('destructive confirm: red tone, cancel kept last (secondary), backdrop runs cancel', () => {
  let cancelled = false;
  const d = buildDialog('Delete your account?', 'x', [
    { text: 'Cancel', style: 'cancel', onPress: () => { cancelled = true; } },
    { text: 'Delete permanently', style: 'destructive' },
  ], { icon: '🗑️' });
  assert.equal(d.tone, 'danger');
  assert.equal(d.icon, '🗑️');
  assert.deepEqual(d.buttons.map(b => b.text), ['Delete permanently', 'Cancel']);
  dismissAction(d)?.();
  assert.equal(cancelled, true);
});

test('tone can be forced (photo picker has a destructive Remove but is not a warning)', () => {
  const d = buildDialog('Photo', undefined, [{ text: 'Camera' }, { text: 'Remove', style: 'destructive' }, { text: 'Cancel', style: 'cancel' }], { tone: 'info', icon: '📸' });
  assert.equal(d.tone, 'info');
  assert.equal(d.buttons.length, 3);
});

test('queue: dialogs opened while one shows wait their turn', () => {
  const q = new DialogQueue();
  const a = buildDialog('A'), b = buildDialog('B');
  assert.equal(q.push(a).title, 'A');
  assert.equal(q.push(b).title, 'A');
  assert.equal(q.shift()?.title, 'B');
  assert.equal(q.shift(), null);
});
