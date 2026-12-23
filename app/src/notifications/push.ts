// Push notifications (expo-notifications + Expo push service).
// Flow: after login -> ask permission -> get an Expo push token -> POST /api/push/register (per user + app variant).
// The backend then sends ride / payment / commission / broadcast alerts through Expo's push API.
//
// Graceful no-op: Android push needs Firebase (google-services.json, see app.config.js) and an EAS projectId.
// If either is missing the token call is skipped (or fails) and the app simply works without pushes.
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api } from '../api/client';
import { currentLang } from '../i18n/LanguageContext';
import { APP_VARIANT } from '../variant';

const PREF_KEY = 'skarduride.notifications';   // 'on' | 'off' (device setting, default on)
const TOKEN_KEY = 'skarduride.pushToken';       // last token we registered (to unregister on logout)

export type PushStatus =
  | 'registered'     // token saved on the server: pushes will arrive
  | 'off'            // user turned notifications off in Profile
  | 'denied'         // Android permission refused
  | 'unavailable'    // this build has no Firebase/EAS push setup yet
  | 'error';         // network/server problem, retried next launch

const extra = (Constants.expoConfig?.extra ?? {}) as { pushReady?: boolean; eas?: { projectId?: string } };
const projectId = Constants.easConfig?.projectId || extra.eas?.projectId;
/** True only when the build has google-services.json + an EAS projectId (set in app.config.js). */
export const PUSH_CONFIGURED = !!extra.pushReady && !!projectId;

// Show alerts even while the app is open (banner + sound), so "Captain arriving" is never missed.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

async function ensureChannels() {
  if (Platform.OS !== 'android') return;
  // Channel ids must match what the backend sends (channelId) — see backend/src/push.js.
  await Notifications.setNotificationChannelAsync('rides', {
    name: 'Rides', importance: Notifications.AndroidImportance.MAX, sound: 'default', vibrationPattern: [0, 250, 250, 250], lightColor: '#0E7C66',
  });
  await Notifications.setNotificationChannelAsync('payments', { name: 'Payments', importance: Notifications.AndroidImportance.HIGH, sound: 'default' });
  // v2.3 P4: in-ride chat messages / missed calls, and incoming in-app voice calls (ringtone-like, loud).
  await Notifications.setNotificationChannelAsync('chat', {
    name: 'Chat messages', importance: Notifications.AndroidImportance.HIGH, sound: 'default', vibrationPattern: [0, 180, 120, 180], lightColor: '#0E7C66',
  });
  await Notifications.setNotificationChannelAsync('calls', {
    name: 'Calls', importance: Notifications.AndroidImportance.MAX, sound: 'default', vibrationPattern: [0, 800, 400, 800, 400, 800], lightColor: '#0E7C66',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC, bypassDnd: false,
  });
  await Notifications.setNotificationChannelAsync('news', { name: 'News from Skardu Ride', importance: Notifications.AndroidImportance.DEFAULT });
}

export async function getNotificationPref(): Promise<boolean> {
  return (await AsyncStorage.getItem(PREF_KEY).catch(() => null)) !== 'off';
}

/** Called after login and on every app start while logged in. Never throws. */
export async function registerForPush(): Promise<PushStatus> {
  try {
    await ensureChannels();
    if (!(await getNotificationPref())) return 'off';
    let perm = await Notifications.getPermissionsAsync();
    if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return 'denied';
    if (!PUSH_CONFIGURED) return 'unavailable';
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await api.registerPush({ token, app: APP_VARIANT, platform: Platform.OS, enabled: true, lang: currentLang() }); // alerts come in the app's language
    await AsyncStorage.setItem(TOKEN_KEY, token);
    return 'registered';
  } catch (e) {
    // Typical without Firebase: "Default FirebaseApp is not initialized". Not fatal.
    console.warn('push registration skipped:', (e as Error)?.message);
    return PUSH_CONFIGURED ? 'error' : 'unavailable';
  }
}

/** Profile toggle. Saves the choice on the phone and tells the server to stop/start sending. */
export async function setNotificationsEnabled(on: boolean): Promise<PushStatus> {
  await AsyncStorage.setItem(PREF_KEY, on ? 'on' : 'off');
  const token = await AsyncStorage.getItem(TOKEN_KEY).catch(() => null);
  if (!on) {
    if (token) await api.registerPush({ token, app: APP_VARIANT, platform: Platform.OS, enabled: false, lang: currentLang() }).catch(() => {});
    return 'off';
  }
  return registerForPush();
}

/** Before logout: this phone should stop getting the old account's alerts. */
export async function unregisterPush() {
  const token = await AsyncStorage.getItem(TOKEN_KEY).catch(() => null);
  if (token) await api.unregisterPush(token).catch(() => {});
  await AsyncStorage.removeItem(TOKEN_KEY).catch(() => {});
}

/** An alert arrived while the app is open (shown as a banner): screens reload right away too. */
export function onNotificationReceived(fn: (data: Record<string, unknown>) => void) {
  const sub = Notifications.addNotificationReceivedListener(n => fn((n.request.content.data ?? {}) as Record<string, unknown>));
  return () => sub.remove();
}

/** Tapping a notification opens the app; listeners let screens refresh right away. */
export function onNotificationTap(fn: (data: Record<string, unknown>) => void) {
  const sub = Notifications.addNotificationResponseReceivedListener(r => fn((r.notification.request.content.data ?? {}) as Record<string, unknown>));
  return () => sub.remove();
}
