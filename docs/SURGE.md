# Demand pricing ("surge") + quiet time (18 Dec 2026, release v1.3.3)

Like Uber surge / Careem "high demand" / Yango busy areas. Backend: `backend/src/surge.js`, wired in `backend/src/app.js`.
Apps: `app/src/surge/` (`logic.ts` pure, `Surge.tsx` UI), map heat in `app/src/map/mapHtml.ts`.
Admin: **Rides** tab → **Demand pricing (surge)** panel (Setting key `surge`), API `GET/PUT /api/admin/surge`, live areas `GET /api/admin/surge/live`.

## How the multiplier is found
Around the rider's pickup (`radiusKm`, default 3 km):
- **demand** = riders who booked in the last `windowMin` (default 10) minutes (one rider counts once; rider-cancelled rides don't count; the rider's own requests are left out)
- **supply** = idle captains: online, KYC-approved, seen in the last 3 min, not on a ride

| Situation | Result |
|---|---|
| demand ≥ `minDemand` (2) and demand > supply | `1 + (demand / max(supply,1) − 1) × stepPerRatio (0.25)`, rounded **down** to 0.05, capped at `maxMultiplier` (1.5x) |
| supply ≥ `minIdle` (3) and supply ≥ `idleRatio` (3) × demand | **quiet time**: `minMultiplier` (0.9x) = up to 10% off |
| otherwise | 1x (normal) |

Examples: 4 riders / 2 captains → 1.25x · 6 / 1 → 1.5x (cap) · 0 riders / 4 idle captains → quiet 0.9x.

## Money rule (captain never earns less)
- **Surge up**: `ride.fare` = normal fare × multiplier (rounded to Rs 10). The captain earns it; commission is the normal % of it. `ride.surge = { multiplier, level, baseFare, demand, supply }`.
- **Quiet time**: `ride.fare` stays the normal fare (captain earns it). The rider's discount is `ride.discount` with `reward.kind = 'quiet'`, paid from SkarduRide's share exactly like the welcome offer (cash ride → owed back to the captain in the next payout). It is **never more than SkarduRide's commission** on that ride and rounded down to Rs 10. No stacking: a ride with the welcome offer gets no quiet discount.

## Rider consent
The estimate returns `surge: { multiplier, level }` and per option `fareBase` (normal) + `fare` (surged), or `discount` / `payable` / `quiet` in quiet time. The app books with `surgeAccepted` = the multiplier it showed. If demand rose since then the server answers **409** `{ surgeChanged, surge: { multiplier, fare, baseFare } }` and the app asks "Fare went up … Book at Rs X?" before booking again. A lower multiplier is always accepted.

## What people see
- **Rider (2.3.3+)**: amber "⚡ High demand · fares 1.5x" / "🔥 Busy right now" or green "🌙 Quiet time · up to 10% off" banner above the vehicle options; quiet-time fares struck through; the ride card shows "Booked during high demand (1.25x)" or "Quiet time: Rs 30 off".
- **Captain (1.1.3+)**: "Busy areas" card (area name from riders' pickup names, riders vs captains, distance; tap = directions) and translucent heat circles with "1.3x" labels on the map; request cards show "⚡ 1.25x surge · +Rs 80 for you".
- **Admin**: settings, live areas table, last-24h surge rides (+extra to captains) and quiet rides (discount paid by SkarduRide); ride rows tagged ⚡ / 🌙.

## Backward compatibility
Only apps sending `X-SR-Features: …,surge` get demand pricing. Rider 2.1.5 / 2.2 / 2.3.0–2.3.2 always book at the normal fare (no 409). Older Captain apps see a surge ride's (higher) fare and the existing "Rider pays X · you earn full Y" line on a quiet ride. All DB fields are additive.

## Privacy
Busy areas carry only an area name (the pickup place name riders chose most), a rounded centre point and counts — never a rider, phone number or exact address.
