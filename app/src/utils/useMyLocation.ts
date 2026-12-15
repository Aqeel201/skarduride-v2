import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LatLng } from '../types';

export type Fix = LatLng & { heading?: number; speed?: number; accuracy?: number; at: number };

const toFix = (pos: Location.LocationObject): Fix => {
  const c = pos.coords;
  return {
    lat: c.latitude, lng: c.longitude, at: pos.timestamp || Date.now(),
    heading: c.heading != null && c.heading >= 0 && (c.speed ?? 0) > 0.8 ? c.heading : undefined, // heading is noise when standing still
    speed: c.speed != null && c.speed >= 0 ? c.speed : undefined,
    accuracy: c.accuracy != null ? c.accuracy : undefined,
  };
};

/** One-shot "where am I" (rider map, pickup = my location). `accuracy` feeds the blue circle on the map. */
export function useMyLocation() {
  const [location, setLocation] = useState<LatLng | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const locate = useCallback(async (): Promise<LatLng | null> => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return null;
      const last = await Location.getLastKnownPositionAsync();
      const pos = last ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setLocation(p);
      setAccuracy(pos.coords.accuracy ?? null);
      return p;
    } catch {
      return null;
    }
  }, []);
  return { location, accuracy, locate };
}

// Captain app: continuous GPS while online / on a ride (foreground only - the app keeps the screen awake on a
// ride, so it stays in the foreground; no background-location permission needed for Play review).
const WATCH: Record<'ride' | 'online', Location.LocationOptions> = {
  ride: { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 2000, distanceInterval: 4 },
  online: { accuracy: Location.Accuracy.Balanced, timeInterval: 10000, distanceInterval: 25 },
};
export function useLiveLocation(mode: 'ride' | 'online' | null) {
  const [fix, setFix] = useState<Fix | null>(null);
  const sub = useRef<Location.LocationSubscription | null>(null);
  useEffect(() => {
    let alive = true;
    if (!mode) return;
    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted' || !alive) return;
        const last = await Location.getLastKnownPositionAsync();
        if (last && alive) setFix(toFix(last));
        const s = await Location.watchPositionAsync(WATCH[mode], pos => alive && setFix(toFix(pos)));
        if (!alive) s.remove(); else sub.current = s;
      } catch { /* GPS off: the poll simply carries no position */ }
    })();
    return () => { alive = false; sub.current?.remove(); sub.current = null; };
  }, [mode]);
  return fix;
}
