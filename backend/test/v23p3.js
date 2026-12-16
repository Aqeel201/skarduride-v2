// v2.3 Phase 3 end-to-end checks: live captain tracking (GPS fix on the poll + POST, heading, ETA block on the
// rider's ride), privacy (no captain location outside a live ride), nearby cars on the rider's home map.
// Called from flow.js (P = rider, C = approved captain).
module.exports = async function v23p3({ call, ok, P, C, pickup, drop }) {
  let r = await call('POST', '/captain/status', { online: true, location: { lat: 35.30, lng: 75.62 } }, C.token);
  if (!(r.user && r.user.online)) { ok(false, 'p3: captain could not go online: ' + JSON.stringify(r).slice(0, 160)); return; }

  // ---- nearby cars (rider home map) ----
  r = await call('GET', '/captains/nearby?lat=35.2975&lng=75.6335');
  ok(r.status === 401, 'nearby cars need login');
  r = await call('GET', '/captains/nearby?lat=abc&lng=75.6', null, P.token);
  ok(r.status === 400, 'nearby cars: bad position refused');
  await call('GET', '/captain/requests?lat=35.30012&lng=75.62034&hd=45&sp=0&acc=8', null, C.token);
  r = await call('GET', `/captains/nearby?lat=${pickup.lat}&lng=${pickup.lng}`, null, P.token);
  const car = r.cars && r.cars.find(c => Math.abs(c.lat - 35.3) < 0.002 && Math.abs(c.lng - 75.6203) < 0.002);
  ok(Array.isArray(r.cars) && car && car.type === 'car', 'online captain shows as a nearby car (' + (r.cars || []).length + ' cars, nearest ~' + r.nearestEtaMin + ' min)');
  ok(car && Object.keys(car).sort().join() === 'heading,lat,lng,type' && car.heading === 45, 'nearby car is anonymous (no id / name / plate), heading rounded');
  ok(car && (car.lat !== 35.30012 || car.lng !== 75.62034), 'nearby car position is approximate, not exact');
  r = await call('GET', `/captains/nearby?lat=${pickup.lat}&lng=${pickup.lng}&type=bike`, null, P.token);
  ok(r.cars && !r.cars.some(c => c.type !== 'bike'), 'nearby filter by vehicle type');
  r = await call('GET', `/captains/nearby?lat=${pickup.lat}&lng=${pickup.lng}`, null, C.token);
  ok(r.cars && !r.cars.some(c => Math.abs(c.lat - 35.3) < 0.002 && Math.abs(c.lng - 75.6203) < 0.002 && c.heading === 45), 'captain does not see their own car');

  // ---- live ride: captain heads to pickup ----
  const ride = (await call('POST', '/rides', { pickup, drop, vehicleType: 'car' }, P.token)).ride;
  ok(ride && ride.status === 'searching' && ride.tracking === undefined, 'p3 ride requested (no tracking while searching)');
  r = await call('POST', `/captain/rides/${ride.id}/accept`, null, C.token);
  ok(r.ride && r.ride.status === 'accepted', 'p3 captain accepted');
  r = await call('GET', `/captains/nearby?lat=${pickup.lat}&lng=${pickup.lng}`, null, P.token);
  ok(r.cars && !r.cars.some(c => Math.abs(c.lat - 35.3) < 0.002 && Math.abs(c.lng - 75.6203) < 0.002 && c.heading === 45), 'busy captain (on a ride) not shown as available');

  // poll with GPS fix, no heading -> heading from movement (moving north-east toward pickup)
  r = await call('GET', '/captain/requests?lat=35.2950&lng=75.6300', null, C.token);
  ok(r.current && r.current.id === ride.id, 'captain poll with GPS fix still returns the current ride');
  await call('GET', '/captain/requests?lat=35.2960&lng=75.6315', null, C.token);
  let a = (await call('GET', '/rides/active', null, P.token)).ride;
  ok(a.captain.location.lat === 35.296 && a.captain.location.lng === 75.6315, 'rider sees the position from the captain poll');
  ok(a.captain.heading > 30 && a.captain.heading < 70 && a.captain.locationAt, 'heading derived from movement (' + a.captain.heading + ' deg) + timestamp');
  ok(a.tracking && a.tracking.target === 'pickup' && a.tracking.distanceKm > 0.1 && a.tracking.etaMin >= 1 && a.tracking.stale === false, `tracking: ${a.tracking && a.tracking.distanceKm} km / ${a.tracking && a.tracking.etaMin} min to pickup`);
  const before = a.tracking.distanceKm;
  // POST with phone heading (Captain 1.1.0) and the legacy POST body (v2.1.5 / v2.2 captain apps)
  r = await call('POST', '/captain/location', { location: { lat: 35.2970, lng: 75.6330, heading: 12, speed: 6.5, accuracy: 9 } }, C.token);
  ok(r.ok && r.heading === 12, 'POST location with heading / speed / accuracy');
  a = (await call('GET', '/rides/active', null, P.token)).ride;
  ok(a.captain.heading === 12 && a.tracking.distanceKm < before, `distance shrinks as captain approaches (${before} -> ${a.tracking.distanceKm} km)`);
  r = await call('POST', '/captain/location', { location: { lat: 35.2974, lng: 75.6334 } }, C.token);
  ok(r.ok, 'legacy POST location body (older captain apps) still accepted');
  r = await call('POST', '/captain/location', { location: { lat: 'x', lng: 75.6 } }, C.token);
  ok(r.status === 400, 'bad location refused');
  r = await call('GET', '/captain/requests?lat=999&lng=75.6', null, C.token);
  ok(r.current && r.current.id === ride.id, 'bad GPS on the poll is ignored, poll still works');

  await call('POST', `/captain/rides/${ride.id}/status`, { status: 'arriving' }, C.token);
  a = (await call('GET', '/rides/active', null, P.token)).ride;
  ok(a.tracking && a.tracking.target === 'pickup' && a.tracking.etaMin === 0, 'at pickup: ETA 0');
  await call('POST', `/captain/rides/${ride.id}/status`, { status: 'ontrip' }, C.token);
  await call('GET', '/captain/requests?lat=35.3000&lng=75.6200', null, C.token);
  a = (await call('GET', '/rides/active', null, P.token)).ride;
  ok(a.tracking && a.tracking.target === 'drop' && a.tracking.etaMin > 5, `on trip: ${a.tracking && a.tracking.etaMin} min to drop`);
  r = await call('GET', `/rides/${ride.id}`, null, C.token);
  ok(r.ride && r.ride.tracking && r.ride.tracking.target === 'drop', 'captain gets the same tracking block');
  await call('POST', `/captain/rides/${ride.id}/status`, { status: 'completed' }, C.token);

  // ---- privacy after the ride ----
  r = await call('GET', `/rides/${ride.id}`, null, P.token);
  ok(r.ride && r.ride.status === 'completed' && r.ride.captain && r.ride.captain.location === undefined && r.ride.tracking === undefined && r.ride.captain.name, 'finished ride: captain name kept, live location hidden');
  r = await call('GET', '/rides/history', null, P.token);
  ok(r.rides && r.rides.every(x => !x.captain || x.captain.location === undefined), 'history never exposes captain location');
};
