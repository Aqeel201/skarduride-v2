// Reusable media storage (v2.3): profile photos, vehicle photos, and (Phase 4) chat photos + documents.
// Files live in MongoDB GridFS (bucket "media") on the existing Atlas cluster — no new service or account.
// Atlas M0 has a 512 MB total limit, so every kind has a hard size cap, the apps compress photos before upload,
// replaced photos are deleted at once, and uploads stop when the database is close to full (MEDIA_QUOTA_PCT).
// Files are never public: GET /api/media/:id needs a signed URL (handed out only inside responses to people
// allowed to see the file), a user token that passes canView(), or an admin token.
const crypto = require('crypto');
const mongoose = require('mongoose');

const MB = 1024 * 1024;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const DOC_TYPES = [...IMAGE_TYPES, 'application/pdf', 'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];
// Per-kind rules. `scope: 'ride'` files belong to a ride chat and are visible only to its rider, captain and admins.
const KINDS = {
  avatar: { max: 1 * MB, types: IMAGE_TYPES, scope: 'public' },        // apps send ~512 px JPEG, usually < 100 KB
  vehicle: { max: 1 * MB, types: IMAGE_TYPES, scope: 'public' },       // captain's car photo, ~800 px JPEG
  chatPhoto: { max: 1 * MB, types: IMAGE_TYPES, scope: 'ride' },        // Phase 4
  chatDoc: { max: 5 * MB, types: DOC_TYPES, scope: 'ride' },            // Phase 4
  // Manual transfer (2026-12-16): optional payment screenshot. Private: only the rider who uploaded it and admins.
  payProof: { max: 1 * MB, types: IMAGE_TYPES, scope: 'private' },
};
// One request body must stay under Vercel's 4.5 MB limit. Base64 adds a third, so a single-shot upload
// carries at most 2.5 MB of file (≈3.4 MB JSON) and bigger files go up in 1.5 MB chunks (≈2 MB JSON each).
const SINGLE_MAX = 2.5 * MB;
const CHUNK_SIZE = 1.5 * MB;
const UPLOAD_TTL_S = 3600;

// ---------- content sniffing (never trust the declared type alone) ----------
function sniff(buf, declared) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (buf.length > 5 && buf.slice(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04
    && /officedocument/.test(declared || '')) return declared; // .docx / .xlsx are zip files; trust the declared office type
  if (declared === 'text/plain' && !buf.includes(0)) return 'text/plain';
  return null;
}

/** Validates a file for a kind. Returns { contentType } or { error, status }. Pure, unit-tested. */
function validate(kind, buf, declared) {
  const rule = KINDS[kind];
  if (!rule) return { status: 400, error: 'Unknown file type' };
  if (!buf || !buf.length) return { status: 400, error: 'File is missing' };
  if (buf.length > rule.max) return { status: 413, error: rule.types === IMAGE_TYPES ? 'Photo is too large' : 'File is too large', max: rule.max };
  const type = sniff(buf, declared);
  if (!type || !rule.types.includes(type)) return { status: 400, error: rule.types === IMAGE_TYPES ? 'Photo must be a JPEG, PNG or WebP image' : 'This file type is not supported' };
  return { contentType: type };
}
const decodeB64 = s => Buffer.from(String(s || '').replace(/^data:[\w/+.-]+;base64,/, ''), 'base64');
const cleanName = n => String(n || '').replace(/[^\w .()-]/g, '_').slice(0, 80);

// ---------- signed URLs ----------
// The expiry is rounded up to a week boundary, so the same file keeps the same URL for days and the
// phone / browser cache (Cache-Control: immutable) actually gets hits. Valid between 7 and 14 days.
const WEEK_S = 7 * 24 * 3600;
const secret = () => process.env.MEDIA_SECRET || process.env.JWT_SECRET || '';
const sig = (id, exp) => crypto.createHmac('sha256', secret()).update(`media:${id}:${exp}`).digest('base64url').slice(0, 27);
function signedPath(id, nowS = Math.floor(Date.now() / 1000)) {
  if (!id) return undefined;
  const exp = (Math.floor(nowS / WEEK_S) + 2) * WEEK_S;
  return `/api/media/${id}?e=${exp}&s=${sig(String(id), exp)}`;
}
function verifySig(id, e, s, nowS = Math.floor(Date.now() / 1000)) {
  const exp = Number(e);
  if (!exp || exp < nowS || !s || !secret()) return false;
  const a = Buffer.from(String(s)), b = Buffer.from(sig(String(id), exp));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------- GridFS ----------
const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });
const files = () => mongoose.connection.db.collection('media.files');
const oid = id => { try { return new mongoose.Types.ObjectId(String(id)); } catch { return null; } };

