// 18 Dec 2026: walkthrough videos in the How-to-use guide: one per app, hosted on the backend, played in a WebView.
import { test } from 'node:test';
import assert from 'node:assert';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { GUIDE_VIDEOS, clock, videoFor, videoHtml } from '../src/help/guideVideo.ts';

test('each app has its own video, poster and length', () => {
  assert.ok(videoFor('customer').url.endsWith('/help/rider-guide.mp4'));
  assert.ok(videoFor('captain').url.endsWith('/help/captain-guide.mp4'));
  for (const v of Object.values(GUIDE_VIDEOS)) {
    assert.ok(v.url.startsWith('https://skarduride-v2.vercel.app/help/'), v.url);
    assert.ok(v.poster.endsWith('.jpg'));
    assert.ok(v.seconds >= 45 && v.seconds <= 120);
  }
  assert.strictEqual(clock(75), '1:15'); assert.strictEqual(clock(88), '1:28'); assert.strictEqual(clock(60), '1:00');
});
test('the files the URLs point to ship with the backend and stay small', () => {
  for (const v of Object.values(GUIDE_VIDEOS)) for (const u of [v.url, v.poster]) {
    const f = new URL('../../backend/public' + new URL(u).pathname, import.meta.url);
    assert.ok(existsSync(f), u);
    if (u.endsWith('.mp4')) assert.ok(statSync(f).size < 8 * 1024 * 1024, u);
  }
  for (const p of ['video-rider', 'video-captain']) {
    const f = new URL(`../assets/help/${p}.webp`, import.meta.url);
    assert.ok(existsSync(f) && statSync(f).size < 60 * 1024, p);
  }
});
test('player HTML plays inline and reports errors back to the app', () => {
  const h = videoHtml(videoFor('customer'));
  assert.ok(h.includes('playsinline') && h.includes('controls') && h.includes('autoplay'));
  assert.ok(h.includes(videoFor('customer').url));
  assert.ok(h.includes("post('error')") && h.includes('ReactNativeWebView'));
  assert.ok(!h.includes('<script src'), 'no external scripts');
});
test('the card uses only modules already in the native build (OTA-safe)', () => {
  const src = readFileSync(new URL('../src/help/GuideVideoCard.tsx', import.meta.url), 'utf8');
  const imports = [...src.matchAll(/from '([^']+)'/g)].map(m => m[1]).filter(m => !m.startsWith('.'));
  for (const m of imports) assert.ok(['react', 'react-native', 'react-native-webview'].includes(m), m);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.dependencies['react-native-webview']);
  assert.ok(!pkg.dependencies['expo-video'] && !pkg.dependencies['expo-av'], 'no new native video module');
  const guide = readFileSync(new URL('../src/help/HelpGuide.tsx', import.meta.url), 'utf8');
  assert.ok(guide.includes('<GuideVideoCard />'));
});
test('video card strings exist in English and Roman Urdu', async () => {
  const { en, ur } = await import('../src/i18n/strings.ts');
  for (const k of ['hv.title', 'hv.sub', 'hv.play', 'hv.loading', 'hv.error', 'hv.retry', 'hv.close', 'hv.browser'] as const) {
    assert.ok(en[k] && ur[k] && en[k] !== ur[k], k);
  }
});
