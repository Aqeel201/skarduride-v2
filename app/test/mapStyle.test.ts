// Google-like map look + Map / Satellite switch (2026-12-16). node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { STYLE_JS, SAT_TILES, SAT_ATTRIBUTION } from '../src/map/mapStyle.ts';
import { MAP_PALETTES } from '../src/map/palette.ts';

register('data:text/javascript,' + encodeURIComponent(
  "export async function resolve(s, c, n) { try { return await n(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[cm]?[jt]sx?$/.test(s)) return n(s + '.ts', c); throw e; } }"));
const { mapHtml } = await import('../src/map/mapHtml.ts');

const fixture = () => JSON.parse(readFileSync(new URL('./fixtures/liberty-layers.json', import.meta.url), 'utf8'));
// vm objects come from another realm: copy them into this one before deepEqual.
const plain = (x: any) => JSON.parse(JSON.stringify(x));
const sandbox = () => {
  const ctx: any = {}; vm.runInNewContext(STYLE_JS, ctx);
  return { googleLook: (...a: any[]) => plain(ctx.googleLook(...a)), satPatch: (...a: any[]) => plain(ctx.satPatch(...a)) };
};
const byId = (s: any) => Object.fromEntries(s.layers.map((l: any) => [l.id, l]));

for (const mode of ['light', 'dark'] as const) {
  test(`google look (${mode}): water, parks, roads, highways, labels`, () => {
    const PAL = MAP_PALETTES[mode];
    const s = sandbox().googleLook(fixture(), PAL, mode === 'dark');
    const L = byId(s);
    assert.equal(L.background.paint['background-color'], PAL.background);
    assert.equal(L.water.paint['fill-color'], PAL.water);
    assert.equal(L.park.paint['fill-color'], PAL.park);
    assert.equal(L.road_motorway.paint['line-color'], PAL.highway);
    assert.equal(L.road_motorway_casing.paint['line-color'], PAL.highwayCasing);
    // trunk (Karakoram Highway) like a highway, primary pale yellow
    assert.deepEqual(L.road_trunk_primary.paint['line-color'], ['match', ['get', 'class'], 'trunk', PAL.highway, PAL.primary]);
    assert.equal(L.road_minor.paint['line-color'], PAL.minor);
    assert.equal(L.road_secondary_tertiary.paint['line-color'], PAL.secondary);
    assert.equal(L.label_city.paint['text-color'], PAL.cityText);
    assert.equal(L['highway-name-major'].paint['text-color'], PAL.roadText);
    assert.equal(L.poi_r1.paint['icon-opacity'], PAL.poiIconOpacity);
    // every road / bridge / tunnel line got a colour from the palette
    const roads = s.layers.filter((l: any) => l.type === 'line' && /^(road|bridge|tunnel)_/.test(l.id));
    assert.ok(roads.length > 40);
    for (const l of roads) assert.ok(l.paint['line-color'], l.id);
    // every label has the palette halo
    for (const l of s.layers.filter((l: any) => l.type === 'symbol' && l.layout?.['text-field'])) assert.equal(l.paint['text-halo-color'], PAL.halo, l.id);
  });
}

test('satellite patch: fills hidden, casings hidden, roads see-through, labels white', () => {
  const ctx = sandbox();
  const PAL = MAP_PALETTES.light;
  const L = byId(fixture());
  assert.equal(ctx.satPatch(L.background, PAL), null);
  for (const id of ['water', 'park', 'landuse_residential', 'building', 'building-3d', 'natural_earth', 'road_minor_casing', 'tunnel_motorway', 'road_major_rail', 'waterway_river'])
    assert.deepEqual(ctx.satPatch(L[id], PAL), { hide: true }, id);
  assert.equal(ctx.satPatch(L.road_motorway, PAL).paint['line-color'], PAL.satHighway);
  assert.equal(ctx.satPatch(L.road_minor, PAL).paint['line-color'], PAL.satRoad);
  assert.equal(ctx.satPatch(L.label_city, PAL).paint['text-color'], '#FFFFFF');
  assert.equal(ctx.satPatch(L.road_one_way_arrow, PAL), null); // icon-only symbol, left alone
});

