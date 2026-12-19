// 19 Dec 2026: Captain background location (Captain 1.1.7+) end-to-end.
// The Captain app's background service posts { location, bg: true } while the app is closed. Checks: the heartbeat is
// stored and the captain shows on the rider's map while it is fresh (< 2 min) and disappears after; the reply tells the
// service to stop once the captain is Offline (and an offline heartbeat never moves him); a foreground poll clears the
// background mark; stale captains are switched Offline (bg service silent > 1 h; anyone > 8 h) and old apps that only
// poll keep the 8 h push window; the requests poll reports online:false so the app can follow. Fakes are DB-seeded at a
// remote point used only by this run and removed at the end.
const mongoose = require('mongoose');

module.exports = async function bglocTest({ ok, BASE, P, C }) {
  const call = async (method, path, body, token) => {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  };
  if (!process.env.ADMIN_PASSWORD || !process.env.MONGO_URI) { ok(false, 'ADMIN_PASSWORD + MONGO_URI needed for bgloc tests'); return; }
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB || 'skarduride' });
  const users = mongoose.connection.db.collection('users');
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  const sfx = P.user.phone.slice(-7);
  const rnd = (Number(sfx) % 991) / 991;
  const at = { lat: +(36.4 + rnd * 0.2).toFixed(5), lng: +(75.2 + rnd * 0.2).toFixed(5) }; // empty spot north of Skardu
  const capId = new mongoose.Types.ObjectId(C.user.id);
  const before = await users.findOne({ _id: capId }, { projection: { online: 1, location: 1, lastSeen: 1, live: 1 } });
  const cleanup = () => users.deleteMany({ phone: { $regex: `^0398${sfx}` } });
  await cleanup();
  const near = async () => (await call('GET', `/captains/nearby?lat=${at.lat}&lng=${at.lng}&type=${C.user.vehicle.type}`, null, P.token)).cars || [];
  try {
    let r = await call('POST', '/captain/status', { online: true, location: at }, C.token);
    ok(r.user && r.user.online, 'bgloc: captain online');
    const moved = { lat: +(at.lat + 0.001).toFixed(5), lng: at.lng, speed: 3, accuracy: 12 };
    r = await call('POST', '/captain/location', { location: moved, bg: true }, C.token);
    ok(r.ok && r.online === true, 'bgloc: background heartbeat accepted, reply says keep sending (online: true)');
    let doc = await users.findOne({ _id: capId });
    ok(doc.live && doc.live.bg === true && Math.abs(doc.location.lat - moved.lat) < 1e-6 && Date.now() - doc.lastSeen < 30e3, 'bgloc: heartbeat stored (position, live.bg, lastSeen)');
    ok((await near()).length >= 1, 'bgloc: app closed but heartbeat fresh -> rider sees the car on the map');
    await users.updateOne({ _id: capId }, { $set: { lastSeen: new Date(Date.now() - 150e3) } });
    ok((await near()).length === 0, 'bgloc: heartbeat older than 2 min -> car hidden from the rider map');
    r = await call('POST', '/captain/location', { location: moved, bg: true }, C.token);
    ok(r.online === true && (await near()).length >= 1, 'bgloc: next heartbeat -> visible again');
    // foreground poll (app opened) clears the background mark
    r = await call('GET', `/captain/requests?lat=${moved.lat}&lng=${moved.lng}`, null, C.token);
    doc = await users.findOne({ _id: capId });
    ok(r.current !== undefined && !(doc.live && doc.live.bg), 'bgloc: foreground poll clears live.bg');
    // old app body (no bg flag) still works, reply carries online for new apps only to read
    r = await call('POST', '/captain/location', { location: { lat: moved.lat, lng: moved.lng } }, C.token);
    ok(r.ok && r.online === true, 'bgloc: old-app location post (no bg) still accepted');
    // Offline -> service told to stop; an offline heartbeat does not move the captain
    await call('POST', '/captain/status', { online: false }, C.token);
    r = await call('POST', '/captain/location', { location: { lat: at.lat + 0.01, lng: at.lng }, bg: true }, C.token);
    doc = await users.findOne({ _id: capId });
    ok(r.ok && r.online === false && Math.abs(doc.location.lat - moved.lat) < 1e-6, 'bgloc: offline captain -> reply online:false (service stops), position untouched');
    ok((await near()).length === 0, 'bgloc: offline captain not on the map');
    r = await call('GET', '/captain/requests', null, C.token);
    ok(r.online === false && r.requests.length === 0, 'bgloc: requests poll reports online:false');

    // ---- stale sweep ----
    r = await call('POST', '/admin/captains/sweep-stale');
    ok(r.status === 401, 'bgloc: sweep needs admin');
    await call('POST', '/captain/status', { online: true, location: at }, C.token);
    await users.updateOne({ _id: capId }, { $set: { lastSeen: new Date(Date.now() - 61 * 60e3), 'live.bg': true } });
    const fake = (i, minAgo, bg) => ({ phone: `0398${sfx}${i}`, name: `BgLoc Cap ${i}`, isCaptain: true, online: true, lastSeen: new Date(Date.now() - minAgo * 60e3),
      location: at, live: bg ? { bg: true, at: new Date() } : { at: new Date() }, vehicle: { type: 'bike', model: 'T', plate: 'BGL-' + i, color: 'Red' },
      kyc: { status: 'approved' }, createdAt: new Date(), updatedAt: new Date() });
    const oldApp = (await users.insertOne(fake(1, 120, false))).insertedId;   // old app, backgrounded 2 h: keep (push window)
    const freshBg = (await users.insertOne(fake(2, 10, true))).insertedId;    // bg service, 10 min quiet: keep
    const silent = (await users.insertOne(fake(3, 9 * 60, false))).insertedId; // anyone 9 h silent: offline
    r = await call('POST', '/admin/captains/sweep-stale', null, A);
    ok(r.ok && r.switchedOffline >= 2, `bgloc: sweep switched ${r.switchedOffline} silent captain(s) Offline`);
    const on = async id => !!(await users.findOne({ _id: id })).online;
    ok(!(await on(capId)), 'bgloc: bg service silent > 1 h -> Offline');
    ok(!(await on(silent)), 'bgloc: any captain silent > 8 h -> Offline');
    ok(await on(oldApp), 'bgloc: old app backgrounded 2 h stays Online (still gets ride pushes)');
    ok(await on(freshBg), 'bgloc: bg service quiet 10 min stays Online');
    r = await call('POST', '/captain/location', { location: moved, bg: true }, C.token);
    ok(r.online === false, 'bgloc: auto-offlined captain -> next heartbeat tells the service to stop');
    r = await call('GET', '/captain/requests', null, C.token);
    ok(r.online === false, 'bgloc: auto-offlined captain -> app poll reports online:false');
  } finally {
    await cleanup();
    await users.updateOne({ _id: capId }, { $set: { online: !!(before && before.online), ...(before && before.location ? { location: before.location } : {}), lastSeen: new Date() }, $unset: { 'live.bg': '' } });
  }
};
