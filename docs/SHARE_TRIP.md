# Share trip link + safety check-in (24 Dec 2026, v1.3.14)

**Rider 2.3.12 / Captain 1.1.13.** Older apps never see it (feature header `share`).

## Share trip
- Rider taps **Share trip** during a ride (searching, captain coming, or on the trip) -> server makes a random link `https://skarduride-v2.vercel.app/t/<token>` and the phone's share sheet opens (WhatsApp etc.).
- The page (`backend/public/t.html`, no login, no app) shows: status, ETA, route (pickup, stops, drop), captain first name, car + plate, and the car moving on an OpenFreeMap/MapLibre map (OpenStreetMap link as fallback).
- **Never** shown: phone numbers, fare, payment, user ids. Public API `GET /api/share/:token` returns only that.
- Link works while the ride runs and `afterEndMin` (default 30) after it ends. Rider can **Stop sharing** (link dies); sharing again makes a new link.
- Captain app shows "The rider is sharing this trip with family".

## Safety check-in
- While `ontrip` the server watches the captain's position (rider's ride poll): car within 150 m of the same spot for `stopMin` (5) min, or the trip is later than `max(1.5 x estimate, estimate + overrunMin 15)` -> rider gets "Are you OK?" (card + push).
- **I'm OK** = quiet for `snoozeMin` (10). **I need help** (also a standing 🆘 button) = safety alert in admin at once. No answer for `escalateMin` (3) = `no_reply` alert.
- Admin: Rides view -> "Share trip + safety check-in" panel: settings, live numbers, safety alerts (rider + emergency contact, captain + plate, car on map, Mark handled). Ride rows show 🔗 shared / 🛡️ check-ins.

## Money
Nothing changes: fares, commission, captain earnings and bonuses are untouched.

## Data (additive)
`rides.share {token, createdAt, revokedAt, views}`, `rides.checkIn {pending, reason, askedAt, answer, snoozeUntil, escalatedAt, count, anchor}`, new collection `safetyalerts`, Setting `tripShare`. Routes: `POST/DELETE /api/rides/:id/share`, `POST /api/rides/:id/checkin`, `GET /api/share/:token`, `GET/PUT /api/admin/share-settings`, `GET /api/admin/safety-alerts`, `POST /api/admin/safety-alerts/:id/resolve`.

Tests: `backend/test/share.js` (e2e), unit tests in `backend/test/unit.js`, `app/test/share.test.ts`.
