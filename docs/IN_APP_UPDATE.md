# In-app APK updates (Rider 2.3.4+ / Captain 1.1.4+)

Profile > App updates > **Download & install** (and the launch banner's **Update**) no longer open the browser.

1. The app asks `/api/app/version` (rider) or `?app=captain` for the latest release (`apkUrl`, `versionCode`).
2. The APK is downloaded **inside the app** with `expo-file-system` (`createDownloadResumable`) into
   `<cacheDir>/apk-updates/update-vc<versionCode>.apk` (written as `.part`, renamed when complete).
   A progress bar shows `%` and `MB of MB`; **Cancel** stops it. Files under 1 MB or a non-2xx status count as failed.
3. If Android 8+ has "Install unknown apps" off for this app (`PackageManager.canRequestPackageInstalls()`, native
   `SkardurideUtils.canInstallPackages`), a themed dialog explains it and **Open settings** launches
   `android.settings.MANAGE_UNKNOWN_APP_SOURCES` with `package:<our package>` (expo-intent-launcher). When the user comes back
   the install continues; if still off the panel shows **Allow & install**.
4. The installer opens with `ACTION_VIEW`, a `content://` URI from expo-file-system's FileProvider
   (`<package>.FileSystemFileProvider`, cache-path) and `FLAG_GRANT_READ_URI_PERMISSION`, type
   `application/vnd.android.package-archive`. If the user closes it, **Install now** opens it again (no re-download).
5. Failures show **Try again**; **Open in browser** (the old GitHub link) is only a small fallback after a failure.
6. On each launch, cached APKs for versions ≤ the installed versionCode are deleted.

If Android kills the app while the user changes the "Install unknown apps" setting (some Android 8-11 phones do),
tapping Download & install again reuses the already downloaded file and goes straight to the installer.

Code: `app/src/update/installerLogic.ts` (pure, tested in `app/test/apkInstaller.test.ts`), `apkInstaller.ts` (native
binding + shared instance + `useApkInstaller`), `ApkUpdatePanel.tsx`, `UpdateBanner.tsx`.

Native requirements (APK only, cannot go OTA): `REQUEST_INSTALL_PACKAGES` permission (app.json), `expo-file-system`,
`expo-intent-launcher`, `canInstallPackages` in `modules/skarduride-utils`. Phones on Rider ≤ 2.3.3 / Captain ≤ 1.1.3
still update through the browser link once; from 2.3.4 / 1.1.4 on it is in-app.

**Amazon build** (`STORE=amazon`): no updater UI at all, and `REQUEST_INSTALL_PACKAGES` is in `blockedPermissions`, so
the Amazon manifest does not request it.
