#!/usr/bin/env bash
# Builds a signed release APK locally:
#   ./scripts/build-apk.sh            -> SkarduRide (rider, com.skarduride.app)
#   APP_VARIANT=captain ./scripts/build-apk.sh -> SkarduRide Captain (com.skarduride.captain)
# Needs JDK 17, ANDROID_HOME, and (optional) signing props in ~/.gradle/gradle.properties.
# Push needs app/google-services.json (both packages) — checked first; ALLOW_NO_PUSH=1 skips the check.
set -euo pipefail
cd "$(dirname "$0")/.."
VARIANT="${APP_VARIANT:-customer}"
if [ "${ALLOW_NO_PUSH:-}" != "1" ]; then node scripts/check-push-config.js "$VARIANT"; fi
APP_VARIANT="$VARIANT" npx expo prebuild --platform android --clean --no-install
test -f android/app/google-services.json || [ "${ALLOW_NO_PUSH:-}" = "1" ] || { echo "google-services.json was not copied into android/app"; exit 1; }
cd android
./gradlew assembleRelease -x lint --no-daemon --console=plain
mkdir -p ../dist
NAME=$([ "$VARIANT" = "captain" ] && echo SkarduRide-Captain || echo SkarduRide)
VER=$(cd .. && APP_VARIANT="$VARIANT" node -e "const c=require('./scripts/check-push-config.js').resolve(process.env.APP_VARIANT);console.log(c.version)")
cp app/build/outputs/apk/release/app-release.apk "../dist/$NAME-v$VER.apk"
echo "APK: $(pwd)/../dist/$NAME-v$VER.apk"
