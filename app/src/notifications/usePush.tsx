// Registers this phone for push alerts whenever someone is logged in, and shares the status with Profile.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n/LanguageContext';
import { liveBus, keysForPush } from '../live/policy';
import { getNotificationPref, onNotificationReceived, onNotificationTap, registerForPush, setNotificationsEnabled, type PushStatus } from './push';

type PushState = { status: PushStatus | 'checking'; enabled: boolean; setEnabled: (on: boolean) => Promise<void>; lastTap: number };
const Ctx = createContext<PushState>({ status: 'checking', enabled: true, setEnabled: async () => {}, lastTap: 0 });

export function PushProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { lang } = useT();
  const [status, setStatus] = useState<PushStatus | 'checking'>('checking');
  const [enabled, setEnabledState] = useState(true);
  const [lastTap, setLastTap] = useState(0);

  useEffect(() => { getNotificationPref().then(setEnabledState); }, []);
  useEffect(() => {
    if (!user) { setStatus('checking'); return; }
    let alive = true;
    registerForPush().then(s => alive && setStatus(s));
    return () => { alive = false; };
  }, [user?.id, lang]); // language change re-registers so alerts switch language too
  // A tapped alert bumps lastTap so open screens can reload at once (they also poll).
  // Every alert (tapped, or received while the app is open) reloads the screens it concerns, e.g. "Captain arrived" -> ride.
  useEffect(() => {
    const offTap = onNotificationTap(d => { setLastTap(Date.now()); liveBus.invalidate(...keysForPush(d.kind)); });
    const offRecv = onNotificationReceived(d => liveBus.invalidate(...keysForPush(d.kind)));
    return () => { offTap(); offRecv(); };
  }, []);

  const setEnabled = useCallback(async (on: boolean) => {
    setEnabledState(on); setStatus('checking');
    setStatus(await setNotificationsEnabled(on));
  }, []);
  return <Ctx.Provider value={{ status, enabled, setEnabled, lastTap }}>{children}</Ctx.Provider>;
}

export const usePush = () => useContext(Ctx);
