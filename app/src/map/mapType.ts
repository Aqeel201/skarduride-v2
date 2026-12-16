// Map / Satellite choice, shared by every map in the app and remembered on the phone (AsyncStorage).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

export type MapType = 'map' | 'satellite';
const KEY = 'skarduride.mapType';
let current: MapType = 'map';
let loaded = false;
const listeners = new Set<(t: MapType) => void>();

export function getMapType(): MapType { return current; }
export function setMapType(t: MapType) {
  if (t === current) return;
  current = t;
  listeners.forEach(f => f(t));
  AsyncStorage.setItem(KEY, t).catch(() => {});
}

/** The current map type; re-renders when it changes anywhere (rider map, captain map). */
export function useMapType(): [MapType, (t: MapType) => void] {
  const [t, setT] = useState<MapType>(current);
  useEffect(() => {
    listeners.add(setT);
    if (!loaded) {
      loaded = true;
      AsyncStorage.getItem(KEY).then(v => { if (v === 'satellite' || v === 'map') { current = v; listeners.forEach(f => f(v)); } }).catch(() => {});
    } else setT(current);
    return () => { listeners.delete(setT); };
  }, []);
  return [t, setMapType];
}
