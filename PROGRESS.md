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

---

# SkarduRide v2.3 (branch `v2.3`, Rider 2.3.0 / vc9, Captain 1.1.0 / vc2, release v1.3.0)

Plan: 6 phases — P1 fixes · P2 profile photos · P3 maps + live car · P4 chat + call · P5 rewards · P6 build/merge/deploy/release.
APKs are built only in P6. Nothing merged or deployed before that.

## ✅ Phase 1 mukammal: Captain push fix, live data, scrollable captain sheet

- **Captain push:** Captain 1.0.0 APK `google-services.json` ke baghair bana tha, is liye push token kabhi nahi bana. Config pehle se sahi thi (`app.config.js` dono variants ko `googleServicesFile` deta hai, file mein dono packages hain) — asal masla build ke waqt file ka na hona tha. Ab **`app/scripts/check-push-config.js`** har variant ke liye check karta hai: googleServicesFile, us package ka Firebase client, EAS projectId, expo-notifications plugin. `build-apk.sh` yeh check pehle chalata hai (fail = build ruk jata hai; `ALLOW_NO_PUSH=1` se skip), prebuild ke baad `android/app/google-services.json` bhi verify karta hai, aur APK ka naam variant + version se (`SkarduRide-Captain-v1.1.0.apk`).
- **Push audit (backend `src/push.js`, `src/app.js`), jo kami mili theek ki:**
  - Rider ko **"Trip started"** alert (pehle trip start par kuch nahi jata tha).
  - Rider ne accept ke baad cancel kiya to captain ko **"Ride cancelled by rider"** (pehle captain ko pata nahi chalta tha).
  - Captain ride chhor de to ride dobara queue mein: **baqi nearby captains ko phir se "New ride request"** (chhorne wale ko nahi).
  - "New ride request" sirf un captains ko jata tha jo 30 min mein poll kar chuke hon — lekin app background mein ho to poll band hota hai, aur tabhi push sab se zaroori hai. Ab push window **8 ghante** (online + approved + right vehicle + radius waise hi). Logic `push.pickCaptains()` (pure, unit-tested).
  - Ride request push par **ttl 120 s** — purani request der se phone par na aaye.
  - Sab naye alerts English + Roman Urdu. Purani apps (v2.1.5 / v2.2) ke liye koi API change nahi — sirf naye alerts.
- **Live data (dono apps), `app/src/live/`:**
  - `policy.ts` (pure): intervals — ride chal rahi ho to **2.5 s** (doosre tab par 6 s), captain online **3 s**, lists (history, earnings, commission, profile) **30 s sirf jab tab screen par ho**, captain offline / app background = **zero requests**. Invalidation bus (`liveBus`), push kind → kaunsi screens reload, `optimistic()` helper.
  - `useLive.tsx`: tab focus par refetch (MainTabs har tab ko `ScreenFocusContext` deta hai), app foreground par refetch, interval, bus invalidation; aik waqt mein aik hi request, beech mein aayi request baad mein chalti hai (purana data naye ko overwrite nahi karta). Usi tab ko dobara tap = sab reload.
  - Push alert (tap **ya** app khuli ho to aate hi) → mutalliqa screens foran reload.
  - Mutations ke baad invalidation: ride book / cancel / complete / rate / accept / cash collected → history, earnings, commission khud update.
  - **Optimistic UI:** rider cancel (sheet foran band, error par wapas), rating, captain accept (card foran list se hatta hai), "At pickup" / "Start trip" foran, leave ride.
  - History: purani rows refresh ke dauran nazar aati rahti hain (skeleton sirf pehli dafa), pull-to-refresh baqi.
- **Admin panel live:** dashboard / rides har 5 s, fare + commission payments 8 s, KYC 10 s, users 15 s, earnings / notifications 30 s; tab ya window par wapas aate hi refresh; modal khula ho ya form mein likh rahe hon to auto-refresh rukta hai; overlapping loads nahi, purana response naye filter par paint nahi hota; header mein "Live · updated …".
- **Rider accept sheet scroll:** captain details + trip + payment + cancel ab `ScrollView` mein (sheet max 62% screen), drag handle; rating panel bhi scroll. Small phone (360×640), light/dark, English/Roman Urdu check kiya — Urdu mein "Pay now / Pay cash" buttons 3 line ho kar kat rahe the, ab upar-neeche (stacked).
- **Versions:** Rider 2.3.0 (vc9), Captain 1.1.0 (vc2) in `app.config.js`, `app.json`, `backend/src/appVersion.js` (v1.3.0 links — yeh file release se pehle deploy NA karein).
- **Tests:** backend unit **39** ✅ (+3: new alerts, ttl, pickCaptains) · end-to-end **195** ✅ (+4: trip started, rider-cancel alert, leaver not re-alerted, ttl) · app live-data tests **7** ✅ (`node --test app/test/*.test.ts`) · push config check ✅ (dono variants) · typecheck ✅.

**Previews:** `phase1-accept-sheet-{light,dark}-{en,ur}-{top,scrolled}`, `phase1-live-1..5` (captain status API se badla, rider screen bina reload ke follow karti hai) + `phase1-overview.png`. (v2.2 ka purana Phase 1 overview ab `v22-phase1-overview.png`.)

### 📘 Seekho: Polling ko "smart" banana
- **File:** `app/src/live/policy.ts`, `app/src/live/useLive.tsx`
- **Concept:** har screen har 2 second server ko na maare. Interval is par depend: kya app samne hai (AppState), kya yeh tab screen par hai, kya ride chal rahi hai.
```ts
if (!s.appActive) return null;               // background: koi request nahi
case 'rideActive': return s.focused ? 2500 : 6000;
case 'list':       return s.focused ? 30000 : null;
```
Vercel free tier par is ka matlab: zyada tar requests sirf tab jab sach mein ride chal rahi ho.

### 📘 Seekho: Invalidation bus
- **Concept:** aik screen par kuch badla (ride complete) to doosri screens (History, Earnings) ko batana. Chhota pub/sub: screens keys par subscribe karti hain, mutation `liveBus.invalidate('history', 'earnings')` bolti hai.
```ts
const off = liveBus.subscribe(['history'], () => run());
liveBus.invalidate('history');   // History tab foran reload
```

### 📘 Seekho: Optimistic UI + rollback
- **Concept:** user ko server ka intezar na karwao — UI foran badlo, server mana kare to wapas.
```ts
set(next);
try { return await commit(); } catch (e) { set(prev); throw e; }
```

## ✅ Phase 2 mukammal: profile photos + zaroori profile features

- **Profile photo (dono apps):** Profile par photo tap → *Photo khenchein / Gallery se chunein / Photo hatayein*. Phone ka crop box (square), phir app khud **512 px JPEG, ~150 KB se kam** bana deti hai (zarurat ho to 4 dafa chhoti/kam quality). Upload ke dauran nayi photo foran nazar aati hai, fail ho to purani wapas. Photo na ho to **initials avatar** (naam se hamesha wohi rang), aur aik chhota "Add photo" nudge.
- **Photo har jagah:** rider ko captain ki photo + **gaari ki photo** + plate + rating count (accept sheet / ride screen / rating screen), captain ko rider ki photo (ride requests, current ride), dono ki **ride history**, Captain app ke status bar mein apni photo, **admin** mein users / captains / KYC / rides lists aur user detail.
- **Captain vehicle photo:** Profile › My vehicle mein 4:3 photo (960 px, ~250 KB). Vehicle detail (model / plate) verification ka hissa hai, is liye locked; photo kabhi bhi badal sakte hain.
- **Profile mein naya:** stats asli server se (`GET /api/me/stats`: rides / trips, km, rating + count, member since), "175 km with SkarduRide", naam edit (khali naam mana), number read-only (login hai), **Emergency contact** (naam + number, apna number mana, sirf user + admin dekh sakte hain) + "Rescue 1122 / Police 15" call button, **Delete account** (do dafa confirm; active ride ya baqi commission ho to mana; naam / number / photos / emergency contact / KYC photos / push tokens hat jate hain, rides record ke liye bina detail ke rehti hain; wohi number dobara fresh signup kar sakta hai — Google Play ki shart).
- **Admin:** user par click → detail (photo, vehicle photo, rides taken / trips driven, emergency contact, last seen, deleted). Dashboard par **Database storage meter** (Atlas M0 512 MB mein se kitna, photos / files / KYC alag).
- **Purani apps (v2.1.5 / v2.2):** sirf naye fields (`avatarUrl`, `vehiclePhotoUrl`, `emergencyContact`, `ratingCount`) aur naye endpoints — koi purana field nahi badla.
- **Tests:** backend unit **44** ✅ (+5 media) · end-to-end **254** ✅ (+59: upload / serve / auth / size limits / chunks / chat access / storage / delete) · app tests **13** ✅ (+6 photo helpers) · push config ✅ · typecheck ✅.

