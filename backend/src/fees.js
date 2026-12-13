// Driver monthly fee (manual): drivers pay by Easypaisa/JazzCash/cash and an admin marks the month paid.
// No payment gateway; nothing here blocks a driver from going online.
const Setting = require('./models/Setting');

const FEE_KEY = 'driverFee';
const GRACE_DAYS = 7; // after paidUntil passes: "due" for 7 days, then "overdue"
const METHODS = ['easypaisa', 'jazzcash', 'cash', 'bank', 'other'];
const PK_OFFSET = 5 * 3600e3; // Pakistan time, no DST
const DEFAULTS = {
  monthlyFeePkr: 1000,
  accountName: '',
  accountNumber: '',
  instructions: 'Pay the monthly fee to the SkarduRide Easypaisa account (scan the merchant QR or send to the number above). Then send the transaction ID (TID) and your registered phone number to the admin. Your fee is marked paid after we check it.',
};

async function getFeeSettings() {
  const s = await Setting.findOne({ key: FEE_KEY }).lean();
  return { ...DEFAULTS, ...((s && s.value) || {}), updatedAt: s ? s.updatedAt : undefined };
}
async function saveFeeSettings(body) {
  const cur = await getFeeSettings();
  const next = { monthlyFeePkr: cur.monthlyFeePkr, accountName: cur.accountName, accountNumber: cur.accountNumber, instructions: cur.instructions };
  if (body.monthlyFeePkr !== undefined) {
    const n = Math.round(Number(body.monthlyFeePkr));
    if (!(n >= 0 && n <= 100000)) throw Object.assign(new Error('Monthly fee must be between Rs 0 and Rs 100,000'), { status: 400 });
    next.monthlyFeePkr = n;
  }
  if (typeof body.accountName === 'string') next.accountName = body.accountName.trim().slice(0, 80);
  if (typeof body.accountNumber === 'string') next.accountNumber = body.accountNumber.trim().slice(0, 40);
  if (typeof body.instructions === 'string') next.instructions = body.instructions.trim().slice(0, 1000);
  await Setting.findOneAndUpdate({ key: FEE_KEY }, { $set: { value: next } }, { upsert: true, new: true });
  return getFeeSettings();
}

// Status from paidUntil: paid (still covered), due (never paid, or lapsed < 7 days), overdue (lapsed >= 7 days).
function feeStatus(u, now = Date.now()) {
  const until = u && u.subscription && u.subscription.paidUntil ? new Date(u.subscription.paidUntil).getTime() : null;
  if (until && until > now) return { status: 'paid', paidUntil: new Date(until), daysLeft: Math.ceil((until - now) / 864e5), daysOverdue: 0 };
  if (!until) return { status: 'due', paidUntil: null, daysLeft: 0, daysOverdue: 0, neverPaid: true };
  const over = Math.floor((now - until) / 864e5);
  return { status: over >= GRACE_DAYS ? 'overdue' : 'due', paidUntil: new Date(until), daysLeft: 0, daysOverdue: over };
}

// Start of the given instant's day in Pakistan time, as a UTC Date.
const pkDayStart = t => new Date(Math.floor((t + PK_OFFSET) / 864e5) * 864e5 - PK_OFFSET);
// Add calendar months in Pakistan time (31 Jan + 1 month -> 28/29 Feb).
function addMonthsPk(date, months) {
  const d = new Date(date.getTime() + PK_OFFSET);
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + months, day = d.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const r = new Date(Date.UTC(y, m, Math.min(day, last), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()));
  return new Date(r.getTime() - PK_OFFSET);
}
const monthLabel = date => { const d = new Date(date.getTime() + PK_OFFSET); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
function parsePkDate(s) { // 'YYYY-MM-DD' -> midnight PKT
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]) - PK_OFFSET;
  return Number.isFinite(t) ? new Date(t) : null;
}

const paymentView = (p, admin) => ({
  id: p._id, amount: p.amount, months: p.months, month: p.month, method: p.method, reference: p.reference || '',
  periodStart: p.periodStart, periodEnd: p.periodEnd, paidAt: p.paidAt, createdAt: p.createdAt,
  ...(admin ? { note: p.note || '', markedBy: p.markedBy || 'admin' } : {}),
});

module.exports = { METHODS, GRACE_DAYS, getFeeSettings, saveFeeSettings, feeStatus, pkDayStart, addMonthsPk, monthLabel, parsePkDate, paymentView };
