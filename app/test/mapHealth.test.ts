// Captain blank-map fix (2026-12-16): the map page reports boot / ready / fatal / health, and the screen reloads a
// WebView whose map died (GPU context lost in the background, WebGL failed to start, renderer gone). node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { MAP_HEALTH, mapMsgAction, pingTimedOut, reloadDelayMs } from '../src/map/mapHealth.ts';

// mapHtml.ts uses extension-less imports (Metro style); let node resolve them to .ts for this test.
register('data:text/javascript,' + encodeURIComponent(
  "export async function resolve(s, c, n) { try { return await n(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[cm]?[jt]sx?$/.test(s)) return n(s + '.ts', c); throw e; } }"));
const { mapHtml } = await import('../src/map/mapHtml.ts');

test('message -> action', () => {
  assert.equal(mapMsgAction({ type: 'boot' }), 'booted');
  assert.equal(mapMsgAction({ type: 'ready' }), 'ready');
  assert.equal(mapMsgAction({ type: 'fatal', reason: 'contextlost' }), 'reload');
  assert.equal(mapMsgAction({ type: 'health', ok: true }), 'healthy');
  assert.equal(mapMsgAction({ type: 'health', ok: false }), 'reload');
  assert.equal(mapMsgAction({ type: 'tap' }), 'none');
  assert.equal(mapMsgAction(null), 'none');
});

test('reload back-off and ping timeout', () => {
  assert.deepEqual([0, 1, 2, 3].map(reloadDelayMs), [800, 1600, 3200, 6400]);
  assert.equal(reloadDelayMs(30), 20000);
  assert.equal(pingTimedOut(null, 1e9), false);
  assert.equal(pingTimedOut(1000, 1000 + MAP_HEALTH.pingTimeoutMs - 1), false);
  assert.equal(pingTimedOut(1000, 1000 + MAP_HEALTH.pingTimeoutMs), true);
  assert.ok(MAP_HEALTH.bootTimeoutMs > MAP_HEALTH.pingTimeoutMs && MAP_HEALTH.maxAutoReloads >= 3);
});

// Run the real page script in a sandbox with a fake MapLibre to check what it tells the app.
function runPage(opts: { mapThrows?: boolean }) {
  const html = mapHtml('err', false);
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  const posted: any[] = [];
  const timers: (() => void)[] = [];
  const canvasListeners: Record<string, () => void> = {};
  let mapOn: Record<string, (e?: any) => void> = {};
  const el = () => ({ style: { display: '', setProperty() {} }, appendChild() {}, addEventListener() {} });
  class FakeMap {
    constructor() { if (opts.mapThrows) throw new Error('Failed to initialize WebGL'); }
    getCanvas() { return { addEventListener: (t: string, f: () => void) => { canvasListeners[t] = f; }, clientWidth: 360, clientHeight: 700 }; }
    getContainer() { return { clientWidth: 360, clientHeight: 700 }; }
    addControl() {} resize() {} triggerRepaint() {} addSource() {} addLayer() {} getSource() { return { setData() {} }; }
    get touchZoomRotate() { return { disableRotation() {} }; }
    on(ev: string, f: (e?: any) => void) { mapOn[ev] = f; }
  }
  const style = { layers: [] };
  const win: any = {
    ReactNativeWebView: { postMessage: (m: string) => posted.push(JSON.parse(m)) },
    maplibregl: { Map: FakeMap, AttributionControl: class {} },
    addEventListener() {},
    setTimeout: (f: () => void) => { timers.push(f); return timers.length; },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(style) }),
    document: { getElementById: el, createElement: el, head: el(), documentElement: el(), addEventListener() {} },
    performance: { now: () => 0 }, requestAnimationFrame() {}, JSON, Math,
  };
  win.window = win; win.parent = win;
  vm.runInNewContext(script, win);
  return { posted, timers, canvasListeners, mapOn: () => mapOn, win };
}

test('page: boot, then ready; health ok', async () => {
  const p = runPage({});
  await new Promise(r => setImmediate(r));
  assert.equal(p.posted[0].type, 'boot');
  p.mapOn().load();
  assert.ok(p.posted.some(m => m.type === 'ready'));
  p.win.__health();
  assert.deepEqual(p.posted.at(-1), { type: 'health', ok: true, loaded: true, gl: true });
});

test('page: WebGL cannot start -> fatal (app reloads instead of a blank grey map)', async () => {
  const p = runPage({ mapThrows: true });
  await new Promise(r => setImmediate(r));
  assert.ok(p.posted.some(m => m.type === 'fatal' && m.reason === 'webgl'));
});

test('page: GPU context lost and not restored -> health not ok + fatal', async () => {
  const p = runPage({});
  await new Promise(r => setImmediate(r));
  p.mapOn().load();
  p.canvasListeners.webglcontextlost();
  p.win.__health();
  assert.equal(p.posted.at(-1).ok, false);
  p.timers.forEach(f => f());
  assert.ok(p.posted.some(m => m.type === 'fatal' && m.reason === 'contextlost'));
});

test('page: context restored in time -> no reload', async () => {
  const p = runPage({});
  await new Promise(r => setImmediate(r));
  p.mapOn().load();
  p.canvasListeners.webglcontextlost();
  p.canvasListeners.webglcontextrestored();
  p.timers.forEach(f => f());
  assert.ok(!p.posted.some(m => m.type === 'fatal'));
});

test('web-preview version names match app.config.js', () => {
  const cfg = readFileSync(new URL('../app.config.js', import.meta.url), 'utf8');
  const variant = readFileSync(new URL('../src/variant.ts', import.meta.url), 'utf8');
  const ver = (src: string, key: string) => src.match(new RegExp(`${key}: \\{[\\s\\S]*?version: '([\\d.]+)'`))?.[1];
  const map = variant.match(/VARIANT_VERSIONS[^=]*=\s*\{ customer: '([\d.]+)', captain: '([\d.]+)' \}/);
  assert.ok(map, 'VARIANT_VERSIONS in variant.ts');
  assert.equal(map![1], ver(cfg, 'customer'));
  assert.equal(map![2], ver(cfg, 'captain'));
});
