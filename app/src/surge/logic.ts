// 18 Dec 2026 demand pricing ("surge") - pure helpers (no React Native imports, so they run in plain `node --test`).
// Server: backend/src/surge.js. More riders than captains -> fares up (max 1.5x by default); many idle captains ->
// "quiet time" discount paid from SkarduRide's share. The captain's earning is never reduced.
import type { DemandZone, Estimate, Ride, SurgeInfo } from '../types';

export type SurgeBadge = { tone: 'high' | 'busy' | 'quiet'; key: 'sg.high' | 'sg.busy' | 'sg.quiet'; mult: string; pct: number };

/** "1.3x" (drops trailing zeros: 1.25 -> "1.25x", 1.5 -> "1.5x", 1 -> "1x"). */
export const multLabel = (m: number) => `${Number((Math.round(m * 100) / 100).toFixed(2))}x`;

/** What the rider sees above the vehicle options. null = normal pricing (show nothing). */
export function surgeBadge(s: SurgeInfo | null | undefined): SurgeBadge | null {
  if (!s || !Number.isFinite(s.multiplier) || s.multiplier === 1) return null;
  if (s.multiplier > 1) {
    const tone = s.multiplier >= 1.3 || s.level === 'high' ? 'high' : 'busy';
    return { tone, key: tone === 'high' ? 'sg.high' : 'sg.busy', mult: multLabel(s.multiplier), pct: Math.round((s.multiplier - 1) * 100) };
  }
  return { tone: 'quiet', key: 'sg.quiet', mult: multLabel(s.multiplier), pct: Math.round((1 - s.multiplier) * 100) };
}

/** The multiplier the rider agreed to by booking from this estimate (sent as surgeAccepted). */
export const acceptedMultiplier = (e: Pick<Estimate, 'surge'> | null | undefined) => (e && e.surge && e.surge.multiplier > 1 ? e.surge.multiplier : 1);

/** A booking refused because demand rose since the estimate (409 surgeChanged). */
export function surgeChange(err: unknown): { multiplier: number; fare: number; baseFare: number } | null {
  const d = (err as { status?: number; data?: any } | null) || null;
  if (!d || d.status !== 409 || !d.data || !d.data.surgeChanged || !d.data.surge) return null;
  const s = d.data.surge;
  return Number.isFinite(s.multiplier) && Number.isFinite(s.fare) ? { multiplier: s.multiplier, fare: s.fare, baseFare: s.baseFare ?? s.fare } : null;
}

/** Quiet-time discount (not the welcome offer): no "n of 3" counter and no confetti. */
export const isQuietReward = (r: Pick<Ride, 'reward' | 'discount'> | null | undefined) => !!(r && r.discount && r.reward && r.reward.kind === 'quiet');
export const isWelcomeReward = (r: Pick<Ride, 'reward' | 'discount'> | null | undefined) => !!(r && r.discount && r.reward && r.reward.kind !== 'quiet' && r.reward.of);

/** Captain: the busy areas worth driving to, hottest first, at most `max`, nearest first on a tie. */
export function topZones(zones: DemandZone[] | null | undefined, max = 3): DemandZone[] {
  return [...(zones || [])].filter(z => z && z.multiplier > 1)
    .sort((a, b) => b.multiplier - a.multiplier || (a.awayKm ?? 99) - (b.awayKm ?? 99) || b.requests - a.requests).slice(0, max);
}
/** Captain: extra a surge ride pays over the normal fare. */
export const surgeExtra = (r: { fare: number; surge?: { multiplier: number; baseFare?: number } | null }) =>
  r.surge && r.surge.multiplier > 1 && r.surge.baseFare != null ? Math.max(0, r.fare - r.surge.baseFare) : 0;

/** Map heat circles: colour by level (amber busy, red-orange high). */
export const HEAT_COLORS = { busy: '#F5A524', high: '#F76B15' } as const;
export function heatForMap(zones: DemandZone[] | null | undefined): { lat: number; lng: number; color: string; label: string }[] {
  return topZones(zones, 8).map(z => ({ lat: z.lat, lng: z.lng, color: z.multiplier >= 1.3 ? HEAT_COLORS.high : HEAT_COLORS.busy, label: multLabel(z.multiplier) }));
}
