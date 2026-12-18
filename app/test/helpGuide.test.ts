// 18 Dec 2026: How-to-use guide content: both apps have steps, both languages filled, every picture bundled.
import { test } from 'node:test';
import assert from 'node:assert';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { CAPTAIN_GUIDE, RIDER_GUIDE, guideFor, pick } from '../src/help/guide.ts';

const dir = new URL('../assets/help/', import.meta.url);
test('rider and captain each get their own guide', () => {
  assert.strictEqual(guideFor('customer'), RIDER_GUIDE);
  assert.strictEqual(guideFor('captain'), CAPTAIN_GUIDE);
  assert.ok(RIDER_GUIDE.length >= 8 && CAPTAIN_GUIDE.length >= 8);
  for (const s of RIDER_GUIDE) assert.ok(s.image.startsWith('rider-'), s.id);
  for (const s of CAPTAIN_GUIDE) assert.ok(s.image.startsWith('captain-'), s.id);
});
test('every step has English and Roman Urdu text and unique ids', () => {
  for (const g of [RIDER_GUIDE, CAPTAIN_GUIDE]) {
    assert.strictEqual(new Set(g.map(s => s.id)).size, g.length);
    for (const s of g) for (const b of [s.title, s.body, ...(s.tip ? [s.tip] : [])]) {
      assert.ok(b.en.trim().length > 3 && b.ur.trim().length > 3, s.id);
    }
    for (const s of g) assert.notStrictEqual(s.body.en, s.body.ur, s.id);
  }
  assert.strictEqual(pick({ en: 'a', ur: 'b' }, 'ur'), 'b');
  assert.strictEqual(pick({ en: 'a', ur: 'b' }, 'en'), 'a');
});
test('every picture exists, is bundled, and pictures stay small', () => {
  const map = readFileSync(new URL('../src/help/guideImages.ts', import.meta.url), 'utf8');
  let total = 0;
  for (const s of [...RIDER_GUIDE, ...CAPTAIN_GUIDE]) {
    const f = new URL(`${s.image}.webp`, dir);
    assert.ok(existsSync(f), s.image);
    assert.ok(map.includes(`'${s.image}': require('../../assets/help/${s.image}.webp')`), s.image);
    total += statSync(f).size;
  }
  assert.ok(total < 1.5 * 1024 * 1024, `help images ${total} bytes`);
});
test('guide text does not hard-code admin-editable numbers', () => {
  for (const s of [...RIDER_GUIDE, ...CAPTAIN_GUIDE]) for (const b of [s.title, s.body]) assert.ok(!/Rs\s?\d|\d+(\.\d+)?x\b|\d+\s?%/.test(b.en + b.ur), s.id);
});
