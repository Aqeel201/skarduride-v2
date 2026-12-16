// React side of live data: which tab is on screen, whether the app is in the foreground, and `useLive`,
// which keeps one screen's data fresh (see policy.ts for the rules and intervals).
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { liveBus, pollInterval, shouldRefetchOnFocus, type LiveKey, type LiveKind } from './policy';

/** MainTabs wraps every tab in this; true while that tab is the one on screen. */
export const ScreenFocusContext = createContext(true);
export const useScreenFocused = () => useContext(ScreenFocusContext);

/** True while the app is in the foreground. */
export function useAppActive() {
  const [active, setActive] = useState(AppState.currentState === 'active' || AppState.currentState == null);
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setActive(s === 'active'));
    return () => sub.remove();
  }, []);
  return active;
}

type Options = {
  kind: LiveKind;
  /** Bus keys that make this screen reload at once (after a mutation or a push alert). */
  keys?: LiveKey[];
  enabled?: boolean;
  /** Run when the screen first becomes visible (default true). */
  initial?: boolean;
};

/**
 * Keeps data fresh: runs `fn` when the screen comes into view (tab tap, app back from background),
 * on an interval that depends on `kind`, and whenever one of `keys` is invalidated.
 * Never runs two copies at once; a refresh asked for mid-flight runs right after, so the newest data always wins.
 * Returns `run` for pull-to-refresh.
 */
export function useLive(fn: () => unknown, { kind, keys = [], enabled = true, initial = true }: Options) {
  const focused = useScreenFocused();
  const appActive = useAppActive();
  const saved = useRef(fn);
  saved.current = fn;
  const last = useRef(0);
  const running = useRef<Promise<void> | null>(null);
  const again = useRef(false);

  const run = useCallback((): Promise<void> => {
    if (running.current) { again.current = true; return running.current; }
    last.current = Date.now();
    const p = Promise.resolve().then(() => saved.current()).then(() => {}, () => {}).finally(() => {
      running.current = null;
      if (again.current) { again.current = false; run(); }
    });
    running.current = p;
    return p;
  }, []);

  // Back in view (tab tapped / app foregrounded): refetch, unless we just did.
  const wasVisible = useRef(false);
  const first = useRef(true);
  useEffect(() => {
    const visible = enabled && focused && appActive;
    if (visible && !wasVisible.current) {
      if (first.current) { first.current = false; if (initial) run(); }
      else if (shouldRefetchOnFocus(last.current, Date.now())) run();
    }
    wasVisible.current = visible;
  }, [enabled, focused, appActive, initial, run]);

  // Interval polling (none in background).
  useEffect(() => {
    if (!enabled) return;
    const ms = pollInterval(kind, { appActive, focused });
    if (ms == null) return;
    const id = setInterval(() => { if (Date.now() - last.current >= ms - 250) run(); }, ms);
    return () => clearInterval(id);
  }, [kind, enabled, appActive, focused, run]);

  // Invalidation from other screens / push alerts.
  const keyStr = keys.join(',');
  useEffect(() => {
    if (!enabled || !keyStr) return;
    return liveBus.subscribe(keyStr.split(',') as LiveKey[], () => { run(); });
  }, [keyStr, enabled, run]);

  return run;
}
