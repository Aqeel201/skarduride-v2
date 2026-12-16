// In-ride chat + call helpers (pure, no React Native imports, so `node --test` runs them).
import type { ChatMessage, ChatRole } from '../types';

export const CHAT_POLL_MS = 1500;          // chat screen open: new messages, ticks, typing
export const CHAT_POLL_HIDDEN_MS = 6000;   // chat open but app moving between screens
export const TYPING_PING_MS = 3000;        // one "typing" ping per 3 s while the user types
export const TEXT_MAX = 1000;
export const DOC_MAX_BYTES = 5 * 1024 * 1024;
export const CHAT_PHOTO_MAX_BYTES = 600 * 1024; // server allows 1 MB; the app aims well below
export const DOC_TYPES = [
  'application/pdf', 'text/plain', 'image/jpeg', 'image/png', 'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

export type Tick = 'pending' | 'failed' | 'sent' | 'delivered' | 'seen';
/** WhatsApp-style ticks for my message from the other side's delivered / seen times. */
export function tickFor(m: Pick<ChatMessage, 'mine' | 'createdAt' | 'pending' | 'failed'>, peer: { deliveredUpTo?: string | null; seenUpTo?: string | null }): Tick | null {
  if (!m.mine) return null;
  if (m.failed) return 'failed';
  if (m.pending) return 'pending';
  const t = Date.parse(m.createdAt);
  if (peer.seenUpTo && Date.parse(peer.seenUpTo) >= t) return 'seen';
  if (peer.deliveredUpTo && Date.parse(peer.deliveredUpTo) >= t) return 'delivered';
  return 'sent';
}

/**
 * Merges server messages into the list: dedupes by id and replaces my optimistic copy (same clientId),
 * keeps pending / failed local ones, sorts by time.
 */
export function mergeMessages(list: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  if (!incoming.length) return list;
  const byId = new Map(list.map(m => [m.id, m]));
  for (const m of incoming) {
    if (m.clientId) {
      const local = list.find(x => x.clientId === m.clientId && x.id !== m.id);
      if (local) byId.delete(local.id);
    }
    byId.set(m.id, { ...byId.get(m.id), ...m, pending: false, failed: false, localUri: byId.get(m.id)?.localUri });
  }
  return Array.from(byId.values()).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.pending ? 1 : 0) - (b.pending ? 1 : 0));
}
/** The newest confirmed message time: the next poll asks only for messages after it. */
export function lastServerTime(list: ChatMessage[]): string | undefined {
  let best: string | undefined;
  for (const m of list) if (!m.pending && !m.failed && !m.id.startsWith('local-') && (!best || Date.parse(m.createdAt) > Date.parse(best))) best = m.createdAt;
  return best;
}

