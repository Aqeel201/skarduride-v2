// 19 Dec 2026 fix: captain challenge window is PER CAPTAIN (not the calendar week).
// Each captain's cycle starts 00:00 PKT on the day they became a captain (captainSince = first KYC approval) and
// repeats every 7 days (week), so a new captain sees "7 days left" and one who started 5 days ago "2 days left".
// Also: old apps (no feature header) get the per-captain `to` (they compute days from it), the admin report shows each
// captain's own cycle, and a tier already paid under an old calendar key inside the current cycle is not paid again.
// Called from flow.js right after v23p5 (C = approved captain, approved earlier in this run). Restores what it changes.
const mongoose = require('mongoose');

module.exports = async function capWindow({ ok, BASE, P, C, pickup, drop }) {
  const call = async (method, path, body, token, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  };
  if (!process.env.ADMIN_PASSWORD || !process.env.MONGO_URI) { ok(false, 'ADMIN_PASSWORD + MONGO_URI needed for capwindow tests'); return; }
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB || 'skarduride' });
  const users = mongoose.connection.db.collection('users'), bonuses = mongoose.connection.db.collection(require('../src/models/CaptainBonus').collection.collectionName);
  const F = { 'X-SR-Features': 'chat,call,rewards' };
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  const DAY = 864e5, PK = 5 * 3600e3;
  const pkMidnight = t => Math.floor((t + PK) / DAY) * DAY - PK;
  const sfx = P.user.phone.slice(-7);
  const capId = new mongoose.Types.ObjectId(C.user.id);
  const saved = await users.findOne({ _id: capId }, { projection: { captainSince: 1 } });
  const ch = async (hdr = F) => (await call('GET', '/rewards', null, C.token, hdr)).captain.challenge;
  const setSince = d => users.updateOne({ _id: capId }, { $set: { captainSince: d } });
  const legacyIds = [];
  try {
    // ---- approved today (this run) -> the full 7 days ----
    let c = await ch();
    const doc = await users.findOne({ _id: capId });
    ok(doc.captainSince && Date.now() - new Date(doc.captainSince).getTime() < 3 * 3600e3, 'capwindow: admin approval stored captainSince');
    ok(c.perCaptain === true && c.daysLeft === 7 && c.cycle === 1 && /^cap:week:\d{4}-\d{2}-\d{2}$/.test(c.key), `capwindow: new captain sees 7 days left (got ${c.daysLeft}, ${c.key})`);
    ok(new Date(c.from).getTime() === pkMidnight(new Date(doc.captainSince).getTime()) && new Date(c.to).getTime() - new Date(c.from).getTime() === 7 * DAY && c.endsAt === c.to, 'capwindow: cycle = 00:00 PKT on approval day + 7 days; endsAt = to');

    // ---- started 5 days ago -> 2 days left ----
    await setSince(new Date(Date.now() - 5 * DAY));
    c = await ch();
    ok(c.daysLeft === 2 && c.cycle === 1, `capwindow: captain who started 5 days ago sees 2 days left (got ${c.daysLeft})`);
    const old = await ch({});
    const oldDays = Math.max(0, Math.ceil((new Date(old.to).getTime() - Date.now()) / DAY));
    ok(oldDays === 2, `capwindow: old app (no feature header) computes 2 days from the server's per-captain "to" (got ${oldDays})`);

    // ---- 9 days ago -> 2nd cycle, 5 days left ----
    await setSince(new Date(Date.now() - 9 * DAY));
    c = await ch();
    ok(c.cycle === 2 && c.daysLeft === 5, `capwindow: after a cycle ends a fresh 7-day cycle starts (cycle ${c.cycle}, ${c.daysLeft} days left)`);

    // ---- another captain's window is not this one ----
    const rep = await call('GET', '/admin/rewards/report?period=month', null, A);
    const row = rep.challenge && rep.challenge.captains.find(x => String(x.id) === C.user.id);
    ok(rep.challenge && rep.challenge.perCaptain && row && row.daysLeft === 5 && row.cycle === 2, 'capwindow: admin live challenge shows each captain\'s own cycle + days left');

    // ---- migration: tier already paid under an old calendar key inside this cycle is not paid again ----
    await setSince(new Date(Date.now() - 2 * DAY)); // cycle started 2 days ago (00:00 PKT)
    await call('PUT', '/admin/rewards/settings', { captainEnabled: true, captainMinKm: 0, captainMaxPerRider: 5 }, A);
    c = await ch();
    const n = c.count;
    await call('PUT', '/admin/rewards/settings', { captainTiers: [{ rides: n + 1, bonus: 111 }, { rides: n + 2, bonus: 222 }] }, A);
    const ins = await bonuses.insertMany([
      // paid this cycle under the old calendar week key -> counts as already credited
      { captain: capId, period: 'week', periodKey: 'week:2026-12-14', tier: n + 1, amount: 111, rides: n + 1, payout: null, createdAt: new Date(Date.now() - 3600e3), updatedAt: new Date() },
      // paid BEFORE this cycle started -> belongs to the previous cycle, does not block this one
      { captain: capId, period: 'week', periodKey: 'week:2026-12-07', tier: n + 2, amount: 222, rides: n + 2, payout: null, createdAt: new Date(pkMidnight(Date.now() - 2 * DAY) - 3600e3), updatedAt: new Date() },
    ]);
    legacyIds.push(...Object.values(ins.insertedIds));
    c = await ch();
    ok(c.credited === 111 && c.paidTiers.includes(n + 1), 'capwindow: old-key bonus inside the cycle shows as credited');
    await call('POST', '/captain/status', { online: true, location: { lat: 35.30, lng: 75.62 } }, C.token);
    const login = async (pre, name) => {
      const ip = { 'X-Forwarded-For': `10.67.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };
      await call('POST', '/auth/request-otp', { phone: pre + sfx }, null, ip);
      return call('POST', '/auth/verify-otp', { phone: pre + sfx, code: '123456', name }, null, ip);
    };
    const finish = async who => {
      let ride;
      for (let k = 0; ; k++) { const x = await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, who.token, F); if (x.status !== 429 || k >= 8) { ride = x.ride; break; } await new Promise(res => setTimeout(res, 8000)); }
      await call('POST', `/captain/rides/${ride.id}/accept`, null, C.token);
      let x;
      for (const s of ['arriving', 'ontrip', 'completed']) x = await call('POST', `/captain/rides/${ride.id}/status`, { status: s }, C.token);
      return x;
    };
    const W1 = await login('0386', 'Window Rider One'), W2 = await login('0387', 'Window Rider Two');
    let done = await finish(W1);
    ok(done.ride && done.ride.status === 'completed' && !done.celebrate, 'capwindow: tier reached but already paid under the old key this cycle -> not paid twice');
    done = await finish(W2);
    ok(done.celebrate && done.celebrate.bonuses.length === 1 && done.celebrate.bonuses[0].amount === 222, 'capwindow: next tier paid (old-key bonus from the previous cycle does not block it)');
    const mine = await bonuses.find({ captain: capId, periodKey: c.key }).toArray();
    ok(mine.length === 1 && mine[0].tier === n + 2 && mine[0].periodKey.startsWith('cap:week:'), 'capwindow: new bonus stored under the per-captain cycle key');
    legacyIds.push(...mine.map(b => b._id));
    c = await ch();
    ok(c.credited === 333 && c.done, 'capwindow: cycle shows both tiers credited, done');
  } finally {
    await users.updateOne({ _id: capId }, { $set: { captainSince: saved && saved.captainSince ? saved.captainSince : null } });
    if (legacyIds.length) await bonuses.deleteMany({ _id: { $in: legacyIds } });
    await call('PUT', '/admin/rewards/settings', { riderEnabled: true, riderAmount: 150, riderRides: 3, minRiderPays: 50, captainEnabled: true, captainPeriod: 'week', captainTiers: [{ rides: 10, bonus: 200 }, { rides: 20, bonus: 300 }, { rides: 30, bonus: 500 }], captainMinKm: 1, captainMaxPerRider: 3 }, A);
  }
};
