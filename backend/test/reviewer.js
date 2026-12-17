// Store reviewer login: REVIEWER_LOGIN="03XXXXXXXXX:NNNNNN" on the server and in this test's env.
// Standalone: REVIEWER_LOGIN=... node test/reviewer.js http://localhost:4000   (also run from flow.js)
module.exports = async function reviewerTest(BASE, ok, sfx) {
  const RV = (process.env.REVIEWER_LOGIN || '').match(/^(03\d{9}):(\d{6})$/);
  if (!RV) return console.log('SKIP reviewer login (REVIEWER_LOGIN not set)');
  const [, rp, rc] = RV;
  // own fake client IP per run, so the per-IP request limit used up by earlier tests does not interfere
  const ip = `10.77.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  const call = async (path, body) => {
    const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify(body) });
    return { status: r.status, ...(await r.json().catch(() => ({}))) };
  };
  const rs = [];
  for (let i = 0; i < 4; i++) rs.push(await call('/auth/request-otp', { phone: rp }));
  ok(rs.every(x => x.status === 200 && x.ok && x.demo === false && x.demoCode === undefined), 'reviewer: code requested, no SMS, code never returned, not limited to 3 sends ' + rs.map(x => x.status).join(','));
  const rb = await call('/auth/verify-otp', { phone: rp, code: rc === '000000' ? '111111' : '000000' });
  ok(rb.status === 400, 'reviewer: wrong code rejected');
  const rv = await call('/auth/verify-otp', { phone: rp, code: rc });
  ok(!!rv.token && rv.user && rv.user.phone === rp && rv.user.name.length >= 2, 'reviewer: fixed code logs in (name optional) ' + (rv.user ? rv.user.name : rv.status + ' ' + rv.error));
  const other = '0312' + sfx;
  const ro = await call('/auth/request-otp', { phone: other });
  ok(ro.status === 200 && ro.phone === other, 'reviewer: other numbers still use the normal OTP path (' + ro.status + ', demo=' + ro.demo + ')');
  const rx = await call('/auth/verify-otp', { phone: other, code: rc === ro.demoCode ? '000000' : rc, name: 'X Test' });
  ok(rx.status === 400, 'reviewer code does not work for other numbers');
};
if (require.main === module) {
  const BASE = (process.argv[2] || 'http://localhost:4000').replace(/\/$/, '') + '/api';
  let fails = 0;
  const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
  module.exports(BASE, ok, String(Date.now()).slice(-7)).then(() => process.exit(fails ? 1 : 0), e => { console.error(e); process.exit(1); });
}
