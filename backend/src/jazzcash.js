// JazzCash online payments (riders pay their fare to SkarduRide). OFF unless JAZZCASH_ENABLED=true and all keys are set.
//   JAZZCASH_ENABLED=true             turn it on (hidden in the app otherwise)
//   JAZZCASH_ENV=sandbox|production   default sandbox
//   JAZZCASH_MERCHANT_ID              from the JazzCash merchant portal
//   JAZZCASH_PASSWORD                 merchant password (server only)
//   JAZZCASH_INTEGRITY_SALT           integrity salt / shared secret for pp_SecureHash (server only)
//   JAZZCASH_CHECKOUT_TXN_TYPE        optional pp_TxnType for the hosted page ('' = customer chooses, or MWALLET / MIGS)
//   JAZZCASH_API_BASE                 optional override of the gateway host (tests point it at a local mock)
// Keys live only in Vercel env vars, never in code, logs or API responses.
//
// Two ways to pay, both from the official Payment Gateway Integration Guide v4.2 + sandbox API reference:
//   1. Hosted checkout ("Page Redirection", v1.1): our server renders an auto-submitting HTML form that POSTs to
//      {base}/CustomerPortal/transactionmanagement/merchantform/ ; JazzCash POSTs the result back to pp_ReturnURL.
//   2. Mobile wallet REST v2.0: POST {base}/ApplicationAPI/API/2.0/Purchase/DoMWalletTransaction with the payer's
//      JazzCash number + last 6 CNIC digits; the payer approves on their phone (code 157 = pending, 000 = paid).
// pp_SecureHash (guide section 14.2): every field whose name starts with "pp" and is non-empty, sorted by name
// (ASCII), values joined with '&', integrity salt prepended ("salt&v1&v2..."), HMAC-SHA256 keyed with the salt, hex.
const crypto = require('crypto');

const HOSTS = { sandbox: 'https://sandbox.jazzcash.com.pk', production: 'https://payments.jazzcash.com.pk' };
const env = () => (process.env.JAZZCASH_ENV === 'production' ? 'production' : 'sandbox');
const base = () => (process.env.JAZZCASH_API_BASE || HOSTS[env()]).replace(/\/$/, '');
const cfg = () => ({
  merchantId: process.env.JAZZCASH_MERCHANT_ID || '',
  password: process.env.JAZZCASH_PASSWORD || '',
  salt: process.env.JAZZCASH_INTEGRITY_SALT || '',
});
const enabled = () => { const c = cfg(); return process.env.JAZZCASH_ENABLED === 'true' && !!c.merchantId && !!c.password && !!c.salt; };

const URLS = {
  checkout: () => `${base()}/CustomerPortal/transactionmanagement/merchantform/`,
  wallet: () => `${base()}/ApplicationAPI/API/2.0/Purchase/DoMWalletTransaction`,
  inquiry: () => `${base()}/ApplicationAPI/API/PaymentInquiry/Inquire`,
};

// Response codes (guide Appendix I). 000 success; 121 = marked confirmed by merchant (also success);
// 124 = voucher placed, waiting for cash at a shop; 157 = pending (wallet approval / card 3DS).
const PAID = ['000', '121'];
const PENDING = ['124', '157'];
const outcome = code => (PAID.includes(code) ? 'paid' : PENDING.includes(code) ? 'pending' : 'failed');

