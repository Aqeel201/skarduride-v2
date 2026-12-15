# SkarduRide — Commission Guide / Commission ki guide

_v2.2 (Phase 2) · Har section pehle Roman Urdu, phir English. Facts checked 15 Dec 2026; fees and rules can change, so confirm with the provider before signing._

---

## 1. Seedhi baat / The short version

**Roman Urdu**
- Har complete ride ke fare ka **commission** (default **10%**, admin panel se badal sakte hain) SkarduRide (Aqeel) ka hai. Koi monthly fee nahi.
- **Cash ride:** captain poora fare rider se leta hai → captain ne Aqeel ko commission dena hai (Easypaisa TID ya card se, app ke andar).
- **Online ride** (rider ne Easypaisa / JazzCash / card se pay kiya): paisa pehle Aqeel ke paas aata hai → commission **khud-ba-khud** Aqeel ke paas reh jata hai → captain ka hissa (fare − commission) Aqeel ne captain ko bhejna hai (**Payout**).
- Captain par baqi commission **Rs 2,000** tak pohanche ya **7 din** purana ho jaye to captain ko **nayi rides nahi milti** jab tak woh pay na kare (dono limits admin badal sakta hai, 0 = off).

**English**
- SkarduRide (Aqeel) earns a **commission** on every completed ride (default **10%**, set in the admin panel). There is no monthly fee.
- **Cash ride:** the captain collects the full fare, so the captain owes Aqeel the commission (paid in the app by Easypaisa TID or card).
- **Online ride** (rider paid by Easypaisa / JazzCash / card): the money reaches Aqeel first, the commission stays with him **automatically**, and he owes the captain their share (fare − commission) as a **payout**.
- If a captain's unpaid commission reaches **Rs 2,000** or is **7 days** old, the Captain app stops giving them new rides until they pay (both limits are editable; 0 turns a limit off).

### Example / Misaal (10%)
| Ride | Fare | Commission | Kis ke paas paisa / Who holds the money | Kaun kis ko dega / Who owes whom |
|---|---|---|---|---|
| Cash | Rs 1,000 | Rs 100 | Captain (Rs 1,000) | Captain → Aqeel **Rs 100** |
| JazzCash | Rs 1,000 | Rs 100 | Aqeel (Rs 1,000 − JazzCash 2% fee) | Aqeel → Captain **Rs 900** |
| Easypaisa TID | Rs 1,000 | Rs 100 | Aqeel (Rs 1,000) | Aqeel → Captain **Rs 900** |

> Gateway fee (JazzCash 2%, Safepay 2.9% + Rs 30 for cards / 1.5% wallets) Aqeel ki taraf se kat-ti hai, captain ka hissa poora fare − commission hi rehta hai. _The gateway fee comes out of Aqeel's side; the captain's share is always fare − commission. If you want riders or captains to carry that fee, change the commission rate or the fare — the app does not add it automatically._

---

## 2. Paisa Aqeel tak kaise pohanchta hai / How money reaches Aqeel

### 2.1 Cash rides
**Roman Urdu**
1. Captain trip complete karta hai → rider ko cash deta hai. App har ride par commission likh leti hai.
2. Captain app (Profile → Commission) mein "Commission due Rs X" nazar aata hai.
3. Captain **Pay with Easypaisa** dabata hai → Aqeel ke Easypaisa number par paisay bhejta hai → **TID** app mein likhta hai.
4. Admin panel → **Commission Payments** mein TID aati hai. Aqeel apni Easypaisa app mein check kare: paisay aaye? → **Approve**. Na aaye → **Reject** + wajah.
5. Approve hote hi captain ka baqi kam ho jata hai (purani rides pehle clear hoti hain).

**English**
1. The captain completes the trip and takes cash; the app stamps the commission on the ride.
2. The Captain app shows "Commission due Rs X" (Profile → Commission, and a banner on Drive).
3. The captain taps **Pay with Easypaisa**, sends money to Aqeel's Easypaisa number, and enters the **TID**.
4. The TID appears in admin → **Commission Payments**. Aqeel checks his Easypaisa app; if the money is there → **Approve**, if not → **Reject** with a reason.
5. Approval lowers what the captain owes (oldest rides are covered first).

