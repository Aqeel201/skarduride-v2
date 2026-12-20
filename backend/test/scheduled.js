// 21 Dec 2026 "Scheduled rides" (src/scheduled.js) end-to-end: admin config, estimate window, booking checks (notice, window,
// clash, per-rider limit, header gating), cancel, dispatch into a normal ride (captain sees it, scheduledFor, accept, money),
// rider busy -> retry / missed, switched off, old apps. Called from flow.js.
const mongoose = require('mongoose');

module.exports = async function scheduledTest({ ok, BASE, P, C, pickup, drop }) {
  const call = async (method, path, body, token, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  };
  const NEW = { 'X-SR-Features': 'chat,call,rewards,manualpay,waitotp,surge,offerfare,schedule' }; // Rider 2.3.9
  const OLD = { 'X-SR-Features': 'chat,call,rewards,manualpay,waitotp,surge,offerfare' };          // Rider 2.3.7
  if (!process.env.ADMIN_PASSWORD || !process.env.MONGO_URI) { ok(false, 'ADMIN_PASSWORD + MONGO_URI needed for scheduled tests'); return; }
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB || 'skarduride' });
  const sched = mongoose.connection.db.collection('scheduledrides');
  const rides = mongoose.connection.db.collection('rides');
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  const prev = (await call('GET', '/admin/scheduled-settings', null, A)).settings;
  const prevRw = (await call('GET', '/admin/rewards/settings', null, A)).settings;
  const prevSg = (await call('GET', '/admin/surge', null, A)).settings;
  const MIN = 60e3;
  const at = m => new Date(Date.now() + m * MIN).toISOString();
  const book = (when, h = NEW, extra = {}) => call('POST', '/scheduled-rides', { pickup, drop, vehicleType: 'car', when, ...extra }, P.token, h);
  const clear = () => sched.deleteMany({ passenger: new mongoose.Types.ObjectId(P.user.id) });
  try {
    await call('PUT', '/admin/rewards/settings', { riderEnabled: false }, A);
    await call('PUT', '/admin/surge', { enabled: false }, A);
    await call('PUT', '/admin/scheduled-settings', { enabled: true, minLeadMin: 30, maxDays: 7, dispatchLeadMin: 15, maxPerRider: 3, graceMin: 10 }, A);
    await clear();
    // clean slate: no active ride for the shared rider
    const act = await call('GET', '/rides/active', null, P.token, NEW);
    if (act.ride) await call('POST', `/rides/${act.ride.id}/cancel`, {}, P.token, NEW);
    await call('POST', '/captain/status', { online: true, location: { lat: pickup.lat, lng: pickup.lng } }, C.token);

    // ---- admin config ----
    let r = await call('GET', '/admin/scheduled-settings', null, A);
    ok(r.settings && r.defaults && r.defaults.minLeadMin === 30 && r.defaults.maxDays === 7 && r.defaults.dispatchLeadMin === 15 && r.defaults.maxPerRider === 3, 'scheduled: admin settings + defaults (30 min notice, 7 days, alert 15 min before, 3 per rider)');
    r = await call('GET', '/admin/scheduled-settings'); ok(r.status === 401, 'scheduled: admin settings need admin login');
    r = await call('GET', '/admin/scheduled-rides'); ok(r.status === 401, 'scheduled: admin list needs admin login');
    r = await call('PUT', '/admin/scheduled-settings', { minLeadMin: 2 }, A); ok(r.status === 400, 'scheduled: minimum notice below 10 min refused');
    r = await call('PUT', '/admin/scheduled-settings', { maxDays: 99 }, A); ok(r.status === 400, 'scheduled: more than 30 days ahead refused');
    r = await call('PUT', '/admin/scheduled-settings', { dispatchLeadMin: 45 }, A); ok(r.status === 400, 'scheduled: alert lead must be smaller than minimum notice');

    // ---- estimate + header gating ----
    r = await call('POST', '/fare/estimate', { pickup, drop }, P.token, NEW);
    ok(r.schedule && r.schedule.enabled && r.schedule.minLeadMin === 30 && r.schedule.maxDays === 7 && r.schedule.dispatchLeadMin === 15, 'estimate: schedule window for apps with the schedule feature');
    const normal = r.options.find(o => o.type === 'car').fare;
    r = await call('POST', '/fare/estimate', { pickup, drop }, P.token, OLD);
    ok(!r.schedule && r.options.find(o => o.type === 'car').fare === normal, 'estimate: older apps get no schedule info and the same fare');
    r = await book(at(120), OLD);
    ok(r.status === 400 && /update the app/.test(r.error), 'booking: an older app cannot schedule');
    r = await call('POST', '/scheduled-rides', { pickup, drop, vehicleType: 'car', when: at(120) });
    ok(r.status === 401, 'booking: needs a login');

    // ---- booking checks ----
    r = await book(at(10)); ok(r.status === 400 && r.code === 'tooSoon', 'booking: less than 30 min ahead refused');
    r = await book(at(8 * 24 * 60)); ok(r.status === 400 && r.code === 'tooFar', 'booking: more than 7 days ahead refused');
    r = await book('nonsense'); ok(r.status === 400, 'booking: nonsense time refused');
    r = await book(at(120), NEW, { vehicleType: 'plane' }); ok(r.status === 400, 'booking: bad vehicle refused');
    r = await book(at(120), NEW, { drop: { ...pickup } }); ok(r.status === 400, 'booking: pickup = drop refused');
    r = await book(at(120));
    const s1 = r.scheduled;
    ok(r.status === 201 && s1 && s1.status === 'scheduled' && s1.fare === normal && s1.vehicleType === 'car' && new Date(s1.dispatchAt).getTime() === new Date(s1.when).getTime() - 15 * MIN, `booking: 2 h ahead saved at the normal fare Rs ${normal}, captains alerted 15 min before`);
    r = await book(at(135)); ok(r.status === 400 && r.code === 'clash', 'booking: another ride within 45 min refused');
    r = await call('GET', '/captain/requests', null, C.token, NEW);
    ok(!(r.requests || []).some(x => x.scheduledFor), 'a booking for later is NOT visible to captains yet');
    r = await call('GET', '/rides/active', null, P.token, NEW);
    ok(!r.ride, 'a booking for later does not block the rider from a normal ride');

    // ---- list + cancel ----
    r = await call('GET', '/scheduled-rides', null, P.token, NEW);
    ok(r.scheduled && r.scheduled.length === 1 && r.scheduled[0].id === s1.id, 'list: rider sees the upcoming booking');
    r = await call('GET', '/scheduled-rides', null, C.token, NEW);
    ok(r.scheduled && r.scheduled.length === 0, "list: another user does not see someone else's booking");
    r = await call('POST', `/scheduled-rides/${s1.id}/cancel`, {}, C.token, NEW); ok(r.status === 404, 'cancel: only the rider can cancel');
    r = await call('POST', `/scheduled-rides/${s1.id}/cancel`, {}, P.token, NEW);
    ok(r.status === 200 && r.scheduled.status === 'cancelled', 'cancel: free before dispatch');
    r = await call('GET', '/scheduled-rides', null, P.token, NEW); ok(r.scheduled.length === 0, 'cancel: gone from the list');
    r = await call('POST', `/scheduled-rides/${s1.id}/cancel`, {}, P.token, NEW); ok(r.status === 200 && r.scheduled.status === 'cancelled', 'cancel: twice is harmless');

    // ---- per-rider limit ----
    const ids = [];
    for (const m of [60, 130, 200]) { r = await book(at(m)); ok(r.status === 201, `limit: booking ${ids.length + 1} accepted`); ids.push(r.scheduled && r.scheduled.id); }
    r = await book(at(400)); ok(r.status === 400 && r.code === 'tooMany', 'limit: 4th scheduled ride refused');
    r = await call('GET', '/admin/scheduled-rides', null, A);
    ok(r.rides && r.rides.filter(x => x.status === 'scheduled').length >= 3 && r.live.upcoming >= 3 && r.rides.every(x => !x.passenger || !x.passenger.otp), 'admin list: upcoming bookings with rider');
    for (const id of ids) await call('POST', `/scheduled-rides/${id}/cancel`, {}, P.token, NEW);

    // ---- dispatch into a normal ride ----
    r = await book(at(45)); const s2 = r.scheduled;
    ok(r.status === 201, 'dispatch: booking 45 min ahead');
    r = await call('GET', '/rides/active', null, P.token, NEW); ok(!r.ride, 'dispatch: nothing yet (alert is 30 min from now)');
    await sched.updateOne({ _id: new mongoose.Types.ObjectId(s2.id) }, { $set: { dispatchAt: new Date(Date.now() - MIN), when: new Date(Date.now() + 14 * MIN) } }); // time passes
    await new Promise(x => setTimeout(x, 21 * 1000)); // sweep runs at most every 20 s per instance
    await call('GET', '/rides/active', null, P.token, NEW); // this poll runs the sweep, the next one sees the ride
    await new Promise(x => setTimeout(x, 1500));
    r = await call('GET', '/rides/active', null, P.token, NEW);
    const ride = r.ride;
    ok(ride && ride.status === 'searching' && ride.fareFull === normal && ride.scheduledFor && !ride.discount, 'dispatch: the booking became a normal searching ride at the quoted fare, with scheduledFor');
    r = await call('GET', '/scheduled-rides', null, P.token, NEW);
    ok(r.scheduled.length === 1 && r.scheduled[0].status === 'dispatched' && r.scheduled[0].rideId === ride.id, 'dispatch: list shows it as started with its ride');
    r = await call('POST', `/scheduled-rides/${s2.id}/cancel`, {}, P.token, NEW);
    ok(r.status === 400 && r.ride === ride.id, 'dispatch: cancel from the list is refused once captains are alerted (use the ride)');
    r = await call('GET', '/captain/requests', null, C.token, NEW);
    const req = (r.requests || []).find(x => x.id === ride.id);
    ok(req && req.fare === normal && req.scheduledFor, 'dispatch: captain sees the request with the pickup time');
    r = await call('GET', '/captain/requests', null, C.token, OLD);
    ok((r.requests || []).some(x => x.id === ride.id && x.fare === normal), 'dispatch: an older Captain app just sees a normal request');
    r = await call('POST', `/captain/rides/${ride.id}/accept`, {}, C.token, NEW);
    ok(r.status === 200 && r.ride && r.ride.status === 'accepted' && r.ride.scheduledFor, 'dispatch: captain accepts like any ride');
    r = await call('POST', `/rides/${ride.id}/cancel`, {}, P.token, NEW);
    ok(r.status === 200 && r.ride.status === 'cancelled', 'dispatch: after dispatch the normal ride cancel applies');
    const dbRide = await rides.findOne({ _id: new mongoose.Types.ObjectId(ride.id) });
    ok(dbRide && dbRide.fare === normal && !dbRide.discount && dbRide.payment.method === 'cash', 'dispatch: stored fare = quoted fare, cash, no discount (captain earning unchanged)');

    // ---- rider busy: wait, then missed ----
    r = await book(at(45)); const s3 = r.scheduled;
    r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token, NEW); const busy = r.ride;
    ok(r.status === 201, 'busy: rider starts a normal ride');
    await sched.updateOne({ _id: new mongoose.Types.ObjectId(s3.id) }, { $set: { dispatchAt: new Date(Date.now() - MIN), when: new Date(Date.now() + 14 * MIN) } });
    await new Promise(x => setTimeout(x, 21 * 1000));
    r = await call('GET', '/scheduled-rides', null, P.token, NEW);
    ok(r.scheduled.some(x => x.id === s3.id && x.status === 'scheduled'), 'busy: still waiting while the pickup time has not passed');
    await sched.updateOne({ _id: new mongoose.Types.ObjectId(s3.id) }, { $set: { when: new Date(Date.now() - 20 * MIN) } }); // 20 min past pickup, grace is 10
    await new Promise(x => setTimeout(x, 21 * 1000));
    await call('GET', '/scheduled-rides', null, P.token, NEW);
    const miss = await sched.findOne({ _id: new mongoose.Types.ObjectId(s3.id) });
    ok(miss && miss.status === 'missed', 'busy: marked missed after the grace period');
    await call('POST', `/rides/${busy.id}/cancel`, {}, P.token, NEW);

    // ---- switched off ----
    await call('PUT', '/admin/scheduled-settings', { enabled: false }, A);
    r = await call('POST', '/fare/estimate', { pickup, drop }, P.token, NEW); ok(!r.schedule, 'switched off: estimate shows no schedule');
    r = await book(at(120)); ok(r.status === 400 && /switched off/.test(r.error), 'switched off: booking refused');
    await call('PUT', '/admin/scheduled-settings', { enabled: true }, A);
  } finally {
    await call('PUT', '/admin/scheduled-settings', { enabled: prev.enabled, minLeadMin: prev.minLeadMin, maxDays: prev.maxDays, dispatchLeadMin: prev.dispatchLeadMin, maxPerRider: prev.maxPerRider, graceMin: prev.graceMin }, A);
    await call('PUT', '/admin/rewards/settings', { riderEnabled: prevRw.riderEnabled }, A);
    await call('PUT', '/admin/surge', { enabled: prevSg.enabled }, A);
    await clear();
    const act = await call('GET', '/rides/active', null, P.token, NEW);
    if (act.ride) await call('POST', `/rides/${act.ride.id}/cancel`, {}, P.token, NEW);
  }
};
