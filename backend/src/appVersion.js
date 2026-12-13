// Latest Android release. Bump together with app/app.json (version + android.versionCode)
// when a new APK is published on GitHub Releases.
module.exports = {
  latestVersion: '2.1.0',
  versionCode: 2,
  apkUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/download/v1.1.0/SkarduRide-v2.1.apk',
  releaseUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.1.0',
  notes: [
    'Sign in with Google (phone login still works)',
    'Check for updates in Profile',
  ],
  notesUr: [
    'Google se login (phone login bhi chalta hai)',
    'Profile mein updates check karein',
  ],
  minSupportedVersionCode: 1,
};
