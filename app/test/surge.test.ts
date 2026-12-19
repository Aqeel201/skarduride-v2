// 18 Dec 2026 demand pricing (surge) + quiet time: badges, consent retry, captain busy areas, map heat. node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { acceptedMultiplier, heatForMap, HEAT_COLORS, isQuietReward, isWelcomeReward, multLabel, surgeBadge, surgeChange, surgeExtra, topZones } from '../src/surge/logic.ts';
import { en, ur, urErrors } from '../src/i18n/strings.ts';
import type { DemandZone } from '../src/types.ts';

register('data:text/javascript,' + encodeURIComponent(
  "export async function resolve(s, c, n) { try { return await n(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[cm]?[jt]sx?$/.test(s)) return n(s + '.ts', c); throw e; } }"));
const { mapHtml } = await import('../src/map/mapHtml.ts');

test('multiplier label', () => {
  assert.equal(multLabel(1.25), '1.25x'); assert.equal(multLabel(1.5), '1.5x'); assert.equal(multLabel(1), '1x'); assert.equal(multLabel(0.9), '0.9x');
  assert.equal(multLabel(1.3000000001), '1.3x');
});

test('rider badge: high / busy / quiet / none', () => {
  assert.equal(surgeBadge(null), null);
  assert.equal(surgeBadge({ multiplier: 1, level: 'normal' }), null);
  assert.deepEqual(surgeBadge({ multiplier: 1.5, level: 'high' }), { tone: 'high', key: 'sg.high', mult: '1.5x', pct: 50 });
  assert.deepEqual(surgeBadge({ multiplier: 1.1, level: 'busy' }), { tone: 'busy', key: 'sg.busy', mult: '1.1x', pct: 10 });
  assert.deepEqual(surgeBadge({ multiplier: 0.9, level: 'quiet' }), { tone: 'quiet', key: 'sg.quiet', mult: '0.9x', pct: 10 });
  assert.equal(surgeBadge({ multiplier: NaN, level: 'busy' }), null);
});

test('booking consent: accepted multiplier + 409 surgeChanged parsing', () => {
  assert.equal(acceptedMultiplier(null), 1);
  assert.equal(acceptedMultiplier({ surge: { multiplier: 1.25, level: 'busy' } }), 1.25);
  assert.equal(acceptedMultiplier({ surge: { multiplier: 0.9, level: 'quiet' } }), 1); // quiet never needs consent
  assert.equal(acceptedMultiplier({}), 1);
  const err = { status: 409, data: { surgeChanged: true, surge: { multiplier: 1.35, level: 'high', fare: 430, baseFare: 320 } } };
  assert.deepEqual(surgeChange(err), { multiplier: 1.35, fare: 430, baseFare: 320 });
  assert.equal(surgeChange({ status: 409, data: { error: 'You already have an active ride' } }), null);
  assert.equal(surgeChange({ status: 400, data: { surgeChanged: true, surge: { multiplier: 1.2, fare: 300 } } }), null);
  assert.equal(surgeChange(null), null);
});

test('quiet-time vs welcome rewards are told apart (no confetti / no n-of-3 for quiet)', () => {
  assert.equal(isQuietReward({ discount: 30, reward: { kind: 'quiet' } }), true);
  assert.equal(isWelcomeReward({ discount: 30, reward: { kind: 'quiet' } }), false);
  assert.equal(isWelcomeReward({ discount: 150, reward: { kind: 'welcome', n: 1, of: 3 } }), true);
  assert.equal(isQuietReward({ discount: 150, reward: { kind: 'welcome', n: 1, of: 3 } }), false);
  assert.equal(isQuietReward({ discount: 0, reward: { kind: 'quiet' } }), false);
  assert.equal(isWelcomeReward({}), false);
});

const Z = (o: Partial<DemandZone>): DemandZone => ({ name: 'Yadgar Chowk', lat: 35.3, lng: 75.63, multiplier: 1.25, level: 'busy', requests: 4, captains: 2, awayKm: 2, ...o });
test('captain busy areas: hottest first, nearest on a tie, only > 1x, max 3', () => {
  const list = [Z({ name: 'A', multiplier: 1.1, awayKm: 1 }), Z({ name: 'B', multiplier: 1.5, awayKm: 6 }), Z({ name: 'C', multiplier: 1.25, awayKm: 3 }),
    Z({ name: 'D', multiplier: 1.25, awayKm: 1 }), Z({ name: 'E', multiplier: 1, level: 'normal' })];
  assert.deepEqual(topZones(list).map(z => z.name), ['B', 'D', 'C']);
  assert.deepEqual(topZones(list, 10).map(z => z.name), ['B', 'D', 'C', 'A']);
  assert.deepEqual(topZones(null), []);
});

test('captain surge extra + map heat colours', () => {
  assert.equal(surgeExtra({ fare: 400, surge: { multiplier: 1.25, baseFare: 320 } }), 80);
  assert.equal(surgeExtra({ fare: 320 }), 0);
  assert.equal(surgeExtra({ fare: 320, surge: { multiplier: 0.9, baseFare: 320 } }), 0);
  const h = heatForMap([Z({ multiplier: 1.5 }), Z({ multiplier: 1.1, lat: 35.31 }), Z({ multiplier: 1, lat: 35.32 })]);
  assert.equal(h.length, 2);
  assert.deepEqual(h[0], { lat: 35.3, lng: 75.63, color: HEAT_COLORS.high, label: '1.5x' });
  assert.equal(h[1].color, HEAT_COLORS.busy);
});

test('map page draws busy areas (heat source + labels) and redraws after a style reload', () => {
  const html = mapHtml('e', false);
  assert.match(html, /addSource\('heat'/);
  assert.match(html, /heat-fill/);
  assert.match(html, /setHeat\(s\.heat\)/);
  assert.match(html, /heatKey = ''/);
});

test('strings: every sg.* key in English and Roman Urdu with the same placeholders', () => {
  const keys = Object.keys(en).filter(k => k.startsWith('sg.'));
  assert.ok(keys.length >= 15);
  for (const k of keys) {
    const ph = (s: string) => (s.match(/\{\w+\}/g) || []).sort().join(',');
    assert.ok((ur as any)[k], 'ur ' + k);
    assert.equal(ph((ur as any)[k]), ph((en as any)[k]), 'placeholders ' + k);
  }
  assert.ok(urErrors['Fares went up because of high demand. Please check the new fare.']);
});

test('apps announce the feature (X-SR-Features surge) and send the multiplier they showed', () => {
  const client = readFileSync(new URL('../src/api/client.ts', import.meta.url), 'utf8');
  assert.match(client, /'X-SR-Features': 'chat,call,rewards,manualpay,waitotp,surge(,[a-z]+)*'/);
  assert.match(client, /surgeAccepted(,| \})/);
  assert.match(client, /\/captain\/demand/);
});
