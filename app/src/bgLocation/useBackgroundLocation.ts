// 19 Dec 2026 (Captain 1.1.7): keeps the background location service in step with the Captain screen.
// Online -> service on (15 s heartbeats), on a ride -> 5 s, Offline -> off. The service is NOT stopped when the screen
// unmounts (tab switch, app swiped away): only going Offline, signing out or the server's online:false stop it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { bgMode } from './bgLogic';
import { bgSupported, ensureBackgroundPermission, maybeAskBattery, startBackgroundLocation, stopBackgroundLocation, type BgStatus } from './backgroundLocation';

export function useBackgroundLocation(s: { online: boolean; onRide: boolean; approved: boolean }) {
  const mode = bgMode({ captainApp: bgSupported, approved: s.approved, online: s.online, onRide: s.onRide });
  const [status, setStatus] = useState<BgStatus>(bgSupported ? 'stopped' : 'unsupported');
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const sync = useCallback(async () => {
    const m = modeRef.current;
    if (!bgSupported) return;
    if (!m) { await stopBackgroundLocation(); setStatus('stopped'); return; }
    setStatus(await startBackgroundLocation(m));
  }, []);
  useEffect(() => { sync(); }, [mode, sync]);
  // Back from Settings (permission changed) or from the background: re-check.
  useEffect(() => {
    const sub = AppState.addEventListener('change', st => { if (st === 'active') sync(); });
    return () => sub.remove();
  }, [sync]);

  /** Explain + ask "Allow all the time", then the battery tip. Called when the captain goes Online or taps the warning. */
  const askPermission = useCallback(async () => {
    if (!bgSupported) return;
    const ok = await ensureBackgroundPermission();
    await sync();
    if (ok) await maybeAskBattery();
  }, [sync]);

  return { status, askPermission, supported: bgSupported };
}
