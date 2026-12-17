# Waiting charge, "5 more min", search auto-cancel, ride-start code (OTA, 17 Dec 2026)

Backend: `backend/src/rideRules.js` (rules + pure helpers), wired in `backend/src/app.js`. Apps: `app/src/ride/` (`waitLogic.ts` pure, `RideExtras.tsx` UI).
Admin: **Rides** tab → **Ride rules** panel (Setting key `rideRules`), API `GET/PUT /api/admin/ride-rules`.

| Setting | Default | Range |
|---|---|---|
| `waitEnabled` | on | |
| `freeWaitMin` | 5 | 0–30 |
| `extendedFreeWaitMin` (after captain says Yes to "5 more min") | 10 | ≥ freeWaitMin, ≤ 60 |
| `waitRatePkr` per FULL minute after the free time | 5 | 0–100 |
| `waitMaxPkr` cap (0 = none) | 0 | 0–5000 |
| `searchTimeoutMin` (no captain accepted → auto-cancel, no fee) | 15 | 3–60 |
| `otpEnabled` (ride-start code) | on | |
| `otpMaxAttempts` wrong codes before a 5-min lock | 5 | 3–10 |

## Flow
1. Captain accepts → server stamps the ride's waiting terms and makes a 4-digit code (only if **both** apps send `X-SR-Features: …,waitotp`).
2. Rider sees the code (card at the top of the ride sheet) — the captain's app never receives it.
3. Captain taps "I've arrived" → rider push (code + "5 min free, then Rs 5/min"); both apps show a live timer (server clock).
4. Rider can tap "Please give me 5 min" once; captain gets a push + Yes / No card. Yes = 10 free minutes.
5. Captain taps "Start trip" → types the code. Wrong code = counted; after 5 wrong → locked 5 min.
6. On start the waiting charge is frozen and **added to `fare`** (`fareBase` = before, `waitCharge` = added). Commission, captain share, payouts, earnings and receipts all use `fare`, so it is treated exactly like the rest of the fare. Rider receipt shows Trip fare + Waiting (N min) (− discount) = Total; history shows "incl. waiting".
7. A search nobody accepts within 15 min is cancelled by the server (`cancelledBy: 'system'`, "No captain found", push "No captain found… No fee"), on the next rider / captain / admin request (sweep every ≥ 20 s per instance); captains can't accept an expired request.

## Backward compatibility
- Rider 2.1.5 / 2.2 / 2.3.x without this OTA and Captain 1.0.x / 1.1.x without it send no `waitotp` → no waiting charge, no code, fare unchanged. New fields in ride JSON are ignored by them.
- A captain request without `waitotp` (old app, or an OTA that rolled back) is never asked for the code.
- If the rider already paid / submitted an online payment before the trip starts, no waiting charge is added (`wait.waived = 'prepaid'`).
- Old rider apps keep the same `GET /rides/active → { expired: true }` auto-cancel reply.
