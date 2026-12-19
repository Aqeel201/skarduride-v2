# Captain online with the app closed (background location) — Captain 1.1.7, 19 Dec 2026

**Problem:** a captain switched Online, then closed / minimised SkarduRide Captain (only mobile data on). The app stopped
sending its location, so after 2 minutes riders no longer saw him on the map (and surge counted him as absent). He
appeared again only after opening the app.

**Fix (needs the new Captain APK 1.1.7; cannot go OTA: new native module + permissions):**

## Captain app
- Going **Online** starts an Android **foreground service** (`expo-location` `startLocationUpdatesAsync` +
  `expo-task-manager` task `skarduride-captain-location`) with a persistent notification
  **"SkarduRide Captain: Aap online hain"**. It keeps running in the background and after the app is swiped away
  (`killServiceOnDestroy: false`).
- Every ~15 s (on a ride ~5 s, e.g. while navigating in Google Maps) it posts the GPS fix to
  `POST /api/captain/location { location, bg: true }` with the saved login token. `distanceInterval` is 0 on purpose:
  a parked captain waiting for a ride must keep sending.
- While the app is open on screen the service does not post (the 3 s requests poll already carries the fix).
- **Offline**, sign-out, or the server replying `online: false` / 401 / 403 stops the service.
- Permission: on going Online the app explains (English / Roman Urdu) and asks for location **"Allow all the time"**
  (Android 11+ opens the app's location settings). If it is missing, an amber card on the Captain screen says
  "App band hone par riders aap ko nahi dekh sakte" with **Abhi allow karein**.
- Battery: once a week at most, if Android battery optimisation is on for the app, it explains and opens Android's
  "Allow app to always run in background?" dialog (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`, Captain only; native helper
  in `modules/skarduride-utils`).
- The rider app is unchanged (foreground location only). Code: `app/src/bgLocation/` (`bgLogic.ts` pure rules,
  `backgroundLocation.ts` native side, `useBackgroundLocation.ts` hook). Guarded with
  `requireOptionalNativeModule('ExpoTaskManager')`, so an OTA bundle on Captain 1.1.6 or the rider app is a no-op.

## Backend (`backend/src/presence.js`)
- `/api/captain/location` accepts `bg: true` (marks `live.bg`) and replies `online` (keep sending?). An offline
  captain's background fix is ignored (his hidden car never moves). Older apps' posts work as before.
- Visibility: riders' map + surge count captains heard from in the last **2 min** (unchanged rule; the heartbeat now
  keeps closed-app captains inside it). Ride requests still go by push to online captains seen in the last 8 h.
- **Auto-offline sweep** (every ≤5 min from the apps' polls; admin `POST /api/admin/captains/sweep-stale`):
  - background service was running and went silent **> 1 h** (phone off / no data / force-stopped) → Offline;
  - anyone silent **> 8 h** (= push window, same as old apps' behaviour) → Offline;
  - the captain gets a push "Aap Offline ho gaye 😴"; the app's requests poll returns `online: false` and the app follows.
  - Old Captain apps backgrounded < 8 h stay Online and keep getting ride pushes, exactly as before.

## What the captain does on his phone (once)
1. Install SkarduRide Captain 1.1.7 (in-app update or GitHub release).
2. Go Online → tap **Allow karein** → Location → **Allow all the time** (har waqt).
3. Battery dialog → **Allow**. On Xiaomi/Redmi/Oppo/Vivo/Infinix/Tecno also: Settings → Apps → SkarduRide Captain →
   Battery → **No restrictions**, and turn **Autostart** on if the phone has it.
4. Keep the "Aap online hain" notification; go **Offline** when done driving.

## Tests
- Backend unit: `presence:` checks in `test/unit.js` (freshness windows, stale rule, Mongo filter, keep-sending, push text).
- e2e: `test/bgloc.js` (heartbeat stored, map visible < 2 min / hidden after, foreground poll clears bg, offline stop
  signal, stale sweep incl. old-app 8 h window, poll `online:false`).
- App: `test/bgLocation.test.ts` (mode, cadence, throttle, body, stop rules, permission steps, battery, config per
  variant, wiring/OTA guard).
