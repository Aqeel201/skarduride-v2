#!/usr/bin/env node
// Pre-build guard (v2.3): Captain 1.0.0 shipped without google-services.json, so it could never get a push token.
// Checks, for each app variant, that the resolved Expo config carries googleServicesFile, an EAS projectId,
// and that google-services.json has a Firebase client for that variant's package.
//   node scripts/check-push-config.js            -> both variants
//   node scripts/check-push-config.js captain    -> one variant
// Exit 1 on any problem (build-apk.sh runs this unless ALLOW_NO_PUSH=1).
const fs = require('fs');
const path = require('path');

function resolve(variant) {
  const prev = process.env.APP_VARIANT;
  process.env.APP_VARIANT = variant;
  delete require.cache[require.resolve('../app.config.js')];
  const base = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'app.json'), 'utf8')).expo;
  const cfg = require('../app.config.js')({ config: base });
  if (prev === undefined) delete process.env.APP_VARIANT; else process.env.APP_VARIANT = prev;
  return cfg;
}

function check(variant) {
  const problems = [];
  const cfg = resolve(variant);
  const pkg = cfg.android && cfg.android.package;
  const gs = cfg.android && cfg.android.googleServicesFile;
  if (!gs) problems.push('android.googleServicesFile missing (put google-services.json in app/)');
  else {
    const file = path.resolve(__dirname, '..', gs);
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      const pkgs = (j.client || []).map(c => c.client_info && c.client_info.android_client_info && c.client_info.android_client_info.package_name);
      if (!pkgs.includes(pkg)) problems.push(`google-services.json has no Firebase app for ${pkg} (has: ${pkgs.join(', ') || 'none'})`);
    } catch (e) { problems.push('google-services.json unreadable: ' + e.message); }
  }
  if (!(cfg.extra && cfg.extra.eas && cfg.extra.eas.projectId)) problems.push('EAS projectId missing (extra.eas.projectId)');
  if (!(cfg.extra && cfg.extra.pushReady)) problems.push('extra.pushReady is false');
  if (!(cfg.plugins || []).some(p => (Array.isArray(p) ? p[0] : p) === 'expo-notifications')) problems.push('expo-notifications plugin missing');
  return { variant, pkg, version: cfg.version, versionCode: cfg.android && cfg.android.versionCode, problems };
}

if (require.main === module) {
  const want = process.argv[2] ? [process.argv[2]] : ['customer', 'captain'];
  let bad = 0;
  for (const v of want) {
    const r = check(v);
    console.log(`${r.problems.length ? 'FAIL' : 'PASS'} push config ${r.variant} (${r.pkg} ${r.version}/${r.versionCode})${r.problems.length ? ': ' + r.problems.join('; ') : ''}`);
    bad += r.problems.length;
  }
  process.exit(bad ? 1 : 0);
}
module.exports = { check, resolve };
