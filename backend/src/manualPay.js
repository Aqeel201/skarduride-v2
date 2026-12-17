// Gateway-free online payment ("Pay online · manual transfer"), added 2026-12-16 while Safepay live waits on KYC.
// The rider sends the fare to one of SkarduRide's own accounts (bank / Raast, Easypaisa, JazzCash), types the
// transaction ID (TID) and may attach a screenshot. An admin checks the money arrived and approves (ride becomes
// paid online: commission kept, captain's share goes to Payouts exactly like Easypaisa/JazzCash) or rejects.
//
// Receiving details are admin-editable (Setting key 'manualPay', admin panel > Fare Payments > Receiving accounts).
// Nothing is hardcoded in the apps: they read the accounts from GET /api/payments/methods. An empty account is hidden.
// Kill switch: RIDER_MANUAL_PAY_ENABLED=false (env) or the "enabled" toggle in the admin settings.
const Setting = require('./models/Setting');

const KEY = 'manualPay';
const CHANNELS = ['bank', 'easypaisa', 'jazzcash'];
// Seed used until an admin saves the settings once (wallet numbers empty = hidden).
const DEFAULTS = {
  enabled: true,
  bank: { bankName: 'MCB', title: 'Aqeel Ahmed', iban: 'PK02MUCB1643541211004401', raast: '' },
  easypaisa: { title: '', number: '' },
  jazzcash: { title: '', number: '' },
  note: '',
};
const ANDROID_APPS = { easypaisa: 'pk.com.telenor.phoenix', jazzcash: 'com.techlogix.mobilinkcustomer' };

const envOn = () => process.env.RIDER_MANUAL_PAY_ENABLED !== 'false';
const bad = msg => Object.assign(new Error(msg), { status: 400 });
const clean = (s, n = 60) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '');

/** Pakistani IBAN: PK + 2 check digits + 4-letter bank code + 16 digits, ISO 13616 mod-97 = 1. Returns normalised or ''. */
function normIban(v) {
  const s = String(v || '').replace(/[\s-]/g, '').toUpperCase();
  if (!/^PK\d{2}[A-Z]{4}\d{16}$/.test(s)) return '';
  const cd = Number(s.slice(2, 4));
  if (cd < 2 || cd > 98) return ''; // ISO 7064: check digits are 02-98 (99 = 02 + 97 would pass the mod-97 test)
  const digits = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, ch => String(ch.charCodeAt(0) - 55));
  let m = 0;
  for (const d of digits) m = (m * 10 + Number(d)) % 97;
  return m === 1 ? s : '';
}
/** Mobile wallet / Raast mobile alias: 03XXXXXXXXX (accepts +92 / 92 prefixes, spaces, dashes). Returns '' if invalid. */
function normMobile(v) {
  const d = String(v || '').replace(/[^\d]/g, '').replace(/^0092/, '0').replace(/^92(?=3\d{9}$)/, '0');
  return /^03\d{9}$/.test(d) ? d : '';
}
/** Raast ID: a mobile number (Raast alias) or an IBAN. */
const normRaast = v => normMobile(v) || normIban(v);

/** Merge a stored value over the defaults (pure). */
function fromStored(v) {
  v = v || {};
  const b = v.bank || {}, ep = v.easypaisa || {}, jc = v.jazzcash || {};
  const has = (o, k) => o && Object.prototype.hasOwnProperty.call(o, k);
  return {
    enabled: typeof v.enabled === 'boolean' ? v.enabled : DEFAULTS.enabled,
    bank: {
      bankName: has(b, 'bankName') ? b.bankName : DEFAULTS.bank.bankName,
      title: has(b, 'title') ? b.title : DEFAULTS.bank.title,
      iban: has(b, 'iban') ? b.iban : DEFAULTS.bank.iban,
      raast: has(b, 'raast') ? b.raast : DEFAULTS.bank.raast,
    },
    easypaisa: { title: ep.title || '', number: ep.number || '' },
    jazzcash: { title: jc.title || '', number: jc.number || '' },
    note: typeof v.note === 'string' ? v.note : '',
  };
}

