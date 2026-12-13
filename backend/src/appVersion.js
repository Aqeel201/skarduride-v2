// Latest Android release. Bump together with app/app.json (version + android.versionCode)
// when a new APK is published on GitHub Releases.
module.exports = {
  latestVersion: '2.1.2',
  versionCode: 4,
  apkUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/download/v1.1.2/SkarduRide-v2.1.2.apk',
  releaseUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.1.2',
  notes: [
    'Now supports Amazon Fire tablets (GPS is optional; location still works via network)',
    'Works on 32-bit and 64-bit devices',
  ],
  notesUr: [
    'Ab Amazon Fire tablets par bhi chalta hai (GPS zaroori nahi, location network se bhi chalti hai)',
    '32-bit aur 64-bit dono devices par chalta hai',
  ],
  minSupportedVersionCode: 1,
};
