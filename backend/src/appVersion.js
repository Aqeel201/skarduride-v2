// Latest Android release. Bump together with app/app.json (version + android.versionCode)
// when a new APK is published on GitHub Releases.
module.exports = {
  latestVersion: '2.1.5',
  versionCode: 7,
  apkUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/download/v1.1.5/SkarduRide-v2.1.5.apk',
  releaseUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.1.5',
  notes: [
    'No more monthly fee: captains only pay commission on rides they complete. Nothing owed shows "Nothing due"',
    'New Commission card in Profile: earnings summary, commission owed, the rides behind it and payment history',
    'Pay with Easypaisa in the app: copy the number, open Easypaisa, then enter the TID; admin approves it',
  ],
  notesUr: [
    'Monthly fee khatam: captain sirf complete rides ka commission dete hain. Kuch baqi na ho to "Kuch baqi nahi"',
    'Profile mein naya Commission card: kamai, baqi commission, rides aur payments ki history',
    'App se Easypaisa payment: number copy karein, Easypaisa kholein, phir TID likhein; admin approve karta hai',
  ],
  minSupportedVersionCode: 1,
  // SkarduRide Captain (driver app, package com.skarduride.captain) has its own release line.
  // Served by /api/app/version?app=captain. Bump with each Captain APK.
  captain: {
    latestVersion: '1.0.0',
    versionCode: 1,
    apkUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/download/v1.2.0/SkarduRide-Captain-v1.0.0.apk',
    releaseUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.2.0',
    notes: ['First release of SkarduRide Captain: the driver app, separate from the rider app'],
    notesUr: ['SkarduRide Captain ki pehli release: drivers ki alag app'],
    minSupportedVersionCode: 1,
  },
};
