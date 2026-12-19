// 19 Dec 2026: Driver/Captain CNIC half-auto verification (free, no NADRA Verisys).
// - OCR of the CNIC photos with tesseract.js (bundled English model, runs on the server) -> name, CNIC number,
//   date of birth / issue / expiry, so the Captain app can auto-fill the form.
// - Selfie vs CNIC photo face match with face-api (TensorFlow.js, WASM backend) -> a match score.
// - Automatic checks (expired CNIC, duplicate CNIC, name / number match, age 18+) for the admin, who still gives the
//   final approval. Nothing here ever approves a driver by itself.
// The pure helpers (parse, dates, similarity, checks) have no heavy dependencies and are unit-tested; the OCR / face
// engine is loaded lazily on first use and every failure degrades to "auto-check unavailable", never to an error
// that would stop a driver from submitting.
const path = require('path');

// ---------- dates (CNIC dates are DD.MM.YYYY, Pakistan time) ----------
const PKT_MS = 5 * 3600 * 1000;
/** 'DD.MM.YYYY' (also - / or space separated) -> 'YYYY-MM-DD', or '' when not a real date. */
function normDate(s) {
  const m = String(s || '').trim().match(/^(\d{1,2})\s*[.\-\/ ]\s*(\d{1,2})\s*[.\-\/ ]\s*(\d{4})$/);
  if (!m) return '';
  const d = +m[1], mo = +m[2], y = +m[3];
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1) return '';
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return ''; // 31.02 etc.
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
/** 'YYYY-MM-DD' -> 'DD.MM.YYYY' (how the CNIC prints it). */
const showDate = iso => iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '';
/** Today's date in Pakistan as 'YYYY-MM-DD'. */
const todayPk = (now = Date.now()) => new Date(now + PKT_MS).toISOString().slice(0, 10);
/** A CNIC is valid through its expiry date and expired from the next day (Pakistan time). */
const isExpired = (iso, now = Date.now()) => !!iso && iso < todayPk(now);
/** Full years between a 'YYYY-MM-DD' birth date and today in Pakistan. */
function ageYears(iso, now = Date.now()) {
  if (!iso) return null;
  const t = todayPk(now);
  let a = +t.slice(0, 4) - +iso.slice(0, 4);
  if (t.slice(5) < iso.slice(5)) a--;
  return a;
}

// ---------- CNIC number ----------
const normCnic = c => { const d = String(c || '').replace(/\D/g, ''); return d.length === 13 ? d : null; };
const fmtCnic = d => d ? `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}` : '';
// First digit = province code (1 KP, 2 FATA, 3 Punjab, 4 Sindh, 5 Balochistan, 6 Islamabad, 7 Gilgit-Baltistan).
const cnicLooksValid = d => !!d && /^[1-7]\d{12}$/.test(d);
// OCR often reads digits as look-alike letters inside a number.
const DIGIT_FIX = { O: '0', o: '0', D: '0', Q: '0', I: '1', l: '1', i: '1', '|': '1', '!': '1', Z: '2', z: '2', S: '5', s: '5', B: '8', G: '6', b: '6', T: '7', g: '9', q: '9' };
const fixDigits = s => s.replace(/[OoDQIli|!ZzSsBGbTgq]/g, ch => DIGIT_FIX[ch] || ch);
/** Finds a CNIC number (12345-1234567-1) in OCR text; tolerant of spaces, dots and letter/digit mix-ups. */
function findCnic(text) {
  const t = String(text || '');
  const strict = t.match(/(\d{5})\s*[-–—.~_ ]\s*(\d{7})\s*[-–—.~_ ]\s*(\d)(?!\d)/);
  if (strict) return strict[1] + strict[2] + strict[3];
  // Loose: a token of digit-like characters with two dashes, letters fixed to digits.
  const loose = t.match(/([0-9OoDQIli|!ZzSsBGbTgq]{5})\s*[-–—.]\s*([0-9OoDQIli|!ZzSsBGbTgq]{7})\s*[-–—.]\s*([0-9OoDQIli|!ZzSsBGbTgq])(?![0-9])/);
  if (loose) { const d = fixDigits(loose[1] + loose[2] + loose[3]); if (/^\d{13}$/.test(d)) return d; }
  const plain = t.replace(/[^\d\n]/g, ' ').match(/(?<!\d)(\d{13})(?!\d)/);
  return plain ? plain[1] : '';
}