### 2.2 Easypaisa (rider pays the fare)
**Roman Urdu**
- Rider booking ke waqt **Easypaisa** chunta hai. Captain accept kare to rider "Pay now" dabata hai → Aqeel ke Easypaisa number par fare bhejta hai → TID likhta hai.
- Admin → **Fare Payments** → Easypaisa app mein check → **Approve**. Ride "Paid online" ho jati hai, captain ko "cash na lein" dikhta hai, aur captain ka hissa **Payouts** mein aa jata hai.
- Paisa seedha Aqeel ke Easypaisa wallet mein aata hai — koi gateway fee nahi, magar har TID khud check karni padti hai.

**English**
- The rider picks **Easypaisa** when booking, taps "Pay now" once a captain accepts, sends the fare to Aqeel's Easypaisa number and enters the TID.
- Admin → **Fare Payments** → check it in Easypaisa → **Approve**. The ride becomes "Paid online", the captain sees "do not collect cash", and the captain's share moves to **Payouts**.
- Money lands straight in Aqeel's Easypaisa wallet with no gateway fee, but every TID is checked by hand.
- **Limits:** a personal wallet has monthly limits by account level (check easypaisa app → My Account → Account Level). Easypaisa offers an "Asaan Digital Account" upgrade (advertised up to Rs 10 lakh) and a free **easypaisa digital merchant** QR account for individuals / sole proprietors (advertised Rs 500,000 monthly limits) — see https://easypaisa.com.pk/merchant. _(Easypaisa's older limit pages have moved; confirm the current numbers in the app.)_

### 2.3 JazzCash (online, automatic)
**Roman Urdu**
- Rider **JazzCash** chunta hai → do tareeqay: (a) **Wallet:** apna JazzCash number + CNIC ke akhri 6 hindsay → phone par MPIN se approve; (b) **JazzCash page:** app ke andar JazzCash ka page khulta hai.
- JazzCash result wapas bhejta hai; server **pp_SecureHash** (HMAC-SHA256) check karta hai, merchant ID aur amount match karta hai — tab hi ride "paid" hoti hai. Admin ko kuch approve nahi karna.
- **Paisa Aqeel tak:** JazzCash har transaction se 2% kaat kar baqi raqam merchant ke "designated account" (JazzCash Business account ya kisi bhi Pakistani bank account) mein bhejta hai. JazzCash ka apna Branchless (JazzCash Business) account ho to credit real-time hota hai; bank account ka schedule (aam tor par agla working day batate hain) aap ke Service Order Form mein likha hoga — sign karte waqt poochein.

**English**
- The rider picks **JazzCash**: (a) **Wallet** — JazzCash number + last 6 CNIC digits, then approve with MPIN on the phone; or (b) **JazzCash page** — the hosted checkout opens inside the app.
- JazzCash sends the result back; the server verifies **pp_SecureHash** (HMAC-SHA256 with the integrity salt) plus merchant ID and amount before marking the ride paid. Nothing to approve by hand.
- **Settlement:** JazzCash deducts its 2% (MDR, taxes included) and credits the rest to the merchant's designated account — a JazzCash Business (branchless) account in real time, or any Pakistani bank account per the schedule in your Service Order Form (third parties commonly quote next working day; confirm in your agreement).
- Turn on in Vercel only after JazzCash gives live credentials: `JAZZCASH_ENABLED=true`, `JAZZCASH_ENV=production`, `JAZZCASH_MERCHANT_ID`, `JAZZCASH_PASSWORD`, `JAZZCASH_INTEGRITY_SALT`. Return URL to give JazzCash: `https://skarduride-v2.vercel.app/api/pay/jazzcash/return` (optional IPN: `/api/pay/jazzcash/ipn`).

