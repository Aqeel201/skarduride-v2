// Latest Android release. Bump together with app/app.json (version + android.versionCode)
// when a new APK is published on GitHub Releases.
// v2.3 (release v1.3.0): bumped in Phase 1 on branch v2.3. Notes are finalised in the release phase.
// Do not deploy this file before the v1.3.0 APKs are published, or apps would be offered an update that does not exist yet.
module.exports = {
  latestVersion: '2.3.0',
  versionCode: 9,
  apkUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/download/v1.3.0/SkarduRide-v2.3.0.apk',
  releaseUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.3.0',
  notes: [
    'Live updates: rides, history and profile refresh by themselves, no more pulling down',
    'Notifications for trip started, captain arrived and more',
    'Captain details sheet now scrolls on small screens',
  ],
  notesUr: [
    'Live updates: rides, history aur profile khud refresh hote hain, neeche khenchne ki zaroorat nahi',
    'Safar shuru, captain pohanch gaya waghaira ki notifications',
    'Captain ki details wala hissa ab chhoti screen par scroll hota hai',
  ],
  minSupportedVersionCode: 1,
  // SkarduRide Captain (driver app, package com.skarduride.captain) has its own release line.
  // Served by /api/app/version?app=captain. Bump with each Captain APK.
  captain: {
    latestVersion: '1.1.0',
    versionCode: 2,
    apkUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/download/v1.3.0/SkarduRide-Captain-v1.1.0.apk',
    releaseUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.3.0',
    notes: [
      'Push notifications now work: new ride requests, rider cancelled, payments and payouts',
      'Live ride requests and earnings, no manual refresh needed',
    ],
    notesUr: [
      'Push notifications ab chalti hain: nayi ride request, rider ne cancel kiya, payments aur payouts',
      'Ride requests aur kamai live, khud refresh karne ki zaroorat nahi',
    ],
    minSupportedVersionCode: 1,
  },
};
