// Expo config plugin: build tweaks for Linux build hosts (incl. arm64 hosts running x86-64 tools via emulation).
// - Points react { hermesCommand } at the Linux x64 hermesc shipped in node_modules (the %OS-BIN%
//   auto-detection fails on non-x64 Linux with "OS not recognized").
// - Builds native code for armeabi-v7a + arm64-v8a (32-bit + 64-bit), so 32-bit devices such as
//   Amazon Fire tablets are supported (Amazon Appstore rejects arm64-only APKs for them).
//   ndk.abiFilters also keeps the partial x86/x86_64 libs from prebuilt AARs out of the APK.
// - Declares location hardware and portrait screen as optional (<uses-feature required="false">), so
//   devices without GPS such as Amazon Fire tablets are not filtered out by app stores. Location
//   permissions otherwise imply android.hardware.location(.gps/.network) as required; the same goes for
//   the camera (CAMERA permission for KYC photos; photos can also be picked from the gallery).
const { withAppBuildGradle, withGradleProperties, withAndroidManifest } = require('expo/config-plugins');

const OPTIONAL_FEATURES = [
  'android.hardware.location',
  'android.hardware.location.gps',
  'android.hardware.location.network',
  'android.hardware.screen.portrait',
  // CAMERA permission (driver verification photos) would otherwise imply a required camera.
  'android.hardware.camera',
  'android.hardware.camera.autofocus',
];

const ABIS = 'armeabi-v7a,arm64-v8a';

module.exports = function withAndroidBuildTweaks(config) {
  config = withAppBuildGradle(config, cfg => {
    let g = cfg.modResults.contents.replace('/hermesc/%OS-BIN%/hermesc', '/hermesc/linux64-bin/hermesc');
    if (!g.includes('abiFilters')) {
      const filters = ABIS.split(',').map(a => `"${a}"`).join(', ');
      g = g.replace(/(defaultConfig \{\n)/, `$1        ndk { abiFilters ${filters} }\n`);
    }
    cfg.modResults.contents = g;
    return cfg;
  });
  config = withGradleProperties(config, cfg => {
    const props = cfg.modResults.filter(p => !(p.type === 'property' && p.key === 'reactNativeArchitectures'));
    props.push({ type: 'property', key: 'reactNativeArchitectures', value: ABIS });
    cfg.modResults = props;
    return cfg;
  });
  config = withAndroidManifest(config, cfg => {
    const manifest = cfg.modResults.manifest;
    const features = (manifest['uses-feature'] || []).filter(
      f => !OPTIONAL_FEATURES.includes(f.$['android:name']),
    );
    for (const name of OPTIONAL_FEATURES) {
      features.push({ $: { 'android:name': name, 'android:required': 'false' } });
    }
    manifest['uses-feature'] = features;
    return cfg;
  });
  return config;
};