### 2.4 Safepay (card)
**Roman Urdu**
- Card payment Safepay ke zariye (abhi sirf sandbox / test mein, `SAFEPAY_ENABLED`). Safepay apni fee kaat kar baqi raqam Aqeel ke **bank account** mein settle karta hai. Live ke liye bank account zaroori hai (Easypaisa wallet nahi).

**English**
- Card payments run through Safepay (sandbox only for now, behind `SAFEPAY_ENABLED`). Safepay settles the net amount to the **linked bank account** on its settlement schedule. Standard pricing: **2.9% + Rs 30** per domestic card payment (+0.3% international), **1.5%** wallets, no setup/monthly fee (https://safepay.com.pk/pricing).

---

## 3. Aqeel roz admin mein kya kare / Daily routine in the admin panel

**Roman Urdu** (5–10 minute roz)
1. **Fare Payments** (laal/orange badge): rider ki Easypaisa TIDs → Easypaisa app mein check → Approve / Reject.
2. **Commission Payments**: captains ki TIDs → check → Approve / Reject.
3. **Earnings** → "This week": collected vs outstanding dekhein; "Blocked captains" chip check karein. Blocked captain ko phone kar ke yaad dilayein.
4. **Captain payouts** (hafte mein 1–2 dafa): har captain ka hissa Easypaisa/JazzCash/bank se bhejein → **Mark paid** → TID likhein. Agar captain par commission baqi hai to "Deduct" tick rakhein — app khud kaat degi.
5. Mahine ke akhir mein **Rides CSV** aur **Captains CSV** download kar ke apne record / tax ke liye rakhein.

**English** (5–10 minutes a day)
1. **Fare Payments**: check rider Easypaisa TIDs in your Easypaisa app → Approve / Reject.
2. **Commission Payments**: check captain TIDs → Approve / Reject.
3. **Earnings** → "This week": collected vs outstanding, and the "Blocked captains" chip.
4. **Captain payouts** (once or twice a week): send each captain their share, then **Mark paid** with the TID. Keep "Deduct" ticked to net off commission they owe.
5. Month end: download **Rides CSV** and **Captains CSV** for your records and tax filing.

**Settings** (Earnings → Settings): commission %, Easypaisa name/number, overdue limit (Rs) and overdue days.

---

## 4. Accounts chahiye / Accounts you need

| Account | Kis liye / For | Zaroorat / Requirements (official source) | Status |
|---|---|---|---|
| **Easypaisa wallet** (Aqeel, 03169166529) | Cash-ride commission + rider Easypaisa fares | Already in use. Upgrade level in app for higher limits; optional free digital merchant QR account (https://easypaisa.com.pk/merchant) | ✅ Live |
| **FBR NTN** (Iris) | Needed by JazzCash and Safepay | Individuals register free online at Iris; for an individual the **13-digit CNIC is the NTN**. Need: SIM registered on own CNIC, personal email, personal bank account maintenance certificate; if declaring a business: proof of premises + utility bill ≤3 months (https://www.fbr.gov.pk/categ/income-tax-return/51147/30846/71150) | ❌ Not yet |
| **Bank account** (own name) | Settlement for JazzCash (optional) and Safepay (required); FBR registration | Account maintenance certificate (Safepay wants it ≤3 months old) | ? |
| **JazzCash online merchant** | Rider JazzCash wallet + card payments | "Every individual having valid **CNIC** and registered **NTN**"; apply online, submit documents, then **biometric + agreement signing**; account in business name; **MDR 2% incl. taxes** (wallet, cards, OTC); no setup/monthly/annual fee (https://corporateonboarding.jazzcash.com.pk/online-payment, register: https://corporateonboarding.jazzcash.com.pk/register) | ❌ Not yet |
| **Safepay merchant** (live) | Card payments | Sole proprietor / freelancer: CNIC front+back, bank account maintenance certificate (≤3 months), FBR NTN certificate; production account approved only after KYC (https://safepay.helpscoutdocs.com/article/152-list-of-documents-you-need-to-provide-safepay) | Sandbox only |

**Order / Tarteeb:** 1) FBR Iris registration (NTN) → 2) bank account certificate → 3) JazzCash merchant application → 4) JazzCash sandbox keys se test → live keys Vercel mein → `JAZZCASH_ENABLED=true`. Safepay optional (cards).

> Hark ne koi account nahi banaya aur koi paisa kharch nahi kiya. JazzCash/Safepay ke live keys sirf Vercel env vars mein jayenge, code mein kabhi nahi. _No accounts were created and nothing was spent. Live keys go only into Vercel environment variables, never into code._

---

## 5. Overdue limit (block) kaise kaam karta hai / How the overdue block works

**Roman Urdu**
- "Baqi" = cash rides ka commission − approved payments − jo payment check ho rahi hai − jo hissa Aqeel ne captain ko dena hai (online rides).
- Baqi **≥ Rs 2,000** _ya_ sab se purana unpaid commission **≥ 7 din** → captain online nahi ho sakta, nayi requests nahi aati, accept bhi nahi kar sakta. Chal rahi ride complete kar sakta hai aur offline ho sakta hai.
- 75% limit (Rs 1,500) ya 2 din pehle **warning** banner aata hai.
- Captain pay kare (TID submit) → "check ho raha hai" wali raqam bhi gin li jati hai, is liye wo foran unblock ho jata hai; agar Aqeel reject kare to dobara block.

**English**
- "Owed" = cash-ride commission − approved payments − payments under review − share SkarduRide owes the captain for online rides.
- Owed **≥ Rs 2,000** _or_ oldest unpaid commission **≥ 7 days** → the captain cannot go online, gets no requests and cannot accept. They can still finish a ride in progress and go offline.
- A **warning** banner shows from 75% of the amount (Rs 1,500) or 2 days before the day limit.
- Submitting a TID counts immediately (so the captain is unblocked while you review); rejecting it blocks them again.

---

## 6. Khaas halaat / Edge cases
- **Online payment fail ho gayi, rider ne cash de diya:** captain "I collected cash" dabaye → ride cash ban jati hai (captain commission dega). _Online payment failed and rider paid cash: captain taps "I collected cash"._
- **Rider ne online pay kiya magar ride pehle hi cash mark thi:** admin mein "already paid — refund" note aata hai; rider ko paisay wapas karein. _Duplicate payment: refund the rider._
- **Commission rate badla:** sirf nayi rides par lagta hai; purani rides apna rate rakhti hain. _Rate changes apply to new rides only._
- **Online ride ki payment trip ke baad nahi aayi:** ride cash ki tarah gini jati hai (captain par commission) jab tak payment na aaye; captain ko complete karte waqt yeh poocha jata hai. _Unpaid online rides count as cash until paid._

---

## Sources
- JazzCash online payment (eligibility, biometric + agreement, 2% MDR, no setup/monthly fees): https://corporateonboarding.jazzcash.com.pk/online-payment
- JazzCash Service Order Form (credit to merchant designated account after charges; real-time for MMBL branchless account): https://www.jazzcash.com.pk/assets/uploads/2026/04/SERVICE-ORDER-FORM-COMMERCIAL-TERMS-FOR-ONLINE-PAYMENT-COLLECTION-SERVICES-MW-and-CARDS.pdf
- JazzCash Payment Gateway Integration Guide v4.2 (hash §14.2, response codes Appendix I) and sandbox API reference: https://sandbox.jazzcash.com.pk/SandboxDocumentation/v4.2/ApiReferences.html
- Safepay documents: https://safepay.helpscoutdocs.com/article/152-list-of-documents-you-need-to-provide-safepay · pricing: https://safepay.com.pk/pricing
- FBR individual registration: https://www.fbr.gov.pk/categ/income-tax-return/51147/30846/71150 · CNIC = NTN for individuals: https://www.fbr.gov.pk/categ/register-income-tax/51147/30846/71148
- Easypaisa merchant: https://easypaisa.com.pk/merchant