/** Validate an admin save over the current settings (pure). Throws 400 errors with a readable message. */
function merge(cur, body) {
  body = body || {};
  const next = JSON.parse(JSON.stringify(cur));
  if (typeof body.enabled === 'boolean') next.enabled = body.enabled;
  if (body.bank && typeof body.bank === 'object') {
    const b = body.bank;
    if (b.bankName !== undefined) next.bank.bankName = clean(b.bankName, 40);
    if (b.title !== undefined) next.bank.title = clean(b.title, 60);
    if (b.iban !== undefined) {
      const raw = String(b.iban || '').trim();
      if (raw && !normIban(raw)) throw bad('IBAN looks wrong. A Pakistani IBAN is 24 characters, e.g. PK36SCBL0000001123456702');
      next.bank.iban = raw ? normIban(raw) : '';
    }
    if (b.raast !== undefined) {
      const raw = String(b.raast || '').trim();
      if (raw && !normRaast(raw)) throw bad('Raast ID must be a mobile number (03XXXXXXXXX) or an IBAN');
      next.bank.raast = raw ? normRaast(raw) : '';
    }
  }
  for (const ch of ['easypaisa', 'jazzcash']) {
    const w = body[ch];
    if (!w || typeof w !== 'object') continue;
    if (w.title !== undefined) next[ch].title = clean(w.title, 60);
    if (w.number !== undefined) {
      const raw = String(w.number || '').trim();
      if (raw && !normMobile(raw)) throw bad(`${ch === 'easypaisa' ? 'Easypaisa' : 'JazzCash'} number must look like 03XXXXXXXXX`);
      next[ch].number = raw ? normMobile(raw) : '';
    }
  }
  if (body.note !== undefined) next.note = clean(body.note, 200);
  if ((next.bank.iban || next.bank.raast) && !next.bank.title) throw bad('Enter the bank account title (name on the account)');
  if (next.easypaisa.number && !next.easypaisa.title) throw bad('Enter the Easypaisa account name');
  if (next.jazzcash.number && !next.jazzcash.title) throw bad('Enter the JazzCash account name');
  return next;
}

/** The receiving accounts riders can use (empty ones hidden). Pure. */
function accounts(s) {
  const out = [];
  if (s.bank.iban || s.bank.raast) out.push({ channel: 'bank', bankName: s.bank.bankName || undefined, title: s.bank.title, iban: s.bank.iban || undefined, raast: s.bank.raast || undefined });
  for (const ch of ['easypaisa', 'jazzcash']) if (s[ch].number) out.push({ channel: ch, title: s[ch].title, number: s[ch].number, androidPackage: ANDROID_APPS[ch] });
  return out;
}

async function getSettings() {
  const row = await Setting.findOne({ key: KEY }).lean();
  return { ...fromStored(row && row.value), updatedAt: row ? row.updatedAt : undefined, envEnabled: envOn() };
}
async function saveSettings(body) {
  const cur = await getSettings();
  const next = merge(fromStored(cur), body);
  await Setting.findOneAndUpdate({ key: KEY }, { $set: { value: next } }, { upsert: true, new: true });
  return getSettings();
}
/** Is manual transfer usable right now? Returns the option for /payments/methods, or null. */
async function option() {
  if (!envOn()) return null;
  const s = await getSettings();
  if (!s.enabled) return null;
  const list = accounts(s);
  return list.length ? { id: 'manual', accounts: list, note: s.note || undefined } : null;
}

/** Apps that can show the manual-transfer option send X-SR-Features: ...,manualpay */
const wants = req => /(^|,)\s*manualpay\s*(,|$)/.test(String((req && req.headers && req.headers['x-sr-features']) || ''));
/** Transaction ID typed by the rider: bank / Raast / wallet references are 6-30 letters, digits or dashes. */
const normTid = v => { const t = String(v || '').replace(/\s+/g, '').toUpperCase(); return /^[A-Z0-9][A-Z0-9-]{4,28}[A-Z0-9]$/.test(t) ? t : ''; };

module.exports = { wants, normTid, KEY, CHANNELS, DEFAULTS, ANDROID_APPS, normIban, normMobile, normRaast, fromStored, merge, accounts, getSettings, saveSettings, option, envOn };
