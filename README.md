<p align="center">
  <img src="design/icon-512.png" width="110" alt="SkarduRide logo" />
</p>

<h1 align="center">SkarduRide v2</h1>
<p align="center">Ride-hailing app for Skardu, Gilgit-Baltistan · Bike, Mini & Car · Cash payments</p>

<p align="center">
  <a href="https://skarduride-v2.vercel.app">Website</a> ·
  <a href="https://skarduride-v2.vercel.app/admin">Admin panel</a> ·
  <a href="https://skarduride-v2.vercel.app/api/health">API health</a> ·
  <a href="https://github.com/Aqeel201/skarduride-v2/releases/latest">Download APK</a>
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
- Phone-number login (demo OTP while no SMS provider is connected)
- English by default, with a Language switch in Profile for Roman Urdu (choice is remembered)
- Pick pickup / drop from popular Skardu places, search (OpenStreetMap), your GPS location, or by tapping the map
- Road route on the map (OSRM), distance, time and fare estimate in PKR for Bike, Mini and Car
- Request a ride and follow it live: searching → accepted → arriving → on trip → completed
- Captain details (name, vehicle, plate, rating) with one-tap call
- Cancel before the trip starts, rate the captain, ride history

**Captain**
- Register a vehicle (bike / mini / car, model, plate, color)
- Go online / offline, see nearby requests for your vehicle type sorted by distance
- Accept (first captain wins, atomically), update status, navigate with Google Maps, call passenger
- Earnings: today, this week, all time, 10% commission breakdown

**Admin panel** (`/admin`)
- Stats (users, captains online, active / completed / cancelled rides, gross fares, commission)
- Rides with status filter, users with search and block / unblock, captains with online status

## Tech stack

| Part | Stack |
| --- | --- |
| Mobile app | Expo SDK 58, React Native 0.88, TypeScript |
| Map | MapLibre GL JS in a WebView with free OpenFreeMap tiles (no API key, no billing) |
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
| GET / PATCH | `/api/me` | profile |
| POST | `/api/me/captain` | register vehicle |
| POST | `/api/fare/estimate` | `{ pickup, drop }` → distance, time, fares |
| POST | `/api/rides` | request ride |
| GET | `/api/rides/active`, `/api/rides/history`, `/api/rides/:id` | |
| POST | `/api/rides/:id/cancel`, `/api/rides/:id/rate` | |
| POST | `/api/captain/status`, `/api/captain/location` | online / location |
| GET | `/api/captain/requests`, `/api/captain/earnings` | |
| POST | `/api/captain/rides/:id/accept`, `/api/captain/rides/:id/status` | |
| * | `/api/admin/*` | admin (JWT from `/api/admin/login`) |

## Limitations (v2.0)

- No SMS provider yet: OTP runs in **demo mode** (code `123456`, shown in the app). Set `DEMO_OTP=false` and add an SMS gateway before a public launch.
- Cash only; no in-app payments.
- Captain documents (CNIC / licence) are not verified in-app.
- Updates use polling (4 s), not push notifications.
- Public OSRM / Nominatim servers are rate-limited; fine for a pilot, self-host for scale.

## License

MIT © Aqeel Ahmed
