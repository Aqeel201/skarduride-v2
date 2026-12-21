// 18 Dec 2026: one support email everywhere (apps, website, store texts); his personal number/email no longer shown as support.
import { test } from 'node:test';
import assert from 'node:assert';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SUPPORT_EMAIL, supportMailto } from '../src/config.ts';

test('support email + mailto', () => {
  assert.equal(SUPPORT_EMAIL, 'skarduride.support@gmail.com');
  assert.equal(supportMailto('SkarduRide support'), 'mailto:skarduride.support@gmail.com?subject=SkarduRide%20support');
});

const root = new URL('../../', import.meta.url).pathname;
const SKIP = new Set(['node_modules', '.git', 'dist', 'dist-ota', 'android', 'ios', '.expo', 'test', 'help', 'assets']);
function walk(dir: string, out: string[]) {
  for (const n of readdirSync(dir)) {
    if (SKIP.has(n)) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|js|html|txt|md|json)$/.test(n) && !n.endsWith('lock.json')) out.push(p);
  }
  return out;
}
test('no old support contacts left in apps, website, store texts, docs', () => {
  const bad = /aqeelah633@gmail\.com|aqeelah3076@gmail\.com|team\.mediapp@gmail\.com|9535156/;
  // 21 Dec 2026 (Safepay merchant review, Aqeel's request): the website pages must show a business contact number, so the
  // number is allowed in backend/public/*.html only. Personal emails stay banned everywhere; the apps never show the number.
  const webOnly = /aqeelah633@gmail\.com|aqeelah3076@gmail\.com|team\.mediapp@gmail\.com/;
  const isWeb = (f: string) => f.includes('/backend/public/') && f.endsWith('.html');
  const hits = walk(root, []).filter(f => (isWeb(f) ? webOnly : bad).test(readFileSync(f, 'utf8')));
  assert.deepEqual(hits, []);
});
test('website pages and in-app support show the new email; 1122 button kept', () => {
  for (const p of ['index', 'contact', 'privacy', 'terms', 'refund', 'pricing'])
    assert.ok(readFileSync(join(root, 'backend/public', p + '.html'), 'utf8').includes(SUPPORT_EMAIL), p);
  const prof = readFileSync(join(root, 'app/src/screens/ProfileScreen.tsx'), 'utf8');
  assert.ok(prof.includes("tel:1122") && prof.includes('supportMailto(') && prof.includes('{SUPPORT_EMAIL}'));
  assert.ok(readFileSync(join(root, 'app/src/help/HelpGuide.tsx'), 'utf8').includes('supportMailto('));
});
