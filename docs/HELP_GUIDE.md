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

## Walkthrough videos (OTA, 18 Dec 2026)

- At the top of the guide a **🎬 Video dekhein / Watch the video** card (`app/src/help/GuideVideoCard.tsx`) shows a bundled
  poster (`app/assets/help/video-rider.webp` / `video-captain.webp`, works offline). Tap → the video plays inline.
- Videos: Rider ~75 s, Captain ~88 s, 720x1280 H.264/AAC, ~5 MB each, Urdu voice (free Microsoft Edge neural TTS:
  ur-PK-UzmaNeural rider, ur-PK-AsadNeural captain) + burned-in Roman Urdu captions, zoom/highlight on the real guide
  screenshots, soft background pad, about -14 LUFS.
- Hosted as static files on the backend: `backend/public/help/{rider,captain}-guide.mp4` (+ `.jpg` posters) →
  https://skarduride-v2.vercel.app/help/rider-guide.mp4 and /help/captain-guide.mp4 (Vercel serves video/mp4 with range requests).
  URLs live in `app/src/help/guideVideo.ts`.
- Player: `react-native-webview` (already in the native build) with an HTML5 `<video>`; no expo-video/expo-av, so it ships OTA to
  Rider 2.3.5 / Captain 1.1.5. If the video can't load (offline), the card says so with **Try again**; "Open in browser" is a fallback.
- Rebuilding the videos: sources/scripts in the Hark workspace (`/workspace/work/help-videos/src`: script.py text + highlight
  boxes, tts_all.py, render.py, audio.py). Replace the MP4s in `backend/public/help/` with the same names and redeploy the backend;
  no app update needed unless the length label changes.
