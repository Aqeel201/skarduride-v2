// Captain rates the rider (Dec 2026): node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BAD_TAGS, buildRating, GOOD_TAGS, shouldOffer, tagsFor, toggleTag } from '../src/rating/rateLogic.ts';
import { en, ur } from '../src/i18n/strings.ts';

test('no tags before stars, praise for 4-5, problems for 1-3', () => {
  assert.deepEqual(tagsFor(0), []);
  assert.deepEqual(tagsFor(5), GOOD_TAGS); assert.deepEqual(tagsFor(4), GOOD_TAGS);
  assert.deepEqual(tagsFor(3), BAD_TAGS); assert.deepEqual(tagsFor(1), BAD_TAGS);
});
test('toggle adds and removes a tag', () => {
  assert.deepEqual(toggleTag([], 'polite'), ['polite']);
  assert.deepEqual(toggleTag(['polite', 'ready'], 'polite'), ['ready']);
});
test('payload keeps only tags that fit the stars, trims and drops an empty comment', () => {
  assert.deepEqual(buildRating(2, ['polite', 'rude'], '  late  '), { stars: 2, tags: ['rude'], comment: 'late' });
  assert.deepEqual(buildRating(5, ['polite'], '   '), { stars: 5, tags: ['polite'] });
  assert.equal(buildRating(5, [], 'x'.repeat(300)).comment!.length, 200);
});
test('offered once per ride', () => {
  const h = new Set(['a']);
  assert.equal(shouldOffer('a', h, null), false);
  assert.equal(shouldOffer('b', h, null), true);
  assert.equal(shouldOffer('b', h, 'b'), false);
  assert.equal(shouldOffer(undefined, h, null), false);
});
test('every tag and sheet string exists in English and Roman Urdu', () => {
  const keys = [...GOOD_TAGS, ...BAD_TAGS].map(k => `rr.tag.${k}`).concat(['rr.title', 'rr.sub', 'rr.comment', 'rr.submit', 'rr.youRated']);
  for (const k of keys) { assert.ok((en as any)[k], 'en ' + k); assert.ok((ur as any)[k], 'ur ' + k); }
});
test('tag keys match the server list', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../../backend/src/riderRating.js', import.meta.url), 'utf8');
  const m = src.match(/const TAGS = \[([^\]]+)\]/);
  assert.ok(m);
  const server = m![1].split(',').map(s => s.trim().replace(/'/g, ''));
  assert.deepEqual([...GOOD_TAGS, ...BAD_TAGS], server);
});
