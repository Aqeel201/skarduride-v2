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
    if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { data, status: res.status });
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

  // Layout (2026-12 redesign): left sidebar, mobile drawer, collapse + theme toggle. UI only.
  const root = document.documentElement;
  const mobile = () => window.matchMedia('(max-width: 960px)').matches;
  const setDrawer = open => { document.body.classList.toggle('drawer-open', open); $('menuBtn').setAttribute('aria-expanded', String(open)); };
  $('menuBtn').onclick = () => setDrawer(!document.body.classList.contains('drawer-open'));
  $('scrim').onclick = () => setDrawer(false);
  $('collapseBtn').onclick = () => {
    const c = root.classList.toggle('side-collapsed');
    try { localStorage.setItem('skarduride.admin.collapsed', c ? '1' : '0'); } catch (e) {}
  };
  const isDark = () => root.dataset.theme ? root.dataset.theme === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  $('themeBtn').onclick = () => {
    root.dataset.theme = isDark() ? 'light' : 'dark';
    try { localStorage.setItem('skarduride.admin.theme', root.dataset.theme); } catch (e) {}
  };
  function go(name) {
    const b = document.querySelector(`nav button[data-view="${name}"]`);
    if (!b) return;
    document.querySelectorAll('nav button').forEach(x => x.classList.toggle('active', x === b));
    view = name;
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('hidden', v.id !== 'view-' + view));
    $('pageTitle').textContent = b.querySelector('.nl') ? b.querySelector('.nl').textContent : b.textContent.trim();
    if (mobile()) setDrawer(false);
    window.scrollTo(0, 0);
    load();
  }
  document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));
  document.querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', () => go(b.dataset.goto)));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') setDrawer(false); });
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

  // ---- Push notifications (broadcast) ----
  const AUD = { riders: 'Riders', captains: 'Captains', all: 'Everyone' };
  const pf = () => $('pushForm');
  function pushPreview() {
    const f = pf();
    $('pushTitleLen').textContent = f.title.value.length; $('pushBodyLen').textContent = f.body.value.length;
    $('pushPrevTitle').textContent = f.title.value || 'Title'; $('pushPrevBody').textContent = f.body.value || 'Your message';
    $('pushPrevApp').textContent = (f.audience.value === 'captains' ? 'SkarduRide Captain' : 'SkarduRide') + ' · now';
  }
  ['input', 'change'].forEach(ev => pf().addEventListener(ev, pushPreview));
  $('pushSend').onclick = async () => {
    const f = pf(), msg = $('pushMsg');
    msg.className = 'error'; msg.textContent = '';
    const who = f.audience.options[f.audience.selectedIndex].text;
    if (!confirm(`Send "${f.title.value}" to ${who}?`)) return;
    $('pushSend').disabled = true;
    try {
      const r = await api('/admin/push/broadcast', { method: 'POST', body: JSON.stringify({ audience: f.audience.value, title: f.title.value, body: f.body.value }) });
      const b = r.broadcast;
      msg.className = 'ok-text';
      msg.textContent = b.tokens ? `Sent to ${b.sent} of ${b.tokens} phone(s)${b.failed ? `, ${b.failed} failed` : ''}.` : 'Saved, but no phone has notifications turned on yet.';
      f.title.value = ''; f.body.value = ''; pushPreview(); load();
    } catch (err) { msg.textContent = err.message; }
    finally { $('pushSend').disabled = false; }
  };
  function renderPush(d) {
    const c = d.counts;
    $('pushCounts').innerHTML = `<span>Riders: <b>${c.riders.phones}</b> phone(s) on${c.riders.off ? ` · ${c.riders.off} off` : ''}</span> · <span>Captains: <b>${c.captains.phones}</b> phone(s) on${c.captains.off ? ` · ${c.captains.off} off` : ''}</span>${d.enabled ? '' : ' · <b>Sending is switched off (PUSH_ENABLED=false)</b>'}`;
    $('pushHistory').innerHTML = d.history.length ? `<tr><th>Sent</th><th>To</th><th>Title</th><th>Message</th><th>Phones</th><th>Delivered</th></tr>
      ${d.history.map(h => `<tr><td>${when(h.createdAt)}</td><td>${esc(AUD[h.audience] || h.audience)}</td><td><b>${esc(h.title)}</b></td><td class="wrap">${esc(h.body)}</td><td>${h.tokens}</td><td>${h.sent}${h.failed ? ` <small>(${h.failed} failed)</small>` : ''}</td></tr>`).join('')}`
      : '<tr><td class="empty">No announcements sent yet</td></tr>';
  }

  // v2.3 profile photos: signed media URLs from the API (same origin), initials when there is no photo.
  const AV_COLORS = ['#0E7C66', '#3E63DD', '#8E4EC6', '#D6409F', '#E5484D', '#C2410C', '#0D74CE', '#2F7D4F', '#6E56CF', '#AD5700'];
  const avColor = n => { let h = 0; for (const ch of String(n || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return AV_COLORS[h % AV_COLORS.length]; };
  const initials = n => { const p = String(n || '').trim().split(/\s+/).filter(Boolean); return p.length ? ((p[0][0] || '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase() : '?'; };
  const av = (u, size = 34) => u && u.avatarUrl
    ? `<img class="av" src="${esc(u.avatarUrl)}" alt="" loading="lazy" style="width:${size}px;height:${size}px" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'av ini',textContent:'${esc(initials(u && u.name))}',style:'width:${size}px;height:${size}px;background:${avColor(u && u.name)}'}))" />`
    : `<span class="av ini" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.38)}px;background:${avColor(u && u.name)}">${esc(initials(u && u.name))}</span>`;
  const person = (u, sub) => `<div class="who">${av(u)}<div>${esc(u && u.name)}${sub ? `<br><small>${sub}</small>` : ''}</div></div>`;
  const mb = b => (b / 1048576).toFixed(b >= 10 * 1048576 ? 0 : 1) + ' MB';
  // Dashboard KPI cards: computed only from /admin/stats (no new endpoints).
  const KPI_IC = {
    rides: '<path d="M5 17h14l-1.5-6.2A2 2 0 0 0 15.6 9H8.4a2 2 0 0 0-1.9 1.8L5 17Z"/><path d="M3 17h18v2H3z"/>',
    cap: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    day: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    money: '<path d="M12 2v20"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  };
  function kpiCards(s) {
    const n = x => Number(x || 0).toLocaleString('en-PK');
    const done = Number(s.completed || 0), canc = Number(s.cancelled || 0);
    const rate = done + canc ? Math.round((done / (done + canc)) * 100) : null;
    const capPct = s.captains ? Math.round((Number(s.onlineCaptains || 0) / s.captains) * 100) : 0;
    const k = [
      { ic: 'rides', tone: 'teal', l: 'Total rides', v: n(s.rides), sub: `${n(done)} completed · ${n(canc)} cancelled`, extra: rate == null ? '' : `<div class="meter" title="Completion rate"><i style="width:${rate}%"></i></div><div class="kpi-foot">${rate}% completion rate</div>` },
      { ic: 'cap', tone: 'green', l: 'Online captains', v: n(s.onlineCaptains), sub: `of ${n(s.captains)} captains`, extra: `<div class="meter" title="Captains online"><i style="width:${capPct}%"></i></div><div class="kpi-foot">${capPct}% online now</div>` },
      { ic: 'day', tone: 'blue', l: 'Rides (last 24h)', v: n(s.rides24h), sub: `${n(s.active)} active right now`, extra: `<div class="kpi-foot">${n(s.users)} users registered</div>` },
      { ic: 'money', tone: 'amber', l: `Commission (${s.commissionRatePct}%)`, v: pkr(s.commissionPkr), sub: `of ${pkr(s.grossPkr)} gross fares`, extra: `<div class="kpi-foot"><span class="dot ok"></span>Paid ${pkr(s.commissionPaidPkr)} <span class="dot warn"></span>Owed ${pkr(s.commissionOwedPkr)}</div>` },
    ];
    return k.map(c => `<div class="kpi tone-${c.tone}"><div class="kpi-top"><span class="kpi-l">${esc(c.l)}</span><span class="kpi-ic"><svg viewBox="0 0 24 24" aria-hidden="true">${KPI_IC[c.ic]}</svg></span></div><div class="kpi-v">${c.v}</div><div class="kpi-sub">${c.sub}</div>${c.extra}</div>`).join('');
  }
  function storageCard(st) {
    if (!st) return '';
    const pct = st.usedPct == null ? null : Math.min(100, st.usedPct);
    const k = st.kinds || {};
    const n = x => (k[x] ? k[x].count : 0);
    return `<div class="storage">
      <div class="storage-head"><b>Database storage</b><span>${st.dbBytes == null ? 'usage unknown' : `${mb(st.dbBytes)} of ${mb(st.limitBytes)} (${st.usedPct}%)`}</span></div>
      <div class="bar"><div style="width:${pct || 0}%;background:${pct >= st.quotaPct ? 'var(--danger)' : pct >= 70 ? 'var(--amber)' : 'var(--p)'}"></div></div>
      <div class="storage-foot">Photos & files ${mb(st.mediaBytes)} · ${n('avatar')} profile · ${n('vehicle')} vehicle · ${n('chatPhoto') + n('chatDoc')} chat · KYC photos ${mb(st.kycBytes)} (${st.kycCount})${pct != null && pct >= st.quotaPct ? ' · <b>uploads paused: storage almost full</b>' : ` · uploads stop at ${st.quotaPct}%`}</div>
    </div>`;
  }
  async function openUser(id) {
    openPayModal('<p>Loading…</p>');
    try {
      const { user: u, stats } = await api('/admin/users/' + id);
      const v = u.vehicle || {};
      openPayModal(`
        <div class="user-head">${av(u, 84)}<div><h3>${esc(u.name)}</h3><div class="muted">${esc(u.phone)}${u.email ? ' · ' + esc(u.email) : ''}</div>
          <div style="margin-top:6px">${u.isCaptain ? badge(u.kycStatus) : ''} ${u.blocked && !u.deletedAt ? badge('blocked') : ''} ${u.deletedAt ? '<span class="badge s-cancelled">deleted</span>' : ''}</div></div></div>
        <div class="kv">
          ${u.isCaptain ? `<div>Rating as captain</div><div>★ ${u.rating} (${u.ratingCount} ratings)</div>` : ''}
          <div>Rating as rider</div><div>${u.riderRatingCount ? `★ ${u.riderRating} (${u.riderRatingCount} ratings from captains)` : '<span class="muted">Not rated by captains yet</span>'}</div>
          <div>Rides taken</div><div>${stats.ridesTaken}${stats.cancelledByRider ? ` · ${stats.cancelledByRider} cancelled by them` : ''}</div>
          ${u.isCaptain ? `<div>Trips driven</div><div>${stats.tripsDriven}</div>
          <div>Vehicle</div><div>${esc(v.type)} · ${esc(v.color)} ${esc(v.model)} · <b>${esc(v.plate) || '—'}</b></div>` : ''}
          <div>Emergency contact</div><div>${u.emergencyContact ? `${esc(u.emergencyContact.name || '—')} · ${esc(u.emergencyContact.phone)}` : '—'}</div>
          <div>Joined</div><div>${when(u.createdAt)}</div>
          <div>Last seen</div><div>${when(u.lastSeen)}</div>
          ${u.deletedAt ? `<div>Deleted</div><div>${when(u.deletedAt)}</div>` : ''}
        </div>
        ${u.isCaptain ? `<div class="docs"><div class="doc"><div class="t">Vehicle photo</div>${u.vehiclePhotoUrl ? `<img src="${esc(u.vehiclePhotoUrl)}" alt="Vehicle" onclick="window.open(this.src,'_blank')" />` : '<div class="missing">Not added</div>'}</div>
          <div class="doc"><div class="t">Profile photo</div>${u.avatarUrl ? `<img src="${esc(u.avatarUrl)}" alt="Profile" onclick="window.open(this.src,'_blank')" />` : '<div class="missing">Not added</div>'}</div></div>` : ''}`);
    } catch (err) { openPayModal(`<p class="error">${esc(err.message)}</p>`); }
  }

  // v2.3 P4: chat count + report flag in the list; a click opens the ride with its chat transcript, reports and call log.
  const chatCell = c => !c || !c.count ? '<span class="muted">—</span>'
    : `💬 ${c.count}${c.reports ? ` <span class="badge s-cancelled" title="Reported">⚑ ${c.reports}</span>` : ''}`;
  // Dec 2026: stars the captain gave the rider (tags + comment on hover).
  const RIDER_TAGS = { polite: 'Polite', ready: 'Ready at pickup', respectful: 'Respectful', directions: 'Good directions', waiting: 'Kept me waiting', rude: 'Rude', wrongPin: 'Wrong pickup pin', mess: 'Left a mess' };
  const riderCell = r => r.riderRating && r.riderRating.stars
    ? `<span title="${esc([(r.riderRating.tags || []).map(x => RIDER_TAGS[x] || x).join(', '), r.riderRating.comment || ''].filter(Boolean).join(' · '))}">★ ${r.riderRating.stars}${(r.riderRating.tags || []).length || r.riderRating.comment ? ' 🏷' : ''}</span>`
    : r.riderRated ? '<span class="muted">skipped</span>' : '—';
  const rideRows = rides => rides.length ? `
    <tr><th>Time</th><th>Status</th><th>Passenger</th><th>Captain</th><th>Route</th><th>Type</th><th>Km</th><th>Fare</th><th>Payment</th><th>Rating</th><th>Rider rated</th><th>Chat</th></tr>
    ${rides.map(r => `<tr class="ride-row${r.chat && r.chat.reports ? ' flagged' : ''}" data-ride-open="${esc(r.id)}" title="Open ride details">
      <td>${when(r.createdAt)}</td><td>${badge(r.status)}</td>
      <td>${r.passenger ? person(r.passenger, esc(r.passenger.phone)) : '—'}</td>
      <td>${r.captain ? person(r.captain, esc(r.captain.vehicle?.plate)) : '—'}</td>
      <td class="wrap">${esc(r.pickup?.name)}${(r.stops || []).map(x => ` → <small>📍${esc(x.name)}</small>`).join('')} → ${esc(r.drop?.name)}${r.stops && r.stops.length ? `<br><small class="muted">${r.stops.length} stop${r.stops.length > 1 ? 's' : ''}${r.stopFee ? ' · fee ' + pkr(r.stopFee) : ''}</small>` : ''}</td>
      <td>${esc(r.vehicleType)}</td><td>${r.distanceKm != null ? r.distanceKm.toFixed(1) : "—"}</td><td>${pkr(r.fare)}${r.waitCharge ? `<br><small class="muted">incl. ⏱️ wait ${pkr(r.waitCharge)}</small>` : ''}${r.startOtp && r.startOtp.required ? `<br><small class="muted">🔐 ${r.startOtp.verified ? 'code ✓' : 'code'}</small>` : ''}${r.status === 'cancelled' && r.cancelledBy === 'system' ? '<br><small class="muted">auto-cancelled</small>' : ''}${r.safety ? `<br><small class="sg-tag">${r.safety.shared ? '🔗 shared' + (r.safety.views ? ' · ' + r.safety.views + ' views' : '') : ''}${r.safety.checkIns ? ' 🛡️ ' + r.safety.checkIns + ' check-in' + (r.safety.lastAnswer ? ' (' + esc(r.safety.lastAnswer) + ')' : '') : ''}</small>` : ''}${r.surge && r.surge.multiplier > 1 ? `<br><small class="sg-tag hi">⚡ ${r.surge.multiplier}x (normal ${pkr(r.surge.baseFare)})</small>` : ''}${r.offer && r.offer.baseFare && r.offer.amount !== r.offer.baseFare ? `<br><small class="sg-tag ${r.offer.amount < r.offer.baseFare ? 'lo' : 'hi'}">💬 offered ${pkr(r.offer.amount)} (normal ${pkr(r.offer.baseFare)})</small>` : ''}${r.reward && r.reward.kind === 'quiet' ? `<br><small class="sg-tag lo">🌙 quiet −${pkr(r.discount)}</small>` : ''}</td><td>${esc(r.payment?.method || 'cash')}${r.payment && r.payment.method !== 'cash' ? '<br>' + badge(r.payment.status) : ''}</td><td>${r.rating ? '★ ' + r.rating : '—'}</td>
      <td>${riderCell(r)}</td>
      <td>${chatCell(r.chat)}</td>
    </tr>`).join('')}` : '<tr><td class="empty">No rides yet</td></tr>';

  const dur = s => { s = Math.round(s || 0); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const CALL_TXT = { ended: 'Answered', declined: 'Declined', missed: 'Missed (no answer)', cancelled: 'Cancelled by caller', failed: 'Could not connect', ringing: 'Ringing', accepted: 'In progress' };
  function chatBubble(m, ride) {
    if (m.from === 'system') return `<div class="cl-sys">${esc(m.text)} · ${when(m.createdAt)}</div>`;
    const side = m.from === 'rider' ? 'l' : 'r';
    const who = m.senderName || (m.from === 'rider' ? ride.passenger?.name : ride.captain?.name) || m.from;
    let body = '';
    if (m.type === 'photo' && m.media) body = `<a href="${esc(m.media.url)}" target="_blank"><img src="${esc(m.media.url)}" alt="Photo" loading="lazy" /></a>${m.text ? `<div>${esc(m.text)}</div>` : ''}`;
    else if (m.type === 'doc' && m.media) body = `📄 <a href="${esc(m.media.url)}" target="_blank">${esc(m.media.name || 'Document')}</a> <small>(${Math.round((m.media.size || 0) / 1024)} KB)</small>`;
    else if (m.type === 'location' && m.location) body = `📍 <a href="https://www.google.com/maps/search/?api=1&query=${m.location.lat},${m.location.lng}" target="_blank">${esc(m.location.name || `${m.location.lat.toFixed(5)}, ${m.location.lng.toFixed(5)}`)}</a>`;
    else if (m.type === 'call' && m.call) body = `📞 ${esc(CALL_TXT[m.call.status] || m.call.status)}${m.call.status === 'ended' ? ' · ' + dur(m.call.durationS) : ''}`;
    else body = esc(m.text);
    const rep = (m.reports || []).length ? `<div class="cl-rep">⚑ Reported: ${m.reports.map(r => esc(r.reason)).join(', ')}</div>` : '';
    return `<div class="cl-msg ${side}${rep ? ' rep' : ''}"><div class="cl-who">${esc(who)} · ${m.from}${m.otherCaptain ? ' (earlier captain)' : ''}${m.quick ? ' · quick reply' : ''}</div><div class="cl-body">${body}</div>${rep}<div class="cl-time">${when(m.createdAt)}</div></div>`;
  }
  async function openRide(id) {
    openPayModal('<p>Loading…</p>');
    try {
      const { ride: r, messages, calls } = await api('/admin/rides/' + id + '/chat');
      const c = r.chat || {};
      const reported = messages.filter(m => (m.reports || []).length);
      openPayModal(`
        <h3>Ride ${badge(r.status)}</h3>
        <div class="muted">${when(r.createdAt)} · ${esc(r.pickup?.name)} → ${esc(r.drop?.name)} · ${pkr(r.fare)} · ${esc(r.payment?.method || 'cash')}</div>
        <div class="kv" style="margin-top:12px">
          <div>Rider</div><div>${r.passenger ? person(r.passenger, esc(r.passenger.phone)) : '—'}</div>
          <div>Captain</div><div>${r.captain ? person(r.captain, `${esc(r.captain.phone || '')} · ${esc(r.captain.vehicle?.plate || '')}`) : '—'}</div>
          <div>Captain rated rider</div><div>${r.riderRating && r.riderRating.stars ? `★ ${r.riderRating.stars}${(r.riderRating.tags || []).length ? ' · ' + r.riderRating.tags.map(x => esc(RIDER_TAGS[x] || x)).join(', ') : ''}${r.riderRating.comment ? ` · “${esc(r.riderRating.comment)}”` : ''}` : r.riderRated ? 'Skipped' : '—'}</div>
          <div>Chat</div><div>${messages.length} message(s) · ${c.status === 'open' ? 'open' : c.status === 'readonly' ? 'closed (read-only)' : 'none'}${c.reports ? ` · <b class="error">⚑ ${c.reports} report(s)</b>` : ''}</div>
        </div>
        ${reported.length || c.reports ? `<h4>Reports</h4><ul class="cl-reports">${reported.map(m => (m.reports || []).map(x => `<li><b>${esc(x.reason)}</b> · ${when(x.at)} · on ${m.from}'s message “${esc((m.text || m.type).slice(0, 80))}”</li>`).join('')).join('') || '<li>Whole chat reported (no single message)</li>'}</ul>` : ''}
        <h4>Calls</h4>
        ${calls.length ? `<table class="cl-calls"><tr><th>Time</th><th>From</th><th>Result</th><th>Length</th></tr>${calls.map(k => `<tr><td>${when(k.createdAt)}</td><td>${esc(k.from)}</td><td>${esc(CALL_TXT[k.status] || k.status)}${k.reason ? ` <small>(${esc(k.reason)})</small>` : ''}</td><td>${k.status === 'ended' ? dur(k.durationS) : '—'}</td></tr>`).join('')}</table>` : '<p class="muted">No in-app calls. Calls are audio only, peer-to-peer and never recorded.</p>'}
        <h4>Chat transcript</h4>
        <div class="chatlog">${messages.length ? messages.map(m => chatBubble(m, r)).join('') : '<p class="muted">No messages on this ride.</p>'}</div>`);
    } catch (err) { openPayModal(`<p class="error">${esc(err.message)}</p>`); }
  }

  function renderUsers() {
    const q = $('userSearch').value.trim().toLowerCase();
    const list = users.filter(u => !q || u.name.toLowerCase().includes(q) || u.phone.includes(q));
    $('users').innerHTML = list.length ? `
      <tr><th>Name</th><th>Phone</th><th>Role</th><th>Rating</th><th>As rider</th><th>Joined</th><th></th></tr>
      ${list.map(u => `<tr>
        <td><a href="#" class="userlink" data-user-open="${u.id}">${person(u)}</a></td><td>${esc(u.phone.startsWith('deleted-') ? '—' : u.phone)}</td>
        <td>${u.isCaptain ? 'Captain' : 'Passenger'} ${u.phone.startsWith('deleted-') ? '<span class="badge s-cancelled">deleted</span>' : u.blocked ? badge('blocked') : ''}</td>
        <td>${u.isCaptain ? `★ ${u.rating} (${u.ratingCount})` : '—'}</td><td>${u.riderRatingCount ? `★ ${u.riderRating} (${u.riderRatingCount})` : '—'}</td><td>${when(u.createdAt)}</td>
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
  // 19 Dec 2026 CNIC half-auto verification: what the server read from the photos + automatic checks.
  const AUTO_TXT = { looks_good: ['Looks good', 's-approved'], check: ['Check by hand', 's-pending'], problem: ['Problem found', 's-rejected'] };
  const autoBadge = a => a && AUTO_TXT[a.verdict] ? `<span class="badge ${AUTO_TXT[a.verdict][1]}" title="Auto-check score ${a.score}/100">${AUTO_TXT[a.verdict][0]}${a.facePct != null ? ' · face ' + a.facePct + '%' : ''}</span>` : '<span class="muted">—</span>';
  const ICON = { pass: '✓', warn: '!', fail: '✗' };
  function autoCard(d, a) {
    if (!a) return `<div class="auto"><div class="auto-h"><b>Auto-check</b><span class="muted">not run yet (applied before 19 Dec 2026)</span><button class="mini" data-kyc-auto="${d.id}">Run auto-check</button></div></div>`;
    if (a.error) return `<div class="auto"><div class="auto-h"><b>Auto-check</b><span class="muted">${esc(a.error)}</span><button class="mini" data-kyc-auto="${d.id}">Try again</button></div></div>`;
    const o = a.ocr || {};
    const same = (x, y) => x && y && String(x).replace(/\W/g, '').toLowerCase() === String(y).replace(/\W/g, '').toLowerCase();
    const row = (label, typed, read) => `<tr><td>${label}</td><td>${esc(typed) || '—'}</td><td class="${read ? (same(typed, read) ? 'ok' : typed ? 'diff' : '') : ''}">${esc(read) || '<span class="muted">not read</span>'}</td></tr>`;
    return `<div class="auto">
      <div class="auto-h"><b>Auto-check</b> ${autoBadge({ verdict: a.verdict, score: a.score })} <span class="muted">score ${a.score}/100 · ${when(a.ranAt)}</span>
        <button class="mini" data-kyc-auto="${d.id}">Re-run</button></div>
      ${a.face && a.face.pct != null ? `<div class="face"><div class="bar"><i style="width:${a.face.pct}%" class="${a.face.verdict}"></i></div><span>Selfie vs CNIC photo: <b>${a.face.pct}%</b> ${a.face.verdict === 'match' ? 'match' : a.face.verdict === 'unsure' ? '(unsure: look closely)' : '(looks like a different person)'}</span></div>` : ''}
      <table class="ocr"><tr><th></th><th>Driver typed</th><th>Read from CNIC photo</th></tr>
        ${row('Name', d.fullName, o.name)}${row('CNIC', d.cnic, o.cnic)}${row('Expiry', d.lifetime ? 'Lifetime' : d.expiry, o.lifetime ? 'Lifetime' : o.expiry)}${row('Date of birth', d.dob, o.dob)}
        ${o.fatherName ? `<tr><td>Father / husband</td><td>—</td><td>${esc(o.fatherName)}</td></tr>` : ''}</table>
      <ul class="checks">${(a.checks || []).map(c => `<li class="${c.status}"><i>${ICON[c.status]}</i>${esc(c.label)}</li>`).join('')}</ul>
      <div class="muted small">Automatic help only (free OCR + face match, no NADRA check). You make the final decision by looking at the photos.</div>
    </div>`;
  }
  async function openKyc(id) {
    closeKyc();
    $('kycModal').classList.remove('hidden');
    $('kycDetail').innerHTML = '<p>Loading…</p>';
    try {
      const { driver: d, images, auto } = await api('/admin/kyc/' + id);
      const has = k => images.some(i => i.kind === k);
      $('kycDetail').innerHTML = `
        <h3>${esc(d.fullName || d.name)}</h3> ${badge(d.kycStatus)}
        ${d.kycStatus === 'rejected' && d.reason ? `<div class="reason">Rejected: ${esc(d.reason)}</div>` : ''}
        <div class="kv">
          <div>Full name (CNIC)</div><div>${esc(d.fullName) || '—'}</div>
          <div>CNIC number</div><div>${esc(d.cnic) || '—'}</div>
          <div>CNIC expiry</div><div>${d.lifetime ? 'Lifetime' : esc(d.expiry) || '<span class="muted">not given (older app)</span>'}</div>
          ${d.dob ? `<div>Date of birth</div><div>${esc(d.dob)}</div>` : ''}
          <div>Account name</div><div>${esc(d.name)}</div>
          <div>Phone</div><div>${esc(d.phone)}${d.email ? ' · ' + esc(d.email) : ''}</div>
          <div>Vehicle</div><div>${esc(d.vehicle?.type)} · ${esc(d.vehicle?.color)} ${esc(d.vehicle?.model)}</div>
          <div>Number plate</div><div><b>${esc(d.vehicle?.plate) || '—'}</b></div>
          <div>Submitted</div><div>${when(d.submittedAt)}</div>
          <div>Reviewed</div><div>${when(d.reviewedAt)}</div>
          <div>Account created</div><div>${when(d.createdAt)}</div>
        </div>
        ${autoCard(d, auto)}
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
    const uo = e.target.closest('[data-user-open]');
    if (uo) { e.preventDefault(); return openUser(uo.dataset.userOpen); }
    const ro = e.target.closest('[data-ride-open]');
    if (ro && !e.target.closest('a')) return openRide(ro.dataset.rideOpen);
    const open = e.target.closest('[data-kyc-open]');
    if (open) return openKyc(open.dataset.kycOpen);
    const ap = e.target.closest('[data-kyc-approve]');
    if (ap) {
      if (!confirm('Approve this driver? They will be able to go online and accept rides.')) return;
      try { await api(`/admin/kyc/${ap.dataset.kycApprove}/approve`, { method: 'POST' }); closeKyc(); load(); }
      catch (err) {
        if (err.data && err.data.code === 'confirm_needed') {
          if (!confirm(err.message + '\n\nApprove anyway?')) return;
          try { await api(`/admin/kyc/${ap.dataset.kycApprove}/approve`, { method: 'POST', body: JSON.stringify({ confirm: true }) }); closeKyc(); load(); }
          catch (e2) { alert(e2.message); }
        } else alert(err.message);
      }
      return;
    }
    const ac = e.target.closest('[data-kyc-auto]');
    if (ac) {
      ac.disabled = true; ac.textContent = 'Checking…';
      try { await api(`/admin/kyc/${ac.dataset.kycAuto}/autocheck`, { method: 'POST' }); openKyc(ac.dataset.kycAuto); }
      catch (err) { alert(err.message); ac.disabled = false; ac.textContent = 'Re-run'; }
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
  const METHOD_LABEL = { easypaisa: 'Easypaisa', safepay: 'Card (Safepay)', offset: 'Deducted from payout' };
  let payments = [];
  function setPayCount(n) { const el = $('payCount'); el.textContent = n; el.classList.toggle('hidden', !n); }
  function closePay() { $('payModal').classList.add('hidden'); $('payDetail').innerHTML = ''; }
  function openPayModal(html) { $('payDetail').innerHTML = html; $('payModal').classList.remove('hidden'); }

  async function openPaySettings() {
    openPayModal('<p>Loading…</p>');
    try {
      const [{ settings: s, safepay }, gw] = await Promise.all([api('/admin/commission/settings'), api('/admin/payments/config')]);
      openPayModal(`
        <h3>Commission settings</h3>
        <p class="muted">Captains owe this share of each completed ride's fare. A new rate applies to rides completed after you save it; past rides keep the rate they were completed at. There is no monthly fee.</p>
        <form id="paySettingsForm" class="form">
          <label>Commission (% of fare)<input name="ratePct" type="number" min="0" max="50" step="0.5" required value="${esc(s.ratePct)}" /></label>
          <label>Easypaisa account name<input name="easypaisaName" maxlength="60" value="${esc(s.easypaisaName)}" /></label>
          <label>Easypaisa number<input name="easypaisaNumber" maxlength="11" placeholder="03XXXXXXXXX" value="${esc(s.easypaisaNumber)}" /></label>
          <label>Overdue limit (Rs)<input name="overdueMaxPkr" type="number" min="0" step="100" value="${esc(s.overdueMaxPkr)}" /><span class="hint">Captain gets no new rides once unpaid commission reaches this. 0 = off.</span></label>
          <label>Overdue days<input name="overdueMaxDays" type="number" min="0" max="365" step="1" value="${esc(s.overdueMaxDays)}" /><span class="hint">…or once their oldest unpaid commission is this many days old. 0 = off.</span></label>
        </form>
        <p class="muted small">Rider payments: JazzCash <b>${gw.jazzcash.enabled ? 'ON (' + esc(gw.jazzcash.env) + ')' : 'OFF'}</b> (JAZZCASH_ENABLED), Easypaisa TID <b>${gw.easypaisa.enabled ? 'ON' : 'OFF'}</b>.</p>
        <p class="muted small">Card payments (Safepay): <b>${safepay.enabled ? 'ON (' + esc(safepay.env) + ')' : 'OFF'}</b>. Controlled by the SAFEPAY_ENABLED env var in Vercel.</p>
        <div class="form-actions"><span id="paySetErr" class="error"></span><button class="ghost" data-pay-cancel>Cancel</button><button class="btn" id="paySetSave">Save settings</button></div>`);
      $('paySetSave').onclick = async () => {
        const body = Object.fromEntries(new FormData($('paySettingsForm')).entries()); body.ratePct = Number(body.ratePct); body.overdueMaxPkr = Number(body.overdueMaxPkr); body.overdueMaxDays = Number(body.overdueMaxDays);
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


  // ---------- owner Earnings dashboard (v2.2) ----------
  let period = 'month', earn = null, payoutRows = [];
  const PERIOD_LABEL = { today: 'Today', week: 'This week', month: 'This month', all: 'All time' };
  const METHOD_COLOR = { online_jazzcash: '#e2231a', online_easypaisa: '#1fa34a', online_safepay: '#3e63dd', captain_easypaisa: '#7bd389', captain_safepay: '#8da4ef', captain_offset: '#f5a524' };
  const PAYOUT_LABEL = { easypaisa: 'Easypaisa', jazzcash: 'JazzCash', bank: 'Bank transfer', cash: 'Cash' };
  const short = n => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'k' : String(Math.round(n)));
  document.querySelectorAll('#periodSeg button').forEach(b => b.addEventListener('click', () => { period = b.dataset.period; load(); }));
  $('csvRides').onclick = () => downloadCsv('rides');
  $('csvCaptains').onclick = () => downloadCsv('captains');
  $('earnSettingsBtn').onclick = () => openPaySettings();
  $('fareStatus').onchange = () => load();

  async function downloadCsv(type) {
    try {
      const res = await fetch(`/api/admin/earnings/export.csv?period=${period}&type=${type}`, { headers: { Authorization: 'Bearer ' + token } });
      if (res.status === 401) return logout();
      if (!res.ok) throw new Error('Export failed');
      const name = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || `skarduride-${type}.csv`;
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement('a'), { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (err) { alert(err.message); }
  }

  // Stacked bars: collected (green) + outstanding (amber) per day / month. Plain SVG, no library.
  function barChart(points, keyLabel) {
    const W = 660, H = 210, L = 44, B = 24, T = 10, R = 8;
    const max = Math.max(10, ...points.map(p => p.earned));
    const step = Math.pow(10, Math.floor(Math.log10(max))); const top = Math.ceil(max / step) * step;
    const bw = (W - L - R) / points.length;
    const y = v => T + (H - T - B) * (1 - v / top);
    const grid = [0, .25, .5, .75, 1].map(f => `<line x1="${L}" x2="${W - R}" y1="${y(top * f)}" y2="${y(top * f)}" stroke="var(--border)" stroke-width="1"/><text x="${L - 6}" y="${y(top * f) + 3}" text-anchor="end">${short(top * f)}</text>`).join('');
    const bars = points.map((p, i) => {
      const x = L + i * bw + bw * 0.15, w = bw * 0.7;
      const hc = (H - T - B) * (p.collected / top), ho = (H - T - B) * (p.outstanding / top);
      const lbl = keyLabel(p);
      const every = points.length > 15 ? 5 : 1;
      return `<g><title>${esc(lbl.full)}: earned ${pkr(p.earned)}, collected ${pkr(p.collected)}, outstanding ${pkr(p.outstanding)}, ${p.trips} rides</title>
        <rect x="${x}" y="${y(p.collected)}" width="${w}" height="${Math.max(0, hc)}" rx="2" style="fill:var(--p)"/>
        <rect x="${x}" y="${y(p.collected + p.outstanding)}" width="${w}" height="${Math.max(0, ho)}" rx="2" style="fill:var(--amber)"/>
        ${(i % every === 0 || i === points.length - 1) ? `<text x="${x + w / 2}" y="${H - 8}" text-anchor="middle">${esc(lbl.short)}</text>` : ''}</g>`;
    }).join('');
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Commission chart">${grid}${bars}</svg>
      <div class="legend"><span style="--c:var(--p)">Collected</span><span style="--c:var(--amber)">Outstanding</span></div>`;
  }
  function donut(methods) {
    const total = methods.reduce((s, m) => s + m.amount, 0);
    if (!total) return '<p class="muted" style="padding:30px 0;text-align:center">No commission collected in this period yet</p>';
    const r = 54, C = 2 * Math.PI * r; let off = 0;
    const arcs = methods.map(m => { const len = C * m.amount / total; const a = `<circle r="${r}" cx="80" cy="80" fill="none" stroke="${METHOD_COLOR[m.key] || '#999'}" stroke-width="22" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}" transform="rotate(-90 80 80)"><title>${esc(m.label)}: ${pkr(m.amount)}</title></circle>`; off += len; return a; }).join('');
    return `<div style="display:flex;justify-content:center"><svg viewBox="0 0 160 160" width="170" role="img" aria-label="Collection split">${arcs}
      <text x="80" y="76" text-anchor="middle" style="font-size:11px">Collected</text><text x="80" y="94" text-anchor="middle" style="font-size:15px;font-weight:800;fill:var(--text)">${esc(pkr(total))}</text></svg></div>
      <ul class="split">${methods.map(m => `<li><i style="background:${METHOD_COLOR[m.key] || '#999'}"></i><span>${esc(m.label)}</span><b>${pkr(m.amount)}</b> <small class="muted">${Math.round(m.amount * 100 / total)}%</small></li>`).join('')}</ul>`;
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dayLbl = p => { const [y, m, d] = p.date.split('-').map(Number); return { short: `${d} ${MONTHS[m - 1]}`, full: `${d} ${MONTHS[m - 1]} ${y}` }; };
  const monLbl = p => { const [y, m] = p.month.split('-').map(Number); return { short: MONTHS[m - 1], full: `${MONTHS[m - 1]} ${y}` }; };
  const overdueBadge = o => !o ? '' : o.blocked ? `<span class="badge s-blocked" title="${o.reason === 'days' ? 'Unpaid for ' + o.oldestDays + ' days' : 'Over the Rs limit'}">Blocked</span>` : o.warn ? '<span class="badge s-warning">Warning</span>' : '<span class="badge s-ok">OK</span>';

  function renderEarnings(d, payouts, history) {
    document.querySelectorAll('#periodSeg button').forEach(b => b.classList.toggle('on', b.dataset.period === d.period));
    $('periodCards').innerHTML = ['today', 'week', 'month', 'all'].map(k => {
      const p = d.periods[k]; const col = p.earned ? (p.collected * 100 / p.earned) : 0;
      return `<button class="pcard ${k === d.period ? 'on' : ''}" data-pcard="${k}">
        <div class="t">${PERIOD_LABEL[k]}</div><div class="v">${pkr(p.earned)}</div>
        <div class="row"><span>Collected</span><b>${pkr(p.collected)}</b></div>
        <div class="row"><span>Outstanding</span><b style="color:${p.outstanding ? 'var(--warn)' : 'inherit'}">${pkr(p.outstanding)}</b></div>
        <div class="bar"><i style="width:${col}%;background:var(--p)"></i><i style="width:${p.earned ? 100 - col : 0}%;background:var(--amber)"></i></div>
        <div class="row"><span>${p.trips} rides · ${p.onlineTrips} online</span><span>${pkr(p.gross)} fares</span></div>
        ${(p.discounts || p.bonuses) ? `<div class="row rw"><span>🎁 Rewards</span><b>− ${pkr((p.discounts || 0) + (p.bonuses || 0))}</b></div><div class="row"><span>Net after rewards</span><b>${pkr(p.net)}</b></div>` : ''}</button>`;
    }).join('');
    document.querySelectorAll('[data-pcard]').forEach(b => b.onclick = () => { period = b.dataset.pcard; load(); });
    const n = d.now;
    $('nowStrip').innerHTML = `
      <div class="chip warn">Captains owe you now<b>${pkr(n.owed)}</b></div>
      <div class="chip">Under review<b>${pkr(n.pending)}</b></div>
      <div class="chip good">You owe captains (payouts)<b>${pkr(n.shareDue)}</b></div>
      <div class="chip ${n.blocked ? 'bad' : ''}">Blocked captains<b>${n.blocked}</b></div>
      <div class="chip">Warnings<b>${n.warned}</b></div>
      <div class="chip">Rate<b>${d.ratePct}%</b></div>
      <div class="chip">Overdue limit<b>${d.overdueLimit.maxPkr ? pkr(d.overdueLimit.maxPkr) : 'off'} / ${d.overdueLimit.maxDays ? d.overdueLimit.maxDays + ' days' : 'off'}</b></div>`;
    const monthly = d.period === 'all';
    $('seriesTitle').textContent = monthly ? 'Commission per month (last 12 months)' : 'Commission per day (last 30 days)';
    $('seriesChart').innerHTML = barChart(monthly ? d.series.monthly : d.series.daily, monthly ? monLbl : dayLbl);
    $('splitSub').textContent = PERIOD_LABEL[d.period];
    $('splitChart').innerHTML = donut(d.methods);
    $('capPeriod').textContent = '· ' + PERIOD_LABEL[d.period];
    $('capTable').innerHTML = d.captains.length ? `
      <tr><th>Captain</th><th class="num">Rides</th><th class="num">Cash / online</th><th class="num">Fares</th><th class="num">Commission</th><th class="num">Collected</th><th class="num">Outstanding</th><th class="num">Owes now</th><th class="num">Payout due</th><th>Status</th></tr>
      ${d.captains.map(c => `<tr>
        <td>${esc(c.name)}<br><small>${esc(c.phone)} ${c.plate ? '· ' + esc(c.plate) : ''}</small></td>
        <td class="num">${c.trips}</td><td class="num">${c.cashTrips} / ${c.onlineTrips}</td><td class="num">${pkr(c.gross)}</td>
        <td class="num"><b>${pkr(c.earned)}</b></td><td class="num">${pkr(c.collected)}</td><td class="num">${c.outstanding ? `<b style="color:var(--warn)">${pkr(c.outstanding)}</b>` : '—'}</td>
        <td class="num">${c.owedNow ? pkr(c.owedNow) : '—'}${c.pending ? `<br><small>${pkr(c.pending)} in review</small>` : ''}</td>
        <td class="num">${c.shareDue ? `<b style="color:var(--ok)">${pkr(c.shareDue)}</b>` : '—'}</td>
        <td>${overdueBadge(c.overdue)}${c.overdue && (c.overdue.blocked || c.overdue.warn) ? `<br><small>${c.overdue.oldestDays}d · ${pkr(c.overdue.owed)}</small>` : ''}</td>
      </tr>`).join('')}` : '<tr><td class="empty">No completed rides in this period</td></tr>';
    payoutRows = payouts.captains;
    $('payoutTable').innerHTML = payouts.captains.length ? `
      <tr><th>Captain</th><th class="num">Online rides</th><th class="num">Fares you hold</th><th class="num">Rewards 🎁</th><th class="num">You owe them</th><th class="num">They owe you</th><th class="num">Send if you deduct</th><th>Waiting since</th><th></th></tr>
      ${payouts.captains.map(c => `<tr>
        <td>${esc(c.name)}<br><small>${esc(c.phone)}</small></td><td class="num">${c.rides}</td><td class="num">${pkr(c.fares)}</td>
        <td class="num">${(c.discounts || c.bonuses) ? `${c.discounts ? `<small>discounts</small> ${pkr(c.discounts)}<br>` : ''}${c.bonuses ? `<small>bonuses</small> ${pkr(c.bonuses)}` : ''}` : '—'}</td>
        <td class="num"><b>${pkr(c.share)}</b></td><td class="num">${c.commissionOwed ? pkr(c.commissionOwed) : '—'}</td><td class="num">${pkr(c.netIfOffset)}</td>
        <td>${when(c.oldest)}</td><td><button class="mini ok" data-payout="${c.id}">Mark paid</button></td></tr>`).join('')}
      <tr><td><b>Total</b></td><td></td><td></td><td></td><td class="num"><b>${pkr(payouts.totals.share)}</b></td><td colspan="4"></td></tr>` : '<tr><td class="empty">No payouts due. When riders pay online, each captain\'s share (fare − commission) shows here, plus rider discounts on cash rides and challenge bonuses.</td></tr>';
    $('payoutHistory').innerHTML = history.length ? `
      <tr><th>Paid</th><th>Captain</th><th class="num">Rides</th><th class="num">Share (incl. rewards)</th><th class="num">Deducted</th><th class="num">Sent</th><th>Method</th><th>TID</th><th>Note</th></tr>
      ${history.slice(0, 50).map(p => `<tr><td>${when(p.paidAt)}</td><td>${esc(p.captain?.name)}</td><td class="num">${p.rides}</td><td class="num">${pkr(p.share)}${(p.discounts || p.bonuses) ? `<br><small>🎁 ${pkr((p.discounts || 0) + (p.bonuses || 0))}</small>` : ''}</td>
        <td class="num">${p.offset ? pkr(p.offset) : '—'}</td><td class="num"><b>${pkr(p.amount)}</b></td><td>${esc(PAYOUT_LABEL[p.method] || p.method)}</td><td>${esc(p.tid || '—')}</td><td class="wrap">${esc(p.note || '')}</td></tr>`).join('')}` : '<tr><td class="empty">No payouts yet</td></tr>';
  }

  function openPayout(id) {
    const c = payoutRows.find(x => String(x.id) === String(id)); if (!c) return;
    openPayModal(`
      <h3>Pay ${esc(c.name)}</h3>
      <p class="muted">${c.rides ? `Share of ${c.rides} online-paid ride(s): <b>${pkr(c.rideShare ?? c.share)}</b>. ` : ''}${c.discounts ? `Rider discounts on cash rides: <b>${pkr(c.discounts)}</b>. ` : ''}${c.bonuses ? `Challenge bonuses: <b>${pkr(c.bonuses)}</b>. ` : ''}Total <b>${pkr(c.share)}</b>. Send it from your Easypaisa / JazzCash / bank, then record it here.</p>
      <form id="payoutForm" class="form">
        <label>How you paid<select name="method"><option value="easypaisa">Easypaisa</option><option value="jazzcash">JazzCash</option><option value="bank">Bank transfer</option><option value="cash">Cash (in person)</option></select></label>
        <label>Transaction ID (TID)<input name="tid" maxlength="30" placeholder="e.g. 12345678901" /></label>
        <label class="full">Note (optional)<input name="note" maxlength="200" placeholder="e.g. weekly payout" /></label>
        ${c.commissionOwed ? `<label class="check"><input type="checkbox" name="offsetCommission" checked /> Deduct the ${pkr(c.offsetPossible)} commission they owe you (send ${pkr(c.netIfOffset)} instead of ${pkr(c.share)})</label>` : ''}
      </form>
      <div class="note" id="payoutSend">You will send <b>${pkr(c.commissionOwed ? c.netIfOffset : c.share)}</b>.</div>
      <div class="form-actions"><span id="payoutErr" class="error"></span><button class="ghost" data-pay-cancel>Cancel</button><button class="btn" id="payoutSave">Mark as paid</button></div>`);
    const f = $('payoutForm');
    const upd = () => { $('payoutSend').innerHTML = `You will send <b>${pkr(f.offsetCommission && f.offsetCommission.checked ? c.netIfOffset : c.share)}</b>.`; };
    if (f.offsetCommission) f.offsetCommission.onchange = upd;
    $('payoutSave').onclick = async () => {
      const body = { captainId: c.id, method: f.method.value, tid: f.tid.value, note: f.note.value, offsetCommission: !!(f.offsetCommission && f.offsetCommission.checked) };
      try { const r = await api('/admin/payouts', { method: 'POST', body: JSON.stringify(body) }); closePay(); load(); alert(`Recorded: sent ${pkr(r.payout.amount)} to ${c.name}${r.payout.offset ? ` (${pkr(r.payout.offset)} commission deducted)` : ''}.`); }
      catch (err) { $('payoutErr').textContent = err.message; }
    };
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-payout]'); if (b) openPayout(b.dataset.payout); });

  // ---------- rider fare payments (Easypaisa TIDs to review) ----------
  let fares = [];
  const FARE_METHOD = { easypaisa: 'Easypaisa', jazzcash: 'JazzCash', safepay: 'Card (Safepay)', manual: 'Online transfer' };
  const CHANNEL = { bank: 'Bank / Raast', easypaisa: 'Easypaisa', jazzcash: 'JazzCash' };
  const fareMethod = p => p.method === 'manual' ? `${FARE_METHOD.manual} · ${CHANNEL[p.channel] || p.channel || ''}` : (FARE_METHOD[p.method] || p.method);
  const payToLine = t => !t ? '' : [t.bankName, t.title, t.iban, t.raast ? 'Raast ' + t.raast : '', t.number].filter(Boolean).map(esc).join(' · ');
  // ---------- OTA 2026-12-17: ride rules (waiting charge, extra minutes, search auto-cancel, ride code) ----------
  let rrEditing = false;
  function renderRideRules(c) {
    if (rrEditing && $('rrForm')) return;
    $('rrConfig').innerHTML = `
      <h3>Ride rules <small class="muted">only for apps with the Dec 2026 update; older apps are never charged / asked for a code</small></h3>
      <form id="rrForm" onsubmit="return false">
        <div class="form">
          <label class="switch"><input type="checkbox" name="waitEnabled" ${c.waitEnabled ? 'checked' : ''}/> ⏱️ Waiting charge on</label>
          <label>Free waiting (min)<input name="freeWaitMin" type="number" min="0" max="30" value="${esc(c.freeWaitMin)}" /></label>
          <label>Free waiting after "5 more min" Yes (min)<input name="extendedFreeWaitMin" type="number" min="0" max="60" value="${esc(c.extendedFreeWaitMin)}" /></label>
          <label>Charge per minute (Rs)<input name="waitRatePkr" type="number" min="0" max="100" value="${esc(c.waitRatePkr)}" /></label>
          <label>Max waiting charge (Rs, 0 = no cap)<input name="waitMaxPkr" type="number" min="0" max="5000" step="10" value="${esc(c.waitMaxPkr)}" /></label>
          <label>Auto-cancel search after (min)<input name="searchTimeoutMin" type="number" min="3" max="60" value="${esc(c.searchTimeoutMin)}" /><span class="hint">No captain accepted → cancelled, no fee.</span></label>
          <label class="switch"><input type="checkbox" name="otpEnabled" ${c.otpEnabled ? 'checked' : ''}/> 🔐 Ride-start code (OTP) on</label>
          <label>Wrong codes before a 5-min lock<input name="otpMaxAttempts" type="number" min="3" max="10" value="${esc(c.otpMaxAttempts)}" /></label>
        </div>
      </form>
      <div class="form-actions"><span id="rrMsg" class="error"></span><button class="btn" id="rrSave" type="button">Save ride rules</button></div>`;
    $('rrForm').addEventListener('input', () => { rrEditing = true; });
    $('rrSave').onclick = async () => {
      const f = $('rrForm'), msg = $('rrMsg');
      const body = { waitEnabled: f.waitEnabled.checked, otpEnabled: f.otpEnabled.checked };
      ['freeWaitMin', 'extendedFreeWaitMin', 'waitRatePkr', 'waitMaxPkr', 'searchTimeoutMin', 'otpMaxAttempts'].forEach(k => { body[k] = Number(f[k].value); });
      msg.className = 'error'; msg.textContent = '';
      try { await api('/admin/ride-rules', { method: 'PUT', body: JSON.stringify(body) }); rrEditing = false; msg.className = 'ok-text'; msg.textContent = 'Saved ✓'; load(); }
      catch (err) { msg.textContent = err.message; }
    };
  }

  // ---------- 18 Dec 2026: demand pricing (surge) ----------
  let sgEditing = false;
  const SG_LEVEL = { high: '⚡ High demand', busy: '🔥 Busy', normal: 'Normal', quiet: '🌙 Quiet' };
  function renderSurge(c, live) {
    const zones = (live && live.zones) || [], l24 = (live && live.last24h) || {};
    const liveHtml = `
      <div class="fee-summary"><span>Idle captains online <b>${live ? live.idleCaptains : '—'}</b></span> · <span>Requests (last ${esc(c.windowMin)} min) <b>${live ? live.requests : '—'}</b></span> · <span>Surge rides 24h <b>${l24.surgeRides || 0}</b> (+${pkr(l24.surgeExtraPkr || 0)} to captains)</span> · <span>Quiet-time rides 24h <b>${l24.quietRides || 0}</b> (−${pkr(l24.quietDiscountPkr || 0)} from SkarduRide)</span></div>
      <div class="table-wrap"><table id="sgZones">${zones.length ? `<tr><th>Area</th><th>Requests</th><th>Idle captains</th><th>Multiplier</th><th>Level</th></tr>
        ${zones.map(z => `<tr><td>${esc(z.name)}<br><small class="muted">${z.lat}, ${z.lng}</small></td><td>${z.demand}</td><td>${z.supply}</td><td><b>${z.multiplier}x</b></td><td><span class="sg-tag ${z.level === 'quiet' ? 'lo' : z.multiplier > 1 ? 'hi' : ''}">${SG_LEVEL[z.level] || z.level}</span></td></tr>`).join('')}`
        : `<tr><td class="empty">No ride requests in the last ${esc(c.windowMin)} minutes</td></tr>`}</table></div>`;
    if (sgEditing && $('sgForm')) { $('sgLive').innerHTML = liveHtml; return; }
    $('sgConfig').innerHTML = `
      <h3>Demand pricing (surge) <small class="muted">only for Rider 2.3.3+; older apps always see the normal fare. Captain earning is never cut: quiet-time discounts come from SkarduRide's commission.</small></h3>
      <form id="sgForm" onsubmit="return false">
        <div class="form">
          <label class="switch"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}/> ⚡ Demand pricing on</label>
          <label>Highest multiplier (x)<input name="maxMultiplier" type="number" min="1" max="2" step="0.05" value="${esc(c.maxMultiplier)}" /><span class="hint">Cap, e.g. 1.5 = fare can rise at most 50%.</span></label>
          <label>Increase per extra rider per captain<input name="stepPerRatio" type="number" min="0.05" max="1" step="0.05" value="${esc(c.stepPerRatio)}" /><span class="hint">2 riders per captain → 1 + 1 × this.</span></label>
          <label>Minimum requests before surge<input name="minDemand" type="number" min="1" max="50" value="${esc(c.minDemand)}" /></label>
          <label class="switch"><input type="checkbox" name="quietEnabled" ${c.quietEnabled ? 'checked' : ''}/> 🌙 Quiet-time discount on</label>
          <label>Quiet-time multiplier (x)<input name="minMultiplier" type="number" min="0.8" max="1" step="0.05" value="${esc(c.minMultiplier)}" /><span class="hint">0.9 = up to 10% off, never more than the commission.</span></label>
          <label>Idle captains needed (min)<input name="minIdle" type="number" min="1" max="50" value="${esc(c.minIdle)}" /></label>
          <label>Idle captains per request<input name="idleRatio" type="number" min="1" max="20" value="${esc(c.idleRatio)}" /></label>
          <label>Area radius (km)<input name="radiusKm" type="number" min="1" max="15" step="0.5" value="${esc(c.radiusKm)}" /></label>
          <label>Demand window (min)<input name="windowMin" type="number" min="3" max="60" value="${esc(c.windowMin)}" /></label>
        </div>
      </form>
      <div class="form-actions"><span id="sgMsg" class="error"></span><button class="btn" id="sgSave" type="button">Save demand pricing</button></div>
      <h4>Live areas</h4><div id="sgLive">${liveHtml}</div>`;
    $('sgForm').addEventListener('input', () => { sgEditing = true; });
    $('sgSave').onclick = async () => {
      const f = $('sgForm'), msg = $('sgMsg');
      const body = { enabled: f.enabled.checked, quietEnabled: f.quietEnabled.checked };
      ['maxMultiplier', 'stepPerRatio', 'minDemand', 'minMultiplier', 'minIdle', 'idleRatio', 'radiusKm', 'windowMin'].forEach(k => { body[k] = Number(f[k].value); });
      msg.className = 'error'; msg.textContent = '';
      try { await api('/admin/surge', { method: 'PUT', body: JSON.stringify(body) }); sgEditing = false; msg.className = 'ok-text'; msg.textContent = 'Saved ✓'; load(); }
      catch (err) { msg.textContent = err.message; }
    };
  }

  // ---------- 20 Dec 2026: Offer your fare ----------
  let ofEditing = false;
  function renderOfferFare(c, live) {
    const l = (live && live.last24h) || {};
    const liveHtml = `<div class="fee-summary"><span>Rides booked with the feature 24h <b>${l.bookedWithFeature || 0}</b></span> · <span>Rider-chosen fares <b>${l.offers || 0}</b> (avg <b>${l.avgOfferPct != null ? l.avgOfferPct + '%' : '—'}</b> of normal; ${l.belowNormal || 0} lower, ${l.aboveNormal || 0} higher)</span> · <span>Counter-offers <b>${l.counters || 0}</b> on <b>${l.withCounters || 0}</b> rides</span> · <span>Raised <b>${l.raised || 0}</b></span></div>`;
    if (ofEditing && $('ofForm')) { $('ofLive').innerHTML = liveHtml; return; }
    $('ofConfig').innerHTML = `
      <h3>Offer your fare <small class="muted">only for Rider 2.3.7+ / Captain 1.1.8+; older apps always use the normal fare. A captain earns the agreed fare minus the normal commission; counters and raises only ever increase the price.</small></h3>
      <form id="ofForm" onsubmit="return false">
        <div class="form">
          <label class="switch"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}/> 💬 Offer your fare on</label>
          <label>Lowest offer (% of normal fare)<input name="minPct" type="number" min="50" max="100" value="${esc(c.minPct)}" /><span class="hint">80 = a rider can offer at most 20% less.</span></label>
          <label>Highest offer / counter (% of normal fare)<input name="maxPct" type="number" min="100" max="300" value="${esc(c.maxPct)}" /><span class="hint">150 = up to 50% more.</span></label>
          <label>Counter-offers per ride (max)<input name="maxCounters" type="number" min="1" max="30" value="${esc(c.maxCounters)}" /></label>
        </div>
      </form>
      <div class="form-actions"><span id="ofMsg" class="error"></span><button class="btn" id="ofSave" type="button">Save offer your fare</button></div>
      <h4>Last 24 hours</h4><div id="ofLive">${liveHtml}</div>`;
    $('ofForm').addEventListener('input', () => { ofEditing = true; });
    $('ofSave').onclick = async () => {
      const f = $('ofForm'), msg = $('ofMsg');
      const body = { enabled: f.enabled.checked, minPct: Number(f.minPct.value), maxPct: Number(f.maxPct.value), maxCounters: Number(f.maxCounters.value) };
      msg.className = 'error'; msg.textContent = '';
      try { await api('/admin/offer-fare', { method: 'PUT', body: JSON.stringify(body) }); ofEditing = false; msg.className = 'ok-text'; msg.textContent = 'Saved ✓'; load(); }
      catch (err) { msg.textContent = err.message; }
    };
  }

  // ---------- 21 Dec 2026: Scheduled rides ----------
  let scEditing = false;
  function renderScheduled(d) {
    const c = d.settings, l = d.live || {};
    const when = t => new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
    const rows = (d.rides || []).map(r => `<tr><td>${when(r.when)}</td><td>${esc(r.passenger ? r.passenger.name + ' · ' + r.passenger.phone : '—')}</td><td>${esc(r.pickup && r.pickup.name)} → ${esc(r.drop && r.drop.name)}</td><td>${esc(r.vehicleType)}</td><td>${pkr(r.fare)}</td><td>${badge(r.status)}${r.note ? `<br><small class="muted">${esc(r.note)}</small>` : ''}</td></tr>`).join('') || '<tr><td class="muted">No scheduled rides yet</td></tr>';
    const liveHtml = `<div class="fee-summary"><span>Upcoming <b>${l.upcoming || 0}</b></span> · <span>Started 24h <b>${l.dispatched24h || 0}</b></span> · <span>Cancelled 24h <b>${l.cancelled24h || 0}</b></span> · <span>Missed 24h <b>${l.missed24h || 0}</b></span></div><div class="table-wrap"><table><tr><th>Pickup time (PKT)</th><th>Rider</th><th>Trip</th><th>Vehicle</th><th>Fare</th><th>Status</th></tr>${rows}</table></div>`;
    if (scEditing && $('scForm')) { $('scLive').innerHTML = liveHtml; return; }
    $('scConfig').innerHTML = `
      <h3>Scheduled rides <small class="muted">only for Rider 2.3.8+; older apps never see it. The fare is the normal fare quoted when booking (cash). Captains earn it minus the normal commission. The booking becomes a normal ride shortly before pickup.</small></h3>
      <form id="scForm" onsubmit="return false">
        <div class="form">
          <label class="switch"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}/> 🗓️ Scheduled rides on</label>
          <label>Minimum notice (minutes)<input name="minLeadMin" type="number" min="10" max="360" value="${esc(c.minLeadMin)}" /></label>
          <label>Furthest ahead (days)<input name="maxDays" type="number" min="1" max="30" value="${esc(c.maxDays)}" /></label>
          <label>Alert captains this many minutes before pickup<input name="dispatchLeadMin" type="number" min="5" max="60" value="${esc(c.dispatchLeadMin)}" /></label>
          <label>Scheduled rides per rider (max)<input name="maxPerRider" type="number" min="1" max="10" value="${esc(c.maxPerRider)}" /></label>
          <label>Wait for a busy rider (minutes after pickup time)<input name="graceMin" type="number" min="0" max="60" value="${esc(c.graceMin)}" /></label>
        </div>
      </form>
      <div class="form-actions"><span id="scMsg" class="error"></span><button class="btn" id="scSave" type="button">Save scheduled rides</button></div>
      <h4>Upcoming and last 24 hours</h4><div id="scLive">${liveHtml}</div>`;
    $('scForm').addEventListener('input', () => { scEditing = true; });
    $('scSave').onclick = async () => {
      const f = $('scForm'), msg = $('scMsg');
      const body = { enabled: f.enabled.checked, minLeadMin: Number(f.minLeadMin.value), maxDays: Number(f.maxDays.value), dispatchLeadMin: Number(f.dispatchLeadMin.value), maxPerRider: Number(f.maxPerRider.value), graceMin: Number(f.graceMin.value) };
      msg.className = 'error'; msg.textContent = '';
      try { await api('/admin/scheduled-settings', { method: 'PUT', body: JSON.stringify(body) }); scEditing = false; msg.className = 'ok-text'; msg.textContent = 'Saved ✓'; load(); }
      catch (err) { msg.textContent = err.message; }
    };
  }

  // ---------- 22 Dec 2026: Saved places (Home / Work) + recent destinations ----------
  let spEditing = false;
  function renderSavedPlaces(d) {
    const c = d.settings, l = d.live || {};
    const liveHtml = `<div class="fee-summary"><span>🏠 Home saved <b>${l.home || 0}</b></span> · <span>💼 Work saved <b>${l.work || 0}</b></span> · <span>⭐ Other <b>${l.other || 0}</b></span> · <span>Users with saved places <b>${l.users || 0}</b></span> · <span>New 24h <b>${l.new24h || 0}</b></span></div>`;
    if (spEditing && $('spForm')) { $('spLive').innerHTML = liveHtml; return; }
    $('spConfig').innerHTML = `
      <h3>Saved places + recent destinations <small class="muted">only for Rider 2.3.9+ / Captain 1.1.10+; older apps never see it. Riders save Home / Work and get their recent trips at the top of the search. Captains with a saved Home see a "Toward your home" tag on requests going that way. No fare, commission or bonus changes.</small></h3>
      <form id="spForm" onsubmit="return false">
        <div class="form">
          <label class="switch"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}/> 📍 Saved places on</label>
          <label class="switch"><input type="checkbox" name="towardHome" ${c.towardHome ? 'checked' : ''}/> 🏠 Captain "Toward your home" tag</label>
          <label>Other named places per user (max)<input name="maxOther" type="number" min="0" max="20" value="${esc(c.maxOther)}" /></label>
          <label>Recent destinations shown<input name="recentCount" type="number" min="0" max="10" value="${esc(c.recentCount)}" /></label>
          <label>Recent look-back (days)<input name="recentDays" type="number" min="7" max="365" value="${esc(c.recentDays)}" /></label>
          <label>Toward home: drop at least this much closer (km)<input name="towardHomeMinKm" type="number" min="0.5" max="20" step="0.5" value="${esc(c.towardHomeMinKm)}" /></label>
        </div>
      </form>
      <div class="form-actions"><span id="spMsg" class="error"></span><button class="btn" id="spSave" type="button">Save saved places</button></div>
      <h4>Usage</h4><div id="spLive">${liveHtml}</div>`;
    $('spForm').addEventListener('input', () => { spEditing = true; });
    $('spSave').onclick = async () => {
      const f = $('spForm'), msg = $('spMsg');
      const body = { enabled: f.enabled.checked, towardHome: f.towardHome.checked, maxOther: Number(f.maxOther.value), recentCount: Number(f.recentCount.value), recentDays: Number(f.recentDays.value), towardHomeMinKm: Number(f.towardHomeMinKm.value) };
      msg.className = 'error'; msg.textContent = '';
      try { await api('/admin/saved-places', { method: 'PUT', body: JSON.stringify(body) }); spEditing = false; msg.className = 'ok-text'; msg.textContent = 'Saved ✓'; load(); }
      catch (err) { msg.textContent = err.message; }
    };
  }

  // ---------- 23 Dec 2026: Add a stop (multi-stop rides) ----------
  let stEditing = false;
  function renderStops(d) {
    const c = d.settings, l = d.live || {};
    const liveHtml = `<div class="fee-summary"><span>Rides with stops (all time) <b>${l.total || 0}</b></span> · <span>Last 24h <b>${l.last24h || 0}</b></span> · <span>On the road now <b>${l.active || 0}</b></span> · <span>Completed (30 days) <b>${l.completed30d || 0}</b></span> · <span>Stop fees earned by captains (30 days) <b>${pkr(l.stopFees30d || 0)}</b></span></div>`;
    if (stEditing && $('stForm')) { $('stLive').innerHTML = liveHtml; return; }
    $('stConfig').innerHTML = `
      <h3>Add a stop (multi-stop rides) <small class="muted">only for Rider 2.3.10+ / Captain 1.1.11+; older apps never see it. The rider adds 1-2 stops; the fare is worked out on the whole route plus a small fee per stop. The captain earns the whole fare (fee included) minus the normal commission. Rides with stops are shown only to captains whose app supports them.</small></h3>
      <form id="stForm" onsubmit="return false">
        <div class="form">
          <label class="switch"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}/> 📍 Add a stop on</label>
          <label>Stops per ride (max, 1 or 2)<input name="maxStops" type="number" min="1" max="2" value="${esc(c.maxStops)}" /></label>
          <label>Fee per stop (Rs, goes to the captain)<input name="stopFee" type="number" min="0" max="500" step="5" value="${esc(c.stopFee)}" /></label>
        </div>
      </form>
      <div class="form-actions"><span id="stMsg" class="error"></span><button class="btn" id="stSave" type="button">Save stops</button></div>
      <h4>Usage</h4><div id="stLive">${liveHtml}</div>`;
    $('stForm').addEventListener('input', () => { stEditing = true; });
    $('stSave').onclick = async () => {
      const f = $('stForm'), msg = $('stMsg');
      const body = { enabled: f.enabled.checked, maxStops: Number(f.maxStops.value), stopFee: Number(f.stopFee.value) };
      msg.className = 'error'; msg.textContent = '';
      try { await api('/admin/stops-settings', { method: 'PUT', body: JSON.stringify(body) }); stEditing = false; msg.className = 'ok-text'; msg.textContent = 'Saved ✓'; load(); }
      catch (err) { msg.textContent = err.message; }
    };
  }

  // ---------- 24 Dec 2026: Share trip link + safety check-in ----------
  let shEditing = false;
  function renderShare(d, alerts) {
    const c = d.settings, l = d.live || {};
    const liveHtml = `<div class="fee-summary"><span>Trips shared (24h) <b>${l.shared24h || 0}</b></span> · <span>Shared (all time) <b>${l.sharedTotal || 0}</b></span> · <span>Check-ins asked (24h) <b>${l.checkIns24h || 0}</b></span> · <span>Safety alerts (24h) <b>${l.alerts24h || 0}</b></span> · <span>Open now <b>${l.helpOpen || 0}</b></span></div>`;
    const kindTxt = a => (a.kind === 'help' ? '🆘 Rider asked for help' : '⏰ No reply to check-in') + (a.reason ? ` · ${esc({ stopped: 'car stood still', overrun: 'trip took long', manual: 'help button' }[a.reason] || a.reason)}` : '');
    const rows = (alerts || []).map(a => `<tr><td>${when(a.createdAt)}</td><td class="wrap">${kindTxt(a)}</td>
      <td>${a.rider ? person(a.rider, esc(a.rider.phone) + (a.rider.emergency ? `<br>Emergency: ${esc(a.rider.emergency.name || '')} ${esc(a.rider.emergency.phone)}` : '')) : '—'}</td>
      <td>${a.captain ? person(a.captain, esc(a.captain.phone) + ' · ' + esc(a.captain.plate || '')) : '—'}</td>
      <td class="wrap">${a.ride ? esc(a.ride.pickup) + ' → ' + esc(a.ride.drop) : '—'}${a.location ? `<br><small><a href="https://www.openstreetmap.org/?mlat=${a.location.lat}&mlon=${a.location.lng}#map=16/${a.location.lat}/${a.location.lng}" target="_blank" rel="noopener">car on map</a></small>` : ''}</td>
      <td>${a.status === 'open' ? `<button class="btn small" data-shres="${esc(a.id)}">Mark handled</button>` : `<span class="muted">handled ${when(a.resolvedAt)}</span>`}</td></tr>`).join('');
    const alertsHtml = `<h4>Safety alerts (last 7 days)</h4>` + ((alerts || []).length ? `<div class="table-wrap"><table><thead><tr><th>When</th><th>What</th><th>Rider</th><th>Captain</th><th>Trip</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="muted">No safety alerts. 👍</p>');
    if (shEditing && $('shForm')) { $('shLive').innerHTML = liveHtml; return; }
    $('shConfig').innerHTML = `
      <h3>Share trip + safety check-in <small class="muted">only for Rider 2.3.12+ / Captain 1.1.13+; older apps never see it. The rider can share a private link (route, captain first name, car + plate, live car position; no phone numbers, no fare). During a trip, if the car stands still or the trip runs long, the rider is asked "Are you OK?". "I need help" or no answer opens an alert below. Nothing here changes fares or captain earnings.</small></h3>
      <form id="shForm" onsubmit="return false">
        <div class="form">
          <label class="switch"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}/> 🔗 Share trip on</label>
          <label class="switch"><input type="checkbox" name="checkInEnabled" ${c.checkInEnabled ? 'checked' : ''}/> 🛡️ Safety check-in on</label>
          <label>Link stays open after the trip (min)<input name="afterEndMin" type="number" min="0" max="240" value="${esc(c.afterEndMin)}" /></label>
          <label>Ask if the car stands still for (min)<input name="stopMin" type="number" min="2" max="60" value="${esc(c.stopMin)}" /></label>
          <label>Ask if the trip runs late by (min)<input name="overrunMin" type="number" min="5" max="120" value="${esc(c.overrunMin)}" /></label>
          <label>Quiet time after "I am OK" (min)<input name="snoozeMin" type="number" min="2" max="60" value="${esc(c.snoozeMin)}" /></label>
          <label>No reply becomes an alert after (min)<input name="escalateMin" type="number" min="1" max="30" value="${esc(c.escalateMin)}" /></label>
        </div>
      </form>
      <div class="form-actions"><span id="shMsg" class="error"></span><button class="btn" id="shSave" type="button">Save sharing</button></div>
      <h4>Usage</h4><div id="shLive">${liveHtml}</div>
      <div id="shAlerts">${alertsHtml}</div>`;
    $('shForm').addEventListener('input', () => { shEditing = true; });
    $('shSave').onclick = async () => {
      const f = $('shForm'), msg = $('shMsg');
      const body = { enabled: f.enabled.checked, checkInEnabled: f.checkInEnabled.checked };
      ['afterEndMin', 'stopMin', 'overrunMin', 'snoozeMin', 'escalateMin'].forEach(k => { body[k] = Number(f[k].value); });
      msg.className = 'error'; msg.textContent = '';
      try { await api('/admin/share-settings', { method: 'PUT', body: JSON.stringify(body) }); shEditing = false; msg.className = 'ok-text'; msg.textContent = 'Saved ✓'; load(); }
      catch (err) { msg.textContent = err.message; }
    };
    document.querySelectorAll('[data-shres]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      try { await api('/admin/safety-alerts/' + b.dataset.shres + '/resolve', { method: 'POST', body: JSON.stringify({}) }); shEditing = false; load(); } catch (err) { b.disabled = false; alert(err.message); }
    });
  }

  // ---------- v2.3 P5 rewards: config + report ----------
  let rwPeriod = 'month', rwEditing = false;
  document.querySelectorAll('[data-rwperiod]').forEach(b => b.onclick = () => { rwPeriod = b.dataset.rwperiod; load(); });
  // 19 Dec 2026: several captain offers run at once (Daily quest, Weekly challenge, New captain welcome, your own)
  function tierRow(t, i) {
    return `<div class="tier-row" data-tier="${i}"><label>Rides<input type="number" min="1" max="500" name="rides" value="${esc(t.rides)}" /></label><label>Bonus (Rs)<input type="number" min="0" max="20000" step="10" name="bonus" value="${esc(t.bonus)}" /></label><button class="mini danger" data-tier-del="${i}" title="Remove tier" type="button">✕</button></div>`;
  }
  const LENGTHS = [[1, '1 day (today, midnight to midnight)'], [3, '3 days'], [7, '7 days'], [30, '30 days']];
  function offerBlock(o) {
    const custom = !LENGTHS.some(([d]) => d === o.days);
    const hrs = o.hours || {};
    const hourOpts = v => `<option value="" ${v == null ? 'selected' : ''}>—</option>` + Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${v === h ? 'selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('');
    return `<div class="rw-offer" data-offer="${esc(o.id || '')}">
      <div class="rw-offer-head"><label class="switch"><input type="checkbox" name="enabled" ${o.enabled !== false ? 'checked' : ''}/> On</label>
        <b>${o.oneTime ? '🎉' : o.days === 1 ? '☀️' : '🏆'} ${esc(o.name || 'New offer')}</b>
        <button class="mini danger" type="button" data-offer-del title="Remove offer">Remove</button></div>
      <div class="form">
        <label>Name (English)<input name="name" maxlength="40" value="${esc(o.name || '')}" /></label>
        <label>Name (Roman Urdu)<input name="nameUr" maxlength="40" value="${esc(o.nameUr || '')}" /></label>
        <label>Length<select name="len">${LENGTHS.map(([d, l]) => `<option value="${d}" ${!custom && o.days === d ? 'selected' : ''}>${l}</option>`).join('')}<option value="custom" ${custom ? 'selected' : ''}>Custom…</option></select></label>
        <label class="${custom ? '' : 'hidden'}" data-custom>Days (1–90)<input name="days" type="number" min="1" max="90" value="${esc(o.days || 7)}" /></label>
        <label>Peak hours from (PKT)<select name="hFrom">${hourOpts(hrs.from)}</select><span class="hint">Optional: only rides finished in these hours count.</span></label>
        <label>Peak hours to<select name="hTo">${hourOpts(hrs.to)}</select></label>
        <label class="check"><input type="checkbox" name="oneTime" ${o.oneTime ? 'checked' : ''}/> One time only: new captains, first round after approval</label>
      </div>
      <div class="form tiers-form" data-tiers>${(o.tiers || []).map(tierRow).join('')}</div>
      <button class="mini" type="button" data-add-tier>+ Add tier</button>
      <p class="muted small">${o.oneTime ? 'Runs once per captain, from the day they are approved.' : 'Starts again by itself the moment a round ends (each captain\'s own rounds from their approval day; 1-day = today PKT).'} Max per round: <b>${pkr((o.tiers || []).reduce((s, t) => s + (Number(t.bonus) || 0), 0))}</b>.</p>
    </div>`;
  }
  function readOffers() {
    return [...$('rwOffers').querySelectorAll('.rw-offer')].map(el => {
      const q = n => el.querySelector(`[name=${n}]`);
      const len = q('len').value;
      const hFrom = q('hFrom').value, hTo = q('hTo').value;
      return {
        id: el.dataset.offer || undefined, name: q('name').value.trim(), nameUr: q('nameUr').value.trim(), enabled: q('enabled').checked, oneTime: q('oneTime').checked,
        days: len === 'custom' ? Number(q('days').value) : Number(len),
        hours: hFrom !== '' && hTo !== '' ? { from: Number(hFrom), to: Number(hTo) } : null,
        tiers: [...el.querySelectorAll('.tier-row')].map(r => ({ rides: Number(r.querySelector('[name=rides]').value), bonus: Number(r.querySelector('[name=bonus]').value) })),
      };
    });
  }
  function renderRewardsConfig(c) {
    const offers = c.captainOffers || [];
    $('rwConfig').innerHTML = `
      <h3>Settings</h3>
      <form id="rwForm" onsubmit="return false">
        <div class="rw-section full"><h4>🧑 Rider welcome offer <label class="switch"><input type="checkbox" name="riderEnabled" ${c.riderEnabled ? 'checked' : ''}/> On</label></h4>
          <div class="form">
            <label>Discount per ride (Rs)<input name="riderAmount" type="number" min="0" max="1000" step="10" value="${esc(c.riderAmount)}" /></label>
            <label>Number of rides<input name="riderRides" type="number" min="0" max="20" value="${esc(c.riderRides)}" /></label>
            <label>Rider always pays at least (Rs)<input name="minRiderPays" type="number" min="0" max="500" step="10" value="${esc(c.minRiderPays)}" /><span class="hint">The discount never brings a fare below this.</span></label>
          </div>
        </div>
        <div class="rw-section full"><h4>🧑‍✈️ Captain bonus offers <label class="switch"><input type="checkbox" name="captainEnabled" ${c.captainEnabled ? 'checked' : ''}/> On</label></h4>
          <p class="muted small">All offers that are On run at the same time (like Uber / Yango quests) and every ride counts for each of them. Each tier pays once per round.</p>
          <div class="form">
            <label>Min ride length (km)<input name="captainMinKm" type="number" min="0" max="20" step="0.5" value="${esc(c.captainMinKm)}" /></label>
            <label>Max rides per rider (per round)<input name="captainMaxPerRider" type="number" min="1" max="50" value="${esc(c.captainMaxPerRider)}" /><span class="hint">Stops two friends farming rides.</span></label>
          </div>
          <div id="rwOffers">${offers.map(offerBlock).join('')}</div>
          <button class="mini" id="rwAddOffer" type="button">+ Add offer</button> <button class="mini" id="rwResetOffers" type="button">Reset to default offers</button>
        </div>
      </form>
      <div class="form-actions"><span id="rwMsg" class="error"></span><button class="btn" id="rwSave" type="button">Save rewards</button></div>`;
    const form = $('rwForm');
    form.addEventListener('input', () => { rwEditing = true; });
    form.addEventListener('change', e => {
      rwEditing = true;
      if (e.target.name === 'len') e.target.closest('.rw-offer').querySelector('[data-custom]').classList.toggle('hidden', e.target.value !== 'custom');
    });
    $('rwOffers').onclick = e => {
      const box = e.target.closest('.rw-offer'); if (!box) return;
      if (e.target.closest('[data-add-tier]')) { rwEditing = true; const t = box.querySelector('[data-tiers]'); const n = t.children.length; if (n < 5) t.insertAdjacentHTML('beforeend', tierRow({ rides: (n + 1) * 5, bonus: 50 }, n)); }
      const del = e.target.closest('[data-tier-del]'); if (del && box.querySelectorAll('.tier-row').length > 1) { rwEditing = true; del.closest('.tier-row').remove(); }
      if (e.target.closest('[data-offer-del]') && confirm('Remove this offer? Bonuses already earned stay.')) { rwEditing = true; box.remove(); }
    };
    $('rwAddOffer').onclick = () => { rwEditing = true; if ($('rwOffers').children.length >= 8) return; $('rwOffers').insertAdjacentHTML('beforeend', offerBlock({ name: 'Evening rush', nameUr: 'Shaam ka rush', days: 3, enabled: true, hours: { from: 17, to: 21 }, tiers: [{ rides: 5, bonus: 100 }] })); };
    const save = async body => {
      const msg = $('rwMsg'); msg.className = 'error'; msg.textContent = '';
      try { await api('/admin/rewards/settings', { method: 'PUT', body: JSON.stringify(body) }); rwEditing = false; msg.className = 'ok-text'; msg.textContent = 'Saved ✓'; load(); }
      catch (err) { msg.textContent = err.message; }
    };
    $('rwResetOffers').onclick = () => { if (confirm('Put back Daily quest, Weekly challenge and New captain welcome? Your own offers are removed. Bonuses already earned stay.')) save({ captainOffers: 'default' }); };
    $('rwSave').onclick = () => {
      const f = $('rwForm');
      save({
        riderEnabled: f.riderEnabled.checked, riderAmount: Number(f.riderAmount.value), riderRides: Number(f.riderRides.value), minRiderPays: Number(f.minRiderPays.value),
        captainEnabled: f.captainEnabled.checked, captainMinKm: Number(f.captainMinKm.value), captainMaxPerRider: Number(f.captainMaxPerRider.value),
        captainOffers: readOffers(),
      });
    };
  }
  function renderRewards(r, cfg) {
    document.querySelectorAll('[data-rwperiod]').forEach(b => b.classList.toggle('on', b.dataset.rwperiod === rwPeriod));
    const t = r.totals;
    $('rwTotals').innerHTML = [
      ['Rider discounts', pkr(t.discounts), true], ['Discounted rides', t.discountRides], ['Riders who used it', t.riders],
      ['Cash / online discounts', `${pkr(t.discountsCash)} / ${pkr(t.discountsOnline)}`],
      ['Captain bonuses', pkr(t.bonuses), true], ['Bonuses earned', t.bonusesCount], ['Bonuses paid out', pkr(t.bonusesPaid)],
      ['Rewards you owe captains now', pkr(t.owedNow), true],
    ].map(([l, v, hl]) => `<div class="stat ${hl ? 'hl' : ''}"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('');
    if (!rwEditing || !$('rwForm')) renderRewardsConfig(cfg);
    const ch = r.challenge;
    const live = (ch.offers || []).filter(o => o.enabled);
    $('rwChWindow').textContent = live.length ? `· ${live.length} offer(s) running, each captain's own rounds` : '· no offers on';
    const cell = o => !o ? '<span class="muted">—</span>' : `<div class="rw-prog"><i style="width:${o.max ? Math.min(100, (o.done ? 100 : (o.count * 100 / Math.max(1, (o.next ? o.next.rides : o.count))))) : 0}%"></i></div>
      <small>${o.count} rides · ${o.next ? `${o.next.left} more → ${pkr(o.next.bonus)}` : 'all tiers ✓'}${o.credited ? ` · <b style="color:var(--ok)">${pkr(o.credited)}</b>` : ''}<br>${o.days === 1 ? 'today' : `${o.daysLeft} day(s) left · round ${o.round}`}</small>`;
    $('rwChallenge').innerHTML = ch.captains.length && live.length ? `
      <tr><th>Captain</th>${live.map(o => `<th>${esc(o.name)}<br><small class="muted">${o.oneTime ? 'one time' : o.days === 1 ? 'daily' : o.days + ' days'}${o.hours ? ` · ${o.hours.from}:00–${o.hours.to}:00` : ''}</small></th>`).join('')}</tr>
      ${ch.captains.map(c => `<tr><td>${esc(c.name)}<br><small>${esc(c.phone)}</small></td>${live.map(o => `<td>${cell((c.offers || []).find(x => x.id === o.id))}</td>`).join('')}</tr>`).join('')}`
      : '<tr><td class="empty">No completed rides in the running offers yet</td></tr>';
    $('rwRiderPeriod').textContent = '· ' + PERIOD_LABEL[r.period];
    $('rwRiders').innerHTML = r.riders.length ? `
      <tr><th>Rider</th><th class="num">Discounted rides (period)</th><th class="num">Discount</th><th>Offer used</th><th>Last used</th></tr>
      ${r.riders.map(x => `<tr><td>${esc(x.name)}<br><small>${esc(x.phone)}</small></td><td class="num">${x.rides}</td><td class="num"><b>${pkr(x.discount)}</b></td>
        <td><span class="rw-tag">${x.usedAll}/${x.of}</span></td><td>${when(x.last)}</td></tr>`).join('')}`
      : '<tr><td class="empty">No welcome-offer rides in this period</td></tr>';
    $('rwCapPeriod').textContent = '· ' + PERIOD_LABEL[r.period];
    $('rwCaptains').innerHTML = r.captains.length ? `
      <tr><th>Captain</th><th class="num">Bonuses</th><th>By offer</th><th class="num">Amount</th><th class="num">Paid out</th></tr>
      ${r.captains.map(x => `<tr><td>${esc(x.name)}<br><small>${esc(x.phone)}</small></td><td class="num">${x.bonuses}</td><td>${Object.entries(x.offers || {}).map(([n, a]) => `<span class="rw-tag">${esc(n)} ${pkr(a)}</span>`).join(' ') || x.tiers.map(n => `<span class="rw-tag">${n} rides</span>`).join(' ')}</td>
        <td class="num"><b>${pkr(x.amount)}</b></td><td class="num">${x.paid ? pkr(x.paid) : '—'}</td></tr>`).join('')}`
      : '<tr><td class="empty">No bonuses earned in this period</td></tr>';
  }

  function setFareCount(n) { const el = $('fareCount'); el.textContent = n; el.classList.toggle('hidden', !n); }
  function renderFares(r, cfg) {
    fares = r.payments; setFareCount(r.counts.pending);
    $('gatewayInfo').innerHTML = `<span>Online transfer: <b>${cfg.manual && cfg.manual.enabled ? 'ON' : 'OFF'}</b></span> · <span>Easypaisa (TID): <b>${cfg.easypaisa.enabled ? 'ON' : 'OFF'}</b></span> · <span>JazzCash: <b>${cfg.jazzcash.enabled ? 'ON (' + esc(cfg.jazzcash.env) + ')' : 'OFF'}</b></span> · <span>Card (Safepay): <b>${cfg.safepay.enabled ? 'ON (' + esc(cfg.safepay.env) + ')' : 'OFF'}</b></span> · <span><b>${r.counts.pending}</b> to review</span>`;
    $('fares').innerHTML = fares.length ? `
      <tr><th>Submitted</th><th>Rider</th><th>Ride</th><th class="num">Amount</th><th>Method</th><th>TID / ref</th><th>Status</th><th></th></tr>
      ${fares.map(p => `<tr>
        <td>${when(p.createdAt)}</td><td>${esc(p.passenger?.name)}<br><small>${esc(p.passenger?.phone)}</small></td>
        <td class="wrap">${esc(p.ride?.pickup)} → ${esc(p.ride?.drop)}<br><small>${esc(p.ride?.status || '')}</small></td>
        <td class="num"><b>${pkr(p.amount)}</b></td><td class="wrap">${esc(fareMethod(p))}${p.mode ? ` <small>(${esc(p.mode)})</small>` : ''}${p.env === 'sandbox' ? ' <small>(sandbox)</small>' : ''}${p.payTo ? `<br><small>to ${payToLine(p.payTo)}</small>` : ''}</td>
        <td><b>${esc(p.tid || p.txnRef || '—')}</b>${p.responseCode ? `<br><small>code ${esc(p.responseCode)}</small>` : ''}${p.proofUrl ? `<br><a href="${esc(p.proofUrl)}" target="_blank" rel="noopener"><img src="${esc(p.proofUrl)}" alt="screenshot" style="max-width:72px;max-height:96px;border-radius:6px;margin-top:4px;border:1px solid var(--border)"></a>` : ''}</td>
        <td>${badge(p.status)}${p.reason ? `<br><small class="wrap">${esc(p.reason)}</small>` : ''}${p.reviewedAt ? `<br><small>${when(p.reviewedAt)}${p.reviewedBy && p.reviewedBy !== 'admin' ? ' · ' + esc(p.reviewedBy) : ''}</small>` : ''}</td>
        <td>${p.reviewable || (p.status === 'pending' && p.method === 'easypaisa') ? `<button class="mini ok" data-fare-approve="${p.id}">${p.method === 'manual' ? 'Verify' : 'Approve'}</button><button class="mini danger" data-fare-reject="${p.id}">Reject</button>` : ''}</td>
      </tr>`).join('')}` : `<tr><td class="empty">${$('fareStatus').value === 'pending' ? 'No rider payments waiting for review' : 'Nothing here yet'}</td></tr>`;
  }
  // Receiving accounts for "Pay online (manual transfer)": shown to riders in the app, nothing hardcoded there.
  async function openManualPay() {
    openPayModal('<p>Loading…</p>');
    try {
      const { settings: s } = await api('/admin/manual-pay/settings');
      openPayModal(`
        <h3>Receiving accounts (online transfer)</h3>
        <p class="muted">Riders see these in the app when they choose <b>Pay online</b>. Leave a number empty to hide that option. Changes show in the app right away.</p>
        <form id="mpForm" class="form">
          <label class="full"><span><input type="checkbox" name="enabled" ${s.enabled ? 'checked' : ''} style="height:auto;width:auto;margin-right:8px">Show "Pay online (transfer)" to riders</span></label>
          <label>Bank name<input name="bankName" maxlength="40" value="${esc(s.bank.bankName)}" placeholder="e.g. MCB" /></label>
          <label>Account title<input name="bankTitle" maxlength="60" value="${esc(s.bank.title)}" placeholder="Name on the account" /></label>
          <label>IBAN<input name="iban" maxlength="34" value="${esc(s.bank.iban)}" placeholder="PK00XXXX0000000000000000" /></label>
          <label>Raast ID<input name="raast" maxlength="34" value="${esc(s.bank.raast)}" placeholder="03XXXXXXXXX (optional)" /><span class="hint">Mobile number linked to Raast, or empty.</span></label>
          <label>Easypaisa account name<input name="epTitle" maxlength="60" value="${esc(s.easypaisa.title)}" /></label>
          <label>Easypaisa number<input name="epNumber" maxlength="13" value="${esc(s.easypaisa.number)}" placeholder="03XXXXXXXXX (empty = hidden)" /></label>
          <label>JazzCash account name<input name="jcTitle" maxlength="60" value="${esc(s.jazzcash.title)}" /></label>
          <label>JazzCash number<input name="jcNumber" maxlength="13" value="${esc(s.jazzcash.number)}" placeholder="03XXXXXXXXX (empty = hidden)" /></label>
          <label class="full">Note for riders (optional)<input name="note" maxlength="200" value="${esc(s.note)}" placeholder="e.g. Payments are checked 9am-11pm" /></label>
        </form>
        ${s.envEnabled === false ? '<p class="error small">RIDER_MANUAL_PAY_ENABLED=false is set in the server env, so riders do not see this option.</p>' : ''}
        <div class="form-actions"><span id="mpErr" class="error"></span><button class="ghost" data-pay-cancel>Cancel</button><button class="btn" id="mpSave">Save</button></div>`);
      $('mpSave').onclick = async () => {
        const f = $('mpForm');
        const body = { enabled: f.enabled.checked, note: f.note.value,
          bank: { bankName: f.bankName.value, title: f.bankTitle.value, iban: f.iban.value, raast: f.raast.value },
          easypaisa: { title: f.epTitle.value, number: f.epNumber.value }, jazzcash: { title: f.jcTitle.value, number: f.jcNumber.value } };
        try { await api('/admin/manual-pay/settings', { method: 'PUT', body: JSON.stringify(body) }); closePay(); load(); }
        catch (err) { $('mpErr').textContent = err.message; }
      };
    } catch (err) { openPayModal(`<p class="error">${esc(err.message)}</p>`); }
  }
  $('manualPayBtn').onclick = openManualPay;
  document.addEventListener('click', async e => {
    const ap = e.target.closest('[data-fare-approve]');
    if (ap) {
      const p = fares.find(x => x.id === ap.dataset.fareApprove);
      if (!p) return;
      const where = p.method === 'manual' ? `your ${CHANNEL[p.channel] || 'bank / wallet'} account${p.payTo ? ' (' + [p.payTo.iban, p.payTo.raast, p.payTo.number].filter(Boolean).join(' / ') + ')' : ''}` : 'your Easypaisa account';
      if (!confirm(`${p.method === 'manual' ? 'Verify' : 'Approve'} ${pkr(p.amount)} from ${p.passenger?.name || 'rider'}?\nTID ${p.tid}\n\nOnly approve after you see this payment in ${where}.`)) return;
      try { const r = await api(`/admin/ride-payments/${p.id}/approve`, { method: 'POST' }); load(); if (r.duplicate) alert('Approved, but this ride was already paid another way. Refund this amount to the rider.'); }
      catch (err) { alert(err.message); }
      return;
    }
    const rj = e.target.closest('[data-fare-reject]');
    if (rj) {
      const p = fares.find(x => x.id === rj.dataset.fareReject); if (!p) return;
      openPayModal(`<h3>Reject rider payment</h3><p class="muted">${esc(p.passenger?.name)} · ${pkr(p.amount)} · TID <b>${esc(p.tid)}</b></p>
        <form id="fareRej" class="form"><label class="full">Reason (the rider sees this)<input name="reason" maxlength="300" placeholder="e.g. TID not found / amount does not match" /></label></form>
        <div class="form-actions"><span id="fareRejErr" class="error"></span><button class="ghost" data-pay-cancel>Cancel</button><button class="btn danger" id="fareRejSave">Reject</button></div>`);
      $('fareRejSave').onclick = async () => {
        try { await api(`/admin/ride-payments/${p.id}/reject`, { method: 'POST', body: JSON.stringify({ reason: $('fareRej').reason.value }) }); closePay(); load(); }
        catch (err) { $('fareRejErr').textContent = err.message; }
      };
    }
  });

  // Live refresh (v2.3): one load at a time, newest view wins, fast on live lists, slower on heavy reports.
  // auto=true (timer/focus): skip if a load is already running. User actions always load, after any running one,
  // so an older response can never paint over a newer filter.
  let running = Promise.resolve(), inFlight = false, loadSeq = 0;
  function load(auto = false) {
    if (auto && inFlight) return running;
    const seq = ++loadSeq;
    inFlight = true;
    running = running.catch(() => {}).then(() => (seq === loadSeq ? loadView(() => seq === loadSeq) : null)).finally(() => { if (seq === loadSeq) inFlight = false; });
    return running;
  }
  async function loadView(isCurrent) {
    try {
      if (view === 'dashboard') {
        const [s, r, st] = await Promise.all([api('/admin/stats'), api('/admin/rides'), api('/admin/storage').catch(() => null)]);
        $('kpis').innerHTML = kpiCards(s);
        const cards = [
          ['Total users', s.users], ['Captains', s.captains],
          ['Active rides', s.active],
          ['Completed', s.completed], ['Cancelled', s.cancelled],
          ['Gross fares', pkr(s.grossPkr), true],
          ['Commission owed', pkr(s.commissionOwedPkr), true], ['Commission paid', pkr(s.commissionPaidPkr), true],
        ];
        setKycCount(s.kycPending || 0); setPayCount(s.paymentsPending || 0); setFareCount(s.ridePaymentsPending || 0);
        cards.push(['Payouts due to captains', pkr(s.payoutsDuePkr || 0)], ['Fare payments to review', s.ridePaymentsPending || 0]);
        cards.splice(3, 0, ['Payments to review', s.paymentsPending || 0]);
        cards.splice(2, 0, ['KYC pending review', s.kycPending || 0]);
        $('stats').innerHTML = cards.map(([l, v, hl]) => `<div class="stat ${hl ? 'hl' : ''}"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('');
        $('storage').innerHTML = storageCard(st && st.storage);
        $('latest').innerHTML = rideRows(r.rides.slice(0, 10));
      } else if (view === 'earnings') {
        const [d, po, hist] = await Promise.all([api('/admin/earnings?period=' + period), api('/admin/payouts'), api('/admin/payouts/history')]);
        earn = d; renderEarnings(d, po, hist.payouts);
      } else if (view === 'fares') {
        const [r, cfg] = await Promise.all([api('/admin/ride-payments?status=' + $('fareStatus').value), api('/admin/payments/config')]);
        renderFares(r, cfg);
      } else if (view === 'push') {
        renderPush(await api('/admin/push'));
      } else if (view === 'rewards') {
        const [rep, cfg] = await Promise.all([api('/admin/rewards/report?period=' + rwPeriod), api('/admin/rewards/settings')]);
        renderRewards(rep, cfg.settings);
      } else if (view === 'rides') {
        const st = $('rideStatus').value;
        const [rl, rr, sg, sgl, of, ofl, sc, sp, stp, shs, sha] = await Promise.all([api('/admin/rides' + (st ? '?status=' + st : '')), api('/admin/ride-rules').catch(() => null), api('/admin/surge').catch(() => null), api('/admin/surge/live').catch(() => null), api('/admin/offer-fare').catch(() => null), api('/admin/offer-fare/live').catch(() => null), api('/admin/scheduled-rides').catch(() => null), api('/admin/saved-places').catch(() => null), api('/admin/stops-settings').catch(() => null), api('/admin/share-settings').catch(() => null), api('/admin/safety-alerts').catch(() => null)]);
        $('rides').innerHTML = rideRows(rl.rides);
        if (rr && rr.settings) renderRideRules(rr.settings);
        if (sg && sg.settings) renderSurge(sg.settings, sgl);
        if (of && of.settings) renderOfferFare(of.settings, ofl);
        if (sc && sc.settings) renderScheduled(sc);
        if (sp && sp.settings) renderSavedPlaces(sp);
        if (stp && stp.settings) renderStops(stp);
        if (shs && shs.settings) renderShare(shs, sha && sha.alerts);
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
          <tr><th>Driver</th><th>CNIC</th><th>Auto-check</th><th>Phone</th><th>Vehicle</th><th>Plate</th><th>Status</th><th>${st === 'pending' ? 'Submitted' : 'Reviewed'}</th><th></th></tr>
          ${r.drivers.map(d => `<tr>
            <td>${person({ name: d.fullName || d.name, avatarUrl: d.avatarUrl }, d.fullName && d.fullName !== d.name ? esc(d.name) : '')}</td>
            <td>${esc(d.cnic) || '—'}${d.expiry ? `<br><small>exp ${esc(d.expiry)}</small>` : ''}</td><td>${st === 'not_submitted' ? '' : autoBadge(d.auto)}</td><td>${esc(d.phone)}</td>
            <td>${esc(d.vehicle?.type)} · ${esc(d.vehicle?.model)}</td><td>${esc(d.vehicle?.plate)}</td>
            <td>${badge(d.kycStatus)}${d.kycStatus === 'rejected' && d.reason ? `<br><small class="wrap">${esc(d.reason)}</small>` : ''}</td>
            <td>${when(st === 'pending' ? d.submittedAt : (d.reviewedAt || d.submittedAt))}</td>
            <td>${st === 'not_submitted' ? '' : `<button class="mini ${st === 'pending' ? 'ok' : ''}" data-kyc-open="${d.id}">${st === 'pending' ? 'Review' : 'View'}</button>`}</td>
          </tr>`).join('')}` : `<tr><td class="empty">${st === 'pending' ? 'No drivers waiting for review' : 'Nothing here yet'}</td></tr>`;
      } else if (view !== 'dashboard') {
        api('/admin/stats').then(s => { setKycCount(s.kycPending || 0); setPayCount(s.paymentsPending || 0); setFareCount(s.ridePaymentsPending || 0); }).catch(() => {});
      }
      if (!isCurrent()) return;
      $('updated').textContent = 'Live · updated ' + new Date().toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi' });
    } catch (err) { console.error(err); }
  }

  if (token) { show(true); load(); } else show(false);
  // Dashboard / rides / review queues change every few seconds; earnings and broadcasts are heavy and slow-moving.
  const LIVE_MS = { dashboard: 5000, rides: 5000, fares: 8000, payments: 8000, kyc: 10000, users: 15000, earnings: 30000, push: 30000, rewards: 20000 };
  let lastLoad = 0;
  const busyEditing = () => !$('kycModal').classList.contains('hidden') || !$('payModal').classList.contains('hidden')
    || (document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && document.activeElement.id !== 'userSearch');
  setInterval(() => {
    if (!token || document.hidden || busyEditing()) return;
    if (Date.now() - lastLoad >= (LIVE_MS[view] || 15000)) { lastLoad = Date.now(); load(true); }
  }, 1000);
  // Coming back to the tab/window: refresh at once instead of showing old numbers.
  const wake = () => { if (token && !document.hidden) { lastLoad = Date.now(); load(true); } };
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('focus', wake);
})();
