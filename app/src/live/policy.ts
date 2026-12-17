// Live-data rules (pure, no React Native imports, so they run in plain `node --test`).
// How often a screen re-asks the server, and a tiny invalidation bus so a change on one screen
// (ride booked, trip completed, payment sent) makes every other screen reload at once.
//
// Server load (Vercel free tier): nothing polls while the app is in the background; idle lists poll slowly
// and only while their tab is on screen; the 2-3 s polls run only while a ride is actually in progress.

export type LiveKind =
  | 'rideActive'      // rider: a ride is searching / accepted / arriving / on trip
  | 'rideIdle'        // rider: no ride (light check, e.g. a ride booked from another phone)
  | 'captainCurrent'  // captain: driving a ride right now
  | 'captainOnline'   // captain: online, waiting for requests
  | 'captainOffline'  // captain: offline
  | 'list'            // history, earnings, commission, profile
  | 'nearby';         // rider home map: nearby captains (only while the Ride tab is on screen)

export type LiveState = { appActive: boolean; focused: boolean };

export const LIVE_MS = {
  rideActive: 2500, rideActiveHidden: 6000,
  rideIdle: 30000,
  captainCurrent: 2500, captainCurrentHidden: 6000,
  captainOnline: 3000, captainOnlineHidden: 8000,
  list: 30000,
  nearby: 15000,
} as const;

/** Poll interval in ms, or null = don't poll (still refetches on focus / foreground / invalidation). */
export function pollInterval(kind: LiveKind, s: LiveState): number | null {
  if (!s.appActive) return null; // backgrounded: zero requests (push alerts cover this time)
  switch (kind) {
    case 'rideActive': return s.focused ? LIVE_MS.rideActive : LIVE_MS.rideActiveHidden;
    case 'captainCurrent': return s.focused ? LIVE_MS.captainCurrent : LIVE_MS.captainCurrentHidden;
    case 'captainOnline': return s.focused ? LIVE_MS.captainOnline : LIVE_MS.captainOnlineHidden;
    case 'rideIdle': return s.focused ? LIVE_MS.rideIdle : null;
    case 'list': return s.focused ? LIVE_MS.list : null;
    case 'nearby': return s.focused ? LIVE_MS.nearby : null;
    case 'captainOffline': return null;
  }
}

/** Refetch when a screen comes back into view, unless it fetched very recently (avoids double loads on fast tab taps). */
export const FOCUS_MIN_GAP_MS = 1500;
export function shouldRefetchOnFocus(lastFetchAt: number, now: number, minGap = FOCUS_MIN_GAP_MS): boolean {
  return now - lastFetchAt >= minGap;
}

// What a change invalidates. Screens subscribe to the keys they show.
export type LiveKey = 'ride' | 'requests' | 'history' | 'earnings' | 'commission' | 'me' | 'chat' | 'rewards';
export const ALL_KEYS: LiveKey[] = ['ride', 'requests', 'history', 'earnings', 'commission', 'me', 'chat', 'rewards'];

export function createBus() {
  const subs = new Map<LiveKey, Set<() => void>>();
  return {
    subscribe(keys: LiveKey[], fn: () => void): () => void {
      keys.forEach(k => { if (!subs.has(k)) subs.set(k, new Set()); subs.get(k)!.add(fn); });
      return () => keys.forEach(k => subs.get(k)?.delete(fn));
    },
    /** Each subscriber runs once even if it listens to several of the keys. */
    invalidate(...keys: LiveKey[]) {
      const run = new Set<() => void>();
      (keys.length ? keys : ALL_KEYS).forEach(k => subs.get(k)?.forEach(f => run.add(f)));
      run.forEach(f => { try { f(); } catch { /* a screen's refetch must never break another's */ } });
      return run.size;
    },
    count: () => Array.from(subs.values()).reduce((n, s) => n + s.size, 0),
  };
}
export const liveBus = createBus();

/** Push alert kind -> what to reload (works for alerts received in the foreground and tapped ones). */
export function keysForPush(kind: unknown): LiveKey[] {
  switch (kind) {
    case 'rideRequest': return ['requests'];
    case 'rideAccepted': case 'rideArriving': case 'rideStarted': case 'rideRequeued': return ['ride'];
    case 'rideCompleted': return ['ride', 'history'];
    // OTA 2026-12-17: waiting / "5 more min" / ride code / search auto-cancel
    case 'rideArrivingWait': case 'waitMoreYes': case 'waitMoreNo': return ['ride'];
    case 'rideExpired': return ['ride', 'history'];
    case 'waitMoreAsk': return ['requests'];
    // v2.3 P5 rewards
    case 'rewardUsed': return ['ride', 'history', 'rewards'];
    case 'bonusEarned': return ['earnings', 'commission', 'rewards'];
    case 'rideCancelledByRider': return ['requests', 'history'];
    case 'paymentReceived': case 'paymentApproved': case 'paymentRejected': return ['ride', 'history'];
    case 'riderPaidOnline': return ['requests', 'earnings', 'commission'];
    // v2.3 P4: a chat message / call refreshes the ride (unread badge, ringing call) and an open chat at once
    case 'chatMessage': case 'missedCall': return ['ride', 'requests', 'chat', 'history'];
    case 'incomingCall': return ['ride', 'requests', 'chat'];
    case 'commissionApproved': case 'commissionRejected': case 'overdueWarn': case 'overdueBlocked': case 'payoutSent': return ['earnings', 'commission', 'requests'];
    default: return ALL_KEYS;
  }
}

/**
 * Optimistic update helper: apply `next` now, run `commit`; on failure put `prev` back and rethrow.
 * Returns the server's answer.
 */
export async function optimistic<T, R>(prev: T, next: T, set: (v: T) => void, commit: () => Promise<R>): Promise<R> {
  set(next);
  try { return await commit(); } catch (e) { set(prev); throw e; }
}
