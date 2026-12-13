// Expo config plugin: signs release builds with an upload keystore whose location and
// passwords come from Gradle properties (e.g. ~/.gradle/gradle.properties), never from the repo.
//   SKARDURIDE_STORE_FILE, SKARDURIDE_STORE_PASSWORD, SKARDURIDE_KEY_ALIAS, SKARDURIDE_KEY_PASSWORD
// Without them, release builds fall back to the debug keystore (installable, not store-ready).
const { withAppBuildGradle } = require('expo/config-plugins');

const SIGNING = `
        release {
            if (project.hasProperty('SKARDURIDE_STORE_FILE')) {
                storeFile file(SKARDURIDE_STORE_FILE)
                storePassword SKARDURIDE_STORE_PASSWORD
                keyAlias SKARDURIDE_KEY_ALIAS
                keyPassword SKARDURIDE_KEY_PASSWORD
            }
        }`;

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, cfg => {
    let g = cfg.modResults.contents;
    if (!g.includes('SKARDURIDE_STORE_FILE')) {
      g = g.replace(/signingConfigs \{/, `signingConfigs {${SIGNING}`);
      g = g.replace(
        /(release \{[^}]*?)signingConfig signingConfigs\.debug/,
        "$1signingConfig project.hasProperty('SKARDURIDE_STORE_FILE') ? signingConfigs.release : signingConfigs.debug",
      );
    }
    cfg.modResults.contents = g;
    return cfg;
  });
};