**Storage design (Phase 4 chat bhi yahi use karegi):**
- **MongoDB GridFS** (bucket `media`) usi Atlas cluster par — koi naya service / account / kharcha nahi. Kinds: `avatar` (1 MB), `vehicle` (1 MB), `chatPhoto` (1 MB), `chatDoc` (5 MB: pdf / docx / xlsx / txt / images). Server bytes se type pehchanta hai (sirf naam / header par bharosa nahi).
- **Vercel 4.5 MB body limit:** aik request mein zyada se zyada 2.5 MB file (base64 ≈ 3.4 MB). Bari file (5 MB document) **1.5 MB chunks** mein: `POST /api/media/uploads` → `POST …/chunks/:n` → `POST …/complete` (sha256 check). Chunks Mongo mein 1 ghanta (TTL) — serverless mein har request alag instance par ho sakti hai.
- **Access:** `GET /api/media/:id` — signed URL (`?e=&s=`, HMAC, 7–14 din), ya user token (profile / vehicle photo: koi bhi logged-in user; chat files: sirf us ride ka rider / captain), ya admin token. Cache: `private, max-age=604800, immutable` + ETag (304). Photo badlo = nayi id, purani foran delete.
- **512 MB limit:** apps compress karti hain, har kind ki hard limit, uploads **90% par ruk jate hain** (`MEDIA_QUOTA_PCT`), admin meter. Andaza: 1,000 users ki photo ≈ 60–100 MB. KYC photos waise hi apni purani collection mein.
- Optional env (naye, koi purana nahi badla): `MEDIA_DB_LIMIT_MB`, `MEDIA_QUOTA_PCT`, `MEDIA_SECRET` (warna JWT_SECRET).

**Previews:** `phase2-rider-profile-{light,dark}-en(-details)`, `phase2-rider-profile-light-ur(-details)`, `phase2-rider-profile-nophoto-light`, `phase2-rider-profile-bottom-{light,dark}`, `phase2-captain-profile-*`, `phase2-captain-vehicle-*`, `phase2-rider-captain-card-light-en / -dark-ur`, `phase2-captain-requests-*`, `phase2-captain-ride-*`, `phase2-rider-history-*`, `phase2-admin-{dashboard,users,user-detail}-*` + **`phase2-overview.png`**. (v2.2 ka purana Phase 2 overview ab `v22-phase2-overview.png`.)

### 📘 Seekho: GridFS (MongoDB mein files)
- **Kya bana:** photos / documents database mein hi, alag storage service ke baghair.
- **File:** `backend/src/media.js`
- **Concept:** MongoDB ka aik document 16 MB tak hota hai. GridFS file ko 255 KB ke tukron (`media.chunks`) mein todta hai aur aik "index" document (`media.files`: size, type, owner) rakhta hai.
```js
const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });
const up = bucket.openUploadStreamWithId(id, name, { metadata: { owner, kind, contentType } });
up.end(buffer);                       // likhna
bucket.openDownloadStream(id);        // parhna (stream)
```

### 📘 Seekho: Signed URL
- **Concept:** `<Image>` aur admin ka `<img>` header (token) nahi bhej sakte. Is liye server URL ke sath aik "muhr" lagata hai: `HMAC(secret, id + expiry)`. Bina secret ke koi muhr nahi bana sakta; expiry badlo to muhr ghalat.
```js
const exp = (Math.floor(now / WEEK) + 2) * WEEK;     // hafte ki hadd tak gol: URL kai din wohi rehta hai -> cache hit
const s = crypto.createHmac('sha256', secret).update(`media:${id}:${exp}`).digest('base64url');
```
URL sirf unhi responses mein jata hai jinhein photo dekhne ki ijazat hai.

### 📘 Seekho: Chunked upload (serverless limit se bachna)
- **File:** `backend/src/routes/media.js`, `app/src/api/client.ts` (`uploadMedia`)
- **Concept:** 1.5 MB = 2,097,152 base64 characters (4 ka multiple), is liye base64 ko seedha kaat sakte hain, decode ki zarurat nahi. Har tukra alag request, aakhir mein server jor kar sha256 check karta hai.
```ts
const step = (CHUNK_BYTES / 3) * 4;
for (let i = 0; i < b64.length; i += step) parts.push(b64.slice(i, i + step));
```

### 📘 Seekho: Photo compress karna (app mein)
- **File:** `app/src/media/photo.ts`, `app/src/media/mediaUtils.ts`
- **Concept:** 12 MP camera photo ≈ 4 MB. `expo-image-manipulator` se crop + 512 px resize + JPEG quality 0.72 ≈ 40–80 KB. Budget se bari ho to agla qadam (kam quality, chhota size).
```ts
for (const step of compressionSteps('avatar')) {
  const out = await manipulateAsync(uri, [{ resize: { width: step.side } }], { compress: step.quality, format: SaveFormat.JPEG, base64: true });
  if (base64Bytes(out.base64!) <= 150 * 1024) return out;
}
```

## ✅ Phase 3 mukammal: premium free map + live moving captain car

Google Maps ka billing Pakistani card se fail hua tha (Dec 2026), is liye **sirf free, bina key / account** wala map. Koi naya account ya kharcha nahi.

- **Map ka naya look (dono apps):** OpenFreeMap **"Liberty"** vector style (OpenStreetMap data, 3D buildings, POIs, road labels) — load hote waqt app khud rang badalti hai (`app/src/map/palette.ts`): light = Google Maps / Careem jaisa (halki grey zameen, neela pani, hare park, safed galiyan, peeli main roads); **dark = asli night map** (pehle wala OpenFreeMap "dark" flat tha, POIs bhi nahi the — ab dono theme mein wohi labels / POIs / 3D buildings).
- **Markers:** pickup = hara pin (gol nishan), drop = laal pin (chaukor), dono par safed border + saya; **ETA bubble** pin ke upar ("4 min · 2.6 km", captain pohanch jaye to "Here"). Gaari ka **top-down SVG car** (car = safed, mini = peeli, bike = motorbike), map ke sath ghoomti hai. Meri location = neela dot + pulse + **accuracy circle** (15 m se zyada ho to). Route = gol kinaron wali line + gehri casing. Recenter button ab drawn crosshair (har phone par aik jaisa).
- **Live captain tracking (rider):** captain ki gaari har update ke darmiyan **smoothly chalti hai** (poll gap jitna, 0.6–4 s), heading ke hisaab se **mudti hai** (350°→10° = 20° ka chhota mod), 3 km se lamba jump ho to seedha jump (shehar ke upar urti nahi). Captain aa raha ho to sirf **gaari → pickup** ka rasta (Careem jaisa), trip par **gaari → drop**; rasta **gaari ke neeche se chhota hota jata hai**. ETA + distance har update par sheet mein ("Captain is 4 min away · 2.6 km", "Reaching Skardu Airport in 13 min · 9.6 km") aur pin ke bubble mein. Location 1 minute se purani = "Live location paused" note.
- **Re-route:** OSRM rasta aik dafa, phir sirf jab gaari line se 120 m door ho, zyada se zyada har 20 s (free OSRM server par bojh nahi). ETA = baqi road distance ÷ route ki average speed (12–45 km/h ke andar).
- **Captain app — location bhejna:** ride par GPS har ~2 s / 4 m (`watchPositionAsync`, BestForNavigation), online par har ~10 s / 25 m. Position **requests poll ke sath hi jati hai** (`GET /captain/requests?lat=&lng=&hd=&sp=&acc=`) — ride par poll pehle se 2.5 s hai, is liye **koi extra request nahi** (Vercel free tier). Purana 20 s wala `POST /captain/location` hata diya (endpoint purani apps ke liye baqi). Ride ke dauran **screen on (expo-keep-awake)** taa ke app foreground mein rahe; background location nahi (permission / Play review ka jhanjhat, aur pehle supported nahi tha).
- **Captain navigation view:** ride par map bara (54%), **heading-up, 3D tilt, gaari neeche ki taraf** aur aage ka rasta; "To pickup · 1 min / 0.4 km · Yadgar Chowk" card + **Google Maps** button (Android par seedha turn-by-turn: `google.navigation:q=…&mode=d`, bike = two-wheeler `mode=l`; na khule to web link). Map ko haath se hilao to follow ruk jata hai, recenter = dobara follow. Card wala "Navigate" button bhi ab yahi karta hai.
- **Nearby captains (rider home map):** chhoti gaariyan + chip "🚗 6 captains nearby · ~2 min". Har 15 s, **sirf jab Ride tab screen par ho**, ride ke dauran band. Privacy: koi id / naam / plate nahi, position **~150 m grid par round**, heading 45° tak round, sirf 2 min ke andar dekhe gaye, ride par busy captain nahi, max 10, apni gaari khud ko nahi. Response 10 s cache.
- **Places search:** local Skardu list pehle (waise hi). Nominatim results ab **cache** (30 min, 60 queries; reverse-geocode 24 h, ~11 m grid), **Skardu se qareeb pehle**, local list wale duplicate hata diye; debounce 600 ms waise hi (Nominatim policy: 1 req/s, asli User-Agent). Photon (komoot) is sandbox se reachable nahi tha — test na ho saka, is liye nahi lagaya.
- **Map credit** ("OpenFreeMap © OpenMapTiles Data from OpenStreetMap") ab hamesha nazar aata hai (top cards ke neeche), link phone ke browser mein khulta hai (map ke andar nahi).
- **Privacy fix (backend):** captain ki live location pehle **har ride history row** mein jati thi; ab sirf live ride (accepted / arriving / ontrip) par.

