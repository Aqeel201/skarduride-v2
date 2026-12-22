// 23 Dec 2026 "Add a stop" (multi-stop rides) - pure helpers (no React Native imports, so they run in plain `node --test`).
// Server: backend/src/stops.js. Rider: adds 1-2 stops between pickup and drop; the fare is the full route + a fee per stop.
// Captain (1.1.11+): sees the stops in order on the request and on the trip screen.
import type { Estimate, Place } from '../types';

export type StopsRules = { enabled: boolean; max: number; fee: number; count: number; feeTotal: number };

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** What the server said about stops in the estimate. Old server / switched off -> null (no "Add a stop" button). */
export function stopsRules(e?: Pick<Estimate, 'stops'> | null): StopsRules | null {
  const s: any = e && (e as any).stops;
  if (!s || s.enabled !== true || !isNum(s.max) || s.max < 1) return null;
  return { enabled: true, max: Math.min(2, Math.floor(s.max)), fee: isNum(s.fee) ? s.fee : 0, count: isNum(s.count) ? s.count : 0, feeTotal: isNum(s.feeTotal) ? s.feeTotal : 0 };
}
/** Can the rider add one more stop? (needs pickup + drop, and a rule from the server) */
export const canAddStop = (rules: StopsRules | null, stops: Place[]) => !!rules && stops.length < rules.max;

/** Body for the API: only real places, trimmed + rounded like the server. Empty list -> undefined (nothing sent). */
export function stopsBody(stops: Place[]): { name: string; lat: number; lng: number }[] | undefined {
  const out = stops.filter(s => s && isNum(s.lat) && isNum(s.lng)).map(s => ({ name: String(s.name || '').trim().slice(0, 120) || 'Pinned location', lat: +s.lat.toFixed(6), lng: +s.lng.toFixed(6) }));
  return out.length ? out : undefined;
}
/** Put a place at a stop slot (add when index == length, replace otherwise). Never more than `max`. */
export function setStopAt(stops: Place[], index: number, p: Place, max = 2): Place[] {
  const next = stops.slice();
  if (index >= 0 && index < next.length) next[index] = p;
  else if (next.length < max) next.push(p);
  return next;
}
export const removeStopAt = (stops: Place[], index: number) => stops.filter((_, i) => i !== index);
/** Swap pickup and drop: the stops run the other way. */
export const reverseStops = (stops: Place[]) => stops.slice().reverse();
/** "Pickup -> A -> B -> Drop" points for the map route, in order. */
export const tripPoints = (pickup: Place, stops: Place[], drop: Place): Place[] => [pickup, ...stops, drop];

/** Captain / rider one-liner: "1 stop: Skardu Bazaar" / "2 stops: A, B". */
export function stopsSummary(stops: { name: string }[] | undefined, labels: { one: string; many: string }): string {
  const n = stops?.length ?? 0;
  if (!n) return '';
  const names = stops!.map(s => String(s.name || '').split(',')[0].trim() || '…').join(', ');
  return `${(n === 1 ? labels.one : labels.many).replace('{n}', String(n))}: ${names}`;
}
/** Does a ride have stops (so the trip lines show them)? */
export const hasStops = (r?: { stops?: unknown[] } | null) => !!r && Array.isArray(r.stops) && r.stops.length > 0;
