import { MAP_STYLE_URL, SKARDU_CENTER } from '../config';

const MAPLIBRE_FALLBACK_JS = 'https://cdn.jsdelivr.net/npm/maplibre-gl@5.6.0/dist/maplibre-gl.js';
import { TRACK_JS } from './track';
import { MAP_PALETTES } from './palette';
import { STYLE_JS } from './mapStyle';

// Self-contained MapLibre GL page rendered inside a WebView (native) or an iframe (web build / previews).
// Free & key-less: OpenFreeMap "Liberty" vector style (OpenStreetMap data), recoloured at load time to look like
// Google Maps (light) or its night mode (dark), plus an optional free satellite layer (EOxCloudless 2016, CC BY 4.0)
// switched by the Map / Satellite button (mapStyle.ts has the sources + licences).
// v2.3 P3: custom pins, top-down car that glides + turns between GPS updates, route line that shrinks under the
// car, nearby cars, my-location dot with accuracy circle, ETA bubble, captain navigation (follow) mode.
export const mapHtml = (errorText: string, dark = false) => {
  const pal = dark ? MAP_PALETTES.dark : MAP_PALETTES.light;
  return `<!DOCTYPE html>
<html><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<link href="https://unpkg.com/maplibre-gl@5.6.0/dist/maplibre-gl.css" rel="stylesheet" onerror="this.onerror=null;this.href='https://cdn.jsdelivr.net/npm/maplibre-gl@5.6.0/dist/maplibre-gl.css'" />
<script src="https://unpkg.com/maplibre-gl@5.6.0/dist/maplibre-gl.js"></script>
<style>
  html,body,#map{margin:0;padding:0;height:100%;width:100%;background:${pal.background};font-family:-apple-system,Roboto,'Segoe UI',sans-serif;-webkit-tap-highlight-color:transparent}
  .pin{width:40px;height:52px;position:relative;filter:drop-shadow(0 3px 4px rgba(0,0,0,.28))}
  .pin svg{display:block}
  .eta{position:absolute;bottom:56px;left:50%;transform:translateX(-50%);background:${dark ? '#F1F5F4' : '#111827'};color:${dark ? '#0B1412' : '#fff'};border-radius:12px;padding:5px 10px;font-size:13px;font-weight:800;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,.25);line-height:1.15;text-align:center}
  .eta small{display:block;font-size:10px;font-weight:600;opacity:.75}
  .eta:after{content:'';position:absolute;left:50%;bottom:-5px;margin-left:-5px;border:5px solid transparent;border-bottom:0;border-top-color:${dark ? '#F1F5F4' : '#111827'}}
  .car{width:44px;height:44px;will-change:transform}
  .car svg{width:100%;height:100%;filter:drop-shadow(0 3px 3px rgba(0,0,0,.35))}
  .nearby{width:30px;height:30px;transition:opacity .6s}
  .heat-lbl{padding:2px 7px;border-radius:999px;color:#fff;font:800 12px system-ui,sans-serif;box-shadow:0 1px 3px rgba(0,0,0,.3)}
  .nearby svg{width:100%;height:100%;filter:drop-shadow(0 2px 2px rgba(0,0,0,.3))}
  .me{width:18px;height:18px;border-radius:50%;background:#1A73E8;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);position:relative}
  .me:before{content:'';position:absolute;left:-9px;top:-9px;width:30px;height:30px;border-radius:50%;background:rgba(26,115,232,.35);animation:pulse 2s ease-out infinite;z-index:-1}
  @keyframes pulse{0%{transform:scale(.5);opacity:.9}100%{transform:scale(1.8);opacity:0}}
  .maplibregl-ctrl-attrib{font-size:9px;background:${dark ? 'rgba(20,26,25,.72)' : 'rgba(255,255,255,.78)'} !important;color:${dark ? '#9AA7A4' : '#5f6368'}}
  .maplibregl-ctrl-attrib a{color:inherit}
  body.sat .maplibregl-ctrl-attrib{background:rgba(0,0,0,.55) !important;color:#E8EAED}
  .maplibregl-ctrl-top-right{top:var(--attrib-top,0px)}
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
  // Tell the app this page (re)started: after a WebView reload the old pins / route are gone and must be sent again.
  post({ type: 'boot' });
  // Attribution links must open in the phone's browser, not inside the map.
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (a) { e.preventDefault(); post({ type: 'link', url: a.href }); }
  }, true);
  ${TRACK_JS}
  var PAL = ${JSON.stringify(pal)};
  var DARK = ${dark ? 'true' : 'false'};

  // ---- style: OpenFreeMap Liberty, recoloured to look like Google Maps (mapStyle.ts) ----
  ${STYLE_JS}
  function themeStyle(s) { return googleLook(s, PAL, DARK); }

  var map = null, markers = {}, state = {}, loaded = false, glLost = false, failed = false;
  var car = { pos: null, hd: 0, from: null, to: null, fromHd: 0, toHd: 0, t0: 0, dur: 0, lastAt: 0 };
  var nav = { follow: true };
  // Something the page cannot recover from by itself: the app reloads the WebView (with back-off).
  function fatal(reason) {
    if (failed) return;
    failed = true;
    document.getElementById('err').style.display = 'block';
    post({ type: 'fatal', reason: reason });
  }
  function loadScript(src, done) {
    var sc = document.createElement('script');
    sc.src = src; sc.onload = function () { done(true); }; sc.onerror = function () { done(false); };
    document.head.appendChild(sc);
  }
  function boot(style) {
    if (!window.maplibregl) {
      // unpkg did not answer: try a second free CDN once before giving up.
      if (!boot.retried) { boot.retried = true; loadScript('${MAPLIBRE_FALLBACK_JS}', function () { boot(style); }); return; }
      post({ type: 'error', message: 'maplibre not loaded' }); fatal('script'); return;
    }
    try {
      map = new maplibregl.Map({
        container: 'map', style: style, center: [${SKARDU_CENTER.lng}, ${SKARDU_CENTER.lat}], zoom: 13, maxPitch: 60,
        attributionControl: false, fadeDuration: 150,
      });
    } catch (e) { post({ type: 'error', message: String(e && e.message || e) }); fatal('webgl'); return; } // no WebGL context
    // Android drops the GPU context when the app goes to the background (Google Maps, a call, the lock screen). If it
    // does not come back by itself, the map would stay blank grey: ask the app for a fresh WebView.
    var canvas = map.getCanvas();
    canvas.addEventListener('webglcontextlost', function () {
      glLost = true;
      setTimeout(function () { if (glLost) fatal('contextlost'); }, 2500);
    }, false);
    canvas.addEventListener('webglcontextrestored', function () { glLost = false; try { map.triggerRepaint(); } catch (e) {} }, false);
    map.addControl(new maplibregl.AttributionControl({ compact: false }), 'top-right');
    map.touchZoomRotate.disableRotation();
    map.on('load', function () { loaded = true; addLayers(); fixSize(); post({ type: 'ready' }); window.setMapState(state); });
    map.on('error', function (e) { post({ type: 'error', message: e && e.error ? String(e.error.message) : 'map error' }); });
    map.on('click', function (e) { post({ type: 'tap', lat: e.lngLat.lat, lng: e.lngLat.lng }); });
    map.on('dragstart', function () { if (state.nav) { nav.follow = false; post({ type: 'follow', on: false }); } });
  }
  // Style: retry a flaky connection a few times before falling back to MapLibre's own fetch (which has no retry).
  function loadStyle(attempt) {
    fetch('${MAP_STYLE_URL}').then(function (r) { if (!r.ok) throw new Error('style ' + r.status); return r.json(); })
      .then(function (s) { boot(themeStyle(s)); })
      .catch(function () { if (attempt < 3) setTimeout(function () { loadStyle(attempt + 1); }, 1200 * (attempt + 1)); else boot('${MAP_STYLE_URL}'); });
  }
  loadStyle(0);

  // ---- health (answered to the app's periodic check; no answer at all = this page is dead) ----
  function glOk() {
    if (glLost) return false;
    try { var gl = map.painter && map.painter.context && map.painter.context.gl; return !(gl && gl.isContextLost && gl.isContextLost()); } catch (e) { return true; }
  }
  function fixSize() {
    // The map was created while its view had no size yet (full-screen layout still measuring): size the canvas now.
    if (!map) return;
    try {
      var c = map.getContainer(), cv = map.getCanvas();
      if (c.clientWidth > 0 && c.clientHeight > 0 && (cv.clientWidth !== c.clientWidth || cv.clientHeight !== c.clientHeight)) map.resize();
    } catch (e) {}
  }
  window.__health = function () {
    fixSize();
    if (map && loaded) { try { map.triggerRepaint(); } catch (e) {} }
    post({ type: 'health', ok: !!(map && loaded && !failed && glOk()), loaded: loaded, gl: map ? glOk() : null });
  };
  window.addEventListener('resize', fixSize);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { fixSize(); if (map && loaded) try { map.triggerRepaint(); } catch (e) {} } });

  // ---- Map / Satellite ----
  // The imagery source is only added the first time satellite is switched on (no extra downloads for map-only users).
  // Each change to a base layer is remembered so switching back restores the Google-like map exactly.
  var satOn = false, satSaved = null;
  function applySatellite(on) {
    if (!map || !loaded || on === satOn) return;
    try {
      var layers = map.getStyle().layers;
      if (on && !map.getSource('sat')) {
        map.addSource('sat', { type: 'raster', tiles: [SAT_TILES], tileSize: 256, maxzoom: 14, attribution: SAT_ATTRIBUTION });
        var before = layers.length > 1 ? layers[1].id : undefined; // right above the background, below everything else
        map.addLayer({ id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 200 } }, before);
        layers = map.getStyle().layers;
      }
      if (on) {
        satSaved = [];
        layers.forEach(function (l) {
          if (l.id === 'sat' || /^(acc|route)-/.test(l.id)) return;
          var patch = satPatch(l, PAL);
          if (!patch) return;
          if (patch.hide) { satSaved.push({ id: l.id, vis: map.getLayoutProperty(l.id, 'visibility') || 'visible' }); map.setLayoutProperty(l.id, 'visibility', 'none'); return; }
          var old = {};
          Object.keys(patch.paint).forEach(function (k) { old[k] = map.getPaintProperty(l.id, k); map.setPaintProperty(l.id, k, patch.paint[k]); });
          satSaved.push({ id: l.id, paint: old });
        });
        map.setLayoutProperty('sat', 'visibility', 'visible');
      } else {
        if (map.getLayer('sat')) map.setLayoutProperty('sat', 'visibility', 'none');
        (satSaved || []).forEach(function (s) {
          if (!map.getLayer(s.id)) return;
          if (s.vis) map.setLayoutProperty(s.id, 'visibility', s.vis);
          else Object.keys(s.paint).forEach(function (k) { map.setPaintProperty(s.id, k, s.paint[k]); });
        });
        satSaved = null;
      }
      satOn = on;
      document.body.className = on ? 'sat' : '';
      post({ type: 'mapType', satellite: on });
    } catch (e) { post({ type: 'error', message: 'satellite: ' + String(e && e.message || e) }); }
  }

  // ---- layers: accuracy circle, route (casing + line) ----
  function fc(features) { return { type: 'FeatureCollection', features: features || [] }; }
  function addLayers() {
    // 18 Dec 2026: captain busy areas (demand heat), drawn under everything else
    heatKey = ''; // (re)added layers start empty: draw the areas again
    map.addSource('heat', { type: 'geojson', data: fc() });
    map.addLayer({ id: 'heat-fill', type: 'fill', source: 'heat', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.22 } });
    map.addLayer({ id: 'heat-line', type: 'line', source: 'heat', paint: { 'line-color': ['get', 'color'], 'line-opacity': 0.7, 'line-width': 1.5, 'line-dasharray': [2, 1.5] } });
    map.addSource('acc', { type: 'geojson', data: fc() });
    map.addLayer({ id: 'acc-fill', type: 'fill', source: 'acc', paint: { 'fill-color': '#1A73E8', 'fill-opacity': 0.12 } });
    map.addLayer({ id: 'acc-line', type: 'line', source: 'acc', paint: { 'line-color': '#1A73E8', 'line-opacity': 0.35, 'line-width': 1 } });
    map.addSource('route', { type: 'geojson', data: fc(), lineMetrics: true });
    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': PAL.routeCasing, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 6, 16, 12] } });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': PAL.route, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 3.5, 16, 7.5] } });
  }
  function circle(c, m) {
    var pts = [], n = 48, kx = Math.cos(c.lat * Math.PI / 180) * 111320, ky = 110574;
    for (var i = 0; i <= n; i++) { var a = i / n * 2 * Math.PI; pts.push([c.lng + Math.cos(a) * m / kx, c.lat + Math.sin(a) * m / ky]); }
    return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [pts] } };
  }

  // ---- markers ----
  function el(cls, html) { var d = document.createElement('div'); d.className = cls; d.innerHTML = html || ''; return d; }
  function pinSvg(kind) {
    var c = kind === 'pickup' ? PAL.pickup : PAL.drop;
    var inner = kind === 'pickup' ? '<circle cx="20" cy="18" r="6" fill="#fff"/>' : '<rect x="14" y="12" width="12" height="12" rx="2" fill="#fff"/>';
    return '<svg width="40" height="52" viewBox="0 0 40 52"><ellipse cx="20" cy="49" rx="6" ry="2.5" fill="rgba(0,0,0,.25)"/>' +
      '<path d="M20 2C10.6 2 3 9.4 3 18.6 3 30.5 20 47 20 47S37 30.5 37 18.6C37 9.4 29.4 2 20 2z" fill="' + c + '" stroke="#fff" stroke-width="3"/>' + inner + '</svg>';
  }
  function carSvg(type, small) {
    if (type === 'bike') return '<svg viewBox="0 0 44 44"><g transform="translate(22 22)"><rect x="-3" y="-17" width="6" height="34" rx="3" fill="#1F2937" stroke="#fff" stroke-width="1.2"/>' +
      '<rect x="-7" y="-6" width="14" height="14" rx="5" fill="' + (small ? '#F5A524' : '#0E7C66') + '" stroke="#fff" stroke-width="2"/><rect x="-10" y="-13" width="20" height="3" rx="1.5" fill="#374151"/>' +
      '<circle cx="0" cy="1" r="3.2" fill="#fff"/></g></svg>';
    var body = type === 'mini' ? '#F5A524' : (DARK ? '#F3F4F6' : '#FFFFFF');
    var roof = type === 'mini' ? '#C27C0E' : '#E5E7EB';
    return '<svg viewBox="0 0 44 44"><g transform="translate(22 22)">' +
      '<rect x="-10" y="-19" width="20" height="38" rx="7" fill="' + body + '" stroke="#1F2937" stroke-width="1.6"/>' +
      '<path d="M-8 -9 Q0 -13 8 -9 L7 -4 Q0 -6 -7 -4 Z" fill="#1F2937"/>' +
      '<path d="M-7 9 Q0 11 7 9 L8 13 Q0 15.5 -8 13 Z" fill="#1F2937"/>' +
      '<rect x="-6.5" y="-3" width="13" height="11" rx="2.5" fill="' + roof + '"/>' +
      '<rect x="-8.5" y="-18" width="4" height="2.4" rx="1" fill="#FCD34D"/><rect x="4.5" y="-18" width="4" height="2.4" rx="1" fill="#FCD34D"/>' +
      '<rect x="-8.5" y="16" width="4" height="2" rx="1" fill="#EF4444"/><rect x="4.5" y="16" width="4" height="2" rx="1" fill="#EF4444"/>' +
      '</g></svg>';
  }
  function setPin(key, pos, label) {
    if (!pos) { if (markers[key]) { markers[key].remove(); delete markers[key]; } return; }
    var m = markers[key];
    if (!m) { m = markers[key] = new maplibregl.Marker({ element: el('pin', pinSvg(key)), anchor: 'bottom', offset: [0, 3] }).setLngLat([pos.lng, pos.lat]).addTo(map); }
    else m.setLngLat([pos.lng, pos.lat]);
    var e = m.getElement(), b = e.querySelector('.eta');
    if (label) { if (!b) { b = el('eta'); e.appendChild(b); } b.innerHTML = label; } else if (b) b.remove();
  }
  function setMe(pos, acc) {
    if (!pos) { if (markers.me) { markers.me.remove(); delete markers.me; } map.getSource('acc').setData(fc()); return; }
    if (!markers.me) markers.me = new maplibregl.Marker({ element: el('me'), anchor: 'center' }).setLngLat([pos.lng, pos.lat]).addTo(map);
    else markers.me.setLngLat([pos.lng, pos.lat]);
    map.getSource('acc').setData(fc(acc && acc > 15 && acc < 2000 ? [circle(pos, acc)] : []));
  }

  // ---- the moving car ----
  function lerp(a, b, t) { return a + (b - a) * t; }
  function setCar(pos, heading, type) {
    if (!pos) { if (markers.car) { markers.car.remove(); delete markers.car; } car.pos = null; return; }
    var now = performance.now();
    if (!markers.car || car.type !== type) {
      if (markers.car) markers.car.remove();
      car.type = type;
      markers.car = new maplibregl.Marker({ element: el('car', carSvg(type)), anchor: 'center', rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat([pos.lng, pos.lat]).addTo(map);
      car.pos = { lat: pos.lat, lng: pos.lng }; car.to = car.pos; car.hd = heading != null ? heading : routeHeading(pos, 0); car.toHd = car.hd; car.lastAt = now;
      markers.car.setRotation(car.hd);
      return;
    }
    if (car.to && Math.abs(car.to.lat - pos.lat) < 1e-7 && Math.abs(car.to.lng - pos.lng) < 1e-7 && (heading == null || heading === car.toHd)) return;
    var cur = car.pos || pos;
    var movedM = Math.hypot((pos.lat - cur.lat) * 110574, (pos.lng - cur.lng) * 111320 * Math.cos(pos.lat * Math.PI / 180));
    if (movedM > 3000) { car.pos = { lat: pos.lat, lng: pos.lng }; car.to = car.pos; markers.car.setLngLat([pos.lng, pos.lat]); car.lastAt = now; return; } // jump, don't fly across town
    var hd = heading != null ? heading : movedM > 3 ? trBearing(cur, pos) : routeHeading(pos, car.hd);
    car.from = { lat: cur.lat, lng: cur.lng }; car.to = { lat: pos.lat, lng: pos.lng };
    car.fromHd = car.hd; car.toHd = car.hd + trDelta(car.hd, hd);
    car.dur = Math.max(600, Math.min(4000, now - car.lastAt || 2500));
    car.t0 = now; car.lastAt = now;
    if (!car.raf) car.raf = requestAnimationFrame(frame);
  }
  // Standing still with no compass heading: face along the road ahead on the route, if there is one.
  function routeHeading(pos, fallback) {
    var r = state.route;
    if (!r || r.length < 2) return fallback;
    var pr = trProgress(r, pos);
    if (!pr || pr.offRouteM > 80) return fallback;
    var j = Math.min(r.length - 1, pr.index + 1);
    var ahead = { lng: r[j][0], lat: r[j][1] };
    return trBearing({ lng: pr.point[0], lat: pr.point[1] }, ahead);
  }
  function frame() {
    car.raf = 0;
    if (!markers.car || !car.to) return;
    var t = Math.min(1, (performance.now() - car.t0) / car.dur);
    car.pos = { lat: lerp(car.from.lat, car.to.lat, t), lng: lerp(car.from.lng, car.to.lng, t) };
    car.hd = (lerp(car.fromHd, car.toHd, Math.min(1, t * 2.5)) + 360) % 360; // turn quickly, glide over the whole gap
    markers.car.setLngLat([car.pos.lng, car.pos.lat]); markers.car.setRotation(car.hd);
    if (state.trackRoute) drawRoute();
    if (state.nav && nav.follow) follow(false);
    if (t < 1) car.raf = requestAnimationFrame(frame);
  }

  // ---- 18 Dec 2026: busy areas (captain): translucent circles + "1.3x" labels ----
  var heatMarkers = [], heatKey = '';
  function setHeat(list) {
    list = (list || []).filter(function (z) { return z && isFinite(z.lat) && isFinite(z.lng); });
    var key = JSON.stringify(list);
    if (key === heatKey) return;
    heatKey = key;
    try {
      var src = map.getSource('heat');
      if (src) src.setData(fc(list.map(function (z) { var f = circle(z, 1200); f.properties = { color: z.color }; return f; })));
      heatMarkers.forEach(function (m) { m.remove(); });
      heatMarkers = list.map(function (z) {
        var d = el('heat-lbl', String(z.label || '')); d.style.background = z.color;
        return new maplibregl.Marker({ element: d, anchor: 'center' }).setLngLat([z.lng, z.lat]).addTo(map);
      });
    } catch (e) { post({ type: 'error', message: 'heat: ' + String(e && e.message || e) }); }
  }

  // ---- nearby cars (anonymous; matched to the closest old car so they glide instead of blinking) ----
  var near = [];
  function setNearby(list) {
    list = list || [];
    var used = {}, next = [];
    list.forEach(function (c) {
      var best = -1, bd = 1e9;
      near.forEach(function (o, i) { if (used[i] || o.type !== c.type) return; var d = Math.abs(o.lat - c.lat) + Math.abs(o.lng - c.lng); if (d < bd && d < 0.01) { bd = d; best = i; } });
      var m;
      if (best >= 0) { used[best] = 1; m = near[best].m; m.setLngLat([c.lng, c.lat]); m.setRotation(c.heading || 0); }
      else m = new maplibregl.Marker({ element: el('nearby', carSvg(c.type, true)), anchor: 'center', rotationAlignment: 'map' }).setLngLat([c.lng, c.lat]).setRotation(c.heading || 0).addTo(map);
      next.push({ lat: c.lat, lng: c.lng, type: c.type, m: m });
    });
    near.forEach(function (o, i) { if (!used[i]) o.m.remove(); });
    near = next;
  }

  // ---- route ----
  function drawRoute() {
    var r = state.route;
    var line = r && r.length > 1 ? (state.trackRoute && car.pos ? trTrim(r, car.pos) : r) : null;
    map.getSource('route').setData(fc(line && line.length > 1 ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: line } }] : []));
  }

  // ---- camera ----
  function pad() { return state.padding || { top: 80, bottom: 80, left: 50, right: 50 }; }
  function fit(animate) {
    var pts = [];
    if (state.route && state.route.length) pts = state.route.slice();
    ['pickup', 'drop'].forEach(function (k) { if (state[k]) pts.push([state[k].lng, state[k].lat]); });
    if (state.captain) pts.push([state.captain.lng, state.captain.lat]);
    if (!pts.length) {
      if (state.me) map.easeTo({ center: [state.me.lng, state.me.lat], zoom: 15, padding: pad(), duration: animate === false ? 0 : 700 });
      return;
    }
    if (pts.length === 1) { map.easeTo({ center: pts[0], zoom: 15, padding: pad(), duration: 700 }); return; }
    var b = pts.reduce(function (b, p) { return b.extend(p); }, new maplibregl.LngLatBounds(pts[0], pts[0]));
    map.fitBounds(b, { padding: pad(), maxZoom: 16, duration: animate === false ? 0 : 700, pitch: 0, bearing: 0 });
  }
  function follow(animate) {
    var p = car.pos || state.captain || state.me;
    if (!p) return;
    map.easeTo({ center: [p.lng, p.lat], zoom: 16.4, pitch: 50, bearing: car.hd || 0, padding: pad(), offset: [0, Math.round(map.getContainer().clientHeight * 0.12)], duration: animate ? 800 : 0 });
  }

  window.setMapState = function (s) {
    var prev = state;
    var refit = JSON.stringify([s.pickup, s.drop, (s.route || []).length ? [s.route[0], s.route.length] : 0, !!s.captain, s.padding]) !== JSON.stringify([prev.pickup, prev.drop, (prev.route || []).length ? [prev.route[0], prev.route.length] : 0, !!prev.captain, prev.padding]);
    state = s;
    if (!loaded) return;
    document.documentElement.style.setProperty('--attrib-top', (s.attribTop || 0) + 'px');
    applySatellite(!!s.satellite);
    setPin('pickup', s.pickup, s.etaTarget === 'pickup' ? s.etaLabel : null);
    setPin('drop', s.drop, s.etaTarget === 'drop' ? s.etaLabel : null);
    setCar(s.captain, s.captainHeading, s.vehicleType || 'car');
    setMe(s.captain && s.nav ? null : s.me, s.meAccuracy);
    setNearby(s.nearby);
    setHeat(s.heat);
    drawRoute();
    if (markers.car && s.captainHeading == null && s.route && (!prev.route || prev.route.length !== s.route.length) && car.pos) {
      car.hd = routeHeading(car.pos, car.hd); car.toHd = car.hd; markers.car.setRotation(car.hd);
      if (s.nav && prev.nav && nav.follow) follow(true);
    }
    if (s.nav && !prev.nav) { nav.follow = true; follow(true); return; }
    if (!s.nav && prev.nav) { map.easeTo({ pitch: 0, bearing: 0, duration: 500 }); refit = true; }
    if (s.nav) return;
    if (refit || s.forceFit) fit();
  };
  window.recenter = function () {
    if (state.nav) { nav.follow = true; post({ type: 'follow', on: true }); follow(true); }
    else fit();
  };
</script></body></html>`;
};
