// v2.3 P5 rewards: pure helpers (no React Native imports, so they run in plain `node --test`).
// Rider welcome offer (Rs 150 off the first 3 rides) and captain challenge (weekly ride tiers -> bonus).
import type { CaptainChallenge, CaptainOffer, FareOption, Ride, WelcomeStatus } from '../types';

/** Price to show: `now` big, `was` struck through (null = no discount). */
export function optionPrice(o: Pick<FareOption, 'fare' | 'discount' | 'payable'> | undefined | null): { now: number; was: number | null } | null {
  if (!o) return null;
  return o.discount && o.discount > 0 ? { now: o.payable ?? Math.max(0, o.fare - o.discount), was: o.fare } : { now: o.fare, was: null };
}
/** `ride.fare` is already what the rider pays (server v2.3 P5); fareFull is the fare before the discount. */
export function ridePrice(r: Pick<Ride, 'fare' | 'fareFull' | 'discount'>): { now: number; was: number | null } {
  return r.discount && r.discount > 0 ? { now: r.fare, was: r.fareFull ?? r.fare + r.discount } : { now: r.fare, was: null };
}
/** Captain view of a discounted ride: collect `collect` from the rider, earn the full `earn`, SkarduRide adds `topUp`. */
export function captainMoney(r: Pick<Ride, 'fare' | 'fareFull' | 'discount'>): { collect: number; earn: number; topUp: number } {
  const topUp = r.discount && r.discount > 0 ? r.discount : 0;
  return { collect: r.fare, earn: r.fareFull ?? r.fare + topUp, topUp };
}

/** One dot per welcome ride: used ones filled, the next one highlighted. */
export function welcomeDots(used: number, total: number): ('used' | 'next' | 'left')[] {
  return Array.from({ length: Math.max(0, Math.min(10, total)) }, (_, i) => (i < used ? 'used' : i === used ? 'next' : 'left'));
}
/** Show the home banner only while the offer still has rides left. */
export const showWelcome = (w: WelcomeStatus | null | undefined) => !!(w && w.active && w.left > 0 && w.amount > 0);

/** Whole-challenge progress bar: fill 0..1 against the last tier, and where each tier sits on it. */
export function challengeBar(ch: Pick<CaptainChallenge, 'count' | 'tiers'>): { fill: number; marks: { at: number; rides: number; bonus: number; reached: boolean }[] } {
  const max = ch.tiers.length ? Math.max(...ch.tiers.map(t => t.rides)) : 1;
  return {
    fill: Math.max(0, Math.min(1, ch.count / max)),
    marks: ch.tiers.map(t => ({ at: t.rides / max, rides: t.rides, bonus: t.bonus, reached: ch.count >= t.rides })),
  };
}
/** Whole days left in the window (rounded up), for "3 days left". */
export function daysLeft(to: string | Date, now = Date.now()): number | null {
  const t = new Date(to).getTime();
  if (!Number.isFinite(t)) return null; // unparseable date: hide the countdown rather than show "NaN days"
  return Math.max(0, Math.ceil((t - now) / 864e5));
}
/** Days left in THIS captain's own cycle (19 Dec 2026 fix: the server sends each captain's own window, so a new
 *  captain sees the full 7 days). Counts from the end time (`endsAt`, or `to` from older servers) so it stays right
 *  while the screen is open; the server's `daysLeft` is only a fallback when the end time is missing. */
export function challengeDaysLeft(ch: Pick<CaptainChallenge, 'to'> & { endsAt?: string; daysLeft?: number }, now = Date.now()): number | null {
  const d = daysLeft(ch.endsAt ?? ch.to, now);
  if (d != null) return d;
  return typeof ch.daysLeft === 'number' && Number.isFinite(ch.daysLeft) ? Math.max(0, ch.daysLeft) : null;
}
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Fri 25 Dec" in Pakistan time (cycles start at 00:00 PKT), no Intl needed. null when unparseable. */
export function challengeEndLabel(to: string | Date | undefined | null): string | null {
  const t = to == null ? NaN : new Date(to).getTime();
  if (!Number.isFinite(t)) return null;
  const pk = new Date(t + 5 * 3600e3);
  return `${WD[pk.getUTCDay()]} ${pk.getUTCDate()} ${MO[pk.getUTCMonth()]}`;
}
/** Message key + params for the challenge card headline (playful, changes as the captain gets closer). */
export function challengeHeadline(ch: Pick<CaptainChallenge, 'count' | 'next' | 'done' | 'earned'>): { key: 'rw.c.start' | 'rw.c.close' | 'rw.c.left' | 'rw.c.done'; n?: number; bonus?: number } {
  if (ch.done || !ch.next) return { key: 'rw.c.done', bonus: ch.earned };
  if (ch.count === 0) return { key: 'rw.c.start', n: ch.next.rides, bonus: ch.next.bonus };
  if (ch.next.left <= 2) return { key: 'rw.c.close', n: ch.next.left, bonus: ch.next.bonus };
  return { key: 'rw.c.left', n: ch.next.left, bonus: ch.next.bonus };
}

