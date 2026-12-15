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

console.log(fails ? `\n${fails}/${n} UNIT FAILED` : `\nALL ${n} UNIT PASSED`);
process.exit(fails ? 1 : 0);
