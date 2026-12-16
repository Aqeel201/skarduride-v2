// Google-Maps-like look + a Map / Satellite switch for the MapLibre page (mapHtml.ts). Plain ES5 in a string because it
// runs inside the WebView, not in React Native (Hermes cannot give a function's source back with toString()).
// test/mapStyle.test.ts runs the same string against a copy of the OpenFreeMap "Liberty" style.
//
// Base map: OpenFreeMap "Liberty" vector style (OpenStreetMap data, free, no key), recoloured layer by layer:
//   light grey land, white streets with grey edges, yellow / orange highways (motorway + trunk), pale yellow main roads,
//   blue water, green parks, dark readable labels, POI icons kept small and soft, flat light buildings (soft 3D only when zoomed in close).
// Satellite: EOxCloudless 2016 (Sentinel-2 cloudless 2016 by EOX IT Services GmbH), CC BY 4.0. EOX's FAQ allows the
//   free 2016 endpoint as a basemap in commercial mobile apps with attribution and reasonable traffic, no key, no
//   account (https://cloudless.eox.at/documentation/faq). 10 m imagery, tiles up to zoom 14 (blurry when zoomed in close).
//   The 2018+ years are CC BY-NC-SA (non-commercial only) and are NOT used. Esri World Imagery is NOT used: its terms
//   need Esri software or an ArcGIS subscription and forbid commercial use of Living Atlas content.

export const SAT_TILES = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg';
export const SAT_ATTRIBUTION =
  '<a href="https://cloudless.eox.at">EOxCloudless</a> 2016 by <a href="https://eox.at">EOX IT Services GmbH</a> (Contains modified Copernicus Sentinel data 2016)';

