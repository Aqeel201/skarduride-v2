// Latest Android release. Bump together with app/app.json (version + android.versionCode)
// when a new APK is published on GitHub Releases.
module.exports = {
  latestVersion: '2.1.1',
  versionCode: 3,
  apkUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/download/v1.1.1/SkarduRide-v2.1.1.apk',
  releaseUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.1.1',
  notes: [
    'Now runs on 32-bit and 64-bit devices, including Amazon Fire tablets',
    'Google Sign-In fixes for the release build',
    'Bug fixes and stability improvements',
  ],
  notesUr: [
    'Ab 32-bit aur 64-bit dono devices par chalta hai, Amazon Fire tablets samait',
    'Release build mein Google login ki fixes',
    'Bug fixes aur behtar stability',
  ],
  minSupportedVersionCode: 1,
};
