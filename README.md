<p align="center">
  <img src="design/icon-512.png" width="110" alt="SkarduRide logo" />
</p>

<h1 align="center">SkarduRide v2</h1>
<p align="center">Ride-hailing app for Skardu, Gilgit-Baltistan · Bike, Mini & Car · Cash payments</p>

<p align="center">
  <a href="https://skarduride-v2.vercel.app">Website</a> ·
  <a href="https://skarduride-v2.vercel.app/admin">Admin panel</a> ·
  <a href="https://skarduride-v2.vercel.app/api/health">API health</a> ·
  <a href="https://github.com/Aqeel201/skarduride-v2/releases/latest">Download APK</a> ·
  <a href="https://skarduride-v2.vercel.app/privacy">Privacy</a>
</p>

---

## Screenshots

| Login | Home | Fare options | Captain found |
| --- | --- | --- | --- |
| <img src="docs/screenshots/01-login.png" width="190"> | <img src="docs/screenshots/03-home.png" width="190"> | <img src="docs/screenshots/05-fares.png" width="190"> | <img src="docs/screenshots/07-accepted.png" width="190"> |

| Rate the ride | Ride history | Captain: requests | Captain: active trip |
| --- | --- | --- | --- |
| <img src="docs/screenshots/09-rate.png" width="190"> | <img src="docs/screenshots/10-history.png" width="190"> | <img src="docs/screenshots/13-captain-requests.png" width="190"> | <img src="docs/screenshots/14-captain-trip.png" width="190"> |

**Admin panel**

<img src="docs/screenshots/admin-dashboard.png" width="780">

> Screenshots are from the test run of the full flow (demo accounts).

## Features

**Passenger**
- Sign in with Google (Android) or with a mobile number (demo OTP while no SMS provider is connected)
- Check for updates in Profile, plus a dismissible banner when a newer APK is published
- English by default, with a Language switch in Profile for Roman Urdu (choice is remembered)
- Pick pickup / drop from popular Skardu places, search (OpenStreetMap), your GPS location, or by tapping the map
- Road route on the map (OSRM), distance, time and fare estimate in PKR for Bike, Mini and Car
- Request a ride and follow it live: searching → accepted → arriving → on trip → completed
- Captain details (name, vehicle, plate, rating) with one-tap call
- Cancel before the trip starts, rate the captain, ride history

**Captain**
- Driver verification (KYC): full name, CNIC number, CNIC front/back, selfie, driving licence, vehicle and its registration photo (camera or gallery, compressed in-app)
- Status screen (under review / rejected with reason / approved); resubmit after a rejection. Only approved captains can go online or accept rides (enforced by the API)
- Go online / offline, see nearby requests for your vehicle type sorted by distance
- Accept (first captain wins, atomically), update status, navigate with Google Maps, call passenger
- Earnings: today, this week, all time, commission breakdown (rate set by the admin, default 10%)
- Commission (no monthly fee): captains only owe the commission on rides they completed. Profile shows an earnings summary, the commission owed, the rides behind it and payment history; with nothing owed it shows "Nothing due". **Pay with Easypaisa**: amount, account name/number with Copy, opens the Easypaisa app (or Play Store), then the captain submits the TID; an admin approves or rejects it. Optional card/wallet checkout via Safepay (off unless `SAFEPAY_ENABLED=true`)

**Admin panel** (`/admin`)
- Stats (users, captains online, active / completed / cancelled rides, gross fares, commission)
- Rides with status filter, users with search and block / unblock, captains with online and KYC status
- Commission Payments: Easypaisa TIDs waiting for review with Approve / Reject (reason shown to the captain), approved/rejected history, commission owed per captain, settings (commission %, Easypaisa account name and number). Approved payments reduce what the captain owes; Safepay payments are approved automatically
- Driver KYC: pending list with count, full details and document photos (served only to a logged-in admin), approve / reject with a reason, approved and rejected lists

## Tech stack

| Part | Stack |
| --- | --- |
| Mobile app | Expo SDK 58, React Native 0.88, TypeScript |
| Map | MapLibre GL JS in a WebView with free OpenFreeMap tiles, Google-Maps-like colours, optional free satellite (EOxCloudless 2016, CC BY 4.0); no API key, no billing. See docs/MAP.md |
| Routing / search | OSRM public server, Nominatim + built-in list of Skardu places |
| Backend | Node.js, Express, Mongoose, JWT, deployed as a Vercel serverless function |
| Database | MongoDB Atlas (free M0) |
| Realtime | Polling every 4 s (works on serverless, no sockets needed) |

