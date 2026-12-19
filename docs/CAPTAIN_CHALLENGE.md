# Captain challenge window (fix, 19 Dec 2026)

> **19 Dec 2026 (later):** the single challenge is now the **Weekly challenge** offer, one of several offers that run at the
> same time (Daily quest, New captain welcome, admin-made). See `docs/CAPTAIN_OFFERS.md`. Everything below still holds
> for the weekly offer (same keys).

**Problem:** the challenge (10 rides → Rs 200, 20 → +300, 30 → +500) used the calendar week (Mon–Sun PKT) for
everyone, so a captain approved on Saturday saw "2 days left".

**Now:** every captain has their **own** cycle.

| Setting (admin Rewards › Window) | Cycle length | Cycle 1 starts |
|---|---|---|
| Weekly (default) | 7 days | 00:00 PKT on the day the captain became a captain |
| Daily | 24 h (midnight to midnight PKT) | same |
| Monthly | 30 days (fixed, not calendar months) | same |

Cycles repeat back to back. Examples (week): approved today → **7 days left**; approved 5 days ago → **2 days left**;
approved 9 days ago → cycle 2, **5 days left**. When a cycle ends, a fresh one starts for that captain only.

**Start date:** `User.captainSince` (set on the first KYC approval and never moved by a later re-review). Captains
approved before this fix get it filled the first time their challenge is read: `kyc.reviewedAt` when approved, else
the account's `createdAt`. A captain still waiting for approval is shown a cycle from account creation; on approval
the cycle restarts from the approval day (no rides can be completed before approval, so nothing is lost).

**Keys:** `CaptainBonus.periodKey = cap:<period>:<cycle start day PKT>` (e.g. `cap:week:2026-12-19`); the unique
index captain + periodKey + tier still pays each tier once per cycle.

**Migration / no double pay:** bonuses paid before the fix carry calendar keys (`week:2026-12-14`). Any such bonus
created inside the captain's current cycle counts as already paid for that tier in that cycle (and shows in
"earned"). Old-key bonuses from before the cycle started belong to the previous cycle.

**Old apps:** they compute the countdown from `challenge.to`, which is now the captain's own cycle end, so they show
the right days without an update. New fields for new apps: `endsAt`, `startsAt`, `daysLeft`, `cycle`, `cycleDays`,
`perCaptain`. Captain app (OTA) also shows "New challenge starts Sat 26 Dec".

**Admin:** Rewards › Live challenge lists captains with a ride in the last cycle length, each with their own cycle
end, days left and cycle number. Push "Bonus unlocked" says "in your 7-day challenge".

Code: `backend/src/rewards.js` (`captainStart`, `captainWindow`, `captainChallenge`, `creditCaptain`, `report`).
Tests: unit (window math + start date), e2e `backend/test/capwindow.js`, app `test/rewards.test.ts`.
