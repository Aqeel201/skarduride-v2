#!/usr/bin/env bash
# Builds a signed release APK locally: ./scripts/build-apk.sh
# Needs JDK 17, ANDROID_HOME, and (optional) signing props in ~/.gradle/gradle.properties.
set -euo pipefail
cd "$(dirname "$0")/.."
npx expo prebuild --platform android --clean --no-install
cd android
./gradlew assembleRelease -x lint --no-daemon --console=plain
mkdir -p ../dist
cp app/build/outputs/apk/release/app-release.apk ../dist/SkarduRide-v2.apk
echo "APK: $(pwd)/../dist/SkarduRide-v2.apk"
