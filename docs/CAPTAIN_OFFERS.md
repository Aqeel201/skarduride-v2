# Captain bonus offers — several at once (19 Dec 2026)

**Aqeel ki baat:** "Bonus hamesha rehna chahiye … aik 7 din wala complete hua to phir se 7 din, aisa nahi. Yango / inDrive
jaisa karo." Pehle sirf **aik** challenge tha jo baar baar repeat hota tha. Ab Uber Quest / Yango goals ki tarah captain ko
**kai offers aik sath** nazar aate hain, aur woh kabhi ghayab nahi hote.

How the big apps do it (sources): Uber Quest = "complete N trips in X days" for extra money, several promotions can run
at the same time and one trip can count for more than one (https://www.uber.com/us/en/blog/driver-promotions/,
https://www.uber.com/us/en/marketplace/pricing/driver-promotions); Boost+ = extra for trips in a time window / area;
new drivers get a sign-up guarantee for their first rides (https://gridwise.io/blog/uber-sign-up-bonus).

## Default offers (seeded when the admin has not made any; all editable in Admin › Rewards)

| Offer | Length | Tiers (rides → bonus) | Notes |
|---|---|---|---|
| ☀️ **Daily quest** / Aaj ka quest | 1 day (00:00–24:00 PKT) | 3 → Rs 30, 6 → +Rs 50 (max Rs 80/day) | new round every midnight |
| 🏆 **Weekly challenge** / Hafta-war challenge | 7 days, captain's own rounds from approval day | 10 → Rs 200, 20 → +Rs 300, 30 → +Rs 500 | = the old single challenge (its tiers / window / on-off carried over) |
| 🎉 **New captain welcome** / Naye captain ka welcome | first 7 days after approval, **one time** | 5 → Rs 300 | gone after the first 7 days |

Amounts are kept modest on purpose: at ~Rs 300 fare and 10% commission a ride brings SkarduRide ~Rs 30, so a very busy
captain can earn more in bonuses than the commission they bring. Tune in Admin › Rewards.

## Rules
- All offers that are **On** run in parallel; every completed ride counts for each of them (min length km, max rides with
  the same rider per round: shared settings).
- **Rounds never stop:** a recurring offer starts its next round the moment one ends. Per captain: round 1 starts 00:00 PKT
  on the day they became a captain (`User.captainSince`), so a new captain gets the full length. A 1-day offer is simply
  the calendar day PKT. A **one-time** offer runs only round 1.
- **Peak hours (optional):** only rides finished between `from` and `to` (PKT, may cross midnight) count.
- Each tier is paid **once per round** (unique index captain + periodKey + tier). Paid from SkarduRide's share, like before;
  captain earnings never reduced.
- Admin can add offers (up to 8): name (English + Roman Urdu), length 1 / 3 / 7 / 30 days or custom 1–90, tiers (1–5),
  peak hours, on/off, one-time. "Reset to default offers" puts the three defaults back. Master switch turns all off.
- No area-limited offers yet (only time windows).

## Keys / migration (no double pay)
- Weekly challenge keeps the **old keys** `cap:week:<round start>` (or `cap:day:` / `cap:month:` if the admin had set the
  old window to daily / monthly), so bonuses paid before this change count as paid. Old calendar-key bonuses
  (`week:2026-12-14`) inside the current round also count (same as the 19 Dec window fix).
- Other offers: `off:<offerId>:<days>d:<round start day PKT>`. CaptainBonus now also stores `offer`, `offerName`, `offerNameUr`.
- Old settings (`captainPeriod`, `captainTiers`, `captainEnabled`) migrate into the Weekly challenge offer; they are still
  written (mirrored from the weekly offer) for old admin pages / old callers.

## API
`GET /api/rewards` (captain): `captain.offers[]` (id, name, nameUr, kind welcome|quest, oneTime, days, hours, round,
from/to/endsAt, nextStartsAt (null = one-time), daysLeft, msLeft, count, tiers, next {rides, bonus, left}, credited, done …),
`offersEnabled`, `minKm`, `maxPerRider`, plus the old `challenge` (= weekly offer) for Captain apps without this update.
Ride complete → `celebrate.bonuses[]` now has `offer`, `offerName`; push "Bonus unlocked" names the offer.
Admin: `PUT /api/admin/rewards/settings { captainOffers: [...] | 'default' }`; report `challenge.offers` + per-captain `offers`.

## Captain app (OTA, Captain 1.1.7)
Drive tab: "🎁 Aap ke bonus offers" list — one card per offer (welcome first with a NAYA CAPTAIN badge, then daily, weekly…):
progress bar with tier flags, "Bas 2 aur, Rs 50 pakke!", time left (minutes / hours under a day), "Naya round raat 12 baje
shuru" / "Agla round Sat 26 Dec ko shuru · Round 2" / "Sirf aik dafa · Sat 26 Dec tak", peak-hours line. Celebration names
the offer, or "2 bonus aik sath!". Bonus history rows show the offer name. Old app versions keep the single weekly card.

Code: `backend/src/rewards.js` (`captainOffers`, `offerWindow`, `offerKey`, `inHours`, `legacyChallenge`, `creditCaptain`),
`backend/public/admin/admin.js` (offers editor + live view), `app/src/rewards/{logic.ts,Rewards.tsx}` (`OffersList`, `OfferCard`).
Tests: unit (defaults/migration, validation, parallel rounds/rollover/keys, peak hours), e2e `backend/test/offers.js`,
app `test/rewards.test.ts`.
