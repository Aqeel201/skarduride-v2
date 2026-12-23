// Push notifications through Expo's push service (https://docs.expo.dev/push-notifications/sending-notifications/).
// The apps register an Expo push token per user + app ('customer' = SkarduRide, 'captain' = SkarduRide Captain).
// Every send is best-effort: no tokens, no Firebase on the phone, or Expo being down never breaks a ride or payment.
//   PUSH_ENABLED=false     -> switch all sending off (kill switch)
//   EXPO_ACCESS_TOKEN      -> optional, only if "enhanced push security" is turned on in the Expo project
//   EXPO_PUSH_URL          -> override the endpoint (tests use a local mock)
const PushToken = require('./models/PushToken');

const EXPO_URL = () => process.env.EXPO_PUSH_URL || 'https://exp.host/--/api/v2/push/send';
const enabled = () => process.env.PUSH_ENABLED !== 'false';
const TOKEN_RE = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$/;
const isToken = t => typeof t === 'string' && TOKEN_RE.test(t);
const CHUNK = 100; // Expo accepts up to 100 messages per request

const pkr = n => 'Rs ' + Math.round(n || 0).toLocaleString('en-US');
// Every alert in English and Roman Urdu; the phone's chosen app language picks one.
const T = {
  rideRequest: (p) => ({ channel: 'rides', en: [`New ride request · ${pkr(p.fare)}`, `${p.pickup} → ${p.drop}${p.awayKm != null ? ` · ${p.awayKm} km away` : ''}`], ur: [`Nayi ride request · ${pkr(p.fare)}`, `${p.pickup} → ${p.drop}${p.awayKm != null ? ` · ${p.awayKm} km door` : ''}`] }),
  rideAccepted: (p) => ({ channel: 'rides', en: ['Captain on the way 🚗', `${p.captain} accepted your ride${p.vehicle ? ` · ${p.vehicle}` : ''}`], ur: ['Captain aa raha hai 🚗', `${p.captain} ne aap ki ride accept kar li${p.vehicle ? ` · ${p.vehicle}` : ''}`] }),
  rideArriving: (p) => ({ channel: 'rides', en: ['Your captain has arrived 📍', `${p.captain} is at the pickup point${p.plate ? ` (${p.plate})` : ''}`], ur: ['Captain pohanch gaya 📍', `${p.captain} pickup point par hai${p.plate ? ` (${p.plate})` : ''}`] }),
  rideCompleted: (p) => ({ channel: 'rides', en: ['Trip completed ✅', `Fare ${pkr(p.fare)}. Thanks for riding with SkarduRide! Tap to rate your captain.`], ur: ['Safar mukammal ✅', `Kiraya ${pkr(p.fare)}. SkarduRide istemal karne ka shukriya! Captain ko rating dein.`] }),
  // OTA 2026-12-17: waiting charge, "5 more min", ride-start code, search auto-cancel
  rideArrivingWait: (p) => ({ channel: 'rides', en: ['Your captain has arrived 📍', `${p.captain} is at the pickup point${p.plate ? ` (${p.plate})` : ''}.${p.otp ? ` Your ride code: ${p.otp}.` : ''}${p.freeMin != null ? ` ${p.freeMin} min free waiting, then ${pkr(p.rate)}/min.` : ''}`], ur: ['Captain pohanch gaya 📍', `${p.captain} pickup point par hai${p.plate ? ` (${p.plate})` : ''}.${p.otp ? ` Aap ka ride code: ${p.otp}.` : ''}${p.freeMin != null ? ` ${p.freeMin} min muft intezar, phir ${pkr(p.rate)}/min.` : ''}`] }),
  waitMoreAsk: (p) => ({ channel: 'rides', en: [`⏳ ${p.name || 'Rider'} asks for ${p.extra || 5} more min`, `Can you wait? Yes = ${p.total || 10} min free waiting. Open the app to answer.`], ur: [`⏳ ${p.name || 'Rider'} ${p.extra || 5} min aur maang rahe hain`, `Intezar kar sakte hain? Han = ${p.total || 10} min muft intezar. Jawab ke liye app kholein.`] }),
  counterOffer: (p) => ({ channel: 'rides', en: [`💬 ${p.captain || 'A captain'} offers ${pkr(p.amount)}`, 'A captain wants a different fare for your ride. Open the app to accept or decline.'], ur: [`💬 ${p.captain || 'Captain'} ${pkr(p.amount)} maang raha hai`, 'Aap ki ride ke liye captain ne doosra kiraya bataya hai. Accept ya decline ke liye app kholein.'] }),
  counterAccepted: (p) => ({ channel: 'rides', en: ['Fare agreed ✅', `The rider accepted ${pkr(p.amount)}${p.pickup ? ` from ${p.pickup}` : ''}. Head to the pickup.`], ur: ['Kiraya tay ho gaya ✅', `Rider ne ${pkr(p.amount)} maan liya${p.pickup ? ` (${p.pickup})` : ''}. Pickup par pohanchein.`] }),
  counterDeclined: (p) => ({ channel: 'rides', en: ['Offer declined', `The rider chose another fare${p.pickup ? ` for ${p.pickup}` : ''}.`], ur: ['Offer decline ho gayi', `Rider ne doosra kiraya chun liya${p.pickup ? ` (${p.pickup})` : ''}.`] }),
  waitMoreYes: (p) => ({ channel: 'rides', en: ['Captain will wait ✅', `${p.captain || 'Your captain'} agreed: ${p.total || 10} min free waiting.`], ur: ['Captain intezar karega ✅', `${p.captain || 'Captain'} maan gaya: ${p.total || 10} min muft intezar.`] }),
  waitMoreNo: (p) => ({ channel: 'rides', en: ['Captain can\'t wait longer', `Please come to the pickup soon. Free waiting stays ${p.free != null ? p.free : 5} min.`], ur: ['Captain zyada intezar nahi kar sakta', `Jaldi pickup par aa jayein. Muft intezar ${p.free != null ? p.free : 5} min hi hai.`] }),
  rideExpired: (p) => ({ channel: 'rides', en: ['No captain found 😕', `Nobody accepted within ${p.min || 15} min, so we cancelled your request. No fee. Please try again.`], ur: ['Koi captain nahi mila 😕', `${p.min || 15} min mein kisi ne accept nahi kiya, is liye request cancel kar di. Koi fee nahi. Dobara koshish karein.`] }),
  // 21 Dec 2026 scheduled rides
  scheduledStarted: (p) => ({ channel: 'rides', en: ['Finding your captain now 🗓️', `Your ride for ${p.time || 'now'} is open: ${p.pickup || 'pickup'}. Captains nearby are being alerted.`], ur: ['Captain dhoonda ja raha hai 🗓️', `${p.time || 'abhi'} wali ride khul gayi: ${p.pickup || 'pickup'}. Qareebi captains ko bata diya.`] }),
  scheduledMissed: (p) => ({ channel: 'rides', en: ['Scheduled ride missed', `We could not start your ${p.time || ''} ride because you had another ride running. It is cancelled, no fee.`], ur: ['Scheduled ride nahi chal saki', `Aap ki ${p.time || ''} wali ride shuru nahi ho saki kyun ke doosri ride chal rahi thi. Cancel kar di, koi fee nahi.`] }),
  // 24 Dec 2026 safety check-in
  safetyCheckIn: () => ({ channel: 'rides', en: ['Are you OK? 🛡️', 'Your trip has been standing still or is taking longer than expected. Open Skardu Ride and tap "I am OK" or "I need help".'], ur: ['Kya sab theek hai? 🛡️', 'Aap ki ride ruki hui hai ya expected se zyada lag rahi hai. Skardu Ride kholen aur "Main theek hoon" ya "Madad chahiye" dabayen.'] }),
  rideStarted: (p) => ({ channel: 'rides', en: ['Trip started 🛣️', `On the way to ${p.drop}. Have a safe ride!`], ur: ['Safar shuru 🛣️', `${p.drop} ki taraf rawana. Safar mubarak!`] }),
  rideCancelledByRider: (p) => ({ channel: 'rides', en: ['Ride cancelled by rider', `The rider cancelled the trip from ${p.pickup}. You can take new requests now.`], ur: ['Rider ne ride cancel kar di', `${p.pickup} wali ride cancel ho gayi. Ab nayi requests le sakte hain.`] }),
  rideRequeued: () => ({ channel: 'rides', en: ['Finding you another captain', 'Your captain had to leave the ride. We are looking for another one.'], ur: ['Doosra captain dhoonda ja raha hai', 'Captain ride chhor gaya. Hum doosra captain dhoond rahe hain.'] }),
  paymentReceived: (p) => ({ channel: 'payments', en: ['Payment received ✅', `${pkr(p.amount)} via ${p.method} for your ride is confirmed.`], ur: ['Payment mil gayi ✅', `Aap ki ride ke ${pkr(p.amount)} (${p.method}) confirm ho gaye.`] }),
  paymentApproved: (p) => ({ channel: 'payments', en: ['Payment approved ✅', `Your ${p.method || 'Easypaisa'} payment of ${pkr(p.amount)} (TID ${p.tid}) was approved.`], ur: ['Payment approve ✅', `Aap ki ${p.method || 'Easypaisa'} payment ${pkr(p.amount)} (TID ${p.tid}) approve ho gayi.`] }),
  // Manual transfer (2026-12-16): rider sent the fare by bank / Raast / wallet and typed the TID; an admin checks it.
  riderPaymentSubmitted: (p) => ({ channel: 'payments', en: ['Rider paid by transfer ⏳', `${pkr(p.amount)} via ${p.method} is being verified by SkarduRide. Don't collect cash for this ride.`], ur: ['Rider ne transfer se pay kiya ⏳', `${pkr(p.amount)} (${p.method}) SkarduRide check kar raha hai. Is ride ka cash na lein.`] }),
  paymentRejected: (p) => ({ channel: 'payments', en: ['Payment not approved', `Your payment of ${pkr(p.amount)} was rejected: ${p.reason}`], ur: ['Payment approve nahi hui', `Aap ki ${pkr(p.amount)} ki payment reject hui: ${p.reason}`] }),
  riderPaidOnline: (p) => ({ channel: 'payments', en: ['Rider paid online 💳', `${pkr(p.amount)} via ${p.method}. Don't collect cash for this ride.`], ur: ['Rider ne online pay kar diya 💳', `${pkr(p.amount)} (${p.method}). Is ride ka cash na lein.`] }),
  commissionApproved: (p) => ({ channel: 'payments', en: ['Commission payment approved ✅', `${pkr(p.amount)} received. ${p.owed > 0 ? `Still owed: ${pkr(p.owed)}.` : 'Nothing due now.'}`], ur: ['Commission payment approve ✅', `${pkr(p.amount)} mil gaye. ${p.owed > 0 ? `Baqi: ${pkr(p.owed)}.` : 'Ab kuch baqi nahi.'}`] }),
  commissionRejected: (p) => ({ channel: 'payments', en: ['Commission payment rejected', `${pkr(p.amount)} (TID ${p.tid}) was rejected: ${p.reason}`], ur: ['Commission payment reject', `${pkr(p.amount)} (TID ${p.tid}) reject hui: ${p.reason}`] }),
  overdueWarn: (p) => ({ channel: 'payments', en: ['Commission due soon ⚠️', `You owe ${pkr(p.owed)}. Pay it${p.daysLeft != null ? ` within ${p.daysLeft} day(s)` : ''} to keep getting rides.`], ur: ['Commission jald ada karein ⚠️', `Aap ke zimme ${pkr(p.owed)} hain.${p.daysLeft != null ? ` ${p.daysLeft} din ke andar` : ''} ada karein taake rides milti rahein.`] }),
  overdueBlocked: (p) => ({ channel: 'payments', en: ['New rides paused ⛔', `Unpaid commission ${pkr(p.owed)}. Pay it in the app to get rides again.`], ur: ['Nayi rides band ⛔', `Baqi commission ${pkr(p.owed)}. App se ada karein, rides dobara shuru ho jayengi.`] }),
  payoutSent: (p) => ({ channel: 'payments', en: ['Payout sent 💸', `SkarduRide sent you ${pkr(p.amount)}${p.method ? ` via ${p.method}` : ''}${p.tid ? ` (TID ${p.tid})` : ''}.${p.offset > 0 ? ` ${pkr(p.offset)} commission was deducted.` : ''}`], ur: ['Payout bhej diya 💸', `SkarduRide ne aap ko ${pkr(p.amount)} bheje${p.method ? ` (${p.method})` : ''}${p.tid ? ` TID ${p.tid}` : ''}.${p.offset > 0 ? ` ${pkr(p.offset)} commission kaat liya gaya.` : ''}`] }),
  // 19 Dec 2026: server switched a silent online captain Offline (src/presence.js)
  autoOffline: (p) => ({ channel: 'rides', en: ['You are now offline 😴', `We got no location from your phone for ${p.hours || 1} hour(s), so you were set Offline. Open SkarduRide Captain and go Online to get rides.`], ur: ['Aap Offline ho gaye 😴', `${p.hours || 1} ghante se aap ke phone se location nahi aayi, is liye aap ko Offline kar diya gaya. Rides ke liye SkarduRide Captain khol kar Online karein.`] }),
  // v2.3 P5 rewards
  rewardUsed: (p) => ({ channel: 'rides', en: [`Trip completed 🎉 You saved ${pkr(p.saved)}`, `Paid ${pkr(p.fare)} with your welcome offer (${p.n}/${p.of} used). Tap to rate your captain.`], ur: [`Safar mukammal 🎉 ${pkr(p.saved)} bach gaye`, `Welcome offer se sirf ${pkr(p.fare)} diye (${p.n}/${p.of} use). Captain ko rating dein.`] }),
  bonusEarned: (p) => (p.name
    ? { channel: 'payments', en: [`🏆 Bonus unlocked: ${pkr(p.amount)}!`, `${p.rides} rides done in "${p.name}". SkarduRide adds it to your payout. Shabash!`], ur: [`🏆 Bonus mil gaya: ${pkr(p.amount)}!`, `"${p.nameUr || p.name}" mein ${p.rides} rides poori. SkarduRide yeh aap ke payout mein daalega. Shabash!`] }
    : { channel: 'payments', en: [`🏆 Bonus unlocked: ${pkr(p.amount)}!`, `${p.rides} rides ${p.period === 'day' ? 'today' : p.period === 'month' ? 'in your 30-day challenge' : 'in your 7-day challenge'}. SkarduRide adds it to your payout. Shabash!`], ur: [`🏆 Bonus mil gaya: ${pkr(p.amount)}!`, `${p.period === 'day' ? 'Aaj' : p.period === 'month' ? 'Aap ke 30 din ke challenge mein' : 'Aap ke 7 din ke challenge mein'} ${p.rides} rides. SkarduRide yeh aap ke payout mein daalega. Shabash!`] }),
  // v2.3 P4 in-ride chat + calls
  chatMessage: (p) => ({ channel: 'chat', en: [`💬 ${p.name || 'SkarduRide'}${p.unread > 1 ? ` (${p.unread} new)` : ''}`, p.en || 'New message'], ur: [`💬 ${p.name || 'SkarduRide'}${p.unread > 1 ? ` (${p.unread} naye)` : ''}`, p.ur || p.en || 'Naya message'] }),
  incomingCall: (p) => ({ channel: 'calls', en: ['📞 Incoming call', `${p.name || 'Your captain'} is calling you on SkarduRide. Tap to answer.`], ur: ['📞 Call aa rahi hai', `${p.name || 'Captain'} aap ko SkarduRide par call kar rahe hain. Jawab dene ke liye tap karein.`] }),
  missedCall: (p) => ({ channel: 'chat', en: ['📞 Missed call', `${p.name || 'Someone'} tried to call you. Tap to call back.`], ur: ['📞 Missed call', `${p.name || 'Kisi'} ne aap ko call ki thi. Wapas call karne ke liye tap karein.`] }),
};
// Alerts that are useless once old (a ride request is taken or expires within minutes): Expo/FCM drop them after ttl seconds.
const TTL = { rideRequest: 120, incomingCall: 40, chatMessage: 3600, waitMoreAsk: 600, counterOffer: 300, counterAccepted: 300, counterDeclined: 300 };
const METHOD = { cash: 'Cash', easypaisa: 'Easypaisa', jazzcash: 'JazzCash', safepay: 'card', bank: 'bank', other: 'transfer', manual: 'online transfer' };

