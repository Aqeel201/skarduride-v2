// OTP delivery behind a small provider interface, so a real SMS gateway can be dropped in later
// without touching the auth routes.
//
// A provider is an object:
//   name     string   shown in /api/health
//   demo     boolean  true = no SMS is sent; the fixed code is returned to the app and shown on screen
//   code()   -> string             makes the 6-digit code
//   send(phone, code) -> Promise   delivers it (phone is 03XXXXXXXXX); throw to report a failure
//
// Choose one with env vars:
//   OTP_PROVIDER=demo      (default) fixed code 123456, shown in the app. DEMO_OTP=true keeps this.
//   OTP_PROVIDER=<name>    any provider registered in PROVIDERS below. Its settings (API key, sender id, ...)
//                          come from its own env vars, e.g. SMS_API_KEY, SMS_SENDER_ID. Never commit them.
// To add a gateway: create src/otp/providers/<name>.js exporting { name, demo:false, code, send },
// register it in PROVIDERS, set OTP_PROVIDER=<name> (and DEMO_OTP=false) in Vercel.
const crypto = require('crypto');

const demo = {
  name: 'demo',
  demo: true,
  code: () => '123456',
  send: async () => {},
};

const randomCode = () => String(crypto.randomInt(100000, 1000000));

const PROVIDERS = {
  demo,
  // Example shape for a real gateway (not active until registered and configured):
  // mygateway: require('./providers/mygateway'),
};

function getOtpProvider() {
  const explicit = (process.env.OTP_PROVIDER || '').trim().toLowerCase();
  const demoFlag = (process.env.DEMO_OTP || 'true') !== 'false';
  if (!explicit || explicit === 'demo') {
    if (demoFlag) return demo;
    // DEMO_OTP=false without a gateway: codes are random but cannot be delivered.
    return { name: 'none', demo: false, code: randomCode, send: async () => { throw new Error('SMS provider not configured'); } };
  }
  const p = PROVIDERS[explicit];
  if (!p) return { name: explicit, demo: false, code: randomCode, send: async () => { throw new Error('SMS provider not configured'); } };
  return { code: randomCode, ...p, demo: false };
}

module.exports = { getOtpProvider, PROVIDERS, randomCode };
