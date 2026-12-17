// OTA 2026-12-17: waiting charge timer, "5 more min", ride-start code, search auto-cancel. Pure part, unit tested in
// test/waitOtp.test.ts. Mirrors backend/src/rideRules.js waitState(): first `freeMin` minutes free, then `ratePkr` for
// every FULL minute, optional cap `maxPkr` (0 = none). The server decides the real charge when the trip starts.
import type { Ride, RideWaiting } from '../types';

/** ms to add to this phone's clock to get the server's clock (phones are often a few minutes off). */
export function clockOffset(serverTime: string | undefined, receivedAt: number): number {
  const s = serverTime ? Date.parse(serverTime) : NaN;
  return Number.isFinite(s) ? s - receivedAt : 0;
}

export type LiveWait = {
  phase: 'enroute' | 'free' | 'charging' | 'done';
  freeLeftSec: number; waitedSec: number; chargeableMin: number; charge: number;
  /** seconds until the next Rs `ratePkr` is added (charging only) */
  nextInSec: number;
};

/** The waiting state at `now` (server clock), computed on the phone so the timer ticks every second. */
export function liveWait(w: RideWaiting | undefined | null, now: number): LiveWait | null {
  if (!w) return null;
  const arrived = w.arrivedAt ? Date.parse(w.arrivedAt) : NaN;
  if (w.phase === 'enroute' || !Number.isFinite(arrived)) return { phase: w.phase === 'done' ? 'done' : 'enroute', freeLeftSec: w.freeMin * 60, waitedSec: 0, chargeableMin: 0, charge: 0, nextInSec: 0 };
  if (w.phase === 'done') return { phase: 'done', freeLeftSec: 0, waitedSec: w.waitedSec, chargeableMin: w.minutes ?? w.chargeableMin, charge: w.charge, nextInSec: 0 };
  const waitedSec = Math.max(0, Math.floor((now - arrived) / 1000));
  const freeSec = w.freeMin * 60;
  const chargeableMin = Math.max(0, Math.floor((waitedSec - freeSec) / 60));
  let charge = chargeableMin * w.ratePkr;
  if (w.maxPkr > 0) charge = Math.min(charge, w.maxPkr);
  const inFree = waitedSec < freeSec;
  return {
    phase: inFree ? 'free' : 'charging', waitedSec, chargeableMin, charge,
    freeLeftSec: inFree ? freeSec - waitedSec : 0,
    nextInSec: inFree ? 0 : 60 - ((waitedSec - freeSec) % 60),
  };
}

/** 4:05, 12:00, 1:02:03 */
export function mmss(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`;
}

/** Keep only digits, at most 4 (what the captain types). */
export const cleanOtp = (v: string) => String(v || '').replace(/\D/g, '').slice(0, 4);
export const otpReady = (v: string) => cleanOtp(v).length === 4;
/** The code shown big to the rider: "4 8 2 1" */
export const spacedCode = (code: string | undefined) => (code ? code.split('').join(' ') : '');

/** Does starting this trip need the rider's code? (only when the server says so for this ride) */
export const needsStartCode = (r: Pick<Ride, 'status' | 'startOtp'> | null | undefined) =>
  !!(r && (r.status === 'accepted' || r.status === 'arriving') && r.startOtp?.required);

/** Show the rider's code card while the captain is coming / at the pickup. */
export const showRiderCode = (r: Pick<Ride, 'status' | 'startOtp'> | null | undefined) =>
  !!(r && (r.status === 'accepted' || r.status === 'arriving') && r.startOtp?.code);

/** Rider's "Please give me 5 min" button. */
export const canAskMore = (r: Pick<Ride, 'status' | 'waiting'> | null | undefined) =>
  !!(r && (r.status === 'accepted' || r.status === 'arriving') && r.waiting?.canAskMore && r.waiting.extend === 'none');
/** Captain's Yes / No card. */
export const mustAnswerMore = (r: Pick<Ride, 'status' | 'waiting'> | null | undefined) =>
  !!(r && (r.status === 'accepted' || r.status === 'arriving') && r.waiting?.extend === 'pending');
export const extraMinutes = (w: RideWaiting | undefined | null) => (w ? Math.max(0, w.extendedMin - w.baseFreeMin) : 0);

/** Seconds until a searching ride is auto-cancelled (null when not searching / unknown). */
export function searchLeftSec(r: Pick<Ride, 'status' | 'searchExpiresAt'> | null | undefined, now: number): number | null {
  if (!r || r.status !== 'searching' || !r.searchExpiresAt) return null;
  const t = Date.parse(r.searchExpiresAt);
  return Number.isFinite(t) ? Math.max(0, Math.round((t - now) / 1000)) : null;
}

/** Receipt lines: base fare, waiting, discount, total (what the rider pays). Amounts in PKR. */
export type FareLine = { key: 'base' | 'wait' | 'discount' | 'total'; amount: number; minutes?: number };
export function fareLines(r: Pick<Ride, 'fare' | 'fareFull' | 'fareBase' | 'waitCharge' | 'discount' | 'waiting'>): FareLine[] {
  const wait = r.waitCharge && r.waitCharge > 0 ? r.waitCharge : 0;
  if (!wait) return [];
  const full = r.fareFull ?? r.fare + (r.discount || 0);
  const base = r.fareBase ?? full - wait;
  const lines: FareLine[] = [{ key: 'base', amount: base }, { key: 'wait', amount: wait, minutes: r.waiting?.minutes ?? r.waiting?.chargeableMin }];
  if (r.discount && r.discount > 0) lines.push({ key: 'discount', amount: -r.discount });
  lines.push({ key: 'total', amount: r.fare });
  return lines;
}