**Backend (backward compatible):** naya `src/tracking.js` (pure: `cleanFix`, `applyFix` — phone heading na de to movement se heading, 5 m se kam jitter ignore, khade hon to purani heading; `tracking()` ETA block; `nearbyCars()`), `User.live { heading, speed, accuracy, at }`, ride par naya `tracking { target, distanceKm, etaMin, heading, updatedAt, stale }` + captain card mein `heading`, `locationAt`. Naya `GET /api/captains/nearby`. Purani apps (v2.1.5 / v2.2): `POST /captain/location { location: { lat, lng } }` waise hi, poll bina query ke waise hi.

**Satellite / terrain:** nahi lagaya. Esri imagery ki shart account / attribution wali hai aur production app ke liye saaf free nahi; EOX Sentinel-2 sirf 10 m (shehar ke zoom par dhundla) aur CC-BY-NC; OpenTopoMap heavy app use ke liye nahi. Koi "genuinely free, no key, saaf terms" source nahi mila → toggle nahi.

**Naya dependency:** `expo-keep-awake` (Expo SDK ka hissa, `expo` ke andar pehle se tha, ab app mein seedha) → **native change, P6 mein APK dobara build hoga** (waise bhi hona tha).

**Tests:** backend unit **50** ✅ (+6 tracking) · end-to-end **278** ✅ (+24 `test/v23p3.js`: poll / POST location, heading, ETA, at pickup = 0, trip leg, nearby anonymous / approximate / type filter / busy + own car hidden, bad input, legacy body, history privacy) · app tests **23** ✅ (+10 `test/track.test.ts`: snap-to-route, shrink, map-page JS == app math, ETA clamp, re-route throttle, glide, search rank + cache; +1 nearby poll) · push config ✅ · typecheck ✅.

**Previews (pehli dafa asli map ke sath):** `phase3-rider-home-{light-en,dark-ur}`, `phase3-live-1..3` (aik hi khuli screen, captain API se aage barhta hai, gaari chalti / rasta chhota / ETA 4→2→1 min), `phase3-rider-approach-dark-ur`, `phase3-rider-ontrip-light`, `phase3-captain-nav-{light,dark}`, `phase3-captain-nav-drop-light-ur`, `phase3-search-light`, `phase3-map-style-{light,dark}` (bazaar, 3D tilt) + **`phase3-overview.png`**. (v2.2 ka purana Phase 3 overview ab `v22-phase3-overview.png`.) Pehle map is liye nahi dikhta tha: preview Chromium sandbox ke proxy se tiles nahi le pata tha (407) — ab tool (`/workspace/work/v23p3/netproxy.py`) har bahar ki request Python se la kar page ko deta hai.

### 📘 Seekho: Map style ko khud rangna
- **File:** `app/src/map/mapHtml.ts` (`themeStyle`), `app/src/map/palette.ts`
- **Concept:** vector map = data (sarkein, pani) + style JSON (har layer ka rang). Style JSON fetch karo, layers par chalo, rang badlo, phir map ko do. Aik hi data se light aur dark dono.
```js
fetch(STYLE_URL).then(r => r.json()).then(s => {
  s.layers.forEach(l => { if (l.id === 'water') l.paint['fill-color'] = PAL.water; });
  new maplibregl.Map({ container: 'map', style: s });
});
```

### 📘 Seekho: Gaari ko smoothly chalana (interpolation)
- **File:** `mapHtml.ts` (`setCar`, `frame`)
- **Concept:** server se position har 2.5 s aati hai. Seedha rakh do to gaari "koodti" hai. Is liye purani se nayi position tak har frame (`requestAnimationFrame`) thora thora: `pos = from + (to - from) * t`, `t` 0 se 1 poll gap mein. Mor ke liye chhota zaviya: `((b - a) % 360 + 540) % 360 - 180`.
```js
var t = Math.min(1, (performance.now() - car.t0) / car.dur);
car.pos = { lat: lerp(from.lat, to.lat, t), lng: lerp(from.lng, to.lng, t) };
marker.setLngLat([car.pos.lng, car.pos.lat]); marker.setRotation(car.hd);
```

### 📘 Seekho: Route par "snap" karna aur chhota karna
- **File:** `app/src/map/track.ts` (`progressOnRoute`, `trimRoute`)
- **Concept:** gaari ki position ko route ke har tukre (segment) par project karo, sab se qareeb wala chuno. Wahan se aage ka hissa = baqi rasta (line chhoti hoti hai), us ki lambai = baqi km → ETA. Wohi math map page ke andar plain JS (`TRACK_JS`) mein bhi hai; test dono ka jawab milata hai.
```ts
const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1); // segment par kahan
const ahead = [snappedPoint, ...route.slice(index + 1)];
```

### 📘 Seekho: Location "piggyback" (free tier bachana)
- **File:** `backend/src/app.js` (`/api/captain/requests`), `app/src/api/client.ts` (`fixQuery`)
- **Concept:** captain app ride par pehle hi har 2.5 s poll karti hai. Alag location request bhejne ke bajaye position usi poll ke URL mein: `?lat=35.29&lng=75.63&hd=60`. Server user ko waise bhi save karta tha (lastSeen) — location usi save mein. Requests double nahi hotin.

### 📘 Seekho: Privacy-safe nearby gaariyan
- **File:** `backend/src/tracking.js` (`fuzz`, `nearbyCars`)
- **Concept:** asli position grid par round: `Math.round(lat / 0.0015) * 0.0015` (~150 m). Id / naam nahi, aik cell mein do gaariyan = aik. Rider ko "qareeb gaariyan hain" ka ehsaas, captain ka ghar / asli jagah nahi.

## ✅ Phase 4 mukammal: in-ride chat + free in-app voice call

Rider aur captain ab app ke andar **WhatsApp jaisi chat** aur **free internet call** kar sakte hain. Naya account / kharcha nahi: chat Mongo mein, call phone se phone (WebRTC), Google ka public STUN.

