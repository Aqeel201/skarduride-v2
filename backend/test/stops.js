// 23 Dec 2026 "Add a stop" (src/stops.js) end-to-end: header gating, fare on the full route + stop fee, limits,
// ride shows stops to captain apps that understand them only, old captain cannot see / accept, captain earns the whole fare,
// admin settings + stats + 401, switched off. Called from flow.js.
const mongoose = require('mongoose');

module.exports = async function stopsTest({ ok, BASE, P, C, pickup, drop }) {
  const call = async (method, path, body, token, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  };
  const NEW = { 'X-SR-Features': 'chat,call,rewards,manualpay,waitotp,surge,cnicauto,offerfare,schedule,places,stops' }; // Rider 2.3.10 / Captain 1.1.11
  const OLD = { 'X-SR-Features': 'chat,call,rewards,manualpay,waitotp,surge,cnicauto,offerfare,schedule,places' };       // Rider 2.3.9 / Captain 1.1.10
  const LITE = { 'X-SR-Features': 'stops' }; // no waiting charge / ride code, so the test can finish a ride quickly
  if (!process.env.ADMIN_PASSWORD || !process.env.MONGO_URI) { ok(false, 'ADMIN_PASSWORD + MONGO_URI needed for stops tests'); return; }
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB || 'skarduride' });
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  const prev = (await call('GET', '/admin/stops-settings', null, A)).settings;
  const prevRw = (await call('GET', '/admin/rewards/settings', null, A)).settings;
  const prevSg = (await call('GET', '/admin/surge', null, A)).settings;
  const stop1 = { name: 'Skardu Bazaar', lat: 35.2950, lng: 75.6300 };
  const stop2 = { name: 'Sadpara Road', lat: 35.3100, lng: 75.6000 };
  const cancelActive = async () => { for (const h of [NEW, LITE]) { const a = await call('GET', '/rides/active', null, P.token, h); if (a.ride) await call('POST', `/rides/${a.ride.id}/cancel`, {}, P.token, h); } };
  try {
    await call('PUT', '/admin/rewards/settings', { riderEnabled: false }, A);
    await call('PUT', '/admin/surge', { enabled: false }, A);
    await call('PUT', '/admin/stops-settings', { enabled: true, maxStops: 2, stopFee: 30 }, A);
    await cancelActive();

    // ---- admin ----
    let r = await call('GET', '/admin/stops-settings');
    ok(r.status === 401, 'stops: admin settings need admin login (401)');
    r = await call('PUT', '/admin/stops-settings', { stopFee: 10 });
    ok(r.status === 401, 'stops: admin save needs admin login (401)');
    r = await call('GET', '/admin/stops-settings', null, A);
    ok(r.settings && r.defaults && r.defaults.maxStops === 2 && r.defaults.stopFee === 30 && r.live && typeof r.live.total === 'number', 'stops: admin settings + defaults (2 stops, Rs 30) + live numbers');
    r = await call('PUT', '/admin/stops-settings', { maxStops: 3 }, A); ok(r.status === 400, 'stops: admin limit above 2 refused');
    r = await call('PUT', '/admin/stops-settings', { stopFee: -5 }, A); ok(r.status === 400, 'stops: negative fee refused');
    r = await call('PUT', '/admin/stops-settings', { stopFee: 999 }, A); ok(r.status === 400, 'stops: fee above Rs 500 refused');

    // ---- fare estimate ----
    const base = await call('POST', '/fare/estimate', { pickup, drop }, P.token, OLD);
    ok(base.stops === undefined, 'stops: older Rider app gets no new estimate field');
    const baseFare = base.options.find(o => o.type === 'car').fare;
    r = await call('POST', '/fare/estimate', { pickup, drop, stops: [stop1] }, P.token, OLD);
    ok(r.options.find(o => o.type === 'car').fare === baseFare && r.stops === undefined, 'stops: older Rider app sending stops is ignored (normal fare)');
    r = await call('POST', '/fare/estimate', { pickup, drop }, P.token, NEW);
    ok(r.stops && r.stops.enabled && r.stops.max === 2 && r.stops.fee === 30 && r.stops.count === 0 && r.options.find(o => o.type === 'car').fare === baseFare, 'stops: new Rider app sees the rules, no stop = normal fare');
    r = await call('POST', '/fare/estimate', { pickup, drop, stops: [stop1] }, P.token, NEW);
    const f1 = r.options.find(o => o.type === 'car').fare;
    ok(r.stops.count === 1 && r.stops.feeTotal === 30 && f1 >= baseFare + 30 && r.distanceKm >= base.distanceKm, `stops: one stop adds the fee and the longer route (${baseFare} -> ${f1})`);
    r = await call('POST', '/fare/estimate', { pickup, drop, stops: [stop1, stop2] }, P.token, NEW);
    const f2 = r.options.find(o => o.type === 'car').fare;
    ok(r.stops.count === 2 && r.stops.feeTotal === 60 && f2 >= baseFare + 60, `stops: two stops add Rs 60 fee (${f2})`);
    r = await call('POST', '/fare/estimate', { pickup, drop, stops: [stop1, stop2, stop1] }, P.token, NEW); ok(r.status === 400, 'stops: three stops refused');
    r = await call('POST', '/fare/estimate', { pickup, drop, stops: [{ name: 'x', lat: pickup.lat, lng: pickup.lng }] }, P.token, NEW); ok(r.status === 400, 'stops: a stop on top of the pickup refused');
    r = await call('POST', '/fare/estimate', { pickup, drop, stops: [{ name: 'x', lat: 'a', lng: 1 }] }, P.token, NEW); ok(r.status === 400, 'stops: a stop without coordinates refused');
    r = await call('POST', '/fare/estimate', { pickup, drop, stops: 'Skardu' }, P.token, NEW); ok(r.status === 400, 'stops: stops must be a list');

    // ---- book + captain ----
    await call('POST', '/captain/status', { online: true, location: { lat: pickup.lat, lng: pickup.lng } }, C.token);
    r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car', stops: [stop1, stop2, stop1] }, P.token, NEW); ok(r.status === 400, 'stops: booking with three stops refused');
    r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car', stops: [stop1] }, P.token, NEW);
    const ride = r.ride;
    ok(ride && ride.stops && ride.stops.length === 1 && ride.stopFee === 30 && ride.fare === f1, 'stops: ride saved with its stop, fee and the quoted fare');
    r = await call('GET', '/captain/requests', null, C.token, OLD);
    ok(!(r.requests || []).some(x => String(x.id) === String(ride.id)), 'stops: older Captain app does not see a ride with stops');
    r = await call('POST', `/captain/rides/${ride.id}/accept`, {}, C.token, OLD);
    ok(r.status === 409, 'stops: older Captain app cannot accept a ride with stops');
    r = await call('GET', '/captain/requests', null, C.token, NEW);
    const req = (r.requests || []).find(x => String(x.id) === String(ride.id));
    ok(req && req.stops && req.stops.length === 1 && req.stops[0].name === 'Skardu Bazaar' && req.fare === f1, 'stops: new Captain app sees the stop and the full fare');
    r = await call('POST', `/rides/${ride.id}/cancel`, {}, P.token, NEW);

    // a normal ride is unchanged for old captains
    r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token, NEW);
    const plain = r.ride;
    ok(plain && plain.stops === undefined && plain.fare === baseFare, 'stops: a ride without stops has no new fields, normal fare');
    r = await call('GET', '/captain/requests', null, C.token, OLD);
    ok((r.requests || []).some(x => String(x.id) === String(plain.id) && x.stops === undefined), 'stops: older Captain app still sees normal rides');
    await call('POST', `/rides/${plain.id}/cancel`, {}, P.token, NEW);

    // ---- full ride: captain earns the whole fare (stop fee included) ----
    r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car', stops: [stop1, stop2] }, P.token, LITE);
    let ride2 = r.ride;
    ok(ride2 && ride2.stops.length === 2 && ride2.stopFee === 60 && ride2.fare === f2 && !ride2.discount, 'stops: two-stop ride booked, no discount');
    r = await call('POST', `/captain/rides/${ride2.id}/accept`, {}, C.token, LITE);
    ok(r.ride && r.ride.status === 'accepted' && r.ride.stops.length === 2, 'stops: new Captain app accepts it and sees both stops in order');
    ok(r.ride.stops[0].name === 'Skardu Bazaar' && r.ride.stops[1].name === 'Sadpara Road', 'stops: stops stay in the rider\'s order');
    await call('POST', `/captain/rides/${ride2.id}/status`, { status: 'arriving' }, C.token, LITE);
    await call('POST', `/captain/rides/${ride2.id}/status`, { status: 'ontrip' }, C.token, LITE);
    r = await call('POST', `/captain/rides/${ride2.id}/status`, { status: 'completed' }, C.token, LITE);
    ride2 = r.ride;
    const doc = await mongoose.connection.db.collection('rides').findOne({ _id: new mongoose.Types.ObjectId(ride2.id) });
    ok(ride2 && ride2.status === 'completed' && doc.fare === f2 && doc.commission != null && doc.commission < doc.fare && doc.fare - doc.commission > 0, `stops: completed, fare ${doc && doc.fare}, commission ${doc && doc.commission}: captain keeps the rest`);
    ok(doc.fare - doc.commission >= (doc.fare - Math.round(doc.fare * 0.5)), 'stops: commission is only the normal % (captain never earns less because of stops)');

    // ---- admin: live numbers, switch off ----
    r = await call('GET', '/admin/stops-settings', null, A);
    ok(r.live.total >= 2 && r.live.completed30d >= 1 && r.live.stopFees30d >= 60, 'stops: admin live numbers count the rides with stops');
    await call('PUT', '/admin/stops-settings', { enabled: false }, A);
    r = await call('POST', '/fare/estimate', { pickup, drop, stops: [stop1] }, P.token, NEW);
    ok(r.status === 200 && r.stops === undefined && r.options.find(o => o.type === 'car').fare === baseFare, 'stops: switched off = no stops info in the estimate');
    r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car', stops: [stop1] }, P.token, NEW);
    ok(r.status === 400 && /switched off/.test(r.error || ''), 'stops: switched off = booking with stops refused with a clear message');
    r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token, NEW);
    ok(r.status === 201 && !r.ride.stops && r.ride.fare === baseFare, 'stops: switched off = a normal booking still works at the normal fare');
    await cancelActive();
  } finally {
    await cancelActive().catch(() => {});
    if (prev) await call('PUT', '/admin/stops-settings', prev, A);
    if (prevRw) await call('PUT', '/admin/rewards/settings', prevRw, A);
    if (prevSg) await call('PUT', '/admin/surge', prevSg, A);
  }
};