/** Build Expo messages for these token rows; text in each phone's language. */
function buildMessages(rows, kind, params = {}, data = {}) {
  const tpl = kind === 'custom' ? { channel: 'news', en: [params.title, params.body], ur: [params.title, params.body] } : T[kind](params);
  return rows.map(r => {
    const [title, body] = (r.lang === 'ur' ? tpl.ur : tpl.en);
    const m = { to: r.token, title: String(title).slice(0, 100), body: String(body).slice(0, 300), data: { kind, ...data }, sound: 'default', priority: 'high', channelId: tpl.channel };
    if (TTL[kind]) m.ttl = TTL[kind];
    return m;
  });
}

/** POST messages to Expo in chunks. Returns { sent, failed, invalid: [tokens to delete] }. Never throws. */
async function deliver(messages) {
  const out = { sent: 0, failed: 0, invalid: [] };
  for (let i = 0; i < messages.length; i += CHUNK) {
    const chunk = messages.slice(i, i + CHUNK);
    try {
      const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
      if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = 'Bearer ' + process.env.EXPO_ACCESS_TOKEN;
      const res = await fetch(EXPO_URL(), { method: 'POST', headers, body: JSON.stringify(chunk), signal: AbortSignal.timeout(8000) });
      const j = await res.json().catch(() => ({}));
      const tickets = Array.isArray(j.data) ? j.data : [];
      if (!res.ok || tickets.length !== chunk.length) { out.failed += chunk.length; continue; }
      tickets.forEach((t, k) => {
        if (t.status === 'ok') out.sent++;
        else { out.failed++; if (t.details && t.details.error === 'DeviceNotRegistered') out.invalid.push(chunk[k].to); }
      });
    } catch (e) { out.failed += chunk.length; }
  }
  return out;
}

