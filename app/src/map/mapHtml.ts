import { MAP_STYLE_URL, MAP_STYLE_URL_DARK, SKARDU_CENTER } from '../config';

// Self-contained MapLibre GL page rendered inside a WebView.
// Free & key-less: OpenFreeMap vector tiles (OpenStreetMap data).
// dark=true uses OpenFreeMap's dark style and a dark page background (Dark theme).
export const mapHtml = (errorText: string, dark = false) => `<!DOCTYPE html>
<html><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<link href="https://unpkg.com/maplibre-gl@5.6.0/dist/maplibre-gl.css" rel="stylesheet" />
<script src="https://unpkg.com/maplibre-gl@5.6.0/dist/maplibre-gl.js"></script>
<style>
  html,body,#map{margin:0;padding:0;height:100%;width:100%;background:${dark ? '#1A1F1E' : '#e8ece9'};font-family:sans-serif}
  .pinwrap{width:34px;height:40px;display:flex;justify-content:center}
  .pin{width:34px;height:34px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);border:3px solid #fff;box-shadow:0 3px 8px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center}
  .pin span{transform:rotate(45deg);color:#fff;font-weight:700;font-size:13px}
  .pickup{background:#0E7C66}.drop{background:#E5484D}
  .car{font-size:28px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.4))}
  .me{width:16px;height:16px;border-radius:50%;background:#3E63DD;border:3px solid #fff;box-shadow:0 0 0 6px rgba(62,99,221,.25)}
  .maplibregl-ctrl-attrib{font-size:9px}
  #err{position:absolute;top:40%;left:0;right:0;text-align:center;color:#687076;display:none;padding:20px}
</style></head>
<body><div id="map"></div><div id="err">${errorText}</div>
<script>
  // Native: react-native-webview bridge. Web build: the map runs in an iframe and talks to its parent.
  var post = function (m) {
    var msg = JSON.stringify(m);
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(msg);
    else if (window.parent !== window) window.parent.postMessage(msg, '*');
  };
  window.onerror = function (msg) { post({ type: 'error', message: String(msg) }); };
  if (!window.maplibregl) { document.getElementById('err').style.display = 'block'; post({ type: 'error', message: 'maplibre not loaded' }); }
  var map = new maplibregl.Map({
    container: 'map', style: '${dark ? MAP_STYLE_URL_DARK : MAP_STYLE_URL}',
    center: [${SKARDU_CENTER.lng}, ${SKARDU_CENTER.lat}], zoom: 12.5, attributionControl: { compact: true },
  });
  var markers = {}; var state = {}; var loaded = false;
  function el(cls, html) { var d = document.createElement('div'); d.className = cls; d.innerHTML = html || ''; return d; }
  function setMarker(key, pos, make, anchor) {
    if (!pos) { if (markers[key]) { markers[key].remove(); delete markers[key]; } return; }
    if (!markers[key]) markers[key] = new maplibregl.Marker({ element: make(), anchor: anchor || 'bottom' }).setLngLat([pos.lng, pos.lat]).addTo(map);
    else markers[key].setLngLat([pos.lng, pos.lat]);
  }
  function setRoute(coords) {
    var data = { type: 'FeatureCollection', features: coords && coords.length ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: coords } }] : [] };
    var src = map.getSource('route');
    if (src) { src.setData(data); return; }
    map.addSource('route', { type: 'geojson', data: data });
    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#095C4C', 'line-width': 9, 'line-opacity': 0.35 } });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '${dark ? '#2BB594' : '#0E7C66'}', 'line-width': 5 } });
  }
  function fit() {
    var pts = [];
    if (state.route && state.route.length) pts = state.route;
    ['pickup', 'drop', 'captain'].forEach(function (k) { if (state[k]) pts.push([state[k].lng, state[k].lat]); });
    if (!pts.length) { if (state.me) map.easeTo({ center: [state.me.lng, state.me.lat], zoom: 14 }); return; }
    if (pts.length === 1) { map.easeTo({ center: pts[0], zoom: 14.5 }); return; }
    var b = pts.reduce(function (b, p) { return b.extend(p); }, new maplibregl.LngLatBounds(pts[0], pts[0]));
    var pad = state.padding || { top: 80, bottom: 80, left: 50, right: 50 };
    map.fitBounds(b, { padding: pad, maxZoom: 15.5, duration: 700 });
  }
  window.setMapState = function (s) {
    var refit = s.fit !== false && (JSON.stringify([s.pickup, s.drop, (s.route || []).length]) !== JSON.stringify([state.pickup, state.drop, (state.route || []).length]));
    state = s;
    if (!loaded) return;
    setMarker('pickup', s.pickup, function () { return el('pinwrap', '<div class="pin pickup"><span>A</span></div>'); });
    setMarker('drop', s.drop, function () { return el('pinwrap', '<div class="pin drop"><span>B</span></div>'); });
    setMarker('captain', s.captain, function () { return el('car', s.captainIcon || '🚗'); }, 'center');
    setMarker('me', s.me, function () { return el('me'); }, 'center');
    setRoute(s.route);
    if (refit || s.forceFit) fit();
  };
  window.recenter = function () { fit(); };
  map.on('load', function () { loaded = true; post({ type: 'ready' }); window.setMapState(state); });
  map.on('error', function (e) { post({ type: 'error', message: e && e.error ? String(e.error.message) : 'map error' }); });
  map.on('click', function (e) { post({ type: 'tap', lat: e.lngLat.lat, lng: e.lngLat.lng }); });
</script></body></html>`;
