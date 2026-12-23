// 24 Dec 2026 "Share trip link + safety check-in" (src/share.js) end-to-end: header gating, private link (no phone / fare),
// revoke, expiry after the trip, check-in (car stood still -> ask -> ok / help / no reply -> admin alerts), captain flags,
// admin settings + 401, switched off, captain earnings untouched. Called from flow.js.
const mongoose = require('mongoose');

module.exports = async function shareTest({ ok, BASE, P, C, pickup, drop }) {
  const call = async (method, path, body, token, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  };
  const NEW = { 'X-SR-Features': 'chat,call,rewards,manualpay,waitotp,surge,cnicauto,offerfare,schedule,places,stops,share' }; // Rider 2.3.12 / Captain 1.1.13
  const OLD = { 'X-SR-Features': 'chat,call,rewards,manualpay,waitotp,surge,cnicauto,offerfare,schedule,places,stops' };       // Rider 2.3.11 / Captain 1.1.12
  const LITE = { 'X-SR-Features': 'share' }; // no waiting charge / ride code, so the test can run a ride quickly
  if (!process.env.ADMIN_PASSWORD || !process.env.MONGO_URI) { ok(false, 'ADMIN_PASSWORD + MONGO_URI needed for share tests'); return; }
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB || 'skarduride' });
  const rides = mongoose.connection.db.collection('rides');
  const oid = id => new mongoose.Types.ObjectId(id);
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  const prev = (await call('GET', '/admin/share-settings', null, A)).settings;
  const prevRw = (await call('GET', '/admin/rewards/settings', null, A)).settings;
  const prevSg = (await call('GET', '/admin/surge', null, A)).settings;
  const cancelActive = async () => { for (const h of [NEW, LITE, OLD]) { const a = await call('GET', '/rides/active', null, P.token, h); if (a.ride) await call('POST', `/rides/${a.ride.id}/cancel`, {}, P.token, h); } };
  const MIN = 60e3;
  try {
    await call('PUT', '/admin/rewards/settings', { riderEnabled: false }, A);
    await call('PUT', '/admin/surge', { enabled: false }, A);
    await call('PUT', '/admin/share-settings', { enabled: true, checkInEnabled: true, afterEndMin: 30, stopMin: 5, overrunMin: 15, snoozeMin: 10, escalateMin: 3 }, A);
    await cancelActive();

    // ---- admin ----
    let r = await call('GET', '/admin/share-settings'); ok(r.status === 401, 'share: admin settings need admin login (401)');
    r = await call('PUT', '/admin/share-settings', { stopMin: 9 }); ok(r.status === 401, 'share: admin save needs admin login (401)');
    r = await call('GET', '/admin/safety-alerts'); ok(r.status === 401, 'share: admin safety alerts need admin login (401)');
    r = await call('POST', '/admin/safety-alerts/000000000000000000000000/resolve', {}); ok(r.status === 401, 'share: admin resolve needs admin login (401)');
    r = await call('GET', '/admin/share-settings', null, A);
    ok(r.defaults && r.defaults.stopMin === 5 && r.defaults.overrunMin === 15 && r.defaults.escalateMin === 3 && r.defaults.afterEndMin === 30 && r.live && typeof r.live.sharedTotal === 'number', 'share: admin settings + defaults (still 5 min, late +15, no-reply 3 min, link +30 min) + live numbers');
    r = await call('PUT', '/admin/share-settings', { stopMin: 1 }, A); ok(r.status === 400, 'share: standing-still check below 2 min refused');
    r = await call('PUT', '/admin/share-settings', { escalateMin: 99 }, A); ok(r.status === 400, 'share: no-reply alert above 30 min refused');

    // ---- book, accept (arriving) ----
    await call('POST', '/captain/status', { online: true, location: { lat: pickup.lat, lng: pickup.lng } }, C.token);
    r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token, LITE);
    let ride = r.ride;
    ok(ride && ride.id, 'share: ride booked');
    ok(ride.share && ride.share.available === true && ride.share.active === false, 'share: new Rider app sees share is available, not shared yet (even while searching)');
    r = await call('POST', `/captain/rides/${ride.id}/accept`, {}, C.token, LITE);
    ok(r.ride && r.ride.status === 'accepted', 'share: captain accepted');
    await call('POST', '/captain/location', { location: { lat: pickup.lat + 0.001, lng: pickup.lng + 0.001 } }, C.token);

    // old apps: nothing new
    r = await call('POST', `/rides/${ride.id}/share`, {}, P.token, OLD); ok(r.status === 400, 'share: older Rider app cannot create a link');
    r = await call('POST', `/rides/${ride.id}/checkin`, { answer: 'ok' }, P.token, OLD); ok(r.status === 400, 'share: older Rider app cannot answer a check-in');
    r = await call('GET', `/rides/${ride.id}`, null, P.token, OLD);
    ok(r.ride && r.ride.share === undefined && r.ride.checkIn === undefined, 'share: older Rider app gets no new fields on the ride');
    r = await call('GET', `/rides/${ride.id}`, null, C.token, OLD);
    ok(r.ride && r.ride.share === undefined && r.ride.checkIn === undefined, 'share: older Captain app gets no new fields on the ride');
    r = await call('POST', `/rides/${ride.id}/share`, {}, C.token, LITE); ok(r.status === 404, 'share: the captain cannot create the rider\'s link');

    // ---- share link ----
    r = await call('POST', `/rides/${ride.id}/share`, {}, P.token, LITE);
    const url = r.url;
    ok(r.status === 200 && /\/t\/[A-Za-z0-9_-]{20,40}$/.test(url || ''), 'share: rider gets a long random link ' + url);
    const token = (url || '').split('/t/')[1];
    ok(r.ride && r.ride.share && r.ride.share.active === true && r.ride.share.url === url, 'share: ride now shows the link as active');
    const again = await call('POST', `/rides/${ride.id}/share`, {}, P.token, LITE);
    ok(again.url === url, 'share: asking again gives the same link');
    const pub = await fetch(BASE + '/share/' + token); const pj = await pub.json();
    ok(pub.status === 200 && pj.status === 'accepted' && pj.captain && pj.captain.name && pj.captain.vehicle && pj.captain.vehicle.plate && pj.pickup && pj.drop, 'share: anyone with the link sees status, captain, car + plate, route (no login)');
    ok(pj.captain.location && pj.eta && pj.eta.target === 'pickup', 'share: public page has the live car position and ETA');
    const raw = JSON.stringify(pj);
    ok(!/phone|fare|payment|commission|\"id\"|\"_id\"|email|token/i.test(raw) && !raw.includes(P.user.phone) && !raw.includes(C.user.phone), 'share: public data has no phone numbers, fare, payment, ids or token');
    ok(pj.captain.name.indexOf(' ') < 0 && pj.rider.indexOf(' ') < 0, 'share: only first names are public');
    r = await call('GET', '/share/not-a-real-token-123456789'); ok(r.status === 404, 'share: unknown link = 404');
    r = await call('GET', '/share/short'); ok(r.status === 404, 'share: malformed link = 404');
    r = await call('GET', `/rides/${ride.id}`, null, C.token, LITE);
    ok(r.ride.share && r.ride.share.active === true && !r.ride.share.url, 'share: captain app learns the trip is shared (no link given)');
    r = await call('GET', `/rides/${ride.id}`, null, P.token, LITE);
    // revoke + new link
    r = await call('DELETE', `/rides/${ride.id}/share`, null, P.token, LITE);
    ok(r.ride && r.ride.share.active === false, 'share: rider can stop sharing');
    ok((await fetch(BASE + '/share/' + token)).status === 404, 'share: stopped link no longer works');
    r = await call('POST', `/rides/${ride.id}/share`, {}, P.token, LITE);
    ok(r.url && r.url !== url, 'share: sharing again makes a NEW link');
    const url2 = r.url, token2 = url2.split('/t/')[1];
    ok((await fetch(BASE + '/share/' + token2)).status === 200, 'share: the new link works');
    const doc0 = await rides.findOne({ _id: oid(ride.id) });
    ok(doc0.share && doc0.share.views >= 1, 'share: view counter counts opens');

    // ---- trip: check-in ----
    await call('POST', `/captain/rides/${ride.id}/status`, { status: 'arriving' }, C.token, LITE);
    await call('POST', `/captain/rides/${ride.id}/status`, { status: 'ontrip' }, C.token, LITE);
    await call('POST', '/captain/location', { location: { lat: pickup.lat + 0.002, lng: pickup.lng + 0.002 } }, C.token);
    r = await call('GET', '/rides/active', null, P.token, LITE);
    ok(r.ride && r.ride.status === 'ontrip' && r.ride.checkIn && r.ride.checkIn.pending === false, 'share: a moving / just started trip is not asked');
    // the car has stood at the same spot for 10 min
    await rides.updateOne({ _id: oid(ride.id) }, { $set: { 'checkIn.anchor.at': new Date(Date.now() - 10 * MIN) } });
    await call('POST', '/captain/location', { location: { lat: pickup.lat + 0.002, lng: pickup.lng + 0.002 } }, C.token); // fresh position, same place
    r = await call('GET', '/rides/active', null, P.token, OLD);
    ok(r.ride && r.ride.checkIn === undefined, 'share: older Rider app is never asked (no field)');
    r = await call('GET', '/rides/active', null, P.token, LITE);
    ok(r.ride.checkIn && r.ride.checkIn.pending === true && r.ride.checkIn.reason === 'stopped', 'share: car stood still 10 min -> rider is asked "are you OK?"');
    r = await call('GET', `/rides/${ride.id}`, null, C.token, LITE);
    ok(r.ride.checkIn && r.ride.checkIn.pending === true && r.ride.checkIn.reason === undefined, 'share: captain app sees a check-in is waiting (nothing more)');
    r = await call('POST', `/rides/${ride.id}/checkin`, { answer: 'maybe' }, P.token, LITE); ok(r.status === 400, 'share: check-in answer must be ok or help');
    r = await call('POST', `/rides/${ride.id}/checkin`, { answer: 'ok' }, C.token, LITE); ok(r.status === 404, 'share: only the rider answers a check-in');
    r = await call('POST', `/rides/${ride.id}/checkin`, { answer: 'ok' }, P.token, LITE);
    ok(r.ok && r.ride.checkIn && r.ride.checkIn.pending === false, 'share: "I am OK" closes the check-in');
    r = await call('GET', '/rides/active', null, P.token, LITE);
    ok(r.ride.checkIn.pending === false, 'share: not asked again during the quiet time');
    let alerts = (await call('GET', '/admin/safety-alerts', null, A)).alerts || [];
    ok(!alerts.some(a => String(a.ride && a.ride.id) === String(ride.id)), 'share: "I am OK" makes no safety alert');
    // help
    r = await call('POST', `/rides/${ride.id}/checkin`, { answer: 'help' }, P.token, LITE);
    ok(r.ok, 'share: "I need help" accepted (also without a question)');
    alerts = (await call('GET', '/admin/safety-alerts', null, A)).alerts || [];
    const help = alerts.find(a => String(a.ride && a.ride.id) === String(ride.id) && a.kind === 'help');
    ok(help && help.status === 'open' && help.rider && help.rider.phone === P.user.phone && help.captain && help.captain.plate && help.location, 'share: admin sees the help alert with rider, captain, plate and car position');
    await call('POST', `/rides/${ride.id}/checkin`, { answer: 'help' }, P.token, LITE);
    alerts = (await call('GET', '/admin/safety-alerts', null, A)).alerts || [];
    ok(alerts.filter(a => String(a.ride && a.ride.id) === String(ride.id) && a.kind === 'help').length === 1, 'share: pressing help twice makes one alert');
    r = await call('POST', `/admin/safety-alerts/${help.id}/resolve`, { note: 'called rider, fine' }, A); ok(r.ok, 'share: admin marks the alert handled');
    r = await call('POST', `/admin/safety-alerts/${help.id}/resolve`, {}, A); ok(r.status === 404, 'share: a handled alert cannot be handled twice');
    // no reply
    await rides.updateOne({ _id: oid(ride.id) }, { $set: { 'checkIn.snoozeUntil': new Date(Date.now() - MIN), 'checkIn.anchor.at': new Date(Date.now() - 10 * MIN) } });
    await call('POST', '/captain/location', { location: { lat: pickup.lat + 0.002, lng: pickup.lng + 0.002 } }, C.token);
    r = await call('GET', '/rides/active', null, P.token, LITE);
    ok(r.ride.checkIn.pending === true, 'share: asked again after the quiet time');
    await rides.updateOne({ _id: oid(ride.id) }, { $set: { 'checkIn.askedAt': new Date(Date.now() - 4 * MIN) } });
    alerts = (await call('GET', '/admin/safety-alerts', null, A)).alerts || [];
    const nr = alerts.find(a => String(a.ride && a.ride.id) === String(ride.id) && a.kind === 'no_reply');
    ok(nr && nr.status === 'open' && nr.reason === 'stopped', 'share: no answer for 3+ min -> "no reply" alert in admin');
    alerts = (await call('GET', '/admin/safety-alerts', null, A)).alerts || [];
    ok(alerts.filter(a => String(a.ride && a.ride.id) === String(ride.id) && a.kind === 'no_reply').length === 1, 'share: one no-reply alert per check-in');
    r = await call('GET', '/admin/rides', null, A);
    const arow = (r.rides || []).find(x => String(x.id) === String(ride.id));
    ok(arow && arow.safety && arow.safety.shared === true && arow.safety.checkIns >= 2, 'share: admin ride list shows shared + check-ins');
    r = await call('GET', '/admin/share-settings', null, A);
    ok(r.live.sharedTotal >= 1 && r.live.checkIns24h >= 1 && r.live.helpOpen >= 1, 'share: admin live numbers count shares, check-ins and open alerts');

    // ---- finish: captain earnings untouched ----
    r = await call('POST', `/captain/rides/${ride.id}/status`, { status: 'completed' }, C.token, LITE);
    ok(r.ride && r.ride.status === 'completed', 'share: trip completed');
    const doc = await rides.findOne({ _id: oid(ride.id) });
    ok(doc.commission != null && doc.commission < doc.fare && doc.fare - doc.commission > 0 && !doc.discount, `share: normal fare ${doc.fare}, commission ${doc.commission}: captain earns as usual`);
    ok((await fetch(BASE + '/share/' + token2)).status === 200, 'share: link still works right after the trip (family sees "finished")');
    const fin = await (await fetch(BASE + '/share/' + token2)).json();
    ok(fin.ended === true && fin.status === 'completed' && !fin.captain.location, 'share: finished trip shows no live position');
    r = await call('POST', `/rides/${ride.id}/share`, {}, P.token, LITE); ok(r.status === 400, 'share: a finished trip cannot start sharing');
    await rides.updateOne({ _id: oid(ride.id) }, { $set: { 'times.completed': new Date(Date.now() - 31 * MIN) } });
    ok((await fetch(BASE + '/share/' + token2)).status === 404, 'share: link is gone 30 min after the trip');

    // ---- late trip (overrun) ----
    r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token, LITE);
    const ride2 = r.ride;
    await call('POST', `/captain/rides/${ride2.id}/accept`, {}, C.token, LITE);
    await call('POST', `/captain/rides/${ride2.id}/status`, { status: 'arriving' }, C.token, LITE);
    await call('POST', `/captain/rides/${ride2.id}/status`, { status: 'ontrip' }, C.token, LITE);
    await rides.updateOne({ _id: oid(ride2.id) }, { $set: { 'times.ontrip': new Date(Date.now() - 90 * MIN), durationMin: 10 } });
    await call('POST', '/captain/location', { location: { lat: pickup.lat + 0.01, lng: pickup.lng + 0.01 } }, C.token);
    r = await call('GET', '/rides/active', null, P.token, LITE);
    ok(r.ride.checkIn && r.ride.checkIn.pending === true && r.ride.checkIn.reason === 'overrun', 'share: trip far longer than estimated -> rider is asked');
    // check-in switched off
    await call('PUT', '/admin/share-settings', { checkInEnabled: false }, A);
    await rides.updateOne({ _id: oid(ride2.id) }, { $set: { 'checkIn.pending': false, 'checkIn.snoozeUntil': null } });
    r = await call('GET', '/rides/active', null, P.token, LITE);
    ok(!r.ride.checkIn || r.ride.checkIn.pending !== true, 'share: check-in switched off = nobody is asked');
    await call('PUT', '/admin/share-settings', { checkInEnabled: true }, A);

    // ---- switched off ----
    r = await call('POST', `/rides/${ride2.id}/share`, {}, P.token, LITE); const tok3 = (r.url || '').split('/t/')[1];
    ok(r.status === 200 && tok3, 'share: link made on the second ride');
    await call('PUT', '/admin/share-settings', { enabled: false }, A);
    r = await call('POST', `/rides/${ride2.id}/share`, {}, P.token, LITE); ok(r.status === 400 && /switched off/.test(r.error || ''), 'share: switched off = no new links (clear message)');
    ok((await fetch(BASE + '/share/' + tok3)).status === 404, 'share: switched off = existing links stop working');
    r = await call('GET', `/rides/${ride2.id}`, null, P.token, LITE); ok(r.ride.share === undefined && r.ride.checkIn === undefined, 'share: switched off = apps get no share / check-in fields');
    await call('PUT', '/admin/share-settings', { enabled: true }, A);
    // an ontrip ride cannot be cancelled by the rider: finish it so the shared test captain / rider are free for the next suites
    await call('POST', `/captain/rides/${ride2.id}/status`, { status: 'completed' }, C.token, LITE);
    await cancelActive();
  } finally {
    await cancelActive().catch(() => {});
    if (prev) await call('PUT', '/admin/share-settings', prev, A);
    if (prevRw) await call('PUT', '/admin/rewards/settings', prevRw, A);
    if (prevSg) await call('PUT', '/admin/surge', prevSg, A);
  }
};
