// 22 Dec 2026 saved places (Home / Work) + recent destinations: pure helpers (app/src/places/logic.ts) + wiring checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chips, EMPTY, find, normalize, samePlace, saveBody, savedMatch, shortName, toPlace } from '../src/places/logic.ts';
import { en, ur } from '../src/i18n/strings.ts';

const home = { id: 'h1', kind: 'home', label: 'Home', name: 'Kushmarah, Skardu', lat: 35.2824, lng: 75.6128 };
const work = { id: 'w1', kind: 'work', label: 'Work', name: 'University of Baltistan', lat: 35.3019, lng: 75.6391 };
const ammi = { id: 'o1', kind: 'other', label: 'Ammi ka ghar', name: 'Hussainabad', lat: 35.3101, lng: 75.6702 };
const recent = [
  { name: 'Skardu International Airport, Skardu, Gilgit-Baltistan', lat: 35.33881, lng: 75.53655, lastAt: '2026-12-21T10:00:00Z', count: 3 },
  { name: 'Yadgar Chowk', lat: 35.30098, lng: 75.63017, lastAt: '2026-12-20T10:00:00Z', count: 1 },
  { name: 'Shangrila Resort', lat: 35.42756, lng: 75.45574, lastAt: '2026-12-19T10:00:00Z', count: 1 },
];
const data = normalize({ enabled: true, saved: [home, work, ammi], recent, maxOther: 5 });

test('old server / switched off / junk -> nothing shown', () => {
  assert.deepEqual(normalize(undefined), EMPTY);
  assert.deepEqual(normalize({ enabled: false, saved: [home] }), EMPTY);
  assert.deepEqual(normalize({ error: 'Not found' }), EMPTY);
  const n = normalize({ enabled: true, saved: [home, { id: 'x', kind: 'hotel', lat: 1, lng: 2 }, { id: 'y', kind: 'work', lat: 'a' }], recent: [{ name: 'x' }] });
  assert.equal(n.saved.length, 1); assert.equal(n.recent.length, 0);
  assert.deepEqual(chips(EMPTY, { home: 'Home', work: 'Work' }), []);
});
test('Home chips: Home, Work, named places, then 2 recent trips', () => {
  const c = chips(data, { home: 'Ghar', work: 'Kaam' });
  assert.deepEqual(c.map(x => x.label), ['Ghar', 'Kaam', 'Ammi ka ghar', 'Skardu International…', 'Yadgar Chowk']);
  assert.deepEqual(c.map(x => x.icon), ['🏠', '💼', '⭐', '🕘', '🕘']);
  assert.deepEqual(c[0].place, { name: 'Kushmarah, Skardu', lat: 35.2824, lng: 75.6128 });
  assert.equal(chips(data, { home: 'H', work: 'W' }, 0).length, 3);
});
test('find / toPlace / short names', () => {
  assert.equal(find(data, 'home')!.id, 'h1');
  assert.equal(find(normalize({ enabled: true, saved: [home], recent: [] }), 'work'), null);
  assert.deepEqual(Object.keys(toPlace(ammi)).sort(), ['lat', 'lng', 'name']);
  assert.equal(shortName('Yadgar Chowk, Skardu'), 'Yadgar Chowk');
  assert.equal(shortName('A very very long place name here'), 'A very very long plac…');
  assert.equal(shortName(''), '');
});
test('same place within 150 m (matches the server), saved match', () => {
  assert.ok(samePlace(home, { lat: 35.2830, lng: 75.6128 }));   // ~65 m
  assert.ok(!samePlace(home, { lat: 35.2850, lng: 75.6128 }));  // ~290 m
  assert.equal(savedMatch(data, { lat: 35.3019, lng: 75.6392 })!.kind, 'work');
  assert.equal(savedMatch(data, { lat: 35.0, lng: 75.0 }), null);
});
test('save body: trimmed name, rounded coordinates, fallback name', () => {
  assert.deepEqual(saveBody({ name: '  Kushmarah  ', lat: 35.282412345, lng: 75.61281234 }), { name: 'Kushmarah', lat: 35.282412, lng: 75.612812 });
  assert.equal(saveBody({ name: '', lat: 1, lng: 2 }).name, 'Pinned location');
});
test('every saved-places string exists in English and Roman Urdu', () => {
  const keys = Object.keys(en).filter(k => k.startsWith('pl.'));
  assert.ok(keys.length >= 18);
  for (const k of keys) assert.ok((ur as any)[k] && (ur as any)[k].length > 0, k);
  assert.equal((en as any)['pl.home'], 'Home'); assert.equal((ur as any)['pl.home'], 'Ghar');
});
test('wiring: app sends the places feature, rider search shows saved places, captain sees toward-home + My home', () => {
  const client = fs.readFileSync(new URL('../src/api/client.ts', import.meta.url), 'utf8');
  assert.match(client, /'X-SR-Features': '[^']*\bschedule,places\b/);
  const pass = fs.readFileSync(new URL('../src/screens/PassengerScreen.tsx', import.meta.url), 'utf8');
  assert.ok(pass.includes('<PlaceChips') && /saved\n\s*\/>/.test(pass));
  const cap = fs.readFileSync(new URL('../src/screens/CaptainScreen.tsx', import.meta.url), 'utf8');
  assert.ok(cap.includes('<TowardHomeChip r={r} />') && cap.includes('<CaptainHomeCard') && cap.includes('saveAs="home"'));
});
