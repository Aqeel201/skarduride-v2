// JS side of the local native module (Android only). Falls back gracefully when the module is missing
// (Expo Go, web, iOS): launchApp resolves false so the caller can open the Play Store instead.
import { requireOptionalNativeModule } from 'expo';

type Native = {
  isAppInstalled(pkg: string): boolean;
  launchApp(pkg: string): Promise<boolean>;
  copyText(text: string): Promise<boolean>;
  canInstallPackages?(): boolean;
  isIgnoringBatteryOptimizations?(): boolean;
  requestIgnoreBatteryOptimizations?(): Promise<boolean>;
  setCallAudio?(active: boolean, speaker: boolean): Promise<boolean>;
  startRingtone?(): Promise<boolean>;
  stopRingtone?(): Promise<boolean>;
  startRingback?(): Promise<boolean>;
  stopRingback?(): Promise<boolean>;
};
const native = requireOptionalNativeModule<Native>('SkardurideUtils');

export const isAppInstalled = (pkg: string) => { try { return native ? native.isAppInstalled(pkg) : false; } catch { return false; } };
export const launchApp = async (pkg: string) => { try { return native ? await native.launchApp(pkg) : false; } catch { return false; } };
export const copyText = async (text: string) => { try { return native ? await native.copyText(text) : false; } catch { return false; } };

// v2.3 P4 in-app call audio. Missing module (web, Expo Go, an older native build) = silent no-op.
const safe = async (f?: () => Promise<boolean>) => { try { return f ? await f() : false; } catch { return false; } };
export const setCallAudio = (active: boolean, speaker: boolean) => safe(native?.setCallAudio && (() => native!.setCallAudio!(active, speaker)));
export const startRingtone = () => safe(native?.startRingtone && (() => native!.startRingtone!()));
export const stopRingtone = () => safe(native?.stopRingtone && (() => native!.stopRingtone!()));
export const startRingback = () => safe(native?.startRingback && (() => native!.startRingback!()));
export const stopRingback = () => safe(native?.stopRingback && (() => native!.stopRingback!()));

// In-app updater: true/false from Android, null when this native build has no such function (then just try the installer).
export const canInstallPackages = (): boolean | null => { try { return native?.canInstallPackages ? native.canInstallPackages() : null; } catch { return null; } };

// 19 Dec 2026 Captain background location: battery optimisation. null = this native build can't tell (older APK).
export const isIgnoringBatteryOptimizations = (): boolean | null => { try { return native?.isIgnoringBatteryOptimizations ? native.isIgnoringBatteryOptimizations() : null; } catch { return null; } };
export const requestIgnoreBatteryOptimizations = () => safe(native?.requestIgnoreBatteryOptimizations && (() => native!.requestIgnoreBatteryOptimizations!()));
