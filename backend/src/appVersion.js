// Latest Android release. Bump together with app/app.json (version + android.versionCode)
// when a new APK is published on GitHub Releases.
module.exports = {
  latestVersion: '2.2.0',
  versionCode: 8,
  apkUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/download/v1.2.0/SkarduRide-v2.2.0.apk',
  releaseUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.2.0',
  notes: [
    'Driving moved to the new SkarduRide Captain app; this app is now just for booking rides',
    'Pay for rides with Cash or Easypaisa (JazzCash coming soon) and see the payment status on each ride',
    'Dark / Light / System theme, a new Profile and smoother loading screens',
    'Notifications: captain accepted, arriving, trip completed, payment received (Profile > Notifications)',
  ],
  notesUr: [
    'Driving ab nayi SkarduRide Captain app mein; ye app sirf ride book karne ke liye',
    'Ride ka kiraya Cash ya Easypaisa se dein (JazzCash jald), har ride par payment ka status',
    'Dark / Light / System theme, naya Profile aur behtar loading screens',
    'Notifications: captain ne accept kiya, pohanch gaya, safar mukammal, payment mil gayi (Profile > Notifications)',
  ],
  minSupportedVersionCode: 1,
  // SkarduRide Captain (driver app, package com.skarduride.captain) has its own release line.
  // Served by /api/app/version?app=captain. Bump with each Captain APK.
  captain: {
    latestVersion: '1.0.0',
    versionCode: 1,
    apkUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/download/v1.2.0/SkarduRide-Captain-v1.0.0.apk',
    releaseUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.2.0',
    notes: [
      'First release of SkarduRide Captain: the driver app, separate from the rider app (same login)',
      'Ride requests, commission card, overdue warnings and payouts in one place',
      'Push notifications for ride requests, payments and payouts arrive in the next Captain update (1.0.1)',
    ],
    notesUr: [
      'SkarduRide Captain ki pehli release: drivers ki alag app (login wohi)',
      'Ride requests, commission card, overdue warning aur payouts aik jagah',
      'Ride request, payment aur payout ki push notifications agle Captain update (1.0.1) mein',
    ],
    minSupportedVersionCode: 1,
  },
};
