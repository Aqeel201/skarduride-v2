// 24 Dec 2026 "Share trip + safety check-in": pure helpers (no React Native imports, run in plain `node --test`).
// Server: backend/src/share.js. Rider (2.3.12+): shares a private link, answers "Are you OK?". Captain (1.1.13+): sees the trip is shared.
import type { Ride } from '../types';

const LIVE = ['searching', 'accepted', 'arriving', 'ontrip'];
export type CheckInReason = 'stopped' | 'overrun';

/** Can the rider share this trip? Only when the server offers it (new server + feature on) and the ride is still running. */
export const canShare = (r?: Pick<Ride, 'status' | 'share'> | null): boolean => !!r && !!r.share && r.share.available === true && LIVE.includes(r.status);
/** Is the link live right now? */
export const isShared = (r?: Pick<Ride, 'share'> | null): boolean => !!r && !!r.share && r.share.active === true;
/** The text the rider sends to family. Link last, so chat apps preview it. */
export function shareMessage(url: string, labels: { intro: string }): string {
  return `${labels.intro}\n${url}`;
}
/** "I need help" is possible once a captain is on the way or the trip runs. */
export const canAskHelp = (r?: Pick<Ride, 'status'> | null): boolean => !!r && ['accepted', 'arriving', 'ontrip'].includes(r.status);
/** A check-in question is waiting for the rider's answer. */
export const checkInPending = (r?: Pick<Ride, 'status' | 'checkIn'> | null): boolean => !!r && r.status === 'ontrip' && !!r.checkIn && r.checkIn.pending === true;
/** String key for why the rider is asked. */
export const checkInReasonKey = (reason?: string): 'sh.askStopped' | 'sh.askLate' => (reason === 'overrun' ? 'sh.askLate' : 'sh.askStopped');
/** Seconds until the server turns an unanswered check-in into a support alert (never negative). */
export function secondsToAlert(ci: { askedAt?: string; escalateMin?: number } | undefined, now = Date.now()): number | null {
  if (!ci || !ci.askedAt || !Number.isFinite(ci.escalateMin)) return null;
  const t = Date.parse(ci.askedAt);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.round((t + (ci.escalateMin as number) * 60000 - now) / 1000));
}
/** Captain: the one safety line to show on the trip screen (null = nothing). */
export function captainSafetyLine(r?: Pick<Ride, 'status' | 'share' | 'checkIn'> | null): 'sh.capCheckIn' | 'sh.capShared' | null {
  if (!r) return null;
  if (r.status === 'ontrip' && r.checkIn && r.checkIn.pending === true) return 'sh.capCheckIn';
  if (r.share && r.share.active === true && LIVE.includes(r.status)) return 'sh.capShared';
  return null;
}
