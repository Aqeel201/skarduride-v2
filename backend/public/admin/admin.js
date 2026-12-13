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
  $('userSearch').oninput = () => renderUsers();

  const rideRows = rides => rides.length ? `
    <tr><th>Time</th><th>Status</th><th>Passenger</th><th>Captain</th><th>Route</th><th>Type</th><th>Km</th><th>Fare</th><th>Rating</th></tr>
    ${rides.map(r => `<tr>
      <td>${when(r.createdAt)}</td><td>${badge(r.status)}</td>
      <td>${esc(r.passenger?.name)}<br><small>${esc(r.passenger?.phone)}</small></td>
      <td>${r.captain ? `${esc(r.captain.name)}<br><small>${esc(r.captain.vehicle?.plate)}</small>` : '—'}</td>
      <td class="wrap">${esc(r.pickup?.name)} → ${esc(r.drop?.name)}</td>
      <td>${esc(r.vehicleType)}</td><td>${r.distanceKm != null ? r.distanceKm.toFixed(1) : "—"}</td><td>${pkr(r.fare)}</td><td>${r.rating ? '★ ' + r.rating : '—'}</td>
    </tr>`).join('')}` : '<tr><td class="empty">Abhi koi ride nahi</td></tr>';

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
      </tr>`).join('')}` : '<tr><td class="empty">Koi user nahi mila</td></tr>';
  }

  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-block]');
    if (!b) return;
    const block = b.dataset.to === 'true';
    if (block && !confirm('Is user ko block karein? Wo app use nahi kar sakega.')) return;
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
          <tr><th>Name</th><th>Phone</th><th>Vehicle</th><th>Plate</th><th>Status</th><th>Rating</th><th>Last seen</th></tr>
          ${caps.map(c => `<tr>
            <td>${esc(c.name)}</td><td>${esc(c.phone)}</td>
            <td>${esc(c.vehicle?.type)} · ${esc(c.vehicle?.color)} ${esc(c.vehicle?.model)}</td><td>${esc(c.vehicle?.plate)}</td>
            <td>${badge(c.online ? 'online' : 'offline')}</td><td>★ ${c.rating} (${c.ratingCount})</td><td>${when(c.lastSeen)}</td>
          </tr>`).join('')}` : '<tr><td class="empty">Abhi koi captain registered nahi</td></tr>';
      }
      $('updated').textContent = 'Updated ' + new Date().toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi' });
    } catch (err) { console.error(err); }
  }

  if (token) { show(true); load(); } else show(false);
  setInterval(() => { if (token && !document.hidden) load(); }, 15000);
})();
