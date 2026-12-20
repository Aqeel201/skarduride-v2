// 21 Dec 2026 "Scheduled rides" - pure helpers (no React Native imports, so they run in plain `node --test`).
// Server: backend/src/scheduled.js. The rider books a trip for later (30 min to 7 days ahead by default, set by the admin);
// the fare is the normal fare quoted at booking; captains are alerted shortly before pickup and it becomes a normal ride.
import type { Estimate, RideRequest, ScheduledRide } from '../types';

export const STEP_MIN = 15;
const MIN = 60 * 1000;
export type ScheduleWindow = { minLeadMin: number; maxDays: number; dispatchLeadMin: number };

/** The window the server allows (null = feature off / old server: show nothing). */
export const scheduleWindow = (e: Pick<Estimate, 'schedule'> | null | undefined): ScheduleWindow | null =>
  e && e.schedule && e.schedule.enabled && Number.isFinite(e.schedule.minLeadMin) && Number.isFinite(e.schedule.maxDays)
    ? { minLeadMin: e.schedule.minLeadMin, maxDays: e.schedule.maxDays, dispatchLeadMin: e.schedule.dispatchLeadMin } : null;

const roundUp = (ms: number) => Math.ceil(ms / (STEP_MIN * MIN)) * STEP_MIN * MIN;
const roundDown = (ms: number) => Math.floor(ms / (STEP_MIN * MIN)) * STEP_MIN * MIN;

/** Earliest and latest pickup time the rider can choose (15-minute steps). */
export function whenBounds(now: number, w: ScheduleWindow) {
  return { min: roundUp(now + w.minLeadMin * MIN + MIN), max: roundDown(now + w.maxDays * 24 * 60 * MIN - MIN) };
}
/** Where the picker starts: one hour ahead, but never before the earliest allowed time. */
export const defaultWhen = (now: number, w: ScheduleWindow) => Math.max(whenBounds(now, w).min, roundUp(now + 60 * MIN));
/** Keep a chosen time inside the window, on a 15-minute step. */
export function clampWhen(ms: number, now: number, w: ScheduleWindow) {
  const b = whenBounds(now, w);
  return Math.min(b.max, Math.max(b.min, roundUp(ms)));
}
/** [-15m] [+15m] [-1h] [+1h] buttons. */
export const stepWhen = (cur: number, deltaMin: number, now: number, w: ScheduleWindow) => clampWhen(cur + deltaMin * MIN, now, w);

const startOfDay = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** Day chips: today, tomorrow, then dates, as many as the window allows (max 8). Each carries the day start (local midnight). */
export function dayOptions(now: number, w: ScheduleWindow) {
  const b = whenBounds(now, w), out: { day: number; offset: number }[] = [];
  for (let i = 0; i < Math.min(8, w.maxDays + 1); i++) {
    const d = new Date(startOfDay(now)); d.setDate(d.getDate() + i);
    const day = d.getTime();
    if (day + 24 * 60 * MIN <= b.min || day > b.max) continue; // no allowed time that day
    out.push({ day, offset: i });
  }
  return out;
}
/** Move the chosen time to another day, keeping the time of day, then keep it inside the window. */
export function setDay(cur: number, day: number, now: number, w: ScheduleWindow) {
  const c = new Date(cur), d = new Date(day);
  d.setHours(c.getHours(), c.getMinutes(), 0, 0);
  return clampWhen(d.getTime(), now, w);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** "9:30 am" */
export function timeLabel(ms: number) {
  const d = new Date(ms), h = d.getHours(), m = d.getMinutes();
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}
/** "Tue 22 Dec" */
export const dateLabel = (ms: number) => { const d = new Date(ms); return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; };
/** 0 = today, 1 = tomorrow, n = days from today (local). */
export const dayOffset = (ms: number, now: number) => Math.round((startOfDay(ms) - startOfDay(now)) / (24 * 60 * MIN));
/** Short line for lists: "Today, 9:30 am" / "Tomorrow, 9:30 am" / "Tue 22 Dec, 9:30 am". */
export function whenText(ms: number, now: number, words: { today: string; tomorrow: string } = { today: 'Today', tomorrow: 'Tomorrow' }) {
  const o = dayOffset(ms, now);
  return `${o === 0 ? words.today : o === 1 ? words.tomorrow : dateLabel(ms)}, ${timeLabel(ms)}`;
}

/** The booking error the server sent (with a code the app can explain), or null. */
export function scheduleError(err: unknown): { code?: string; message: string } | null {
  const d = (err as { status?: number; data?: any; message?: string } | null) || null;
  if (!d || d.status !== 400 || !d.data || typeof d.data.error !== 'string') return null;
  return { code: d.data.code, message: d.data.error };
}

/** What the booking call sends. */
export const bookingBody = (when: number) => ({ when: new Date(when).toISOString() });

/** Upcoming bookings (not yet started) first; started ones (their ride is live) are shown on the ride screen instead. */
export const upcoming = (list: ScheduledRide[] | null | undefined) =>
  (list || []).filter(b => b.status === 'scheduled').sort((a, b) => new Date(a.when).getTime() - new Date(b.when).getTime());

/** Minutes until captains are alerted (<= 0: starting now). */
export const alertInMin = (b: Pick<ScheduledRide, 'dispatchAt'>, now: number) => Math.max(0, Math.round((new Date(b.dispatchAt).getTime() - now) / MIN));

/** Captain: a request that was booked for a set time ("Pickup at 9:30 am"). */
export const requestWhen = (r: Pick<RideRequest, 'scheduledFor'> | null | undefined) => (r && r.scheduledFor ? new Date(r.scheduledFor).getTime() : null);