// ---------------- 19 Dec 2026: several captain offers at once ----------------
/** Offers in the order the captain sees them: new-captain welcome first, then shortest (daily) to longest. */
export function sortOffers(list: CaptainOffer[] | null | undefined): CaptainOffer[] {
  return [...(list ?? [])].sort((a, b) => Number(b.oneTime) - Number(a.oneTime) || a.days - b.days || a.name.localeCompare(b.name));
}
/** Name in the app's language (Roman Urdu name when set). */
export const offerName = (o: { name?: string; nameUr?: string; offerName?: string; offerNameUr?: string }, lang: string) =>
  (lang === 'ur' ? o.nameUr || o.offerNameUr : '') || o.name || o.offerName || '';
/** Time left in this round, from its end time (stays right while the screen is open): minutes / hours under a day. */
export function offerTimeLeft(o: Pick<CaptainOffer, 'endsAt' | 'to'> & { msLeft?: number }, now = Date.now()): { unit: 'min' | 'h' | 'd'; n: number } | null {
  const end = new Date(o.endsAt ?? o.to).getTime();
  const ms = Number.isFinite(end) ? end - now : typeof o.msLeft === 'number' ? o.msLeft : NaN;
  if (!Number.isFinite(ms)) return null;
  const left = Math.max(0, ms);
  if (left < 3600e3) return { unit: 'min', n: Math.max(1, Math.ceil(left / 60e3)) };
  if (left < 864e5) return { unit: 'h', n: Math.ceil(left / 3600e3) };
  return { unit: 'd', n: Math.ceil(left / 864e5) };
}
/** What happens when the round ends: next round (date or "midnight"), or one-time end date. */
export function offerNextLine(o: Pick<CaptainOffer, 'oneTime' | 'days' | 'nextStartsAt' | 'endsAt' | 'to'>): { key: 'rw.o.nextAt' | 'rw.o.nextTonight' | 'rw.o.oneTime'; date?: string } | null {
  if (o.oneTime) { const d = challengeEndLabel(o.endsAt ?? o.to); return d ? { key: 'rw.o.oneTime', date: d } : null; }
  if (o.days === 1) return { key: 'rw.o.nextTonight' };
  const d = challengeEndLabel(o.nextStartsAt ?? o.endsAt ?? o.to);
  return d ? { key: 'rw.o.nextAt', date: d } : null;
}
const hh = (h: number) => `${((h + 11) % 12) + 1}${h < 12 ? 'am' : 'pm'}`;
/** "5pm–9pm" for an offer's peak hours (PKT). */
export const peakLabel = (h: { from: number; to: number } | null | undefined) => (h ? { from: hh(h.from), to: hh(h.to) } : null);
/** Celebration text for the bonuses one ride unlocked (one offer: its name; several: how many). */
export function bonusCelebration(list: { amount: number; tier: number; offerName?: string; offerNameUr?: string }[], lang: string):
  { total: number; key: 'rw.cel.bonusSub' | 'rw.cel.bonusSubOffer' | 'rw.cel.bonusSubMany'; params: Record<string, string | number> } | null {
  if (!list.length) return null;
  const total = list.reduce((s, b) => s + b.amount, 0);
  if (list.length > 1) return { total, key: 'rw.cel.bonusSubMany', params: { count: list.length } };
  const b = list[0], name = offerName(b, lang);
  return name ? { total, key: 'rw.cel.bonusSubOffer', params: { name, n: b.tier } } : { total, key: 'rw.cel.bonusSub', params: { n: b.tier } };
}

/** Celebrate each ride / bonus only once, even if the screen re-renders or polls bring the same ride back. */
export function onceTracker(limit = 50) {
  const seen: string[] = [];
  return (id: string | null | undefined): boolean => {
    if (!id || seen.includes(id)) return false;
    seen.push(id); if (seen.length > limit) seen.shift();
    return true;
  };
}

/** Deterministic confetti layout (same seed = same pieces), so it is testable and never janky on re-render. */
export const CONFETTI_COLORS = ['#F5A524', '#2BB594', '#E5484D', '#3E63DD', '#F76B15', '#8E4EC6', '#FFD60A'];
export function confettiPieces(n: number, seed = 7): { x: number; delay: number; drift: number; spin: number; size: number; color: string; round: boolean }[] {
  let s = seed >>> 0 || 1;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  return Array.from({ length: n }, (_, i) => ({
    x: rnd(), delay: Math.round(rnd() * 600), drift: (rnd() - 0.5) * 120, spin: 180 + Math.round(rnd() * 540),
    size: 6 + Math.round(rnd() * 6), color: CONFETTI_COLORS[i % CONFETTI_COLORS.length], round: rnd() > 0.6,
  }));
}
