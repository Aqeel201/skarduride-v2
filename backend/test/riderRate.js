// Dec 2026 end-to-end checks: the captain rates the rider after a trip (stars, quick tags, comment, skip), the
// rider's average shows to captains on requests / the live ride, on the rider's profile and in the admin panel,
// and the captain-side rating is untouched. Called from flow.js (P = rider, C = approved captain).
module.exports = async function riderRate({ call, ok, P, C, pickup, drop }) {
  const go = await call('POST', '/captain/status', { online: true, location: { lat: 35.30, lng: 75.62 } }, C.token);
  if (!(go.user && go.user.online)) { ok(false, 'rr: captain could not go online: ' + JSON.stringify(go).slice(0, 160)); return; }
  const capBefore = (await call('GET', '/me', null, C.token)).user;
  const riderBefore = (await call('GET', '/me', null, P.token)).user;
  ok(riderBefore && typeof riderBefore.riderRating === 'number' && typeof riderBefore.riderRatingCount === 'number', `rr: /me has riderRating ${riderBefore && riderBefore.riderRating} (${riderBefore && riderBefore.riderRatingCount})`);

  async function trip() {
    const r = await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token);
    if (!r.ride) { ok(false, 'rr: ride request failed: ' + JSON.stringify(r).slice(0, 160)); return null; }
    const a = await call('POST', `/captain/rides/${r.ride.id}/accept`, null, C.token);
    if (!a.ride) { ok(false, 'rr: accept failed: ' + JSON.stringify(a).slice(0, 160)); return null; }
    let last;
    for (const s of ['arriving', 'ontrip']) await call('POST', `/captain/rides/${r.ride.id}/status`, { status: s }, C.token);
    const early = await call('POST', `/captain/rides/${r.ride.id}/rate-rider`, { stars: 5 }, C.token);
    last = await call('POST', `/captain/rides/${r.ride.id}/status`, { status: 'completed' }, C.token);
    return { id: r.ride.id, early, done: last.ride };
  }

  const t1 = await trip(); if (!t1) return;
  ok(t1.early.status === 400, 'rr: a ride that is not completed cannot be rated');
  ok(t1.done && t1.done.status === 'completed' && t1.done.riderRated === false, 'rr: completed ride says riderRated=false');
  let q = await call('GET', '/captain/requests', null, C.token);
  ok(q.toRate && String(q.toRate.id) === String(t1.id) && q.toRate.passenger && q.toRate.passenger.name === P.user.name && !q.toRate.passenger.phone, 'rr: captain poll offers the unrated trip (toRate), no rider phone in it');
  let r = await call('POST', `/captain/rides/${t1.id}/rate-rider`, { stars: 4 }, P.token);
  ok(r.status === 403 || r.status === 404, 'rr: a rider cannot rate through the captain endpoint (' + r.status + ')');
  r = await call('POST', `/captain/rides/${t1.id}/rate-rider`, { stars: 9 }, C.token);
  ok(r.status === 400, 'rr: stars outside 1-5 refused');
  r = await call('POST', `/captain/rides/${t1.id}/rate-rider`, { stars: 4, tags: ['polite', 'bogus', 'polite', 'ready'], comment: '  Nice rider  ' }, C.token);
  ok(r.ride && r.ride.riderRated === true && r.ride.riderRating === undefined, 'rr: captain rated rider 4 stars (stars not echoed in the shared ride view)');
  r = await call('POST', `/captain/rides/${t1.id}/rate-rider`, { stars: 1 }, C.token);
  ok(r.status === 400 && r.error === 'Already rated', 'rr: rating twice refused (counts once)');
  r = await call('POST', `/captain/rides/${t1.id}/rate-rider`, { skip: true }, C.token);
  ok(r.status === 400, 'rr: skip after rating refused');
  q = await call('GET', '/captain/requests', null, C.token);
  ok(!q.toRate, 'rr: rated trip no longer offered');
  const me = (await call('GET', '/me', null, P.token)).user;
  const n0 = riderBefore.riderRatingCount;
  const expect = n0 > 0 ? Math.round(((riderBefore.riderRating * n0 + 4) / (n0 + 1)) * 10) / 10 : 4;
  ok(me.riderRatingCount === n0 + 1 && me.riderRating === expect, `rr: rider average now ${me.riderRating} (${me.riderRatingCount}), expected ${expect}`);
  const st = await call('GET', '/me/stats', null, P.token);
  ok(st.riderRating === expect && st.riderRatingCount === n0 + 1, 'rr: /me/stats has the rider rating');
  const capAfter = (await call('GET', '/me', null, C.token)).user;
  ok(capAfter.rating === capBefore.rating && capAfter.ratingCount === capBefore.ratingCount, 'rr: captain-side rating untouched');
  let h = await call('GET', '/rides/history?as=captain', null, C.token);
  const hr = h.rides && h.rides.find(x => String(x.id) === String(t1.id));
  ok(hr && hr.riderRating && hr.riderRating.stars === 4 && hr.riderRating.tags.join() === 'polite,ready' && hr.riderRating.comment === 'Nice rider', 'rr: captain history shows the stars + clean tags + trimmed comment they gave');
  h = await call('GET', '/rides/history', null, P.token);
  const hp = h.rides && h.rides.find(x => String(x.id) === String(t1.id));
  ok(hp && hp.riderRating === undefined && hp.riderRated === true, 'rr: rider history does not show the stars the captain gave');

  // skip path: recorded, not counted, not offered again
  const t2 = await trip(); if (!t2) return;
  r = await call('POST', `/captain/rides/${t2.id}/rate-rider`, { skip: true }, C.token);
  ok(r.ride && r.ride.riderRated === true, 'rr: captain skipped rating');
  q = await call('GET', '/captain/requests', null, C.token);
  ok(!q.toRate, 'rr: skipped trip not offered again');
  const me2 = (await call('GET', '/me', null, P.token)).user;
  ok(me2.riderRatingCount === n0 + 1, 'rr: skip does not count as a rating');

  // captains see the rider's average on the next request and on the live ride
  const t3 = await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token);
  q = await call('GET', '/captain/requests', null, C.token);
  const rq = q.requests && q.requests.find(x => String(x.id) === String(t3.ride && t3.ride.id));
  ok(rq && rq.passenger.rating === expect && rq.passenger.ratingCount === n0 + 1, `rr: incoming request shows rider ★${rq && rq.passenger.rating} (${rq && rq.passenger.ratingCount})`);
  const acc = await call('POST', `/captain/rides/${t3.ride.id}/accept`, null, C.token);
  ok(acc.ride && acc.ride.passenger.rating === expect && acc.ride.passenger.ratingCount === n0 + 1, 'rr: live ride passenger card shows the rider rating');
  await call('POST', `/rides/${t3.ride.id}/cancel`, { reason: 'test' }, P.token);

  if (process.env.ADMIN_PASSWORD) {
    const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
    const ar = await call('GET', '/admin/rides', null, A);
    const x = ar.rides && ar.rides.find(y => String(y.id) === String(t1.id));
    ok(x && x.riderRating && x.riderRating.stars === 4 && x.riderRating.tags.length === 2, 'rr: admin rides list shows the rider rating + tags');
    const ad = await call('GET', `/admin/rides/${t1.id}/chat`, null, A);
    ok(ad.ride && ad.ride.riderRating && ad.ride.riderRating.stars === 4, 'rr: admin ride detail shows the rider rating');
    const au = await call('GET', `/admin/users/${P.user.id}`, null, A);
    ok(au.user && au.user.riderRatingCount === n0 + 1 && au.user.riderRating === expect, 'rr: admin user profile shows the rider rating');
  } else console.log('SKIP rr admin checks (no ADMIN_PASSWORD)');
};
