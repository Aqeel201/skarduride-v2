// In-app APK updater (Rider 2.3.4 / Captain 1.1.4): node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApkInstaller, apkFileName, mb, percentOf, progressOf, versionCodeOf, type InstallerDeps, type InstallState } from '../src/update/installerLogic.ts';

const BIG = 54_000_000;
const target = { versionCode: 15, latestVersion: '2.3.4', apkUrl: 'https://github.com/Aqeel201/skarduride-v2/releases/download/v1.3.4/SkarduRide-v2.3.4.apk' };

/** Fake native layer: in-memory files, a controllable download, recorded calls. */
function fake(opts: { status?: number; size?: number; can?: (boolean | null)[]; ask?: boolean; installerThrows?: boolean; failDownload?: boolean } = {}) {
  const files = new Map<string, number>();
  const calls: string[] = [];
  const can = [...(opts.can ?? [true])];
  let finish: (r: { status: number } | undefined) => void = () => {};
  let fail: (e: Error) => void = () => {};
  let progress: (a: number, b: number) => void = () => {};
  let lastDest = '';
  const deps: InstallerDeps = {
    cacheDir: 'file:///data/user/0/com.skarduride.app/cache/',
    download(url, dest, p) {
      calls.push(`download ${url}`); progress = p; lastDest = dest;
      return {
        done: new Promise((res, rej) => { finish = res; fail = rej; }),
        cancel: async () => { calls.push('cancel'); finish(undefined); },
      };
    },
    info: async path => ({ exists: files.has(path), size: files.get(path) ?? 0 }),
    list: async dir => [...files.keys()].filter(k => k.startsWith(dir)).map(k => k.slice(dir.length)),
    ensureDir: async () => {},
    remove: async path => { files.delete(path); },
    move: async (from, to) => { files.set(to, files.get(from)!); files.delete(from); },
    canInstall: async () => (can.length > 1 ? can.shift()! : can[0]),
    askPermission: async () => { calls.push('ask'); return opts.ask ?? true; },
    openPermissionSettings: async () => { calls.push('settings'); },
    openInstaller: async uri => { calls.push(`installer ${uri}`); if (opts.installerThrows) throw new Error('no activity'); },
  };
  const ctl = {
    progress: (a: number, b: number) => progress(a, b),
    complete: (status = opts.status ?? 200, size = opts.size ?? BIG) => { files.set(lastDest, size); finish({ status }); },
    fail: () => fail(new Error('network')),
  };
  return { deps, files, calls, ctl };
}
const tick = () => new Promise(r => setImmediate(r));
/** Starts and lets it reach the download; returns the pending start() wrapped (an async fn would await it). */
async function startDownload(inst: ApkInstaller) { const p = inst.start(target); for (let i = 0; i < 5; i++) await tick(); return [p] as const; }

test('helpers: file names, progress, MB', () => {
  assert.equal(apkFileName(15), 'update-vc15.apk');
  assert.equal(versionCodeOf('update-vc15.apk'), 15);
  assert.equal(versionCodeOf('update-vc6.apk.part'), 6);
  assert.equal(versionCodeOf('something.apk'), null);
  assert.equal(progressOf(50, 200), 0.25);
  assert.equal(progressOf(10, -1), 0);
  assert.equal(progressOf(300, 200), 1);
  assert.equal(percentOf(0.999), 99);
  assert.equal(mb(54_525_952), '52.0');
});

test('happy path: downloads into cache with % progress, then opens the installer for that file', async () => {
  const f = fake();
  const inst = new ApkInstaller(f.deps);
  const seen: InstallState[] = [];
  inst.subscribe(s => seen.push(s));
  const [done] = await startDownload(inst);
  assert.equal(inst.state.phase, 'downloading');
  f.ctl.progress(0, BIG);
  f.ctl.progress(BIG / 4, BIG);
  f.ctl.progress(BIG / 4 + 10, BIG); // same whole percent: no extra re-render
  f.ctl.progress(BIG / 2, BIG);
  assert.deepEqual(seen.filter(s => s.phase === 'downloading').map(s => percentOf((s as any).progress)), [0, 0, 25, 50]);
  f.ctl.complete();
  await done;
  const apk = f.deps.cacheDir + 'apk-updates/update-vc15.apk';
  assert.ok(f.files.has(apk) && !f.files.has(apk + '.part'), 'part file renamed to final name');
  assert.deepEqual(f.calls, [`download ${target.apkUrl}`, `installer ${apk}`]);
  assert.equal(inst.state.phase, 'installing');
});