let seq = 0;
export const newClientId = (now = Date.now()) => `${now.toString(36)}-${(seq++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** Items for the list: day separators between days. */
export type ChatItem = { kind: 'day'; key: string; label: string } | { kind: 'msg'; key: string; msg: ChatMessage; first: boolean; last: boolean };
export function withDays(list: ChatMessage[], labels: { today: string; yesterday: string }, now = Date.now(), tzOffsetMin = -300): ChatItem[] {
  const out: ChatItem[] = [];
  const dayKey = (iso: string | number) => { const d = new Date(new Date(iso).getTime() - tzOffsetMin * 60000); return d.toISOString().slice(0, 10); };
  const today = dayKey(now), yesterday = dayKey(now - 864e5);
  let prevDay = '';
  list.forEach((m, i) => {
    const day = dayKey(m.createdAt);
    if (day !== prevDay) {
      const [y, mo, d] = day.split('-').map(Number);
      const label = day === today ? labels.today : day === yesterday ? labels.yesterday : `${d} ${MONTHS[mo - 1]} ${y}`;
      out.push({ kind: 'day', key: 'day-' + day, label });
      prevDay = day;
    }
    const prev = list[i - 1], next = list[i + 1];
    const group = (a?: ChatMessage, b?: ChatMessage) => !!a && !!b && a.from === b.from && dayKey(a.createdAt) === dayKey(b.createdAt) && Math.abs(Date.parse(a.createdAt) - Date.parse(b.createdAt)) < 3 * 60000;
    out.push({ kind: 'msg', key: m.id, msg: m, first: !group(prev, m), last: !group(m, next) });
  });
  return out;
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "3:41 PM" in Pakistan time (the app's market), independent of the phone's locale quirks. */
export function clock(iso: string, tzOffsetMin = -300): string {
  const d = new Date(new Date(iso).getTime() - tzOffsetMin * 60000);
  let h = d.getUTCHours(); const m = d.getUTCMinutes();
  const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')} ${ap}`;
}
export const fmtDuration = (s: number) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600); const mm = Math.floor((s % 3600) / 60); const ss = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`; };
export function fileSize(bytes?: number): string {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
/** Badge colour + label for a document bubble. */
export function docBadge(contentType?: string, name?: string): { ext: string; color: string } {
  const ext = (String(name || '').split('.').pop() || '').toLowerCase();
  const t = contentType || '';
  if (t === 'application/pdf' || ext === 'pdf') return { ext: 'PDF', color: '#E5484D' };
  if (/wordprocessingml/.test(t) || ext === 'docx' || ext === 'doc') return { ext: 'DOC', color: '#3E63DD' };
  if (/spreadsheetml/.test(t) || ext === 'xlsx' || ext === 'xls') return { ext: 'XLS', color: '#30A46C' };
  if (/^image\//.test(t)) return { ext: 'IMG', color: '#8E4EC6' };
  return { ext: (ext || 'TXT').slice(0, 4).toUpperCase(), color: '#687076' };
}
/** Document types the server accepts (by declared type or extension). */
export function docTypeFor(name: string, declared?: string | null): string | null {
  if (declared && DOC_TYPES.includes(declared)) return declared;
  const ext = (name.split('.').pop() || '').toLowerCase();
  return ({ pdf: 'application/pdf', txt: 'text/plain', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } as Record<string, string>)[ext] ?? null;
}

/** Google Maps link for a shared location (Android opens the Maps app; otherwise the browser). */
export const mapsUrl = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
export const geoUrl = (lat: number, lng: number, name?: string) => `geo:${lat.toFixed(6)},${lng.toFixed(6)}?q=${lat.toFixed(6)},${lng.toFixed(6)}${name ? `(${encodeURIComponent(name)})` : ''}`;

/** Quick replies per side; keys match the server's list. Text comes from the strings table in the app's language. */
export const QUICK_REPLIES: Record<ChatRole, { key: string; label: string }[]> = {
  rider: [{ key: 'here', label: 'q.here' }, { key: 'twoMin', label: 'q.twoMin' }, { key: 'where', label: 'q.where' }, { key: 'coming', label: 'q.coming' }, { key: 'ok', label: 'q.ok' }],
  captain: [{ key: 'here', label: 'q.cHere' }, { key: 'twoMin', label: 'q.cTwoMin' }, { key: 'where', label: 'q.where' }, { key: 'traffic', label: 'q.traffic' }, { key: 'ok', label: 'q.ok' }],
};

/** Unread badge for my side of a ride (rider app = rider, Captain app = captain). */
export function unreadFor(chat: { unread?: { rider: number; captain: number } } | undefined, role: ChatRole): number {
  return (chat?.unread && chat.unread[role]) || 0;
}
/** Badge text: 1..9, then 9+. */
export const badgeText = (n: number) => (n > 9 ? '9+' : String(n));

/** One line for a call event in the chat, from my point of view. */
export function callLabelKey(status: string, mine: boolean): string {
  if (status === 'ended') return 'call.line.ended';
  if (status === 'declined') return mine ? 'call.line.declinedMine' : 'call.line.declined';
  if (status === 'failed') return 'call.line.failed';
  return mine ? 'call.line.noAnswer' : 'call.line.missed';
}
