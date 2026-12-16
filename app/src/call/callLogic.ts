// In-app voice call: state rules (pure, unit-tested). The WebRTC part is in callEngine.ts.
import type { ChatRole } from '../types';

export type CallPhase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'active' | 'ended';
export type CallEnd = 'ended' | 'declined' | 'noAnswer' | 'missed' | 'cancelled' | 'failed' | 'busy' | 'micDenied' | 'error';
export type ServerCallStatus = 'ringing' | 'accepted' | 'ended' | 'declined' | 'missed' | 'cancelled' | 'failed';

export const RING_TIMEOUT_MS = 40000;       // server marks it missed after this
export const ICE_GATHER_MS = 2500;          // wait this long for candidates before sending the offer / answer
export const CONNECT_TIMEOUT_MS = 25000;    // answered but no audio path after this = failed (strict network, no TURN)
export const DISCONNECT_GRACE_MS = 8000;    // 'disconnected' (tunnel, lift) may recover; then it's failed
export const ENDED_SCREEN_MS = 1800;        // "Call ended" stays on screen this long

/** How often to ask the server about the call. */
export function callPollMs(phase: CallPhase): number | null {
  switch (phase) {
    case 'outgoing': case 'connecting': return 800;   // waiting for the answer / ICE: fast
    case 'incoming': return 1500;                     // to notice the caller hanging up
    case 'active': return 3000;                       // keep-alive + hang-up detection
    default: return null;
  }
}

/** A finished server status as the reason this phone shows. */
export function endReason(status: ServerCallStatus, mine: boolean): CallEnd | null {
  switch (status) {
    case 'ended': return 'ended';
    case 'declined': return 'declined';
    case 'failed': return 'failed';
    case 'missed': return mine ? 'noAnswer' : 'missed';
    case 'cancelled': return mine ? 'cancelled' : 'missed';
    default: return null;
  }
}

/** Should the incoming-call screen open for this ride's live call? */
export function isIncoming(call: { id: string; from: ChatRole; status: string; at?: string } | undefined | null, me: ChatRole, handled: Set<string>, now = Date.now()): boolean {
  if (!call || call.status !== 'ringing' || call.from === me || handled.has(call.id)) return false;
  if (call.at && now - Date.parse(call.at) > RING_TIMEOUT_MS) return false;
  return true;
}

/** Strings key for the status line under the name. */
export function statusKey(phase: CallPhase, end: CallEnd | null, ringing: boolean): string {
  if (phase === 'outgoing') return ringing ? 'call.ringing' : 'call.calling';
  if (phase === 'incoming') return 'call.incoming';
  if (phase === 'connecting') return 'call.connecting';
  if (phase === 'ended') return end ? `call.end.${end}` : 'call.end.ended';
  return 'call.active';
}

/** Collects ICE candidates and sends them in small batches (one request per ~300 ms, not one per candidate). */
export function createIceBatcher(send: (list: object[]) => Promise<unknown>, delayMs = 300) {
  let queue: object[] = []; let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => { timer = null; const list = queue; queue = []; if (list.length) send(list).catch(() => {}); };
  return {
    add(c: object) { queue.push(c); if (!timer) timer = setTimeout(flush, delayMs); },
    flush() { if (timer) clearTimeout(timer); flush(); },
    stop() { if (timer) clearTimeout(timer); timer = null; queue = []; },
    size: () => queue.length,
  };
}
