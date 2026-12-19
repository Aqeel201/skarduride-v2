// 19 Dec 2026: captain MULTI OFFERS (like Uber Quest / Yango goals). Several offers run at the same time for every
// captain and never disappear: Daily quest (calendar day PKT), Weekly challenge (the old single challenge, same keys),
// New captain welcome (one time, first 7 days after approval) + admin-made ones (custom length, peak hours).
// Checks: defaults, all offers in /rewards, one ride counts for every offer (parallel bonuses + celebrate + pushes),
// one-time welcome, rollover to the next round, disabled offers hidden, peak hours, no double pay after an admin edit,
// old apps still get `challenge` = weekly offer, admin live view. Restores what it changes.
const mongoose = require('mongoose');

module.exports = async function offersTest({ ok, BASE, P, C, pickup, drop }) {
  const call = async (method, path, body, token, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  };
  if (!process.env.ADMIN_PASSWORD || !process.env.MONGO_URI) { ok(false, 'ADMIN_PASSWORD + MONGO_URI needed for offers tests'); return; }
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB || 'skarduride' });
  const users = mongoose.connection.db.collection('users'), bonuses = mongoose.connection.db.collection(require('../src/models/CaptainBonus').collection.collectionName);
  const F = { 'X-SR-Features': 'chat,call,rewards' };
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD }, null, { 'X-Forwarded-For': '10.72.0.2' })).token; // own IP: admin login is rate-limited per IP
  const DAY = 864e5, PK = 5 * 3600e3;
  const sfx = P.user.phone.slice(-7);
  const capId = new mongoose.Types.ObjectId(C.user.id);
  const saved = await users.findOne({ _id: capId }, { projection: { captainSince: 1 } });
  const t0 = new Date();
  const get = async (hdr = F) => (await call('GET', '/rewards', null, C.token, hdr)).captain;
  const byId = (cap, id) => cap.offers.find(o => o.id === id);
  const login = async (pre, name) => {
    const ip = { 'X-Forwarded-For': `10.71.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };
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
  try {
    // ---- defaults ----
    let r = await call('PUT', '/admin/rewards/settings', { captainOffers: 'default', captainEnabled: true, captainMinKm: 0, captainMaxPerRider: 10 }, A);
    ok(r.settings && r.settings.captainOffers.map(o => o.id).join() === 'daily,weekly,welcome', 'offers: admin reset seeds Daily quest + Weekly challenge + New captain welcome');
    const def = r.settings.captainOffers;
    ok(def[0].days === 1 && def[1].days === 7 && def[2].days === 7 && def[2].oneTime && r.settings.captainTiers.length === 3, 'offers: daily 1 day, weekly 7 days (old tiers kept), welcome one-time 7 days');
    const dflt = await call('GET', '/admin/rewards/settings', null, A);
    ok(dflt.defaults && dflt.defaults.captainOffers && dflt.defaults.captainOffers.length === 3, 'offers: defaults readable by admin');
    r = await call('PUT', '/admin/rewards/settings', { captainOffers: [{ name: '', days: 1, tiers: [{ rides: 1, bonus: 1 }] }] }, A);
    ok(r.status === 400, 'offers: offer without a name refused');

    // ---- all offers visible at once (new captain, approved this run) ----
    let cap = await get();
    ok(cap.offers.length === 3 && cap.offersEnabled === true, `offers: captain sees 3 offers at the same time (got ${cap.offers.map(o => o.id)})`);
    const today = new Date(Date.now() + PK).toISOString().slice(0, 10);
    ok(byId(cap, 'daily').key === `off:daily:1d:${today}` && byId(cap, 'daily').nextStartsAt === byId(cap, 'daily').to, 'offers: daily quest = today PKT, next round starts when it ends');
    ok(/^cap:week:/.test(byId(cap, 'weekly').key) && byId(cap, 'weekly').daysLeft === 7, 'offers: weekly challenge keeps the old cap:week key, new captain 7 days');
    ok(byId(cap, 'welcome').oneTime && byId(cap, 'welcome').nextStartsAt === null && byId(cap, 'welcome').kind === 'welcome', 'offers: welcome offer is one-time (no next round)');
    ok(cap.challenge.key === byId(cap, 'weekly').key && cap.challenge.enabled, 'offers: legacy `challenge` = weekly offer (old apps keep working)');
    const old = (await call('GET', '/rewards', null, C.token)).captain;
    ok(old.challenge && old.challenge.key === byId(cap, 'weekly').key && Array.isArray(old.challenge.tiers), 'offers: old app (no feature header) still gets the single weekly challenge');

    // ---- one ride counts for every offer: parallel bonuses ----
    const cr0 = Object.fromEntries(cap.offers.map(o => [o.id, o.credited])); // bonuses earlier suites already got this round
    const nd = byId(cap, 'daily').count, nw = byId(cap, 'weekly').count, nwe = byId(cap, 'welcome').count;
    const offers = cap.offers.map(o => ({ id: o.id, name: o.name, nameUr: o.nameUr, days: o.days, oneTime: o.oneTime }));
    const withTiers = tiers => offers.map(o => ({ ...o, tiers: tiers[o.id] }));
    r = await call('PUT', '/admin/rewards/settings', { captainOffers: withTiers({ daily: [{ rides: nd + 1, bonus: 11 }], weekly: [{ rides: nw + 1, bonus: 22 }, { rides: nw + 3, bonus: 44 }], welcome: [{ rides: nwe + 2, bonus: 33 }] }) }, A);
    ok(r.settings && r.settings.captainOffers.length === 3, 'offers: admin edits tiers of all three');
    await call('POST', '/captain/status', { online: true, location: { lat: 35.30, lng: 75.62 } }, C.token);
    const O1 = await login('0391', 'Offer Rider One'), O2 = await login('0392', 'Offer Rider Two');
    let done = await finish(O1);
    const got = done.celebrate ? done.celebrate.bonuses : [];
    ok(got.length === 2 && got.some(b => b.offer === 'daily' && b.amount === 11) && got.some(b => b.offer === 'weekly' && b.amount === 22), `offers: one ride unlocks Daily (Rs 11) AND Weekly (Rs 22) together (got ${JSON.stringify(got.map(b => [b.offer, b.amount]))})`);
    ok(got.every(b => b.offerName), 'offers: celebrate carries the offer name');
    done = await finish(O2);
    const got2 = done.celebrate ? done.celebrate.bonuses : [];
    ok(got2.length === 1 && got2[0].offer === 'welcome' && got2[0].amount === 33, 'offers: 2nd ride unlocks the new-captain welcome bonus only (daily/weekly tiers paid once)');
    cap = await get();
    ok(byId(cap, 'daily').credited - cr0.daily === 11 && byId(cap, 'weekly').credited - cr0.weekly === 22 && byId(cap, 'welcome').credited - cr0.welcome === 33 && byId(cap, 'welcome').done, `offers: each offer shows its own credited amount (${cap.offers.map(o => o.id + ' ' + o.credited + '-' + cr0[o.id]).join(', ')})`);
    ok(byId(cap, 'weekly').next && byId(cap, 'weekly').next.left === 1, 'offers: weekly shows rides left to the next bonus');
    const mine = await bonuses.find({ captain: capId, createdAt: { $gte: t0 } }).toArray();
    ok(mine.length === 3 && mine.find(b => b.offer === 'weekly').periodKey.startsWith('cap:week:') && mine.find(b => b.offer === 'daily').periodKey.startsWith('off:daily:1d:'), 'offers: bonuses stored per offer + round');
    ok(cap.history.some(h => h.offerName === 'New captain welcome'), 'offers: bonus history names the offer');

    // ---- admin edit (same offers re-saved) never pays a tier twice ----
    await call('PUT', '/admin/rewards/settings', { captainOffers: withTiers({ daily: [{ rides: nd + 1, bonus: 11 }], weekly: [{ rides: nw + 1, bonus: 22 }, { rides: nw + 3, bonus: 44 }], welcome: [{ rides: nwe + 2, bonus: 33 }] }) }, A);
    done = await finish(O1);
    const got3 = done.celebrate ? done.celebrate.bonuses : [];
    ok(got3.length === 1 && got3[0].offer === 'weekly' && got3[0].amount === 44, 'offers: after an admin re-save only the NEW weekly tier pays (no double pay)');
    ok((await bonuses.countDocuments({ captain: capId, createdAt: { $gte: t0 } })) === 4, 'offers: 4 bonuses total, none duplicated');

    // ---- admin live view ----
    const rep = await call('GET', '/admin/rewards/report?period=today', null, A);
    const row = rep.challenge && rep.challenge.captains.find(x => String(x.id) === C.user.id);
    ok(row && row.offers.length === 3 && row.offers.find(o => o.id === 'welcome').credited - cr0.welcome === 33 && rep.challenge.offers.length === 3, 'offers: admin live view shows every offer per captain');
    const rc = rep.captains && rep.captains.find(x => String(x.id) === C.user.id);
    ok(rc && rc.offers && rc.offers['Daily quest'] >= 11, 'offers: admin per-captain bonuses split by offer');

    // ---- disabled offer is hidden, peak hours ----
    const hNow = Math.floor(((Date.now() + PK) % DAY) / 3600e3);
    const rushOff = { id: 'rush', name: 'Evening rush', nameUr: 'Shaam ka rush', days: 3, hours: { from: (hNow + 2) % 24, to: (hNow + 4) % 24 }, tiers: [{ rides: 1, bonus: 5 }] };
    r = await call('PUT', '/admin/rewards/settings', { captainOffers: [...withTiers({ daily: [{ rides: nd + 1, bonus: 11 }], weekly: [{ rides: nw + 1, bonus: 22 }, { rides: nw + 3, bonus: 44 }], welcome: [{ rides: nwe + 2, bonus: 33 }] }).map(o => (o.id === 'daily' ? { ...o, enabled: false } : o)), rushOff] }, A);
    cap = await get();
    ok(!byId(cap, 'daily') && byId(cap, 'rush') && byId(cap, 'rush').hours.from === (hNow + 2) % 24 && byId(cap, 'rush').days === 3, 'offers: switched-off offer hidden; admin-made 3-day peak-hours offer shown');
    done = await finish(O2);
    ok(!(done.celebrate && done.celebrate.bonuses.some(b => b.offer === 'rush')), 'offers: ride outside peak hours does not count for the peak offer');
    await call('PUT', '/admin/rewards/settings', { captainOffers: [{ ...rushOff, hours: { from: hNow, to: (hNow + 1) % 24 } }] }, A);
    done = await finish(O1);
    const gotR = done.celebrate ? done.celebrate.bonuses : [];
    ok(gotR.length === 1 && gotR[0].offer === 'rush' && gotR[0].amount === 5, 'offers: ride inside peak hours counts -> Rs 5');

    // ---- rollover: rounds restart by themselves, welcome ends ----
    await call('PUT', '/admin/rewards/settings', { captainOffers: 'default' }, A);
    await users.updateOne({ _id: capId }, { $set: { captainSince: new Date(Date.now() - 9 * DAY) } });
    cap = await get();
    ok(cap.offers.length === 2 && !byId(cap, 'welcome'), 'offers: after the first 7 days the welcome offer is gone, the others stay');
    ok(byId(cap, 'weekly').round === 2 && byId(cap, 'weekly').daysLeft === 5 && byId(cap, 'daily').count >= 0, 'offers: weekly rolled over to round 2 by itself (5 days left)');
    await call('PUT', '/admin/rewards/settings', { captainEnabled: false }, A);
    cap = await get();
    ok(cap.offers.length === 0 && cap.offersEnabled === false && cap.challenge.enabled === false, 'offers: master switch off hides all offers');
  } finally {
    await users.updateOne({ _id: capId }, { $set: { captainSince: saved && saved.captainSince ? saved.captainSince : null } });
    await bonuses.deleteMany({ captain: capId, createdAt: { $gte: t0 } });
    // back to what flow.js set for the other suites: only the Weekly challenge (their money totals assume that)
    await call('PUT', '/admin/rewards/settings', { captainEnabled: true, captainOffers: [{ id: 'weekly', name: 'Weekly challenge', nameUr: 'Hafta-war challenge', days: 7, tiers: [{ rides: 10, bonus: 200 }, { rides: 20, bonus: 300 }, { rides: 30, bonus: 500 }] }], captainMinKm: 1, captainMaxPerRider: 3 }, A);
  }
};
