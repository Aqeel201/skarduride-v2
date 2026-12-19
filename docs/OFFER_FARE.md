# Offer your fare (20 Dec 2026, Rider 2.3.7 / Captain 1.1.8, release v1.3.8)

inDrive / Yango style price negotiation. Server: `backend/src/offerFare.js`, routes in `backend/src/app.js`, admin: Rides > "Offer your fare".

## Flow
1. Estimate (header `X-SR-Features: ...,offerfare`) returns per vehicle `offerMin`, `offerMax`, `offerPicks` (default 80%..150% of the normal fare, Rs 10 steps) and `offer: {enabled,minPct,maxPct}`.
2. Rider books with `offerFare` (any price in range). Equal to the normal fare = ordinary ride. `ride.fare` = the offered price, `ride.offer = {amount, baseFare, counters[]}`. Rides booked by new apps always carry `offer` (so counters are possible).
3. Every captain app (old too) sees `fare` = the offer and can accept it. Captain 1.1.8+ also sees `offer {pct, max, picks, counter}` and can **counter** higher (`POST /captain/rides/:id/counter {amount}`; one live counter per captain, can be changed; max `maxCounters` per ride).
4. Rider sees counters in `ride.offer.counters` (captain name, rating, car, distance, price; never a phone) and **accepts** (`POST /rides/:id/offer/accept {counterId}` -> captain assigned, fare = counter, never below a later raise), **declines** (`/offer/decline`, that captain no longer sees the ride) or **raises** the offer (`/offer/raise {amount}`, only while searching, only upwards).
5. Captain backs out -> ride returns to searching at the rider's own offer, counters cleared.

## Money
- Price only changes while `searching`. After assignment it is final; commission/ledger/payouts use `ride.fare` as always.
- Counters and raises only increase the price. A captain earns less than the normal fare only by accepting a lower rider offer himself.
- A rider-chosen price carries no welcome / quiet-time discount and no surge multiplier.
- Online-paid rides: raise is refused once a payment started.

## Compatibility
Old Rider apps never send `offerFare` (ignored) and see no offer fields; counters on their rides are refused (409). Old Captain apps just see the offered fare and the normal Accept button.

## Admin
Setting key `offerFare` {enabled, minPct 50-100, maxPct 100-300, maxCounters 1-30}. Live 24h numbers at `/api/admin/offer-fare/live`.