/** The exact string that gets HMAC'd: salt&v1&v2... over non-empty pp* fields sorted by name. */
function hashString(fields, salt) {
  const keys = Object.keys(fields)
    .filter(k => /^pp/i.test(k) && k !== 'pp_SecureHash' && fields[k] !== undefined && fields[k] !== null && String(fields[k]) !== '')
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)); // plain ASCII order, shorter prefix first
  return [salt, ...keys.map(k => String(fields[k]))].join('&');
}
function secureHash(fields, salt = cfg().salt) {
  return crypto.createHmac('sha256', Buffer.from(salt, 'utf8')).update(Buffer.from(hashString(fields, salt), 'utf8')).digest('hex').toUpperCase();
}
/** True when a response/callback carries a pp_SecureHash that matches its own fields. */
function verify(fields, salt = cfg().salt) {
  const got = String((fields && fields.pp_SecureHash) || '').toUpperCase();
  if (!got || !salt) return false;
  const want = secureHash(fields, salt);
  const a = Buffer.from(want), b = Buffer.from(got);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** yyyyMMddHHmmss in Pakistan time (JazzCash expects local PKT). */
function pkStamp(d = new Date()) {
  const p = new Date(d.getTime() + 5 * 3600e3);
  const z = n => String(n).padStart(2, '0');
  return `${p.getUTCFullYear()}${z(p.getUTCMonth() + 1)}${z(p.getUTCDate())}${z(p.getUTCHours())}${z(p.getUTCMinutes())}${z(p.getUTCSeconds())}`;
}
/** Unique reference, max 20 chars: 'SR' + yyyyMMddHHmmss + 4 random digits. */
const newTxnRef = (d = new Date()) => 'SR' + pkStamp(d) + String(crypto.randomInt(0, 10000)).padStart(4, '0');
// pp_Description must not contain < > * = % / : ' " { } |
const cleanText = s => String(s || '').replace(/[<>*=%/:'"{}|\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);

function common({ txnRef, amountPkr, billRef, description, now = new Date(), expiresMin = 60 }) {
  const c = cfg();
  return {
    pp_Language: 'EN',
    pp_MerchantID: c.merchantId,
    pp_SubMerchantID: '',
    pp_Password: c.password,
    pp_TxnRefNo: txnRef,
    pp_Amount: String(Math.round(amountPkr * 100)), // paisa, no decimals
    pp_TxnCurrency: 'PKR',
    pp_TxnDateTime: pkStamp(now),
    pp_BillReference: String(billRef || txnRef).replace(/[^A-Za-z0-9]/g, '').slice(0, 20) || txnRef,
    pp_Description: cleanText(description) || 'SkarduRide ride fare',
    pp_TxnExpiryDateTime: pkStamp(new Date(now.getTime() + expiresMin * 60e3)),
  };
}

/** Hosted checkout form: { action, fields } to auto-POST from a page on our own domain. */
function checkoutForm({ txnRef, amountPkr, billRef, description, returnUrl, now }) {
  const fields = {
    pp_Version: '1.1',
    pp_TxnType: process.env.JAZZCASH_CHECKOUT_TXN_TYPE || '',
    ...common({ txnRef, amountPkr, billRef, description, now }),
    pp_BankID: '',
    pp_ProductID: '',
    pp_ReturnURL: returnUrl,
    ppmpf_1: '', ppmpf_2: '', ppmpf_3: '', ppmpf_4: '', ppmpf_5: '',
  };
  fields.pp_SecureHash = secureHash(fields);
  return { action: URLS.checkout(), fields };
}

async function postJson(url, body, timeoutMs = 45000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => null);
    if (!j) throw Object.assign(new Error('JazzCash: HTTP ' + r.status), { status: 502 });
    return j;
  } catch (e) {
    if (e.status) throw e;
    throw Object.assign(new Error(e.name === 'AbortError' ? 'JazzCash did not answer in time' : 'JazzCash is not reachable'), { status: 502 });
  } finally { clearTimeout(timer); }
}

/** Mobile wallet REST v2.0. Returns { status: paid|pending|failed, code, message, verified }. */
async function walletPay({ txnRef, amountPkr, billRef, description, mobile, cnicLast6, now }) {
  const body = {
    ...common({ txnRef, amountPkr, billRef, description, now }),
    pp_MobileNumber: mobile,
    pp_CNIC: cnicLast6,
    pp_DiscountedAmount: '',
    ppmpf_1: '', ppmpf_2: '', ppmpf_3: '', ppmpf_4: '', ppmpf_5: '',
  };
  body.pp_SecureHash = secureHash(body);
  const j = await postJson(URLS.wallet(), body);
  return readResult(j);
}

/** Status inquiry (REST). Confirm field names against the merchant portal docs at go-live. */
async function inquire(txnRef) {
  const c = cfg();
  const body = { pp_TxnRefNo: txnRef, pp_MerchantID: c.merchantId, pp_Password: c.password, pp_Version: '1.1' };
  body.pp_SecureHash = secureHash(body);
  const j = await postJson(URLS.inquiry(), body, 20000);
  // The inquiry itself answers with pp_ResponseCode; the payment's own result is in pp_PaymentResponseCode / pp_Status.
  const payCode = String(j.pp_PaymentResponseCode || '');
  const st = String(j.pp_Status || j.status || '').toLowerCase();
  const verified = j.pp_SecureHash ? verify(j) : null;
  let status = payCode ? outcome(payCode) : st === 'completed' ? 'paid' : st === 'pending' ? 'pending' : String(j.pp_ResponseCode) === '000' ? 'pending' : 'failed';
  if (verified === false) status = 'pending'; // never trust an unsigned/forged "paid"
  return { status, code: payCode || String(j.pp_ResponseCode || ''), message: String(j.pp_PaymentResponseMessage || j.pp_ResponseMessage || ''), verified };
}

/** Reads a callback / API result. A "paid" result is only accepted when its hash verifies. */
function readResult(fields) {
  const code = String((fields && fields.pp_ResponseCode) || '');
  const verified = verify(fields);
  let status = outcome(code);
  if (status === 'paid' && !verified) status = 'pending';
  return { status, code, message: String((fields && fields.pp_ResponseMessage) || '').trim(), verified, txnRef: fields && fields.pp_TxnRefNo, amountPaisa: fields && fields.pp_Amount, merchantId: fields && fields.pp_MerchantID };
}

/** HTML page that auto-submits the hosted checkout form (served from our domain, never cached). */
function checkoutPage({ action, fields }) {
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inputs = Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
  return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>JazzCash</title>
<body style="font-family:system-ui,sans-serif;text-align:center;padding:48px 20px;color:#14211d">
<p style="font-size:18px">Opening JazzCash…</p><form id="f" method="post" action="${esc(action)}">${inputs}
<noscript><button type="submit">Continue to JazzCash</button></noscript></form>
<script>document.getElementById('f').submit()</script></body>`;
}

module.exports = { enabled, env, URLS, hashString, secureHash, verify, pkStamp, newTxnRef, cleanText, checkoutForm, walletPay, inquire, readResult, checkoutPage, outcome };
