// Media endpoints (v2.3): generic upload (single-shot or chunked), authenticated download with caching,
// profile + vehicle photo set/remove, admin storage usage. Old apps (v2.1.5 / v2.2) never call these.
const express = require('express');
const media = require('../media');
const MediaUpload = require('../models/MediaUpload');
const Ride = require('../models/Ride');
const User = require('../models/User');
const { peek } = require('../auth');

module.exports = function mediaRoutes({ requireUser, requireAdmin, wrap, limit, publicUser }) {
  const r = express.Router();

  // Ride-chat files (Phase 4) may only be attached by the ride's rider or captain.
  async function rideAllowed(user, rideId) {
    if (!rideId) return false;
    const ride = await Ride.findById(rideId).select('passenger captain').lean().catch(() => null);
    return !!ride && [ride.passenger, ride.captain].some(x => x && String(x) === String(user._id));
  }
  async function canView(user, file) {
    const m = file.metadata || {};
    if (m.owner && String(m.owner) === String(user._id)) return true;
    const rule = media.KINDS[m.kind];
    if (!rule) return false;
    if (rule.scope === 'public') return true; // profile + vehicle photos: any signed-in user (riders see captains and back)
    if (rule.scope === 'private') return false; // payment screenshots: owner (checked above) + admin token only
    return rideAllowed(user, m.rideId);
  }
  // Common checks for both upload styles. Returns an error response or null.
  async function precheck(req, res, { kind, size, rideId }) {
    const rule = media.KINDS[kind];
    if (!rule) return res.status(400).json({ error: 'Unknown file type' });
    if (!(size > 0)) return res.status(400).json({ error: 'File is missing' });
    if (size > rule.max) return res.status(413).json({ error: rule.types === media.IMAGE_TYPES ? 'Photo is too large' : 'File is too large', max: rule.max });
    if (rule.scope === 'ride' && !(await rideAllowed(req.user, rideId))) return res.status(403).json({ error: 'You are not part of this ride' });
    if (rule.scope === 'ride') { // v2.3 P4: chat files only while the chat is open (accept until 1 h after the trip)
      const ride = await Ride.findById(rideId).select('captain status times updatedAt').lean();
      if (require('../chat').chatState(ride).status !== 'open') return res.status(403).json({ error: 'This chat is closed' });
    }
    if (await media.overQuota(size)) return res.status(507).json({ error: 'Storage is full right now. Please try again later.' });
    return null;
  }
  const view = f => ({ id: f.id, kind: f.kind, size: f.size, contentType: f.contentType, url: media.signedPath(f.id) });

  // Single-shot upload: { kind, data: base64, contentType?, filename?, rideId? } — files up to 2.5 MB.
  r.post('/media', requireUser, limit(30, 10 * 60 * 1000), wrap(async (req, res) => {
    const { kind, contentType, filename, rideId } = req.body || {};
    const buf = media.decodeB64(req.body && req.body.data);
    if (buf.length > media.SINGLE_MAX) return res.status(413).json({ error: 'File is too large for one upload, use chunks', chunked: true });
    if (await precheck(req, res, { kind, size: buf.length, rideId })) return;
    const v = media.validate(kind, buf, contentType);
    if (v.error) return res.status(v.status).json({ error: v.error });
    const f = await media.put(buf, { owner: req.user._id, kind, contentType: v.contentType, filename: media.cleanName(filename), rideId: media.KINDS[kind].scope === 'ride' ? rideId : null });
    res.status(201).json({ media: view(f) });
  }));

  // Chunked upload for files over one request: start -> chunks -> complete.
  r.post('/media/uploads', requireUser, limit(20, 10 * 60 * 1000), wrap(async (req, res) => {
    const { kind, size, contentType, filename, rideId, sha256 } = req.body || {};
    if (await precheck(req, res, { kind, size: Number(size), rideId })) return;
    const chunks = Math.ceil(Number(size) / media.CHUNK_SIZE);
    const up = await MediaUpload.create({ owner: req.user._id, kind, size: Number(size), chunks, contentType: String(contentType || ''), filename: media.cleanName(filename), rideId: rideId || undefined, sha256: /^[a-f0-9]{64}$/.test(sha256 || '') ? sha256 : '' });
    res.status(201).json({ uploadId: up._id, chunkSize: media.CHUNK_SIZE, chunks, expiresInS: media.UPLOAD_TTL_S });
  }));
  r.post('/media/uploads/:id/chunks/:index', requireUser, limit(200, 10 * 60 * 1000), wrap(async (req, res) => {
    const up = await MediaUpload.findOne({ _id: req.params.id, owner: req.user._id }).select('-parts.data').catch(() => null);
    if (!up) return res.status(404).json({ error: 'Upload not found or expired' });
    const index = Number(req.params.index);
    if (!Number.isInteger(index) || index < 0 || index >= up.chunks) return res.status(400).json({ error: 'Bad chunk number' });
    const buf = media.decodeB64(req.body && req.body.data);
    const expect = index === up.chunks - 1 ? up.size - index * media.CHUNK_SIZE : media.CHUNK_SIZE;
    if (buf.length !== expect) return res.status(400).json({ error: 'Chunk size mismatch', expected: expect, got: buf.length });
    await MediaUpload.updateOne({ _id: up._id }, { $pull: { parts: { index } } });
    await MediaUpload.updateOne({ _id: up._id }, { $push: { parts: { index, data: buf } } });
    res.json({ ok: true, index });
  }));
  r.post('/media/uploads/:id/complete', requireUser, wrap(async (req, res) => {
    const up = await MediaUpload.findOne({ _id: req.params.id, owner: req.user._id }).catch(() => null);
    if (!up) return res.status(404).json({ error: 'Upload not found or expired' });
    const parts = [...up.parts].sort((a, b) => a.index - b.index);
    const missing = [];
    for (let i = 0; i < up.chunks; i++) if (!parts.some(p => p.index === i)) missing.push(i);
    if (missing.length) return res.status(400).json({ error: 'Some chunks are missing', missing });
    const buf = Buffer.concat(parts.map(p => p.data));
    if (buf.length !== up.size) return res.status(400).json({ error: 'File size mismatch' });
    if (up.sha256 && require('crypto').createHash('sha256').update(buf).digest('hex') !== up.sha256) return res.status(400).json({ error: 'File was damaged during upload, please try again' });
    const v = media.validate(up.kind, buf, up.contentType);
    if (v.error) { await up.deleteOne(); return res.status(v.status).json({ error: v.error }); }
    const f = await media.put(buf, { owner: req.user._id, kind: up.kind, contentType: v.contentType, filename: up.filename, rideId: media.KINDS[up.kind].scope === 'ride' ? up.rideId : null });
    await up.deleteOne();
    res.status(201).json({ media: view(f) });
  }));

  // Download. Auth = signed URL (?e=&s=), or Bearer user allowed to see it, or Bearer admin.
  // The file behind an id never changes (a new photo = a new id), so it is cached as immutable.
  r.get('/media/:id', wrap(async (req, res) => {
    const file = await media.info(req.params.id);
    if (!file) return res.status(404).json({ error: 'Not found' });
    let allowed = media.verifySig(req.params.id, req.query.e, req.query.s);
    if (!allowed) {
      const p = peek(req);
      if (p && p.admin) allowed = true;
      else if (p && p.uid) {
        const u = await User.findById(p.uid).select('_id blocked').lean();
        allowed = !!u && !u.blocked && await canView(u, file);
      }
    }
    if (!allowed) return res.status(req.headers.authorization || req.query.s ? 403 : 401).json({ error: 'Not allowed' });
    const m = file.metadata || {};
    const etag = `"${file._id}"`;
    const isImage = media.IMAGE_TYPES.includes(m.contentType);
    res.set({
      'Content-Type': m.contentType || 'application/octet-stream', ETag: etag, 'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=604800, immutable',
      'Content-Disposition': `${isImage ? 'inline' : 'attachment'}; filename="${media.cleanName(file.filename) || 'file'}"`,
    });
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    res.set('Content-Length', String(file.length));
    res.send(await media.read(file._id));
  }));

  // Owner may delete their own file (chat attachment sent by mistake, unused upload).
  r.delete('/media/:id', requireUser, wrap(async (req, res) => {
    const file = await media.info(req.params.id);
    if (!file || String((file.metadata || {}).owner) !== String(req.user._id)) return res.status(404).json({ error: 'Not found' });
    await User.updateOne({ _id: req.user._id, 'photo.avatar': file._id }, { $unset: { 'photo.avatar': 1 } });
    await User.updateOne({ _id: req.user._id, 'photo.vehicle': file._id }, { $unset: { 'photo.vehicle': 1 } });
    await media.remove(file._id);
    res.json({ ok: true });
  }));

  // ---------- profile + vehicle photo ----------
  // PUT { data: base64 } (or { mediaId } of an earlier upload of the same kind). The old photo is deleted.
  const PHOTO = { avatar: 'avatar', 'vehicle-photo': 'vehicle' };
  r.put('/me/:which(avatar|vehicle-photo)', requireUser, limit(20, 10 * 60 * 1000), wrap(async (req, res) => {
    const kind = PHOTO[req.params.which], u = req.user;
    if (kind === 'vehicle' && !u.isCaptain) return res.status(403).json({ error: 'Only captains can add a vehicle photo' });
    let id;
    if (req.body && req.body.mediaId) {
      const f = await media.info(req.body.mediaId);
      if (!f || String(f.metadata && f.metadata.owner) !== String(u._id) || (f.metadata && f.metadata.kind) !== kind) return res.status(400).json({ error: 'Upload not found' });
      id = String(f._id);
    } else {
      const buf = media.decodeB64(req.body && req.body.data);
      if (await precheck(req, res, { kind, size: buf.length })) return;
      const v = media.validate(kind, buf, req.body && req.body.contentType);
      if (v.error) return res.status(v.status).json({ error: v.error });
      id = (await media.put(buf, { owner: u._id, kind, contentType: v.contentType })).id;
    }
    const old = u.photo && u.photo[kind];
    u.set(`photo.${kind}`, media.oid(id));
    await u.save();
    if (old && String(old) !== id) await media.remove(old);
    res.json({ user: publicUser(u) });
  }));
  r.delete('/me/:which(avatar|vehicle-photo)', requireUser, wrap(async (req, res) => {
    const kind = PHOTO[req.params.which], u = req.user;
    const old = u.photo && u.photo[kind];
    if (old) { u.set(`photo.${kind}`, undefined); await u.save(); await media.remove(old); }
    res.json({ user: publicUser(u) });
  }));

  // ---------- admin ----------
  r.get('/admin/storage', requireAdmin, wrap(async (req, res) => res.json({ storage: await media.usage({ fresh: req.query.fresh === '1' }) })));

  return r;
};
