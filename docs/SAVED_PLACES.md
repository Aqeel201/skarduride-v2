# Saved places (Home / Work) + recent destinations — 22 Dec 2026

Idea from Uber / Careem / Yango: one tap to go Home or to Work, and your last trips at the top of the search.

## Rider (Rider 2.3.9+)
- **Home screen:** chips `🏠 Ghar` · `💼 Kaam` · named places · last 2 recent trips, before the popular Skardu places. Tap = drop set.
- **Place search (empty box):** "Saved places" section — Home and Work rows ("Tap to set your home" when missing → the next
  place chosen is saved), ✎ on a row = Change / Remove. "Recent" section: last trips (newest first, same spot within 150 m
  merged, "3 trips"), **Clear** link.
- **Long-press any search result** → "Save this place as 🏠 Home / 💼 Work".

## Captain (Captain 1.1.10+)
- **Drive tab:** "🏠 My home" card → choose home in the search or "Use my location".
- **Requests:** a ride whose drop is at least 1 km closer to his home than its pickup shows **🏠 Toward your home**
  (end-of-day helper). Information only — fare, commission and bonuses are exactly the same.

## Server
- `backend/src/savedPlaces.js` (config + pure helpers), collection `savedplaces` (new, additive), `User.placesRecentClearedAt`
  (new optional field). Recent trips are computed from the rider's own rides (drop places, last 90 days, cancelled left out);
  nothing is copied or deleted.
- Endpoints (all need `X-SR-Features: places`): `GET /api/places`, `PUT /api/places/home|work`, `POST /api/places`
  (named, admin max), `DELETE /api/places/:id|home|work`, `POST /api/places/recent/clear`. Account delete removes saved places.
- `GET /api/captain/requests` adds `towardHome: true` (new field) only for apps sending `places`.
- **Admin → Rides → Saved places:** on/off, captain toward-home tag on/off, max named places (5), recent count (5),
  look-back days (90), toward-home km (1); usage numbers (Home / Work / other saved, users, new 24h).

## Old apps
No `places` header → `GET /api/places` answers `enabled:false`, saves are refused with "Please update the app", requests get no
new field. Nothing else changes.

## Tests
- backend unit `test/unit.js` (+6 "places:"), e2e `test/places.js` (gating, Home/Work upsert, limit, own-only delete, recent
  dedupe / saved left out / clear never deletes rides, captain toward-home + same fare + old app, admin 401 / settings / stats,
  switched off), app `test/places.test.ts` (+7).
