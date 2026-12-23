// Unit tests (no server, no database): node test/unit.js
// JazzCash hashing, money rules (FIFO allocation, overdue limit), Pakistan-time periods, CSV.
process.env.JAZZCASH_MERCHANT_ID = process.env.JAZZCASH_MERCHANT_ID || 'MC_UNIT';
process.env.JAZZCASH_PASSWORD = process.env.JAZZCASH_PASSWORD || 'unitpass';
process.env.JAZZCASH_INTEGRITY_SALT = process.env.JAZZCASH_INTEGRITY_SALT || 'unitsalt';
const assert = require('assert');
const jc = require('../src/jazzcash');
const L = require('../src/ledger');
let fails = 0, n = 0;
const ok = (c, m) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const t = (m, fn) => { try { fn(); ok(true, m); } catch (e) { ok(false, m + ' -> ' + e.message); } };

// ---- Saved places + recent destinations (22 Dec 2026, src/savedPlaces.js) ----
{
  const SP = require('../src/savedPlaces');
  const home = { lat: 35.2824, lng: 75.6128 }; // Kushmarah
  const airport = { name: 'Skardu International Airport', lat: 35.33881, lng: 75.53655 };
  const bazaar = { name: 'Yadgar Chowk', lat: 35.30098, lng: 75.63017 };
  t('places: feature header detection', () => {
    assert.ok(SP.wants({ headers: { 'x-sr-features': 'chat,schedule,places' } }));
    assert.ok(SP.wants({ headers: { 'x-sr-features': 'places' } }));
    assert.ok(!SP.wants({ headers: { 'x-sr-features': 'chat,placesx' } }));
    assert.ok(!SP.wants({ headers: {} }));
  });
  t('places: defaults + admin validation', () => {
    assert.deepStrictEqual(SP.normalize({}), { ...SP.DEFAULTS });
    const v = SP.validate({ maxOther: '8', recentCount: 3, towardHomeMinKm: '2.25', enabled: 'false' });
    assert.strictEqual(v.maxOther, 8); assert.strictEqual(v.recentCount, 3); assert.strictEqual(v.towardHomeMinKm, 2.3); assert.strictEqual(v.enabled, false);
    assert.throws(() => SP.validate({ maxOther: 50 }), /between 0 and 20/);
    assert.throws(() => SP.validate({ recentCount: 'abc' }), /between 0 and 10/);
    assert.throws(() => SP.validate({ recentDays: 2 }), /between 7 and 365/);
  });
  t('places: checkPlace cleans names, fixes Home / Work labels, needs a label for other places', () => {
    const h = SP.checkPlace({ name: '  Kushmarah <b>home</b> ', lat: 35.28241234567, lng: 75.6128, label: 'whatever' }, 'home');
    assert.strictEqual(h.label, 'Home'); assert.strictEqual(h.name, 'Kushmarah bhome/b'); assert.strictEqual(h.lat, 35.282412);
    assert.strictEqual(SP.checkPlace({ lat: 1, lng: 2 }, 'work').name, 'Pinned location');
    assert.strictEqual(SP.checkPlace({ lat: 1, lng: 2, label: 'Ammi ka ghar' }, 'other').label, 'Ammi ka ghar');
    assert.throws(() => SP.checkPlace({ lat: 1, lng: 2 }, 'other'), /name/);
    assert.throws(() => SP.checkPlace({ lat: 100, lng: 2 }, 'home'), /map/);
    assert.throws(() => SP.checkPlace({ lat: 'x', lng: 2 }, 'home'), /map/);
    assert.throws(() => SP.checkPlace({ lat: 1, lng: 2 }, 'hotel'), /Unknown/);
  });
  t('places: Home first, then Work, then others by name', () => {
    const s = SP.sortSaved([{ kind: 'other', label: 'Zoo' }, { kind: 'work', label: 'Work' }, { kind: 'other', label: 'Ammi' }, { kind: 'home', label: 'Home' }]);
    assert.deepStrictEqual(s.map(x => x.label), ['Home', 'Work', 'Ammi', 'Zoo']);
  });
  t('places: recent = newest drops, 150 m duplicates merged, saved places + cleared rides left out, max N', () => {
    const at = m => new Date(Date.parse('2026-12-21T10:00:00Z') - m * 60e3);
    const rides = [
      { drop: airport, createdAt: at(1) },
      { drop: { ...airport, lat: airport.lat + 0.0005, name: 'Airport gate' }, createdAt: at(2) }, // ~55 m away = same place
      { drop: bazaar, createdAt: at(3) },
      { drop: { name: 'Home', ...home }, createdAt: at(4) },
      { drop: { name: 'Bad', lat: 'x' }, createdAt: at(5) },
      { drop: { name: 'Satpara Lake', lat: 35.22857, lng: 75.62999 }, createdAt: at(600) },
    ];
    const r = SP.recentFrom(rides, [home], { max: 5 });
    assert.deepStrictEqual(r.map(x => x.name), ['Skardu International Airport', 'Yadgar Chowk', 'Satpara Lake']);
    assert.strictEqual(r[0].count, 2);
    assert.strictEqual(SP.recentFrom(rides, [], { max: 2 }).length, 2);
    assert.deepStrictEqual(SP.recentFrom(rides, [home], { max: 5, clearedAt: at(2.5) }).map(x => x.name), ['Skardu International Airport']);
    assert.deepStrictEqual(SP.recentFrom(rides, [], { max: 0 }), []);
  });
  t('places: captain toward-home flag only when the drop is clearly closer to home', () => {
    assert.strictEqual(SP.towardHome(home, airport, bazaar, 1), true);   // airport -> bazaar heads to Kushmarah
    assert.strictEqual(SP.towardHome(home, bazaar, airport, 1), false);  // away from home
    assert.strictEqual(SP.towardHome(home, bazaar, { lat: bazaar.lat + 0.001, lng: bazaar.lng }, 1), false); // tiny move
    assert.strictEqual(SP.towardHome(null, airport, bazaar), false);
  });
}

// ---- Captain background location / heartbeat freshness (19 Dec 2026, src/presence.js) ----
{
  const P = require('../src/presence');
  const TR = require('../src/tracking');
  const PU = require('../src/push');
  const now = Date.parse('2026-12-19T06:00:00Z');
  const ago = m => new Date(now - m * 60e3);
  t('presence: windows line up with the map (2 min) and the push window (8 h)', () => {
    assert.strictEqual(P.FRESH_MS, TR.NEARBY.freshMs);
    assert.strictEqual(P.SILENT_MS, PU.PUSH_ONLINE_WINDOW_MS);
    assert.ok(P.BG_SILENT_MS > P.FRESH_MS && P.BG_SILENT_MS < P.SILENT_MS);
  });
  t('presence: background heartbeat 15 s ago = live car on the map; 5 min ago = reachable by push only', () => {
    assert.deepStrictEqual(P.presence({ online: true, lastSeen: new Date(now - 15e3), live: { bg: true } }, now).state, 'live');
    assert.strictEqual(P.presence({ online: true, lastSeen: ago(5), live: { bg: true } }, now).state, 'quiet');
    assert.strictEqual(P.presence({ online: false, lastSeen: ago(0) }, now).state, 'offline');
  });
  t('presence: nearby map shows a backgrounded captain while his heartbeat is fresh, hides him after 2 min', () => {
    const at = { lat: 35.2975, lng: 75.6333 };
    const cap = s => ({ location: { lat: 35.30, lng: 75.635 }, live: { bg: true }, vehicle: { type: 'car' }, lastSeen: new Date(now - s * 1000) });
    assert.strictEqual(TR.nearbyCars([cap(20)], at, { now }).cars.length, 1);
    assert.strictEqual(TR.nearbyCars([cap(119)], at, { now }).cars.length, 1);
    assert.strictEqual(TR.nearbyCars([cap(121)], at, { now }).cars.length, 0);
  });
  t('presence: stale rule - bg service quiet > 1 h -> offline; old app (foreground only) keeps the 8 h push window', () => {
    assert.strictEqual(P.staleReason({ online: true, lastSeen: ago(59), live: { bg: true } }, now), null);
    assert.strictEqual(P.staleReason({ online: true, lastSeen: ago(61), live: { bg: true } }, now), 'bg_silent');
    assert.strictEqual(P.staleReason({ online: true, lastSeen: ago(61), live: {} }, now), null, 'old app backgrounded: still gets pushes');
    assert.strictEqual(P.staleReason({ online: true, lastSeen: ago(7 * 60) }, now), null);
    assert.strictEqual(P.staleReason({ online: true, lastSeen: ago(8 * 60 + 1) }, now), 'silent');
    assert.strictEqual(P.staleReason({ online: true }, now), 'silent', 'never seen');
    assert.strictEqual(P.staleReason({ online: false, lastSeen: ago(9999), live: { bg: true } }, now), null, 'already offline');
  });
  t('presence: Mongo stale filter matches the same rule', () => {
    const f = P.staleFilter(now);
    assert.strictEqual(f.online, true); assert.strictEqual(f.isCaptain, true);
    assert.strictEqual(+f.$or[0].lastSeen.$lt, now - P.SILENT_MS);
    assert.strictEqual(+f.$or[2].lastSeen.$lt, now - P.BG_SILENT_MS);
    assert.strictEqual(f.$or[2]['live.bg'], true);
  });
  t('presence: background service keeps running only for an online, approved, unblocked captain', () => {
    const u = { isCaptain: true, online: true };
    assert.strictEqual(P.keepSending(u, 'approved'), true);
    assert.strictEqual(P.keepSending({ ...u, online: false }, 'approved'), false);
    assert.strictEqual(P.keepSending({ ...u, blocked: true }, 'approved'), false);
    assert.strictEqual(P.keepSending({ ...u, deletedAt: new Date() }, 'approved'), false);
    assert.strictEqual(P.keepSending(u, 'pending'), false);
    assert.strictEqual(P.keepSending(null, 'approved'), false);
  });
  t('presence: auto-offline push exists in English and Roman Urdu', () => {
    const m = PU.buildMessages([{ token: 'ExponentPushToken[abcdefgh12]', lang: 'ur' }, { token: 'ExponentPushToken[abcdefgh13]', lang: 'en' }], 'autoOffline', { hours: 1 });
    assert.ok(/Offline/.test(m[0].title) && /ghante/.test(m[0].body));
    assert.ok(/offline/.test(m[1].title) && /1 hour/.test(m[1].body));
  });
}

// ---- Manual transfer ("Pay online", 2026-12-16): receiving-account settings, validation, ledger ----
{
  const MP = require('../src/manualPay');
  t('manual pay: seed IBAN is valid (mod-97) and normalises spaces / lower case', () => {
    assert.strictEqual(MP.normIban('PK02MUCB1643541211004401'), 'PK02MUCB1643541211004401');
    assert.strictEqual(MP.normIban('pk02 mucb 1643 5412 1100 4401'), 'PK02MUCB1643541211004401');
  });
  t('manual pay: wrong IBAN check digits / length / country refused', () => {
    assert.strictEqual(MP.normIban('PK03MUCB1643541211004401'), '');
    assert.strictEqual(MP.normIban('PK99MUCB1643541211004401'), '', 'check digits 99 (= 02 + 97) refused');
    assert.strictEqual(MP.normIban('PK02MUCB164354121100440'), '');
    assert.strictEqual(MP.normIban('GB82WEST12345698765432'), '');
  });
  t('manual pay: wallet / Raast numbers 03XXXXXXXXX (+92 accepted), Raast also takes an IBAN', () => {
    assert.strictEqual(MP.normMobile('+92 316 9166529'), '03169166529');
    assert.strictEqual(MP.normMobile('0316-9166529'), '03169166529');
    assert.strictEqual(MP.normMobile('0216 9166529'), '');
    assert.strictEqual(MP.normRaast('PK02MUCB1643541211004401'), 'PK02MUCB1643541211004401');
  });
  t('manual pay: defaults = MCB / Aqeel Ahmed / seed IBAN, wallets empty -> only the bank account is offered', () => {
    const s = MP.fromStored(null);
    assert.deepStrictEqual(s.bank, { bankName: 'MCB', title: 'Aqeel Ahmed', iban: 'PK02MUCB1643541211004401', raast: '' });
    const a = MP.accounts(s);
    assert.strictEqual(a.length, 1); assert.strictEqual(a[0].channel, 'bank'); assert.strictEqual(a[0].raast, undefined);
  });
  t('manual pay: admin save validates and shows filled wallets with the right Android app', () => {
    const s = MP.merge(MP.fromStored(null), { easypaisa: { title: 'Aqeel', number: '0316 9166529' }, bank: { raast: '03169166529' } });
    const a = MP.accounts(s);
    assert.deepStrictEqual(a.map(x => x.channel), ['bank', 'easypaisa']);
    assert.strictEqual(a[0].raast, '03169166529'); assert.strictEqual(a[1].androidPackage, 'pk.com.telenor.phoenix');
    assert.throws(() => MP.merge(s, { bank: { iban: 'PK00XXXX' } }), /IBAN/);
    assert.throws(() => MP.merge(s, { jazzcash: { number: '12345' } }), /JazzCash/);
    assert.throws(() => MP.merge(s, { jazzcash: { number: '03001234567' } }), /JazzCash account name/);
    const off = MP.merge(s, { bank: { iban: '', raast: '' }, easypaisa: { number: '' } });
    assert.strictEqual(MP.accounts(off).length, 0);
    assert.strictEqual(MP.fromStored(off).bank.iban, '', 'a cleared IBAN stays cleared (not re-seeded)');
  });
  t('manual pay: TID 6-30 letters / digits / dashes, spaces removed', () => {
    assert.strictEqual(MP.normTid(' ft 2412 1600 abc '), 'FT24121600ABC');
    assert.strictEqual(MP.normTid('12345'), ''); assert.strictEqual(MP.normTid('ABC$123456'), ''); assert.strictEqual(MP.normTid('-ABCDEF'), '');
  });
  t('manual pay: feature header detection', () => {
    assert.strictEqual(MP.wants({ headers: { 'x-sr-features': 'chat,call,rewards,manualpay' } }), true);
    assert.strictEqual(MP.wants({ headers: { 'x-sr-features': 'chat,call,rewards' } }), false);
    assert.strictEqual(MP.wants({ headers: {} }), false);
  });
  t('ledger: a verified manual transfer counts as online-paid (commission kept, share to captain); pending does not', () => {
    assert.strictEqual(L.isOnlinePaid({ payment: { method: 'manual', status: 'paid' } }), true);
    assert.strictEqual(L.isOnlinePaid({ payment: { method: 'manual', status: 'pending' } }), false);
  });
  t('push: rider-paid-by-transfer (captain) + approved message names the channel', () => {
    const push = require('../src/push');
    const m = push.buildMessages([{ token: 'ExponentPushToken[a]', lang: 'ur' }], 'riderPaymentSubmitted', { amount: 400, method: 'bank transfer' })[0];
    assert.ok(m.body.includes('Rs 400') && m.body.includes('cash na lein') && m.channelId === 'payments');
    const a = push.buildMessages([{ token: 'ExponentPushToken[a]', lang: 'en' }], 'paymentApproved', { amount: 400, method: 'bank transfer', tid: 'FT1' })[0];
    assert.ok(a.body.includes('bank transfer payment'));
    const e = push.buildMessages([{ token: 'ExponentPushToken[a]', lang: 'en' }], 'paymentApproved', { amount: 400, method: 'Easypaisa', tid: 'FT1' })[0];
    assert.ok(e.body.includes('Your Easypaisa payment'));
  });
  t('media: payProof is a private image kind (1 MB)', () => {
    const media = require('../src/media');
    assert.strictEqual(media.KINDS.payProof.scope, 'private'); assert.strictEqual(media.KINDS.payProof.max, 1024 * 1024);
  });
}

