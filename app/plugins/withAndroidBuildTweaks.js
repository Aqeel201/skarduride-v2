// Expo config plugin: build tweaks for Linux build hosts (incl. arm64 hosts running x86-64 tools via emulation).
// - Points react { hermesCommand } at the Linux x64 hermesc shipped in node_modules (the %OS-BIN%
//   auto-detection fails on non-x64 Linux with "OS not recognized").
// - Builds native code for arm64-v8a only (covers practically all phones in use today, smaller APK).
const { withAppBuildGradle, withGradleProperties } = require('expo/config-plugins');

const ABIS = 'arm64-v8a';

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
