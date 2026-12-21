// 22 Dec 2026 "Saved places (Home / Work) + recent destinations" (src/savedPlaces.js) end-to-end: header gating, Home / Work
// upsert, other places + limit, delete (own only), recent destinations from rides (dedupe, saved left out, clear),
// captain toward-home flag (fare unchanged, old apps unchanged), admin settings + stats + 401, switched off. Called from flow.js.
const mongoose = require('mongoose');

module.exports = async function placesTest({ ok, BASE, P, C, pickup, drop }) {
  const call = async (method, path, body, token, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  };
  const NEW = { 'X-SR-Features': 'chat,call,rewards,manualpay,waitotp,surge,cnicauto,offerfare,schedule,places' }; // Rider 2.3.9 / Captain 1.1.10
  const OLD = { 'X-SR-Features': 'chat,call,rewards,manualpay,waitotp,surge,cnicauto,offerfare,schedule' };        // Rider 2.3.8 / Captain 1.1.9
  if (!process.env.ADMIN_PASSWORD || !process.env.MONGO_URI) { ok(false, 'ADMIN_PASSWORD + MONGO_URI needed for places tests'); return; }
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB || 'skarduride' });
  const db = mongoose.connection.db;
  const places = db.collection('savedplaces'), rides = db.collection('rides'), users = db.collection('users');
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  const prev = (await call('GET', '/admin/saved-places', null, A)).settings;
  const prevRw = (await call('GET', '/admin/rewards/settings', null, A)).settings;
  const prevSg = (await call('GET', '/admin/surge', null, A)).settings;
  const pid = new mongoose.Types.ObjectId(P.user.id), cid = new mongoose.Types.ObjectId(C.user.id);
  const home = { name: 'Kushmarah', lat: 35.2824, lng: 75.6128 };
  const work = { name: 'University of Baltistan', lat: 35.3019, lng: 75.6391 };
  const inserted = [];
  try {
    await call('PUT', '/admin/rewards/settings', { riderEnabled: false }, A);
    await call('PUT', '/admin/surge', { enabled: false }, A);
    await call('PUT', '/admin/saved-places', { enabled: true, maxOther: 2, recentCount: 5, recentDays: 90, towardHome: true, towardHomeMinKm: 1 }, A);
    await places.deleteMany({ user: { $in: [pid, cid] } });
    await users.updateOne({ _id: pid }, { $unset: { placesRecentClearedAt: '' } });

    // ---- admin ----
    let r = await call('GET', '/admin/saved-places');
    ok(r.status === 401, 'places: admin settings need admin login (401)');
    r = await call('PUT', '/admin/saved-places', { maxOther: 3 });
    ok(r.status === 401, 'places: admin save needs admin login (401)');
    r = await call('GET', '/admin/saved-places', null, A);
    ok(r.settings && r.defaults && r.defaults.maxOther === 5 && r.defaults.recentCount === 5 && r.live && typeof r.live.home === 'number', 'places: admin settings + defaults (5 other places, 5 recent) + live numbers');
    r = await call('PUT', '/admin/saved-places', { maxOther: 99 }, A); ok(r.status === 400, 'places: admin limit above 20 refused');
    r = await call('PUT', '/admin/saved-places', { recentDays: 1 }, A); ok(r.status === 400, 'places: admin look-back below 7 days refused');

    // ---- header gating ----
    r = await call('GET', '/places', null, P.token, OLD);
    ok(r.status === 200 && r.enabled === false && r.saved.length === 0, 'places: an older app gets enabled:false and nothing else');
    r = await call('PUT', '/places/home', home, P.token, OLD);
    ok(r.status === 400 && /update the app/.test(r.error), 'places: an older app cannot save');
    r = await call('GET', '/places', null, null, NEW); ok(r.status === 401, 'places: needs a login');

    // ---- Home / Work ----
    r = await call('PUT', '/places/home', home, P.token, NEW);
    ok(r.status === 200 && r.saved.length === 1 && r.saved[0].kind === 'home' && r.saved[0].label === 'Home' && r.saved[0].name === 'Kushmarah', 'places: Home saved');
    r = await call('PUT', '/places/home', { ...home, name: 'Kushmarah (new house)' }, P.token, NEW);
    ok(r.saved.filter(x => x.kind === 'home').length === 1 && r.saved[0].name === 'Kushmarah (new house)', 'places: saving Home again replaces it (only one Home)');
    r = await call('PUT', '/places/work', work, P.token, NEW);
    ok(r.saved.map(x => x.kind).join() === 'home,work', 'places: Work saved, Home listed first');
    r = await call('PUT', '/places/work', { name: 'x', lat: 123, lng: 1 }, P.token, NEW); ok(r.status === 400, 'places: bad coordinates refused');
    r = await call('PUT', '/places/hotel', work, P.token, NEW); ok(r.status === 404, 'places: unknown place type is not a route');

    // ---- other places + limit ----
    r = await call('POST', '/places', { name: 'Satpara Lake', lat: 35.22857, lng: 75.62999 }, P.token, NEW); ok(r.status === 400, 'places: other place needs a name');
    r = await call('POST', '/places', { label: 'Ammi ka ghar', name: 'Hussainabad', lat: 35.3101, lng: 75.6702 }, P.token, NEW);
    ok(r.status === 201 && r.saved.length === 3 && r.saved[2].label === 'Ammi ka ghar', 'places: named place saved');
    r = await call('POST', '/places', { label: 'Gym', name: 'Naya Bazar', lat: 35.2971, lng: 75.6301 }, P.token, NEW);
    r = await call('POST', '/places', { label: 'Third', name: 'Kachura', lat: 35.4298, lng: 75.4569 }, P.token, NEW);
    ok(r.status === 400 && r.code === 'tooMany', 'places: admin limit of 2 other places enforced');
    const other = (await call('GET', '/places', null, P.token, NEW)).saved.find(x => x.label === 'Gym');
    r = await call('DELETE', '/places/' + other.id, null, C.token, NEW);
    ok((await places.countDocuments({ _id: new mongoose.Types.ObjectId(other.id) })) === 1, "places: someone else cannot delete your place");
    r = await call('DELETE', '/places/' + other.id, null, P.token, NEW);
    ok(r.status === 200 && !r.saved.find(x => x.label === 'Gym'), 'places: own place deleted');
    r = await call('DELETE', '/places/work', null, P.token, NEW);
    ok(!r.saved.find(x => x.kind === 'work'), 'places: Work removed');
    r = await call('DELETE', '/places/nonsense', null, P.token, NEW); ok(r.status === 400, 'places: bad id refused');

    // ---- recent destinations (from the rider's own rides) ----
    const now = Date.now();
    const mk = (d, minAgo, extra = {}) => ({ passenger: pid, pickup, drop: d, vehicleType: 'car', fare: 300, status: 'completed', createdAt: new Date(now - minAgo * 60e3), updatedAt: new Date(now - minAgo * 60e3), ...extra });
    const docs = [
      mk({ name: 'Skardu Airport', lat: 35.3355, lng: 75.5361 }, 10),
      mk({ name: 'Airport gate', lat: 35.3359, lng: 75.5362 }, 20),          // same place, 45 m away
      mk({ name: 'Shangrila Resort', lat: 35.42756, lng: 75.45574 }, 30),
      mk({ name: 'Kushmarah', lat: 35.2825, lng: 75.6129 }, 40),              // = saved Home, left out
      mk({ name: 'Cancelled trip', lat: 35.2, lng: 75.7 }, 50, { status: 'cancelled' }),
      mk({ name: 'Old trip', lat: 35.1, lng: 75.8 }, 200 * 24 * 60),          // older than 90 days
    ];
    const ins = await rides.insertMany(docs); inserted.push(...Object.values(ins.insertedIds));
    r = await call('GET', '/places', null, P.token, NEW);
    const names = r.recent.map(x => x.name);
    ok(names[0] === 'Skardu Airport' && r.recent[0].count >= 2 && names.includes('Shangrila Resort'), 'places: recent destinations newest first, near-duplicates merged');
    ok(!names.includes('Kushmarah') && !names.includes('Cancelled trip') && !names.includes('Old trip'), 'places: saved Home, cancelled and old rides left out of recent');
    await call('PUT', '/admin/saved-places', { recentCount: 1 }, A);
    r = await call('GET', '/places', null, P.token, NEW); ok(r.recent.length === 1, 'places: admin recent count respected');
    await call('PUT', '/admin/saved-places', { recentCount: 5 }, A);
    r = await call('POST', '/places/recent/clear', {}, P.token, NEW);
    ok(r.status === 200 && r.recent.length === 0 && r.saved.length >= 1, 'places: Clear recent empties the list, saved places stay');
    ok((await rides.countDocuments({ _id: { $in: inserted } })) === docs.length, 'places: clearing recent never deletes rides');

    // ---- captain: toward home ----
    const act = await call('GET', '/rides/active', null, P.token, NEW);
    if (act.ride) await call('POST', `/rides/${act.ride.id}/cancel`, {}, P.token, NEW);
    await call('POST', '/captain/status', { online: true, location: { lat: pickup.lat, lng: pickup.lng } }, C.token);
    // Captain lives near the airport: a Yadgar Chowk -> Airport trip takes him home.
    r = await call('PUT', '/places/home', { name: 'Near airport', lat: 35.334, lng: 75.540 }, C.token, NEW);
    ok(r.status === 200 && r.saved[0].kind === 'home', 'places: captain saves his Home (same login)');
    const est = await call('POST', '/fare/estimate', { pickup, drop }, P.token, NEW);
    const fareNow = est.options.find(o => o.type === 'car').fare;
    r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token, NEW);
    const ride = r.ride;
    ok(ride && ride.fare === fareNow, 'places: ride booked at the normal fare (saved places change no money)');
    r = await call('GET', '/captain/requests', null, C.token, NEW);
    let req = (r.requests || []).find(x => String(x.id) === String(ride.id));
    ok(req && req.towardHome === true && req.fare === fareNow, 'places: Captain 1.1.10 sees "toward home" on a ride to his home, same fare');
    r = await call('GET', '/captain/requests', null, C.token, OLD);
    req = (r.requests || []).find(x => String(x.id) === String(ride.id));
    ok(req && req.towardHome === undefined && req.fare === fareNow, 'places: older Captain app gets no new field, same fare');
    await call('PUT', '/places/home', { name: 'Satpara', lat: 35.22857, lng: 75.62999 }, C.token, NEW);
    r = await call('GET', '/captain/requests', null, C.token, NEW);
    req = (r.requests || []).find(x => String(x.id) === String(ride.id));
    ok(req && req.towardHome === undefined, 'places: no toward-home flag when the trip goes away from home');
    await call('PUT', '/admin/saved-places', { towardHome: false }, A);
    await call('PUT', '/places/home', { name: 'Near airport', lat: 35.334, lng: 75.540 }, C.token, NEW);
    r = await call('GET', '/captain/requests', null, C.token, NEW);
    req = (r.requests || []).find(x => String(x.id) === String(ride.id));
    ok(req && req.towardHome === undefined, 'places: admin can switch the captain toward-home tag off');
    await call('POST', `/rides/${ride.id}/cancel`, {}, P.token, NEW);

    // ---- admin stats + switched off ----
    r = await call('GET', '/admin/saved-places', null, A);
    ok(r.live.home >= 2 && r.live.users >= 2, 'places: admin sees how many Home / Work places are saved');
    await call('PUT', '/admin/saved-places', { enabled: false }, A);
    r = await call('GET', '/places', null, P.token, NEW); ok(r.enabled === false && r.saved.length === 0, 'places: switched off -> app gets enabled:false');
    r = await call('PUT', '/places/home', home, P.token, NEW); ok(r.status === 400 && /switched off/.test(r.error), 'places: switched off -> cannot save');
    ok((await places.countDocuments({ user: pid })) >= 1, 'places: switching off keeps what riders saved');
  } finally {
    await rides.deleteMany({ _id: { $in: inserted } });
    await places.deleteMany({ user: { $in: [pid, cid] } });
    await users.updateOne({ _id: pid }, { $unset: { placesRecentClearedAt: '' } });
    if (prev) await call('PUT', '/admin/saved-places', prev, A);
    if (prevRw) await call('PUT', '/admin/rewards/settings', prevRw, A);
    if (prevSg) await call('PUT', '/admin/surge', prevSg, A);
  }
};
