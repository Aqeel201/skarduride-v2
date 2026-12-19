// 20 Dec 2026 "Offer your fare" (inDrive / Yango style) - pure helpers (no React Native imports, so they run in plain
// `node --test`). Server: backend/src/offerFare.js. The rider names a price (80%..150% of the normal fare by default),
// captains accept it or counter higher, the rider picks. The captain's earning is never cut: a counter or a raise only
// ever increases the price, and commission is the normal % of the agreed fare.
import type { FareOption, Ride, RideRequest } from '../types';

export const STEP = 10;

export type OfferRange = { min: number; max: number; picks: number[] };

/** The range the server allows for a vehicle option (null = feature off / old server: show nothing). */
export function offerRange(o: Pick<FareOption, 'fare' | 'offerMin' | 'offerMax' | 'offerPicks'> | null | undefined): OfferRange | null {
  if (!o || !Number.isFinite(o.offerMin) || !Number.isFinite(o.offerMax) || (o.offerMin as number) > (o.offerMax as number)) return null;
  const min = o.offerMin as number, max = o.offerMax as number;
  const picks = (o.offerPicks && o.offerPicks.length ? o.offerPicks : [o.fare]).filter(x => x >= min && x <= max);
  return { min, max, picks: picks.length ? picks : [Math.min(max, Math.max(min, o.fare))] };
}

/** Round to Rs 10 and keep inside the range. */
export const clampOffer = (v: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round((Number(v) || 0) / STEP) * STEP));

/** [-] / [+] buttons: one Rs 10 step. */
export const stepOffer = (cur: number, dir: 1 | -1, min: number, max: number) => clampOffer(cur + dir * STEP, min, max);

/** % of the normal fare. */
export const offerPct = (amount: number, base: number) => (base > 0 ? Math.round((amount / base) * 100) : 100);

export type OfferHint = { key: 'of.hintLow' | 'of.hintFair' | 'of.hintNormal' | 'of.hintHigh'; tone: 'low' | 'fair' | 'normal' | 'high' };
/** How likely a captain is to take it, in plain words (below ~90% captains often say no). */
export function offerHint(amount: number, base: number): OfferHint {
  const p = offerPct(amount, base);
  if (p < 90) return { key: 'of.hintLow', tone: 'low' };
  if (p < 100) return { key: 'of.hintFair', tone: 'fair' };
  if (p === 100) return { key: 'of.hintNormal', tone: 'normal' };
  return { key: 'of.hintHigh', tone: 'high' };
}

/** What the booking call sends: only a price that differs from the normal fare is an offer (else a normal booking). */
export function offerToSend(amount: number | null | undefined, normal: number | undefined, range: OfferRange | null): number | undefined {
  if (amount == null || !range || !normal) return undefined;
  const a = clampOffer(amount, range.min, range.max);
  return a === normal ? undefined : a;
}

/** A booking refused because of the offer (400 with the allowed range). */
export function offerRangeError(err: unknown): { min: number; max: number } | null {
  const d = (err as { status?: number; data?: any } | null) || null;
  if (!d || d.status !== 400 || !d.data || !d.data.offerRange) return null;
  const r = d.data.offerRange;
  return Number.isFinite(r.min) && Number.isFinite(r.max) ? { min: r.min, max: r.max } : null;
}

/** Rider chose their own price (not the normal fare). */
export const isCustomOffer = (r: Pick<Ride, 'offer'> | null | undefined) => !!(r && r.offer && r.offer.baseFare != null && r.offer.amount !== r.offer.baseFare);

/** Rider, while searching: captains' counters, cheapest first (server already sorts; kept here for safety). */
export const counterList = (r: Pick<Ride, 'offer' | 'status'> | null | undefined) =>
  r && r.status === 'searching' && r.offer && r.offer.counters ? [...r.offer.counters].sort((a, b) => a.amount - b.amount) : [];

/** Rider: quick "raise my offer" buttons, +Rs 10 / 20 / 50 inside the range. */
export function raisePicks(r: Pick<Ride, 'fareFull' | 'fare' | 'offer'> | null | undefined): number[] {
  if (!r || !r.offer || r.offer.max == null) return [];
  const cur = r.fareFull ?? r.fare;
  return [10, 20, 50].map(d => cur + d).filter(x => x <= (r.offer!.max as number));
}

/** Captain: counter quick picks (server gives them), sorted + de-duplicated. */
export const counterPicks = (o: RideRequest['offer'] | undefined) => (o && o.picks ? [...new Set(o.picks)].sort((a, b) => a - b) : []);

/** Captain request: rider named a price different from the normal fare. */
export const isRiderOffer = (r: Pick<RideRequest, 'offer'> | null | undefined) => !!(r && r.offer && r.offer.baseFare != null && r.offer.amount !== r.offer.baseFare);
/** Captain: signed difference to the normal fare, e.g. "-Rs 110" / "+Rs 60". */
export const offerDiff = (o: { amount: number; baseFare: number }) => o.amount - o.baseFare;
