// Fare rules in PKR, tuned for Skardu (fuel + mountain roads)
const RATES = {
  bike: { label: 'Bike', base: 60, perKm: 28, perMin: 2, min: 120, seats: 1 },
  mini: { label: 'Mini', base: 120, perKm: 48, perMin: 4, min: 220, seats: 3 },
  car:  { label: 'Car (AC)', base: 180, perKm: 65, perMin: 6, min: 320, seats: 4 },
};
function haversineKm(a, b) {
  const R = 6371, toR = x => x * Math.PI / 180;
  const dLat = toR(b.lat - a.lat), dLng = toR(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function fareFor(type, km, min) {
  const r = RATES[type];
  if (!r) throw new Error('bad vehicle type');
  const raw = r.base + r.perKm * km + r.perMin * min;
  return Math.max(r.min, Math.round(raw / 10) * 10);
}
// `via` (optional): stops between p and d, in order. One OSRM request for the whole route (OSRM supports waypoints).
async function routeInfo(p, d, via = []) {
  const pts = [p, ...(via || []), d];
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${pts.map(x => `${x.lng},${x.lat}`).join(';')}?overview=false`;
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 5000);
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'SkarduRide/2.0' } });
    clearTimeout(t);
    const j = await r.json();
    if (j.code === 'Ok' && j.routes && j.routes[0]) {
      return { km: +(j.routes[0].distance / 1000).toFixed(2), min: Math.max(1, Math.round(j.routes[0].duration / 60)), source: 'osrm' };
    }
  } catch (e) { /* fall through */ }
  let straight = 0;
  for (let i = 1; i < pts.length; i++) straight += haversineKm(pts[i - 1], pts[i]);
  const km = +(straight * 1.35).toFixed(2);
  return { km, min: Math.max(1, Math.round(km / 30 * 60)), source: 'estimate' };
}
function estimates(km, min) {
  return Object.entries(RATES).map(([type, r]) => ({ type, label: r.label, seats: r.seats, fare: fareFor(type, km, min) }));
}
module.exports = { RATES, haversineKm, fareFor, routeInfo, estimates };
