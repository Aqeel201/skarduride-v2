// v2.3 P5 rewards routes: what the apps show (rider welcome offer, captain challenge) and the admin config + report.
const express = require('express');
const rewards = require('../rewards');

module.exports = function rewardRoutes({ requireUser, requireAdmin, wrap }) {
  const r = express.Router();
  const fail = (res, e) => { if (e.status) return res.status(e.status).json({ error: e.message }); throw e; };

  // Apps: rider part for everyone; captain part (challenge, bonuses owed, history) for captains.
  r.get('/rewards', requireUser, wrap(async (req, res) => {
    const cfg = await rewards.getConfig();
    const out = { rider: await rewards.riderStatus(req.user, cfg) };
    if (req.user.isCaptain) {
      // 19 Dec 2026: several offers run at once (`offers`); `challenge` stays = the weekly offer for older Captain apps
      const [{ offers }, due, history] = await Promise.all([rewards.captainOffers(req.user, cfg), rewards.captainRewardsDue(req.user._id), rewards.bonusHistory(req.user._id)]);
      const challenge = rewards.legacyChallenge(offers, cfg);
      out.captain = { challenge, offers: cfg.captainEnabled ? offers : [], offersEnabled: !!cfg.captainEnabled, minKm: cfg.captainMinKm, maxPerRider: cfg.captainMaxPerRider, due, history };
    }
    res.json(out);
  }));

  r.get('/admin/rewards/settings', requireAdmin, wrap(async (req, res) => res.json({ settings: await rewards.getConfig(), defaults: { ...rewards.DEFAULTS, captainOffers: rewards.defaultOffers() } })));
  r.put('/admin/rewards/settings', requireAdmin, wrap(async (req, res) => {
    try { res.json({ settings: await rewards.saveConfig(req.body || {}) }); } catch (e) { fail(res, e); }
  }));
  r.get('/admin/rewards/report', requireAdmin, wrap(async (req, res) => res.json(await rewards.report(String(req.query.period || 'month')))));
  return r;
};