- **Kab / kaun:** sirf ride ka rider aur us ka *mojooda* captain. Captain accept kare tab se le kar trip khatam (complete / cancel) hone ke **1 ghante baad** tak chat + call khule; phir chat **read-only** (History se parh sakte hain, call / message band). Captain ride chhor de to agla captain nayi khali chat se shuru karta hai (pichle captain ke messages nazar nahi aate).
- **Chat screen (`app/src/chat/ChatScreen.tsx`):** bubbles, din ke separator ("Today / Yesterday"), **ticks** (🕓 bhej raha · ✓ sent · ✓✓ grey delivered · ✓✓ neela seen), "typing…" bubble, **quick replies** (rider: "I'm here", "2 minutes please"…; captain: "I'm at the pickup point", "Some traffic…"), **photo** (camera / gallery, compress ~600 KB), **current location card** (illustrated mini map + "Open in Google Maps"), **document** (PDF / Word / Excel / text / image, 5 MB tak), call lines ("Voice call 1:15", "Missed voice call · Tap to call back"), message par long-press = **report**, header ⚑ = poori chat report. Bhejna **optimistic** (foran nazar aata hai, fail ho to "Not sent · tap to retry", photo dobara upload nahi hoti). Safety note: "Never share OTP codes or payment PINs". Dark mode + Roman Urdu dono.
- **Live kaise:** chat khuli ho to har 1.5 s poll (Vercel par websockets nahi). Band ho to doosre phone ko **push** ("💬 Ali (2 new)"), naya `chat` channel; har 10 s mein zyada se zyada aik push; agar woh chat pehle se khol ke baitha hai to push nahi.
- **Buttons (dono apps):** live ride card par **"Message" (laal unread badge) + "Call"**; rider ke rating panel par bhi (1 ghanta chat khuli rehti hai: lost item, payment sawal); History row par chip "💬 Chat · Read only (5)". Purana server / chat nahi = wohi purana phone call button.
- **Call (`app/src/call/`):** "Call Ali" sheet: **Free voice call** (internet, WhatsApp jaisa) ya **Phone call** (normal dial). Incoming call **kisi bhi tab par** full screen bajti hai (dono screens har poll ki ride `observeRide` ko deti hain; `CommsProvider` App root par, PushProvider ke andar), ringtone / ringback, accept / decline, mute, speaker, timer, "Call on phone instead". 40 s jawab nahi = missed call (push + chat line). Network strict ho aur connect na ho (sirf STUN, koi TURN nahi) = "Couldn't connect on this network" + phone call ka option. TURN baad mein server env (`TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`) se lag sakta hai, app update ke bagair.
- **Purani apps:** Rider 2.1.5 / 2.2 aur purana Captain kuch nahi badla, sirf ride par naya ignore hone wala `chat` field. Naye apps `X-SR-Features: chat,call` header bhejte hain; is se server doosre phone ko batata hai ke in-app call / chat wahan chalegi ya nahi ("Ali is on an older app… A phone call works best").
- **Admin:** rides list mein "Chat" column (💬 count + laal ⚑ report flag, flagged row ke kinare laal line). Row click = ride detail: rider / captain, **reports**, **call log** (kis ne, kab, answered / missed / declined, kitni der), aur **poori chat transcript** (photos, documents, locations, call lines, reported message laal border).
- **Permissions (app.json):** `RECORD_AUDIO` (sirf call ke liye; pehle blocked tha), `MODIFY_AUDIO_SETTINGS`, `VIBRATE`; `SYSTEM_ALERT_WINDOW` (webrtc plugin khud daalta hai) **block**. Plugin `@config-plugins/react-native-webrtc`. Push channels: `chat` (HIGH) aur `calls` (MAX, lambi vibration).
- **Privacy page:** chat (sirf dono dekh sakte hain, dispute / report review ke liye ride ke sath rakhi jati hai), calls (audio only, peer-to-peer, **record nahi hoti**, sirf call log), STUN ka zikr.

**Naya native code:** `react-native-webrtc` + ringtone / call-audio functions `skarduride-utils` module mein → **P6 mein APK dobara build** (waise bhi hona tha). Web / Expo Go / purani APK mein native module nahi = app khud phone call par chali jati hai.

**Faisle (khud kiye):** chat window = trip ke baad 1 ghanta; TURN nahi (free + bina account koi reliable TURN nahi); voice messages nahi (mic sirf call ke liye, Play review aasaan); chat messages khud delete nahi hote (dispute ke liye) — account delete par ride data ki policy wohi; rating panel par buttons sirf jab ride par chat ho; History mein chip sirf jab chat mein kam az kam 1 message ho ya chat abhi khuli ho.

**Tests:** backend unit **58** ✅ (+8 chat rules) · end-to-end **364** ✅ (+86 `test/v23p4.js`: access window, text / photo / doc / location, idempotent clientId, delivered + seen, typing, limits + rate limit, report, push sirf jab chat band, call offer / answer / ICE, glare, decline, cancel = missed, timeout, call lines, admin view, captain-leaves privacy, 1 ghante baad read-only) · app tests **37** ✅ (+14 `test/comms.test.ts`: ticks, merge / dedupe, poll cursor, day separators PK time, formatting, document types, unread badge, call poll speed, end reasons, incoming once / fresh only, ICE batching) · push config ✅ · typecheck ✅.

**Previews:** `phase4-rider-ride-card-light` (Message + unread badge + Call), `phase4-rider-chat-light-en` (ticks, typing bubble, quick replies), `phase4-captain-chat-dark-ur`, `phase4-attachments-dark-ur` (photo, location card, PDF, call line), `phase4-attach-sheet-light`, `phase4-incoming-call-light`, `phase4-in-call-dark` (**asli WebRTC call** do browser pages ke darmiyan, server signalling se connect hui, timer chal raha), `phase4-captain-ride-card-dark-ur`, `phase4-admin-rides-light`, `phase4-admin-chat-light` + **`phase4-overview.png`**. Tooling: `/workspace/work/v23p4/` (server :4091, `seed4.js`, `shoot4.py`).

### 📘 Seekho: Polling se "real-time" chat (bina websockets)
- **File:** `app/src/chat/ChatScreen.tsx` (`useChat`), `backend/src/routes/chat.js` (`GET /rides/:id/chat?after=`)
- **Concept:** Vercel serverless function lambi connection nahi rakh sakti. Is liye app har 1.5 s poochti hai "is waqt ke **baad** kya naya hai?" (`after=` cursor). Jawab chhota hota hai, aur wohi jawab typing / seen bhi le aata hai.
```ts
const r = await api.chat(rideId, { after: lastServerTime(msgs), open: true });
setMessages(m => mergeMessages(m, r.messages));
```

### 📘 Seekho: Optimistic message + clientId (double na ho)
- **File:** `chatLogic.ts` (`mergeMessages`, `newClientId`), `backend/src/routes/chat.js`
- **Concept:** message foran list mein `local-…` id ke sath. Har message ka apna `clientId`; server same clientId dobara aaye (retry, kamzor net) to naya nahi banata, purana lauta deta hai. Server ka jawab aaye to local copy usi clientId se badal di jati hai.
```ts
if (m.clientId) { const local = list.find(x => x.clientId === m.clientId && x.id !== m.id); if (local) byId.delete(local.id); }
```

### 📘 Seekho: Ticks (delivered / seen) sirf do timestamps se
- **File:** `chatLogic.ts` (`tickFor`), `backend/src/routes/chat.js` (`markDelivered`)
- **Concept:** har message ka status alag save karne ke bajaye har side ka sirf `deliveredUpTo` aur `seenUpTo`. Doosre phone ne ride poll ki = delivered; chat khol ke dekhi = seen. Mera message us waqt se pehle ka hai to ✓✓.
```ts
if (peer.seenUpTo && Date.parse(peer.seenUpTo) >= t) return 'seen';
```

### 📘 Seekho: WebRTC call ki "signalling" server ke zariye
- **File:** `app/src/call/callEngine.ts`, `backend/src/routes/chat.js` (`/calls`)
- **Concept:** awaz phone se phone jati hai, lekin pehle dono ko aik doosre ka "pata" (SDP offer / answer + ICE candidates) chahiye. Caller offer server par rakhta hai, doosra phone poll mein dekh kar answer rakhta hai, phir ICE candidates thore thore (300 ms batch) bheje jate hain. STUN batata hai "internet par mera pata kya hai".
```ts
const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
const { call } = await api.startCall(rideId, pc.localDescription);   // doosra phone: getCall -> answerCall
```

### 📘 Seekho: Incoming call kisi bhi screen par
- **File:** `app/src/chat/Comms.tsx` (`CommsProvider`, `observeRide`), `callLogic.ts` (`isIncoming`)
- **Concept:** provider App ki jar (root) par hai, is liye us ka modal har tab ke upar dikhta hai. Ride screens jo ride pehle hi poll kar rahi hain, wohi provider ko de deti hain — call ke liye alag poll nahi. Har call id sirf aik dafa bajti hai (`handled` set).

## ✅ Phase 5 mukammal: rewards (rider welcome offer + captain challenge) + admin config + playful UI

