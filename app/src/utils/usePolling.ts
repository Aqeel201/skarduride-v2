import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

/** Calls fn every `ms` while enabled and the app is in the foreground. */
export function usePolling(fn: () => unknown, ms: number, enabled = true) {
  const saved = useRef(fn);
  saved.current = fn;
  useEffect(() => {
    if (!enabled) return;
    let active = AppState.currentState === 'active';
    const tick = () => { if (active) Promise.resolve(saved.current()).catch(() => {}); };
    tick();
    const id = setInterval(tick, ms);
    const sub = AppState.addEventListener('change', s => { active = s === 'active'; if (active) tick(); });
    return () => { clearInterval(id); sub.remove(); };
  }, [ms, enabled]);
}
