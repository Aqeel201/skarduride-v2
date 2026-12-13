// Latest Android release. Bump together with app/app.json (version + android.versionCode)
// when a new APK is published on GitHub Releases.
module.exports = {
  latestVersion: '2.1.4',
  versionCode: 6,
  apkUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/download/v1.1.4/SkarduRide-v2.1.4.apk',
  releaseUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.1.4',
  notes: [
    'Driver monthly fee card in Profile: see your fee status (paid / due / overdue) and how to pay',
    'Fee due banner for captains on the Captain screen',
    'Driver verification photo fix',
  ],
  notesUr: [
    'Profile mein driver monthly fee card: fee ka status (paid / due / overdue) aur payment ka tareeqa',
    'Captains ke liye Captain screen par fee due banner',
    'Driver verification photo ka masla theek',
  ],
  minSupportedVersionCode: 1,
};
