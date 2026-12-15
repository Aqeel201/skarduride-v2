// Photo + upload helpers: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AVATAR_COLORS, avatarColor, base64Bytes, base64Chunks, centerCrop, compressionSteps, initials, mediaUri, PHOTO_SPECS } from '../src/media/mediaUtils.ts';

test('initials: first + last name, single name, empty', () => {
  assert.equal(initials('Aqeel Ahmed'), 'AA');
  assert.equal(initials('  zainab  '), 'Z');
  assert.equal(initials('Muhammad Ali Khan'), 'MK');
  assert.equal(initials(''), '?');
  assert.equal(initials(undefined), '?');
});
test('avatar colour is stable per name and from the palette', () => {
  assert.equal(avatarColor('Zainab Hussain'), avatarColor('Zainab Hussain'));
  assert.ok(AVATAR_COLORS.includes(avatarColor('x')));
  assert.ok(new Set(['Ali', 'Sara', 'Hamza', 'Fatima', 'Bilal', 'Ayesha'].map(avatarColor)).size >= 3);
});
test('media paths become full URLs; full URLs pass through', () => {
  assert.equal(mediaUri('/api/media/abc?e=1&s=x', 'https://skarduride-v2.vercel.app/'), 'https://skarduride-v2.vercel.app/api/media/abc?e=1&s=x');
  assert.equal(mediaUri('file:///tmp/a.jpg', 'https://x'), 'file:///tmp/a.jpg');
  assert.equal(mediaUri(undefined, 'https://x'), undefined);
});
test('base64 size and chunking on byte boundaries', () => {
  const buf = Buffer.alloc(4 * 1024 * 1024 + 7, 9);
  const b64 = buf.toString('base64');
  assert.equal(base64Bytes(b64), buf.length);
  const parts = base64Chunks(b64);
  assert.equal(parts.length, 3);
  assert.equal(Buffer.from(parts[0], 'base64').length, 1.5 * 1024 * 1024);
  assert.ok(Buffer.concat(parts.map(p => Buffer.from(p, 'base64'))).equals(buf));
});
test('compression steps shrink and stay within sane quality', () => {
  const steps = compressionSteps('avatar');
  assert.equal(steps[0].side, PHOTO_SPECS.avatar.side);
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i].side <= steps[i - 1].side && steps[i].quality <= steps[i - 1].quality);
  assert.ok(steps.every(s => s.quality >= 0.4));
});
test('centre crop makes a square / 4:3 box inside the image', () => {
  assert.deepEqual(centerCrop(4000, 3000, [1, 1]), { originX: 500, originY: 0, width: 3000, height: 3000 });
  assert.deepEqual(centerCrop(1000, 2000, [1, 1]), { originX: 0, originY: 500, width: 1000, height: 1000 });
  assert.deepEqual(centerCrop(1200, 1200, [4, 3]), { originX: 0, originY: 150, width: 1200, height: 900 });
  assert.equal(centerCrop(0, 10, [1, 1]), null);
});
