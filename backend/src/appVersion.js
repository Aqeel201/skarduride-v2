// Latest Android release. Bump together with app/app.json (version + android.versionCode)
// when a new APK is published on GitHub Releases.
module.exports = {
  latestVersion: '2.1.3',
  versionCode: 5,
  apkUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/download/v1.1.3/SkarduRide-v2.1.3.apk',
  releaseUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/tag/v1.1.3',
  notes: [
    'Keyboard fix: screens now scroll and the field you are typing in stays visible',
    'Driver verification: captains submit CNIC, licence and vehicle documents and go online after admin approval',
  ],
  notesUr: [
    'Keyboard ka masla theek: ab screen scroll hoti hai aur jis field mein likh rahe hain wo nazar aati hai',
    'Driver verification: captain CNIC, licence aur gaari ke documents bhejte hain aur admin approval ke baad online hote hain',
  ],
  minSupportedVersionCode: 1,
};