test('install permission off: themed ask -> settings -> installer once allowed', async () => {
  const f = fake({ can: [false, true] });
  const inst = new ApkInstaller(f.deps);
  const [done] = await startDownload(inst);
  f.ctl.complete(); await done;
  assert.deepEqual(f.calls.slice(1), ['ask', 'settings', `installer ${inst.pathFor(15)}`]);
  assert.equal(inst.state.phase, 'installing');
});

test('permission still off after settings, or user says Not now: waits in needsPermission; Allow & install resumes', async () => {
  const f = fake({ can: [false, false, false, true], ask: false });
  const inst = new ApkInstaller(f.deps);
  const [done] = await startDownload(inst);
  f.ctl.complete(); await done;
  assert.equal(inst.state.phase, 'needsPermission');
  assert.ok(!f.calls.some(c => c.startsWith('installer')));
  await inst.allowAndInstall(); // can: false -> settings, then install(): false -> ask (Not now)
  assert.equal(inst.state.phase, 'needsPermission');
  await inst.allowAndInstall(); // can: true now
  assert.equal(inst.state.phase, 'installing');
  assert.equal(f.calls.filter(c => c.startsWith('download')).length, 1, 'no second download');
});

test('older native build (canInstall unknown): goes straight to the installer', async () => {
  const f = fake({ can: [null] });
  const inst = new ApkInstaller(f.deps);
  const [done] = await startDownload(inst); f.ctl.complete(); await done;
  assert.ok(!f.calls.includes('ask'));
  assert.equal(inst.state.phase, 'installing');
});

test('HTTP error or tiny file = download error, no installer; retry downloads again', async () => {
  for (const [status, size] of [[404, 9_000], [200, 300]]) {
    const f = fake();
    const inst = new ApkInstaller(f.deps);
    const [done] = await startDownload(inst); f.ctl.complete(status, size); await done;
    assert.deepEqual(inst.state, { phase: 'error', version: '2.3.4', kind: 'download' });
    assert.equal(f.files.size, 0, 'broken part removed');
    assert.ok(!f.calls.some(c => c.startsWith('installer')));
    const again = inst.retry(); for (let i = 0; i < 5; i++) await tick(); f.ctl.complete(200, BIG); await again;
    assert.equal(inst.state.phase, 'installing');
  }
});

test('network failure = download error', async () => {
  const f = fake();
  const inst = new ApkInstaller(f.deps);
  const [done] = await startDownload(inst); f.ctl.fail(); await done;
  assert.equal(inst.state.phase, 'error');
});

test('cancel stops the download, removes the part file, back to idle', async () => {
  const f = fake();
  const inst = new ApkInstaller(f.deps);
  const [done] = await startDownload(inst);
  f.ctl.progress(1000, BIG);
  await inst.cancel(); await done;
  assert.equal(inst.state.phase, 'idle');
  assert.ok(f.calls.includes('cancel'));
  assert.equal(f.files.size, 0);
});

test('installer cannot open = install error (download kept for retry)', async () => {
  const f = fake({ installerThrows: true });
  const inst = new ApkInstaller(f.deps);
  const [done] = await startDownload(inst); f.ctl.complete(); await done;
  assert.deepEqual(inst.state, { phase: 'error', version: '2.3.4', kind: 'install' });
  assert.ok(f.files.has(inst.pathFor(15)));
});

test('already downloaded (e.g. app restarted after allowing installs): no new download', async () => {
  const f = fake();
  const inst = new ApkInstaller(f.deps);
  f.files.set(inst.pathFor(15), BIG);
  await inst.start(target);
  assert.deepEqual(f.calls, [`installer ${inst.pathFor(15)}`]);
});

test('second tap while downloading is ignored', async () => {
  const f = fake();
  const inst = new ApkInstaller(f.deps);
  const [done] = await startDownload(inst);
  await inst.start(target);
  assert.equal(f.calls.filter(c => c.startsWith('download')).length, 1);
  f.ctl.complete(); await done;
});

test('cleanup removes installed/older versions and stale parts, keeps newer ones', async () => {
  const f = fake();
  const inst = new ApkInstaller(f.deps);
  for (const n of ['update-vc13.apk', 'update-vc15.apk', 'update-vc16.apk', 'update-vc16.apk.part', 'notes.txt']) f.files.set(inst.dir + n, BIG);
  await inst.cleanup(15);
  assert.deepEqual([...f.files.keys()].map(k => k.slice(inst.dir.length)).sort(), ['notes.txt', 'update-vc16.apk']);
});