// ---------- OCR text -> fields ----------
const DATE_RE = /([0-9OoIlSB]{1,2})\s*[.\-\/,]\s*([0-9OoIlSB]{1,2})\s*[.\-\/,]\s*([0-9OoIlSB]{4})/g;
function datesIn(line) {
  const out = [];
  for (const m of String(line).matchAll(DATE_RE)) {
    const iso = normDate(`${fixDigits(m[1])}.${fixDigits(m[2])}.${fixDigits(m[3])}`);
    if (iso) out.push(iso);
  }
  return out;
}
const cleanName = s => String(s || '').replace(/[^A-Za-z .'-]/g, ' ').replace(/\s+/g, ' ').trim()
  .split(' ').filter(w => w.length > 1 || /^[A-Z]$/.test(w)).join(' ')
  .replace(/\b([a-z])/g, c => c.toUpperCase()).slice(0, 60);
const LABELS = /(name|father|husband|gender|country|identity|number|date|birth|issue|expiry|holder|signature|pakistan|national|card|stay)/i;

/**
 * Reads the printed fields from CNIC OCR text (front or back of an old or new / Smart CNIC).
 * Returns { cnic, name, fatherName, dob, issue, expiry, lifetime } with '' for anything not found.
 */
function parseCnicText(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const out = { cnic: findCnic(text), name: '', fatherName: '', dob: '', issue: '', expiry: '', lifetime: false };
  const valueAfter = i => { // the value printed on the label's line (after the label) or on the next line
    const same = lines[i].replace(/^.*?(name)\s*[:.\-]?\s*/i, '');
    if (same && same !== lines[i] && cleanName(same).length >= 3 && !LABELS.test(same)) return cleanName(same);
    for (let j = i + 1; j < Math.min(lines.length, i + 3); j++) {
      if (LABELS.test(lines[j])) continue;
      const n = cleanName(lines[j]);
      if (n.length >= 3) return n;
    }
    return '';
  };
  const dateAfter = i => { // a date on the label's line or the next two lines
    for (let j = i; j < Math.min(lines.length, i + 3); j++) { const d = datesIn(lines[j]); if (d.length) return d[0]; }
    return '';
  };
  lines.forEach((l, i) => {
    if (/(father|husband)\s*name/i.test(l)) { if (!out.fatherName) out.fatherName = valueAfter(i); }
    else if (/\bname\b/i.test(l) && !out.name) out.name = valueAfter(i);
    if (/birth/i.test(l) && !out.dob) out.dob = dateAfter(i);
    if (/issue/i.test(l) && !out.issue) out.issue = dateAfter(i);
    if (/expir/i.test(l) && !out.expiry) {
      if (/life\s*time/i.test(lines.slice(i, i + 2).join(' '))) out.lifetime = true;
      else out.expiry = dateAfter(i);
    }
  });
  // No labels read: use the order of the dates (birth < issue < expiry).
  const all = [...new Set(lines.flatMap(datesIn))].sort();
  if (all.length >= 3) {
    if (!out.dob) out.dob = all[0];
    if (!out.expiry && !out.lifetime) out.expiry = all[all.length - 1];
    if (!out.issue) out.issue = all[all.length - 2];
  } else if (all.length === 2 && !out.expiry && !out.lifetime && !out.issue) {
    // Back of some cards: issue + expiry only, ten years apart.
    if (+all[1].slice(0, 4) - +all[0].slice(0, 4) >= 5 && +all[0].slice(0, 4) > 1990) { out.issue = all[0]; out.expiry = all[1]; }
  }
  if (out.dob && out.expiry && out.dob >= out.expiry) out.dob = '';
  return out;
}

/** Merges front + back readings: front wins for names, any side gives a number / dates. */
function mergeOcr(front, back) {
  const f = front || {}, b = back || {};
  return {
    cnic: f.cnic || b.cnic || '', name: f.name || '', fatherName: f.fatherName || '',
    dob: f.dob || b.dob || '', issue: f.issue || b.issue || '', expiry: f.expiry || b.expiry || '',
    lifetime: !!(f.lifetime || b.lifetime),
  };
}

// ---------- name similarity ----------
function lev(a, b) {
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
const nameKey = s => String(s || '').toLowerCase().replace(/\b(muhammad|mohammad|mohd|muhammed|md)\b/g, 'm').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
/** 0..1 how alike two names are (word order, spacing, case and "Muhammad"/"M." spellings ignored, small OCR typos tolerated). */
function nameSimilarity(a, b) {
  const x = nameKey(a), y = nameKey(b);
  if (!x || !y) return 0;
  const sx = x.split(' ').sort().join(' '), sy = y.split(' ').sort().join(' ');
  const r1 = 1 - lev(sx, sy) / Math.max(sx.length, sy.length);
  const r2 = 1 - lev(x.replace(/ /g, ''), y.replace(/ /g, '')) / Math.max(x.replace(/ /g, '').length, y.replace(/ /g, '').length);
  return Math.max(0, Math.round(Math.max(r1, r2) * 100) / 100);
}

// ---------- face score ----------
// face-api descriptor distance: ~0.3-0.45 same person, >0.6 different people. Shown as 0-100 %.
const facePct = d => d == null ? null : Math.max(0, Math.min(100, Math.round(100 * (1 - (d - 0.3) / 0.5))));
const faceVerdict = pct => pct == null ? 'unknown' : pct >= 55 ? 'match' : pct >= 40 ? 'unsure' : 'no_match';

/**
 * Automatic checks for the admin. Every input is optional. Returns
 * { checks: [{ key, status: 'pass'|'warn'|'fail', label }], score 0-100, verdict: 'looks_good'|'check'|'problem' }.
 */
function buildChecks({ entered = {}, ocr = null, face = null, duplicateOf = null, ocrDuplicateOf = null, now = Date.now() }) {
  const checks = [];
  const add = (key, status, label) => checks.push({ key, status, label });
  const o = ocr || {};
  // 1. expiry (entered by the driver, else read from the card)
  const exp = entered.expiry || o.expiry || '';
  const lifetime = entered.lifetime || (!entered.expiry && o.lifetime);
  if (lifetime) add('expiry', 'pass', 'CNIC valid for lifetime');
  else if (!exp) add('expiry', 'warn', 'CNIC expiry date not known: check the card');
  else if (isExpired(exp, now)) add('expiry', 'fail', `CNIC expired on ${showDate(exp)}`);
  else add('expiry', 'pass', `CNIC valid until ${showDate(exp)}`);
  if (entered.expiry && o.expiry && entered.expiry !== o.expiry) add('expiryMatch', 'warn', `Expiry typed ${showDate(entered.expiry)}, card reads ${showDate(o.expiry)}`);
  // 2. duplicate CNIC
  if (duplicateOf) add('duplicate', 'fail', `CNIC already used by another driver (${duplicateOf})`);
  else add('duplicate', 'pass', 'CNIC not used by any other driver');
  if (ocrDuplicateOf) add('ocrDuplicate', 'fail', `CNIC on the photo belongs to another driver (${ocrDuplicateOf})`);
  // 3. CNIC number vs the photo
  const ent = normCnic(entered.cnic);
  if (ent && !cnicLooksValid(ent)) add('cnicFormat', 'warn', 'CNIC number does not start with a Pakistani province code (1-7)');
  if (!o.cnic) add('cnicMatch', 'warn', 'Could not read the CNIC number on the photo');
  else if (ent && o.cnic === ent) add('cnicMatch', 'pass', 'CNIC number matches the photo');
  else if (ent) {
    const diff = [...ent].filter((c, i) => c !== o.cnic[i]).length;
    add('cnicMatch', diff <= 1 ? 'warn' : 'fail', diff <= 1 ? `CNIC number differs by one digit from the photo (${fmtCnic(o.cnic)})` : `CNIC number does not match the photo (${fmtCnic(o.cnic)})`);
  }
  // 4. name vs the photo
  if (!o.name) add('nameMatch', 'warn', 'Could not read the name on the photo');
  else if (entered.fullName) {
    const s = nameSimilarity(entered.fullName, o.name);
    add('nameMatch', s >= 0.8 ? 'pass' : s >= 0.6 ? 'warn' : 'fail', s >= 0.8 ? 'Name matches the photo' : `Name on the photo reads "${o.name}" (${Math.round(s * 100)}% alike)`);
  }
  // 5. age
  const dob = entered.dob || o.dob;
  const age = ageYears(dob, now);
  if (age != null) add('age', age >= 18 && age <= 80 ? 'pass' : 'fail', age < 18 ? `Driver is under 18 (born ${showDate(dob)})` : age > 80 ? `Check date of birth ${showDate(dob)}` : `Age ${age}`);
  // 6. face
  if (!face || face.pct == null) add('face', 'warn', face && face.error ? `Face match not possible: ${face.error}` : 'Face match not run');
  else { const v = faceVerdict(face.pct); add('face', v === 'match' ? 'pass' : v === 'unsure' ? 'warn' : 'fail', `Selfie vs CNIC photo: ${face.pct}% ${v === 'match' ? 'match' : v === 'unsure' ? '(unsure, look closely)' : '(looks like a different person)'}`); }
  const pts = { pass: 1, warn: 0.5, fail: 0 };
  const score = Math.round(100 * checks.reduce((s, c) => s + pts[c.status], 0) / checks.length);
  const verdict = checks.some(c => c.status === 'fail') ? 'problem' : checks.some(c => c.status === 'warn') ? 'check' : 'looks_good';
  return { checks, score, verdict };
}

/** Hard blocks on submit / approval: expired (confirmed date) CNIC or under 18. Returns an error message or ''. */
function blockReason({ expiry, lifetime, dob }, now = Date.now(), forAdmin = false) {
  if (!lifetime && expiry && isExpired(expiry, now)) return forAdmin
    ? `CNIC expired on ${showDate(expiry)}. Ask the driver to renew it at NADRA and apply again.`
    : `Your CNIC expired on ${showDate(expiry)}. Please renew it at NADRA first, then apply again.`;
  const age = ageYears(dob, now);
  if (age != null && age < 18) return forAdmin ? 'The driver is under 18.' : 'Captains must be at least 18 years old.';
  return '';
}

// ---------- engine (lazy) ----------
const TESS_DIR = path.join(__dirname, '..', 'vendor', 'tessdata');
let ocrWorkerP = null;
function ocrWorker() {
  if (!ocrWorkerP) {
    ocrWorkerP = (async () => {
      const { createWorker } = require('tesseract.js');
      // errorHandler: without it a failed job throws inside tesseract.js and takes the whole server down.
      return createWorker('eng', 1, { langPath: TESS_DIR, cachePath: '/tmp/sr-tess', gzip: true, cacheMethod: 'none', errorHandler: e => console.warn('ocr worker:', String(e).slice(0, 120)) });
    })().catch(e => { ocrWorkerP = null; throw e; });
  }
  return ocrWorkerP;
}
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what + ' timed out')), ms).unref?.())]);
const isImage = buf => Buffer.isBuffer(buf) && buf.length > 2000 && ((buf[0] === 0xff && buf[1] === 0xd8) || buf[0] === 0x89);