// ---- JazzCash pp_SecureHash (Integration Guide v4.2, section 14.2 example) ----
const docFields = { pp_MerchantID: 'MER123', pp_OrderInfo: 'A48cvE28', pp_Amount: '2995' };
t('jazzcash: hash string = salt&values sorted by field name (guide 14.2 example)', () => assert.strictEqual(jc.hashString(docFields, '0F5DD14AE2'), '0F5DD14AE2&2995&MER123&A48cvE28'));
// expected value computed independently: printf '%s' '0F5DD14AE2&2995&MER123&A48cvE28' | openssl dgst -sha256 -hmac '0F5DD14AE2'
t('jazzcash: HMAC-SHA256 matches openssl', () => assert.strictEqual(jc.secureHash(docFields, '0F5DD14AE2'), 'C7689CDA7474EB1ADCD343FD0C0B676BAD0BA66361CC46DB589BDB0DA4C1C867'));
t('jazzcash: empty fields and pp_SecureHash are skipped, ppmpf_ fields included', () => {
  const s = jc.hashString({ pp_B: 'b', pp_A: 'a', pp_Empty: '', pp_SecureHash: 'X', ppmpf_1: 'm', other: 'z' }, 'S');
  assert.strictEqual(s, 'S&a&b&m');
});
t('jazzcash: ASCII sort puts uppercase before lowercase and shorter prefix first', () => assert.strictEqual(jc.hashString({ pp_Txn: '2', pp_TxnRefNo: '3', pp_Amount: '1', pp_a: '4' }, 'S'), 'S&1&2&3&4'));
t('jazzcash: verify() accepts a correct hash (any case) and rejects tampering', () => {
  const f = { pp_ResponseCode: '000', pp_TxnRefNo: 'SR1', pp_Amount: '50000' };
  f.pp_SecureHash = jc.secureHash(f);
  assert.ok(jc.verify(f)); assert.ok(jc.verify({ ...f, pp_SecureHash: f.pp_SecureHash.toLowerCase() }));
  assert.ok(!jc.verify({ ...f, pp_Amount: '100' })); assert.ok(!jc.verify({ ...f, pp_SecureHash: '' }));
});
t('jazzcash: readResult only trusts a signed 000', () => {
  const f = { pp_ResponseCode: '000', pp_TxnRefNo: 'SR2', pp_ResponseMessage: 'ok' }; f.pp_SecureHash = jc.secureHash(f);
  assert.strictEqual(jc.readResult(f).status, 'paid');
  assert.strictEqual(jc.readResult({ ...f, pp_SecureHash: 'ABC' }).status, 'pending');
  const p = { pp_ResponseCode: '157' }; p.pp_SecureHash = jc.secureHash(p); assert.strictEqual(jc.readResult(p).status, 'pending');
  const d = { pp_ResponseCode: '004', pp_ResponseMessage: 'Low balance' }; d.pp_SecureHash = jc.secureHash(d); assert.strictEqual(jc.readResult(d).status, 'failed');
  assert.strictEqual(jc.outcome('121'), 'paid'); assert.strictEqual(jc.outcome('124'), 'pending');
});
t('jazzcash: pkStamp is Pakistan time yyyyMMddHHmmss', () => assert.strictEqual(jc.pkStamp(new Date('2026-12-15T19:30:05Z')), '20261216003005'));
t('jazzcash: TxnRefNo is unique-ish and at most 20 chars', () => {
  const a = jc.newTxnRef(), b = jc.newTxnRef();
  assert.ok(/^SR\d{18}$/.test(a) && a.length === 20 && /^SR\d{18}$/.test(b));
});
t('jazzcash: description strips characters JazzCash rejects', () => assert.strictEqual(jc.cleanText('Ride <A> 50% "x"/y:z'), 'Ride A 50 x y z'));
t('jazzcash: hosted checkout form has v1.1 fields, paisa amount and a valid hash', () => {
  const { action, fields } = jc.checkoutForm({ txnRef: 'SR20261215154600001', amountPkr: 650, billRef: 'R123abc', description: 'SkarduRide ride', returnUrl: 'https://x.test/api/pay/jazzcash/return', now: new Date('2026-12-15T10:46:00Z') });
  assert.ok(action.endsWith('/CustomerPortal/transactionmanagement/merchantform/'));
  assert.strictEqual(fields.pp_Version, '1.1'); assert.strictEqual(fields.pp_Amount, '65000'); assert.strictEqual(fields.pp_TxnCurrency, 'PKR');
  assert.strictEqual(fields.pp_TxnDateTime, '20261215154600'); assert.strictEqual(fields.pp_TxnExpiryDateTime, '20261215164600');
  assert.ok(jc.verify(fields));
});
t('jazzcash: enabled() needs the flag and all keys', () => {
  const was = process.env.JAZZCASH_ENABLED; process.env.JAZZCASH_ENABLED = 'true'; assert.ok(jc.enabled());
  const salt = process.env.JAZZCASH_INTEGRITY_SALT; delete process.env.JAZZCASH_INTEGRITY_SALT; assert.ok(!jc.enabled());
  process.env.JAZZCASH_INTEGRITY_SALT = salt; process.env.JAZZCASH_ENABLED = 'false'; assert.ok(!jc.enabled());
  if (was === undefined) delete process.env.JAZZCASH_ENABLED; else process.env.JAZZCASH_ENABLED = was;
});

// ---- ledger: who owes whom ----
const ride = (id, commission, day, payment) => ({ _id: id, commission, fare: commission * 10, times: { completed: new Date(Date.UTC(2026, 11, day)) }, payment });
t('ledger: online-paid = paid + online method; cash/unpaid online counts as cash', () => {
  assert.ok(L.isOnlinePaid({ payment: { method: 'jazzcash', status: 'paid' } }));
  assert.ok(!L.isOnlinePaid({ payment: { method: 'jazzcash', status: 'pending' } }));
  assert.ok(!L.isOnlinePaid({ payment: { method: 'cash', status: 'paid' } })); assert.ok(!L.isOnlinePaid({}));
});
t('ledger: payments cover the oldest rides first (FIFO) and remember the method', () => {
  const { rows, credit } = L.allocate([ride('b', 100, 2), ride('a', 50, 1), ride('c', 70, 3)], [{ amount: 120, method: 'captain_easypaisa', at: 1 }]);
  assert.deepStrictEqual([rows.get('a').due, rows.get('b').due, rows.get('c').due], [0, 30, 70]);
  assert.deepStrictEqual(rows.get('b').byMethod, { captain_easypaisa: 70 }); assert.strictEqual(credit, 0);
});
t('ledger: overpayment becomes credit; split across two payment methods', () => {
  const { rows, credit } = L.allocate([ride('a', 100, 1)], [{ amount: 60, method: 'captain_easypaisa', at: 1 }, { amount: 70, method: 'captain_offset', at: 2 }]);
  assert.deepStrictEqual(rows.get('a').byMethod, { captain_easypaisa: 60, captain_offset: 40 }); assert.strictEqual(credit, 30);
});
const NOW = Date.UTC(2026, 11, 15, 10, 46); const daysAgo = d => new Date(NOW - d * 864e5);
t('overdue: blocks at Rs 2,000 (default)', () => { const o = L.overdueStatus({ payable: 2000, oldestDueAt: daysAgo(1) }, {}, NOW); assert.ok(o.blocked && o.reason === 'amount'); });
t('overdue: Rs 1,999 for 1 day = warning, not blocked', () => { const o = L.overdueStatus({ payable: 1999, oldestDueAt: daysAgo(1) }, {}, NOW); assert.ok(!o.blocked && o.warn && o.leftPkr === 1); });
t('overdue: blocks after 7 days even for a small amount', () => { const o = L.overdueStatus({ payable: 80, oldestDueAt: daysAgo(7) }, {}, NOW); assert.ok(o.blocked && o.reason === 'days' && o.oldestDays === 7); });
t('overdue: 5 days old = warning with 2 days left', () => { const o = L.overdueStatus({ payable: 80, oldestDueAt: daysAgo(5) }, {}, NOW); assert.ok(!o.blocked && o.warn && o.daysLeft === 2); });
t('overdue: share SkarduRide owes the captain is netted off', () => { const o = L.overdueStatus({ payable: 2500, shareDue: 1000, oldestDueAt: daysAgo(1) }, {}, NOW); assert.ok(!o.blocked && o.owed === 1500); });
t('overdue: limits of 0 switch the rule off', () => { const o = L.overdueStatus({ payable: 99999, oldestDueAt: daysAgo(99) }, { maxPkr: 0, maxDays: 0 }, NOW); assert.ok(!o.blocked && !o.warn); });
t('overdue: nothing owed = clear', () => { const o = L.overdueStatus({ payable: 0, oldestDueAt: null }, {}, NOW); assert.ok(!o.blocked && !o.warn && o.owed === 0); });

// ---- Pakistan-time periods (now = Tue 15 Dec 2026 15:46 PKT) ----
t('periods: today starts at midnight PKT', () => assert.strictEqual(L.periodRange('today', NOW).from.toISOString(), '2026-12-14T19:00:00.000Z'));
t('periods: week starts Monday PKT', () => assert.strictEqual(L.periodRange('week', NOW).from.toISOString(), '2026-12-13T19:00:00.000Z'));
t('periods: month starts on the 1st PKT', () => assert.strictEqual(L.periodRange('month', NOW).from.toISOString(), '2026-11-30T19:00:00.000Z'));
t('periods: all has no start', () => assert.strictEqual(L.periodRange('all', NOW).from, null));
t('periods: 23:30 UTC is already the next day in Pakistan', () => assert.strictEqual(L.pkDayKey(new Date('2026-12-15T23:30:00Z')), '2026-12-16'));
t('periods: last 30 days / 12 months, oldest first', () => {
  const d = L.lastDays(30, NOW), m = L.lastMonths(12, NOW);
  assert.strictEqual(d.length, 30); assert.strictEqual(d[29], '2026-12-15'); assert.strictEqual(d[0], '2026-11-16');
  assert.strictEqual(m[11], '2026-12'); assert.strictEqual(m[0], '2026-01');
});

// ---- CSV ----
t('csv: quotes commas/quotes/newlines and guards formulas', () => {
  const csv = L.toCsv([{ a: 'x,y', b: 'say "hi"', c: '=HYPERLINK(1)', d: -5 }], [{ label: 'A', key: 'a' }, { label: 'B', key: 'b' }, { label: 'C', key: 'c' }, { label: 'D', key: 'd' }]);
  assert.strictEqual(csv, 'A,B,C,D\r\n"x,y","say ""hi""",\'=HYPERLINK(1),-5\r\n');
});

// ---- Push notifications (v2.2 Phase 3) ----
const push = require('../src/push');
t('push: only Expo push tokens are accepted', () => {
  assert.ok(push.isToken('ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]')); assert.ok(push.isToken('ExpoPushToken[abc-DEF_123456]'));
  assert.ok(!push.isToken('fcm:abc')); assert.ok(!push.isToken('ExponentPushToken[]')); assert.ok(!push.isToken('ExponentPushToken[a b c d e f g h]')); assert.ok(!push.isToken(null));
});
t('push: messages use each phone\'s language, channel and high priority', () => {
  const m = push.buildMessages([{ token: 'T1', lang: 'en' }, { token: 'T2', lang: 'ur' }], 'rideArriving', { captain: 'Ali', plate: 'GLT-1' }, { rideId: 'r1' });
  assert.strictEqual(m.length, 2); assert.strictEqual(m[0].to, 'T1'); assert.strictEqual(m[0].channelId, 'rides'); assert.strictEqual(m[0].priority, 'high');
  assert.ok(/arrived/i.test(m[0].title) && /pohanch/i.test(m[1].title)); assert.ok(m[1].body.includes('GLT-1'));
  assert.deepStrictEqual(m[0].data, { kind: 'rideArriving', rideId: 'r1' });
});
t('push: every alert kind has English + Roman Urdu text', () => {
  const p = { fare: 500, pickup: 'A', drop: 'B', captain: 'C', vehicle: 'White Corolla', plate: 'P', amount: 300, method: 'JazzCash', tid: 'X1', reason: 'wrong TID', owed: 100, daysLeft: 2, offset: 0, saved: 150, n: 1, of: 3, rides: 10, period: 'week' };
  for (const k of Object.keys(push.TEMPLATES)) { const x = push.TEMPLATES[k](p); assert.ok(x.en[0] && x.en[1] && x.ur[0] && x.ur[1] && x.channel, k); assert.ok(!/undefined|NaN/.test(x.en.join(' ') + x.ur.join(' ')), k); }
});
t('push: broadcast text is passed through unchanged on the news channel', () => {
  const [m] = push.buildMessages([{ token: 'T', lang: 'ur' }], 'custom', { title: 'Eid Mubarak', body: 'Hello' });
  assert.strictEqual(m.title, 'Eid Mubarak'); assert.strictEqual(m.body, 'Hello'); assert.strictEqual(m.channelId, 'news');
});

// ---- v2.3 Phase 1: push audit ----
t('push v2.3: trip started (rider) and rider cancelled (captain) alerts exist in both languages', () => {
  const a = push.buildMessages([{ token: 'T', lang: 'en' }, { token: 'U', lang: 'ur' }], 'rideStarted', { drop: 'Satpara Lake' }, { rideId: 'r' });
  assert.ok(/started/i.test(a[0].title) && a[0].body.includes('Satpara Lake') && /shuru/.test(a[1].title) && a[0].channelId === 'rides');
  const b = push.buildMessages([{ token: 'T', lang: 'en' }], 'rideCancelledByRider', { pickup: 'Yadgar Chowk' });
  assert.ok(/cancelled/i.test(b[0].title) && b[0].body.includes('Yadgar Chowk'));
});
t('push v2.3: ride request alerts expire after 120 s, others have no ttl', () => {
  assert.strictEqual(push.buildMessages([{ token: 'T' }], 'rideRequest', { fare: 1, pickup: 'a', drop: 'b' })[0].ttl, 120);
  assert.strictEqual(push.buildMessages([{ token: 'T' }], 'rideAccepted', { captain: 'c' })[0].ttl, undefined);
});
t('push v2.3: pickCaptains skips rider, excluded captain, far and long-unseen captains; keeps unknown location', () => {
  const now = Date.parse('2026-12-16T00:00:00Z');
  const dist = (a, b) => Math.abs(a.lat - b.lat) * 111; // km, enough for a test
  const ride = { passenger: 'P', pickup: { lat: 35.3, lng: 75.6 } };
  const caps = [
    { _id: 'near', location: { lat: 35.31, lng: 75.6 }, lastSeen: new Date(now - 60e3) },
    { _id: 'far', location: { lat: 36.0, lng: 75.6 }, lastSeen: new Date(now - 60e3) },
    { _id: 'noLoc', lastSeen: new Date(now - 60e3) },
    { _id: 'bg2h', location: { lat: 35.3, lng: 75.6 }, lastSeen: new Date(now - 2 * 3600e3) }, // app in background 2 h: still alerted
    { _id: 'stale', location: { lat: 35.3, lng: 75.6 }, lastSeen: new Date(now - 9 * 3600e3) },
    { _id: 'left', location: { lat: 35.3, lng: 75.6 }, lastSeen: new Date(now - 60e3) },
    { _id: 'P', location: { lat: 35.3, lng: 75.6 }, lastSeen: new Date(now) },
  ];
  assert.deepStrictEqual(push.pickCaptains(caps, ride, { radiusKm: 25, distKm: dist, exclude: ['left'], now }), ['near', 'noLoc', 'bg2h']);
});

