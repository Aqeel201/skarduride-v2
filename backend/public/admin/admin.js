(() => {
  const TOKEN_KEY = 'skarduride.admin';
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pkr = n => 'Rs ' + Math.round(n || 0).toLocaleString('en-PK');
  const when = d => (d ? new Date(d).toLocaleString('en-PK', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—');
  const badge = s => `<span class="badge s-${esc(s)}">${esc(s)}</span>`;
  let token = localStorage.getItem(TOKEN_KEY);
  let view = 'dashboard';
  let users = [];

  async function api(path, opts = {}) {
    const res = await fetch('/api' + path, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { logout(); throw new Error(data.error || 'Login required'); }
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  function show(loggedIn) {
    $('login').classList.toggle('hidden', loggedIn);
    $('app').classList.toggle('hidden', !loggedIn);
  }
  function logout() { token = null; localStorage.removeItem(TOKEN_KEY); show(false); }

  $('loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    $('loginError').textContent = '';
    try {
      const r = await api('/admin/login', { method: 'POST', body: JSON.stringify({ password: $('password').value }) });
      token = r.token; localStorage.setItem(TOKEN_KEY, token); $('password').value = '';
      show(true); load();
    } catch (err) { $('loginError').textContent = err.message; }
  });
  $('logout').onclick = logout;

  document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('nav button').forEach(x => x.classList.toggle('active', x === b));
    view = b.dataset.view;
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('hidden', v.id !== 'view-' + view));
    load();
  }));
  $('rideStatus').onchange = () => load();
  $('kycStatus').onchange = () => load();
  $('kycClose').onclick = closeKyc;
  $('kycModal').addEventListener('click', e => { if (e.target.id === 'kycModal') closeKyc(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeKyc(); });
  $('userSearch').oninput = () => renderUsers();
  $('payStatus').onchange = () => load();
  $('paySettingsBtn').onclick = () => openPaySettings();
  $('payClose').onclick = closePay;
  $('payModal').addEventListener('click', e => { if (e.target.id === 'payModal') closePay(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closePay(); });

  const rideRows = rides => rides.length ? `
    <tr><th>Time</th><th>Status</th><th>Passenger</th><th>Captain</th><th>Route</th><th>Type</th><th>Km</th><th>Fare</th><th>Rating</th></tr>
    ${rides.map(r => `<tr>
      <td>${when(r.createdAt)}</td><td>${badge(r.status)}</td>
      <td>${esc(r.passenger?.name)}<br><small>${esc(r.passenger?.phone)}</small></td>
      <td>${r.captain ? `${esc(r.captain.name)}<br><small>${esc(r.captain.vehicle?.plate)}</small>` : '—'}</td>
      <td class="wrap">${esc(r.pickup?.name)} → ${esc(r.drop?.name)}</td>
      <td>${esc(r.vehicleType)}</td><td>${r.distanceKm != null ? r.distanceKm.toFixed(1) : "—"}</td><td>${pkr(r.fare)}</td><td>${r.rating ? '★ ' + r.rating : '—'}</td>
    </tr>`).join('')}` : '<tr><td class="empty">No rides yet</td></tr>';

  function renderUsers() {
    const q = $('userSearch').value.trim().toLowerCase();
    const list = users.filter(u => !q || u.name.toLowerCase().includes(q) || u.phone.includes(q));
    $('users').innerHTML = list.length ? `
      <tr><th>Name</th><th>Phone</th><th>Role</th><th>Rating</th><th>Joined</th><th></th></tr>
      ${list.map(u => `<tr>
        <td>${esc(u.name)}</td><td>${esc(u.phone)}</td>
        <td>${u.isCaptain ? 'Captain' : 'Passenger'} ${u.blocked ? badge('blocked') : ''}</td>
        <td>★ ${u.rating} (${u.ratingCount})</td><td>${when(u.createdAt)}</td>
        <td><button class="mini ${u.blocked ? '' : 'danger'}" data-block="${u.id}" data-to="${!u.blocked}">${u.blocked ? 'Unblock' : 'Block'}</button></td>
      </tr>`).join('')}` : '<tr><td class="empty">No users found</td></tr>';
  }

  // ---------- driver KYC ----------
  const DOCS = [['cnicFront', 'CNIC front'], ['cnicBack', 'CNIC back'], ['selfie', 'Selfie'], ['license', 'Driving licence'], ['vehicleReg', 'Vehicle registration']];
  let blobUrls = [];
  function setKycCount(n) {
    const el = $('kycCount');
    el.textContent = n; el.classList.toggle('hidden', !n);
  }
  function closeKyc() {
    $('kycModal').classList.add('hidden');
    $('kycDetail').innerHTML = '';
    blobUrls.forEach(u => URL.revokeObjectURL(u)); blobUrls = [];
  }
  // KYC photos are only served to an authenticated admin, so they are fetched with the token and shown as blob URLs.
  async function loadImage(id, kind, el) {
    try {
      const res = await fetch(`/api/admin/kyc/${id}/image/${kind}`, { headers: { Authorization: 'Bearer ' + token } });
      if (res.status === 401) { logout(); return; }
      if (!res.ok) { el.outerHTML = '<div class="missing">Not uploaded</div>'; return; }
      const url = URL.createObjectURL(await res.blob()); blobUrls.push(url);
      el.src = url; el.onclick = () => window.open(url, '_blank');
    } catch (e) { el.outerHTML = '<div class="missing">Could not load</div>'; }
  }
  async function openKyc(id) {
    closeKyc();
    $('kycModal').classList.remove('hidden');
    $('kycDetail').innerHTML = '<p>Loading…</p>';
    try {
      const { driver: d, images } = await api('/admin/kyc/' + id);
      const has = k => images.some(i => i.kind === k);
      $('kycDetail').innerHTML = `
        <h3>${esc(d.fullName || d.name)}</h3> ${badge(d.kycStatus)}
        ${d.kycStatus === 'rejected' && d.reason ? `<div class="reason">Rejected: ${esc(d.reason)}</div>` : ''}
        <div class="kv">
          <div>Full name (CNIC)</div><div>${esc(d.fullName) || '—'}</div>
          <div>CNIC number</div><div>${esc(d.cnic) || '—'}</div>
          <div>Account name</div><div>${esc(d.name)}</div>
          <div>Phone</div><div>${esc(d.phone)}${d.email ? ' · ' + esc(d.email) : ''}</div>
          <div>Vehicle</div><div>${esc(d.vehicle?.type)} · ${esc(d.vehicle?.color)} ${esc(d.vehicle?.model)}</div>
          <div>Number plate</div><div><b>${esc(d.vehicle?.plate) || '—'}</b></div>
          <div>Submitted</div><div>${when(d.submittedAt)}</div>
          <div>Reviewed</div><div>${when(d.reviewedAt)}</div>
          <div>Account created</div><div>${when(d.createdAt)}</div>
        </div>
        <div class="docs">${DOCS.map(([k, label]) => `<div class="doc"><div class="t">${label}</div>${has(k) ? `<img data-kind="${k}" alt="${label}" />` : '<div class="missing">Not uploaded</div>'}</div>`).join('')}</div>
        ${['pending', 'approved'].includes(d.kycStatus) ? `<div class="actions">
          ${d.kycStatus === 'pending' ? `<button class="btn" data-kyc-approve="${d.id}">Approve driver</button>` : ''}
          <textarea id="rejectReason" maxlength="300" placeholder="Reason for rejection (shown to the driver), e.g. CNIC back photo is blurry"></textarea>
          <button class="btn danger" data-kyc-reject="${d.id}">${d.kycStatus === 'approved' ? 'Revoke approval' : 'Reject'}</button>
        </div>` : ''}`;
      $('kycDetail').querySelectorAll('img[data-kind]').forEach(img => loadImage(d.id, img.dataset.kind, img));
    } catch (err) { $('kycDetail').innerHTML = `<p class="error">${esc(err.message)}</p>`; }
  }

  document.addEventListener('click', async e => {
    const open = e.target.closest('[data-kyc-open]');
    if (open) return openKyc(open.dataset.kycOpen);
    const ap = e.target.closest('[data-kyc-approve]');
    if (ap) {
      if (!confirm('Approve this driver? They will be able to go online and accept rides.')) return;
      try { await api(`/admin/kyc/${ap.dataset.kycApprove}/approve`, { method: 'POST' }); closeKyc(); load(); }
      catch (err) { alert(err.message); }
      return;
    }
    const rj = e.target.closest('[data-kyc-reject]');
    if (rj) {
      const reason = ($('rejectReason')?.value || '').trim();
      if (reason.length < 3) { alert('Please write a reason so the driver knows what to fix.'); $('rejectReason')?.focus(); return; }
      try { await api(`/admin/kyc/${rj.dataset.kycReject}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }); closeKyc(); load(); }
      catch (err) { alert(err.message); }
      return;
    }
    const b = e.target.closest('[data-block]');
    if (!b) return;
    const block = b.dataset.to === 'true';
    if (block && !confirm('Block this user? They will no longer be able to use the app.')) return;
    try { await api(`/admin/users/${b.dataset.block}/block`, { method: 'POST', body: JSON.stringify({ blocked: block }) }); load(); }
    catch (err) { alert(err.message); }
  });


  // ---------- commission payments (Easypaisa TID review, Safepay auto) ----------
  const METHOD_LABEL = { easypaisa: 'Easypaisa', safepay: 'Card (Safepay)' };
  let payments = [];
  function setPayCount(n) { const el = $('payCount'); el.textContent = n; el.classList.toggle('hidden', !n); }
  function closePay() { $('payModal').classList.add('hidden'); $('payDetail').innerHTML = ''; }
  function openPayModal(html) { $('payDetail').innerHTML = html; $('payModal').classList.remove('hidden'); }

  async function openPaySettings() {
    openPayModal('<p>Loading…</p>');
    try {
      const { settings: s, safepay } = await api('/admin/commission/settings');
      openPayModal(`
        <h3>Commission settings</h3>
        <p class="muted">Captains owe this share of each completed ride's fare. A new rate applies to rides completed after you save it; past rides keep the rate they were completed at. There is no monthly fee.</p>
        <form id="paySettingsForm" class="form">
          <label>Commission (% of fare)<input name="ratePct" type="number" min="0" max="50" step="0.5" required value="${esc(s.ratePct)}" /></label>
          <label>Easypaisa account name<input name="easypaisaName" maxlength="60" value="${esc(s.easypaisaName)}" /></label>
          <label>Easypaisa number<input name="easypaisaNumber" maxlength="11" placeholder="03XXXXXXXXX" value="${esc(s.easypaisaNumber)}" /></label>
        </form>
        <p class="muted small">Card payments (Safepay): <b>${safepay.enabled ? 'ON (' + esc(safepay.env) + ')' : 'OFF'}</b>. Controlled by the SAFEPAY_ENABLED env var in Vercel.</p>
        <div class="form-actions"><span id="paySetErr" class="error"></span><button class="ghost" data-pay-cancel>Cancel</button><button class="btn" id="paySetSave">Save settings</button></div>`);
      $('paySetSave').onclick = async () => {
        const body = Object.fromEntries(new FormData($('paySettingsForm')).entries()); body.ratePct = Number(body.ratePct);
        try { await api('/admin/commission/settings', { method: 'PUT', body: JSON.stringify(body) }); closePay(); load(); }
        catch (err) { $('paySetErr').textContent = err.message; }
      };
    } catch (err) { openPayModal(`<p class="error">${esc(err.message)}</p>`); }
  }
  function openReject(id) {
    const p = payments.find(x => x.id === id); if (!p) return;
    openPayModal(`
      <h3>Reject payment</h3>
      <p class="muted">${esc(p.captain?.name)} · ${pkr(p.amount)} · TID <b>${esc(p.tid || '—')}</b></p>
      <form id="rejForm" class="form"><label>Reason (the captain sees this)<input name="reason" maxlength="300" placeholder="e.g. TID not found in Easypaisa" required /></label></form>
      <div class="form-actions"><span id="rejErr" class="error"></span><button class="ghost" data-pay-cancel>Cancel</button><button class="btn danger" id="rejSave">Reject</button></div>`);
    $('rejSave').onclick = async () => {
      try { await api(`/admin/commission/payments/${id}/reject`, { method: 'POST', body: JSON.stringify({ reason: $('rejForm').reason.value }) }); closePay(); load(); }
      catch (err) { $('rejErr').textContent = err.message; }
    };
  }
  document.addEventListener('click', async e => {
    if (e.target.closest('[data-pay-cancel]')) return closePay();
    const rej = e.target.closest('[data-pay-reject]');
    if (rej) return openReject(rej.dataset.payReject);
    const ap = e.target.closest('[data-pay-approve]');
    if (ap) {
      const p = payments.find(x => x.id === ap.dataset.payApprove);
      if (!p || !confirm(`Approve ${pkr(p.amount)} from ${p.captain?.name || 'captain'}?\nTID ${p.tid || '—'}\n\nOnly approve after you see this payment in your Easypaisa account.`)) return;
      try { const r = await api(`/admin/commission/payments/${p.id}/approve`, { method: 'POST' }); load(); alert(`Approved. ${p.captain?.name || 'Captain'} now owes ${pkr(r.captainOwed)}.`); }
      catch (err) { alert(err.message); }
    }
  });

  async function load() {
    try {
      if (view === 'dashboard') {
        const [s, r] = await Promise.all([api('/admin/stats'), api('/admin/rides')]);
        const cards = [
          ['Total users', s.users], ['Captains', s.captains], ['Online captains', s.onlineCaptains],
          ['Active rides', s.active], ['Rides (24h)', s.rides24h], ['Total rides', s.rides],
          ['Completed', s.completed], ['Cancelled', s.cancelled],
          ['Gross fares', pkr(s.grossPkr), true], [`Commission (${s.commissionRatePct}%)`, pkr(s.commissionPkr), true],
          ['Commission owed', pkr(s.commissionOwedPkr), true], ['Commission paid', pkr(s.commissionPaidPkr), true],
        ];
        setKycCount(s.kycPending || 0); setPayCount(s.paymentsPending || 0);
        cards.splice(3, 0, ['Payments to review', s.paymentsPending || 0]);
        cards.splice(2, 0, ['KYC pending review', s.kycPending || 0]);
        $('stats').innerHTML = cards.map(([l, v, hl]) => `<div class="stat ${hl ? 'hl' : ''}"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('');
        $('latest').innerHTML = rideRows(r.rides.slice(0, 10));
      } else if (view === 'rides') {
        const st = $('rideStatus').value;
        $('rides').innerHTML = rideRows((await api('/admin/rides' + (st ? '?status=' + st : ''))).rides);
      } else if (view === 'users') {
        users = (await api('/admin/users')).users; renderUsers();
      } else if (view === 'payments') {
        const st = $('payStatus').value;
        const [r, ov] = await Promise.all([api('/admin/commission/payments?status=' + st), api('/admin/commission/overview')]);
        payments = r.payments; setPayCount(r.counts.pending);
        const t = ov.totals;
        $('paySummary').innerHTML = `<span>Rate <b>${ov.ratePct}%</b> of fare</span> · <span>Owed <b>${pkr(t.owed)}</b></span> · <span>Paid <b>${pkr(t.paid)}</b></span> · <span>Under review <b>${pkr(t.pending)}</b></span> · <span><b>${r.counts.pending}</b> to review</span>`;
        $('payments').innerHTML = payments.length ? `
          <tr><th>Submitted</th><th>Captain</th><th>Amount</th><th>Method</th><th>TID</th><th>Owed then</th><th>Status</th><th></th></tr>
          ${payments.map(p => `<tr>
            <td>${when(p.createdAt)}</td>
            <td>${esc(p.captain?.name)}<br><small>${esc(p.captain?.phone)} · ${esc(p.captain?.vehicle?.plate || '')}</small></td>
            <td><b>${pkr(p.amount)}</b></td><td>${esc(METHOD_LABEL[p.method] || p.method)}${p.safepayEnv === 'sandbox' ? ' <small>(sandbox)</small>' : ''}</td>
            <td><b>${esc(p.tid || (p.tracker ? p.tracker.slice(0, 14) + '…' : '—'))}</b></td>
            <td>${p.owedAtSubmit != null ? pkr(p.owedAtSubmit) : '—'}</td>
            <td>${badge(p.status)}${p.reason ? `<br><small class="wrap">${esc(p.reason)}</small>` : ''}${p.reviewedAt ? `<br><small>${when(p.reviewedAt)}${p.reviewedBy === 'safepay' ? ' · auto' : ''}</small>` : ''}</td>
            <td>${p.status === 'pending' ? `<button class="mini ok" data-pay-approve="${p.id}">Approve</button><button class="mini danger" data-pay-reject="${p.id}">Reject</button>` : ''}</td>
          </tr>`).join('')}` : `<tr><td class="empty">${st === 'pending' ? 'No payments waiting for review' : 'Nothing here yet'}</td></tr>`;
        $('owedTable').innerHTML = ov.captains.length ? `
          <tr><th>Captain</th><th>Completed rides</th><th>Gross fares</th><th>Commission</th><th>Paid</th><th>Under review</th><th>Owed</th></tr>
          ${ov.captains.map(c => `<tr>
            <td>${esc(c.name)}<br><small>${esc(c.phone)}</small></td><td>${c.trips}</td><td>${pkr(c.gross)}</td><td>${pkr(c.total)}</td>
            <td>${pkr(c.paid)}</td><td>${c.pending ? pkr(c.pending) : '—'}</td><td>${c.owed ? `<b>${pkr(c.owed)}</b>` : badge('clear')}</td>
          </tr>`).join('')}` : '<tr><td class="empty">No completed rides yet, so nobody owes commission</td></tr>';
      }
      if (view === 'kyc') {
        const st = $('kycStatus').value;
        const r = await api('/admin/kyc?status=' + st);
        setKycCount(r.pending);
        $('kyc').innerHTML = r.drivers.length ? `
          <tr><th>Driver</th><th>CNIC</th><th>Phone</th><th>Vehicle</th><th>Plate</th><th>Status</th><th>${st === 'pending' ? 'Submitted' : 'Reviewed'}</th><th></th></tr>
          ${r.drivers.map(d => `<tr>
            <td>${esc(d.fullName || d.name)}${d.fullName && d.fullName !== d.name ? `<br><small>${esc(d.name)}</small>` : ''}</td>
            <td>${esc(d.cnic) || '—'}</td><td>${esc(d.phone)}</td>
            <td>${esc(d.vehicle?.type)} · ${esc(d.vehicle?.model)}</td><td>${esc(d.vehicle?.plate)}</td>
            <td>${badge(d.kycStatus)}${d.kycStatus === 'rejected' && d.reason ? `<br><small class="wrap">${esc(d.reason)}</small>` : ''}</td>
            <td>${when(st === 'pending' ? d.submittedAt : (d.reviewedAt || d.submittedAt))}</td>
            <td>${st === 'not_submitted' ? '' : `<button class="mini ${st === 'pending' ? 'ok' : ''}" data-kyc-open="${d.id}">${st === 'pending' ? 'Review' : 'View'}</button>`}</td>
          </tr>`).join('')}` : `<tr><td class="empty">${st === 'pending' ? 'No drivers waiting for review' : 'Nothing here yet'}</td></tr>`;
      } else if (view !== 'dashboard') {
        api('/admin/stats').then(s => { setKycCount(s.kycPending || 0); setPayCount(s.paymentsPending || 0); }).catch(() => {});
      }
      $('updated').textContent = 'Updated ' + new Date().toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi' });
    } catch (err) { console.error(err); }
  }

  if (token) { show(true); load(); } else show(false);
  setInterval(() => { if (token && !document.hidden) load(); }, 15000);
})();
