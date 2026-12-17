// Shared money rules for SkarduRide (pure functions, no database), used by commission.js, earnings.js and the tests.
//
//  cash ride          captain collects the whole fare  -> captain OWES SkarduRide the commission
//  online-paid ride   rider paid SkarduRide (Easypaisa TID approved / JazzCash / Safepay)
//                     -> SkarduRide keeps the commission automatically, and OWES the captain fare - commission
// A completed ride whose online payment never arrived counts as cash (the captain collected it in person).
// manual = rider transferred to SkarduRide's bank / Raast / wallet account and an admin verified the TID (2026-12-16).
const ONLINE_METHODS = ['easypaisa', 'jazzcash', 'safepay', 'manual'];
const isOnlinePaid = r => !!(r && r.payment && r.payment.status === 'paid' && ONLINE_METHODS.includes(r.payment.method));
// Same test inside a MongoDB aggregation.
const onlinePaidExpr = { $and: [{ $eq: ['$payment.status', 'paid'] }, { $in: [{ $ifNull: ['$payment.method', 'cash'] }, ONLINE_METHODS] }] };
const completedAt = r => new Date((r.times && r.times.completed) || r.createdAt);

/**
 * First-in-first-out: captain payments cover their oldest cash-ride commission first.
 * rides: cash rides of ONE captain; payments: their counted payments ({ amount, method, at }).
 * Returns Map(rideId -> { covered, due, byMethod }) and leftover credit.
 */
function allocate(rides, payments) {
  const rs = [...rides].sort((a, b) => completedAt(a) - completedAt(b));
  const ps = [...payments].sort((a, b) => new Date(a.at || 0) - new Date(b.at || 0)).map(p => ({ left: p.amount || 0, method: p.method }));
  const out = new Map();
  let i = 0;
  for (const r of rs) {
    const c = r.commission || 0;
    const row = { covered: 0, due: c, byMethod: {} };
    let need = c;
    while (need > 0 && i < ps.length) {
      const take = Math.min(need, ps[i].left);
      if (take > 0) { row.byMethod[ps[i].method] = (row.byMethod[ps[i].method] || 0) + take; row.covered += take; need -= take; ps[i].left -= take; }
      if (ps[i].left <= 0) i++;
    }
    row.due = c - row.covered;
    out.set(String(r._id), row);
  }
  const credit = ps.slice(i).reduce((s, p) => s + p.left, 0);
  return { rows: out, credit };
}

const DAY = 864e5;
/**
 * Overdue rule: a captain is blocked from new rides when the commission they still have to pay
 * (owed - payments under review - share SkarduRide owes them) reaches maxPkr, or when their oldest unpaid
 * commission is maxDays old. 0 turns a limit off. A warning shows from 75% of the amount / 2 days before.
 */
function overdueStatus({ payable = 0, shareDue = 0, oldestDueAt = null }, { maxPkr = 2000, maxDays = 7 } = {}, now = Date.now()) {
  const net = Math.max(0, Math.round(payable - shareDue));
  const oldestDays = net > 0 && oldestDueAt ? Math.floor((now - new Date(oldestDueAt).getTime()) / DAY) : 0;
  const overAmount = maxPkr > 0 && net > 0 && net >= maxPkr;
  const overDays = maxDays > 0 && net > 0 && oldestDays >= maxDays;
  const blocked = overAmount || overDays;
  const warn = !blocked && net > 0 && ((maxPkr > 0 && net >= maxPkr * 0.75) || (maxDays > 0 && oldestDays >= Math.max(1, maxDays - 2)));
  return {
    blocked, warn, owed: net, limitPkr: maxPkr, maxDays, oldestDays,
    daysLeft: maxDays > 0 && net > 0 ? Math.max(0, maxDays - oldestDays) : null,
    leftPkr: maxPkr > 0 ? Math.max(0, maxPkr - net) : null,
    reason: overAmount ? 'amount' : overDays ? 'days' : null,
  };
}

// ---- Pakistan-time periods (UTC+5, no DST) ----
const PK = 5 * 3600e3;
const pkParts = t => { const d = new Date(t + PK); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), wd: d.getUTCDay() }; };
const pkMidnight = (y, m, d) => new Date(Date.UTC(y, m, d) - PK);
/** today = since midnight PKT; week = since Monday PKT; month = since the 1st PKT; all = everything. */
function periodRange(period, now = Date.now()) {
  const p = pkParts(now);
  if (period === 'today') return { period, from: pkMidnight(p.y, p.m, p.d), to: new Date(now) };
  if (period === 'week') return { period, from: pkMidnight(p.y, p.m, p.d - ((p.wd + 6) % 7)), to: new Date(now) };
  if (period === 'month') return { period, from: pkMidnight(p.y, p.m, 1), to: new Date(now) };
  return { period: 'all', from: null, to: new Date(now) };
}
const pkDayKey = t => { const p = pkParts(new Date(t).getTime()); return `${p.y}-${String(p.m + 1).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; };
const pkMonthKey = t => pkDayKey(t).slice(0, 7);
function lastDays(n, now = Date.now()) { const p = pkParts(now); return Array.from({ length: n }, (_, i) => pkDayKey(pkMidnight(p.y, p.m, p.d - (n - 1 - i)))); }
function lastMonths(n, now = Date.now()) { const p = pkParts(now); return Array.from({ length: n }, (_, i) => pkMonthKey(pkMidnight(p.y, p.m - (n - 1 - i), 1))); }

/** RFC 4180 CSV; cells that could start a spreadsheet formula are prefixed with ' (CSV injection guard). */
function toCsv(rows, columns) {
  const cell = v => {
    let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [columns.map(c => cell(c.label)).join(','), ...rows.map(r => columns.map(c => cell(typeof c.get === 'function' ? c.get(r) : r[c.key])).join(','))].join('\r\n') + '\r\n';
}

module.exports = { ONLINE_METHODS, isOnlinePaid, onlinePaidExpr, completedAt, allocate, overdueStatus, periodRange, pkDayKey, pkMonthKey, lastDays, lastMonths, toCsv };
