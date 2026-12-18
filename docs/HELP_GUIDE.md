# In-app "How to use this app" guide (Rider 2.3.5 / Captain 1.1.5)

Profile → Help & safety → **📖 How to use this app** opens a full-screen guide (`app/src/help/HelpGuide.tsx`).

- Separate steps per app (`app/src/help/guide.ts`): Rider 9 steps (sign in, pickup/drop, fares + high demand / quiet time,
  book, captain on the way, waiting time + "Please give me 5 min", ride code, pay + rate, check for updates);
  Captain 10 steps (sign in + KYC, go online, busy areas, accept, arrived + waiting charge + "5 min" answer, ride code,
  complete + earnings, weekly challenge, pay commission, check for updates).
- English and Roman Urdu text in the same file; the guide has its own language switch (it changes the app language).
- Each step has a real screenshot of the app (`app/assets/help/*.webp`, 540x1168, ~0.5 MB total for both apps), captured
  from the web build against a local test server with seeded preview data. Tap a picture to see it full screen.
- No admin-editable numbers in the text (free minutes, per-minute rate, surge cap, challenge targets): the app shows
  the live values. `app/test/helpGuide.test.ts` checks both languages, that every picture exists and is bundled, and the size cap.
- JS + bundled images only, so text/picture fixes can go OTA to phones on 2.3.5 / 1.1.5.
