import * as Location from 'expo-location';
import { useCallback, useState } from 'react';
import type { LatLng } from '../types';

export function useMyLocation() {
  const [location, setLocation] = useState<LatLng | null>(null);
  const locate = useCallback(async (): Promise<LatLng | null> => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return null;
      const last = await Location.getLastKnownPositionAsync();
      const pos = last ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setLocation(p);
      return p;
    } catch {
      return null;
    }
  }, []);
  return { location, locate };
}
