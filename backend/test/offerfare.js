// 20 Dec 2026 "Offer your fare" (src/offerFare.js) end-to-end: admin config, estimate ranges, rider-chosen price at booking,
// captain counter-offers, rider raise / accept / decline, money (commission on the agreed fare, captain never earns less
// than the agreed fare minus commission, no discount stacked), captain back-out, and BACKWARD COMPATIBILITY (apps without
// X-SR-Features offerfare). Called from flow.js.
const mongoose = require('mongoose');

module.exports = async function offerFareTest({ ok, BASE, P, C, pickup, drop }) {
  const call = async (method, path, body, token, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  };
  const NEW = { 'X-SR-Features': 'chat,call,rewards,manualpay,waitotp,surge,offerfare' }; // Rider 2.3.7 / Captain 1.1.8
  const OLD = { 'X-SR-Features': 'chat,call,rewards,manualpay,waitotp,surge' };            // Rider 2.3.6 / Captain 1.1.7
  if (!process.env.ADMIN_PASSWORD || !process.env.MONGO_URI) { ok(false, 'ADMIN_PASSWORD + MONGO_URI needed for offer-fare tests'); return; }
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB || 'skarduride' });
  const users = mongoose.connection.db.collection('users');
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  const sfx = P.user.phone.slice(-7);
  const prev = (await call('GET', '/admin/offer-fare', null, A)).settings;
  const prevRw = (await call('GET', '/admin/rewards/settings', null, A)).settings;
  const prevSg = (await call('GET', '/admin/surge', null, A)).settings;
  const cleanup = () => users.deleteMany({ phone: { $regex: `^0398${sfx.slice(-6)}` } });
  await cleanup();
  const mk = async (i, name) => {
    const phone = `0398${sfx.slice(-6)}${i}`;
    const o = await call('POST', '/auth/request-otp', { phone });
    const v = await call('POST', '/auth/verify-otp', { phone, code: o.demoCode, name });
    await users.updateOne({ phone }, { $set: { isCaptain: true, online: true, lastSeen: new Date(), location: { lat: pickup.lat, lng: pickup.lng }, vehicle: { type: 'car', model: 'Offer Test', plate: 'OFR-' + i, color: 'Blue' }, 'kyc.status': 'approved', 'kyc.fullName': name } });
    return v;
  };
  try {
    await call('PUT', '/admin/rewards/settings', { riderEnabled: false }, A); // plain fares
    await call('PUT', '/admin/surge', { enabled: false }, A);                 // no demand pricing noise
    // clean commission slate for the shared captain so the overdue block can never stop these rides
    const cm = await call('GET', '/captain/commission', null, C.token);
    if (cm.commission && cm.commission.payable > 0) {
      const tid = 'OF' + String(Date.now()).slice(-10);
      await call('POST', '/captain/commission/easypaisa', { tid }, C.token);
      const p = ((await call('GET', '/admin/commission/payments?status=pending', null, A)).payments || []).find(x => x.tid === tid);
      if (p) await call('POST', `/admin/commission/payments/${p.id}/approve`, null, A);
    }
    await call('POST', '/captain/status', { online: true, location: { lat: pickup.lat, lng: pickup.lng } }, C.token);
    const cap2 = await mk(1, 'Offer Cap Two'), cap3 = await mk(2, 'Offer Cap Three');
    const rate = ((await call('GET', '/admin/commission/settings', null, A)).settings || {}).ratePct || 10;

    // ---- admin config ----
    let r = await call('GET', '/admin/offer-fare', null, A);
    ok(r.settings && r.defaults && r.defaults.minPct === 80 && r.defaults.maxPct === 150 && r.defaults.maxCounters === 8, 'offer fare: admin settings + defaults (80%..150%)');
    r = await call('GET', '/admin/offer-fare');
    ok(r.status === 401, 'offer fare: admin settings need admin login');
    r = await call('GET', '/admin/offer-fare/live');
    ok(r.status === 401, 'offer fare: admin live stats need admin login');
    r = await call('PUT', '/admin/offer-fare', { minPct: 30 }, A);
    ok(r.status === 400, 'offer fare: lowest offer below 50% refused');
    r = await call('PUT', '/admin/offer-fare', { maxPct: 500 }, A);
    ok(r.status === 400, 'offer fare: highest offer above 300% refused');
    r = await call('PUT', '/admin/offer-fare', { enabled: true, minPct: 80, maxPct: 150, maxCounters: 8 }, A);
    ok(r.settings && r.settings.enabled && r.settings.minPct === 80, 'offer fare: settings saved');

    // ---- estimate ----
    r = await call('POST', '/fare/estimate', { pickup, drop }, P.token, NEW);
    const opt = r.options.find(o => o.type === 'car');
    ok(r.offer && r.offer.enabled && r.offer.minPct === 80 && opt.offerMin === Math.ceil(opt.fare * 0.8 / 10) * 10 && opt.offerMax === Math.floor(opt.fare * 1.5 / 10) * 10 && Array.isArray(opt.offerPicks) && opt.offerPicks.every(x => x >= opt.offerMin && x <= opt.offerMax), `estimate: offer range ${opt.offerMin}..${opt.offerMax} around Rs ${opt.fare}`);
    const normal = opt.fare;
    r = await call('POST', '/fare/estimate', { pickup, drop }, P.token, OLD);
    ok(!r.offer && r.options.every(o => o.offerMin === undefined) && r.options.find(o => o.type === 'car').fare === normal, 'estimate: older apps get no offer range and the same fare');

    // ---- booking with an offer ----
    const book = (amount, h = NEW, extra = {}) => call('POST', '/rides', { pickup, drop, vehicleType: 'car', ...(amount != null ? { offerFare: amount } : {}), ...extra }, P.token, h);
    r = await book(Math.round(normal * 0.5));
    ok(r.status === 400 && /lowest fare/.test(r.error) && r.offerRange && r.offerRange.min === opt.offerMin, 'booking: offer below the floor refused with the range');
    r = await book(normal * 3);
    ok(r.status === 400 && /highest fare/.test(r.error), 'booking: offer above the ceiling refused');
    r = await book('abc');
    ok(r.status === 400, 'booking: nonsense offer refused');
    const mine = Math.ceil(normal * 0.9 / 10) * 10;
    r = await book(mine);
    const ride = r.ride;
    ok(r.status === 201 && ride.status === 'searching' && ride.fareFull === mine && ride.offer && ride.offer.amount === mine && ride.offer.baseFare === normal && ride.offer.pct === Math.round(mine / normal * 100) && !ride.discount, `booking: rider-chosen fare Rs ${mine} (normal ${normal}), no discount stacked`);
    r = await call('GET', '/rides/active', null, P.token, NEW);
    ok(r.ride && r.ride.offer && r.ride.offer.min === opt.offerMin && r.ride.offer.max === opt.offerMax && Array.isArray(r.ride.offer.counters) && r.ride.offer.counters.length === 0, 'rider view: offer + range, no counters yet');

    // ---- captain list ----
    r = await call('GET', '/captain/requests', null, C.token, NEW);
    let req = (r.requests || []).find(x => x.id === ride.id);
    ok(req && req.fare === mine && req.offer && req.offer.pct === Math.round(mine / normal * 100) && req.offer.max === opt.offerMax && req.offer.picks.length > 0 && !req.offer.counter, 'captain list: the offered fare, % of normal, counter range');
    r = await call('GET', '/captain/requests', null, C.token, OLD);
    req = (r.requests || []).find(x => x.id === ride.id);
    ok(req && req.fare === mine, 'older Captain app just sees the offered fare');

    // ---- counters ----
    r = await call('POST', `/captain/rides/${ride.id}/counter`, { amount: mine }, C.token, NEW);
    ok(r.status === 400 && /higher/.test(r.error), 'counter: not higher than the offer refused');
    r = await call('POST', `/captain/rides/${ride.id}/counter`, { amount: normal * 5 }, C.token, NEW);
    ok(r.status === 400 && /highest/.test(r.error), 'counter: above the ceiling refused');
    r = await call('POST', `/captain/rides/${ride.id}/counter`, { amount: mine + 50 }, P.token, NEW);
    ok(r.status === 403, 'counter: a rider (not a captain) cannot counter');
    r = await call('POST', `/captain/rides/${ride.id}/counter`, { amount: mine + 50 }, C.token, NEW);
    ok(r.status === 200 && r.counter.amount === mine + 50, `counter: captain 1 asks Rs ${mine + 50}`);
    r = await call('POST', `/captain/rides/${ride.id}/counter`, { amount: mine + 60 }, C.token, NEW);
    ok(r.status === 200, 'counter: captain 1 can change their counter');
    r = await call('POST', `/captain/rides/${ride.id}/counter`, { amount: mine + 30 }, cap2.token, NEW);
    ok(r.status === 200, 'counter: captain 2 asks a different price');
    r = await call('POST', `/captain/rides/${ride.id}/counter`, { amount: mine + 40 }, cap3.token, NEW);
    ok(r.status === 200, 'counter: captain 3 asks a different price');
    r = await call('GET', '/rides/active', null, P.token, NEW);
    let cs = r.ride.offer.counters;
    ok(cs.length === 3 && cs[0].amount === mine + 30 && cs[2].amount === mine + 60 && cs.every(c => c.id && c.captain && c.captain.name && c.captain.vehicle && c.captain.rating >= 1), 'rider sees 3 counters, cheapest first, with captain + car');
    ok(!JSON.stringify(cs).includes(C.user.phone) && !JSON.stringify(cs).includes('"phone"'), 'counters never show a captain phone number');
    r = await call('GET', '/captain/requests', null, C.token, NEW);
    req = (r.requests || []).find(x => x.id === ride.id);
    ok(req && req.offer.counter && req.offer.counter.amount === mine + 60, 'captain list: shows my own pending counter');
    r = await call('POST', `/rides/${ride.id}/offer/accept`, { counterId: cs[0].id }, C.token, NEW);
    ok(r.status === 404, "a captain cannot accept their own counter (not the ride's rider)");

    // ---- raise ----
    r = await call('POST', `/rides/${ride.id}/offer/raise`, { amount: mine - 10 }, P.token, NEW);
    ok(r.status === 400 && /higher/.test(r.error), 'raise: lower than the current offer refused');
    r = await call('POST', `/rides/${ride.id}/offer/raise`, { amount: normal * 9 }, P.token, NEW);
    ok(r.status === 400, 'raise: above the ceiling refused');
    r = await call('POST', `/rides/${ride.id}/offer/raise`, { amount: mine + 35 }, cap2.token, NEW);
    ok(r.status === 404, 'raise: only the ride\'s rider can raise');
    r = await call('POST', `/rides/${ride.id}/offer/raise`, { amount: mine + 35 }, P.token, NEW);
    const raised = Math.round((mine + 35) / 10) * 10;
    ok(r.status === 200 && r.ride.fareFull === raised && r.ride.offer.amount === raised, `raise: offer raised to Rs ${raised}`);
    cs = r.ride.offer.counters;
    ok(cs.length === 2 && cs.every(c => c.amount >= raised), 'raise: counters below the new offer drop out of the list');

    // ---- decline ----
    const c3 = cs.find(c => c.amount === mine + 40);
    r = await call('POST', `/rides/${ride.id}/offer/decline`, { counterId: c3.id }, P.token, NEW);
    ok(r.status === 200 && r.ride.offer.counters.length === 1, 'decline: counter removed from the rider list');
    r = await call('GET', '/captain/requests', null, cap3.token, NEW);
    ok(!(r.requests || []).some(x => x.id === ride.id), 'decline: the captain no longer sees that ride');
    r = await call('POST', `/captain/rides/${ride.id}/counter`, { amount: mine + 90 }, cap3.token, NEW);
    ok(r.status === 409, 'decline: that captain cannot counter again');
    r = await call('POST', `/rides/${ride.id}/offer/decline`, { counterId: c3.id }, P.token, NEW);
    ok(r.status === 404, 'decline: an already declined offer is gone');

    // ---- accept a counter ----
    const c1 = cs.find(c => c.amount === mine + 60);
    r = await call('POST', `/rides/${ride.id}/offer/accept`, { counterId: '000000000000000000000000' }, P.token, NEW);
    ok(r.status === 404, 'accept: unknown offer refused');
    r = await call('POST', `/rides/${ride.id}/offer/accept`, { counterId: c1.id }, P.token, NEW);
    const agreed = mine + 60;
    ok(r.status === 200 && r.ride.status === 'accepted' && r.ride.fareFull === agreed && r.ride.captain && r.ride.captain.name && r.ride.offer.agreed === agreed, `accept: Rs ${agreed} agreed, captain 1 assigned`);
    r = await call('POST', `/rides/${ride.id}/offer/accept`, { counterId: c1.id }, P.token, NEW);
    ok(r.status === 409, 'accept: a second tap does not double-assign');
    r = await call('POST', `/rides/${ride.id}/offer/raise`, { amount: agreed + 50 }, P.token, NEW);
    ok(r.status === 400, 'raise: fare is final once a captain is assigned');
    r = await call('POST', `/captain/rides/${ride.id}/accept`, null, cap2.token, NEW);
    ok(r.status === 409, 'another captain cannot accept it any more');
    r = await call('GET', '/captain/requests', null, C.token, NEW);
    ok(r.current && r.current.id === ride.id && r.current.fareFull === agreed, 'captain: current ride at the agreed fare');
    // finish the trip and check the money
    const st = async s => call('POST', `/captain/rides/${ride.id}/status`, { status: s }, C.token, NEW);
    r = await st('arriving'); ok(r.status === 200, 'trip: captain arrived');
    if (r.ride && r.ride.startOtp && r.ride.startOtp.required) {
      const code = (await call('GET', '/rides/active', null, P.token, NEW)).ride.startOtp.code;
      r = await call('POST', `/captain/rides/${ride.id}/status`, { status: 'ontrip', otp: code }, C.token, NEW);
    } else r = await st('ontrip');
    ok(r.status === 200, 'trip: started');
    r = await st('completed');
    ok(r.status === 200 && r.ride.status === 'completed' && r.ride.fareFull === agreed, 'trip: completed at the agreed fare');
    const done = await mongoose.connection.db.collection('rides').findOne({ _id: new mongoose.Types.ObjectId(ride.id) });
    const comm = Math.round(agreed * (done.commissionRatePct || rate) / 100);
    ok(done.fare === agreed && done.commission === comm, `money: commission Rs ${done.commission} = ${done.commissionRatePct || rate}% of the agreed Rs ${agreed}; captain keeps Rs ${agreed - done.commission}`);
    await call('POST', `/rides/${ride.id}/rate`, { stars: 5 }, P.token, NEW);

    // ---- captain back-out returns to the rider's own offer ----
    r = await book(mine);
    const r2 = r.ride;
    await call('POST', `/captain/rides/${r2.id}/counter`, { amount: mine + 80 }, C.token, NEW);
    const c = (await call('GET', '/rides/active', null, P.token, NEW)).ride.offer.counters[0];
    r = await call('POST', `/rides/${r2.id}/offer/accept`, { counterId: c.id }, P.token, NEW);
    ok(r.status === 200 && r.ride.fareFull === mine + 80, 'back-out: counter accepted');
    r = await call('POST', `/rides/${r2.id}/cancel`, {}, C.token, NEW);
    const back = (await call('GET', '/rides/active', null, P.token, NEW)).ride;
    ok(r.status === 200 && r.ride.status === 'searching' && r.ride.fareFull === mine && back.offer.amount === mine && back.offer.counters.length === 0, 'back-out: ride returns to the rider\'s own offer, counters cleared');
    r = await call('POST', `/captain/rides/${r2.id}/accept`, null, cap2.token, NEW);
    ok(r.status === 200 && r.ride.fareFull === mine, 'back-out: the next captain accepts the rider\'s own fare');
    await call('POST', `/rides/${r2.id}/cancel`, {}, P.token, NEW);

    // ---- accept at the offered fare, offering the normal fare, an old captain accepting ----
    r = await book(normal);
    ok(r.status === 201 && r.ride.fareFull === normal && r.ride.offer && r.ride.offer.pct === 100, 'booking at exactly the normal fare is an ordinary ride');
    const r3 = r.ride;
    r = await call('POST', `/captain/rides/${r3.id}/counter`, { amount: normal + 20 }, C.token, NEW);
    const c4 = (await call('GET', '/rides/active', null, P.token, NEW)).ride.offer.counters[0];
    ok(r.status === 200 && c4.amount === normal + 20, 'a captain can counter an ordinary new-app ride too');
    r = await call('POST', `/captain/rides/${r3.id}/accept`, null, C.token, OLD);
    ok(r.status === 200 && r.ride.fareFull === normal, 'an older Captain app accepts at the shown fare (counter ignored)');
    await call('POST', `/rides/${r3.id}/cancel`, {}, P.token, NEW);

    // ---- older apps ----
    r = await book(mine, OLD);
    ok(r.status === 201 && r.ride.fareFull === normal && !r.ride.offer, 'older Rider app: offerFare is ignored, normal fare, no offer');
    const r4 = r.ride;
    r = await call('POST', `/captain/rides/${r4.id}/counter`, { amount: normal + 20 }, C.token, NEW);
    ok(r.status === 409, 'counter on an older rider app\'s ride refused (rider could not see it)');
    r = await call('POST', `/rides/${r4.id}/offer/raise`, { amount: normal + 20 }, P.token, OLD);
    ok(r.status === 200 || r.status === 400 || r.status === 404, 'raise endpoint exists for older ride (no crash)');
    await call('POST', `/rides/${r4.id}/cancel`, {}, P.token, OLD);

    // ---- feature off ----
    await call('PUT', '/admin/offer-fare', { enabled: false }, A);
    r = await call('POST', '/fare/estimate', { pickup, drop }, P.token, NEW);
    ok(!r.offer && r.options.every(o => o.offerMin === undefined), 'switched off: estimate shows no offer range');
    r = await book(mine);
    ok(r.status === 400 && /switched off/.test(r.error), 'switched off: custom fare refused');
    r = await book(null);
    ok(r.status === 201 && r.ride.fareFull === normal && !r.ride.offer, 'switched off: normal booking works, no offer');
    const r5 = r.ride;
    r = await call('POST', `/captain/rides/${r5.id}/counter`, { amount: normal + 20 }, C.token, NEW);
    ok(r.status === 400, 'switched off: counters refused');
    await call('POST', `/rides/${r5.id}/cancel`, {}, P.token, NEW);
    await call('PUT', '/admin/offer-fare', { enabled: true }, A);

    // ---- counters per ride limit + admin live ----
    await call('PUT', '/admin/offer-fare', { maxCounters: 1 }, A);
    r = await book(mine); const r6 = r.ride;
    r = await call('POST', `/captain/rides/${r6.id}/counter`, { amount: mine + 20 }, C.token, NEW);
    const second = await call('POST', `/captain/rides/${r6.id}/counter`, { amount: mine + 30 }, cap2.token, NEW);
    ok(r.status === 200 && second.status === 409, 'limit: counters per ride capped by the admin setting');
    await call('POST', `/rides/${r6.id}/cancel`, {}, P.token, NEW);
    r = await call('GET', '/admin/offer-fare/live', null, A);
    ok(r.last24h && r.last24h.offers >= 3 && r.last24h.counters >= 5 && r.last24h.raised >= 1 && r.last24h.avgOfferPct > 0, `admin live: ${r.last24h && r.last24h.offers} rider-chosen fares, ${r.last24h && r.last24h.counters} counters`);
    r = await call('GET', '/admin/rides', null, A);
    ok((r.rides || []).some(x => x.offer && x.offer.baseFare && x.offer.amount !== x.offer.baseFare), 'admin rides list carries the offer');
  } finally {
    await call('PUT', '/admin/offer-fare', { enabled: prev.enabled, minPct: prev.minPct, maxPct: prev.maxPct, maxCounters: prev.maxCounters }, A);
    await call('PUT', '/admin/rewards/settings', { riderEnabled: prevRw.riderEnabled }, A);
    await call('PUT', '/admin/surge', { enabled: prevSg.enabled }, A);
    await cleanup();
  }
};
