import { NOMINATIM_URL, OSRM_URL } from '../config';
import { SKARDU_PLACES } from '../data/skarduPlaces';
import { translate } from '../i18n/LanguageContext';
import type { LatLng, Place } from '../types';

const UA = { 'User-Agent': 'SkarduRide/2.0 (Android app)', 'Accept-Language': 'en' };

export type Route = { coordinates: [number, number][]; distanceKm: number; durationMin: number };

export async function fetchRoute(a: LatLng, b: LatLng): Promise<Route | null> {
  try {
    const url = `${OSRM_URL}/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=geojson`;
    const res = await fetch(url, { headers: UA });
    const j = await res.json();
    const r = j?.routes?.[0];
    if (!r) return null;
    return { coordinates: r.geometry.coordinates, distanceKm: r.distance / 1000, durationMin: r.duration / 60 };
  } catch {
    return null;
  }
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '');

export function searchLocal(q: string): Place[] {
  const n = norm(q.trim());
  if (!n) return SKARDU_PLACES;
  return SKARDU_PLACES.filter(p => norm(`${p.name} ${p.area ?? ''}`).includes(n));
}

// Nominatim fallback, limited to the Baltistan area.
export async function searchOnline(q: string): Promise<Place[]> {
  if (q.trim().length < 3) return [];
  try {
    const url = `${NOMINATIM_URL}/search?format=json&limit=8&countrycodes=pk&viewbox=75.0,35.7,76.6,34.8&bounded=1&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, { headers: UA });
    const list: any[] = await res.json();
    return list.map(x => ({
      name: String(x.name || x.display_name.split(',')[0]),
      area: x.display_name.split(',').slice(1, 3).join(',').trim(),
      lat: parseFloat(x.lat),
      lng: parseFloat(x.lon),
    }));
  } catch {
    return [];
  }
}

export async function reverseGeocode(p: LatLng): Promise<string> {
  const near = nearestKnown(p, 0.25);
  if (near) return near.name;
  try {
    const res = await fetch(`${NOMINATIM_URL}/reverse?format=json&zoom=17&lat=${p.lat}&lon=${p.lng}`, { headers: UA });
    const j = await res.json();
    const a = j?.address || {};
    const parts = [a.road || a.neighbourhood || a.hamlet || a.village || a.suburb, a.town || a.city || a.county].filter(Boolean);
    return parts.length ? parts.join(', ') : translate('common.pinned');
  } catch {
    return translate('common.pinned');
  }
}

export function distanceKm(a: LatLng, b: LatLng) {
  const R = 6371, t = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(t(b.lat - a.lat) / 2) ** 2 + Math.cos(t(a.lat)) * Math.cos(t(b.lat)) * Math.sin(t(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function nearestKnown(p: LatLng, maxKm: number) {
  let best: Place | null = null, bestD = maxKm;
  for (const k of SKARDU_PLACES) { const d = distanceKm(p, k); if (d < bestD) { best = k; bestD = d; } }
  return best;
}
