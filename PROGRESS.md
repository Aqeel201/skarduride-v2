# SkarduRide v2.2 — Progress (live)

_Last update: 2026-12-15 16:40 PKT · branch `v2.2` (main ko abhi haath nahi lagaya)_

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


## ✅ Phase 2 mukammal: payments, auto-deduction, overdue limit, owner Earnings

- **Rider payment choice:** booking par Cash / Easypaisa (TID) / JazzCash / Card — sirf wohi jo server par ON hain (`GET /api/payments/methods`). Har ride par `payment { method, status: unpaid|pending|paid|failed, collectedBy }`.
- **JazzCash** (env flags `JAZZCASH_ENABLED`, `JAZZCASH_ENV`, `JAZZCASH_MERCHANT_ID`, `JAZZCASH_PASSWORD`, `JAZZCASH_INTEGRITY_SALT`): hosted checkout (signed link → auto-POST form, v1.1) + mobile wallet REST v2.0 (number + CNIC last 6) + status inquiry. Callback par **pp_SecureHash verify**, merchant + amount match, idempotent.
- **Easypaisa (rider):** TID → admin **Fare Payments** tab mein approve/reject. **Safepay** ride checkout bhi (sirf `SAFEPAY_ENABLED` par).
- **Auto-deduction:** online-paid ride → commission khud SkarduRide ke paas, `captainShare = fare − commission` payable. Admin **Captain payouts**: Mark paid + TID, "deduct commission they owe" (offset).
- **Overdue limit:** default **Rs 2,000 ya 7 din** (admin Settings, 0 = off). Block = online nahi ho sakta, requests/accept band; warning 75% / 2 din pehle. Captain app mein laal/peela banner + "Pay commission now".
- **Admin Earnings:** today / this week / this month / all — earned, collected, outstanding; "now" chips; 30-din / 12-mahine chart; collection-method donut; per-captain table; payouts + history; **Rides CSV / Captains CSV**. Admin panel ab **dark mode** bhi (system setting).
- **docs/COMMISSION_GUIDE.md** (Roman Urdu + English, sources ke sath).
- **Tests:** unit 28 ✅ + end-to-end 161 ✅ (purane 84 + Phase 2 ke 77; JazzCash local mock ke sath). Typecheck ✅.

**Previews:** `rider-payment`, `captain-blocked`, `captain-warning`, `admin-earnings` (`-light` / `-dark`) + `phase2-overview.png`.

### 📘 Seekho: HMAC signature (JazzCash pp_SecureHash)
- **Kya bana:** request aur callback dono par signature, taake koi fake "paid" na bhej sake.
- **File:** `backend/src/jazzcash.js`
- **Concept:** HMAC = secret key + message se aik "thumbprint". Sirf woh bana sakta hai jis ke paas salt hai. Hum `pp` se shuru hone wale fields ko naam ke hisaab se sort karte hain, values ko `&` se jortay hain, salt aage lagate hain, phir HMAC-SHA256.
```js
const keys = Object.keys(f).filter(k => /^pp/i.test(k) && k !== 'pp_SecureHash' && f[k] !== '').sort();
const msg = [salt, ...keys.map(k => f[k])].join('&');
crypto.createHmac('sha256', salt).update(msg).digest('hex').toUpperCase();
```
Verify karte waqt `crypto.timingSafeEqual` — normal `===` timing se raaz khol sakta hai.

### 📘 Seekho: Ledger aur FIFO allocation
- **Kya bana:** aik jagah (`backend/src/ledger.js`) jo batati hai kaun kis ka qarzdaar hai.
- **Concept:** cash ride = captain ne dena hai; online ride = SkarduRide ne captain ko dena hai. Captain ki payments **sab se purani** ride pehle clear karti hain (First In, First Out) — is se "kitne din purana" nikalna asaan.
```js
for (const r of ridesOldestFirst) { const take = Math.min(need, payment.left); covered += take; payment.left -= take; }
```
Overdue: `owed = payable − shareDue`; `blocked = owed >= maxPkr || oldestDays >= maxDays`.

