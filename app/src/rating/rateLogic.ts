// Captain rates the rider (Dec 2026). Pure part, unit tested in test/rateRider.test.ts.
// Tag keys must match backend/src/riderRating.js TAGS (the server drops unknown ones).
import type { StringKey } from '../i18n/strings';

export const GOOD_TAGS = ['polite', 'ready', 'respectful', 'directions'] as const;
export const BAD_TAGS = ['waiting', 'rude', 'wrongPin', 'mess'] as const;
export type RiderTag = (typeof GOOD_TAGS)[number] | (typeof BAD_TAGS)[number];
export const tagLabel = (k: RiderTag) => `rr.tag.${k}` as StringKey;

/** Which quick tags to offer: praise for 4-5 stars, problems for 1-3, none before a star is picked. */
export function tagsFor(stars: number): readonly RiderTag[] {
  if (!(stars >= 1)) return [];
  return stars >= 4 ? GOOD_TAGS : BAD_TAGS;
}
export function toggleTag(list: RiderTag[], k: RiderTag): RiderTag[] {
  return list.includes(k) ? list.filter(x => x !== k) : [...list, k];
}
/** Body for POST /captain/rides/:id/rate-rider: only tags that fit the chosen stars, trimmed comment. */
export function buildRating(stars: number, tags: RiderTag[], comment: string): { stars: number; tags: RiderTag[]; comment?: string } {
  const allowed = tagsFor(stars);
  const c = comment.trim().slice(0, 200);
  return { stars, tags: tags.filter(t => allowed.includes(t)), ...(c ? { comment: c } : {}) };
}
/** The sheet is offered once per ride: after Complete trip, or from the poll's toRate after an app restart. */
export function shouldOffer(id: string | undefined | null, handled: Set<string>, showing: string | null): boolean {
  return !!id && !handled.has(id) && showing !== id;
}
