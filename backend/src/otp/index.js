// OTP delivery behind a small provider interface, so SMS gateways can be swapped via env vars
// without touching the auth routes.
//
// A provider is an object:
//   name           string   shown in /api/health
//   demo           boolean  true = no SMS is sent; the fixed code is returned to the app and shown on screen
//   configured()   -> boolean        false when its settings (API key ...) are missing
//   code()         -> string         makes the 6-digit code (random for real gateways)
//   send(phone, code) -> Promise     delivers it (phone is 03XXXXXXXXX); throw to report a failure
//
// Env vars:
//   OTP_PROVIDER=veevo   real SMS via Veevo Tech (needs VEEVO_API_KEY; optional VEEVO_SENDER_ID)
//   OTP_PROVIDER=demo    or unset: fixed code 123456 shown in the app (DEMO_OTP=false disables demo when no gateway is set)
// When the selected gateway is not configured, or a send fails, the request falls back to the demo provider
// (the failure is logged without any key), so login keeps working. Set OTP_FALLBACK_DEMO=false to refuse instead
// (recommended once live: with the fallback, anyone can log in to any number with 123456 while SMS is failing).
// To add another gateway: create src/otp/providers/<name>.js and register it in PROVIDERS.
const crypto = require('crypto');

const demo = { name: 'demo', demo: true, configured: () => true, code: () => '123456', send: async () => {} };
const randomCode = () => String(crypto.randomInt(100000, 1000000));

const PROVIDERS = {
  demo,
  veevo: require('./providers/veevo'),
};

let warned = false;
function demoAllowed() { return (process.env.DEMO_OTP || 'true') !== 'false'; }

/** The provider to try first. */
function getOtpProvider() {
  const name = (process.env.OTP_PROVIDER || '').trim().toLowerCase();
  const p = name && name !== 'demo' ? PROVIDERS[name] : null;
  if (p && p.configured()) return { code: randomCode, ...p, demo: false };
  if (name && name !== 'demo' && !warned) { warned = true; console.error(`OTP provider "${name}" is ${p ? 'not configured' : 'unknown'}; using demo`); }
  return demo;
}

/**
 * Creates and delivers a code. Returns { code, provider, demo }.
 * Falls back to the demo provider when the gateway fails (unless DEMO_OTP=false, then it throws).
 */
async function sendOtp(phone) {
  const p = getOtpProvider();
  if (p.demo) {
    if (!demoAllowed() && (process.env.OTP_PROVIDER || '').trim().toLowerCase() === '') throw new Error('No OTP provider configured');
    return { code: demo.code(), provider: 'demo', demo: true };
  }
  const code = p.code();
  try {
    await p.send(phone, code);
    return { code, provider: p.name, demo: false };
  } catch (e) {
    if (process.env.OTP_FALLBACK_DEMO === 'false') { console.error(`OTP send via ${p.name} failed:`, e.message); throw e; }
    console.error(`OTP send via ${p.name} failed, falling back to demo:`, e.message);
    return { code: demo.code(), provider: 'demo', demo: true, fallback: true };
  }
}

// Codes are stored as an HMAC, never in plain text.
function hashOtp(phone, code) {
  const key = process.env.OTP_HASH_SECRET || process.env.JWT_SECRET || 'skarduride-otp';
  return crypto.createHmac('sha256', key).update(`${phone}:${code}`).digest('hex');
}
function checkOtp(phone, code, hash) {
  if (!hash || !/^\d{6}$/.test(String(code))) return false;
  const a = Buffer.from(hashOtp(phone, String(code)), 'hex'), b = Buffer.from(String(hash), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { getOtpProvider, sendOtp, hashOtp, checkOtp, PROVIDERS, randomCode };
