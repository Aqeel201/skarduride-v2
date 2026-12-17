// Dec 2026: the captain rates the rider after a completed trip (1-5 stars, optional quick tags + comment, or skip).
// Stored on the ride (Ride.riderRating) and averaged on the rider (User.riderRating / riderRatingCount), kept apart
// from the captain-side rating (User.rating / ratingCount, Ride.rating) so a user who both rides and drives gets
// two honest numbers. Pure helpers here are unit tested (test/unit.js).
const TAGS = ['polite', 'ready', 'respectful', 'directions', 'waiting', 'rude', 'wrongPin', 'mess'];
const WINDOW_MS = 60 * 60 * 1000; // the Captain app offers the sheet again (after a restart) for 1 hour

/** Validate a rating request body. Returns { skip } or { stars, tags, comment } or { error }. */
function clean(body) {
  const b = body || {};
  if (b.skip === true || b.skip === 'true') return { skip: true };
  const stars = Math.round(Number(b.stars));
  if (!(stars >= 1 && stars <= 5)) return { error: 'Rating must be 1 to 5 stars' };
  const tags = [...new Set((Array.isArray(b.tags) ? b.tags : []).map(String).filter(x => TAGS.includes(x)))].slice(0, 5);
  return { stars, tags, comment: String(b.comment || '').trim().slice(0, 200) };
}
/** New running average after one more rating. */
function nextAverage(avg, count, stars) {
  const n = count || 0;
  return n > 0 ? ((avg || 5) * n + stars) / (n + 1) : stars;
}
/** Rider rating as shown to captains: 1 decimal, 5.0 for a rider nobody has rated yet. */
const riderRating1 = u => (u && u.riderRatingCount > 0 ? Math.round((u.riderRating || 5) * 10) / 10 : 5);
const isRated = r => !!(r && r.riderRating && (r.riderRating.stars || r.riderRating.skipped));

module.exports = { TAGS, WINDOW_MS, clean, nextAverage, riderRating1, isRated };