export const STYLE_JS = `
var SAT_TILES = ${JSON.stringify(SAT_TILES)};
var SAT_ATTRIBUTION = ${JSON.stringify(SAT_ATTRIBUTION)};
function isRoadLine(l) { return l.type === 'line' && /^(road|bridge|tunnel)_/.test(l.id); }
function roadKind(id) {
  if (/rail/.test(id)) return 'rail';
  if (/path_pedestrian/.test(id)) return 'path';
  if (/service_track/.test(id)) return 'service';
  if (/motorway/.test(id)) return 'highway';
  if (/trunk_primary/.test(id)) return 'trunk_primary';
  if (/secondary_tertiary/.test(id)) return 'secondary';
  return 'minor';
}
// Recolour Liberty in place. PAL = MAP_PALETTES.light | .dark (palette.ts).
function googleLook(s, PAL, DARK) {
  s.layers.forEach(function (l) {
    var id = l.id, t = l.type, p = l.paint = l.paint || {}, lay = l.layout = l.layout || {};
    if (t === 'background') { p['background-color'] = PAL.background; return; }
    if (id === 'natural_earth') { p['raster-opacity'] = DARK ? 0.12 : 0.28; p['raster-saturation'] = -0.6; return; }
    if (id === 'water') { p['fill-color'] = PAL.water; p['fill-outline-color'] = PAL.water; return; }
    if (/^waterway/.test(id) && t === 'line') { p['line-color'] = PAL.water; return; }
    if (id === 'park' || id === 'landcover_grass' || id === 'landuse_pitch' || id === 'landuse_cemetery') { p['fill-color'] = PAL.park; p['fill-opacity'] = 1; return; }
    if (id === 'landcover_wood') { p['fill-color'] = PAL.wood; p['fill-opacity'] = 0.8; return; }
    if (id === 'landcover_wetland') { p['fill-color'] = PAL.wood; p['fill-opacity'] = 0.5; return; }
    if (id === 'park_outline') { p['line-color'] = PAL.parkLine; p['line-opacity'] = 0.6; return; }
    if (id === 'landuse_residential') { p['fill-color'] = PAL.residential; p['fill-opacity'] = 1; return; }
    if (id === 'landuse_hospital') { p['fill-color'] = PAL.hospital; return; }
    if (id === 'landuse_school') { p['fill-color'] = PAL.school; return; }
    if (id === 'landuse_track') { p['fill-color'] = PAL.park; return; }
    if (id === 'landcover_sand') { p['fill-color'] = PAL.sand; p['fill-opacity'] = 1; return; }
    if (id === 'landcover_ice') { p['fill-color'] = PAL.ice; p['fill-opacity'] = 0.9; return; }
    if (/^aeroway/.test(id)) { if (t === 'fill') { p['fill-color'] = PAL.aeroway; p['fill-opacity'] = 1; } else if (t === 'line') p['line-color'] = PAL.runway; return; }
    if (id === 'road_area_pattern') { lay.visibility = 'none'; return; }
    if (id === 'building') { p['fill-color'] = PAL.building; p['fill-outline-color'] = PAL.buildingLine; p['fill-opacity'] = 1; return; }
    // Soft 3D blocks, only close in (tilted captain view); seen from straight above they read as flat buildings.
    if (id === 'building-3d') { p['fill-extrusion-color'] = PAL.building3d; p['fill-extrusion-opacity'] = 0.6; l.minzoom = 15.5; return; }
    if (isRoadLine(l)) {
      var k = roadKind(id), casing = /casing/.test(id);
      if (/one_way|hatching/.test(id)) { if (k === 'rail') p['line-color'] = PAL.rail; return; }
      if (k === 'rail') { p['line-color'] = PAL.rail; return; }
      if (k === 'path') { p['line-color'] = casing ? PAL.pathCasing : PAL.path; return; }
      if (k === 'highway') p['line-color'] = casing ? PAL.highwayCasing : PAL.highway;
      else if (k === 'trunk_primary') {
        // Liberty draws trunk + primary in one layer: trunk (the Karakoram Highway / N-15) like a highway, primary pale yellow.
        p['line-color'] = casing ? ['match', ['get', 'class'], 'trunk', PAL.highwayCasing, PAL.primaryCasing]
                                 : ['match', ['get', 'class'], 'trunk', PAL.highway, PAL.primary];
      }
      else if (k === 'secondary') p['line-color'] = casing ? PAL.casing : PAL.secondary;
      else p['line-color'] = casing ? PAL.minorCasing : PAL.minor;
      if (/^tunnel/.test(id)) p['line-opacity'] = 0.55;
      else if (casing) p['line-opacity'] = 1;
      return;
    }
    if (/^boundary/.test(id)) { p['line-color'] = PAL.boundary; return; }
    if (t === 'symbol') {
      if (!lay['text-field']) return;
      var col = /^label_(city|town|state|country)/.test(id) ? PAL.cityText
        : /^label_/.test(id) ? PAL.placeText
        : /^highway-name/.test(id) ? PAL.roadText
        : /water/.test(id) ? PAL.waterText
        : id === 'airport' ? PAL.airportText
        : /^poi/.test(id) ? PAL.poiText : PAL.placeText;
      p['text-color'] = col; p['text-halo-color'] = PAL.halo; p['text-halo-width'] = 1.5; p['text-halo-blur'] = 0.2;
      if (/^poi/.test(id)) { p['icon-opacity'] = PAL.poiIconOpacity; p['text-opacity'] = 0.9; lay['text-font'] = ['Noto Sans Regular']; } // upright like Google, not italic
      if (/^highway-shield/.test(id) || id === 'road_shield_us') p['icon-opacity'] = 0.85;
    }
  });
  return s;
}
// What the satellite view changes on one base layer: area fills disappear (the photo shows the ground), roads become
// thin and see-through with highways in yellow, labels turn white with a dark halo. null = leave the layer alone.
function satPatch(l, PAL) {
  var id = l.id, t = l.type;
  if (t === 'background') return null;
  if (t === 'fill' || t === 'fill-extrusion' || t === 'raster') return { hide: true };
  if (t === 'line' && (/^(waterway|park_outline|aeroway|boundary)/.test(id))) return { hide: true };
  if (isRoadLine(l)) {
    var k = roadKind(id);
    if (/casing|hatching|one_way/.test(id) || k === 'rail' || k === 'path' || /^tunnel/.test(id)) return { hide: true };
    var hw = k === 'highway' || k === 'trunk_primary';
    return { paint: { 'line-color': hw ? PAL.satHighway : PAL.satRoad, 'line-opacity': hw ? 0.85 : 0.55 } };
  }
  if (t === 'symbol' && l.layout && l.layout['text-field']) {
    return { paint: { 'text-color': /^highway-name/.test(id) ? '#F1F3F4' : '#FFFFFF', 'text-halo-color': 'rgba(0,0,0,0.78)', 'text-halo-width': 1.6 } };
  }
  return null;
}
`;