test('satellite source is the CC BY 4.0 EOX 2016 layer with its required credit', () => {
  assert.match(SAT_TILES, /^https:\/\/tiles\.maps\.eox\.at\/wmts\/1\.0\.0\/s2cloudless_3857\//); // 2016 layer (2018+ are non-commercial)
  assert.doesNotMatch(SAT_TILES, /s2cloudless-20\d\d/);
  assert.match(SAT_ATTRIBUTION, /EOxCloudless/);
  assert.match(SAT_ATTRIBUTION, /EOX IT Services GmbH/);
  assert.match(SAT_ATTRIBUTION, /Copernicus Sentinel data 2016/);
  assert.doesNotMatch(SAT_TILES + mapHtml('e', false), /arcgisonline|google\.com\/vt|mt\d\.google|key=/);
});

// The real page script with a fake MapLibre that keeps layer properties, to check switching back and forth.
function runPage() {
  const html = mapHtml('err', false);
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  const posted: any[] = [];
  const mapOn: Record<string, (e?: any) => void> = {};
  const style = { layers: fixture().layers };
  let fake: any;
  const el = () => ({ style: { display: '', setProperty() {} }, appendChild() {}, addEventListener() {}, className: '' });
  class FakeMap {
    layers: any[] = []; sources: Record<string, any> = {};
    constructor(o: any) { this.layers = o.style.layers.map((l: any) => JSON.parse(JSON.stringify(l))); fake = this; }
    getCanvas() { return { addEventListener() {}, clientWidth: 360, clientHeight: 700 }; }
    getContainer() { return { clientWidth: 360, clientHeight: 700 }; }
    addControl() {} resize() {} triggerRepaint() {}
    addSource(id: string, s: any) { this.sources[id] = s; }
    getSource(id: string) { return this.sources[id] ? { setData() {} } : (/acc|route/.test(id) ? { setData() {} } : undefined); }
    addLayer(l: any, before?: string) { const i = before ? this.layers.findIndex(x => x.id === before) : this.layers.length; this.layers.splice(i < 0 ? this.layers.length : i, 0, { paint: {}, layout: {}, ...l }); }
    getLayer(id: string) { return this.layers.find(l => l.id === id); }
    getStyle() { return { layers: this.layers }; }
    getLayoutProperty(id: string, k: string) { return this.getLayer(id).layout?.[k]; }
    setLayoutProperty(id: string, k: string, v: any) { const l = this.getLayer(id); (l.layout = l.layout || {})[k] = v; }
    getPaintProperty(id: string, k: string) { return this.getLayer(id).paint?.[k]; }
    setPaintProperty(id: string, k: string, v: any) { const l = this.getLayer(id); (l.paint = l.paint || {})[k] = v; }
    get touchZoomRotate() { return { disableRotation() {} }; }
    on(ev: string, f: (e?: any) => void) { mapOn[ev] = f; }
    easeTo() {} fitBounds() {}
  }
  const win: any = {
    ReactNativeWebView: { postMessage: (m: string) => posted.push(JSON.parse(m)) },
    maplibregl: { Map: FakeMap, AttributionControl: class {}, Marker: class { setLngLat() { return this; } addTo() { return this; } remove() {} getElement() { return el(); } setRotation() { return this; } } },
    addEventListener() {}, setTimeout: () => 0,
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(style) }),
    document: { getElementById: el, createElement: el, head: el(), documentElement: el(), body: el(), addEventListener() {} },
    performance: { now: () => 0 }, requestAnimationFrame() {}, JSON, Math, Object,
  };
  win.window = win; win.parent = win;
  vm.runInNewContext(script, win);
  return { posted, mapOn, win, map: () => fake };
}

test('page: Map -> Satellite -> Map restores the Google-like map exactly', async () => {
  const p = runPage();
  await new Promise(r => setImmediate(r));
  p.mapOn.load();
  const before = JSON.stringify(p.map().layers);
  assert.equal(p.map().sources.sat, undefined, 'no imagery downloaded until satellite is chosen');
  p.win.setMapState({ satellite: true });
  const m = p.map();
  assert.equal(m.sources.sat.tiles[0], SAT_TILES);
  assert.equal(m.sources.sat.attribution, SAT_ATTRIBUTION);
  assert.equal(m.layers[1].id, 'sat', 'imagery sits right above the background');
  assert.equal(m.getLayer('sat').layout.visibility, 'visible');
  assert.equal(m.getLayer('water').layout.visibility, 'none');
  assert.equal(m.getLayer('label_city').paint['text-color'], '#FFFFFF');
  assert.notEqual(m.getLayer('route-line').layout.visibility, 'none', 'ride route stays on top');
  assert.deepEqual(p.posted.at(-1), { type: 'mapType', satellite: true });
  p.win.setMapState({ satellite: false });
  assert.equal(m.getLayer('sat').layout.visibility, 'none');
  const after = JSON.stringify(m.layers.filter((l: any) => l.id !== 'sat'));
  // same layers, same colours (visibility 'visible' written back is equivalent to unset)
  assert.equal(after.replace(/"visibility":"visible"/g, '').replace(/,"layout":\{\}|"layout":\{\},?/g, ''), before.replace(/"visibility":"visible"/g, '').replace(/,"layout":\{\}|"layout":\{\},?/g, ''));
  // switching again reuses the source
  p.win.setMapState({ satellite: true });
  assert.equal(m.layers.filter((l: any) => l.id === 'sat').length, 1);
  assert.ok(!p.posted.some(x => x.type === 'error'), JSON.stringify(p.posted.filter(x => x.type === 'error')));
});
