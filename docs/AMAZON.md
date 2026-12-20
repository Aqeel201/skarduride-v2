# Amazon Appstore build

Fire OS has no Google Play services and blocks sideloaded APK updates, so the Amazon build differs from the GitHub APK:

- `STORE=amazon` (rider app only; ignored for `APP_VARIANT=captain`), see `app/app.config.js` `STORES`.
- Own version line: `2.3.8-amazon` / versionCode 24 next (GitHub line is 2.3.8 / 23 since 21 Dec 2026; 2.3.7-amazon would be 22, not built; 2.3.6-amazon was 20, not built) (2.3.2-amazon was vc12, 2.3.3-amazon vc14, 2.3.4-amazon vc16 (not built); GitHub line is 2.3.5 / 17 since 18 Dec 2026). Same package `com.skarduride.app`, same upload key.
- Hidden: in-app "Check for updates" + update banner (in-app APK download/installer; `REQUEST_INSTALL_PACKAGES` is blocked in this build), "Download Captain app" APK links, "Continue with Google".
- OTA (expo-updates) is OFF in this build: an OTA published from the GitHub build would bring the hidden parts back.
  Ship Amazon changes as a new APK with a higher versionCode through the Amazon console.
- Push notifications need FCM, which Fire OS lacks: registration fails quietly (no crash), the app keeps polling.

Build: `STORE=amazon npx expo prebuild --platform android --clean` then `./gradlew assembleRelease` (signing props from gradle.properties).

## Reviewer login (backend)

Env `REVIEWER_LOGIN="03XXXXXXXXX:NNNNNN"` on Vercel: that ONE number logs in with that fixed code, no SMS is sent and the
code is never returned by the API; it is not limited to 3 sends per 10 min; name is optional (defaults to "App Reviewer").
Every other number keeps the normal OTP provider; global demo OTP stays off. Unset the var to turn it off.