(async () => {
  const at = async (m, fn) => { try { await fn(); ok(true, m); } catch (e) { ok(false, m + ' -> ' + e.message); } };
  const realFetch = global.fetch;
  await at('push: deliver() sends 100 per request and collects DeviceNotRegistered tokens', async () => {
    const calls = [];
    global.fetch = async (url, o) => { const b = JSON.parse(o.body); calls.push(b.length);
      return { ok: true, json: async () => ({ data: b.map(x => (x.to === 'dead' ? { status: 'error', details: { error: 'DeviceNotRegistered' } } : { status: 'ok', id: 'id' })) }) }; };
    const msgs = Array.from({ length: 230 }, (_, i) => ({ to: i === 5 ? 'dead' : 'T' + i, title: 't', body: 'b' }));
    const r = await push.deliver(msgs);
    assert.deepStrictEqual(calls, [100, 100, 30]); assert.strictEqual(r.sent, 229); assert.strictEqual(r.failed, 1); assert.deepStrictEqual(r.invalid, ['dead']);
  });
  await at('push: deliver() never throws when Expo is down', async () => {
    global.fetch = async () => { throw new Error('ECONNREFUSED'); };
    const r = await push.deliver([{ to: 'T', title: 't', body: 'b' }]);
    assert.strictEqual(r.sent, 0); assert.strictEqual(r.failed, 1);
  });
  await at('push: safe() waits at most the limit and swallows errors', async () => {
    const t0 = Date.now(); await push.safe(new Promise(() => {}), 50); assert.ok(Date.now() - t0 < 500);
    await push.safe(() => { throw new Error('boom'); }); await push.safe(Promise.reject(new Error('x')));
  });
  await at('push: PUSH_ENABLED=false sends nothing', async () => {
    process.env.PUSH_ENABLED = 'false';
    global.fetch = async () => { throw new Error('should not be called'); };
    const r = await push.toUsers(['u1'], 'customer', 'rideCompleted', { fare: 1 });
    assert.strictEqual(r.tokens, 0); delete process.env.PUSH_ENABLED;
  });

  // ---- v2.3 media storage (src/media.js): sniffing, size limits, signed URLs ----
  {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-secret';
    const media = require('../src/media');
    const jpg = n => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 1)]);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(10)]);
    const pdf = Buffer.from('%PDF-1.7 hello');
    t('media: sniffs jpeg / png / webp / pdf, refuses unknown bytes', () => {
      assert.strictEqual(media.sniff(jpg(10)), 'image/jpeg'); assert.strictEqual(media.sniff(png), 'image/png');
      assert.strictEqual(media.sniff(webp), 'image/webp'); assert.strictEqual(media.sniff(pdf), 'application/pdf');
      assert.strictEqual(media.sniff(Buffer.from('<html>')), null);
      assert.strictEqual(media.sniff(Buffer.from('<html>'), 'image/jpeg'), null); // declared type alone is not trusted
    });
    t('media: avatar must be an image <= 1 MB', () => {
      assert.strictEqual(media.validate('avatar', jpg(100 * 1024)).contentType, 'image/jpeg');
      assert.strictEqual(media.validate('avatar', jpg(1024 * 1024 + 1)).status, 413);
      assert.strictEqual(media.validate('avatar', pdf).status, 400);
      assert.strictEqual(media.validate('avatar', Buffer.alloc(0)).status, 400);
      assert.strictEqual(media.validate('selfie', jpg(10)).status, 400);
    });
    t('media: chat documents allow pdf / docx / text up to 5 MB, not html or exe', () => {
      assert.strictEqual(media.validate('chatDoc', pdf).contentType, 'application/pdf');
      const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      assert.strictEqual(media.validate('chatDoc', Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(10)]), docx).contentType, docx);
      assert.strictEqual(media.validate('chatDoc', Buffer.from('plain words'), 'text/plain').contentType, 'text/plain');
      assert.strictEqual(media.validate('chatDoc', Buffer.from('MZ\0\0'), 'text/plain').status, 400);
      assert.strictEqual(media.validate('chatDoc', Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(5 * 1024 * 1024)])).status, 413);
      assert.strictEqual(media.validate('chatPhoto', pdf).status, 400);
    });
    t('media: signed URL verifies, is stable within a week, rejects tampering and expiry', () => {
      const id = '65a000000000000000000001', now = 1_800_000_000;
      const u = new URL('http://x' + media.signedPath(id, now));
      const e = u.searchParams.get('e'), s = u.searchParams.get('s');
      assert.ok(media.verifySig(id, e, s, now));
      assert.strictEqual(media.signedPath(id, now + 3600), media.signedPath(id, now)); // same URL an hour later -> cache hits
      assert.ok(Number(e) - now >= 7 * 86400 && Number(e) - now <= 14 * 86400);
      assert.ok(!media.verifySig('65a000000000000000000002', e, s, now));             // other file
      assert.ok(!media.verifySig(id, String(Number(e) + 1), s, now));                 // changed expiry
      assert.ok(!media.verifySig(id, e, s, Number(e) + 1));                           // expired
      assert.ok(!media.verifySig(id, e, '', now));
    });
    t('media: one request stays under Vercel 4.5 MB (single 2.5 MB, chunk 1.5 MB as base64 + JSON)', () => {
      const b64 = n => Math.ceil(n / 3) * 4;
      assert.ok(b64(media.SINGLE_MAX) + 200 < 3600 * 1024 && 3600 * 1024 < 4.5 * 1000 * 1000);
      assert.ok(b64(media.CHUNK_SIZE) + 200 < 3600 * 1024);
      assert.ok(Math.ceil(media.KINDS.chatDoc.max / media.CHUNK_SIZE) === 4);
    });
  }
  // ---- v2.3 Phase 3: live tracking (src/tracking.js) ----
  {
    const tr = require('../src/tracking');
    const Y = { lat: 35.2975, lng: 75.6335 }, A = { lat: 35.3355, lng: 75.5361 };
    t('tracking: bearing north/east/south/west', () => {
      assert.ok(Math.abs(tr.bearing(Y, { lat: Y.lat + 0.01, lng: Y.lng }) - 0) < 0.5);
      assert.ok(Math.abs(tr.bearing(Y, { lat: Y.lat, lng: Y.lng + 0.01 }) - 90) < 0.5);
      assert.ok(Math.abs(tr.bearing(Y, { lat: Y.lat - 0.01, lng: Y.lng }) - 180) < 0.5);
      assert.ok(Math.abs(tr.bearing(Y, { lat: Y.lat, lng: Y.lng - 0.01 }) - 270) < 0.5);
    });
    t('tracking: cleanFix accepts POST body and poll query, drops junk extras', () => {
      assert.deepStrictEqual(tr.cleanFix({ lat: 35.3, lng: 75.6 }), { lat: 35.3, lng: 75.6 });
      assert.deepStrictEqual(tr.cleanFix({ lat: '35.30001234', lng: '75.6', hd: '370', sp: '8.26', acc: '12.4' }), { lat: 35.300012, lng: 75.6, heading: 10, speed: 8.3, accuracy: 12 });
      assert.deepStrictEqual(tr.cleanFix({ lat: 35.3, lng: 75.6, heading: -1, speed: -1, accuracy: 'x' }), { lat: 35.3, lng: 75.6 });
      for (const bad of [null, {}, { lat: 'a', lng: 1 }, { lat: 91, lng: 1 }, { lat: 1, lng: 181 }, { lat: 0, lng: 0 }, { lat: '', lng: '' }]) assert.strictEqual(tr.cleanFix(bad), null);
    });
    t('tracking: applyFix derives heading from movement, ignores GPS jitter, keeps last heading when still', () => {
      const u = { location: { ...Y } };
      assert.strictEqual(tr.applyFix(u, { lat: Y.lat + 0.001, lng: Y.lng }), 0);           // ~111 m north
      assert.strictEqual(tr.applyFix(u, { lat: u.location.lat, lng: u.location.lng + 0.00002 }), 0); // 2 m: jitter, keep 0
      assert.strictEqual(tr.applyFix(u, { lat: u.location.lat, lng: u.location.lng + 0.001 }), 90);
      assert.strictEqual(tr.applyFix(u, { lat: u.location.lat, lng: u.location.lng, heading: 200 }), 200); // phone heading wins
      assert.ok(u.live.at instanceof Date && u.location.lng > Y.lng);
      const fresh = {}; assert.strictEqual(tr.applyFix(fresh, { lat: 35.3, lng: 75.6 }), undefined);
    });
    t('tracking: ETA from road distance (min 1 min), 0 when already at pickup', () => {
      assert.strictEqual(tr.etaMin(0), 1); assert.strictEqual(tr.etaMin(11), 30); assert.strictEqual(tr.etaMin(null), null);
      const ride = { status: 'accepted', pickup: Y, drop: A };
      const cap = { location: { lat: Y.lat + 0.01, lng: Y.lng }, live: { heading: 180, at: new Date() } };
      const x = tr.tracking(ride, cap);
      assert.strictEqual(x.target, 'pickup'); assert.ok(x.distanceKm > 1.4 && x.distanceKm < 1.6, x.distanceKm); // 1.11 km x 1.35
      assert.strictEqual(x.etaMin, 4); assert.strictEqual(x.heading, 180); assert.strictEqual(x.stale, false);
      assert.strictEqual(tr.tracking({ ...ride, status: 'arriving' }, { location: { lat: Y.lat + 0.0005, lng: Y.lng } }).etaMin, 0);
      const trip = tr.tracking({ ...ride, status: 'ontrip' }, { location: Y, live: { at: new Date(Date.now() - 120000) } });
      assert.strictEqual(trip.target, 'drop'); assert.strictEqual(trip.stale, true); assert.ok(trip.etaMin > 20);
      assert.strictEqual(tr.tracking({ ...ride, status: 'completed' }, cap), undefined);
      assert.strictEqual(tr.tracking(ride, { location: {} }), undefined);
    });
    t('tracking: road factor is in line with the OSRM route Yadgar Chowk -> Airport (~12-14 km)', () => {
      const km = tr.roadKm(Y, A); assert.ok(km > 11 && km < 15, km);
    });
    t('tracking: nearby cars are anonymous, snapped to a grid, fresh, in radius, right type, capped, deduped', () => {
      const now = Date.now(), seen = new Date(now - 5000);
      const mk = (dLat, extra = {}) => ({ _id: 'x', name: 'Ali', phone: '0300', location: { lat: Y.lat + dLat, lng: Y.lng + 0.00031 }, live: { heading: 100 }, vehicle: { type: 'car', plate: 'GLT-1' }, lastSeen: seen, ...extra });
      const caps = [mk(0.004), mk(0.002), mk(0.0021), mk(0.01, { vehicle: { type: 'bike' } }), mk(0.02, { lastSeen: new Date(now - 10 * 60000) }), mk(0.2), mk(0.003, { location: null })];
      const r = tr.nearbyCars(caps, Y, { now });
      assert.strictEqual(r.cars.length, 3); // stale, far (22 km), no-location dropped; 0.002 & 0.0021 share a cell
      assert.deepStrictEqual(Object.keys(r.cars[0]).sort(), ['heading', 'lat', 'lng', 'type']);
      assert.strictEqual(r.cars[0].heading, 90); // rounded to 45 degrees
      for (const c of r.cars) { const k = c.lat / tr.NEARBY.cell; assert.ok(Math.abs(k - Math.round(k)) < 1e-6); }
      assert.ok(r.cars[0].lat < r.cars[1].lat); // nearest first
      assert.strictEqual(tr.nearbyCars(caps, Y, { now, type: 'bike' }).cars.length, 1);
      assert.strictEqual(tr.nearbyCars(caps, Y, { now, max: 1 }).cars.length, 1);
      assert.ok(r.nearestEtaMin >= 1);
      assert.deepStrictEqual(tr.nearbyCars([], Y, { now }), { cars: [], nearestEtaMin: null });
    });
  }

  // ---- v2.3 P4: in-ride chat + call rules (src/chat.js) ----
  {
    const CH = require('../src/chat');
    const now = Date.parse('2026-12-16T10:00:00Z');
    t('chat: rider / captain roles, strangers get none', () => {
      const ride = { passenger: 'p1', captain: { _id: 'c1' } };
      assert.strictEqual(CH.roleOf(ride, 'p1'), 'rider'); assert.strictEqual(CH.roleOf(ride, 'c1'), 'captain');
      assert.strictEqual(CH.roleOf(ride, 'x'), null); assert.strictEqual(CH.roleOf({ passenger: 'p1' }, 'c1'), null);
      assert.strictEqual(CH.peerOf('rider'), 'captain'); assert.strictEqual(CH.appOf('captain'), 'captain'); assert.strictEqual(CH.appOf('rider'), 'customer');
    });
    t('chat: open from accept until 1 h after the trip ends, then read-only; none while searching', () => {
      assert.strictEqual(CH.chatState({ status: 'searching' }, now).status, 'none');
      for (const s of ['accepted', 'arriving', 'ontrip']) assert.strictEqual(CH.chatState({ status: s, captain: 'c' }, now).status, 'open');
      const done = { status: 'completed', captain: 'c', times: { completed: new Date(now - 59 * 60000) } };
      const st = CH.chatState(done, now);
      assert.strictEqual(st.status, 'open'); assert.strictEqual(st.closesAt.getTime(), now + 60000);
      assert.strictEqual(CH.chatState({ ...done, times: { completed: new Date(now - 61 * 60000) } }, now).status, 'readonly');
      assert.strictEqual(CH.chatState({ status: 'cancelled', captain: 'c', times: { cancelled: new Date(now - 2 * 3600e3) } }, now).status, 'readonly');
      assert.strictEqual(CH.chatState({ status: 'cancelled', times: { cancelled: new Date(now) } }, now).status, 'none'); // cancelled before accept
    });
    t('chat: message validation (text length, empty, location, media id, quick keys, control chars)', () => {
      assert.strictEqual(CH.validateMessage({ text: '  hi  ' }).msg.text, 'hi');
      assert.strictEqual(CH.validateMessage({ text: '   ' }).status, 400);
      assert.strictEqual(CH.validateMessage({ text: 'x'.repeat(1001) }).status, 413);
      assert.strictEqual(CH.validateMessage({ text: 'x'.repeat(1000) }).msg.text.length, 1000);
      assert.strictEqual(CH.validateMessage({ text: 'a\n\n\n\n\nb\u0007' }).msg.text, 'a\n\nb');
      assert.strictEqual(CH.validateMessage({ type: 'video', text: 'x' }).status, 400);
      assert.strictEqual(CH.validateMessage({ type: 'location', location: { lat: 95, lng: 1 } }).status, 400);
      assert.strictEqual(CH.validateMessage({ type: 'location', location: { lat: 0, lng: 0 } }).status, 400);
      const l = CH.validateMessage({ type: 'location', location: { lat: 35.29712345, lng: '75.6333', name: 'Yadgar Chowk' } }).msg.location;
      assert.deepStrictEqual(l, { lat: 35.297123, lng: 75.6333, name: 'Yadgar Chowk' });
      assert.strictEqual(CH.validateMessage({ type: 'photo', mediaId: 'nope' }).status, 400);
      assert.strictEqual(CH.validateMessage({ type: 'doc', mediaId: 'a'.repeat(24) }).msg.mediaId, 'a'.repeat(24));
      assert.strictEqual(CH.validateMessage({ text: "I'm here", quick: 'here' }).msg.quick, 'here');
      assert.strictEqual(CH.validateMessage({ text: 'x', quick: 'evil' }).msg.quick, undefined);
    });
    t('chat: previews in English + Roman Urdu, call lines + durations', () => {
      assert.strictEqual(CH.preview({ type: 'photo' }), '📷 Photo'); assert.strictEqual(CH.preview({ type: 'photo' }, 'ur'), '📷 Tasveer');
      assert.ok(CH.preview({ type: 'location', location: { name: 'Bazaar' } }).endsWith('Bazaar'));
      assert.strictEqual(CH.preview({ type: 'doc', media: { name: 'receipt.pdf' } }), '📄 receipt.pdf');
      assert.strictEqual(CH.preview({ type: 'call', call: { status: 'ended', durationS: 125 } }), '📞 Voice call · 2:05');
      assert.strictEqual(CH.preview({ type: 'call', call: { status: 'missed' } }, 'ur'), '📞 Missed call');
      assert.strictEqual(CH.fmtDuration(3599), '59:59');
    });
    t('chat: push only when the chat is not open and not more than every 10 s; typing expires', () => {
      assert.ok(CH.shouldPush({}, 'rider', now));
      assert.ok(!CH.shouldPush({ active: { rider: new Date(now - 3000) } }, 'rider', now));
      assert.ok(CH.shouldPush({ active: { rider: new Date(now - 20000) } }, 'rider', now));
      assert.ok(!CH.shouldPush({ pushedAt: { captain: new Date(now - 4000) } }, 'captain', now));
      assert.ok(CH.isTyping({ typing: { rider: new Date(now - 2000) } }, 'rider', now));
      assert.ok(!CH.isTyping({ typing: { rider: new Date(now - 9000) } }, 'rider', now));
      assert.ok(!CH.tooFast(19) && CH.tooFast(20));
    });
    t('call: ringing goes stale after 40 s; end status by who hangs up', () => {
      assert.strictEqual(CH.liveCallState(null), null);
      assert.strictEqual(CH.liveCallState({ callId: 'x', status: 'ringing', at: new Date(now - 10000) }, now).stale, false);
      assert.strictEqual(CH.liveCallState({ callId: 'x', status: 'ringing', at: new Date(now - 41000) }, now).stale, true);
      assert.strictEqual(CH.liveCallState({ callId: 'x', status: 'accepted', at: new Date(now - 600000) }, now).stale, false);
      assert.strictEqual(CH.liveCallState({ callId: 'x', status: 'ended', at: new Date(now) }, now), null);
      assert.strictEqual(CH.endStatus({ status: 'ringing' }, 'callee'), 'declined');
      assert.strictEqual(CH.endStatus({ status: 'ringing' }, 'caller'), 'cancelled');
      assert.strictEqual(CH.endStatus({ status: 'ringing' }, 'system', 'timeout'), 'missed');
      assert.strictEqual(CH.endStatus({ status: 'accepted' }, 'caller'), 'ended');
      assert.strictEqual(CH.endStatus({ status: 'accepted' }, 'callee', 'failed'), 'failed');
    });
    t('call: SDP / ICE sanitising; STUN by default, TURN only from env', () => {
      assert.ok(CH.cleanSdp({ type: 'offer', sdp: 'v=0\r\no=- 1 2 IN IP4 127.0.0.1' }, 'offer'));
      assert.strictEqual(CH.cleanSdp({ type: 'answer', sdp: 'v=0' }, 'offer'), null);
      assert.strictEqual(CH.cleanSdp({ type: 'offer', sdp: 'hello' }, 'offer'), null);
      assert.strictEqual(CH.cleanSdp({ type: 'offer', sdp: 'v=0' + 'x'.repeat(20001) }, 'offer'), null);
      const ice = CH.cleanIce([{ candidate: 'candidate:1 1 udp 2122260223 10.0.0.2 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 }, { candidate: 5 }, null, { candidate: 'x'.repeat(2000) }]);
      assert.strictEqual(ice.length, 1); assert.strictEqual(ice[0].sdpMLineIndex, 0);
      assert.strictEqual(CH.cleanIce('nope').length, 0);
      const s = CH.iceServers({});
      assert.strictEqual(s.length, 1); assert.ok(s[0].urls.every(u => u.startsWith('stun:')));
      const t2 = CH.iceServers({ TURN_URLS: 'turn:turn.example.com:3478, bogus', TURN_USERNAME: 'u', TURN_CREDENTIAL: 'p' });
      assert.strictEqual(t2.length, 2); assert.deepStrictEqual(t2[1].urls, ['turn:turn.example.com:3478']);
    });
    t('push: chat message / incoming call / missed call templates (en + ur, channels, ttl)', () => {
      const m = push.buildMessages([{ token: 'ExponentPushToken[a]', lang: 'ur' }], 'chatMessage', { name: 'Ali', en: 'Hello', ur: 'Hello', unread: 3 }, { rideId: 'r1' })[0];
      assert.strictEqual(m.channelId, 'chat'); assert.strictEqual(m.title, '💬 Ali (3 naye)'); assert.strictEqual(m.data.kind, 'chatMessage');
      const c = push.buildMessages([{ token: 'ExponentPushToken[a]', lang: 'en' }], 'incomingCall', { name: 'Ali' }, { callId: 'k' })[0];
      assert.strictEqual(c.channelId, 'calls'); assert.strictEqual(c.ttl, 40); assert.strictEqual(c.priority, 'high'); assert.ok(c.body.includes('Ali'));
      const x = push.buildMessages([{ token: 'ExponentPushToken[a]', lang: 'ur' }], 'missedCall', { name: 'Ali' })[0];
      assert.ok(x.body.includes('call ki thi'));
    });
  }

  // ---- v2.3 P5 rewards: pure math (src/rewards.js) ----
  {
    const R = require('../src/rewards');
    const rp = require('../src/ridePayments');
    const cfg = R.normalize({});
    t('rewards: defaults Rs 150 x 3, min Rs 50, weekly 10/20/30 -> 200/300/500', () => {
      assert.strictEqual(cfg.riderAmount, 150); assert.strictEqual(cfg.riderRides, 3); assert.strictEqual(cfg.minRiderPays, 50);
      assert.deepStrictEqual(cfg.captainTiers, [{ rides: 10, bonus: 200 }, { rides: 20, bonus: 300 }, { rides: 30, bonus: 500 }]); assert.strictEqual(cfg.captainPeriod, 'week');
    });
    t('rewards: welcome discount = Rs 150 while rides are left, 0 after 3 or when off', () => {
      assert.strictEqual(R.welcomeDiscount(520, cfg, 0), 150); assert.strictEqual(R.welcomeDiscount(520, cfg, 2), 150);
      assert.strictEqual(R.welcomeDiscount(520, cfg, 3), 0); assert.strictEqual(R.welcomeDiscount(520, cfg, 9), 0);
      assert.strictEqual(R.welcomeDiscount(520, { ...cfg, riderEnabled: false }, 0), 0); assert.strictEqual(R.welcomeDiscount(520, { ...cfg, riderAmount: 0 }, 0), 0);
    });
    t('rewards: discount never makes the fare go below the minimum the rider pays (never negative)', () => {
      assert.strictEqual(R.welcomeDiscount(120, cfg, 0), 70);     // bike minimum fare 120 -> rider pays 50
      assert.strictEqual(R.welcomeDiscount(40, cfg, 0), 0);       // fare below the minimum: no discount, never negative
      assert.strictEqual(R.welcomeDiscount(200, { ...cfg, minRiderPays: 0 }, 0), 150);
      assert.strictEqual(R.welcomeDiscount(100, { ...cfg, minRiderPays: 0 }, 0), 100);
      assert.strictEqual(R.riderPays({ fare: 120, discount: 70 }), 50); assert.strictEqual(R.riderPays({ fare: 300 }), 300);
    });
    t('rewards ledger: cash discount is owed to the captain; online discount is not (share already full)', () => {
      const cash = { fare: 500, discount: 150, status: 'completed', payment: { method: 'cash', status: 'paid' } };
      const online = { fare: 500, discount: 150, status: 'completed', payment: { method: 'easypaisa', status: 'paid' } };
      const unpaidOnline = { fare: 500, discount: 150, status: 'completed', payment: { method: 'easypaisa', status: 'unpaid' } };
      assert.strictEqual(R.discountOwed(cash), 150); assert.strictEqual(R.discountOwed(online), 0); assert.strictEqual(R.discountOwed(unpaidOnline), 150);
      assert.strictEqual(R.discountOwed({ ...cash, status: 'cancelled' }), 0); assert.strictEqual(R.discountOwed({ fare: 500, status: 'completed', payment: { method: 'cash', status: 'paid' } }), 0);
    });
    t('rewards ledger: captain earnings unchanged by a discount (cash: collects 350 + owed 150 - commission 50 = 450)', () => {
      const ride = { fare: 500, discount: 150, commission: 50, status: 'completed', payment: { method: 'cash', status: 'unpaid' } };
      rp.settle(ride);
      assert.strictEqual(ride.payment.amount, 350); assert.strictEqual(ride.payment.collectedBy, 'captain');
      const captainNet = ride.payment.amount + R.discountOwed(ride) - ride.commission;
      assert.strictEqual(captainNet, 500 - 50);
      const platform = ride.commission - ride.discount; assert.strictEqual(platform, -100); // SkarduRide absorbs it
    });
    t('rewards ledger: online-paid discounted ride keeps captain share = full fare - commission', () => {
      const ride = { fare: 500, discount: 150, commission: 50, status: 'completed', payment: { method: 'jazzcash', status: 'paid' } };
      rp.settle(ride);
      assert.strictEqual(ride.captainShare, 450); assert.strictEqual(R.discountOwed(ride), 0);
      assert.strictEqual(R.riderPays(ride) - ride.captainShare, -100); // SkarduRide received 350, pays the captain 450
    });
    t('rewards ledger: discount paid out as cash, then rider pays online -> share reduced by it, due again (no double pay)', () => {
      const ride = { fare: 500, discount: 150, commission: 50, status: 'completed', captainShare: null, payout: 'P1', payment: { method: 'easypaisa', status: 'paid' } };
      rp.settle(ride);
      assert.strictEqual(ride.captainShare, 300); assert.strictEqual(ride.payout, null); // 150 already paid + 300 = 450
    });
    t('rewards: challenge counts only long-enough rides and max N per rider', () => {
      const mk = (p, km, i) => ({ passenger: p, distanceKm: km, times: { completed: new Date(2026, 11, 14, 8, i) } });
      const rides = [mk('a', 5, 1), mk('a', 5, 2), mk('a', 5, 3), mk('a', 5, 4), mk('b', 0.4, 5), mk('b', 3, 6), mk('c', 1, 7)];
      assert.strictEqual(R.qualifyingCount(rides, cfg), 3 + 1 + 1); // a capped at 3, b's 0.4 km ride skipped
      assert.strictEqual(R.qualifyingCount(rides, { ...cfg, captainMaxPerRider: 50, captainMinKm: 0 }), 7);
    });
    t('rewards: challenge progress, next tier, earned, done', () => {
      const p0 = R.challengeProgress(0, cfg.captainTiers);
      assert.deepStrictEqual(p0.next, { rides: 10, bonus: 200, left: 10 }); assert.strictEqual(p0.progress, 0); assert.strictEqual(p0.max, 1000);
      const p7 = R.challengeProgress(7, cfg.captainTiers); assert.strictEqual(p7.progress, 0.7); assert.strictEqual(p7.earned, 0);
      const p14 = R.challengeProgress(14, cfg.captainTiers); assert.strictEqual(p14.earned, 200); assert.strictEqual(p14.next.rides, 20); assert.strictEqual(p14.progress, 0.4);
      const p31 = R.challengeProgress(31, cfg.captainTiers); assert.ok(p31.done && p31.next === null && p31.earned === 1000 && p31.progress === 1);
    });
    t('rewards: weekly window is Monday 00:00 to next Monday PKT', () => {
      const pi = R.periodInfo('week', Date.parse('2026-12-16T10:00:00+05:00')); // a Wednesday
      assert.strictEqual(pi.from.toISOString(), '2026-12-13T19:00:00.000Z'); assert.strictEqual(pi.to.toISOString(), '2026-12-20T19:00:00.000Z');
      assert.strictEqual(pi.key, 'week:2026-12-14');
      const m = R.periodInfo('month', Date.parse('2026-12-16T10:00:00+05:00')); assert.strictEqual(m.to.toISOString(), '2026-12-31T19:00:00.000Z');
      const d = R.periodInfo('day', Date.parse('2026-12-16T01:00:00+05:00')); assert.strictEqual(d.key, 'day:2026-12-16');
    });
    t('rewards: per-captain window: new captain gets the full 7 days, 5-day-old captain 2 days, then a fresh cycle', () => {
      const H = 3600e3, D = 864e5;
      const now = Date.parse('2026-12-19T09:47:00Z'); // Sat 19 Dec 14:47 PKT
      const fresh = R.captainWindow(new Date(now - 10 * 60e3), 'week', now); // approved 10 minutes ago
      assert.strictEqual(fresh.daysLeft, 7); assert.strictEqual(fresh.cycle, 1);
      assert.strictEqual(fresh.from.getTime(), Date.parse('2026-12-18T19:00:00Z')); // 00:00 PKT today
      assert.strictEqual(fresh.to.getTime(), Date.parse('2026-12-25T19:00:00Z'));   // 00:00 PKT Sat 26 Dec
      assert.strictEqual(fresh.key, 'cap:week:2026-12-19');
      const old5 = R.captainWindow(new Date(now - 5 * D), 'week', now);
      assert.strictEqual(old5.daysLeft, 2); assert.strictEqual(old5.key, 'cap:week:2026-12-14');
      const old9 = R.captainWindow(new Date(now - 9 * D), 'week', now); // 2nd cycle started 2 days ago
      assert.strictEqual(old9.cycle, 2); assert.strictEqual(old9.daysLeft, 5); assert.strictEqual(old9.key, 'cap:week:2026-12-17');
      const edge = R.captainWindow(new Date(now - 7 * D), 'week', now); // exactly one cycle later -> new cycle, full 7
      assert.strictEqual(edge.cycle, 2); assert.strictEqual(edge.daysLeft, 7);
      const m = R.captainWindow(new Date(now - 40 * D), 'month', now); // 30-day cycles
      assert.strictEqual(m.cycle, 2); assert.strictEqual(m.to.getTime() - m.from.getTime(), 30 * D); assert.strictEqual(m.daysLeft, 20);
      const d = R.captainWindow(new Date(now - 3 * D), 'day', now);
      assert.strictEqual(d.key, 'cap:day:2026-12-19'); assert.strictEqual(d.to.getTime() - now, 9 * H + 13 * 60e3);
      assert.strictEqual(R.captainWindow(new Date(now), 'bogus', now).period, 'week');
    });
    t('rewards: captain start = first approval, else approved review time, else account creation', () => {
      const c = new Date('2026-12-01T00:00:00Z'), r = new Date('2026-12-10T00:00:00Z'), s = new Date('2026-12-05T00:00:00Z');
      assert.strictEqual(R.captainStart({ createdAt: c }).getTime(), c.getTime());
      assert.strictEqual(R.captainStart({ createdAt: c, kyc: { status: 'pending', reviewedAt: r } }).getTime(), c.getTime());
      assert.strictEqual(R.captainStart({ createdAt: c, kyc: { status: 'approved', reviewedAt: r } }).getTime(), r.getTime());
      assert.strictEqual(R.captainStart({ createdAt: c, captainSince: s, kyc: { status: 'approved', reviewedAt: r } }).getTime(), s.getTime());
      const now = Date.parse('2026-12-19T00:00:00Z');
      assert.strictEqual(R.captainStart(null, now).getTime(), now); // unknown -> starts now (never in the future)
      assert.ok(R.isCycleKey('cap:week:2026-12-14') && !R.isCycleKey('week:2026-12-14'));
    });
    t('rewards: multi offers: defaults (daily + weekly from old settings + one-time welcome), old settings migrate', () => {
      const c = R.normalize({});
      assert.deepStrictEqual(c.captainOffers.map(o => [o.id, o.days, o.oneTime, o.enabled]), [['daily', 1, false, true], ['weekly', 7, false, true], ['welcome', 7, true, true]]);
      assert.deepStrictEqual(c.captainOffers[1].tiers, [{ rides: 10, bonus: 200 }, { rides: 20, bonus: 300 }, { rides: 30, bonus: 500 }]);
      // an admin who had set "monthly" + own tiers keeps them in the weekly offer (nothing lost)
      const old = R.normalize({ captainPeriod: 'month', captainTiers: [{ rides: 15, bonus: 400 }], captainEnabled: false });
      const w = old.captainOffers.find(o => o.id === 'weekly');
      assert.strictEqual(w.days, 30); assert.deepStrictEqual(w.tiers, [{ rides: 15, bonus: 400 }]); assert.strictEqual(old.captainEnabled, false);
      // old admin page edits (captainTiers / captainPeriod) land on the weekly offer; other offers untouched
      const n = R.validate({ captainTiers: [{ rides: 8, bonus: 150 }], captainPeriod: 'day' }, c);
      assert.deepStrictEqual(n.captainOffers.find(o => o.id === 'weekly').tiers, [{ rides: 8, bonus: 150 }]); assert.strictEqual(n.captainOffers.find(o => o.id === 'weekly').days, 1);
      assert.strictEqual(n.captainPeriod, 'day'); assert.deepStrictEqual(n.captainTiers, [{ rides: 8, bonus: 150 }]);
      assert.deepStrictEqual(n.captainOffers.find(o => o.id === 'daily').tiers, c.captainOffers[0].tiers);
    });
    t('rewards: multi offers: admin validation (names, length 1-90 days, peak hours, ids, max 8, reset)', () => {
      const c = R.normalize({});
      const v = R.validate({ captainOffers: [...c.captainOffers, { name: 'Evening rush', nameUr: 'Shaam ka rush', days: 3, tiers: [{ rides: 5, bonus: 80 }], hours: { from: 17, to: 21 } }] }, c);
      const ev = v.captainOffers[3];
      assert.ok(/^o[a-z0-9]+$/.test(ev.id) && ev.days === 3 && ev.hours.from === 17 && ev.enabled && !ev.oneTime);
      assert.throws(() => R.validate({ captainOffers: [{ name: '', days: 1, tiers: [{ rides: 1, bonus: 1 }] }] }, c), /needs a name/);
      assert.throws(() => R.validate({ captainOffers: [{ name: 'X', days: 0, tiers: [{ rides: 1, bonus: 1 }] }] }, c), /1 to 90/);
      assert.throws(() => R.validate({ captainOffers: [{ name: 'X', days: 2, tiers: [] }] }, c), /1 to 5/);
      assert.throws(() => R.validate({ captainOffers: [{ name: 'X', days: 2, tiers: [{ rides: 1, bonus: 1 }], hours: { from: 5, to: 5 } }] }, c), /peak hours/);
      assert.throws(() => R.validate({ captainOffers: [{ id: 'a', name: 'X', days: 2, tiers: [{ rides: 1, bonus: 1 }] }, { id: 'a', name: 'Y', days: 2, tiers: [{ rides: 1, bonus: 1 }] }] }, c), /same id/);
      assert.throws(() => R.validate({ captainOffers: Array.from({ length: 9 }, (_, i) => ({ name: 'X' + i, days: 1, tiers: [{ rides: 1, bonus: 1 }] })) }, c), /up to 8/);
      assert.strictEqual(R.validate({ captainOffers: [] }, c).captainOffers.length, 0);
      assert.deepStrictEqual(R.validate({ captainOffers: 'default' }, R.validate({ captainOffers: [] }, c)).captainOffers.map(o => o.id), ['daily', 'weekly', 'welcome']);
    });
    t('rewards: multi offers: parallel rounds, rollover, one-time welcome, keys (weekly keeps old keys = no double pay)', () => {
      const D = 864e5, now = Date.parse('2026-12-19T09:47:00Z'); // Sat 19 Dec 14:47 PKT
      const [daily, weekly, welcome] = R.normalize({}).captainOffers;
      const since = new Date(now - 5 * D); // captain since Mon 14 Dec
      const d = R.offerWindow(daily, since, now), w = R.offerWindow(weekly, since, now), we = R.offerWindow(welcome, since, now);
      assert.strictEqual(d.key, 'off:daily:1d:2026-12-19'); assert.strictEqual(d.from.toISOString(), '2026-12-18T19:00:00.000Z'); assert.strictEqual(d.round, 6);
      assert.strictEqual(w.key, 'cap:week:2026-12-14'); assert.strictEqual(w.daysLeft, 2); // same key as before this change
      assert.strictEqual(we.key, 'off:welcome:7d:2026-12-14'); assert.strictEqual(we.nextStartsAt, null);
      assert.strictEqual(d.nextStartsAt.getTime(), d.to.getTime()); // next round starts the moment this one ends
      // rollover: 2 days later the weekly offer is in round 2 at once, the welcome offer is gone
      const later = now + 2 * D;
      const w2 = R.offerWindow(weekly, since, later);
      assert.strictEqual(w2.round, 2); assert.strictEqual(w2.key, 'cap:week:2026-12-21'); assert.strictEqual(w2.daysLeft, 7);
      assert.strictEqual(R.offerWindow(welcome, since, later), null);
      assert.strictEqual(R.offerKey({ id: 'weekly', days: 30 }, w.from), 'cap:month:2026-12-14');
      assert.strictEqual(R.offerKey({ id: 'weekly', days: 3 }, w.from), 'off:weekly:3d:2026-12-14');
      // a 3-day custom offer: rounds of 3 days from the captain's start
      const t3 = R.offerWindow({ id: 'x', days: 3 }, since, now);
      assert.strictEqual(t3.round, 2); assert.strictEqual(t3.to.getTime() - t3.from.getTime(), 3 * D);
    });
    t('rewards: multi offers: peak hours in PKT (also across midnight) + legacy challenge = weekly offer', () => {
      const at = h => Date.parse('2026-12-19T00:00:00Z') - 5 * 3600e3 + h * 3600e3; // h o'clock PKT on 19 Dec
      const rush = { hours: { from: 17, to: 21 } }, night = { hours: { from: 22, to: 2 } };
      assert.ok(R.inHours(rush, at(17)) && R.inHours(rush, at(20.9)) && !R.inHours(rush, at(21)) && !R.inHours(rush, at(9)));
      assert.ok(R.inHours(night, at(23)) && R.inHours(night, at(1)) && !R.inHours(night, at(3)));
      assert.ok(R.inHours({ hours: null }, at(5)));
      const cfg = R.normalize({});
      const mk = (id, oneTime, days) => ({ id, oneTime, days, round: 1, from: 'f', to: 't', key: 'k' + id, daysLeft: 3, completed: 0, count: 0, tiers: [], next: null, progress: 0, earned: 0, max: 0, done: false, paidTiers: [], credited: 0 });
      assert.strictEqual(R.legacyChallenge([mk('daily', false, 1), mk('weekly', false, 7)], cfg).key, 'kweekly');
      assert.strictEqual(R.legacyChallenge([mk('welcome', true, 7), mk('daily', false, 1)], cfg).period, 'day');
      assert.strictEqual(R.legacyChallenge([], cfg).enabled, false);
    });
    t('rewards: admin config validation (ranges, tiers sorted, duplicates refused, partial edits keep the rest)', () => {
      const n = R.validate({ riderAmount: '200', captainTiers: [{ rides: 20, bonus: 400 }, { rides: 5, bonus: 100 }] }, cfg);
      assert.strictEqual(n.riderAmount, 200); assert.strictEqual(n.riderRides, 3); assert.deepStrictEqual(n.captainTiers.map(x => x.rides), [5, 20]);
      assert.throws(() => R.validate({ riderAmount: -5 }, cfg), /between Rs 0/); assert.throws(() => R.validate({ riderAmount: 5000 }, cfg));
      assert.throws(() => R.validate({ captainTiers: [{ rides: 10, bonus: 1 }, { rides: 10, bonus: 2 }] }, cfg), /same number/);
      assert.throws(() => R.validate({ captainTiers: [] }, cfg)); assert.throws(() => R.validate({ captainPeriod: 'year' }, cfg));
      assert.strictEqual(R.validate({ riderEnabled: false }, cfg).riderEnabled, false); assert.strictEqual(R.validate({ captainEnabled: 'true' }, { ...cfg, captainEnabled: false }).captainEnabled, true);
    });
    t('rewards: phone hash is keyed, stable and never the number', () => {
      const a = R.phoneHash('03001234567'), b = R.phoneHash('0300-1234567');
      assert.strictEqual(a, b); assert.ok(/^[0-9a-f]{64}$/.test(a) && !a.includes('03001234567')); assert.notStrictEqual(a, R.phoneHash('03001234568'));
    });
    t('push: reward used / bonus earned templates (en + ur)', () => {
      const push = require('../src/push');
      const m = push.buildMessages([{ token: 'ExponentPushToken[a]', lang: 'en' }], 'rewardUsed', { fare: 350, saved: 150, n: 1, of: 3 })[0];
      assert.ok(m.title.includes('Rs 150') && m.body.includes('1/3') && m.body.includes('Rs 350'));
      const b = push.buildMessages([{ token: 'ExponentPushToken[a]', lang: 'ur' }], 'bonusEarned', { amount: 200, rides: 10, period: 'week' })[0];
      const bn = push.buildMessages([{ token: 'ExponentPushToken[a]', lang: 'en' }], 'bonusEarned', { amount: 50, rides: 6, name: 'Daily quest', nameUr: 'Aaj ka quest' })[0]; assert.ok(/Daily quest/.test(bn.body) && /6 rides/.test(bn.body), 'push names the offer');
      assert.ok(b.title.includes('Rs 200') && b.body.includes('7 din ke challenge') && b.channelId === 'payments');
    });
  }
  {
    const RR = require('../src/riderRating');
    t('rider rating: clean() validates stars, keeps known tags once (max 5), trims comment', () => {
      assert.deepStrictEqual(RR.clean({ stars: 4.4, tags: ['polite', 'x', 'polite', 'rude'], comment: '  hi  ' }), { stars: 4, tags: ['polite', 'rude'], comment: 'hi' });
      assert.ok(RR.clean({ stars: 0 }).error && RR.clean({ stars: 6 }).error && RR.clean({}).error && RR.clean(null).error);
      assert.deepStrictEqual(RR.clean({ skip: true, stars: 9 }), { skip: true });
      assert.strictEqual(RR.clean({ stars: 5, tags: RR.TAGS }).tags.length, 5);
      assert.strictEqual(RR.clean({ stars: 5, comment: 'x'.repeat(300) }).comment.length, 200);
      assert.deepStrictEqual(RR.clean({ stars: 3, tags: 'polite' }).tags, []);
    });
    t('rider rating: running average, first rating replaces the default 5', () => {
      assert.strictEqual(RR.nextAverage(5, 0, 3), 3); assert.strictEqual(RR.nextAverage(4, 1, 2), 3); assert.strictEqual(RR.nextAverage(undefined, undefined, 4), 4);
    });
    t('rider rating: shown value is 5.0 until rated, 1 decimal after; isRated covers stars + skip', () => {
      assert.strictEqual(RR.riderRating1(null), 5); assert.strictEqual(RR.riderRating1({ riderRating: 3.3333, riderRatingCount: 0 }), 5);
      assert.strictEqual(RR.riderRating1({ riderRating: 3.3333, riderRatingCount: 3 }), 3.3);
      assert.ok(RR.isRated({ riderRating: { stars: 2 } }) && RR.isRated({ riderRating: { skipped: true } }));
      assert.ok(!RR.isRated({ riderRating: { tags: [] } }) && !RR.isRated({}) && !RR.isRated(null));
    });
  }
  {
    // OTA 2026-12-17: waiting charge, "5 more min", ride-start OTP, search auto-cancel (src/rideRules.js)
    const RR = require('../src/rideRules');
    const cfg = RR.normalize({});
    const T0 = Date.parse('2026-12-17T10:00:00Z');
    const ride = (o = {}) => ({ status: 'arriving', fare: 400, payment: { method: 'cash', status: 'unpaid' }, times: { arriving: new Date(T0) }, wait: RR.waitTerms(cfg, true, true), ...o });
    t('ride rules: defaults 5 free min, Rs 5/min, 10 min after "5 more", 15 min search, OTP on', () => {
      assert.deepStrictEqual({ ...RR.DEFAULTS }, { waitEnabled: true, freeWaitMin: 5, extendedFreeWaitMin: 10, waitRatePkr: 5, waitMaxPkr: 0, searchTimeoutMin: 15, otpEnabled: true, otpMaxAttempts: 5 });
    });
    t('ride rules: admin validation (ranges, booleans, extended >= free)', () => {
      const v = RR.validate({ freeWaitMin: '3', waitRatePkr: 10, otpEnabled: 'false', searchTimeoutMin: 20 });
      assert.strictEqual(v.freeWaitMin, 3); assert.strictEqual(v.waitRatePkr, 10); assert.strictEqual(v.otpEnabled, false); assert.strictEqual(v.searchTimeoutMin, 20);
      assert.throws(() => RR.validate({ searchTimeoutMin: 1 }), /between 3 and 60/);
      assert.throws(() => RR.validate({ waitRatePkr: -1 }), /between/);
      assert.throws(() => RR.validate({ freeWaitMin: 'abc' }), /between/);
      assert.throws(() => RR.validate({ freeWaitMin: 12 }), /at least/);
      assert.strictEqual(RR.validate({}, { ...cfg, freeWaitMin: 7 }).freeWaitMin, 7);
    });
    t('ride rules: X-SR-Features waitotp detection', () => {
      assert.ok(RR.wants({ headers: { 'x-sr-features': 'chat,call,rewards,manualpay,waitotp' } }));
      assert.ok(!RR.wants({ headers: { 'x-sr-features': 'chat,call,rewards,manualpay' } }) && !RR.wants({ headers: {} }) && !RR.wants(null));
      assert.ok(!RR.wants({ headers: { 'x-sr-features': 'waitotpx' } }));
    });
    t('waiting: applies only when both apps understand it and it is on', () => {
      assert.strictEqual(RR.waitTerms(cfg, true, true).applies, true);
      assert.strictEqual(RR.waitTerms(cfg, false, true).applies, false);
      assert.strictEqual(RR.waitTerms(cfg, true, false).applies, false);
      assert.strictEqual(RR.waitTerms({ ...cfg, waitEnabled: false }, true, true).applies, false);
      assert.strictEqual(RR.waitState({ ...ride(), wait: RR.waitTerms(cfg, false, true) }, T0), null);
    });
    t('waiting: free 5 min, then Rs 5 per FULL minute, live phase', () => {
      let s = RR.waitState(ride(), T0 + 4 * 60e3 + 59e3);
      assert.strictEqual(s.phase, 'free'); assert.strictEqual(s.charge, 0); assert.strictEqual(+s.freeUntil, T0 + 5 * 60e3);
      s = RR.waitState(ride(), T0 + 5 * 60e3 + 59e3);
      assert.strictEqual(s.phase, 'charging'); assert.strictEqual(s.charge, 0);
      s = RR.waitState(ride(), T0 + 8 * 60e3 + 30e3);
      assert.strictEqual(s.chargeableMin, 3); assert.strictEqual(s.charge, 15);
      assert.strictEqual(RR.waitState(ride({ status: 'accepted', times: {} }), T0).phase, 'enroute');
    });
    t('waiting: "5 more min" accepted = 10 free min; declined/pending stays 5', () => {
      const at = T0 + 9 * 60e3;
      assert.strictEqual(RR.waitState(ride({ wait: { ...RR.waitTerms(cfg, true, true), extend: { status: 'accepted' } } }), at).charge, 0);
      assert.strictEqual(RR.waitState(ride({ wait: { ...RR.waitTerms(cfg, true, true), extend: { status: 'declined' } } }), at).charge, 20);
      assert.strictEqual(RR.waitState(ride({ wait: { ...RR.waitTerms(cfg, true, true), extend: { status: 'pending' } } }), at).charge, 20);
      assert.strictEqual(RR.waitState(ride({ wait: { ...RR.waitTerms(cfg, true, true), extend: { status: 'accepted' } } }), T0 + 12 * 60e3).charge, 10);
    });
    t('waiting: optional cap', () => {
      assert.strictEqual(RR.waitState(ride({ wait: RR.waitTerms({ ...cfg, waitMaxPkr: 30 }, true, true) }), T0 + 60 * 60e3).charge, 30);
    });
    t('waiting: trip start freezes the charge into the fare (commission base), once', () => {
      const r = ride();
      assert.strictEqual(RR.applyWaitCharge(r, T0 + 8 * 60e3), 15);
      assert.strictEqual(r.fare, 415); assert.strictEqual(r.fareBase, 400); assert.strictEqual(r.waitCharge, 15); assert.strictEqual(r.wait.minutes, 3);
      assert.strictEqual(RR.applyWaitCharge(r, T0 + 20 * 60e3), 0); assert.strictEqual(r.fare, 415);
      const free = ride(); assert.strictEqual(RR.applyWaitCharge(free, T0 + 3 * 60e3), 0); assert.strictEqual(free.fare, 400); assert.ok(!free.waitCharge);
      const noArrive = ride({ status: 'accepted', times: {} }); assert.strictEqual(RR.applyWaitCharge(noArrive, T0 + 30 * 60e3), 0);
      const old = ride({ wait: RR.waitTerms(cfg, true, false) }); assert.strictEqual(RR.applyWaitCharge(old, T0 + 30 * 60e3), 0); assert.strictEqual(old.fare, 400);
    });
    t('waiting: already paid online before the trip = not charged (waived)', () => {
      const r = ride({ payment: { method: 'manual', status: 'pending' } });
      assert.strictEqual(RR.applyWaitCharge(r, T0 + 9 * 60e3), 0); assert.strictEqual(r.fare, 400); assert.strictEqual(r.wait.waived, 'prepaid');
      const c = ride({ payment: { method: 'easypaisa', status: 'unpaid' } });
      assert.strictEqual(RR.applyWaitCharge(c, T0 + 9 * 60e3), 20);
    });
    t('OTP: 4 digits, only when both apps know it and it is on', () => {
      for (let i = 0; i < 50; i++) assert.ok(/^\d{4}$/.test(RR.newOtp()));
      assert.ok(RR.otpTerms(cfg, true, true).required && /^\d{4}$/.test(RR.otpTerms(cfg, true, true).code));
      assert.deepStrictEqual(RR.otpTerms(cfg, true, false), { required: false });
      assert.deepStrictEqual(RR.otpTerms(cfg, false, true), { required: false });
      assert.deepStrictEqual(RR.otpTerms({ ...cfg, otpEnabled: false }, true, true), { required: false });
      assert.strictEqual(RR.cleanOtp(' 12-34 '), '1234');
    });
    t('OTP: right code passes, wrong counts down, lock after max attempts, lock expires', () => {
      const o = { required: true, code: '0427', attempts: 0, maxAttempts: 5 };
      assert.strictEqual(RR.checkOtp(o, '0427', T0).ok, true);
      let c = RR.checkOtp(o, '', T0); assert.strictEqual(c.status, 400); assert.ok(c.needOtp); assert.strictEqual(c.next, null);
      c = RR.checkOtp(o, '1111', T0); assert.strictEqual(c.ok, false); assert.strictEqual(c.attemptsLeft, 4); assert.strictEqual(c.next.attempts, 1);
      c = RR.checkOtp({ ...o, attempts: 4 }, '1111', T0); assert.strictEqual(c.status, 429); assert.strictEqual(+c.next.lockedUntil, T0 + RR.OTP_LOCK_MS);
      const locked = { ...o, attempts: 0, lockedUntil: new Date(T0 + RR.OTP_LOCK_MS) };
      c = RR.checkOtp(locked, '0427', T0 + 60e3); assert.strictEqual(c.status, 429); assert.ok(/4 min/.test(c.error));
      assert.strictEqual(RR.checkOtp(locked, '0427', T0 + RR.OTP_LOCK_MS + 1).ok, true);
    });
    t('search auto-cancel after searchTimeoutMin', () => {
      const r = { status: 'searching', createdAt: new Date(T0) };
      assert.ok(!RR.searchExpired(r, cfg, T0 + 14 * 60e3 + 59e3));
      assert.ok(RR.searchExpired(r, cfg, T0 + 15 * 60e3));
      assert.ok(!RR.searchExpired({ ...r, status: 'accepted' }, cfg, T0 + 60 * 60e3));
      assert.ok(RR.searchExpired(r, { ...cfg, searchTimeoutMin: 5 }, T0 + 5 * 60e3));
    });
    t('push: waiting / OTP / extra-time / expired alerts carry the numbers', () => {
      const m = push.buildMessages([{ token: 'a', lang: 'en' }, { token: 'b', lang: 'ur' }], 'rideArrivingWait', { captain: 'Ali', plate: 'GLT-1', otp: '0427', freeMin: 5, rate: 5 });
      assert.ok(m[0].body.includes('0427') && m[0].body.includes('5 min free') && m[0].body.includes('Rs 5/min') && m[1].body.includes('muft'));
      assert.ok(push.TEMPLATES.rideExpired({ min: 15 }).en[1].includes('15 min') && /No fee/.test(push.TEMPLATES.rideExpired({ min: 15 }).en[1]));
      assert.ok(push.TEMPLATES.waitMoreAsk({ name: 'Sara', extra: 5, total: 10 }).en[0].includes('Sara'));
    });
  }
  { // 20 Dec 2026 "Offer your fare" (src/offerFare.js): pure helpers
    const OF = require('../src/offerFare');
    t('offer fare: range is 80%..150% of the normal fare in Rs 10 steps', () => {
      assert.deepStrictEqual(OF.bounds(250), { min: 200, max: 370 });
      assert.deepStrictEqual(OF.bounds(1180), { min: 950, max: 1770 });
      assert.deepStrictEqual(OF.bounds(100, { minPct: 50, maxPct: 100 }), { min: 50, max: 100 });
    });
    t('offer fare: a rider offer is rounded to Rs 10 and kept inside the range', () => {
      assert.deepStrictEqual(OF.cleanOffer(214, 250), { amount: 210 });
      assert.ok(OF.cleanOffer(150, 250).error && OF.cleanOffer(150, 250).min === 200);
      assert.ok(OF.cleanOffer(900, 250).error && OF.cleanOffer(900, 250).max === 370);
      for (const bad of ['', 'abc', 0, -5, null, NaN]) assert.ok(OF.cleanOffer(bad, 250).error, 'bad: ' + bad);
    });
    t('offer fare: a counter must beat the current offer and stay under the ceiling', () => {
      assert.deepStrictEqual(OF.cleanCounter(300, 200, 250), { amount: 300 });
      assert.ok(OF.cleanCounter(200, 200, 250).error);
      assert.ok(OF.cleanCounter(190, 200, 250).error);
      assert.ok(OF.cleanCounter(400, 200, 250).error);
    });
    t('offer fare: raise must be higher than now and inside the range', () => {
      assert.deepStrictEqual(OF.cleanRaise(230, 210, 250), { amount: 230 });
      assert.ok(OF.cleanRaise(210, 210, 250).error);
      assert.ok(OF.cleanRaise(999, 210, 250).error);
    });
    t('offer fare: accepted counter never goes below the rider\'s later raise (captain never earns less)', () => {
      assert.strictEqual(OF.agreedFare(300, 280), 300);
      assert.strictEqual(OF.agreedFare(300, 330), 330);
    });
    t('offer fare: percent, quick picks inside the range, take-home', () => {
      assert.strictEqual(OF.pctOf(225, 250), 90); assert.strictEqual(OF.pctOf(250, 0), 100);
      const p = OF.suggestions(250), b = OF.bounds(250);
      assert.ok(p.length >= 3 && p.every(x => x >= b.min && x <= b.max && x % 10 === 0) && p.includes(250));
      assert.strictEqual(OF.takeHome(300, 10), 270);
    });
    t('offer fare: admin validation (50-100% floor, 100-300% ceiling, 1-30 counters)', () => {
      assert.throws(() => OF.validate({ minPct: 20 }), /50%/);
      assert.throws(() => OF.validate({ maxPct: 400 }), /300%/);
      assert.throws(() => OF.validate({ maxCounters: 0 }), /Counter/);
      assert.throws(() => OF.validate({ minPct: 'x' }));
      assert.deepStrictEqual(OF.validate({ enabled: false, minPct: 70 }), { enabled: false, minPct: 70, maxPct: 150, maxCounters: 8 });
    });
    t('offer fare: X-SR-Features offerfare detection', () => {
      assert.ok(OF.wants({ headers: { 'x-sr-features': 'chat,surge,offerfare' } }));
      assert.ok(!OF.wants({ headers: { 'x-sr-features': 'chat,surge' } }));
      assert.ok(!OF.wants({ headers: { 'x-sr-features': 'offerfarex' } }));
      assert.ok(!OF.wants({ headers: {} }));
    });
  }
  { // 21 Dec 2026 "Scheduled rides" (src/scheduled.js): pure helpers
    const SC = require('../src/scheduled');
    const NOW = Date.parse('2026-12-21T10:00:00Z'), MIN = 60e3, cfg = SC.DEFAULTS;
    t('scheduled: pickup time must be at least the minimum notice ahead', () => {
      assert.strictEqual(SC.checkWhen(new Date(NOW + 29 * MIN).toISOString(), NOW, cfg).code, 'tooSoon');
      assert.strictEqual(SC.checkWhen(new Date(NOW + 30 * MIN).toISOString(), NOW, cfg).whenMs, NOW + 30 * MIN);
    });
    t('scheduled: pickup time cannot be further than maxDays ahead', () => {
      assert.strictEqual(SC.checkWhen(NOW + 7 * 24 * 60 * MIN + MIN, NOW, cfg).code, 'tooFar');
      assert.ok(SC.checkWhen(NOW + 7 * 24 * 60 * MIN, NOW, cfg).whenMs);
    });
    t('scheduled: nonsense times are refused, seconds are dropped', () => {
      assert.ok(SC.checkWhen('tomorrow-ish', NOW, cfg).error);
      assert.ok(SC.checkWhen(null, NOW, cfg).error);
      assert.ok(SC.checkWhen('', NOW, cfg).error);
      assert.strictEqual(SC.checkWhen(NOW + 60 * MIN + 45e3, NOW, cfg).whenMs, NOW + 60 * MIN);
      assert.strictEqual(SC.checkWhen(String(NOW + 90 * MIN), NOW, cfg).whenMs, NOW + 90 * MIN);
    });
    t('scheduled: captains are alerted dispatchLeadMin before pickup', () => {
      assert.strictEqual(SC.dispatchAt(NOW + 60 * MIN, cfg), NOW + 45 * MIN);
      assert.strictEqual(SC.dispatchAt(NOW + 60 * MIN, { ...cfg, dispatchLeadMin: 20 }), NOW + 40 * MIN);
    });
    t('scheduled: two bookings of one rider need 45 min between them', () => {
      assert.ok(SC.clashes(NOW + 100 * MIN, [{ when: new Date(NOW + 120 * MIN) }]));
      assert.ok(!SC.clashes(NOW + 100 * MIN, [{ when: new Date(NOW + 145 * MIN) }]));
      assert.ok(!SC.clashes(NOW + 100 * MIN, []));
    });
    t('scheduled: due / missed checks', () => {
      const b = { status: 'scheduled', dispatchAt: new Date(NOW), when: new Date(NOW + 15 * MIN) };
      assert.ok(SC.isDue(b, NOW)); assert.ok(!SC.isDue(b, NOW - 1)); assert.ok(!SC.isDue({ ...b, status: 'cancelled' }, NOW));
      assert.ok(!SC.isMissed(b, NOW + 24 * MIN, cfg)); assert.ok(SC.isMissed(b, NOW + 26 * MIN, cfg));
      assert.strictEqual(SC.minutesUntil(NOW + 90 * MIN, NOW), 90);
    });
    t('scheduled: admin settings validate and keep alert lead below minimum notice', () => {
      assert.deepStrictEqual(SC.validate({}), { ...SC.DEFAULTS });
      assert.strictEqual(SC.validate({ maxDays: 14 }).maxDays, 14);
      assert.throws(() => SC.validate({ minLeadMin: 5 }), /Minimum notice/);
      assert.throws(() => SC.validate({ maxDays: 90 }), /ahead/);
      assert.throws(() => SC.validate({ maxPerRider: 0 }));
      assert.throws(() => SC.validate({ dispatchLeadMin: 40 }), /before the minimum notice/);
      assert.strictEqual(SC.validate({ enabled: 'false' }).enabled, false);
    });
    t('scheduled: X-SR-Features schedule detection', () => {
      assert.ok(SC.wants({ headers: { 'x-sr-features': 'chat,offerfare,schedule' } }));
      assert.ok(!SC.wants({ headers: { 'x-sr-features': 'chat,offerfare' } }));
      assert.ok(!SC.wants({ headers: { 'x-sr-features': 'scheduled' } }));
    });
    t('scheduled: push texts exist in English and Roman Urdu', () => {
      const PU = require('../src/push');
      for (const k of ['scheduledStarted', 'scheduledMissed']) { const m = PU.TEMPLATES[k]({ time: '22 Dec, 9:00 am', pickup: 'Airport' }); assert.ok(m.en[0] && m.en[1] && m.ur[0] && m.ur[1]); }
    });
  }
  { // 18 Dec 2026 demand pricing (src/surge.js): pure math
    const SG = require('../src/surge');
    const cfg = SG.normalize({});
    const m = (demand, supply, c = cfg) => SG.multiplierFor({ demand, supply }, c);
    t('surge: normal when demand is low or matched', () => {
      assert.deepStrictEqual([m(0, 0).multiplier, m(1, 0).multiplier, m(2, 2).multiplier, m(2, 3).multiplier], [1, 1, 1, 1]);
      assert.strictEqual(m(1, 0).level, 'normal');
    });
    t('surge: more riders than captains -> up, rounded down to 0.05, capped', () => {
      assert.strictEqual(m(3, 2).multiplier, 1.1);   // 1.5 -> 1.125 -> 1.10
      assert.strictEqual(m(4, 2).multiplier, 1.25);
      assert.strictEqual(m(6, 3).level, 'busy');
      assert.strictEqual(m(5, 2).multiplier, 1.35); assert.strictEqual(m(5, 2).level, 'high');
      assert.strictEqual(m(2, 0).multiplier, 1.25);  // no captain counts as 1
      assert.strictEqual(m(50, 1).multiplier, 1.5);  // cap
      assert.strictEqual(m(50, 1, { ...cfg, maxMultiplier: 1.2 }).multiplier, 1.2);
    });
    t('surge: many idle captains -> quiet 0.9x; needs minIdle and idleRatio', () => {
      assert.strictEqual(m(0, 3).multiplier, 0.9); assert.strictEqual(m(0, 3).level, 'quiet');
      assert.strictEqual(m(1, 3).multiplier, 0.9);
      assert.strictEqual(m(0, 2).multiplier, 1);    // fewer than minIdle
      assert.strictEqual(m(2, 5).multiplier, 1);    // 5 < 3 x 2
      assert.strictEqual(m(0, 5, { ...cfg, quietEnabled: false }).multiplier, 1);
    });
    t('surge: switched off -> always 1x', () => {
      const off = { ...cfg, enabled: false };
      assert.strictEqual(m(50, 0, off).multiplier, 1); assert.strictEqual(m(0, 50, off).multiplier, 1);
    });
    t('surge: surged fare rounds to Rs 10 and never drops', () => {
      assert.strictEqual(SG.surgedFare(320, 1.25), 400);
      assert.strictEqual(SG.surgedFare(220, 1.1), 240);
      assert.strictEqual(SG.surgedFare(320, 1), 320);
      assert.strictEqual(SG.surgedFare(320, 0.9), 320); // quiet never lowers the fare (it is a discount)
    });
    t('surge: quiet discount <= commission, rounded down, keeps min rider pays', () => {
      assert.strictEqual(SG.quietDiscount(320, 0.9, 10), 30);
      assert.strictEqual(SG.quietDiscount(500, 0.8, 10), 50);   // 20% asked, capped at the 10% commission
      assert.strictEqual(SG.quietDiscount(500, 0.9, 5), 20);    // commission 25 -> 20
      assert.strictEqual(SG.quietDiscount(120, 0.9, 10), 10);
      assert.strictEqual(SG.quietDiscount(60, 0.8, 50, 50), 10);
      assert.strictEqual(SG.quietDiscount(320, 1, 10), 0);
      assert.strictEqual(SG.quietDiscount(320, 0.9, 0), 0);    // no commission -> SkarduRide can't fund it
    });
    t('surge: admin validation', () => {
      assert.throws(() => SG.validate({ maxMultiplier: 2.5 }), /2\.0x/);
      assert.throws(() => SG.validate({ minMultiplier: 0.7 }), /0\.8x/);
      assert.throws(() => SG.validate({ radiusKm: 0 }), /radius/);
      assert.throws(() => SG.validate({ windowMin: 'abc' }), /window/);
      const v = SG.validate({ maxMultiplier: '1.333', enabled: 'false', minDemand: 4.4 });
      assert.strictEqual(v.maxMultiplier, 1.33); assert.strictEqual(v.enabled, false); assert.strictEqual(v.minDemand, 4);
    });
    t('surge: feature header gating', () => {
      assert.ok(SG.wants({ headers: { 'x-sr-features': 'chat,call,rewards,manualpay,waitotp,surge' } }));
      assert.ok(!SG.wants({ headers: { 'x-sr-features': 'chat,call,rewards,manualpay,waitotp' } }));
      assert.ok(!SG.wants({ headers: {} }));
      assert.ok(!SG.wants({ headers: { 'x-sr-features': 'nosurge' } }));
    });
  }
  // ---- 19 Dec 2026: Safepay reporter v1 returns the tracker fields directly under data (bug fix) ----
  {
    const SP = require('../src/safepay');
    const mock = data => { global.fetch = async () => ({ ok: true, json: async () => ({ data }) }); };
    await at('safepay: fetchPayment reads state directly under data (reporter v1 shape) -> paid', async () => {
      mock({ token: 'track_1', state: 'TRACKER_ENDED', purchase_totals: { quote_amount: { amount: 45000, currency: 'PKR' } } });
      const r = await SP.fetchPayment('track_1');
      assert.deepStrictEqual(r, { paid: true, state: 'TRACKER_ENDED', amountPkr: 450 });
    });
    await at('safepay: fetchPayment still reads the older data.tracker shape', async () => {
      mock({ tracker: { state: 'TRACKER_ENDED', purchase_totals: { quote_amount: { amount: 12300 } } } });
      assert.deepStrictEqual(await SP.fetchPayment('t'), { paid: true, state: 'TRACKER_ENDED', amountPkr: 123 });
    });
    await at('safepay: unpaid / unknown states are not paid', async () => {
      mock({ state: 'TRACKER_STARTED' });
      assert.deepStrictEqual(await SP.fetchPayment('t'), { paid: false, state: 'TRACKER_STARTED', amountPkr: null });
      mock({});
      assert.deepStrictEqual(await SP.fetchPayment('t'), { paid: false, state: 'UNKNOWN', amountPkr: null });
    });
  }
  // ---- 19 Dec 2026: CNIC half-auto verification (src/cnicVerify.js) ----
  {
    const CV = require('../src/cnicVerify');
    const NOW = Date.parse('2026-12-19T04:00:00Z'); // 09:00 PKT
    t('cnic: dates DD.MM.YYYY -> ISO, impossible dates refused', () => {
      assert.strictEqual(CV.normDate('15.06.2030'), '2030-06-15');
      assert.strictEqual(CV.normDate('5-6-2030'), '2030-06-05');
      assert.strictEqual(CV.normDate('31.02.2030'), '');
      assert.strictEqual(CV.normDate('2030-06-15'), '');
      assert.strictEqual(CV.showDate('2030-06-15'), '15.06.2030');
    });
    t('cnic: expired from the day after expiry (Pakistan time), age in full years', () => {
      assert.ok(!CV.isExpired('2026-12-19', NOW), 'valid on its expiry day');
      assert.ok(CV.isExpired('2026-12-18', NOW));
      assert.ok(CV.isExpired('2026-12-18', Date.parse('2026-12-18T19:30:00Z')), '00:30 PKT 19 Dec = next day already');
      assert.strictEqual(CV.ageYears('2008-12-20', NOW), 17);
      assert.strictEqual(CV.ageYears('2008-12-19', NOW), 18);
    });
    t('cnic: number found in OCR text (dashes, spaces, letter/digit mix-ups)', () => {
      assert.strictEqual(CV.findCnic('Identity Number\n71501-2345678-1 <'), '7150123456781');
      assert.strictEqual(CV.findCnic('No 71501 - 2345678 - 1'), '7150123456781');
      assert.strictEqual(CV.findCnic('7I5O1-2345G78-1'), '7150123456781');
      assert.strictEqual(CV.findCnic('7150123456781'), '7150123456781');
      assert.strictEqual(CV.findCnic('no number here 12-34'), '');
      assert.ok(CV.cnicLooksValid('7150123456781') && !CV.cnicLooksValid('9150123456781'));
    });
    t('cnic: parse front text (labels on their own lines)', () => {
      const r = CV.parseCnicText('PAKISTAN National Identity Card\nName\nKarim Baig\nFather Name\nMuhammad Ali =\nGender M Country of Stay Pakistan\nIdentity Number\n71501-2345678-1\nDate of Birth\n12.03.1999\nDate of Issue\n15.06.2020\nDate of Expiry\n15.06.2030');
      assert.deepStrictEqual(r, { cnic: '7150123456781', name: 'Karim Baig', fatherName: 'Muhammad Ali', dob: '1999-03-12', issue: '2020-06-15', expiry: '2030-06-15', lifetime: false });
    });
    t('cnic: parse without labels uses date order; lifetime cards', () => {
      const r = CV.parseCnicText('35202-1234567-1\n01.01.1990  02.02.2015  02.02.2025');
      assert.strictEqual(r.dob, '1990-01-01'); assert.strictEqual(r.issue, '2015-02-02'); assert.strictEqual(r.expiry, '2025-02-02');
      const l = CV.parseCnicText('Name\nGhulam Hussain\nDate of Birth 01.01.1950\nDate of Expiry\nLifetime');
      assert.ok(l.lifetime); assert.strictEqual(l.expiry, ''); assert.strictEqual(l.name, 'Ghulam Hussain');
    });
    t('cnic: name similarity ignores order / case / Muhammad spelling, tolerates OCR typos', () => {
      assert.ok(CV.nameSimilarity('Karim Baig', 'KARIM  BAIG') === 1);
      assert.ok(CV.nameSimilarity('Karim Baig', 'Karlm Baig') >= 0.8);
      assert.ok(CV.nameSimilarity('Muhammad Ali', 'Mohammad Ali') === 1);
      assert.ok(CV.nameSimilarity('Baig Karim', 'Karim Baig') === 1);
      assert.ok(CV.nameSimilarity('Karim Baig', 'Sajid Hussain') < 0.6);
    });
    t('cnic: face distance -> % and verdict', () => {
      assert.strictEqual(CV.facePct(0.3), 100); assert.strictEqual(CV.facePct(0.8), 0);
      assert.strictEqual(CV.faceVerdict(CV.facePct(0.39)), 'match');
      assert.strictEqual(CV.faceVerdict(CV.facePct(0.58)), 'unsure');
      assert.strictEqual(CV.faceVerdict(CV.facePct(0.7)), 'no_match');
      assert.strictEqual(CV.faceVerdict(null), 'unknown');
    });
    t('cnic: checks all pass -> looks_good 100', () => {
      const ocr = { cnic: '7150123456781', name: 'Karlm Baig', dob: '1999-03-12', expiry: '2030-06-15' };
      const r = CV.buildChecks({ entered: { fullName: 'Karim Baig', cnic: '7150123456781', expiry: '2030-06-15' }, ocr, face: { pct: 83 }, now: NOW });
      assert.strictEqual(r.verdict, 'looks_good'); assert.strictEqual(r.score, 100);
      assert.ok(r.checks.find(c => c.key === 'age').label === 'Age 27');
    });
    t('cnic: expired / duplicate / wrong number / other face -> problem', () => {
      const ocr = { cnic: '7150123456789', name: 'Sajid Hussain', expiry: '2025-06-15' };
      const r = CV.buildChecks({ entered: { fullName: 'Karim Baig', cnic: '7150123456781' }, ocr, face: { pct: 0 }, duplicateOf: 'X · 0300', ocrDuplicateOf: 'Y · 0301', now: NOW });
      const st = Object.fromEntries(r.checks.map(c => [c.key, c.status]));
      assert.strictEqual(r.verdict, 'problem');
      assert.deepStrictEqual([st.expiry, st.duplicate, st.ocrDuplicate, st.cnicMatch, st.nameMatch, st.face], ['fail', 'fail', 'fail', 'warn', 'fail', 'fail']);
      assert.ok(r.score < 30);
    });
    t('cnic: nothing readable -> check (warnings), never a failure', () => {
      const r = CV.buildChecks({ entered: { fullName: 'Test Captain', cnic: '3520212345671' }, ocr: null, face: { error: 'photo is not a JPEG' }, now: NOW });
      assert.strictEqual(r.verdict, 'check');
      assert.ok(r.checks.every(c => c.status !== 'fail'));
    });
    t('cnic: hard blocks = confirmed expired date or under 18 (lifetime never expires)', () => {
      assert.match(CV.blockReason({ expiry: '2025-06-15' }, NOW), /expired on 15\.06\.2025/);
      assert.strictEqual(CV.blockReason({ expiry: '2025-06-15', lifetime: true }, NOW), '');
      assert.match(CV.blockReason({ dob: '2010-01-01' }, NOW), /18/);
      assert.strictEqual(CV.blockReason({ expiry: '2030-06-15', dob: '1999-03-12' }, NOW), '');
      assert.match(CV.blockReason({ expiry: '2025-06-15' }, NOW, true), /Ask the driver/);
    });
    // Real engine on synthetic fixtures (bundled OCR model + face models, no network).
    const fx = f => require('fs').readFileSync(require('path').join(__dirname, 'fixtures', 'cnic', f));
    await at('cnic engine: OCR reads number, name, dates from a CNIC photo', async () => {
      const r = await CV.ocrCnic(fx('cnic-front.jpg'));
      assert.strictEqual(r.cnic, '7150123456781'); assert.strictEqual(r.expiry, '2030-06-15'); assert.strictEqual(r.dob, '1999-03-12');
      assert.ok(CV.nameSimilarity(r.name, 'Karim Baig') >= 0.8, r.name);
    });
    await at('cnic engine: OCR spots an expired card', async () => {
      const r = await CV.ocrCnic(fx('cnic-front-expired.jpg'));
      assert.strictEqual(r.expiry, '2025-06-15'); assert.ok(CV.isExpired(r.expiry, NOW));
    });
    await at('cnic engine: unreadable photo is refused, not crashed', async () => {
      await assert.rejects(CV.ocrCnic(Buffer.alloc(100)), /not a readable photo/);
      const fakeJ = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(150 * 1024, 7), Buffer.from([0xff, 0xd9])]);
      await assert.rejects(CV.ocrCnic(fakeJ), /not a readable photo/);
    });
    await at('cnic engine: a broken PNG crashes the OCR engine inside, the server survives and OCR works again', async () => {
      const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(5000, 3)]);
      await assert.rejects(CV.ocrCnic(png), /OCR failed/);
      const r = await CV.ocrCnic(fx('cnic-front.jpg'));
      assert.strictEqual(r.cnic, '7150123456781');
    });
    await at('cnic engine: selfie of the same person matches the CNIC photo, another person does not', async () => {
      const same = await CV.compareFaces(fx('selfie-same.jpg'), fx('cnic-front.jpg'));
      const other = await CV.compareFaces(fx('selfie-other.jpg'), fx('cnic-front.jpg'));
      assert.strictEqual(same.verdict, 'match', JSON.stringify(same));
      assert.strictEqual(other.verdict, 'no_match', JSON.stringify(other));
    });
    await at('cnic engine: broken photo gives an error result, never throws', async () => {
      const r = await CV.compareFaces(Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]), fx('cnic-front.jpg'));
      assert.ok(r.error && r.pct === undefined);
    });
  }
  { // 23 Dec 2026 "Add a stop" (src/stops.js): pure helpers
    const ST = require('../src/stops'), FR = require('../src/fare');
    const pk = { lat: 35.2975, lng: 75.6335 }, dr = { lat: 35.3355, lng: 75.5361 }, mid = { name: 'Bazaar', lat: 35.2950, lng: 75.6300 }, mid2 = { name: 'Two', lat: 35.31, lng: 75.6 };
    t('stops: defaults are 2 stops, Rs 30 each', () => { assert.deepStrictEqual({ ...ST.DEFAULTS }, { enabled: true, maxStops: 2, stopFee: 30 }); });
    t('stops: admin validation', () => {
      assert.deepStrictEqual(ST.validate({ stopFee: 50 }), { enabled: true, maxStops: 2, stopFee: 50 });
      assert.strictEqual(ST.validate({ enabled: false }).enabled, false);
      assert.throws(() => ST.validate({ maxStops: 3 }), /1 or 2/);
      assert.throws(() => ST.validate({ maxStops: 0 }));
      assert.throws(() => ST.validate({ stopFee: -1 }), /Rs 500/);
      assert.throws(() => ST.validate({ stopFee: 501 }));
      assert.throws(() => ST.validate({ stopFee: 'x' }));
      assert.strictEqual(ST.validate({ stopFee: 0 }).stopFee, 0);
    });
    t('stops: X-SR-Features stops detection', () => {
      assert.ok(ST.wants({ headers: { 'x-sr-features': 'chat,places,stops' } }));
      assert.ok(!ST.wants({ headers: { 'x-sr-features': 'chat,places' } }));
      assert.ok(!ST.wants({ headers: { 'x-sr-features': 'stopsx' } }));
      assert.ok(!ST.wants({ headers: {} }));
    });
    t('stops: checkStops accepts 0, 1, 2 stops and cleans them', () => {
      assert.deepStrictEqual(ST.checkStops(undefined, pk, dr), { stops: [] });
      assert.deepStrictEqual(ST.checkStops([], pk, dr), { stops: [] });
      const one = ST.checkStops([{ ...mid, junk: 1 }], pk, dr);
      assert.deepStrictEqual(one.stops, [{ name: 'Bazaar', lat: mid.lat, lng: mid.lng }]);
      assert.strictEqual(ST.checkStops([mid, mid2], pk, dr).stops.length, 2);
    });
    t('stops: checkStops refuses too many, bad, or overlapping stops', () => {
      assert.ok(ST.checkStops([mid, mid2, mid], pk, dr).error);
      assert.ok(ST.checkStops([mid, mid2], pk, dr, { ...ST.DEFAULTS, maxStops: 1 }).error);
      assert.ok(ST.checkStops('x', pk, dr).error);
      assert.ok(ST.checkStops([{ lat: 'a', lng: 1 }], pk, dr).error);
      assert.ok(ST.checkStops([{ lat: 95, lng: 1 }], pk, dr).error);
      assert.ok(ST.checkStops([{ ...pk }], pk, dr).error, 'on top of the pickup');
      assert.ok(ST.checkStops([{ ...dr }], pk, dr).error, 'on top of the drop');
      assert.ok(ST.checkStops([mid], pk, dr, { ...ST.DEFAULTS, enabled: false }).error);
    });
    t('stops: fee is per stop and never negative', () => {
      assert.strictEqual(ST.feeFor(0), 0); assert.strictEqual(ST.feeFor(1), 30); assert.strictEqual(ST.feeFor(2), 60);
      assert.strictEqual(ST.feeFor(2, { stopFee: 0 }), 0); assert.strictEqual(ST.feeFor(-3), 0);
    });
    t('stops: trip path order is pickup, stops, drop', () => { assert.deepStrictEqual(ST.path(pk, [mid, mid2], dr), [pk, mid, mid2, dr]); assert.strictEqual(ST.path(pk, undefined, dr).length, 2); });
    await at('stops: route estimate through stops is longer than direct (offline fallback)', async () => {
      const realF = global.fetch; global.fetch = async () => { throw new Error('offline'); };
      try {
        const direct = await FR.routeInfo(pk, dr), via = await FR.routeInfo(pk, dr, [mid, mid2]);
        assert.ok(via.km > direct.km && via.source === 'estimate', JSON.stringify({ direct, via }));
      } finally { global.fetch = realF; }
    });
    await at('stops: OSRM request carries every waypoint in order', async () => {
      const realF = global.fetch; let url = '';
      global.fetch = async u => { url = String(u); return { json: async () => ({ code: 'Ok', routes: [{ distance: 12345, duration: 1500 }] }) }; };
      try { const r = await FR.routeInfo(pk, dr, [mid]); assert.strictEqual(r.km, 12.35); assert.strictEqual(r.min, 25); assert.ok(url.includes(`${pk.lng},${pk.lat};${mid.lng},${mid.lat};${dr.lng},${dr.lat}`), url); } finally { global.fetch = realF; }
    });
    t('stops: fare with stops = route fare + stop fee, captain earns all of it', () => {
      const f = FR.fareFor('car', 10, 20), withFee = f + ST.feeFor(2);
      assert.strictEqual(withFee - f, 60);
    });
  }
  { // 24 Dec 2026 "Share trip + safety check-in" (src/share.js): pure helpers
    const SH = require('../src/share'), hv = require('../src/fare').haversineKm;
    const NOW = Date.UTC(2026, 11, 24, 12, 0, 0), M = 60e3;
    t('share: defaults (link +30 min, still 5 min, late +15, quiet 10, no reply 3)', () => { assert.deepStrictEqual({ ...SH.DEFAULTS }, { enabled: true, afterEndMin: 30, checkInEnabled: true, stopMin: 5, overrunMin: 15, snoozeMin: 10, escalateMin: 3 }); });
    t('share: admin edits are validated', () => {
      assert.strictEqual(SH.validate({ stopMin: 8 }).stopMin, 8);
      assert.strictEqual(SH.validate({ enabled: 'false' }).enabled, false);
      assert.throws(() => SH.validate({ stopMin: 1 }), /between 2 and 60/);
      assert.throws(() => SH.validate({ escalateMin: 31 }), /1 and 30/);
      assert.throws(() => SH.validate({ afterEndMin: 'abc' }));
      assert.strictEqual(SH.validate({ stopMin: '' }).stopMin, 5);
    });
    t('share: feature header', () => {
      assert.ok(SH.wants({ headers: { 'x-sr-features': 'chat,stops,share' } }));
      assert.ok(!SH.wants({ headers: { 'x-sr-features': 'chat,stops,sharex,reshare' } }));
      assert.ok(!SH.wants({ headers: {} }));
    });
    t('share: tokens are long, random, URL safe and validated', () => {
      const a = SH.newToken(), b = SH.newToken();
      assert.ok(a !== b && SH.validToken(a) && a.length >= 20);
      assert.ok(!SH.validToken('short') && !SH.validToken('a/b'.repeat(8)) && !SH.validToken(null) && !SH.validToken('x'.repeat(41)));
      assert.strictEqual(SH.shareUrl('https://x.app/', 'abc'), 'https://x.app/t/abc');
    });
    t('share: only the first name is public', () => { assert.strictEqual(SH.firstName('Aqeel Ahmed Khan'), 'Aqeel'); assert.strictEqual(SH.firstName(''), 'Rider'); assert.strictEqual(SH.firstName('  Zara '), 'Zara'); });
    t('share: link is open while the trip runs, 30 min after it, never when stopped', () => {
      const live = { status: 'ontrip', share: { token: 't' } };
      assert.ok(SH.linkOpen(live, SH.DEFAULTS, NOW));
      assert.ok(!SH.linkOpen({ status: 'ontrip' }, SH.DEFAULTS, NOW), 'no token');
      assert.ok(!SH.linkOpen({ ...live, share: { token: 't', revokedAt: new Date(NOW) } }, SH.DEFAULTS, NOW), 'revoked');
      const done = m => ({ status: 'completed', share: { token: 't' }, times: { completed: new Date(NOW - m * M) } });
      assert.ok(SH.linkOpen(done(29), SH.DEFAULTS, NOW)); assert.ok(!SH.linkOpen(done(31), SH.DEFAULTS, NOW));
      assert.ok(!SH.linkOpen(done(1), { ...SH.DEFAULTS, afterEndMin: 0 }, NOW + 2 * M));
      assert.ok(SH.linkOpen({ status: 'cancelled', share: { token: 't' }, times: { cancelled: new Date(NOW - 5 * M) } }, SH.DEFAULTS, NOW));
    });
    t('share: standing-still tracker (150 m moves reset it, stale GPS says nothing)', () => {
      const here = { lat: 35.29, lng: 75.62 }, near = { lat: 35.2905, lng: 75.62 }, far = { lat: 35.2950, lng: 75.62 };
      let tr = SH.trackAnchor(null, here, new Date(NOW), NOW, hv);
      assert.ok(tr.changed && tr.stoppedMin === 0 && tr.anchor.lat === here.lat);
      const anchor = { ...here, at: new Date(NOW - 7 * M) };
      tr = SH.trackAnchor(anchor, near, new Date(NOW - 10e3), NOW, hv);
      assert.ok(!tr.changed && tr.stoppedMin === 7, 'GPS jitter (55 m) keeps counting');
      tr = SH.trackAnchor(anchor, far, new Date(NOW - 10e3), NOW, hv);
      assert.ok(tr.changed && tr.stoppedMin === 0, 'moved 550 m = reset');
      tr = SH.trackAnchor(anchor, here, new Date(NOW - 10 * M), NOW, hv);
      assert.ok(!tr.changed && tr.stoppedMin === 0 && tr.stale, 'old position: no verdict');
      tr = SH.trackAnchor(anchor, null, null, NOW, hv); assert.ok(!tr.changed && tr.stoppedMin === 0);
    });
    t('share: check-in reasons (stopped, overrun, snooze, off, not on trip)', () => {
      const ride = (o = {}) => ({ status: 'ontrip', durationMin: 10, times: { ontrip: new Date(NOW - 5 * M) }, checkIn: {}, ...o });
      assert.strictEqual(SH.checkInReason(ride(), 0, SH.DEFAULTS, NOW), null);
      assert.strictEqual(SH.checkInReason(ride(), 5, SH.DEFAULTS, NOW), 'stopped');
      assert.strictEqual(SH.checkInReason(ride(), 4, SH.DEFAULTS, NOW), null);
      assert.strictEqual(SH.checkInReason(ride({ times: { ontrip: new Date(NOW - 26 * M) } }), 0, SH.DEFAULTS, NOW), 'overrun', '10 min trip: late after 25');
      assert.strictEqual(SH.checkInReason(ride({ times: { ontrip: new Date(NOW - 24 * M) } }), 0, SH.DEFAULTS, NOW), null);
      assert.strictEqual(SH.checkInReason(ride({ durationMin: 60, times: { ontrip: new Date(NOW - 80 * M) } }), 0, SH.DEFAULTS, NOW), null, '60 min trip: late only after 90');
      assert.strictEqual(SH.checkInReason(ride({ durationMin: 60, times: { ontrip: new Date(NOW - 91 * M) } }), 0, SH.DEFAULTS, NOW), 'overrun');
      assert.strictEqual(SH.checkInReason(ride({ checkIn: { snoozeUntil: new Date(NOW + M) } }), 9, SH.DEFAULTS, NOW), null, 'snoozed');
      assert.strictEqual(SH.checkInReason(ride({ checkIn: { snoozeUntil: new Date(NOW - M) } }), 9, SH.DEFAULTS, NOW), 'stopped');
      assert.strictEqual(SH.checkInReason(ride({ status: 'arriving' }), 9, SH.DEFAULTS, NOW), null, 'only on the trip');
      assert.strictEqual(SH.checkInReason(ride(), 9, { ...SH.DEFAULTS, checkInEnabled: false }, NOW), null);
      assert.strictEqual(SH.checkInReason(ride(), 9, { ...SH.DEFAULTS, enabled: false }, NOW), null);
    });
    t('share: no-reply becomes an alert after escalateMin, once', () => {
      const ci = m => ({ pending: true, askedAt: new Date(NOW - m * M) });
      assert.ok(!SH.overdue(ci(2), SH.DEFAULTS, NOW)); assert.ok(SH.overdue(ci(3), SH.DEFAULTS, NOW));
      assert.ok(!SH.overdue({ ...ci(9), escalatedAt: new Date(NOW) }, SH.DEFAULTS, NOW));
      assert.ok(!SH.overdue({ ...ci(9), pending: false }, SH.DEFAULTS, NOW)); assert.ok(!SH.overdue(null, SH.DEFAULTS, NOW));
    });
  }
  global.fetch = realFetch;
  console.log(fails ? `\n${fails}/${n} UNIT FAILED` : `\nALL ${n} UNIT PASSED`);
  process.exit(fails ? 1 : 0);
})();
