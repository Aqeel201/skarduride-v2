// Amazon Appstore build (STORE=amazon): own versionCode, no OTA, store flag for the JS (hides APK updater + Google sign-in).
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const base = require('../app.json').expo;
function cfg(env: Record<string, string | undefined>) {
  const keep = { STORE: process.env.STORE, APP_VARIANT: process.env.APP_VARIANT };
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  delete require.cache[require.resolve('../app.config.js')];
  try { return require('../app.config.js')({ config: JSON.parse(JSON.stringify(base)) }); }
  finally { for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}
test('amazon rider build: same package, higher versionCode, OTA off, store flag set', () => {
  const gh = cfg({ STORE: undefined, APP_VARIANT: undefined });
  const az = cfg({ STORE: 'amazon', APP_VARIANT: undefined });
  assert.strictEqual(az.android.package, 'com.skarduride.app');
  assert.notStrictEqual(az.android.versionCode, gh.android.versionCode); // Amazon keeps its own line (same package; GitHub 2.3.10 = vc27, Amazon 2.3.10-amazon = vc26)
  assert.strictEqual(az.version, '2.3.10-amazon');
  assert.strictEqual(az.updates.enabled, false);
  assert.strictEqual(az.runtimeVersion, undefined);
  assert.strictEqual(az.extra.store, 'amazon');
  // no self-updater on Amazon: the install permission is stripped from the manifest
  assert.ok(az.android.blockedPermissions.includes('android.permission.REQUEST_INSTALL_PACKAGES'));
});
test('GitHub builds (rider + Captain) declare REQUEST_INSTALL_PACKAGES for the in-app updater', () => {
  for (const v of [undefined, 'captain']) {
    const c = cfg({ STORE: undefined, APP_VARIANT: v });
    assert.ok(c.android.permissions.includes('REQUEST_INSTALL_PACKAGES'));
    assert.ok(!(c.android.blockedPermissions || []).includes('android.permission.REQUEST_INSTALL_PACKAGES'));
  }
  assert.strictEqual(cfg({ STORE: undefined, APP_VARIANT: 'captain' }).android.versionCode, 15); // Captain 1.1.12
});
test('GitHub build unchanged: no store flag, OTA still on', () => {
  const gh = cfg({ STORE: undefined, APP_VARIANT: undefined });
  assert.strictEqual(gh.extra.store, undefined);
  assert.strictEqual(gh.updates.enabled, true);
  assert.strictEqual(gh.android.versionCode, 28);
});
test('Captain has an Amazon build too (22 Dec 2026); unknown stores are ignored', () => {
  const caz = cfg({ STORE: 'amazon', APP_VARIANT: 'captain' });
  assert.strictEqual(caz.extra.store, 'amazon'); assert.strictEqual(caz.version, '1.1.10-amazon'); assert.strictEqual(caz.android.versionCode, 13);
  assert.strictEqual(cfg({ STORE: 'foo', APP_VARIANT: undefined }).extra.store, undefined);
});
