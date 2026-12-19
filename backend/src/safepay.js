// Safepay card/wallet checkout (Express Checkout, API v3). OFF unless SAFEPAY_ENABLED=true and keys are set.
//   SAFEPAY_ENABLED=true            turn it on (hidden in the app otherwise)
//   SAFEPAY_ENV=sandbox|production  default sandbox; live needs a verified Safepay merchant (NTN etc.)
//   SAFEPAY_API_KEY                 public API key (merchant_api_key, "sec_...")
//   SAFEPAY_SECRET_KEY              secret key (X-SFPY-MERCHANT-SECRET), server only
//   SAFEPAY_WEBHOOK_SECRET          optional, endpoint shared secret for payment.succeeded webhooks
// Keys live only in Vercel env vars, never in code.
const crypto = require('crypto');

const HOSTS = {
  sandbox: { api: 'https://sandbox.api.getsafepay.com', checkout: 'https://sandbox.api.getsafepay.com' },
  production: { api: 'https://api.getsafepay.com', checkout: 'https://getsafepay.com' },
};
const env = () => (process.env.SAFEPAY_ENV === 'production' ? 'production' : 'sandbox');
const enabled = () => process.env.SAFEPAY_ENABLED === 'true' && !!process.env.SAFEPAY_API_KEY && !!process.env.SAFEPAY_SECRET_KEY;

async function call(method, path, body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetch(HOSTS[env()].api + path, {
      method, signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-SFPY-MERCHANT-SECRET': process.env.SAFEPAY_SECRET_KEY || '' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j || j.data === undefined || j.data === null) {
      const errs = (j && j.status && j.status.errors) || [];
      throw Object.assign(new Error('Safepay: ' + (errs.join('; ') || 'HTTP ' + r.status)), { status: 502 });
    }
    return j.data;
  } finally { clearTimeout(timer); }
}

// Creates a payment session + 1-hour auth token and returns the hosted checkout URL (source=mobile for WebViews).
async function createCheckout({ amountPkr, orderId, redirectUrl, cancelUrl }) {
  const session = await call('POST', '/order/payments/v3/', {
    merchant_api_key: process.env.SAFEPAY_API_KEY, intent: 'CYBERSOURCE', mode: 'payment', currency: 'PKR',
    amount: Math.round(amountPkr * 100), metadata: { order_id: orderId },
  });
  const tracker = session && session.tracker && session.tracker.token;
  if (!tracker) throw Object.assign(new Error('Safepay: no tracker returned'), { status: 502 });
  const tbt = await call('POST', '/client/passport/v1/token');
  const q = new URLSearchParams({ tbt, tracker, environment: env(), source: 'mobile', redirect_url: redirectUrl, cancel_url: cancelUrl, order_id: orderId });
  return { tracker, url: `${HOSTS[env()].checkout}/embedded/?${q}`, env: env() };
}

// { paid, state, amountPkr } from GET /reporter/api/v1/payments/{tracker}
async function fetchPayment(tracker) {
  const d = await call('GET', '/reporter/api/v1/payments/' + encodeURIComponent(tracker));
  const t = (d && d.tracker) || d || {}; // reporter v1 returns the tracker fields directly under data
  const amt = t.purchase_totals && t.purchase_totals.quote_amount && t.purchase_totals.quote_amount.amount;
  return { paid: t.state === 'TRACKER_ENDED', state: t.state || 'UNKNOWN', amountPkr: typeof amt === 'number' ? amt / 100 : null };
}

function verifyWebhook(rawBody, signature) {
  const secret = process.env.SAFEPAY_WEBHOOK_SECRET;
  if (!secret || !signature || !rawBody) return false;
  let data;
  try { data = JSON.parse(rawBody).data; } catch { return false; }
  const expect = crypto.createHmac('sha512', secret).update(Buffer.from(JSON.stringify(data))).digest('hex');
  const a = Buffer.from(expect), b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { enabled, env, createCheckout, fetchPayment, verifyWebhook };
