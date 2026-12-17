// "Check for updates": compares this build's versionCode with the latest release published by the backend.
import Constants from 'expo-constants';
import { useCallback, useState } from 'react';
import { Platform } from 'react-native';
import { api } from '../api/client';
import type { AppVersion } from '../types';
import { APP_VARIANT, BUILT_VARIANT, IS_AMAZON, VARIANT_VERSIONS } from '../variant';

// A web preview opened as the other app (?app=captain on the rider build) must not show the rider's version.
export const CURRENT_VERSION = APP_VARIANT !== BUILT_VARIANT ? VARIANT_VERSIONS[APP_VARIANT] : (Constants.expoConfig?.version ?? '0.0.0');
export const CURRENT_CODE = APP_VARIANT !== BUILT_VARIANT ? 0 : Number(Constants.expoConfig?.android?.versionCode ?? 0);

/** True when the server's build is newer than this one. Falls back to comparing version names. */
export function isNewer(v: AppVersion) {
  if (CURRENT_CODE && v.versionCode) return v.versionCode > CURRENT_CODE;
  const a = v.latestVersion.split('.').map(Number), b = CURRENT_VERSION.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return false;
}

export type UpdateState =
  | { status: 'idle' } | { status: 'checking' } | { status: 'error' }
  | { status: 'latest'; info: AppVersion } | { status: 'available'; info: AppVersion };

export function useUpdateCheck() {
  const [state, setState] = useState<UpdateState>({ status: 'idle' });
  const check = useCallback(async () => {
    setState({ status: 'checking' });
    try {
      const info = await api.appVersion(APP_VARIANT); // each app has its own release line
      const s: UpdateState = isNewer(info) ? { status: 'available', info } : { status: 'latest', info };
      setState(s);
      return s;
    } catch {
      setState({ status: 'error' });
      return { status: 'error' } as UpdateState;
    }
  }, []);
  return { state, check };
}

/** APK updates only make sense on Android, and never in a store build (the store updates it; Fire OS blocks the APK). */
export const updatesSupported = Platform.OS === 'android' && !IS_AMAZON;
