// Push notification routes: phones register their Expo push token; admins send broadcasts.
const express = require('express');
const PushToken = require('../models/PushToken');
const Broadcast = require('../models/Broadcast');
const push = require('../push');

const MAX_PER_USER_APP = 5; // a user rarely has more phones than this; oldest tokens are dropped

module.exports = function pushRoutes({ requireUser, requireAdmin, wrap, limit }) {
  const r = express.Router();

  // App (after login, on start, and when the Profile toggle or language changes).
  r.post('/push/register', requireUser, limit(30, 10 * 60 * 1000), wrap(async (req, res) => {
    const b = req.body || {};
    const token = String(b.token || '');
    if (!push.isToken(token)) return res.status(400).json({ error: 'Invalid push token' });
    const app = b.app === 'captain' ? 'captain' : 'customer';
    const set = { user: req.user._id, app, platform: String(b.platform || 'android').slice(0, 12), lang: b.lang === 'ur' ? 'ur' : 'en', enabled: b.enabled !== false, failures: 0 };
    // Same phone, new login: the token moves to the account that is signed in now.
    await PushToken.findOneAndUpdate({ token }, { $set: set }, { upsert: true, new: true, setDefaultsOnInsert: true });
    const mine = await PushToken.find({ user: req.user._id, app }).sort({ updatedAt: -1 }).select('_id').lean();
    if (mine.length > MAX_PER_USER_APP) await PushToken.deleteMany({ _id: { $in: mine.slice(MAX_PER_USER_APP).map(x => x._id) } });
    res.json({ ok: true, enabled: set.enabled });
  }));
  // Logout: stop sending this account's alerts to this phone.
  r.post('/push/unregister', requireUser, wrap(async (req, res) => {
    await PushToken.deleteOne({ token: String((req.body && req.body.token) || ''), user: req.user._id });
    res.json({ ok: true });
  }));

  // Admin: how many phones can receive alerts, and recent broadcasts.
  r.get('/admin/push', requireAdmin, wrap(async (req, res) => {
    const [counts, history] = await Promise.all([
      PushToken.aggregate([{ $group: { _id: { app: '$app', enabled: '$enabled' }, n: { $sum: 1 }, users: { $addToSet: '$user' } } }]),
      Broadcast.find().sort({ createdAt: -1 }).limit(30).lean(),
    ]);
    const c = { riders: { phones: 0, off: 0, users: 0 }, captains: { phones: 0, off: 0, users: 0 } };
    counts.forEach(x => { const k = x._id.app === 'captain' ? 'captains' : 'riders'; if (x._id.enabled) { c[k].phones += x.n; c[k].users += x.users.length; } else c[k].off += x.n; });
    res.json({ enabled: push.enabled(), counts: c, history: history.map(h => ({ id: h._id, audience: h.audience, title: h.title, body: h.body, tokens: h.tokens, sent: h.sent, failed: h.failed, removed: h.removed, createdAt: h.createdAt })) });
  }));
  r.post('/admin/push/broadcast', requireAdmin, limit(20, 10 * 60 * 1000), wrap(async (req, res) => {
    const b = req.body || {};
    const audience = ['riders', 'captains', 'all'].includes(b.audience) ? b.audience : null;
    const title = String(b.title || '').trim(), body = String(b.body || '').trim();
    if (!audience) return res.status(400).json({ error: 'Choose who gets it: riders, captains or everyone' });
    if (title.length < 3 || title.length > 65) return res.status(400).json({ error: 'Title must be 3 to 65 characters' });
    if (body.length < 3 || body.length > 240) return res.status(400).json({ error: 'Message must be 3 to 240 characters' });
    const out = await push.broadcast(audience, title, body);
    const rec = await Broadcast.create({ audience, title, body, ...out });
    res.status(201).json({ ok: true, broadcast: { id: rec._id, audience, title, body, ...out, createdAt: rec.createdAt } });
  }));
  return r;
};
