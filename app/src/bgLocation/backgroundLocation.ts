// 19 Dec 2026 (Captain 1.1.7): background location for Online captains - native side of bgLogic.ts.
// expo-location runs an Android foreground service (persistent notification "SkarduRide Captain: Aap online hain")
// and hands each GPS fix to the expo-task-manager task below, also when the app is in the background or swiped away
// (Android then starts the JS task headless; that's why the task is defined from index.ts at startup and reads the
// login token from storage instead of React state).
//
// Safe everywhere: the rider app, web, and APKs built before 1.1.7 (no ExpoTaskManager native module, e.g. an OTA
// bundle landing on Captain 1.1.6) see bgSupported = false and everything here is a no-op.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import * as Location from 'expo-location';
import { AppState, Linking, Platform } from 'react-native';
import { isIgnoringBatteryOptimizations, requestIgnoreBatteryOptimizations } from '../../modules/skarduride-utils';
import { API_URL } from '../config';
import { showAlert } from '../dialog/Dialog';
import { translate } from '../i18n/LanguageContext';
import { BUILT_VARIANT } from '../variant';
import { afterReply, BG_OPTIONS, BG_TASK, heartbeatBody, permissionStep, pickLatest, shouldAskBattery, shouldSend, type BgLoc, type BgMode } from './bgLogic';

const TOKEN_KEY = 'skarduride.token'; // same key as AuthContext
const BATTERY_KEY = 'skarduride.batteryAskedAt';
const MODE_KEY = 'skarduride.bgMode';

/** Background location is possible in this build: Android Captain app with the task-manager native module (1.1.7+). */
export const bgSupported = Platform.OS === 'android' && BUILT_VARIANT === 'captain' && !!requireOptionalNativeModule('ExpoTaskManager');

let lastSentAt: number | null = null;
let sending = false;
let modeCache: BgMode = 'online';

async function heartbeat(locs: BgLoc[]) {
  const latest = pickLatest(locs);
  if (!latest || sending) return;
  // App open on screen: the requests poll already carries the fix every 3 s, no double posting.
  if (AppState.currentState === 'active') return;
  const now = Date.now();
  if (!shouldSend(lastSentAt, now, modeCache)) return;
  const token = await AsyncStorage.getItem(TOKEN_KEY).catch(() => null);
  if (!token) { await stopBackgroundLocation(); return; } // signed out
  sending = true; lastSentAt = now;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${API_URL}/api/captain/location`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-SR-Features': 'bgloc', Authorization: `Bearer ${token}` },
      body: JSON.stringify(heartbeatBody(latest)),
      signal: ctrl.signal,
    });
    const body = await res.json().catch(() => ({}));
    if (afterReply(res.status, body) === 'stop') await stopBackgroundLocation();
  } catch { /* no data right now: the next fix tries again */ } finally {
    clearTimeout(timer); sending = false;
  }
}

/** Call once at startup (index.ts), before the app registers: Android may start the task with no UI at all. */
export function defineCaptainLocationTask() {
  if (!bgSupported) return;
  try {
    const TaskManager = require('expo-task-manager') as typeof import('expo-task-manager');
    if (TaskManager.isTaskDefined(BG_TASK)) return;
    AsyncStorage.getItem(MODE_KEY).then(m => { if (m === 'ride' || m === 'online') modeCache = m; }).catch(() => {});
    TaskManager.defineTask<{ locations?: BgLoc[] }>(BG_TASK, async ({ data, error }) => {
      if (error || !data) return;
      await heartbeat(data.locations || []);
    });
  } catch { /* never block app start */ }
}

export async function isBackgroundLocationRunning(): Promise<boolean> {
  if (!bgSupported) return false;
  try { return await Location.hasStartedLocationUpdatesAsync(BG_TASK); } catch { return false; }
}

export type BgStatus = 'running' | 'no-permission' | 'unsupported' | 'error' | 'stopped';

/** Start (or switch mode of) the service. Never asks for permission: call ensureBackgroundPermission first. */
export async function startBackgroundLocation(mode: BgMode): Promise<BgStatus> {
  if (!bgSupported) return 'unsupported';
  try {
    const fg = await Location.getForegroundPermissionsAsync();
    const bg = await Location.getBackgroundPermissionsAsync();
    if (permissionStep(fg.status as any, bg.status as any) !== 'ok') return 'no-permission';
    const o = BG_OPTIONS[mode];
    modeCache = mode; AsyncStorage.setItem(MODE_KEY, mode).catch(() => {});
    await Location.startLocationUpdatesAsync(BG_TASK, {
      accuracy: o.high ? Location.Accuracy.High : Location.Accuracy.Balanced,
      timeInterval: o.timeInterval,
      distanceInterval: o.distanceInterval,
      pausesUpdatesAutomatically: false,
      foregroundService: {
        notificationTitle: translate('bg.notifTitle'),
        notificationBody: translate(mode === 'ride' ? 'bg.notifBodyRide' : 'bg.notifBody'),
        notificationColor: '#F5A524',
        killServiceOnDestroy: false, // keep running when the captain swipes the app away
      },
    });
    return 'running';
  } catch {
    return 'error';
  }
}

export async function stopBackgroundLocation(): Promise<void> {
  if (!bgSupported) return;
  lastSentAt = null;
  try { if (await Location.hasStartedLocationUpdatesAsync(BG_TASK)) await Location.stopLocationUpdatesAsync(BG_TASK); } catch { /* not running */ }
}

const ask = (title: string, body: string, ok: string, cancel: string, icon = '📍') => new Promise<boolean>(resolve => {
  showAlert(title, body, [
    { text: cancel, style: 'cancel', onPress: () => resolve(false) },
    { text: ok, onPress: () => resolve(true) },
  ], { icon, tone: 'info' }); // tapping outside = the cancel button
});

/**
 * Explain in plain words, then ask Android for "Allow all the time". Returns true when background location is allowed.
 * Android 11+ shows no dialog for this: requestBackgroundPermissionsAsync opens the app's location settings page.
 */
export async function ensureBackgroundPermission(): Promise<boolean> {
  if (!bgSupported) return false;
  try {
    let fg = await Location.getForegroundPermissionsAsync();
    if (fg.status !== 'granted') fg = await Location.requestForegroundPermissionsAsync();
    const bg = await Location.getBackgroundPermissionsAsync();
    const step = permissionStep(fg.status as any, bg.status as any, bg.canAskAgain !== false);
    if (step === 'ok') return true;
    if (step === 'ask-fg') return false;
    const go = await ask(translate('bg.permTitle'), translate('bg.permBody'), translate(step === 'settings' ? 'bg.openSettings' : 'bg.allow'), translate('bg.notNow'));
    if (!go) return false;
    if (step === 'settings') { await Linking.openSettings().catch(() => {}); return false; }
    const r = await Location.requestBackgroundPermissionsAsync();
    return r.status === 'granted';
  } catch {
    return false;
  }
}

/** Once a week at most: explain why the battery saver must leave SkarduRide Captain alone, then open Android's dialog. */
export async function maybeAskBattery(): Promise<void> {
  if (!bgSupported) return;
  try {
    const last = Number(await AsyncStorage.getItem(BATTERY_KEY)) || null;
    if (!shouldAskBattery(isIgnoringBatteryOptimizations(), last, Date.now())) return;
    await AsyncStorage.setItem(BATTERY_KEY, String(Date.now()));
    const go = await ask(translate('bg.batteryTitle'), translate('bg.batteryBody'), translate('bg.batteryOk'), translate('bg.notNow'), '🔋');
    if (go) await requestIgnoreBatteryOptimizations();
  } catch { /* optional */ }
}
