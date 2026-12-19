// v2.3 Phase 5 end-to-end checks: rewards. Rider welcome offer (Rs 150 off first 3 completed rides: estimate + booking
// + strikethrough fields, cancel does not use it, minimum fare cap, one per phone even after account deletion, only for
// rewards-aware apps), captain challenge (tiers, per-rider cap, credited once, push), ledger (captain earnings unchanged,
// cash discount owed to the captain, online share full, payouts settle discounts + bonuses), admin config + report,
// owner Earnings net after rewards. Called from flow.js (P = rider, C = approved captain).
const { startExpoMock } = require('./phase3');

module.exports = async function v23p5({ ok, BASE, P, C, pickup, drop }) {
  const call = async (method, path, body, token, headers = {}) => {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  };
  const F = { 'X-SR-Features': 'chat,call,rewards' };
  if (!process.env.ADMIN_PASSWORD) { ok(false, 'ADMIN_PASSWORD env needed for rewards tests'); return; }
  const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
  const sfx = P.user.phone.slice(-7);
  // Own client address for these sign-ins: the per-IP OTP limit (8 per 10 min) is shared by every login earlier in
  // the run, and on a fast run the 9th one answered 429 here (no token -> booking failed).
  const ip = { 'X-Forwarded-For': `10.66.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };
  const login = async (pre, name) => {
    await call('POST', '/auth/request-otp', { phone: pre + sfx }, null, ip);
    return call('POST', '/auth/verify-otp', { phone: pre + sfx, code: '123456', name }, null, ip);
  };
  const port = Number(process.env.EXPO_PUSH_MOCK_PORT || 0);
  const mock = port ? await startExpoMock(port) : null;
  const mark = () => (mock ? mock.seen.length : 0);
  const pushes = (i, to, kind) => (mock ? mock.seen.slice(i).filter(m => m.to === to && (!kind || (m.data && m.data.kind === kind))) : []);
  const DEF = { riderEnabled: true, riderAmount: 150, riderRides: 3, minRiderPays: 50, captainEnabled: true, captainPeriod: 'week', captainTiers: [{ rides: 10, bonus: 200 }, { rides: 20, bonus: 300 }, { rides: 30, bonus: 500 }], captainMinKm: 1, captainMaxPerRider: 3,
    // 19 Dec 2026 multi offers: these tests check the single weekly challenge, so only that offer runs here (test/offers.js covers the rest)
    captainOffers: [{ id: 'weekly', name: 'Weekly challenge', nameUr: 'Hafta-war challenge', days: 7, tiers: [{ rides: 10, bonus: 200 }, { rides: 20, bonus: 300 }, { rides: 30, bonus: 500 }] }] };

  // ---- admin config ----
  let r = await call('GET', '/admin/rewards/settings');
  ok(r.status === 401, 'rewards settings need admin');
  r = await call('PUT', '/admin/rewards/settings', DEF, A);
  ok(r.settings && r.settings.riderAmount === 150 && r.settings.riderRides === 3 && r.settings.captainTiers.length === 3, 'admin: defaults saved (Rs 150 x 3, tiers 10/20/30)');
  r = await call('GET', '/admin/rewards/settings', null, A);
  ok(r.settings && r.defaults && r.defaults.riderAmount === 150 && r.settings.captainTiers[0].bonus === 200, 'admin: settings + defaults readable');
  r = await call('PUT', '/admin/rewards/settings', { riderAmount: -10 }, A);
  ok(r.status === 400, 'admin: negative discount refused');
  r = await call('PUT', '/admin/rewards/settings', { captainTiers: [{ rides: 10, bonus: 100 }, { rides: 10, bonus: 200 }] }, A);
  ok(r.status === 400, 'admin: duplicate tier refused');
  r = await call('PUT', '/admin/rewards/settings', { riderAmount: 150 }, P.token);
  ok(r.status === 401, 'rider cannot edit reward settings');

  // ---- rider welcome offer ----
  const R = await login('0321', 'Reward Rider');
  const tR = `ExponentPushToken[P5rider${sfx}]`, tC = `ExponentPushToken[P5capt${sfx}]`;
  if (mock) { await call('POST', '/push/register', { token: tR, app: 'customer', lang: 'ur', enabled: true }, R.token); await call('POST', '/push/register', { token: tC, app: 'captain', lang: 'en', enabled: true }, C.token); }
  r = await call('GET', '/rewards', null, R.token, F);
  ok(r.rider && r.rider.active && r.rider.left === 3 && r.rider.amount === 150 && r.rider.used === 0 && !r.captain, 'new rider: welcome offer active, 3 left, no captain block');
  r = await call('GET', '/rewards');
  ok(r.status === 401, 'rewards need login');
  let est = await call('POST', '/fare/estimate', { pickup, drop }, R.token, F);
  const car0 = est.options.find(o => o.type === 'car');
  ok(est.reward && est.reward.amount === 150 && est.reward.n === 1 && est.reward.of === 3 && car0.discount === 150 && car0.payable === car0.fare - 150, 'estimate: every option shows Rs 150 off (strikethrough data)');
  est = await call('POST', '/fare/estimate', { pickup, drop }, R.token);
  ok(!est.reward && est.options.every(o => o.discount === undefined), 'estimate: old app (no rewards feature) sees no discount');
  est = await call('POST', '/fare/estimate', { pickup, drop }, null, F);
  ok(!est.reward, 'estimate: signed-out sees no discount');

  await call('POST', '/captain/status', { online: true, location: { lat: 35.30, lng: 75.62 } }, C.token);
  // booking is rate limited (15 / min per IP): wait and retry instead of failing the suite
  const book = async (who, vehicleType = 'car', extra = {}, hdr = F, p = pickup, d = drop) => {
    for (let k = 0; ; k++) {
      const x = await call('POST', '/rides', { pickup: p, drop: d, vehicleType, ...extra }, who.token, hdr);
      if (x.status !== 429 || k >= 8) return x.ride;
      await new Promise(res => setTimeout(res, 8000));
    }
  };
  const finish = async (ride, cap = C) => {
    await call('POST', `/captain/rides/${ride.id}/accept`, null, cap.token);
    let x;
    for (const s of ['arriving', 'ontrip', 'completed']) x = await call('POST', `/captain/rides/${ride.id}/status`, { status: s }, cap.token);
    return x;
  };
  // cancelled ride does not use the offer
  let ride = await book(R);
  ok(ride && ride.discount === 150 && ride.fareFull - ride.fare === 150 && ride.reward && ride.reward.n === 1 && ride.reward.of === 3, 'booking: Rs 150 off reserved, fare = what rider pays, fareFull kept');
  r = await call('GET', '/captain/requests', null, C.token, F);
  const req1 = (r.requests || []).find(x => x.id === ride.id);
  ok(req1 && req1.fare === ride.fareFull && req1.riderPays === ride.fare && req1.discount === 150, 'captain request shows full fare he earns + what rider pays');
  r = await call('GET', '/rewards', null, R.token, F);
  ok(r.rider.left === 3 && r.rider.onCurrentRide && r.rider.onCurrentRide.discount === 150, 'reserved on current ride, nothing used yet');
  await call('POST', `/rides/${ride.id}/cancel`, { reason: 'test' }, R.token);
  r = await call('GET', '/rewards', null, R.token, F);
  ok(r.rider.left === 3 && r.rider.used === 0 && !r.rider.onCurrentRide, 'cancelled ride did not use the offer');

  // ride 1: cash
  const sum0 = await call('GET', '/captain/commission', null, C.token);
  ride = await book(R);
  let i = mark();
  let done = await finish(ride);
  ok(done.ride.status === 'completed' && done.ride.fare === ride.fareFull - 150 && done.ride.discount === 150, 'ride 1 completed with discount');
  const fare1 = ride.fareFull;
  const sum1 = await call('GET', '/captain/commission', null, C.token);
  const comm1 = sum1.commission.total - sum0.commission.total;
  ok(sum1.earnings.gross - sum0.earnings.gross === fare1, `captain gross +${fare1}: full fare, discount never reduces it`);
  ok(comm1 === Math.round(fare1 * sum1.ratePct / 100), `commission on the FULL fare (${comm1})`);
  ok(sum1.rewards.discountDue - sum0.rewards.discountDue === 150 && sum1.online.shareDue - sum0.online.shareDue === 150, 'cash ride: SkarduRide owes the captain the Rs 150 discount (in "SkarduRide owes you")');
  const capNet = (fare1 - 150) + 150 - comm1;
  ok(capNet === fare1 - comm1 && sum1.earnings.net - sum0.earnings.net === fare1 - comm1, 'captain net = cash collected + owed discount - commission = full fare - commission');
  const histR = (await call('GET', '/rides/history', null, R.token)).rides.find(x => x.id === ride.id);
  ok(histR && histR.fare === fare1 - 150, 'rider history: pays fare after discount');
  if (mock) {
    await new Promise(res => setTimeout(res, 300));
    const pu = pushes(i, tR, 'rewardUsed');
    ok(pu.length === 1 && pu[0].title.includes('Rs 150') && pu[0].body.includes('1/3') && pushes(i, tR, 'rideCompleted').length === 0, 'push: "Rs 150 bach gaye 1/3" instead of plain trip completed');
  }
  r = await call('GET', '/rewards', null, R.token, F);
  ok(r.rider.used === 1 && r.rider.left === 2, 'progress 1/3 used');

  // ride 2: online (Easypaisa TID approved by admin) -> amount = what the rider pays, captain share full
  ride = await book(R, 'car', { paymentMethod: 'easypaisa' });
  ok(ride.reward.n === 2 && ride.discount === 150, 'ride 2 reserves offer 2/3');
  await call('POST', `/captain/rides/${ride.id}/accept`, null, C.token);
  const tid = 'RW' + String(Date.now()).slice(-9);
  r = await call('POST', `/rides/${ride.id}/pay/easypaisa`, { tid }, R.token, F);
  ok(r.payment && r.payment.amount === ride.fareFull - 150, 'online payment asks for the discounted amount');
  const pend = (await call('GET', '/admin/ride-payments?status=pending', null, A)).payments.find(p => p.tid === tid);
  await call('POST', `/admin/ride-payments/${pend.id}/approve`, null, A);
  for (const s of ['arriving', 'ontrip', 'completed']) done = await call('POST', `/captain/rides/${ride.id}/status`, { status: s }, C.token);
  const sum2 = await call('GET', '/captain/commission', null, C.token);
  const comm2 = Math.round(ride.fareFull * sum2.ratePct / 100);
  ok(done.ride.captainShare === ride.fareFull - comm2, `online ride: captain share = full fare - commission (${done.ride.captainShare}), SkarduRide absorbs Rs 150`);
  ok(sum2.rewards.discountDue === sum1.rewards.discountDue, 'online ride adds no discount debt (share already full)');

  // ride 3, then no 4th discount
  ride = await book(R);
  ok(ride.reward.n === 3, 'ride 3 = last welcome ride');
  await finish(ride);
  r = await call('GET', '/rewards', null, R.token, F);
  ok(r.rider.used === 3 && r.rider.left === 0 && !r.rider.active, 'all 3 used');
  ride = await book(R);
  ok(ride && !ride.discount && ride.fare === ride.fareFull, '4th ride: full fare, no discount');
  await call('POST', `/rides/${ride.id}/cancel`, {}, R.token);
  est = await call('POST', '/fare/estimate', { pickup, drop }, R.token, F);
  ok(!est.reward, 'estimate after 3 rides: no discount');

  // abuse: delete account, sign up again with the same phone
  r = await call('POST', '/me/delete', { confirm: 'DELETE' }, R.token);
  ok(r.ok, 'rider deleted account');
  const R2 = await login('0321', 'Reward Rider Again');
  ok(R2.token && R2.user.id !== R.user.id, 'same phone signs up again (new account)');
  r = await call('GET', '/rewards', null, R2.token, F);
  ok(r.rider.used === 3 && r.rider.left === 0 && !r.rider.active, 'abuse guard: same phone does NOT get the welcome offer again (hashed phone record)');
  ride = await book(R2);
  ok(ride && !ride.discount, 'abuse guard: booking has no discount');
  await call('POST', `/rides/${ride.id}/cancel`, {}, R2.token);

  // old app booking never gets a discount; min fare cap
  const O = await login('0322', 'Old App Rider');
  ride = await book(O, 'car', {}, {});
  ok(ride && !ride.discount && ride.fare === ride.fareFull, 'old app booking: no discount, fare unchanged');
  await call('POST', `/rides/${ride.id}/cancel`, {}, O.token);
  r = await call('GET', '/rewards', null, O.token, F);
  ok(r.rider.left === 3, 'old-app ride did not touch the offer');
  await call('PUT', '/admin/rewards/settings', { riderAmount: 1000 }, A);
  const near = { name: 'Near', lat: pickup.lat + 0.004, lng: pickup.lng };
  ride = await book(O, 'bike', {}, F, pickup, near);
  ok(ride && ride.fare === 50 && ride.discount === ride.fareFull - 50, `cap: Rs 1000 offer on a Rs ${ride && ride.fareFull} bike ride -> rider still pays Rs 50, never negative`);
  await call('POST', `/rides/${ride.id}/cancel`, {}, O.token);
  await call('PUT', '/admin/rewards/settings', { riderEnabled: false, riderAmount: 150 }, A);
  est = await call('POST', '/fare/estimate', { pickup, drop }, O.token, F);
  r = await call('GET', '/rewards', null, O.token, F);
  ok(!est.reward && !r.rider.active, 'rider offer switched off by admin: no discount');
  await call('PUT', '/admin/rewards/settings', { riderEnabled: true }, A);

  // ---- captain challenge ----
  await call('PUT', '/admin/rewards/settings', { captainMaxPerRider: 2, captainMinKm: 0.5 }, A);
  r = await call('GET', '/rewards', null, C.token, F);
  const ch0 = r.captain && r.captain.challenge;
  ok(ch0 && ch0.enabled && ch0.period === 'week' && typeof ch0.count === 'number' && ch0.tiers.length === 3, `captain challenge visible (week, ${ch0 && ch0.count} counted so far)`);
  const base = ch0.count;
  await call('PUT', '/admin/rewards/settings', { captainTiers: [{ rides: base + 2, bonus: 100 }, { rides: base + 3, bonus: 150 }] }, A);
  const X1 = await login('0323', 'Challenge Rider One'), X2 = await login('0324', 'Challenge Rider Two');
  const e0 = await call('GET', '/captain/earnings', null, C.token);
  i = mark();
  done = await finish(await book(X1, 'car', {}, {}));
  ok(!done.celebrate, 'challenge: 1 ride, no bonus yet');
  done = await finish(await book(X1, 'car', {}, {}));
  ok(done.celebrate && done.celebrate.bonuses.length === 1 && done.celebrate.bonuses[0].amount === 100, 'challenge: tier 1 reached -> Rs 100 bonus + celebrate flag');
  done = await finish(await book(X1, 'car', {}, {}));
  ok(!done.celebrate, 'challenge: 3rd ride with the same rider does not count (max 2 per rider)');
  r = await call('GET', '/rewards', null, C.token, F);
  ok(r.captain.challenge.count === base + 2 && r.captain.challenge.next && r.captain.challenge.next.left === 1, 'challenge progress: 1 ride to next tier');
  done = await finish(await book(X2, 'car', {}, {}));
  ok(done.celebrate && done.celebrate.bonuses[0].amount === 150, 'challenge: tier 2 with another rider -> Rs 150');
  done = await finish(await book(X2, 'car', {}, {}));
  ok(!done.celebrate, 'challenge: past the last tier, no more bonus');
  r = await call('GET', '/rewards', null, C.token, F);
  ok(r.captain.challenge.done && r.captain.challenge.credited === 250 && r.captain.history.length === 2 && r.captain.due.bonusDue === 250, 'each tier credited once; Rs 250 bonus owed to captain');
  if (mock) {
    await new Promise(res => setTimeout(res, 300));
    const pb = pushes(i, tC, 'bonusEarned');
    ok(pb.length === 2 && pb[0].title.includes('Rs 100') && pb[1].title.includes('Rs 150'), 'push: "Bonus unlocked" for each tier');
  }
  const e1 = await call('GET', '/captain/earnings', null, C.token);
  ok(e1.today.bonus - e0.today.bonus === 250 && e1.today.net === e1.today.gross - e1.today.commission + e1.today.bonus, 'earnings: bonus shown and added to net');
  const sum3 = await call('GET', '/captain/commission', null, C.token);
  ok(sum3.rewards.bonusDue === 250 && sum3.online.shareDue >= sum3.rewards.due && sum3.earnings.bonuses >= 250, 'commission summary: bonus in "SkarduRide owes you"');
  ok(!sum3.overdue || sum3.overdue.owed <= Math.max(0, sum3.commission.payable - sum3.online.shareDue), 'overdue nets rewards owed against commission');

  // ---- payouts settle discounts + bonuses (from SkarduRide's share) ----
  r = await call('GET', '/admin/payouts', null, A);
  const pc = (r.captains || []).find(c => String(c.id) === String(C.user.id));
  ok(pc && pc.discounts >= 300 && pc.bonuses === 250 && pc.share === pc.rideShare + pc.discounts + pc.bonuses, `payout list: discounts Rs ${pc && pc.discounts} + bonuses Rs ${pc && pc.bonuses} included`);
  r = await call('POST', '/admin/payouts', { captainId: C.user.id, method: 'cash', offsetCommission: true, note: 'rewards' }, A);
  ok(r.ok && r.payout.share === pc.share && r.payout.amount === pc.share - r.payout.offset, 'payout recorded with commission offset');
  const sum4 = await call('GET', '/captain/commission', null, C.token);
  ok(sum4.rewards.due === 0 && sum4.online.shareDue === 0 && sum4.online.payouts[0].bonuses === 250 && sum4.online.payouts[0].discounts === pc.discounts, 'after payout: nothing owed, payout shows discounts + bonuses');
  r = await call('GET', '/rewards', null, C.token, F);
  ok(r.captain.history.every(h => h.paid), 'bonus history: paid');

  // ---- admin report + owner earnings ----
  r = await call('GET', '/admin/rewards/report?period=today', null, A);
  const rr = r.riders && r.riders.find(x => String(x.id) === String(R.user.id));
  const rc = r.captains && r.captains.find(x => String(x.id) === String(C.user.id));
  ok(r.totals && r.totals.discounts >= 450 && r.totals.bonuses >= 250 && r.totals.discountRides >= 3, `report: discounts Rs ${r.totals && r.totals.discounts}, bonuses Rs ${r.totals && r.totals.bonuses}`);
  ok(rr && rr.rides === 3 && rr.discount === 450 && rr.usedAll === 3 && rr.of === 3, 'report: per-rider usage 3/3, Rs 450');
  ok(rc && rc.amount === 250 && rc.paid === 250 && rc.tiers.length === 2, 'report: per-captain bonuses');
  ok(r.challenge && r.challenge.captains.some(x => String(x.id) === String(C.user.id)), 'report: live challenge progress');
  r = await call('GET', '/admin/rewards/report');
  ok(r.status === 401, 'report needs admin');
  r = await call('GET', '/admin/earnings?period=today', null, A);
  const t = r.periods && r.periods.today;
  ok(t && t.discounts >= 450 && t.bonuses >= 250 && t.net === t.earned - t.discounts - t.bonuses, 'owner earnings: net = commission - discounts - bonuses');

  // captain bonus switched off
  await call('PUT', '/admin/rewards/settings', { captainEnabled: false, captainTiers: [{ rides: 1, bonus: 50 }] }, A);
  const X3 = await login('0325', 'Challenge Rider Three');
  done = await finish(await book(X3, 'car', {}, {}));
  ok(!done.celebrate, 'captain challenge switched off: no bonus');
  r = await call('PUT', '/admin/rewards/settings', DEF, A);
  ok(r.settings && r.settings.captainEnabled && r.settings.captainTiers[0].rides === 10, 'defaults restored');

  // old apps: discounted ride still reads like before (fare = amount to collect / pay)
  const oldView = (await call('GET', '/rides/history?as=captain', null, C.token)).rides.find(x => x.discount === 150);
  ok(oldView && oldView.fare === oldView.fareFull - 150 && oldView.passenger && oldView.captain, 'old apps: fare is the amount the rider pays; new fields are extra');

  if (mock) { await call('POST', '/push/unregister', { token: tC }, C.token); mock.srv.close(); }
};