/** Send one kind of alert to these users on one app. */
async function toUsers(userIds, app, kind, params, data) {
  if (!enabled() || !userIds.length) return { tokens: 0, sent: 0, failed: 0, removed: 0 };
  const rows = await PushToken.find({ user: { $in: userIds }, app, enabled: true }).select('token lang').lean();
  if (!rows.length) return { tokens: 0, sent: 0, failed: 0, removed: 0 };
  const r = await deliver(buildMessages(rows, kind, params, data));
  if (r.invalid.length) await PushToken.deleteMany({ token: { $in: r.invalid } });
  if (r.sent) await PushToken.updateMany({ token: { $in: rows.map(x => x.token).filter(t => !r.invalid.includes(t)) } }, { $set: { lastSentAt: new Date() } });
  return { tokens: rows.length, sent: r.sent, failed: r.failed, removed: r.invalid.length };
}

/** Admin broadcast to every rider (customer app), captain (Captain app) or both. */
async function broadcast(audience, title, body) {
  const apps = audience === 'riders' ? ['customer'] : audience === 'captains' ? ['captain'] : ['customer', 'captain'];
  const totals = { tokens: 0, sent: 0, failed: 0, removed: 0 };
  if (!enabled()) return totals;
  const rows = await PushToken.find({ app: { $in: apps }, enabled: true }).select('token lang').lean();
  totals.tokens = rows.length;
  if (!rows.length) return totals;
  const r = await deliver(buildMessages(rows, 'custom', { title, body }, { audience }));
  if (r.invalid.length) await PushToken.deleteMany({ token: { $in: r.invalid } });
  return { ...totals, sent: r.sent, failed: r.failed, removed: r.invalid.length };
}

