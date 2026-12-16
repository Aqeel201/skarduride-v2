// Web previews have no push: same API, all no-ops.
export type PushStatus = 'registered' | 'off' | 'denied' | 'unavailable' | 'error';
export const PUSH_CONFIGURED = false;
let pref = true;
export async function getNotificationPref() { return pref; }
export async function registerForPush(): Promise<PushStatus> { return pref ? 'unavailable' : 'off'; }
export async function setNotificationsEnabled(on: boolean): Promise<PushStatus> { pref = on; return on ? 'unavailable' : 'off'; }
export async function unregisterPush() {}
export function onNotificationTap(_fn: (data: Record<string, unknown>) => void) { return () => {}; }
export function onNotificationReceived(_fn: (data: Record<string, unknown>) => void) { return () => {}; }
