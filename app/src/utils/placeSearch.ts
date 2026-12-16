// Place search helpers (pure, no React Native imports; tested in test/track.test.ts).
// Online search = OpenStreetMap Nominatim (free, no key). Its usage policy asks for max 1 request / second,
// a real User-Agent and caching, so: 600 ms debounce in PlacePicker, local Skardu list first, and this cache.

export type PlaceLike = { name: string; area?: string; lat: number; lng: number };

const SKARDU = { lat: 35.2975, lng: 75.6333 };
const rad = (x: number) => (x * Math.PI) / 180;
const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Nearest to Skardu first; drop places already in the local list and duplicates within ~60 m with the same name. */
export function rankPlaces<T extends PlaceLike>(online: T[], local: PlaceLike[] = [], center = SKARDU): T[] {
  const out: T[] = [];
  const same = (a: PlaceLike, b: PlaceLike) => key(a.name) === key(b.name) && km(a, b) < 0.25;
  for (const p of [...online].sort((a, b) => km(a, center) - km(b, center))) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    if (local.some(l => same(l, p)) || out.some(o => same(o, p))) continue;
    out.push(p);
  }
  return out;
}

/** Small in-memory LRU with expiry for search / reverse-geocode answers. */
export class SearchCache<V> {
  private m = new Map<string, { v: V; at: number }>();
  private max: number;
  private ttlMs: number;
  constructor(max = 60, ttlMs = 30 * 60 * 1000) { this.max = max; this.ttlMs = ttlMs; }
  private k(q: string) { return q.trim().toLowerCase().replace(/\s+/g, ' '); }
  get(q: string, now = Date.now()): V | undefined {
    const k = this.k(q), e = this.m.get(k);
    if (!e) return undefined;
    if (now - e.at > this.ttlMs) { this.m.delete(k); return undefined; }
    this.m.delete(k); this.m.set(k, e); // most recently used goes last
    return e.v;
  }
  set(q: string, v: V, now = Date.now()) {
    const k = this.k(q);
    this.m.delete(k); this.m.set(k, { v, at: now });
    while (this.m.size > this.max) this.m.delete(this.m.keys().next().value as string);
  }
}