## Project structure

```
skarduride-v2/
├── app/                      # Expo / React Native app (Android package com.skarduride.app)
│   ├── App.tsx               # Root: auth gate + tabs
│   ├── plugins/              # Config plugin for release signing (reads keystore from Gradle props)
│   ├── scripts/build-apk.sh  # Local release APK build
│   └── src/
│       ├── api/              # Typed REST client
│       ├── components/       # UI kit, place picker
│       ├── context/          # Auth (token in AsyncStorage)
│       ├── data/             # Skardu places with coordinates
│       ├── i18n/             # English + Roman Urdu strings, language context (AsyncStorage)
│       ├── map/              # MapLibre WebView map
│       ├── navigation/       # Bottom tabs
│       ├── screens/          # Auth, Passenger, Captain, History, Profile
│       └── utils/            # Geo (OSRM / Nominatim), formatting, polling, location
├── backend/
│   ├── api/index.js          # Vercel entry
│   ├── src/app.js            # Express routes
│   ├── src/models/           # User, Ride, Otp
│   ├── src/fare.js           # Fare rules + OSRM distance
│   ├── public/admin/         # Admin panel (static HTML/JS)
│   └── test/flow.js          # End-to-end API test
└── design/                   # Icon source (SVG)
```

## Fares (PKR)

| Type | Base | Per km | Per min | Minimum |
| --- | --- | --- | --- | --- |
| Bike | 60 | 28 | 2 | 120 |
| Mini | 120 | 48 | 4 | 220 |
| Car (AC) | 180 | 65 | 6 | 320 |

Rounded to the nearest Rs 10. Change them in `backend/src/fare.js`.

## Run locally

**Backend**
```bash
cd backend
cp .env.example .env      # fill in MONGO_URI, JWT_SECRET, ADMIN_PASSWORD
npm install
npm start                 # http://localhost:4000  (admin: /admin)
npm test                  # end-to-end flow against http://localhost:4000
```

**App**
```bash
cd app
npm install
EXPO_PUBLIC_API_URL=http://<your-ip>:4000 npx expo run:android   # needs Android SDK
./scripts/build-apk.sh                                           # release APK -> app/dist/
```
Release signing: put `SKARDURIDE_STORE_FILE`, `SKARDURIDE_STORE_PASSWORD`, `SKARDURIDE_KEY_ALIAS`, `SKARDURIDE_KEY_PASSWORD` in `~/.gradle/gradle.properties`. Without them the APK is signed with the debug key.

## Deploy (Vercel)

Deploy the `backend/` folder as a Vercel project and set the environment variables from `.env.example` (`MONGO_URI`, `MONGO_DB`, `JWT_SECRET`, `ADMIN_PASSWORD`, `DEMO_OTP`). Atlas network access must allow Vercel (0.0.0.0/0 on the free tier).

## API

| Method | Path | |
| --- | --- | --- |
| POST | `/api/auth/request-otp` | `{ phone }` |
| POST | `/api/auth/verify-otp` | `{ phone, code, name? }` → `{ token, user }` |
| POST | `/api/auth/google` | `{ idToken, phone?, name? }` → `{ token, user }` or `{ needProfile, email, name }` for a new user |
| GET | `/api/app/version` | latest Android build: `latestVersion`, `versionCode`, `apkUrl`, `notes` |
| GET / PATCH | `/api/me` | profile |
| POST | `/api/me/captain` | register vehicle (legacy; still needs KYC approval to go online) |
| GET | `/api/kyc` | own verification status, details and which photos are uploaded |
| POST | `/api/kyc/image` | `{ kind, data }` one compressed JPEG/PNG as base64 (`cnicFront`, `cnicBack`, `selfie`, `license`, `vehicleReg`) |
| POST | `/api/kyc/submit` | `{ fullName, cnic, vehicle }` → status `pending` |
| POST | `/api/fare/estimate` | `{ pickup, drop }` → distance, time, fares |
| POST | `/api/rides` | request ride |
| GET | `/api/rides/active`, `/api/rides/history`, `/api/rides/:id` | |
| POST | `/api/rides/:id/cancel`, `/api/rides/:id/rate` | |
| POST | `/api/captain/status`, `/api/captain/location` | online / location |
| GET | `/api/captain/requests`, `/api/captain/earnings` | |
| GET | `/api/captain/commission` | own earnings, commission owed (completed rides only), unpaid rides, payments, Easypaisa details |
| POST | `/api/captain/commission/easypaisa` | submit an Easypaisa payment `{ tid, amount }` (pending until an admin approves) |
| POST | `/api/captain/commission/safepay` | start a Safepay checkout (only when `SAFEPAY_ENABLED=true`) |
| POST | `/api/captain/rides/:id/accept`, `/api/captain/rides/:id/status` | |
| * | `/api/admin/*` | admin (JWT from `/api/admin/login`), incl. `/api/admin/kyc`, `/api/admin/kyc/:id`, `/api/admin/kyc/:id/image/:kind`, `/api/admin/kyc/:id/approve`, `/api/admin/kyc/:id/reject`, `GET /api/admin/commission/payments?status=pending\|approved\|rejected\|all`, `POST /api/admin/commission/payments/:id/approve`, `POST /api/admin/commission/payments/:id/reject`, `GET /api/admin/commission/overview`, `GET/PUT /api/admin/commission/settings` |

