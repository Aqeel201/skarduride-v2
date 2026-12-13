// Expo config plugin: build tweaks for Linux build hosts (incl. arm64 hosts running x86-64 tools via emulation).
// - Points react { hermesCommand } at the Linux x64 hermesc shipped in node_modules (the %OS-BIN%
//   auto-detection fails on non-x64 Linux with "OS not recognized").
// - Builds native code for armeabi-v7a + arm64-v8a (32-bit + 64-bit), so 32-bit devices such as
//   Amazon Fire tablets are supported (Amazon Appstore rejects arm64-only APKs for them).
const { withAppBuildGradle, withGradleProperties } = require('expo/config-plugins');

const ABIS = 'armeabi-v7a,arm64-v8a';

module.exports = function withAndroidBuildTweaks(config) {
  config = withAppBuildGradle(config, cfg => {
    cfg.modResults.contents = cfg.modResults.contents.replace('/hermesc/%OS-BIN%/hermesc', '/hermesc/linux64-bin/hermesc');
    return cfg;
  });
  config = withGradleProperties(config, cfg => {
    const props = cfg.modResults.filter(p => !(p.type === 'property' && p.key === 'reactNativeArchitectures'));
    props.push({ type: 'property', key: 'reactNativeArchitectures', value: ABIS });
    cfg.modResults = props;
    return cfg;
  });
  return config;
};
