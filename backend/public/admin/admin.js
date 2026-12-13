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
  $('feeFilter').onchange = () => load();
  $('feeSettingsBtn').onclick = () => openFeeSettings();
  $('feeClose').onclick = closeFee;
  $('feeModal').addEventListener('click', e => { if (e.target.id === 'feeModal') closeFee(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeFee(); });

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


  // ---------- driver monthly fee (marked paid manually) ----------
  const METHOD_LABEL = { easypaisa: 'Easypaisa', jazzcash: 'JazzCash', cash: 'Cash', bank: 'Bank transfer', other: 'Other' };
  const day = d => (d ? new Date(d).toLocaleDateString('en-PK', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  const monthName = m => { const [y, mo] = String(m || '').split('-'); return y && mo ? new Date(Date.UTC(+y, +mo - 1, 15)).toLocaleDateString('en-PK', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—'; };
  const pkToday = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  let feeDrivers = [];
  let feeDefault = 1000;
  function feeText(f) {
    if (!f) return '—';
    if (f.status === 'paid') return `Paid until ${day(f.paidUntil)}<br>${f.daysLeft} day${f.daysLeft === 1 ? '' : 's'} left`;
    if (f.neverPaid) return 'Never paid';
    return `Expired ${day(f.paidUntil)}<br>${f.daysOverdue} day${f.daysOverdue === 1 ? '' : 's'} ago`;
  }
  function setFeeCount(n) { const el = $('feeCount'); el.textContent = n; el.classList.toggle('hidden', !n); }
  function closeFee() { $('feeModal').classList.add('hidden'); $('feeDetail').innerHTML = ''; }
  function openFeeModal(html, wide) { $('feeDetail').innerHTML = html; $('feeModal').querySelector('.modal-card').classList.toggle('narrow', !wide); $('feeModal').classList.remove('hidden'); }

  async function openFeeSettings() {
    openFeeModal('<p>Loading…</p>');
    try {
      const { settings: s, graceDays } = await api('/admin/fees/settings');
      openFeeModal(`
        <h3>Driver fee settings</h3>
        <p class="muted">Drivers see the fee and these payment details in the app (Profile and Captain screen). After a driver pays, find them in the Drivers list and press <b>Mark paid</b>. Status turns <b>Due</b> when the paid period ends and <b>Overdue</b> after ${graceDays} days. Drivers are not blocked from going online.</p>
        <form id="feeSettingsForm" class="form">
          <label>Monthly fee (PKR)<input name="monthlyFeePkr" type="number" min="0" max="100000" step="1" required value="${esc(s.monthlyFeePkr)}" /></label>
          <label>Account / merchant name<input name="accountName" maxlength="80" placeholder="e.g. SkarduRide (Easypaisa merchant)" value="${esc(s.accountName)}" /></label>
          <label class="full">Account number / till ID<input name="accountNumber" maxlength="40" placeholder="e.g. 03XX-XXXXXXX or merchant till ID" value="${esc(s.accountNumber)}" /></label>
          <label class="full">Payment instructions shown to drivers<textarea name="instructions" maxlength="1000">${esc(s.instructions)}</textarea></label>
        </form>
        <div class="form-actions"><span id="feeSetErr" class="error"></span><button class="ghost" data-fee-cancel>Cancel</button><button class="btn" id="feeSetSave">Save settings</button></div>
        ${s.updatedAt ? `<p class="muted small">Last saved ${when(s.updatedAt)}</p>` : '<p class="muted small">Using defaults (not saved yet)</p>'}`);
      $('feeSetSave').onclick = async () => {
        const f = new FormData($('feeSettingsForm'));
        const body = Object.fromEntries(f.entries()); body.monthlyFeePkr = Number(body.monthlyFeePkr);
        try { await api('/admin/fees/settings', { method: 'PUT', body: JSON.stringify(body) }); closeFee(); load(); }
        catch (err) { $('feeSetErr').textContent = err.message; }
      };
    } catch (err) { openFeeModal(`<p class="error">${esc(err.message)}</p>`); }
  }

  function openMarkPaid(id) {
    const d = feeDrivers.find(x => x.id === id);
    if (!d) return;
    const f = d.fee || {};
    const startsAt = f.status === 'paid' ? `Extends from ${day(f.paidUntil)}` : 'Starts today';
    openFeeModal(`
      <h3>Mark fee paid</h3>
      <p class="muted">${esc(d.name)} · ${esc(d.phone)} · ${esc(d.vehicle?.plate || '')} — currently ${badge(f.status)}</p>
      <form id="payForm" class="form">
        <label>Months<select name="months">${[1, 2, 3, 4, 5, 6, 12].map(n => `<option value="${n}">${n} month${n > 1 ? 's' : ''}</option>`).join('')}</select></label>
        <label>Amount (PKR)<input name="amount" type="number" min="0" step="1" required value="${feeDefault}" /></label>
        <label>Method<select name="method">${Object.entries(METHOD_LABEL).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
        <label>Transaction ID (TID)<input name="reference" maxlength="60" placeholder="Easypaisa / JazzCash TID" /></label>
        <label>Payment date<input name="paidAt" type="date" value="${pkToday()}" max="${pkToday()}" /></label>
        <label>Period start <span class="hint">${startsAt}; change only to backdate</span><input name="startDate" type="date" /></label>
        <label>Marked by<input name="markedBy" maxlength="40" value="${esc(localStorage.getItem('skarduride.admin.name') || 'Admin')}" /></label>
        <label>Note<input name="note" maxlength="300" placeholder="Optional" /></label>
      </form>
      <div class="form-actions"><span id="payErr" class="error"></span><button class="ghost" data-fee-cancel>Cancel</button><button class="btn" id="paySave">Mark paid</button></div>`);
    const form = $('payForm');
    form.months.onchange = () => { form.amount.value = feeDefault * Number(form.months.value); };
    $('paySave').onclick = async () => {
      const body = Object.fromEntries(new FormData(form).entries());
      body.months = Number(body.months); body.amount = Number(body.amount);
      if (!body.startDate) delete body.startDate;
      if (!body.reference.trim() && body.method !== 'cash' && !confirm('No transaction ID entered. Mark paid anyway?')) return;
      localStorage.setItem('skarduride.admin.name', body.markedBy || 'Admin');
      $('paySave').disabled = true;
      try {
        const r = await api(`/admin/fees/${id}/pay`, { method: 'POST', body: JSON.stringify(body) });
        closeFee(); load();
        alert(`${d.name} is paid until ${day(r.driver.fee.paidUntil)}.`);
      } catch (err) { $('payErr').textContent = err.message; $('paySave').disabled = false; }
    };
  }

  async function openFeeHistory(id) {
    openFeeModal('<p>Loading…</p>');
    try {
      const { driver: d, history } = await api('/admin/fees/' + id);
      openFeeModal(`
        <h3>${esc(d.name)} — fee history</h3>
        <p class="muted">${esc(d.phone)} · ${esc(d.vehicle?.plate || '')} · ${badge(d.fee.status)} ${d.fee.paidUntil ? (d.fee.status === 'paid' ? 'paid until ' : 'expired ') + day(d.fee.paidUntil) : 'never paid'}</p>
        <div class="table-wrap"><table>${history.length ? `
          <tr><th>Month</th><th>Period</th><th>Amount</th><th>Method</th><th>TID</th><th>Paid</th><th>By</th><th></th></tr>
          ${history.map((p, i) => `<tr>
            <td>${monthName(p.month)}${p.months > 1 ? ` <small>+${p.months - 1}</small>` : ''}</td>
            <td><small>${day(p.periodStart)} → ${day(p.periodEnd)}</small></td>
            <td>${pkr(p.amount)}</td><td>${esc(METHOD_LABEL[p.method] || p.method)}</td><td>${esc(p.reference) || '—'}</td>
            <td>${day(p.paidAt)}${p.note ? `<br><small class="wrap">${esc(p.note)}</small>` : ''}</td><td>${esc(p.markedBy)}</td>
            <td>${i === 0 ? `<button class="mini danger" data-fee-undo="${esc(p.id)}" data-driver="${esc(d.id)}">Undo</button>` : ''}</td>
          </tr>`).join('')}` : '<tr><td class="empty">No payments recorded yet</td></tr>'}</table></div>
        <div class="form-actions"><button class="ghost" data-fee-cancel>Close</button><button class="btn" data-fee-pay="${esc(d.id)}">Mark paid</button></div>`, true);
    } catch (err) { openFeeModal(`<p class="error">${esc(err.message)}</p>`); }
  }

  document.addEventListener('click', async e => {
    if (e.target.closest('[data-fee-cancel]')) return closeFee();
    const pay = e.target.closest('[data-fee-pay]');
    if (pay) return openMarkPaid(pay.dataset.feePay);
    const hist = e.target.closest('[data-fee-history]');
    if (hist) return openFeeHistory(hist.dataset.feeHistory);
    const undo = e.target.closest('[data-fee-undo]');
    if (undo) {
      if (!confirm('Undo this payment? The paid-until date goes back to what it was before it was marked.')) return;
      try { await api(`/admin/fees/${undo.dataset.driver}/payments/${undo.dataset.feeUndo}`, { method: 'DELETE' }); openFeeHistory(undo.dataset.driver); load(); }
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
          ['Gross fares', pkr(s.grossPkr), true], ['Commission (10%)', pkr(s.commissionPkr), true],
        ];
        setKycCount(s.kycPending || 0); setFeeCount(s.feesDue || 0);
        cards.splice(3, 0, ['Drivers with fee due', s.feesDue || 0]);
        cards.splice(2, 0, ['KYC pending review', s.kycPending || 0]);
        $('stats').innerHTML = cards.map(([l, v, hl]) => `<div class="stat ${hl ? 'hl' : ''}"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('');
        $('latest').innerHTML = rideRows(r.rides.slice(0, 10));
      } else if (view === 'rides') {
        const st = $('rideStatus').value;
        $('rides').innerHTML = rideRows((await api('/admin/rides' + (st ? '?status=' + st : ''))).rides);
      } else if (view === 'users') {
        users = (await api('/admin/users')).users; renderUsers();
      } else if (view === 'captains') {
        const r = await api('/admin/fees?filter=' + $('feeFilter').value);
        feeDrivers = r.drivers; feeDefault = r.monthlyFeePkr;
        const c = r.counts;
        $('feeSummary').innerHTML = `<span>Monthly fee <b>${pkr(r.monthlyFeePkr)}</b></span> · <span><b>${c.paid}</b> paid</span> · <span><b>${c.due}</b> due</span> · <span><b>${c.overdue}</b> overdue</span> · <span>${c.all} drivers</span>`;
        $('captains').innerHTML = feeDrivers.length ? `
          <tr><th>Driver</th><th>Vehicle</th><th>KYC</th><th>Online</th><th>Monthly fee</th><th>Last payment</th><th></th></tr>
          ${feeDrivers.map(c => `<tr>
            <td>${esc(c.name)}<br><small>${esc(c.phone)}</small></td>
            <td><b>${esc(c.vehicle?.plate)}</b><br><small>${esc(c.vehicle?.type)} · ${esc(c.vehicle?.color)} ${esc(c.vehicle?.model)}</small></td>
            <td>${badge(c.kycStatus || 'not_submitted')}</td><td>${badge(c.online ? 'online' : 'offline')}<br><small>${when(c.lastSeen)}</small></td>
            <td>${badge(c.fee.status)}<br><small>${feeText(c.fee).replace('<br>', ' · ')}</small></td>
            <td>${c.lastPayment ? `${pkr(c.lastPayment.amount)} · ${esc(METHOD_LABEL[c.lastPayment.method] || c.lastPayment.method)}<br><small>${day(c.lastPayment.paidAt)}</small>` : '—'}</td>
            <td><button class="mini ok" data-fee-pay="${c.id}">Mark paid</button><button class="mini" data-fee-history="${c.id}">History</button></td>
          </tr>`).join('')}` : `<tr><td class="empty">${$('feeFilter').value === 'all' ? 'No drivers registered yet' : 'No drivers in this filter'}</td></tr>`;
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
        api('/admin/stats').then(s => { setKycCount(s.kycPending || 0); setFeeCount(s.feesDue || 0); }).catch(() => {});
      }
      $('updated').textContent = 'Updated ' + new Date().toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi' });
    } catch (err) { console.error(err); }
  }

  if (token) { show(true); load(); } else show(false);
  setInterval(() => { if (token && !document.hidden) load(); }, 15000);
})();