/**
 * Fire an alert from a request handler without letting it slow down or break the request:
 * waits at most `ms` (serverless functions may freeze after the response), swallows every error.
 */
function safe(promiseOrFn, ms = 3000) {
  let p;
  try { p = Promise.resolve(typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn); } catch (e) { p = Promise.resolve(); }
  return Promise.race([p.catch(e => { console.warn('push failed:', e && e.message); }), new Promise(r => setTimeout(r, ms))]);
}

/**
 * Which captains get a "New ride request" push (pure, unit-tested).
 * Approved + online + right vehicle are filtered by the DB query; here: not the rider, not excluded (e.g. the captain who
 * just left this ride), within the search radius (captains with no known location are included), and seen recently.
 * The push window is much longer than the polling window: a captain who put the app in the background stays "online"
 * and stops polling, which is exactly when the push matters.
 */
const PUSH_ONLINE_WINDOW_MS = 8 * 3600e3;
function pickCaptains(caps, ride, { radiusKm, distKm, exclude = [], now = Date.now(), windowMs = PUSH_ONLINE_WINDOW_MS }) {
  const skip = new Set([String(ride.passenger), ...exclude.map(String)]);
  return caps.filter(c => !skip.has(String(c._id))
    && (!c.lastSeen || now - new Date(c.lastSeen).getTime() <= windowMs)
    && (!c.location || c.location.lat == null || distKm(c.location, ride.pickup) <= radiusKm)).map(c => c._id);
}

const notify = (userId, app, kind, params, data) => safe(() => toUsers([userId], app, kind, params, data));

module.exports = { pickCaptains, PUSH_ONLINE_WINDOW_MS, TTL, isToken, buildMessages, deliver, toUsers, broadcast, safe, notify, enabled, METHOD, TEMPLATES: T };