/** OCR one CNIC photo -> parsed fields + confidence. Throws on unreadable input. */
function resetOcr() { // a crashed / stuck WASM worker is not reused
  const p = ocrWorkerP; ocrWorkerP = null;
  if (p) p.then(w => w.terminate()).catch(() => {});
}
// Decodes the photo first: a corrupt image must never reach the OCR engine (its WASM aborts on some broken files).
function checkDecodes(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    const j = require('jpeg-js').decode(buf, { useTArray: true, formatAsRGBA: false, maxMemoryUsageInMB: 256 });
    if (!j || j.width < 200 || j.height < 120) throw new Error('photo too small');
  }
}
async function ocrCnic(buf, { timeoutMs = 15000 } = {}) {
  if (!isImage(buf)) throw new Error('not a readable photo');
  try { checkDecodes(buf); } catch { throw new Error('not a readable photo'); }
  const w = await withTimeout(ocrWorker(), timeoutMs, 'OCR start');
  let r;
  try { r = await withTimeout(w.recognize(buf), timeoutMs, 'OCR'); }
  catch (e) { resetOcr(); throw new Error('OCR failed: ' + String((e && e.message) || e).slice(0, 80)); }
  const text = (r && r.data && r.data.text) || '';
  return { ...parseCnicText(text), confidence: Math.round((r && r.data && r.data.confidence) || 0), text: text.slice(0, 1500) };
}

