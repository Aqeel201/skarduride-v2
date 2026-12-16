// Map self-healing rules (captain blank-map fix, 2026-12-16). Pure, no React Native imports, so it runs in `node --test`.
//
// The map is a MapLibre (WebGL) page inside a WebView. On Android the WebView can lose its picture without the app
// noticing: the GPU context is dropped while the app is in the background (e.g. the captain opened Google Maps), the
// WebView's renderer process is killed for memory, or the page reloads by itself. The old code only listened for one
// "ready" message per WebView, so after any of these the map stayed a blank grey page (no tiles, no pins) for the rest
// of the ride. The page now reports boot / ready / fatal / health, and the screen reloads the WebView when needed.

export const MAP_HEALTH = {
  bootTimeoutMs: 20000,  // no "ready" this long after (re)mount -> reload (CDN / style fetch stalled)
  pingEveryMs: 15000,    // health check while the map is on screen
  resumePingMs: 1500,    // ...and shortly after the app comes back to the foreground
  pingTimeoutMs: 6000,   // no answer to a health check -> the WebView's page is dead -> reload
  maxAutoReloads: 6,     // then show "couldn't load the map" with a retry button
};

/** Wait before the n-th automatic reload (0-based): 0.8 s, 1.6 s, 3.2 s ... capped at 20 s. */
export function reloadDelayMs(attempt: number): number {
  return Math.min(20000, Math.round(800 * 2 ** Math.max(0, attempt)));
}

export type MapMsg = { type?: string; ok?: boolean; reason?: string; [k: string]: unknown };
export type MapAction = 'booted' | 'ready' | 'reload' | 'healthy' | 'none';

/** What the screen does with a message from the map page. */
export function mapMsgAction(m: MapMsg | null | undefined): MapAction {
  if (!m || typeof m.type !== 'string') return 'none';
  switch (m.type) {
    case 'boot': return 'booted';      // page (re)started: whatever was drawn before is gone, state must be sent again
    case 'ready': return 'ready';
    case 'fatal': return 'reload';     // WebGL could not start / was lost for good, MapLibre script missing
    case 'health': return m.ok ? 'healthy' : 'reload';
    default: return 'none';
  }
}

/** A health check sent at `sentAt` that has not been answered by `now` means the page is gone. */
export function pingTimedOut(sentAt: number | null, now: number, timeoutMs = MAP_HEALTH.pingTimeoutMs): boolean {
  return sentAt != null && now - sentAt >= timeoutMs;
}
