// Veevo Tech (Spext) SMS gateway. https://veevotech.com/api-docs/sms
// Env: VEEVO_API_KEY (required, the account's API key/hash), VEEVO_SENDER_ID (optional sender ID / masking;
// leave unset to use Veevo's default sender). The key is read from process.env only and is never logged.
const ENDPOINT = 'https://api.veevotech.com/v3/sendsms';

const toE164 = phone => '+92' + String(phone).replace(/^0/, ''); // 03XXXXXXXXX -> +923XXXXXXXXX

module.exports = {
  name: 'veevo',
  demo: false,
  configured: () => !!(process.env.VEEVO_API_KEY || '').trim(),
  async send(phone, code) {
    const apikey = (process.env.VEEVO_API_KEY || '').trim();
    if (!apikey) throw new Error('VEEVO_API_KEY is not set');
    const body = { apikey, receivernum: toE164(phone), textmessage: `Your SkarduRide code is ${code}. It expires in 5 minutes. Do not share it.` };
    if ((process.env.VEEVO_SENDER_ID || '').trim()) body.sendernum = process.env.VEEVO_SENDER_ID.trim();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    let res, data;
    try {
      res = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
      data = await res.json().catch(() => ({}));
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? 'Veevo request timed out' : 'Veevo request failed: ' + e.message);
    } finally { clearTimeout(timer); }
    if (!res.ok || String(data.STATUS || '').toUpperCase() !== 'SUCCESSFUL') {
      // Only Veevo's own status/error fields are reported; the request (with the key) is never logged.
      throw new Error(`Veevo send failed: HTTP ${res.status} ${data.STATUS || ''} ${data.ERROR_CODE || ''} ${data.ERROR_DESCRIPTION || ''}`.trim());
    }
    return { messageId: data.MESSAGE_ID, network: data.NETWORK_NAME };
  },
};