Careem / Uber "first rides" promo aur Careem / Yango "quests" jaisa. **Har reward SkarduRide ke hisse (commission) se jata hai — captain ki kamai kabhi kam nahi hoti.**

- **Rider welcome offer (default Rs 150 × 3):** pehli 3 *mukammal* rides par Rs 150 off. Booking par khud lag jata hai (koi code nahi), ride par "reserve" hota hai, ginti sirf ride **complete** hone par — cancel ride offer khatam nahi karti. Discount kabhi fare ko **Rs 50 (minRiderPays)** se neeche nahi le jata (bike Rs 120 → rider Rs 50 deta hai, Rs 70 off), negative kabhi nahi. **Abuse guard:** har phone number ka **HMAC hash** (`RewardClaim`, number khud save nahi hota) — account delete kar ke usi number se dobara signup = offer dobara nahi milta. Sirf naye apps (`X-SR-Features: …,rewards`, Rider 2.3) ko milta hai, taake purani app kabhi aisa fare na dikhaye jo woh samjha na sake.
- **Captain challenge (default hafta-war; 19 Dec 2026 se har captain ka apna 7-din ka cycle, approval ke din se — docs/CAPTAIN_CHALLENGE.md):** 10 rides → **Rs 200**, 20 → **+Rs 300**, 30 → **+Rs 500** (max Rs 1,000/hafta). Ride tab ginti hoti hai jab complete ho, **≥ 1 km** ho, aur aik hi rider ke sath **zyada se zyada 3** rides (do dost rides "farm" na kar sakein). Har tier sirf **aik dafa** credit (unique index captain + hafta + tier). Defaults is hisaab se: 10% commission par ~Rs 300 fare = hafte mein 10 rides ≈ Rs 300 commission, is liye pehla bonus Rs 200 — promo platform ke liye bardasht ke andar.
- **Ledger (sab se zaroori):** DB mein `ride.fare` = **poora fare** (commission isi par, captain ki gross isi se), naya `ride.discount`. API mein `fare` = **jo rider deta hai** (purani apps bhi sahi cash le / online charge karein), `fareFull` + `discount` naye fields.
  - **Cash ride:** rider fare − discount cash deta hai; captain commission poore fare par deta hai; **SkarduRide captain ko discount deta hai** ("SkarduRide owes you" mein, payout mein settle). Captain net = cash + discount − commission = **fare − commission**.
  - **Online ride:** rider SkarduRide ko fare − discount deta hai; captain share = **fare − commission** (poora) — farq SkarduRide jhelta hai.
  - **Bonus:** `CaptainBonus` = SkarduRide captain ka qarzdar; payout mein settle.
  - **Payouts:** online shares + cash-ride discounts + bonuses aik sath; commission offset waise hi. Overdue block mein rewards owed bhi net hote hain. Rare case (cash samajh ke discount payout ho gaya, phir rider ne online pay kiya) → share us discount jitna kam, double payment nahi.
  - **Owner Earnings:** har period mein `discounts`, `bonuses`, **net = commission − discounts − bonuses**; CSV mein Rider discount / Rider paid columns.
- **Pushes (push.js):** rider ko discount wali ride par "Safar mukammal 🎉 Rs 150 bach gaye (1/3)" (plain "trip completed" ki jagah, double push nahi); captain ko har tier par "🏆 Bonus mil gaya: Rs 200!". App mein in pushes se rewards / earnings screens foran reload.
- **Rider app:** home par **"3 rides pe Rs 150 off 🎉"** card (hilta hua 🎁, dots + "1/3 use"), ride options par **purana fare kata hua + naya hara**, "🎉 Rs 150 off khud lag gaya · 1/3", live ride card par pill "Rs 150 off · ride 2/3", trip complete par **confetti** "You saved Rs 150", rating panel par kata hua fare + chip, History mein kata hua fare. Aakhri ride par copy badalti hai ("Agli ride pe Rs 150 off").
- **Captain app:** Drive tab par **challenge card** (progress bar par tier flags, "Bas 2 aur, Rs 200 pakke! 🔥", din baqi, tier boxes ✓), request par "🎁 Rider Rs 710 dega · aap ko poore Rs 860", ride card par "Rs 710 cash wasool karein" + "Welcome offer wala rider: aap ko poore Rs 860 — Rs 150 SkarduRide dega", trip complete par sahi alert, tier poora hone par **confetti + "Bonus mil gaya! Rs 200"**, earnings summary mein bonus row + bonus history (paid / agle payout mein), Commission screen mein "Rewards jo SkarduRide aap ko deta hai" (discounts + bonuses). Confetti khalis `Animated` hai (koi native module nahi). Light / dark dono, English / Roman Urdu dono.
- **Admin → "Rewards 🎁" tab:** rider offer on/off, amount, rides, minimum; challenge on/off, window (daily / weekly / monthly), min km, max per rider, 1–5 tiers (add / remove); totals (discounts, cash/online, riders, bonuses earned / paid, abhi captains ko kitna dena hai), **per-rider usage** (2/3), **per-captain bonuses**, **live challenge** progress. Earnings tab par period cards mein "🎁 Rewards − Rs X · Net after rewards", payout table mein Rewards column, payout history mein 🎁.
- **Purani apps:** Rider 2.1.5 / 2.2 ko discount nahi (feature header nahi), un ka flow bilkul wohi. Captain 1.0 ko `fare` = jo rider dega (sahi cash), aur "SkarduRide owes you" mein discounts + bonuses shamil (wahan yeh line sirf online rides hon tab dikhti hai — Captain 1.1 mein hamesha).

**Faisle (khud kiye):** minimum Rs 50 rider deta hai; offer sirf rewards-aware apps ko; bonus tiers 200/300/500, min 1 km, max 3 per rider; hafta Pakistan time Mon–Sun; bonus "per tier aik dafa", band karne par nayi credit nahi (pehle wale qaim); booking par lagi discount baad mein admin offer band kare tab bhi us ride par qaim; online-paid discount captain ko "owe" nahi hota (share pehle hi poora); purane rides par koi retro bonus nahi.

