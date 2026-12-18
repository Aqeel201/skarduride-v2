# OTA updates (expo-updates)

Both Android apps can receive JavaScript/asset fixes **without a new APK**, through Expo Updates (EAS Update, free plan: 1,000 monthly active users per account).

| App | Package | EAS project (owner `skarduride-team`) | Channel | Runtime version |
|---|---|---|---|---|
| SkarduRide (rider) | `com.skarduride.app` | `738601a8-db06-409f-94e4-d2e77375d67d` | `rider-production` | = app version (first: `2.3.1`) |
| SkarduRide Captain | `com.skarduride.captain` | `198b0be9-5800-4d83-ae80-49a8625ee1ff` | `captain-production` | = app version (first: `1.1.1`) |

The apps are separate EAS projects **and** use separate channels, so a rider update can never reach the Captain app or the other way round.

**How the phone gets it:** on every launch the app opens immediately with what it already has (`fallbackToCacheTimeout: 0`), checks for an update in the background (`checkAutomatically: ON_LOAD`), downloads it, and uses it from the **next** launch. If an update crashes on start, expo-updates rolls back to the last working bundle automatically.

APKs older than Rider 2.3.1 / Captain 1.1.1 have no expo-updates and never receive OTA updates; they still update by APK.

## Push an update

```bash
cd app
export EXPO_TOKEN=...                 # robot token "hark-skarduride" (skarduride-team), never commit it
./scripts/ota-update.sh rider   "Short description"
./scripts/ota-update.sh captain "Short description"
```

The script sets `APP_VARIANT`, checks the resolved channel and then runs
`eas update --channel <app>-production --platform android --input-dir dist-ota` (dist-ota, because `dist/` holds the locally built APKs). The same commands work by hand:

```bash
APP_VARIANT=customer npx eas-cli update --channel rider-production   --platform android --input-dir dist-ota --environment production --message "..."
APP_VARIANT=captain  npx eas-cli update --channel captain-production --platform android --input-dir dist-ota --environment production --message "..."
```

Rollback: `npx eas-cli update:republish` an earlier update to the same channel (or `eas update:rollback`), done per app with the right `APP_VARIANT`.

## What can go OTA

- JavaScript/TypeScript code: screens, UI, logic, texts/translations, bug fixes, API calls
- Images, fonts and other assets bundled through JS
- Anything that only uses native modules **already inside** the installed APK

Keep the backend backward compatible as always: an OTA update reaches only phones running the matching APK version, and other phones stay on older versions.

## What needs a NEW APK (version bump)

- Adding/removing/upgrading a native module (any package with Android code, e.g. a new `expo-*` module, `react-native-webrtc` upgrade)
- Permission changes (`android.permissions` / `blockedPermissions` in `app.json`)
- Expo SDK or React Native upgrade
- Any change in `app.json` / `app.config.js` native config: package name, icon, splash, `google-services.json`, plugins, scheme, versionCode
- A runtime-version change. Because `runtimeVersion` follows the app version, **every new APK version starts a new runtime**: after shipping Rider 2.3.2, push OTA updates for it from the 2.3.2 code; 2.3.1 phones keep getting only 2.3.1 updates.

Rule of thumb: if `npx expo prebuild` would produce a different `android/` folder, it needs an APK.

## Release flow (unchanged)

New APKs are still built locally (`scripts/build-apk.sh`, same upload keystore) and released on GitHub; `/api/app/version` (backend/src/appVersion.js) still drives the in-app "update available" banner for APK updates. From Rider 2.3.4 / Captain 1.1.4 the APK is downloaded and installed inside the app (docs/IN_APP_UPDATE.md); the `apkUrl` must be a direct APK download link. OTA updates do not touch `/api/app/version`.
