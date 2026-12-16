#!/usr/bin/env bash
# Push an over-the-air (OTA) JS/asset update to ONE app.
#   ./scripts/ota-update.sh rider   "Fix fare text on home screen"
#   ./scripts/ota-update.sh captain "Earnings card spacing"
# Needs EXPO_TOKEN (robot token of the skarduride-team Expo account) in the environment.
# The update only reaches installed APKs whose versionName == the version in app.config.js
# (runtimeVersion policy "appVersion"). See docs/OTA.md.
set -euo pipefail
cd "$(dirname "$0")/.."
APPNAME="${1:-}"; MSG="${2:-}"
case "$APPNAME" in
  rider)   export APP_VARIANT=customer; CHANNEL=rider-production ;;
  captain) export APP_VARIANT=captain;  CHANNEL=captain-production ;;
  *) echo "usage: $0 rider|captain \"message\""; exit 1 ;;
esac
[ -n "$MSG" ] || { echo "give a short message describing the update"; exit 1; }
[ -n "${EXPO_TOKEN:-}" ] || { echo "EXPO_TOKEN is not set"; exit 1; }
# Safety: confirm the resolved config points at the expected channel before publishing.
GOT=$(npx expo config --type public --json | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const c=JSON.parse(s);console.log(c.updates.requestHeaders['expo-channel-name']+' '+c.runtimeVersion.policy+' '+c.version+' '+c.android.package)})")
echo "config: $GOT"
case "$GOT" in "$CHANNEL "*) ;; *) echo "channel mismatch, refusing"; exit 1 ;; esac
# Export into dist-ota/ (dist/ holds the locally built APKs and must not be wiped by expo export).
npx --yes eas-cli@latest update --channel "$CHANNEL" --platform android --message "$MSG" --input-dir dist-ota --environment production --non-interactive
