// In-app APK updater, pure part (unit tested in test/apkInstaller.test.ts; no React Native imports here).
// Flow: download the release APK into the app's cache (progress %), then hand it to Android's package
// installer. If "Install unknown apps" is off for this app, ask with a themed dialog, open that settings
// screen, and continue when the user comes back. Every native step is injected (see apkInstaller.ts).

export type InstallerDeps = {
  /** App cache directory, ending with '/' (file://...). */
  cacheDir: string;
  /** Starts a download; progress(received, total) is called while it runs. total can be -1 when unknown. */
  download(url: string, dest: string, progress: (received: number, total: number) => void): {
    done: Promise<{ status: number } | undefined>; // undefined = cancelled
    cancel(): Promise<void>;
  };
  info(path: string): Promise<{ exists: boolean; size: number }>;
  list(dir: string): Promise<string[]>;
  ensureDir(dir: string): Promise<void>;
  remove(path: string): Promise<void>;
  move(from: string, to: string): Promise<void>;
  /** true / false, or null when it can't be checked (older native build): then just try the installer. */
  canInstall(): Promise<boolean | null>;
  /** Themed dialog explaining "Install unknown apps"; true when the user chose to open the settings. */
  askPermission(): Promise<boolean>;
  /** Opens this app's "Install unknown apps" screen; resolves when the user comes back. */
  openPermissionSettings(): Promise<void>;
  /** Opens the Android package installer for the downloaded file (content:// URI + read grant). */
  openInstaller(fileUri: string): Promise<void>;
};

export type InstallTarget = { versionCode: number; latestVersion: string; apkUrl: string };

export type InstallState =
  | { phase: 'idle' }
  | { phase: 'downloading'; version: string; progress: number; received: number; total: number }
  | { phase: 'needsPermission'; version: string }
  | { phase: 'installing'; version: string } // installer opened (user may have closed it: "Install now" opens it again)
  | { phase: 'error'; version: string; kind: 'download' | 'install' };

/** Release APKs are ~50 MB; anything under 1 MB is an error page, not an APK. */
export const MIN_APK_BYTES = 1_000_000;
export const UPDATE_DIR = 'apk-updates/';

export const apkFileName = (versionCode: number) => `update-vc${versionCode}.apk`;
/** Version code from a cached file name, or null for anything that isn't ours. */
export const versionCodeOf = (name: string) => { const m = /^update-vc(\d+)\.apk(\.part)?$/.exec(name); return m ? Number(m[1]) : null; };
/** 0..1, or 0 when the total is unknown. */
export const progressOf = (received: number, total: number) => (total > 0 ? Math.max(0, Math.min(1, received / total)) : 0);
export const percentOf = (p: number) => Math.floor(p * 100);
export const mb = (bytes: number) => (bytes > 0 ? (bytes / 1_048_576).toFixed(1) : '0');

export class ApkInstaller {
  state: InstallState = { phase: 'idle' };
  private target: InstallTarget | null = null;
  private task: { cancel(): Promise<void> } | null = null;
  private cancelled = false;
  private listeners = new Set<(s: InstallState) => void>();

  private deps: InstallerDeps;
  constructor(deps: InstallerDeps) { this.deps = deps; }

  subscribe(fn: (s: InstallState) => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private set(s: InstallState) { this.state = s; this.listeners.forEach(l => l(s)); }

  get dir() { return this.deps.cacheDir + UPDATE_DIR; }
  pathFor(versionCode: number) { return this.dir + apkFileName(versionCode); }

  /** Download (or reuse an already downloaded file) and install. Ignored while a download is running. */
  async start(target: InstallTarget) {
    if (this.state.phase === 'downloading') return;
    this.target = target;
    const dest = this.pathFor(target.versionCode);
    const version = target.latestVersion;
    try {
      const have = await this.deps.info(dest);
      if (!(have.exists && have.size >= MIN_APK_BYTES)) {
        const ok = await this.download(target, dest);
        if (!ok) return; // cancelled or failed (state already set)
      }
    } catch {
      this.set({ phase: 'error', version, kind: 'download' });
      return;
    }
    await this.install();
  }

  private async download(target: InstallTarget, dest: string) {
    const version = target.latestVersion;
    const part = dest + '.part';
    this.cancelled = false;
    this.set({ phase: 'downloading', version, progress: 0, received: 0, total: -1 });
    await this.deps.ensureDir(this.dir);
    await this.deps.remove(part);
    let lastPct = -1;
    const task = this.deps.download(target.apkUrl, part, (received, total) => {
      if (this.cancelled) return;
      const progress = progressOf(received, total);
      const pct = percentOf(progress);
      if (pct === lastPct && total > 0) return; // one update per whole percent
      lastPct = pct;
      this.set({ phase: 'downloading', version, progress, received, total });
    });
    this.task = task;
    let res: { status: number } | undefined;
    try { res = await task.done; } finally { this.task = null; }
    if (this.cancelled || !res) {
      await this.deps.remove(part).catch(() => {});
      if (this.state.phase === 'downloading') this.set({ phase: 'idle' });
      return false;
    }
    const got = await this.deps.info(part);
    if (res.status < 200 || res.status >= 300 || !got.exists || got.size < MIN_APK_BYTES) {
      await this.deps.remove(part).catch(() => {});
      this.set({ phase: 'error', version, kind: 'download' });
      return false;
    }
    await this.deps.remove(dest);
    await this.deps.move(part, dest);
    return true;
  }

  /** Opens the installer for the downloaded file; asks for "Install unknown apps" first when it is off. */
  async install() {
    const t = this.target;
    if (!t) return;
    const version = t.latestVersion;
    const dest = this.pathFor(t.versionCode);
    try {
      let can = await this.deps.canInstall();
      if (can === false) {
        this.set({ phase: 'needsPermission', version });
        if (!(await this.deps.askPermission())) return;
        await this.deps.openPermissionSettings();
        can = await this.deps.canInstall();
        if (can === false) return; // still off: the panel keeps "Allow & install"
      }
      this.set({ phase: 'installing', version });
      await this.deps.openInstaller(dest);
    } catch {
      this.set({ phase: 'error', version, kind: 'install' });
    }
  }

  /** "Allow & install" after the user said not now in the dialog: straight to the settings screen. */
  async allowAndInstall() {
    const t = this.target;
    if (!t) return;
    try {
      if ((await this.deps.canInstall()) === false) await this.deps.openPermissionSettings();
    } catch { /* the installer step reports its own error */ }
    await this.install();
  }

  async cancel() {
    if (this.state.phase !== 'downloading') { this.set({ phase: 'idle' }); return; }
    this.cancelled = true;
    const task = this.task;
    this.set({ phase: 'idle' });
    if (task) await task.cancel().catch(() => {});
  }

  retry() { return this.target ? this.start(this.target) : Promise.resolve(); }

  /** Deletes cached update files this build no longer needs (already installed versions, broken parts). */
  async cleanup(currentCode: number) {
    if (this.state.phase === 'downloading') return;
    try {
      for (const name of await this.deps.list(this.dir)) {
        const vc = versionCodeOf(name);
        if (vc === null) continue;
        if (vc <= currentCode || name.endsWith('.part')) await this.deps.remove(this.dir + name);
      }
    } catch { /* folder missing: nothing to clean */ }
  }
}
