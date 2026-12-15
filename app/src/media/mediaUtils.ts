// Pure helpers for photos and uploads (no React Native imports, so node --test can run them).

/** "Aqeel Ahmed" -> "AA", "zainab" -> "Z", "" -> "?" */
export function initials(name?: string | null): string {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0][0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? '' : '';
  return (first + last).toUpperCase();
}

// Calm, readable colours for initials avatars; white text passes contrast on all of them in light + dark.
export const AVATAR_COLORS = ['#0E7C66', '#3E63DD', '#8E4EC6', '#D6409F', '#E5484D', '#C2410C', '#0D74CE', '#2F7D4F', '#6E56CF', '#AD5700'];
/** Same name -> same colour, every time, on every phone. */
export function avatarColor(seed?: string | null): string {
  const s = String(seed ?? '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

/** Server media paths are relative ("/api/media/<id>?e=..&s=.."); turn them into a full URL for <Image>. */
export function mediaUri(path: string | null | undefined, apiUrl: string): string | undefined {
  if (!path) return undefined;
  if (/^(https?:|file:|content:|data:|blob:)/.test(path)) return path;
  return apiUrl.replace(/\/$/, '') + (path.startsWith('/') ? path : '/' + path);
}

/** Bytes of a base64 string without decoding it. */
export function base64Bytes(b64: string): number {
  const clean = b64.replace(/^data:[^,]*,/, '');
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.floor((clean.length * 3) / 4) - pad;
}

// Photo budgets: profile photo 512 px square under ~150 KB; vehicle photo 960 px wide under ~250 KB.
export const PHOTO_SPECS = {
  avatar: { side: 512, aspect: [1, 1] as [number, number], maxBytes: 150 * 1024, quality: 0.72 },
  vehicle: { side: 960, aspect: [4, 3] as [number, number], maxBytes: 250 * 1024, quality: 0.7 },
} as const;
export type PhotoKind = keyof typeof PHOTO_SPECS;

/** Compression attempts in order: each one smaller / lower quality, until the file fits the budget. */
export function compressionSteps(kind: PhotoKind): { side: number; quality: number }[] {
  const s = PHOTO_SPECS[kind];
  return [
    { side: s.side, quality: s.quality },
    { side: s.side, quality: 0.55 },
    { side: Math.round(s.side * 0.8), quality: 0.5 },
    { side: Math.round(s.side * 0.65), quality: 0.45 },
  ];
}

/** Square centre crop for a picked image (used when the picker could not crop, e.g. on the web). */
export function centerCrop(width: number, height: number, aspect: [number, number]) {
  const want = aspect[0] / aspect[1];
  if (!width || !height) return null;
  if (width / height > want) { const w = Math.round(height * want); return { originX: Math.round((width - w) / 2), originY: 0, width: w, height }; }
  const h = Math.round(width / want);
  return { originX: 0, originY: Math.round((height - h) / 2), width, height: h };
}

// Uploads: one request carries at most 2.5 MB of file; bigger files go in 1.5 MB chunks (server: src/media.js).
export const SINGLE_MAX_BYTES = 2.5 * 1024 * 1024;
export const CHUNK_BYTES = 1.5 * 1024 * 1024;
/** Splits base64 into chunk strings on exact byte boundaries (1.5 MB = 2,097,152 base64 chars, a multiple of 4). */
export function base64Chunks(b64: string, chunkBytes = CHUNK_BYTES): string[] {
  const clean = b64.replace(/^data:[^,]*,/, '');
  const step = (chunkBytes / 3) * 4;
  const out: string[] = [];
  for (let i = 0; i < clean.length; i += step) out.push(clean.slice(i, i + step));
  return out;
}
