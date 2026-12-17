# Pay online (manual transfer)

Added 2026-12-16 as a gateway-free online payment while Safepay live is blocked on KYC. No gateway, no fees, no new account.

## How it works

1. **Rider** picks **Pay online** when booking (next to Cash), or taps **Pay online instead (bank / wallet)** on the ride screen any time after a captain accepts and before the captain completes the trip.
2. The app shows SkarduRide's receiving account(s): **Bank / Raast** (bank name, account title, IBAN, Raast ID), **Easypaisa**, **JazzCash**. Each number has a **Copy** button; Easypaisa/JazzCash also have an **Open app** button. Only accounts with a number/IBAN are shown.
3. Rider sends the exact fare, types the **transaction ID (TID)** and can attach a **screenshot** (optional, private: only the rider and admins can open it).
4. Ride payment becomes **Being checked** (pending verification). The captain sees "Online payment being checked" on the live ride and gets a push: "Rider paid by transfer, don't collect cash".
5. **Admin** → **Fare Payments** (waiting for review): method "Online transfer · Bank / Raast", the account it was sent to, TID, screenshot thumbnail. Find the money in that account, then **Verify** (ride → paid online) or **Reject** with a reason (rider sees it and can retry or pay cash; captain can tap "Cash collected").

## Money rules (unchanged)

A verified transfer is an online-paid ride, exactly like Easypaisa/JazzCash: SkarduRide keeps the commission and owes the captain **full fare − commission** (also when the rider had a welcome discount). It shows in Earnings as "Rider paid online · Bank / wallet transfer" and in Captain payouts. Until it is verified, the ride counts as cash (same as the existing Easypaisa TID flow).

## Receiving accounts (admin)

Admin → Fare Payments → **Receiving accounts**. Nothing is hardcoded in the apps; they read the accounts from `GET /api/payments/methods`.

- Seed (until the first save): Bank **MCB**, title **Aqeel Ahmed**, IBAN **PK02MUCB1643541211004401**; Raast ID, Easypaisa and JazzCash empty (hidden).
- IBAN is checked (PK, 24 characters, mod-97); wallet / Raast numbers must be `03XXXXXXXXX`.
- "Show Pay online to riders" switch. Server kill switch: env `RIDER_MANUAL_PAY_ENABLED=false` (not set = on).

## Compatibility

- Only apps that send `X-SR-Features: ...,manualpay` (this JS, by OTA or APK) get the **Pay online** option. Rider 2.1.5 / 2.2 / 2.3.x without it never see it (they would not be able to draw an unknown method).
- If an older app opens a manual-transfer ride, the server reports it as `easypaisa` so it still shows the status (pending / paid).
- All new fields are optional (`payment.channel`, `RidePayment.channel/payTo/proof`); no migration. No native module changes, so it can ship by OTA to Rider 2.3.1 / Captain 1.1.1.

## API

- `GET /api/payments/methods` → `{ id: 'manual', accounts: [{ channel: 'bank', bankName, title, iban, raast? }, { channel: 'easypaisa'|'jazzcash', title, number, androidPackage }], note? }` (manualpay apps only)
- `POST /api/rides/:id/payment { method: 'manual' }` (switch before paying)
- `POST /api/media { kind: 'payProof', data }` (optional screenshot, ≤ 1 MB JPEG/PNG/WebP)
- `POST /api/rides/:id/pay/manual { channel, tid, proofMediaId? }` → 201 pending
- Admin: `GET/PUT /api/admin/manual-pay/settings`, `GET /api/admin/ride-payments` (+ `channel`, `payTo`, `proofUrl`, `reviewable`), `POST /api/admin/ride-payments/:id/approve|reject`

Tests: `backend/test/manualpay.js` (e2e, from flow.js), unit cases in `backend/test/unit.js`, `app/test/manualpay.test.ts`.