async function put(buf, { owner, kind, contentType, filename, rideId }) {
  const id = new mongoose.Types.ObjectId();
  await new Promise((resolve, reject) => {
    const up = bucket().openUploadStreamWithId(id, filename || `${kind}-${id}`, {
      metadata: { owner: owner ? oid(owner) : null, kind, contentType, rideId: rideId ? oid(rideId) : null, sha256: crypto.createHash('sha256').update(buf).digest('hex') },
    });
    up.once('finish', resolve); up.once('error', reject);
    up.end(buf);
  });
  invalidateUsage();
  return { id: String(id), size: buf.length, contentType, kind };
}
async function info(id) { const o = oid(id); return o ? files().findOne({ _id: o }) : null; }
async function read(id) {
  const chunks = [];
  for await (const c of bucket().openDownloadStream(oid(id))) chunks.push(c);
  return Buffer.concat(chunks);
}
async function remove(id) {
  const o = oid(id); if (!o) return false;
  try { await bucket().delete(o); invalidateUsage(); return true; } catch { return false; } // already gone = fine
}
async function removeOwned(owner) {
  const list = await files().find({ 'metadata.owner': oid(owner) }).project({ _id: 1 }).toArray();
  for (const f of list) await remove(f._id);
  return list.length;
}

// ---------- storage usage + quota ----------
let usageCache = null;
function invalidateUsage() { usageCache = null; }
const limitBytes = () => Number(process.env.MEDIA_DB_LIMIT_MB || 512) * MB;
async function usage({ fresh = false } = {}) {
  if (!fresh && usageCache && Date.now() - usageCache.at < 60_000) return usageCache.v;
  const db = mongoose.connection.db;
  const [byKind, kyc, stats] = await Promise.all([
    files().aggregate([{ $group: { _id: '$metadata.kind', bytes: { $sum: '$length' }, count: { $sum: 1 } } }]).toArray(),
    db.collection('kycimages').aggregate([{ $group: { _id: null, bytes: { $sum: '$size' }, count: { $sum: 1 } } }]).toArray().catch(() => []),
    db.stats().catch(() => null),
  ]);
  const kinds = Object.fromEntries(byKind.map(k => [k._id || 'other', { bytes: k.bytes, count: k.count }]));
  const mediaBytes = byKind.reduce((t, k) => t + k.bytes, 0), mediaCount = byKind.reduce((t, k) => t + k.count, 0);
  // Atlas shared tiers count data size + index size against the plan limit.
  const dbBytes = stats ? (stats.dataSize || 0) + (stats.indexSize || 0) : null;
  const limit = limitBytes();
  const v = {
    mediaBytes, mediaCount, kinds, kycBytes: (kyc[0] && kyc[0].bytes) || 0, kycCount: (kyc[0] && kyc[0].count) || 0,
    dbBytes, limitBytes: limit, usedPct: dbBytes == null ? null : Math.round((dbBytes / limit) * 1000) / 10,
    quotaPct: Number(process.env.MEDIA_QUOTA_PCT || 90),
  };
  usageCache = { at: Date.now(), v };
  return v;
}
/** True when a new file of `bytes` would push the database past the upload quota. */
async function overQuota(bytes) {
  try {
    const u = await usage();
    if (u.dbBytes == null) return false;
    return u.dbBytes + bytes > (u.limitBytes * u.quotaPct) / 100;
  } catch { return false; } // stats unavailable: never block on that
}

module.exports = { KINDS, MB, SINGLE_MAX, CHUNK_SIZE, UPLOAD_TTL_S, IMAGE_TYPES, DOC_TYPES, sniff, validate, decodeB64, cleanName, signedPath, verifySig, put, info, read, remove, removeOwned, usage, overQuota, invalidateUsage, oid };
