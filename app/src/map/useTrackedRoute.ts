import { useEffect, useRef, useState } from 'react';
import type { LatLng } from '../types';
import { fetchRoute, type Route } from '../utils/geo';
import { etaMinutes, haversineKm, progressOnRoute, shouldReroute } from './track';

const ROAD_FACTOR = 1.35; // same as backend/src/tracking.js, used until the route arrives

/**
 * Live route from a moving car to its target (rider: captain -> pickup / drop; captain: me -> pickup / drop).
 * Fetches an OSRM route once, then only again when the car leaves the line (>120 m, at most every 20 s),
 * and works out the remaining distance + ETA along the road on every position update.
 * `key` changes (new ride / new leg) start over.
 */
export function useTrackedRoute(car: LatLng | null | undefined, target: LatLng | null | undefined, key: string | null) {
  const [route, setRoute] = useState<Route | null>(null);
  const last = useRef(0);
  const inflight = useRef(false);
  const keyRef = useRef(key);

  useEffect(() => { keyRef.current = key; setRoute(null); last.current = 0; }, [key]);

  const pr = route && car ? progressOnRoute(route.coordinates, car) : null;
  const carLat = car?.lat, carLng = car?.lng;
  useEffect(() => {
    if (!key || !car || !target || inflight.current) return;
    if (!shouldReroute(route && car ? progressOnRoute(route.coordinates, car) : null, last.current, Date.now())) return;
    inflight.current = true;
    last.current = Date.now();
    const k = key;
    fetchRoute(car, target).then(r => { if (r && keyRef.current === k) setRoute(r); }).finally(() => { inflight.current = false; });
  }, [key, carLat, carLng, target?.lat, target?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!key || !car || !target) return { route: null, remainingKm: null, etaMin: null };
  const remainingKm = pr && pr.offRouteM < 300 ? pr.remainingKm : haversineKm(car, target) * ROAD_FACTOR;
  return { route, remainingKm, etaMin: etaMinutes(remainingKm, route) };
}