**Tests:** backend unit **71** ✅ (+13: discount math, cap, ledger cash / online / payout-then-online, challenge count + per-rider cap, progress, week window, config validation, phone hash, push templates) · end-to-end **428** ✅ (+64 `test/v23p5.js`: admin config + validation, estimate / booking / request fields, cancel doesn't consume, captain gross + commission on full fare, cash discount owed, online share full, 3/3 then none, delete + re-signup same phone = no offer, old app no discount, Rs 50 cap, offer off, challenge tiers + per-rider cap + once only + pushes, earnings bonus, payouts settle discounts + bonuses, admin report, owner net, challenge off) · app **48** ✅ (+11 `test/rewards.test.ts`) · push config ✅ · typecheck ✅.

**Previews:** `phase5-rider-home-banner-{light-en,dark-ur}`, `phase5-rider-options-strikethrough-light-en`, `phase5-rider-ride-card-dark-ur`, `phase5-rider-celebration-light-en`, `phase5-rider-rating-saved-light-en`, `phase5-captain-challenge-light-en`, `phase5-captain-request-reward-light-en`, `phase5-captain-ride-topup-dark-ur`, `phase5-captain-bonus-celebration-dark-ur`, `phase5-captain-challenge-after-dark-ur`, `phase5-captain-earnings-bonus-dark-ur`, `phase5-admin-rewards-light`, `phase5-admin-earnings-light` + **`phase5-overview.png`**. Tooling: `/workspace/work/v23p5/` (`seed5.js`, `shoot5.py`, web export `/workspace/work/v23p5web` on :8201, server :4091).

### 📘 Seekho: Discount platform ke hisse se (ledger)
- **File:** `backend/src/rewards.js` (`discountOwed`), `src/ridePayments.js` (`settle`), `src/commission.js` (`summary`)
- **Concept:** fare do hisson mein socho: *captain kya kamata hai* (poora fare − commission) aur *rider kya deta hai* (fare − discount). Farq hamesha SkarduRide ka. Cash ride par captain ke paas kam paisa aaya, is liye SkarduRide us ka qarzdar ban jata hai; online par SkarduRide khud kam paisa leta hai aur captain ko poora share deta hai.
```js
const discountOwed = r => (r.status !== 'cancelled' && !isOnlinePaid(r) ? r.discount || 0 : 0);
// cash: captainNet = (fare - discount) + discountOwed - commission === fare - commission
```

### 📘 Seekho: "Reserve" karo, "consume" baad mein
- **File:** `rewards.js` (`applyWelcome`, `welcomeUsed`, `consumeWelcome`)
- **Concept:** booking par offer ride par likh dete hain (rider ko foran dikhe), lekin "use hua" sirf **completed** rides gin kar. Cancel = ride ginti mein nahi = offer bacha rehta hai. Koi counter ghatana-barhana nahi, is liye galti ka chance kam.
```js
Ride.countDocuments({ passenger: user._id, status: 'completed', 'reward.kind': 'welcome' })
```

### 📘 Seekho: Phone ka hash (abuse se bachao, privacy bhi)
- **File:** `rewards.js` (`phoneHash`), `models/RewardClaim.js`
- **Concept:** account delete hone par number mit jata hai, lekin hum number ka **HMAC** (secret key ke sath) rakhte hain. Wohi number dobara aaye to wohi hash banta hai → "pehle hi 3 use ho chuke". Hash se number wapas nahi nikal sakta.
```js
crypto.createHmac('sha256', secret).update('welcome:' + phone).digest('hex')
```

### 📘 Seekho: Unique index = "sirf aik dafa"
- **File:** `models/CaptainBonus.js`, `rewards.js` (`creditCaptain`)
- **Concept:** `{ captain, periodKey, tier }` par unique index. Do requests aik sath bhi aayein to doosri `E11000 duplicate key` deti hai aur hum use chup chaap ignore karte hain — bonus kabhi double nahi.
```js
try { await CaptainBonus.create({ captain, periodKey, tier, amount }); } catch (e) { if (e.code !== 11000) throw e; }
```

### 📘 Seekho: Confetti bina library
- **File:** `app/src/rewards/Rewards.tsx` (`Confetti`), `logic.ts` (`confettiPieces`)
- **Concept:** 36 chhote rangeen `Animated.View`, har aik ka apna `Animated.Value` (0→1) jo `translateY`, `translateX`, `rotate`, `opacity` mein interpolate hota hai. Pieces ki jagah aik seeded random se banti hai (har dafa same, test ho sakta hai), aur native driver par chalta hai to phone par smooth.
```ts
transform: [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [0, height * 0.85] }) }, { rotate: a.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${p.spin}deg`] }) }]
```

## ✅ OTA 17 Dec 2026: waiting charge + "5 min aur" + search auto-cancel + ride code (OTP)

Rider 2.3.2 (vc11) / Captain 1.1.2 (vc4) ko OTA se (JS-only, koi native module nahi). Tafseel: `docs/WAIT_OTP.md`.

- **Waiting charge:** captain "I've arrived" dabaye → rider ko push. Pehle **5 min muft**, phir **Rs 5 har poore minute**; dono apps mein live timer (server ki ghari se). Trip shuru hote hi charge **fare mein jud jata hai** (`fareBase` + `waitCharge`), is liye commission / captain share / payout / receipt sab mein shamil. Rider receipt: Safar ka kiraya + Intezar (N min) = Kul; History mein "intezar Rs X shamil".
- **"Please give me 5 min":** rider aik dafa maang sakta hai → captain ko push + Han / Nahi card. Han = **10 min muft**.
- **Search auto-cancel:** 15 min mein koi captain accept na kare to **server** ride cancel karta hai (`cancelledBy: system`, koi fee nahi), rider ko push + app mein "15 min mein kisi ne accept nahi kiya… koi fee nahi"; searching ke dauran countdown. Expired request koi captain accept nahi kar sakta.
- **Ride code (OTP):** accept par 4 hindson ka code; rider ko app (aur "captain pohanch gaya" push) mein dikhta hai, captain ko **kabhi nahi**. Captain "Start trip" par code likhta hai; ghalat code gina jata hai, 5 ghalat → 5 min lock.
- **Admin → Rides → Ride rules:** sab values (5 / 10 min, Rs 5/min, cap, 15 min, OTP on/off, attempts) badal sakte hain. Rides table mein "incl. wait", "🔐 code ✓", "auto-cancelled".
- **Purani apps:** sirf woh ride jis mein **dono** apps `X-SR-Features: waitotp` bhejein us par waiting charge / code. Purani rider / captain app = fare wohi, code nahi. Captain ki request header ke baghair (purani app ya rollback) kabhi code nahi maangti. Online pehle pay ho chuka ho to waiting charge nahi (`waived: prepaid`).

**Tests:** backend unit +13 (`test/unit.js` ride rules), e2e `test/waitotp.js`, app `test/waitOtp.test.ts` (+10).

### 📘 Seekho: Timer server ki ghari par
- **File:** `app/src/ride/waitLogic.ts` (`clockOffset`, `liveWait`)
- **Concept:** phone ki ghari aksar 1-2 min aage/peeche hoti hai. Server har ride ke sath `serverTime` bhejta hai; app farq (offset) yaad rakhti hai aur har second `Date.now() + offset` se timer chalati hai — dono phones par aik jaisa waqt, aur asal charge server hi lagata hai.
```ts
const waitedSec = Math.floor((now - Date.parse(w.arrivedAt)) / 1000);
const chargeableMin = Math.max(0, Math.floor((waitedSec - w.freeMin * 60) / 60));
```

### 📘 Seekho: Feature header se purani apps mehfooz
- **File:** `backend/src/rideRules.js` (`wants`, `waitTerms`, `otpTerms`)
- **Concept:** booking par rider app, accept par captain app ka header ride par "stamp" hota hai. Dono naye hon tab hi naya rule. Is tarah purani app kabhi aisa fare nahi dekhti jo woh samjha na sake, aur kabhi aisa code nahi maanga jata jis ka khana us ke paas nahi.
```js
const applies = !!(cfg.waitEnabled && riderApp && captainApp);
```

## ✅ 18 Dec 2026 (raat ka feature): Demand pricing (surge) + Quiet time — release v1.3.3

Rider **2.3.3 (vc13)** / Captain **1.1.3 (vc5)**, poora release (APK + GitHub Release + Vercel), OTA nahi. Tafseel: `docs/SURGE.md`.

- **Kaise:** rider ke pickup ke 3 km mein pichle 10 min ke riders (demand) vs free online captains (supply). Riders zyada → kiraya **upar** (`1 + (ratio−1)×0.25`, 0.05 par neeche round, max **1.5x**). Bohat free captains (≥3, aur riders ke 3 guna) → **Quiet time 0.9x** = 10% tak off.
- **Captain ki kamai kabhi kam nahi:** surge = captain ko zyada fare (commission wahi %). Quiet time = fare wahi rehta hai, rider ka discount **SkarduRide ke hissay** se (welcome offer jaisa, cash ride par payout mein captain ko wapas) aur **commission se kabhi zyada nahi**. Welcome offer ke sath stack nahi.
- **Rider:** vehicle options ke upar "⚡ High demand · fares 1.5x" / "🔥 Busy" (amber) ya "🌙 Quiet time · up to 10% off" (green). Book karte waqt app wohi multiplier bhejti hai jo dikhaya; demand barh jaye to server 409 deta hai aur app "Fare went up… Book at Rs X?" poochti hai. Ride card par "Booked during high demand (1.25x)" / "Quiet time: Rs 30 off".
- **Captain:** "Busy areas" card (ilaqay ka naam, riders vs captains, kitna door; tap = directions) + map par narangi heat circles "1.3x" labels ke sath; request card par "⚡ 1.25x surge · +Rs 80 for you".
- **Admin → Rides → Demand pricing (surge):** on/off, max multiplier, step, min requests, quiet on/off + multiplier, idle captains, radius, window; live areas table; 24h surge rides (+captains ko extra) aur quiet rides (SkarduRide ka discount). Rides table mein ⚡ / 🌙 tag.
- **Purani apps:** sirf `X-SR-Features: surge` bhejne wali app (Rider 2.3.3+) par. Purani rider app = normal kiraya, koi 409 nahi. Purani Captain app surge ride ka (zyada) fare aur quiet ride par purani "Rider pays · you earn full" line dekhti hai.

### 📘 Seekho: demand/supply se multiplier
- **File:** `backend/src/surge.js` (`multiplierFor`, `quietDiscount`)
```js
const ratio = demand / Math.max(1, supply);
const m = Math.min(cfg.maxMultiplier, Math.floor((1 + (ratio - 1) * cfg.stepPerRatio) * 20) / 20);
const discount = Math.floor(Math.min(fare * (1 - m), fare * ratePct / 100) / 10) * 10; // quiet: commission se zyada nahi
```

## ✅ 19 Dec 2026 (subah ka feature): CNIC half-auto verification — release v1.3.6

Rider **2.3.6 (vc19)** / Captain **1.1.6 (vc8)**, poora release (APK + GitHub Release + Vercel), OTA nahi. Tafseel: `docs/CNIC_VERIFY.md`.

- **Captain:** CNIC front/back ki photo lagate hi server (free OCR, tesseract.js, model bundled) naam, CNIC number, expiry, tareekh-e-paidaish parh kar form bhar deta hai ("from CNIC"); jo captain ne khud likha woh kabhi overwrite nahi. Naye fields: CNIC expiry (zaroori) + Lifetime box, DOB (optional). Expired CNIC / under 18 / duplicate CNIC wahin block.
- **Face match:** selfie vs CNIC wali tasveer (face-api, TensorFlow.js WASM) → % score (≥55 match, 40-54 unsure, <40 alag banda).
- **Admin → Driver KYC:** Auto-check column + card (typed vs photo se parha, har check ✓/!/✗, face bar, Re-run). Confirmed expired date / under 18 kabhi approve nahi; sirf photo wale masle (OCR ghalti ho sakti hai) par "Approve anyway?" confirm. Aakhri faisla admin ka.
- **Purani Captain apps:** `X-SR-Features: cnicauto` ke baghair pehle jaisa submit; admin ko auto-check phir bhi milta hai.
- **Safepay fix:** `fetchPayment` ab `data.state` (reporter v1) bhi parhta hai → card payments sahi "paid".
- **Tests:** backend unit **125** (+20), e2e **562** (+33 `test/cnic.js`, real OCR + face fixtures), app **135** (+10 `test/cnicAuto.test.ts`), typecheck ✅. v23p5 / manualpay test logins ab apna X-Forwarded-For use karte hain (fast run par OTP per-IP limit se 429 aata tha).

## ✅ 19 Dec 2026 (Aqeel ka fix): Captain app band ho tab bhi Online — Captain 1.1.7 (vc9)

Masla: captain Online kar ke app band/minimise karta to location aana band, 2 min baad riders ke map se ghayab. Ab Online hote hi Android foreground service ("SkarduRide Captain: Aap online hain") har ~15 s location bhejti hai, app band/swipe hone par bhi; Offline/sign-out par band. "Allow all the time" permission screen (Roman Urdu), battery optimisation dialog. Server: `bg` heartbeat, `online` reply se service khud rukti hai, 1 h khamosh background service / 8 h koi bhi khamosh → auto Offline + push. Rider app same. Tafseel: `docs/BG_LOCATION.md`.

## ✅ 19 Dec 2026 (Aqeel ka fix): Captain bonus offers aik sath, hamesha — OTA Captain 1.1.7

Aqeel: "bonus hamesha rehna chahiye … Yango / inDrive jaisa karo." Pehle sirf aik challenge tha. Ab Uber Quest / Yango ki tarah **kai offers aik sath** chalte hain, har ride har offer mein ginti hai, aur round khatam hote hi agla round khud shuru (captain ka apna round, approval ke din se). Tafseel: `docs/CAPTAIN_OFFERS.md`.

- **Default offers** (admin badal sakta hai): ☀️ **Daily quest** 3 rides → Rs 30, 6 → +Rs 50 (har raat 12 baje naya) · 🏆 **Weekly challenge** 10/20/30 → Rs 200/300/500 (purana challenge, wohi keys) · 🎉 **New captain welcome** approval ke pehle 7 din mein 5 rides → Rs 300 (sirf aik dafa).
- **Admin › Rewards:** "Captain bonus offers" editor — naam (English + Roman Urdu), length 1 / 3 / 7 / 30 din ya custom 1–90, 1–5 tiers, optional peak hours (PKT), On/Off, "one time only", + Add offer (max 8), Reset to default offers, master switch. Live view: har captain ki har offer ki progress. Captain bonuses table offer ke hisaab se.
- **Paisa:** bonus SkarduRide ke hisse se, captain ki kamai kabhi kam nahi. Har tier har round mein sirf aik dafa (unique key offer + round + tier). Weekly offer purani `cap:week:` keys rakhta hai → pehle diya hua bonus dobara nahi milta. Purani settings (window/tiers/on-off) Weekly challenge offer mein chali gayi.
- **Captain app (OTA):** Drive tab par "🎁 Aap ke bonus offers" — har offer ka card: progress bar, "Bas 2 aur, Rs 50 pakke!", kitna waqt baqi (minute/ghante/din), "Naya round raat 12 baje shuru" / "Agla round Sat 26 Dec ko · Round 2", naye captain ko "NAYA CAPTAIN 🎉" badge. Aik ride se 2 bonus mile to "2 bonus aik sath!". Push "Bonus mil gaya" mein offer ka naam. Purani apps ko pehle jaisa sirf weekly card.
- **Tests:** backend unit **138** (+4), e2e **621** (+28 `test/offers.js`: parallel bonuses, welcome one-time, rollover, disabled hidden, peak hours, admin re-save = no double pay, admin live view, old app), app **151** (+4), typecheck ✅. Purane e2e suites ab sirf weekly offer ke sath chalte hain (un ke paise ke hisaab isi par bane hain).

## ✅ 20 Dec 2026 (raat ka feature): Offer your fare (inDrive style) — release v1.3.8

Rider **2.3.7 (vc21)** / Captain **1.1.8 (vc10)**, poora release (APK + GitHub Release + Vercel), OTA nahi. Tafseel: `docs/OFFER_FARE.md`.

- **Rider:** booking par apna kiraya khud chunein (normal kiraye ka 80%–150%, Rs 10 steps). Normal kiraya chuna to aam ride.
- **Captain:** har captain offer accept kar sakta hai; Captain 1.1.8+ zyada qeemat ka **counter** bhi bhej sakta hai.
- **Rider faisla karta hai:** counters (naam, rating, gaari, faasla, qeemat — phone kabhi nahi) → accept / decline / apni offer **raise** (sirf upar, sirf searching mein).
- **Paisa:** assign hone ke baad qeemat pakki; commission `ride.fare` par jaisa pehle. Rider ki chuni qeemat par welcome/quiet discount ya surge nahi.
- **Purani apps:** `X-SR-Features: offerfare` ke baghair normal kiraya; purane captain sirf offer wala fare dekh kar Accept.
- **Admin:** Rides › "Offer your fare" (on/off, minPct, maxPct, maxCounters), live 24h numbers.
- **Tests:** backend unit **146**, e2e **760**, app **162**, typecheck ✅.
- **Release:** main 411253b, tag v1.3.8, https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.3.8 (SkarduRide-v2.3.7.apk 55,543,422 B + SkarduRide-Captain-v1.1.8.apk 55,660,746 B, same key 4d5df14f…). Vercel prod dpl_DBUoG6GMe16oeWLB5eYjDXvwh6UV (rollback dpl_Ga6yUxwQCCz4gU4RwU1TcqSxcufA), env vars untouched. Smoke ✅ (health, /admin, estimate with/without offerfare, version 2.3.7/21 + 1.1.8/10).
- **Agla feature:** Scheduled rides (book for later).

## ✅ 21 Dec 2026 (raat ka feature): Scheduled rides — release v1.3.9

Rider **2.3.8 (vc23)** / Captain **1.1.9 (vc11)**, poora release (APK + GitHub Release + Vercel), OTA nahi. Tafseel: `docs/SCHEDULED_RIDES.md`.

- **Rider:** ride baad ke liye book karein (30 min se 7 din aage). Kiraya booking par lock (normal kiraya, cash). Pickup se ~15 min pehle server khud captain dhoondta hai + notification.
- **Home:** Upcoming rides card (alert time), dispatch se pehle muft cancel.
- **Captain:** scheduled ride aam request ki tarah, "Pickup 9:30 am" label; normal kiraya, normal commission.
- **Purani apps:** `X-SR-Features: schedule` ke baghair estimate mein schedule nahi aata.
- **Admin:** Rides › Scheduled rides (settings + list).
- **Release:** main 75e8c17 (APKs from branch commit fa77375), tag v1.3.9, https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.3.9 (SkarduRide-v2.3.8.apk 55,559,018 B sha256 23840f72…c64696 + SkarduRide-Captain-v1.1.9.apk 55,676,342 B sha256 ac55b7fe…51bbfd2, same key 4d5df14f…). Vercel prod dpl_3dZ7nFQjSLoSm3Vdc1Z3GPiWwc1n (rollback dpl_DBUoG6GMe16oeWLB5eYjDXvwh6UV), env vars untouched. Smoke ✅ (health db up, /admin 200, estimate with/without schedule header, version 2.3.8/23 + 1.1.9/11, admin endpoints 401 unauthenticated).

## ✅ 21 Dec 2026 (raat): Admin panel redesign — release v1.3.10 (web only)

Sirf admin UI (`backend/public/admin/index.html`, `admin.css`, `admin.js`). API, auth, data writes bilkul wahi. Koi app build nahi.

- **Left sidebar** icons ke sath (Overview / Operations / Money / Engage groups), counts (payments, fares, KYC) sidebar mein. Desktop par collapse (icon-only, yaad rehta hai), mobile par hamburger → drawer.
- **Glass header:** breadcrumb + page title, Live/updated dot, light/dark toggle (system default rehta hai, choice browser mein save), Logout.
- **Dashboard:** 4 KPI cards (Total rides + completion rate, Online captains of total, Rides last 24h + active, Commission + paid/owed) sirf `/admin/stats` se; baqi numbers "More numbers" tiles mein; Latest rides table + "View all rides".
- **Har page:** naye tables (sticky header, hover), dot badges, buttons, toggle switches (pehle bade checkbox the), forms focus ring, frosted modals (sidebar/header bhi dhak jate hain), empty states icon ke sath, loading shimmer.
- **Tests:** backend unit **155**, e2e **722**, ALL PASSED (local Mongo; test proxy ne sirf 429 rate-limit retries kiye).
- **Release:** main d281fdd, tag v1.3.10, https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.3.10 (no APKs, admin-only; v1.3.9 stays "Latest" for the apps). Vercel prod dpl_5NdmFB4jK9nM3xknaKSEgydC1ZoZ (rollback dpl_3dZ7nFQjSLoSm3Vdc1Z3GPiWwc1n), env vars untouched. Smoke ✅ (health db up, /admin 200 with new sidebar, version 2.3.8/23, admin endpoints 401 unauthenticated).

## ✅ 22 Dec 2026 (raat ka feature): Saved places (Home / Work) + recent destinations — release v1.3.11 (backend + admin live; APKs pending)

Tafseel: `docs/SAVED_PLACES.md`. Uber / Careem / Yango jaisa.

- **Rider (2.3.9+):** Home par 🏠 Ghar · 💼 Kaam · recent trips chips (ek tap = drop). Search mein "Saved places" (Home/Work set / badlein / hatayein) + "Recent" (naye pehle, 150 m wale aik, "3 safar", Saaf karein). Kisi result par long-press = "Home / Work save karein".
- **Captain (1.1.10+):** Drive tab par "🏠 Mera ghar" card; jo request ghar ki taraf le jaye (drop pickup se ≥1 km zyada qareeb) us par "🏠 Aap ke ghar ki taraf". Sirf info: fare / commission / bonus bilkul wahi.
- **Admin › Rides › Saved places:** on/off, toward-home tag on/off, 5 named places, 5 recent, 90 din, 1 km; usage numbers.
- **Purani apps:** `X-SR-Features: places` ke baghair kuch naya nahi. DB sirf additive (`savedplaces` collection, `User.placesRecentClearedAt`).
- **Tests:** backend unit **161** (+6), e2e **757** (+35 `test/places.js`), app **179** (+7 `test/places.test.ts`), typecheck ✅. (Test fixes: support test ab website par Safepay wala contact number allow karta hai; schedule test header regex.)
- **Release:** main c62455c, tag v1.3.11, https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.3.11 (no APKs, v1.3.9 "Latest" rehta hai). Vercel prod dpl_8zNKUYSaxeBdiJ7AU4pQr1UPzrET (rollback dpl_6XVMVRzuqUT939bXRaqSiU4prGHk), code-only deploy, env vars untouched. Smoke ✅ (health db up, /admin 200 + naya panel, estimate, version 2.3.8/23, admin endpoints 401).
- **APK ruke:** release upload keystore (4d5df14f…) is machine par nahi, EAS par bhi credentials nahi, GitHub secrets khali. Naye key se APK purani app ke upar install nahi hogi, is liye nahi banaye. App code main par hai; `/api/app/version` 2.3.8 par hi.
- **Agla feature:** Add a stop (multi-stop rides).

## 2026-12-23 v1.3.12 Add a stop (multi-stop rides)
- Backend + admin live (Vercel dpl_DcdPLBLpGohJ9eb2uyCgVQMYbo6w; rollback dpl_4MWpn4RvDvvYYSzrtDBSVG5pSkHw). Rider 2.3.10 (vc27) + Captain 1.1.11 (vc14) APKs on the v1.3.12 release.
- Fare = full OSRM route + Rs 30 per stop (admin: 1-2 stops, fee); captain earns the whole fare; feature header `stops`; old captains never see rides with stops.
- Tests: unit 171, e2e 788, app 187. Docs: docs/ADD_A_STOP.md

## 2026-12-23 v1.3.13 Animated splash + naam "Skardu Ride"
- **Animated splash (Rider + Captain):** brand rang (Rider #0E7C66, Captain #0B1F1A) -> logo bounce ke sath aata hai -> Skardu ke halke map mein zoom, chhoti gaari route line par chalti hai -> white screen par logo + "Skardu Ride" wordmark (Captain par "CAPTAIN" pill). ~2.7 s + 0.25 s fade, sirf cold start par (warm start / remount par nahi). Reduced motion ON ho to sirf static logo. App peeche boot hoti rehti hai; splash zyada se zyada 6 s.
- **Native splash** ab sirf brand rang (transparent image, dark mode mein bhi wahi rang), JS splash usi rang par shuru hota hai: koi white flash nahi.
- **Map:** bundled image `app/assets/splash/map-skardu.jpg` (OpenStreetMap tiles z16 + OSRM route, halka grey style), "© OpenStreetMap contributors" map par. Google Maps nahi. Gaari `assets/splash/car.png`.
- **Code:** `app/src/splash/AnimatedSplash.tsx` (aik `Animated.Value`, native driver, 60 fps; koi naya native dependency nahi), `app/src/splash/splashLogic.ts` (timeline, cover mapping, car keyframes), `App.tsx` wiring.
- **Naam:** Rider "SkarduRide" -> **"Skardu Ride"**, Captain -> **"Skardu Ride Captain"** (launcher label, Amazon builds bhi, login wordmark, app ke texts). Package names, slugs, schemes, URLs, repo bilkul wahi.
- **Versions:** Rider 2.3.11 (vc28), Captain 1.1.12 (vc15). Backend mein sirf `/api/app/version` bump.
- **Tests:** backend unit 171, e2e (same), app **197** (+10 `test/splash.test.ts`), typecheck ✅.

### 📘 Seekho: aik Animated.Value se poori kahani
- **Concept:** `t` 0 se 2700 (ms) tak chalta hai. Har cheez (logo scale, map zoom, gaari ki position / rotation, white screen) `t.interpolate({ inputRange: [ms...], outputRange: [...] })` hai. Is tarah sab aik hi native animation par sync rehta hai.
```ts
const carX = t.interpolate({ inputRange: car.input, outputRange: car.x, extrapolate: 'clamp' });
const popScale = t.interpolate({ inputRange: [0, 120, 330, 450, 540, 600], outputRange: [0, 0, 1.18, 0.94, 1.03, 1] });
```
Gaari route ke points par **distance ke hisaab se** time leti hai (barabar speed), aur mor par 60 ms mein ghoomti hai; angles "unwrap" hote hain taake 350° -> 10° par gaari ulta chakkar na kaate.


## 2026-12-24 — v1.3.14: Share trip link + safety check-in
- Rider 2.3.12 (vc30) + Captain 1.1.13 (vc17). Rider shares a private /t/<token> link (route, captain first name, car + plate, live car, ETA; no phones/fare); safety check-in asks "Are you OK?" when the car stands still 5 min or the trip runs late; help / no reply -> admin safety alert. Details: docs/SHARE_TRIP.md.
- Tests: unit 180, e2e 861, app 205, typecheck clean. Captain earnings untouched.
