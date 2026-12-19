// 19 Dec 2026 CNIC half-auto verification end-to-end (src/cnicVerify.js): real OCR + face match on synthetic
// fixtures, auto-fill scan, expired / under-18 / missing-expiry blocks, duplicate CNIC (typed and read from the
// photo), admin auto-check card + re-run, approval guard (confirm needed for photo-only problems, hard block for a
// confirmed expired date) and BACKWARD COMPATIBILITY: Captain apps without X-SR-Features cnicauto submit as before.
// Test users get a unique CNIC each run except the fixture number (71501-2345678-1), which is freed at start and end.
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

module.exports = async function cnicTest({ ok, BASE }) {
  if (!process.env.ADMIN_PASSWORD || !process.env.MONGO_URI) { ok(false, 'ADMIN_PASSWORD + MONGO_URI needed for CNIC tests'); return; }
  const ip = `10.88.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  const call = async (method, p, body, token, headers = {}) => {
    const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  };
  const NEW = { 'X-SR-Features': 'chat,call,rewards,manualpay,waitotp,surge,cnicauto' }; // Captain 1.1.6+
  const OLD = { 'X-SR-Features': 'chat,call,rewards,manualpay,waitotp,surge' };          // Captain 1.1.5 and older
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB || 'skarduride' });
  const users = mongoose.connection.db.collection('users');
  const FIXTURE_CNIC = '7150123456781';
  const free = () => users.updateMany({ 'kyc.cnic': FIXTURE_CNIC }, { $set: { 'kyc.cnic': '', 'kyc.status': 'rejected', 'kyc.reason': 'test cleanup' } });
  await free();
  const fx = f => fs.readFileSync(path.join(__dirname, 'fixtures', 'cnic', f)).toString('base64');
  const fakeJpeg = n => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 7), Buffer.from([0xff, 0xd9])]).toString('base64');
  const sfx = String(Date.now()).slice(-7);
  const login = async (phone, name) => {
    const o = await call('POST', '/auth/request-otp', { phone });
    const v = await call('POST', '/auth/verify-otp', { phone, code: o.demoCode, name });
    return v;
  };
  const vehicle = { type: 'car', model: 'Toyota Corolla', plate: 'GLT-' + sfx.slice(-4), color: 'White' };
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;

  // ---- 1. new Captain app: photos -> scan auto-fill -> blocks -> submit -> admin auto-check ----
  const K = await login('0312' + sfx, 'Karim');
  ok(!!K.token, 'cnic: captain K logged in');
  let r = await call('POST', '/kyc/image', { kind: 'cnicFront', data: fx('cnic-front.jpg') }, K.token, NEW);
  ok(r.ok, 'cnic: real CNIC front photo uploaded');
  r = await call('POST', '/kyc/scan', { kind: 'cnicFront' }, K.token, NEW);
  ok(r.ok && r.fields.cnic === '71501-2345678-1' && r.fields.expiry === '15.06.2030' && r.fields.dob === '12.03.1999' && r.expired === false, 'cnic: scan auto-fills number + expiry + birth date (' + JSON.stringify(r.fields || r) + ')');
  ok(r.ok && /karim/i.test(r.fields.name) && /baig/i.test(r.fields.name), 'cnic: scan reads the name (' + (r.fields && r.fields.name) + ')');
  r = await call('POST', '/kyc/scan', { kind: 'selfie' }, K.token, NEW);
  ok(r.status === 400, 'cnic: only CNIC photos can be scanned');
  for (const [kind, data] of [['cnicBack', fx('cnic-front.jpg')], ['selfie', fx('selfie-same.jpg')], ['license', fakeJpeg(5000)], ['vehicleReg', fakeJpeg(5000)]]) {
    await call('POST', '/kyc/image', { kind, data }, K.token, NEW);
  }
  const base = { fullName: 'Karim Baig', cnic: '71501-2345678-1', vehicle };
  r = await call('POST', '/kyc/submit', base, K.token, NEW);
  ok(r.status === 400 && /expiry/i.test(r.error), 'cnic: new app must send the CNIC expiry date');
  r = await call('POST', '/kyc/submit', { ...base, expiry: '31.02.2030' }, K.token, NEW);
  ok(r.status === 400 && /DD\.MM\.YYYY/.test(r.error), 'cnic: impossible expiry date refused');
  r = await call('POST', '/kyc/submit', { ...base, expiry: '15.06.2025' }, K.token, NEW);
  ok(r.status === 400 && r.code === 'cnic_blocked' && /expired on 15\.06\.2025/.test(r.error), 'cnic: expired CNIC blocked on submit');
  r = await call('POST', '/kyc/submit', { ...base, expiry: '15.06.2030', dob: '01.01.2012' }, K.token, NEW);
  ok(r.status === 400 && r.code === 'cnic_blocked' && /18/.test(r.error), 'cnic: under-18 blocked on submit');
  const t0 = Date.now();
  r = await call('POST', '/kyc/submit', { ...base, expiry: '15.06.2030', dob: '12.03.1999' }, K.token, NEW);
  ok(r.user && r.user.kyc.status === 'pending' && r.kyc.expiry === '2030-06-15' && r.kyc.dob === '1999-03-12', `cnic: submitted -> pending with expiry + dob (${Date.now() - t0} ms incl. auto-check)`);
  let d = await call('GET', `/admin/kyc/${K.user.id}`, null, A);
  ok(d.auto && d.auto.verdict === 'looks_good' && d.auto.score === 100, 'cnic: admin auto-check looks good, score 100 (' + JSON.stringify(d.auto && d.auto.checks && d.auto.checks.filter(c => c.status !== 'pass')) + ')');
  ok(d.auto && d.auto.face && d.auto.face.verdict === 'match' && d.auto.face.pct >= 55, 'cnic: selfie matches CNIC photo (' + JSON.stringify(d.auto && d.auto.face) + ')');
  ok(d.auto && d.auto.ocr && d.auto.ocr.cnic === '71501-2345678-1' && d.auto.ocr.expiry === '15.06.2030', 'cnic: admin sees what was read from the photo');
  ok(d.driver.expiry === '15.06.2030' && d.driver.dob === '12.03.1999' && d.driver.auto.verdict === 'looks_good', 'cnic: admin row has expiry, dob, auto summary');
  const list = await call('GET', '/admin/kyc?status=pending', null, A);
  ok(list.drivers.some(x => x.id === K.user.id && x.auto && x.auto.facePct >= 55), 'cnic: pending list shows auto summary');

  // ---- 2. duplicate CNIC: typed (blocked) and read from the photo (flagged, approve needs confirm) ----
  const D = await login('0313' + sfx, 'Dup');
  for (const [kind, data] of [['cnicFront', fx('cnic-front.jpg')], ['cnicBack', fx('cnic-front.jpg')], ['selfie', fx('selfie-other.jpg')], ['license', fakeJpeg(5000)], ['vehicleReg', fakeJpeg(5000)]]) {
    await call('POST', '/kyc/image', { kind, data }, D.token, NEW);
  }
  r = await call('POST', '/kyc/submit', { ...base, expiry: '15.06.2030' }, D.token, NEW);
  ok(r.status === 409 && /already registered/.test(r.error), 'cnic: same typed CNIC as another driver blocked');
  const otherCnic = '61101' + sfx + '3';
  r = await call('POST', '/kyc/submit', { fullName: 'Sajid Hussain', cnic: otherCnic, vehicle, expiry: '01.01.2031' }, D.token, NEW);
  ok(r.user && r.user.kyc.status === 'pending', 'cnic: typed a different CNIC -> submitted');
  d = await call('GET', `/admin/kyc/${D.user.id}`, null, A);
  const st = d.auto ? Object.fromEntries(d.auto.checks.map(c => [c.key, c.status])) : {};
  ok(d.auto && d.auto.verdict === 'problem' && st.ocrDuplicate === 'fail' && st.cnicMatch === 'fail' && st.nameMatch === 'fail' && st.face === 'fail', 'cnic: photo CNIC of another driver + wrong name + other face flagged (' + JSON.stringify(st) + ')');
  r = await call('POST', `/admin/kyc/${D.user.id}/approve`, null, A);
  ok(r.status === 409 && r.code === 'confirm_needed' && /another driver/.test(r.error), 'cnic: approve with photo-only problems needs confirmation');
  r = await call('POST', `/admin/kyc/${D.user.id}/reject`, { reason: 'CNIC photo belongs to another driver' }, A);
  ok(r.ok, 'cnic: admin rejects the duplicate');

  // ---- 3. admin re-run + new photo clears the old reading ----
  r = await call('POST', `/admin/kyc/${K.user.id}/autocheck`, null, A);
  ok(r.ok && r.auto.verdict === 'looks_good' && r.auto.ranAt, 'cnic: admin can re-run the auto-check');
  r = await call('POST', `/admin/kyc/${K.user.id}/approve`, null, A);
  ok(r.ok && r.driver.kycStatus === 'approved', 'cnic: admin gives the final approval');

  // ---- 4. confirmed expired date can never be approved (driver who applied with an old app, date set later) ----
  const E = await login('0314' + sfx, 'Old App');
  for (const [kind, data] of [['cnicFront', fx('cnic-front-expired.jpg')], ['cnicBack', fakeJpeg(5000)], ['selfie', fx('selfie-same.jpg')], ['license', fakeJpeg(5000)], ['vehicleReg', fakeJpeg(5000)]]) {
    await call('POST', '/kyc/image', { kind, data }, E.token, OLD);
  }
  const eCnic = '71502' + sfx + '5';
  r = await call('POST', '/kyc/submit', { fullName: 'Karim Baig', cnic: eCnic, vehicle }, E.token, OLD);
  ok(r.user && r.user.kyc.status === 'pending', 'cnic: OLD Captain app submits without expiry (backward compatible)');
  d = await call('GET', `/admin/kyc/${E.user.id}`, null, A);
  const es = d.auto ? Object.fromEntries(d.auto.checks.map(c => [c.key, c.status])) : {};
  ok(es.expiry === 'fail' && d.auto.verdict === 'problem', 'cnic: expired card read from the photo is flagged for the admin');
  r = await call('POST', `/admin/kyc/${E.user.id}/approve`, null, A);
  ok(r.status === 409 && r.code === 'confirm_needed' && /expired/.test(r.error), 'cnic: approving an expired-looking card needs confirmation');
  await users.updateOne({ _id: new mongoose.Types.ObjectId(E.user.id) }, { $set: { 'kyc.expiry': '2025-06-15' } });
  r = await call('POST', `/admin/kyc/${E.user.id}/approve`, { confirm: true }, A);
  ok(r.status === 400 && r.code === 'cnic_blocked' && /expired on 15\.06\.2025/.test(r.error), 'cnic: confirmed expired date blocks approval even with confirm');
  await users.updateOne({ _id: new mongoose.Types.ObjectId(E.user.id) }, { $set: { 'kyc.expiry': '' } });
  r = await call('POST', `/admin/kyc/${E.user.id}/approve`, { confirm: true }, A);
  ok(r.ok && r.driver.kycStatus === 'approved', 'cnic: admin can still approve after looking (photo-only flag + confirm)');

  // ---- 5. scan on unreadable photo -> ok:false (app lets the driver type) ----
  const U = await login('0315' + sfx, 'Blurry');
  await call('POST', '/kyc/image', { kind: 'cnicFront', data: fakeJpeg(5000) }, U.token, NEW);
  r = await call('POST', '/kyc/scan', { kind: 'cnicFront' }, U.token, NEW);
  ok(r.status === 200 && r.ok === false, 'cnic: unreadable photo -> scan says not read (no error)');
  await call('POST', '/kyc/image', { kind: 'cnicFront', data: fx('cnic-front.jpg') }, U.token, NEW);
  r = await call('POST', '/kyc/scan', { kind: 'cnicFront' }, U.token, NEW);
  ok(r.ok && r.fields.cnic === '71501-2345678-1', 'cnic: new photo is read again (old reading dropped)');
  r = await call('POST', '/kyc/scan', { kind: 'cnicFront' }, K.token, NEW);
  ok(r.status === 409, 'cnic: approved driver cannot scan again');

  await free();
};
