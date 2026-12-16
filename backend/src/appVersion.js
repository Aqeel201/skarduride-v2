// Latest Android release. Bump together with app/app.json (version + android.versionCode)
// when a new APK is published on GitHub Releases.
// v2.3.1 = release v1.3.1 (OTA updates support). Do not deploy a version bump before its APKs are published on GitHub Releases.
module.exports = {
  latestVersion: '2.3.1',
  versionCode: 10,
  apkUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/download/v1.3.1/SkarduRide-v2.3.1.apk',
  releaseUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.3.1',
  notes: [
    'Over-the-air updates: install this version once, then small fixes and improvements arrive automatically without a new APK',
    'Live updates: rides, history and profile refresh by themselves',
    'New map with your captain\'s car moving live and a live ETA',
    'Chat with your captain (text, photos, location, documents) and free in-app voice call',
    'Profile photos for riders and captains',
    'Welcome offer: Rs 150 off each of your first 3 rides',
    'Notification fixes and a scrollable captain details sheet',
  ],
  notesUr: [
    'OTA updates: yeh version ek baar install karein, phir chhote fixes aur behtariyan bina naye APK ke khud aa jayengi',
    'Live updates: rides, history aur profile khud refresh hote hain',
    'Naya map: captain ki gaari live chalti nazar aati hai, live ETA ke sath',
    'Captain se chat (text, tasveer, location, documents) aur muft in-app voice call',
    'Riders aur captains ki profile photo',
    'Welcome offer: pehli 3 rides par har ride Rs 150 kam',
    'Notifications theek, captain details wala hissa ab scroll hota hai',
  ],
  minSupportedVersionCode: 1,
  // SkarduRide Captain (driver app, package com.skarduride.captain) has its own release line.
  // Served by /api/app/version?app=captain. Bump with each Captain APK.
  captain: {
    latestVersion: '1.1.1',
    versionCode: 3,
    apkUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/download/v1.3.1/SkarduRide-Captain-v1.1.1.apk',
    releaseUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.3.1',
    notes: [
      'Over-the-air updates: install this version once, then small fixes and improvements arrive automatically without a new APK',
      'Push notifications now work: new ride requests, rider cancelled, payments and payouts',
      'Live ride requests and earnings, no manual refresh needed',
      'New navigation map with live position and Google Maps directions',
      'Chat with your rider and free in-app voice call',
      'Profile and vehicle photos',
      'Weekly challenge: 10 / 20 / 30 rides = Rs 200 / 300 / 500 bonus',
    ],
    notesUr: [
      'OTA updates: yeh version ek baar install karein, phir chhote fixes aur behtariyan bina naye APK ke khud aa jayengi',
      'Push notifications ab chalti hain: nayi ride request, rider ne cancel kiya, payments aur payouts',
      'Ride requests aur kamai live, khud refresh ki zaroorat nahi',
      'Naya navigation map, live location aur Google Maps directions',
      'Rider se chat aur muft in-app voice call',
      'Profile aur gaari ki photo',
      'Weekly challenge: 10 / 20 / 30 rides = Rs 200 / 300 / 500 bonus',
    ],
    minSupportedVersionCode: 1,
  },
};