## OTP / SMS

OTP delivery sits behind a provider interface in `backend/src/otp/` (`configured()`, `code()`, `send(phone, code)`). Codes are 6 digits, stored only as an HMAC, valid 5 minutes, max 5 wrong tries, and at most 3 codes per number per 10 minutes (plus a per-IP limit).

| Env var | |
| --- | --- |
| `OTP_PROVIDER` | `veevo` for real SMS via Veevo Tech; unset / `demo` = fixed code `123456` shown in the app |
| `VEEVO_API_KEY` | Veevo Tech API key/hash (required for `veevo`; read from env only, never logged) |
| `VEEVO_SENDER_ID` | optional approved sender ID / masking; unset = Veevo's default sender |
| `OTP_FALLBACK_DEMO` | default on: if the key is missing or a send fails, the demo code is used so login keeps working. Set `false` to refuse instead (recommended for a public launch) |
| `OTP_HASH_SECRET` | optional; defaults to `JWT_SECRET` |

To add another gateway, create `backend/src/otp/providers/<name>.js` and register it in `PROVIDERS`.

## Commission payments

Captains owe only the commission on rides they complete (no monthly fee). Each completed ride stores its commission at the rate in force when it completed. The rate is set in the admin panel (Commission Payments → Commission settings); before an admin saves one it comes from `COMMISSION_RATE_PCT` (default `10`).

Easypaisa: the captain pays to the account shown in the app and submits the TID; it stays **pending** until an admin approves it (owed amount goes down) or rejects it with a reason.

Safepay card/wallet checkout is optional and hidden unless enabled:

| Env var | |
| --- | --- |
| `SAFEPAY_ENABLED` | `true` to show "Pay with card / wallet" in the app; anything else = off |
| `SAFEPAY_ENV` | `sandbox` (default) or `production` (needs a verified Safepay merchant account) |
| `SAFEPAY_API_KEY` | Safepay public API key (`merchant_api_key`) |
| `SAFEPAY_SECRET_KEY` | Safepay secret key (`X-SFPY-MERCHANT-SECRET`), server only |
| `SAFEPAY_WEBHOOK_SECRET` | optional; verifies `payment.succeeded` webhooks at `/api/pay/safepay/webhook` |
| `PUBLIC_BASE_URL` | optional; defaults to `https://skarduride-v2.vercel.app` (Safepay return URLs) |

## Google Sign-In

Uses `@react-native-google-signin/google-signin` with OAuth clients in the Google Cloud project `skarduride`:
a **Web** client (its ID is the ID-token audience, set in `app/src/config.ts` and `GOOGLE_WEB_CLIENT_ID` on the backend)
and an **Android** client for package `com.skarduride.app` with the SHA-1 of the release upload key. A build signed with a
different key (e.g. the debug key) needs its own SHA-1 added to an Android client, otherwise Google returns `DEVELOPER_ERROR`.
New Google users add their mobile number once, so captains and passengers can call each other.

## Releasing an update

1. Bump `expo.version` and `expo.android.versionCode` in `app/app.json`.
2. Build the APK and publish it as a GitHub release asset.
3. Update `backend/src/appVersion.js` (version, versionCode, apkUrl, notes) and deploy the backend; installed apps then offer the update.

## Limitations (v2.1.3)

- SMS OTP via Veevo Tech once `OTP_PROVIDER=veevo` and `VEEVO_API_KEY` are set; otherwise demo mode (code `123456`, shown in the app).
- Cash only; no in-app payments.
- Driver documents are checked by a person in the admin panel (no automatic CNIC / NADRA check).
- Updates use polling (4 s), not push notifications.
- Public OSRM / Nominatim servers are rate-limited; fine for a pilot, self-host for scale.

## License

MIT © Aqeel Ahmed
