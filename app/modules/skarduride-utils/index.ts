// JS side of the local native module (Android only). Falls back gracefully when the module is missing
// (Expo Go, web, iOS): launchApp resolves false so the caller can open the Play Store instead.
import { requireOptionalNativeModule } from 'expo';

type Native = {
  isAppInstalled(pkg: string): boolean;
  launchApp(pkg: string): Promise<boolean>;
  copyText(text: string): Promise<boolean>;
};
const native = requireOptionalNativeModule<Native>('SkardurideUtils');

export const isAppInstalled = (pkg: string) => { try { return native ? native.isAppInstalled(pkg) : false; } catch { return false; } };
export const launchApp = async (pkg: string) => { try { return native ? await native.launchApp(pkg) : false; } catch { return false; } };
export const copyText = async (text: string) => { try { return native ? await native.copyText(text) : false; } catch { return false; } };
