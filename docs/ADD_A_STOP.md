# Add a stop (multi-stop rides) - 23 Dec 2026

inDrive / Uber / Careem style: the rider adds 1-2 stops between pickup and drop.

## Rider (2.3.10+)
- After choosing pickup and drop, "+ Add a stop (Rs 30 each)" appears on the booking card. Tap it, choose the place (same search, saved places and map pin).
- Tap a stop to change it, ✕ to remove. Swapping pickup/drop reverses the stops. The map route goes through the stops.
- The fare shown is the full OSRM route (pickup -> stops -> drop) plus the stop fee. Surge, "Offer your fare" and the welcome discount work on that fare as usual.

## Captain (1.1.11+)
- Requests and the trip screen list the stops in order (🟠 Stop 1: ...), the map route goes through them, and a hint says the fare already includes them.
- Captains on older apps never see or accept a ride with stops (server filters them), so nobody drives to the wrong place.

## Money
- The captain earns the whole fare (stop fee included) minus the normal commission %. Nothing is ever taken from the captain.
- Discounts (welcome / quiet time) still come out of SkarduRide's share.

## Server
- `backend/src/stops.js` (Setting `stops`: enabled, maxStops 1-2 default 2, stopFee Rs 0-500 default 30). Feature header `stops`.
- `POST /api/fare/estimate` and `POST /api/rides` accept `stops: [{name, lat, lng}]` (only with the header). Estimate returns `stops: {enabled, max, fee, count, feeTotal}`.
- Ride fields (additive): `stops[]`, `stopFee`. `GET /api/captain/requests` hides rides with stops from captains without the header; accept answers 409.
- Admin: Rides view -> "Add a stop" panel (settings + usage); the rides table shows the stops. `GET/PUT /api/admin/stops-settings`.
- Scheduled rides ignore stops (not part of this version).
- Tests: `backend/test/stops.js` (e2e), unit tests in `backend/test/unit.js`, `app/test/stops.test.ts`.
