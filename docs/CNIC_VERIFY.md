# CNIC half-auto verification (19 Dec 2026, Captain 1.1.6 / release v1.3.6)

Free, no NADRA Verisys (paid, company-only). Everything is **help for the admin**; the admin always gives the final approval.

## What the captain sees (Captain app 1.1.6+)
- Driver verification form: "Add your CNIC photo and we fill in your details" + **Scan CNIC to fill** button.
- After the CNIC front (or back) photo uploads, the app calls `POST /api/kyc/scan`; the server reads the photo and the
  app fills **full name, CNIC number, CNIC expiry date, date of birth** (labelled "from CNIC"). Anything the driver typed
  himself is never overwritten. If the photo can't be read: "Could not read the CNIC photo, type your details".
- New fields: **CNIC expiry date** (DD.MM.YYYY, required) with a **Lifetime CNIC** box, **Date of birth** (optional).
- Blocked in the app and on the server: **expired CNIC**, **under 18**, **CNIC already used by another driver**.

## Server (backend/src/cnicVerify.js)
- OCR: tesseract.js 6 (WASM) with the English model bundled in `backend/vendor/tessdata/eng.traineddata.gz` (no download at runtime).
  Corrupt photos are decoded first and never reach the OCR engine; a crashed OCR worker is replaced (server stays up).
- Parser: CNIC number (tolerates O/0, I/1, S/5, B/8 mix-ups), name / father name by label, dates by label or by order (birth < issue < expiry), "Lifetime".
- Face match: @vladmandic/face-api (TensorFlow.js WASM backend, models from the npm package): selfie vs the face on the CNIC front.
  Distance -> % (0.3 = 100 %, 0.8 = 0 %); **>= 55 % match, 40-54 % unsure, < 40 % different person**.
- Checks stored on `kyc.auto` at submit (also for OLD Captain apps): expiry, duplicate (typed + read from photo), CNIC number vs photo,
  name vs photo (fuzzy, "Muhammad" spellings), age, face. Verdict looks_good / check / problem + score 0-100.
- New user fields (additive): `kyc.expiry`, `kyc.lifetime`, `kyc.dob` ('YYYY-MM-DD'), `kyc.ocr` (per side cache), `kyc.auto`.

## Admin (/admin -> Driver KYC)
- List: "Auto-check" column (Looks good / Check by hand / Problem found + face %), expiry under the CNIC.
- Review: Auto-check card: face bar, "Driver typed" vs "Read from CNIC photo" table, every check with ✓ / ! / ✗, **Re-run** (`POST /api/admin/kyc/:id/autocheck`; also for drivers who applied before this feature).
- Approve: a **confirmed** expired date or under-18 can never be approved. Problems found only on the photo (expired-looking card,
  CNIC of another driver, age) ask "Approve anyway?" (`confirm: true`) because OCR can misread.

## Backward compatibility
- Only apps sending `X-SR-Features: ...,cnicauto` must send the expiry date. Older Captain apps submit exactly as before;
  their photos still get the auto-check for the admin.

## Limits
- OCR works best on a flat, sharp, well-lit photo; Urdu text is not read (English fields only). Face match is a hint, not proof.
- Vercel function: maxDuration 60 s; the OCR model, face models and WASM files are force-included (`vercel.json` includeFiles).