let faceP = null;
function faceEngine() {
  if (!faceP) {
    faceP = (async () => {
      require('@tensorflow/tfjs');
      const wasm = require('@tensorflow/tfjs-backend-wasm');
      const faceapi = require('@vladmandic/face-api/dist/face-api.node-wasm.js');
      const wasmDir = path.dirname(require.resolve('@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm'));
      if (wasm.setWasmPaths) wasm.setWasmPaths(wasmDir + path.sep);
      await faceapi.tf.setBackend('wasm'); await faceapi.tf.ready();
      const M = path.join(path.dirname(require.resolve('@vladmandic/face-api/package.json')), 'model');
      await faceapi.nets.ssdMobilenetv1.loadFromDisk(M);
      await faceapi.nets.faceLandmark68Net.loadFromDisk(M);
      await faceapi.nets.faceRecognitionNet.loadFromDisk(M);
      return faceapi;
    })().catch(e => { faceP = null; throw e; });
  }
  return faceP;
}
async function descriptor(faceapi, buf) {
  if (!(Buffer.isBuffer(buf) && buf[0] === 0xff && buf[1] === 0xd8)) throw new Error('photo is not a JPEG');
  const jpeg = require('jpeg-js');
  const j = jpeg.decode(buf, { useTArray: true, formatAsRGBA: false, maxMemoryUsageInMB: 256 });
  const t = faceapi.tf.tensor3d(j.data, [j.height, j.width, 3]);
  try {
    const opts = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.3, maxResults: 3 });
    const r = await faceapi.detectAllFaces(t, opts).withFaceLandmarks().withFaceDescriptors();
    if (!r.length) return null;
    r.sort((a, b) => b.detection.box.area - a.detection.box.area); // biggest face = the card holder / the selfie
    return r[0].descriptor;
  } finally { t.dispose(); }
}
/** Selfie vs CNIC front face match -> { distance, pct, verdict } or { error }. Never throws. */
async function compareFaces(selfieBuf, cnicBuf, { timeoutMs = 20000 } = {}) {
  try {
    const faceapi = await withTimeout(faceEngine(), timeoutMs, 'face engine');
    const [a, b] = await withTimeout(Promise.all([descriptor(faceapi, selfieBuf), descriptor(faceapi, cnicBuf)]), timeoutMs, 'face match');
    if (!a) return { error: 'no face found in the selfie' };
    if (!b) return { error: 'no face found on the CNIC photo' };
    const distance = Math.round(faceapi.euclideanDistance(a, b) * 1000) / 1000;
    const pct = facePct(distance);
    return { distance, pct, verdict: faceVerdict(pct) };
  } catch (e) { return { error: String((e && e.message) || e).slice(0, 120) }; }
}

module.exports = {
  normDate, showDate, todayPk, isExpired, ageYears, normCnic, fmtCnic, cnicLooksValid, findCnic,
  parseCnicText, mergeOcr, nameSimilarity, facePct, faceVerdict, buildChecks, blockReason,
  ocrCnic, compareFaces, isImage,
};
