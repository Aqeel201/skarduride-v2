// In-app APK updater, native side: binds ApkInstaller (installerLogic.ts) to expo-file-system (download with
// progress into the cache dir, content:// URI from its FileProvider) and expo-intent-launcher (package installer,
// "Install unknown apps" settings). One shared instance, so the Profile panel and the launch banner show the same
// download. Android GitHub builds only (updatesSupported); the Amazon build never calls it.
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { useEffect, useState } from 'react';
import { canInstallPackages } from '../../modules/skarduride-utils';
import { showAlert } from '../dialog/Dialog';
import { translate } from '../i18n/LanguageContext';
import { APP_NAME } from '../variant';
import { ApkInstaller, type InstallerDeps, type InstallState } from './installerLogic';
import { CURRENT_CODE, updatesSupported } from './useUpdateCheck';

const APK_MIME = 'application/vnd.android.package-archive';
const FLAG_GRANT_READ_URI_PERMISSION = 0x00000001;
const packageName = () => Constants.expoConfig?.android?.package ?? 'com.skarduride.app';

const deps: InstallerDeps = {
  cacheDir: FileSystem.cacheDirectory ?? '',
  download(url, dest, progress) {
    const r = FileSystem.createDownloadResumable(url, dest, { cache: false }, p => progress(p.totalBytesWritten, p.totalBytesExpectedToWrite));
    return {
      done: r.downloadAsync().then(res => (res ? { status: res.status } : undefined)),
      cancel: async () => { await r.cancelAsync(); },
    };
  },
  info: async path => {
    const i = await FileSystem.getInfoAsync(path);
    return { exists: i.exists, size: i.exists ? (i as any).size ?? 0 : 0 };
  },
  list: dir => FileSystem.readDirectoryAsync(dir),
  ensureDir: dir => FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {}),
  remove: path => FileSystem.deleteAsync(path, { idempotent: true }),
  move: (from, to) => FileSystem.moveAsync({ from, to }),
  canInstall: async () => canInstallPackages(),
  askPermission: () => new Promise<boolean>(resolve => {
    showAlert(translate('upd.permTitle'), translate('upd.permMsg', { app: APP_NAME }), [
      { text: translate('upd.notNow'), style: 'cancel', onPress: () => resolve(false) },
      { text: translate('upd.permOpen'), onPress: () => resolve(true) },
    ], { icon: '🛡️', tone: 'info' });
  }),
  openPermissionSettings: async () => {
    await IntentLauncher.startActivityAsync('android.settings.MANAGE_UNKNOWN_APP_SOURCES', { data: `package:${packageName()}` });
  },
  openInstaller: async fileUri => {
    const contentUri = await FileSystem.getContentUriAsync(fileUri);
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', { data: contentUri, type: APK_MIME, flags: FLAG_GRANT_READ_URI_PERMISSION });
  },
};

export const apkInstaller = new ApkInstaller(deps);

// Once per launch: drop downloaded APKs of versions already installed (or older).
if (updatesSupported && CURRENT_CODE) apkInstaller.cleanup(CURRENT_CODE);

export function useApkInstaller() {
  const [state, setState] = useState<InstallState>(apkInstaller.state);
  useEffect(() => apkInstaller.subscribe(setState), []);
  return {
    state,
    start: apkInstaller.start.bind(apkInstaller),
    cancel: apkInstaller.cancel.bind(apkInstaller),
    retry: apkInstaller.retry.bind(apkInstaller),
    install: apkInstaller.install.bind(apkInstaller),
    allowAndInstall: apkInstaller.allowAndInstall.bind(apkInstaller),
  };
}