### 📘 Seekho: SVG charts bina library
- **File:** `backend/public/admin/admin.js` (`barChart`, `donut`)
- **Concept:** bar = `<rect>` jiski height = value/max × chart height. Donut = `<circle>` par `stroke-dasharray` (kitna rang, kitna khali) aur `stroke-dashoffset` (kahan se shuru). Colors CSS variables se, is liye dark mode khud chalta hai.

## ✅ Phase 3 mukammal: push notifications, admin broadcast, polish

- **Push alerts (backend `backend/src/push.js`):** Expo push service ke zariye, har user + har app ka alag token (`customer` = SkarduRide, `captain` = SkarduRide Captain). Alerts: nayi ride request (captain), captain accepted / arrived / trip completed / doosra captain dhoond rahe (rider), payment received/approved/rejected, rider ne online pay kiya, commission approved/rejected, overdue warning/block, payout sent. Har alert **English + Roman Urdu** — phone ki app language se.
- **Best-effort:** token na ho, Firebase na ho ya Expo down ho — ride/payment kabhi nahi rukti. Kill switch `PUSH_ENABLED=false`. `DeviceNotRegistered` wale token khud delete.
- **App (`app/src/notifications/push.ts`):** expo-notifications registration per variant, Profile mein **Notifications toggle**, alert tap → screen refresh, Captain par pull-to-refresh. Firebase (`google-services.json`) + EAS projectId na hon to app chupchaap no-op karti hai aur Profile mein "server setup pending" dikhati hai.
- **Admin › Notifications tab:** riders / captains / everyone ko announcement, live preview, char limits (title 65, message 240), sent history (kitne phones, kitne delivered).
- **Polish:** online payments ki help text, admin nav narrow screen par wrap, header ka Updated/Logout right side (`.right { margin-left: auto }`), release versions `appVersion.js` mein (rider 2.2.0, Captain 1.0.0, release v1.2.0).
- **Tests:** unit 36 ✅ + end-to-end 191 ✅ (local Expo mock ke sath). Typecheck ✅.

**Previews:** `rider-notifications`, `captain-notifications`, `admin-notifications` (`-light` / `-dark`) + `phase3-overview.png`.

### 📘 Seekho: Push notification ka safar
- **Kya bana:** server se phone tak alert.
- **Concept:** phone app khulte hi Expo se aik **push token** leti hai (`ExponentPushToken[...]`) aur hamare server ko bhejti hai (`POST /api/push/register`). Server jab kuch hota hai, Expo ko JSON bhejta hai; Expo Firebase (FCM) ke zariye Android phone tak pohanchata hai.
```js
await fetch('https://exp.host/--/api/v2/push/send', { method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify([{ to: token, title, body, channelId: 'rides', priority: 'high' }]) });
```
Expo har message ka "ticket" wapas deta hai; `DeviceNotRegistered` matlab app uninstall — token delete.

### 📘 Seekho: Best-effort kaam (timeout + kabhi throw nahi)
- **File:** `backend/src/push.js` (`safe`, `notify`), `backend/src/ridePayments.js`
- **Concept:** asal kaam (ride accept, payment save) pehle DB mein; notification baad mein `push.safe(...)` ke andar — yeh zyada se zyada **3 second** intezar karta hai aur error ko nigal leta hai. Is se Expo slow ya down ho to bhi user ka response nahi rukta.
```js
await txn.save(); await ride.save();
await push.safe(push.toUsers([ride.passenger], 'customer', 'paymentReceived', { amount, method }));
```

### 📘 Seekho: Chunking
- Expo aik request mein **100** messages leta hai. 1,000 captains ko broadcast = 10 requests: `for (i = 0; i < msgs.length; i += 100) send(msgs.slice(i, i + 100))`.

## ⏭️ Agla
- **Phase 4:** dono APK build (rider v2.2.0 code 8, Captain v1.0.0 code 1), main mein merge, Vercel deploy, GitHub release — v2.1.5 confirm hone ke baad.
- **Aqeel ke liye (push):** Firebase project (free) → Android apps `com.skarduride.app` + `com.skarduride.captain` add karein → `google-services.json` + EAS projectId; tab tak push alerts band (app normal chalti hai).
- **Aqeel ke liye:** FBR NTN (Iris) → bank certificate → JazzCash merchant apply (CNIC + NTN, biometric, agreement, 2%) → live keys Vercel mein.
