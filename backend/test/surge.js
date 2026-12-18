// 18 Dec 2026 demand pricing (src/surge.js) end-to-end: admin config, captain busy areas, rider estimate + booking
// with the consent check (409 when demand rose), surge fare earned by the captain, quiet-time discount paid from
// SkarduRide's share (captain earns the full fare), no stacking with the welcome offer, and BACKWARD COMPATIBILITY:
// apps without X-SR-Features surge always get the normal fare. Demand / supply are seeded straight into the test
// database (fake idle captains + past requests) at a remote point used only by this run, then removed.
const mongoose = require('mongoose');

module.exports = async function surgeTest({ ok, BASE, P, C }) {
  const call = async (method, path, body, token, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  };
  const NEW = { 'X-SR-Features': 'chat,call,rewards,manualpay,waitotp,surge' }; // Rider 2.3.3 / Captain 1.1.3
  const OLD = { 'X-SR-Features': 'chat,call,rewards,manualpay,waitotp' };       // Rider 2.3.2 / Captain 1.1.2
  if (!process.env.ADMIN_PASSWORD || !process.env.MONGO_URI) { ok(false, 'ADMIN_PASSWORD + MONGO_URI needed for surge tests'); return; }
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB || 'skarduride' });
  const db = mongoose.connection.db, users = db.collection('users'), rides = db.collection('rides');
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  const sfx = P.user.phone.slice(-7);
  // remote point only this run uses (no real / other test rides or captains nearby)
  const rnd = (Number(sfx) % 997) / 997;
  // snapped so the 6 seeds (lat +0 .. +0.005) stay inside one 0.02-degree busy-area cell (src/surge.js heat CELL);
  // an unsnapped point could straddle a cell edge and split the seeded area in two
  const snap = v => +(Math.round(v / 0.02) * 0.02 - 0.003).toFixed(5);
  const at = { name: 'Surge Test Chowk', lat: snap(35.9 + rnd * 0.3), lng: +(Math.round((76.3 + rnd * 0.3) / 0.02) * 0.02).toFixed(5) };
  const to = { name: 'Surge Test Bazaar', lat: +(at.lat + 0.03).toFixed(5), lng: +(at.lng + 0.02).toFixed(5) };
  const fakeIds = [];
  const cleanup = async () => {
    await users.deleteMany({ phone: { $regex: `^0399${sfx}` } });
    await rides.deleteMany({ 'pickup.name': { $in: ['Surge Seed'] }, 'pickup.lat': at.lat });
  };
  await cleanup();
  const prevSurge = (await call('GET', '/admin/surge', null, A)).settings;
  const prevRw = (await call('GET', '/admin/rewards/settings', null, A)).settings;
  try {
    await call('PUT', '/admin/rewards/settings', { riderEnabled: false }, A); // welcome offer off so fares are plain
    // ---- admin config ----
    let r = await call('GET', '/admin/surge', null, A);
    ok(r.settings && r.defaults && r.defaults.maxMultiplier === 1.5 && r.defaults.minMultiplier === 0.9, 'admin: surge settings + defaults (1.5x cap, 0.9x quiet)');
    r = await call('GET', '/admin/surge');
    ok(r.status === 401, 'admin surge settings need admin login');
    r = await call('PUT', '/admin/surge', { maxMultiplier: 3 }, A);
    ok(r.status === 400 && /2\.0x/.test(r.error), 'admin: multiplier above 2.0x refused');
    r = await call('PUT', '/admin/surge', { minMultiplier: 0.5 }, A);
    ok(r.status === 400, 'admin: quiet multiplier below 0.8x refused');
    r = await call('PUT', '/admin/surge', { enabled: true, quietEnabled: true, maxMultiplier: 1.5, stepPerRatio: 0.25, minDemand: 2, minMultiplier: 0.9, minIdle: 3, idleRatio: 3, radiusKm: 3, windowMin: 10 }, A);
    ok(r.settings && r.settings.enabled && r.settings.radiusKm === 3, 'admin: surge settings saved');

    const rate = ((await call('GET', '/admin/commission/settings', null, A)).settings || {}).ratePct || 10;
    // the test captain parks ~10 km away: outside the 3 km demand area, inside the 25 km request radius
    await call('POST', '/captain/status', { online: true, location: { lat: at.lat + 0.09, lng: at.lng } }, C.token);
    // ---- normal: nobody around ----
    const est = h => call('POST', '/fare/estimate', { pickup: at, drop: to }, P.token, h);
    r = await est(NEW);
    ok(r.surge && r.surge.multiplier === 1 && r.surge.level === 'normal' && r.options.every(o => !o.fareBase), 'estimate: empty area = normal (1x)');
    const normal = Object.fromEntries(r.options.map(o => [o.type, o.fare]));

    // ---- seed demand: 6 riders asked here in the last minutes, 1 idle captain ----
    const now = Date.now();
    const seedRides = [];
    for (let i = 0; i < 6; i++) seedRides.push({ passenger: new mongoose.Types.ObjectId(), pickup: { name: 'Surge Seed', lat: at.lat + i * 0.001, lng: at.lng }, drop: to, vehicleType: 'bike', status: 'cancelled', cancelledBy: 'system', fare: 200, createdAt: new Date(now - (i + 1) * 60e3), updatedAt: new Date() });
    await rides.insertMany(seedRides);
    const fakeCap = (i, dLat = 0) => ({ phone: `0399${sfx}${i}`, name: `Surge Cap ${i}`, isCaptain: true, online: true, lastSeen: new Date(), location: { lat: at.lat + dLat, lng: at.lng },
      vehicle: { type: 'bike', model: 'Test', plate: 'SRG-' + i, color: 'Red' }, kyc: { status: 'approved' }, createdAt: new Date(), updatedAt: new Date() });
    fakeIds.push((await users.insertOne(fakeCap(1, 0.002))).insertedId);
    await call('PUT', '/admin/surge', {}, A); // clears the server's 20 s area cache

    r = await est(NEW);
    // 6 requests / 1 idle captain: 1 + 5 x 0.25 = 2.25 -> capped 1.5x
    ok(r.surge && r.surge.multiplier === 1.5 && r.surge.level === 'high', `estimate: 6 riders vs 1 captain = high demand 1.5x cap (${r.surge && r.surge.multiplier})`);
    const car = r.options.find(o => o.type === 'car');
    ok(car && car.fareBase === normal.car && car.fare === Math.round(normal.car * 1.5 / 10) * 10, `estimate: car fare ${normal.car} -> ${car && car.fare} (base kept in fareBase)`);
    const old = await est(OLD);
    ok(!old.surge && old.options.find(o => o.type === 'car').fare === normal.car && !old.options.some(o => o.fareBase), 'old app (no surge header): normal fare during surge');

    // two more idle captains: 6 / 3 = 2 -> 1 + 1 x 0.25 = 1.25x (busy)
    fakeIds.push((await users.insertOne(fakeCap(2, -0.002))).insertedId, (await users.insertOne(fakeCap(3, 0.004))).insertedId);
    await call('PUT', '/admin/surge', {}, A);
    r = await est(NEW);
    ok(r.surge && r.surge.multiplier === 1.25 && r.surge.level === 'busy', `estimate: 6 riders vs 3 captains = busy 1.25x (${r.surge && r.surge.multiplier})`);

    // ---- captain busy areas ----
    r = await call('GET', `/captain/demand?lat=${at.lat}&lng=${at.lng}`, null, C.token, NEW);
    const z = (r.zones || []).find(x => Math.abs(x.lat - at.lat) < 0.02 && Math.abs(x.lng - at.lng) < 0.02);
    ok(r.enabled && z && z.multiplier === 1.25 && z.name === 'Surge Seed' && z.requests === 6 && z.captains === 3 && z.awayKm != null, 'captain: busy area listed with name, requests, captains, distance');
    ok(r.here && r.here.multiplier === 1.25, 'captain: multiplier at own position');
    ok(!JSON.stringify(r).includes('passenger') && !JSON.stringify(r).includes('phone'), 'captain busy areas carry no rider data');
    r = await call('GET', '/captain/demand', null, P.token);
    ok(r.status === 403, 'riders cannot read captain busy areas');
    r = await call('GET', '/admin/surge/live', null, A);
    ok(r.zones && r.zones.some(x => x.name === 'Surge Seed' && x.multiplier === 1.25) && r.last24h, 'admin: live areas');

    // ---- booking consent ----
    { // clean commission slate so the overdue block can't stop the test ride
      const cm = await call('GET', '/captain/commission', null, C.token);
      if (cm.commission && cm.commission.payable > 0) {
        const tid = 'SG' + String(Date.now()).slice(-10);
        await call('POST', '/captain/commission/easypaisa', { tid }, C.token);
        const p = ((await call('GET', '/admin/commission/payments?status=pending', null, A)).payments || []).find(x => x.tid === tid);
        if (p) await call('POST', `/admin/commission/payments/${p.id}/approve`, null, A);
      }
    }
    const book = (h, extra = {}) => call('POST', '/rides', { pickup: at, drop: to, vehicleType: 'car', ...extra }, P.token, h);
    r = await book(NEW);
    ok(r.status === 409 && r.surgeChanged && r.surge.multiplier === 1.25 && r.surge.fare > r.surge.baseFare, 'booking without accepting the surge -> 409 with the new fare');
    r = await book(NEW, { surgeAccepted: 1.1 });
    ok(r.status === 409 && r.surgeChanged, 'booking after demand rose above what the rider saw -> 409');
    r = await book(NEW, { surgeAccepted: 1.25 });
    const surgeFare = Math.round(normal.car * 1.25 / 10) * 10;
    ok(r.status === 201 && r.ride.fare === surgeFare && r.ride.surge && r.ride.surge.multiplier === 1.25 && r.ride.surge.baseFare === normal.car, `surge ride booked at ${r.ride && r.ride.fare} (normal ${normal.car})`);
    const sid = r.ride && r.ride.id;
    if (sid) {
      // captain sees the surge on the request, then drives it (old Captain header: no OTP)
      const rq = await call('GET', '/captain/requests', null, C.token, NEW);
      const mine = (rq.requests || []).find(x => x.id === sid);
      ok(mine && mine.surge && mine.surge.multiplier === 1.25 && mine.fare === surgeFare, 'captain request shows surge + higher fare');
      r = await call('POST', `/captain/rides/${sid}/accept`, null, C.token, { 'X-SR-Features': 'chat,call,rewards,manualpay' });
      ok(r.ride && r.ride.status === 'accepted', 'captain accepts the surge ride');
      await call('POST', `/captain/rides/${sid}/status`, { status: 'arriving' }, C.token);
      await call('POST', `/captain/rides/${sid}/status`, { status: 'ontrip' }, C.token);
      r = await call('POST', `/captain/rides/${sid}/status`, { status: 'completed' }, C.token);
      ok(r.ride && r.ride.status === 'completed' && r.ride.fare === surgeFare && r.ride.commission === Math.round(surgeFare * rate / 100) && r.ride.fareFull === surgeFare,
        'surge ride completed: captain earns the full surge fare (commission % of it)');
      const doc = await rides.findOne({ _id: new mongoose.Types.ObjectId(sid) });
      ok(doc.surge && doc.surge.demand === 6 && doc.surge.supply === 3 && doc.surge.baseFare === normal.car && !(doc.discount > 0), 'surge stamped on the ride (demand 6, supply 3, base fare)');
      ok(doc.fare - doc.commission > normal.car - Math.round(normal.car * (doc.commissionRatePct || 10) / 100), 'captain earning on surge ride > earning at normal fare');
      await call('POST', `/rides/${sid}/rate`, { rating: 5 }, P.token);
    }
    // old rider app books during surge: normal fare, no 409
    r = await book(OLD);
    ok(r.status === 201 && r.ride.fare === normal.car && !r.ride.surge, 'old rider app books at the normal fare during surge (no 409)');
    if (r.ride) await call('POST', `/rides/${r.ride.id}/cancel`, { reason: 'test' }, P.token);

    // ---- quiet time: no demand, 3+ idle captains ----
    await rides.deleteMany({ 'pickup.name': 'Surge Seed', 'pickup.lat': { $gte: at.lat - 0.01, $lte: at.lat + 0.01 } });
    await rides.updateMany({ passenger: new mongoose.Types.ObjectId(P.user.id), 'pickup.lat': at.lat }, { $set: { createdAt: new Date(Date.now() - 3600e3) } });
    fakeIds.push((await users.insertOne(fakeCap(4, 0.001))).insertedId);
    await call('PUT', '/admin/rewards/settings', { riderEnabled: false }, A); // so the welcome offer can't win
    await call('PUT', '/admin/surge', {}, A);
    r = await est(NEW);
    const qcar = r.options && r.options.find(o => o.type === 'car');
    const expect = Math.floor(Math.min(normal.car * 0.1, Math.floor(normal.car * rate / 100)) / 10) * 10;
    ok(r.surge && r.surge.level === 'quiet' && r.surge.multiplier === 0.9 && qcar && qcar.fare === normal.car && qcar.discount === expect && qcar.payable === normal.car - expect && qcar.quiet,
      `quiet time: car Rs ${normal.car}, rider pays ${qcar && qcar.payable} (discount ${expect} <= commission)`);
    r = await book(NEW);
    ok(r.status === 201 && r.ride.fareFull === normal.car && r.ride.discount === expect && r.ride.fare === normal.car - expect && r.ride.reward && r.ride.reward.kind === 'quiet' && r.ride.surge && r.ride.surge.level === 'quiet',
      'quiet ride booked: rider pays less, full fare kept for the captain');
    const qid = r.ride && r.ride.id;
    if (qid) {
      const rq = await call('GET', '/captain/requests', null, C.token, OLD);
      const mine = (rq.requests || []).find(x => x.id === qid);
      ok(mine && mine.fare === normal.car && mine.riderPays === normal.car - expect && !mine.surge, 'old Captain app: request shows full fare + "rider pays" (existing reward line)');
      await call('POST', `/captain/rides/${qid}/accept`, null, C.token, { 'X-SR-Features': 'chat,call,rewards,manualpay' });
      await call('POST', `/captain/rides/${qid}/status`, { status: 'ontrip' }, C.token);
      r = await call('POST', `/captain/rides/${qid}/status`, { status: 'completed' }, C.token);
      const doc = await rides.findOne({ _id: new mongoose.Types.ObjectId(qid) });
      ok(doc.status === 'completed' && doc.fare === normal.car && doc.commission === Math.round(normal.car * doc.commissionRatePct / 100) && doc.discount === expect && doc.discount <= doc.commission,
        'quiet ride completed: commission on the FULL fare, discount <= commission (paid from SkarduRide share)');
      const due = await call('GET', '/admin/payouts', null, A);
      const capRow = (due.captains || []).find(x => String(x.id) === String(C.user.id));
      ok(capRow && capRow.discounts >= expect, 'quiet discount owed back to the captain on a cash ride');
      await call('POST', `/rides/${qid}/rate`, { rating: 5 }, P.token);
    }
    // welcome offer on: no stacking (welcome wins, no quiet discount)
    await call('PUT', '/admin/rewards/settings', { riderEnabled: true, riderAmount: 150, riderRides: 20 }, A);
    await call('PUT', '/admin/surge', {}, A);
    r = await est(NEW);
    ok(r.reward && r.reward.kind === 'welcome' && r.surge && r.surge.level === 'normal' && !r.options.some(o => o.quiet), 'welcome offer active: no extra quiet discount (no stacking)');
    // switched off -> normal for everyone
    await call('PUT', '/admin/surge', { enabled: false }, A);
    r = await est(NEW);
    ok(r.surge && r.surge.multiplier === 1 && !r.options.some(o => o.quiet || o.fareBase), 'admin switch off -> normal fares');
  } finally {
    if (prevRw) await call('PUT', '/admin/rewards/settings', prevRw, A);
    if (prevSurge) { const { updatedAt, ...rest } = prevSurge; await call('PUT', '/admin/surge', rest, A); }
    await cleanup();
  }
};
