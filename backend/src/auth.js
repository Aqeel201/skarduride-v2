const jwt = require('jsonwebtoken');
const User = require('./models/User');
const secret = () => { if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET not configured'); return process.env.JWT_SECRET; };
const sign = (payload, exp = '30d') => jwt.sign(payload, secret(), { expiresIn: exp });
async function requireUser(req, res, next) {
  try {
    const h = req.headers.authorization || '';
    const tok = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (!tok) return res.status(401).json({ error: 'Login required' });
    const p = jwt.verify(tok, secret());
    if (p.admin) return res.status(403).json({ error: 'Use a user account' });
    const u = await User.findById(p.uid);
    if (!u) return res.status(401).json({ error: 'Account not found' });
    if (u.blocked) return res.status(403).json({ error: 'Account blocked. Contact support.' });
    req.user = u; next();
  } catch (e) { res.status(401).json({ error: 'Session expired, please login again' }); }
}
function requireAdmin(req, res, next) {
  try {
    const h = req.headers.authorization || '';
    const p = jwt.verify(h.replace('Bearer ', ''), secret());
    if (!p.admin) throw new Error('no');
    next();
  } catch (e) { res.status(401).json({ error: 'Admin login required' }); }
}
// Reads a Bearer token without rejecting the request (media endpoint accepts several kinds of auth).
function peek(req) {
  try { const h = req.headers.authorization || ''; return h.startsWith('Bearer ') ? jwt.verify(h.slice(7), secret()) : null; } catch { return null; }
}
module.exports = { sign, requireUser, requireAdmin, peek };
