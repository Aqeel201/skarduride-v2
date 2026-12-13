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
        setKycCount(s.kycPending || 0);
        cards.splice(2, 0, ['KYC pending review', s.kycPending || 0]);
        $('stats').innerHTML = cards.map(([l, v, hl]) => `<div class="stat ${hl ? 'hl' : ''}"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('');
        $('latest').innerHTML = rideRows(r.rides.slice(0, 10));
      } else if (view === 'rides') {
        const st = $('rideStatus').value;
        $('rides').innerHTML = rideRows((await api('/admin/rides' + (st ? '?status=' + st : ''))).rides);
      } else if (view === 'users') {
        users = (await api('/admin/users')).users; renderUsers();
      } else if (view === 'captains') {
        const caps = (await api('/admin/users?captains=1')).users;
        $('captains').innerHTML = caps.length ? `
          <tr><th>Name</th><th>Phone</th><th>Vehicle</th><th>Plate</th><th>KYC</th><th>Status</th><th>Rating</th><th>Last seen</th></tr>
          ${caps.map(c => `<tr>
            <td>${esc(c.name)}</td><td>${esc(c.phone)}</td>
            <td>${esc(c.vehicle?.type)} · ${esc(c.vehicle?.color)} ${esc(c.vehicle?.model)}</td><td>${esc(c.vehicle?.plate)}</td>
            <td>${badge(c.kyc?.status || 'not_submitted')}</td><td>${badge(c.online ? 'online' : 'offline')}</td><td>★ ${c.rating} (${c.ratingCount})</td><td>${when(c.lastSeen)}</td>
          </tr>`).join('')}` : '<tr><td class="empty">No captains registered yet</td></tr>';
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
        api('/admin/stats').then(s => setKycCount(s.kycPending || 0)).catch(() => {});
      }
      $('updated').textContent = 'Updated ' + new Date().toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi' });
    } catch (err) { console.error(err); }
  }

  if (token) { show(true); load(); } else show(false);
  setInterval(() => { if (token && !document.hidden) load(); }, 15000);
})();
