// 22 Dec 2026 "Saved places (Home / Work) + recent destinations" - pure helpers (no React Native imports, so they run
// in plain `node --test`). Server: backend/src/savedPlaces.js. Rider: Home / Work + recent trips at the top of the place
// search and as one-tap chips on Home. Captain: saves his Home; requests heading there get a "Toward home" tag.
import type { Place } from '../types';

export type SavedKind = 'home' | 'work' | 'other';
export type SavedPlace = { id: string; kind: SavedKind; label: string; name: string; lat: number; lng: number; updatedAt?: string };
export type RecentPlace = { name: string; lat: number; lng: number; lastAt: string; count: number };
export type PlacesData = { enabled: boolean; saved: SavedPlace[]; recent: RecentPlace[]; maxOther?: number };

export const EMPTY: PlacesData = { enabled: false, saved: [], recent: [] };
export const ICON: Record<SavedKind, string> = { home: '🏠', work: '💼', other: '⭐' };
export const RECENT_ICON = '🕘';

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const okPlace = (p: any) => p && isNum(p.lat) && isNum(p.lng);

/** Whatever the server sent -> safe data. Old server (404 / no field) or switched off -> EMPTY. */
export function normalize(r: any): PlacesData {
  if (!r || r.enabled !== true) return EMPTY;
  const saved = (Array.isArray(r.saved) ? r.saved : []).filter(okPlace).filter((p: any) => ['home', 'work', 'other'].includes(p.kind));
  const recent = (Array.isArray(r.recent) ? r.recent : []).filter(okPlace);
  return { enabled: true, saved, recent, maxOther: isNum(r.maxOther) ? r.maxOther : undefined };
}

export const find = (d: PlacesData, kind: 'home' | 'work') => d.saved.find(p => p.kind === kind) ?? null;
/** A saved / recent place as the Place the booking flow uses. */
export const toPlace = (p: { name: string; lat: number; lng: number }): Place => ({ name: p.name, lat: p.lat, lng: p.lng });

export type Chip = { key: string; icon: string; label: string; place: Place; kind: SavedKind | 'recent' };
/**
 * One-tap chips on the rider's Home: Home, Work, other saved places, then up to `recentMax` recent trips.
 * `labels` gives the translated Home / Work words (saved labels for named places are the rider's own).
 */
export function chips(d: PlacesData, labels: { home: string; work: string }, recentMax = 2): Chip[] {
  if (!d.enabled) return [];
  const out: Chip[] = [];
  for (const p of d.saved) out.push({ key: `s-${p.id}`, icon: ICON[p.kind], label: p.kind === 'home' ? labels.home : p.kind === 'work' ? labels.work : p.label, place: toPlace(p), kind: p.kind });
  for (const r of d.recent.slice(0, Math.max(0, recentMax))) out.push({ key: `r-${r.lat},${r.lng}`, icon: RECENT_ICON, label: shortName(r.name), place: toPlace(r), kind: 'recent' });
  return out;
}

/** First part of a long address ("Yadgar Chowk, Skardu, Gilgit-Baltistan" -> "Yadgar Chowk"), max 22 chars. */
export function shortName(name: string, max = 22) {
  const first = String(name || '').split(',')[0].trim() || String(name || '').trim();
  return first.length > max ? first.slice(0, max - 1).trimEnd() + '…' : first;
}

/** Same spot (within ~150 m, like the server). */
export function samePlace(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371, toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h)) < 0.15;
}
/** Is this place already saved (so the "Save as" offer is not shown again)? Returns the saved entry. */
export const savedMatch = (d: PlacesData, p: { lat: number; lng: number }) => d.saved.find(s => samePlace(s, p)) ?? null;

/** Body for PUT /places/home|work (name trimmed, coordinates rounded like the server). */
export const saveBody = (p: Place) => ({ name: String(p.name || '').trim().slice(0, 120) || 'Pinned location', lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6) });
