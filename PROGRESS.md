# SkarduRide v2.2 — Progress (live)

_Last update: 2026-12-15 15:55 PKT · branch `v2.2` (main ko abhi haath nahi lagaya)_

## ✅ Phase 1 mukammal: do apps + Dark/Light/System theme

- **Do alag apps, aik code:** `SkarduRide` (rider, package `com.skarduride.app`, v2.2.0 / code 8, purane v2.1.5 ke upar update hogi) aur `SkarduRide Captain` (driver, package `com.skarduride.captain`, v1.0.0 / code 1, alag install).
- Captain app ka apna naam, icon (dark green + amber steering wheel), splash aur login par "CAPTAIN" pill.
- Rider app se captain screens hata di. Profile mein "Drive with SkarduRide → Get SkarduRide Captain" card. Jo user pehle se captain hai, use amber card: "Driving ab Captain app mein hai, isi number se login karein".
- Captain app: tabs Drive · Rides · Profile. Profile mein gaari ki detail + Commission card.
- **Theme:** Profile > Appearance: System / Light / Dark. Choice phone mein save hoti hai, saari screens foran badal jati hain, map bhi dark ho jata hai.
- UI kit naya: Segmented switch, Skeleton loading, ErrorState (Try again), behtar Empty state. Ride history mein loading skeleton + retry.
- Profile naya: avatar header, stats (rating, rides, kab join kiya).
- Typecheck (tsc) pass ✅

**Previews** (`previews/`): rider-home, rider-history, rider-profile, rider-login, captain-drive, captain-profile, captain-login — har aik `-light.png` aur `-dark.png`.

### 📘 Seekho: Expo app variants
- **Kya bana:** aik hi code se do APK.
- **Files:** `app/app.config.js`, `app/src/variant.ts`, `app/assets/captain/`
- **Concept:** `app.config.js` build ke waqt chalta hai. `APP_VARIANT=captain` ho to naam, package aur icon badal jate hain. App ke andar `Constants.expoConfig.extra.variant` se pata chalta hai kaunsi app hai.
```js
// app.config.js
const key = process.env.APP_VARIANT === 'captain' ? 'captain' : 'customer';
return { ...config, name: v.name, android: { ...config.android, package: v.package, versionCode: v.versionCode },
         extra: { ...config.extra, variant: key } };
```
```ts
// variant.ts
export const IS_CAPTAIN_APP = Constants.expoConfig?.extra?.variant === 'captain';
const tabs = IS_CAPTAIN_APP ? CAPTAIN_TABS : CUSTOMER_TABS;
```
Build: `APP_VARIANT=captain npx expo prebuild --clean` phir gradle.

### 📘 Seekho: React Context se theme
- **Kya bana:** Light/Dark palette + `ThemeProvider` + `useTheme()` + `makeStyles()`.
- **File:** `app/src/theme.ts` (aur har screen ka `useStyles`)
- **Concept:** Context aik "global dabba" hai: provider upar value rakhta hai, neeche koi bhi component `useTheme()` se le sakta hai. Value badle to sab re-render. `useColorScheme()` phone ka Dark mode batata hai ("System" ke liye). `AsyncStorage` choice yaad rakhta hai.
```ts
const scheme = mode === 'system' ? (system === 'dark' ? 'dark' : 'light') : mode;
const colors = scheme === 'dark' ? darkColors : lightColors;

const useStyles = makeStyles((c, shadow) => ({ card: { backgroundColor: c.card, ...shadow } }));
function Screen() { const styles = useStyles(); return <View style={styles.card} />; }
```
`makeStyles` har palette ke liye StyleSheet aik dafa banata hai (cache), is liye fast hai.

## ⏭️ Agla (Phase 2+)
1. Backend: JazzCash (HMAC-SHA256 hash), ride par payment status, cash/Easypaisa/Safepay, callback verify.
2. Admin "Earnings" dashboard: today/week/month/all, per-captain, charts, CSV, payouts (mark-paid + TID), overdue limit par captain block + warning.
3. Push notifications (expo-notifications, Expo push tokens backend par).
4. `docs/COMMISSION_GUIDE.md` (Roman Urdu + English).
5. Polish baqi screens, backend tests, dono APK build, merge + deploy + release v1.2.0 (v2.1.5 release confirm hone ke baad).
