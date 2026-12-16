// v2.3 Phase 2 end-to-end checks: profile + vehicle photos, media upload (single + chunked), authenticated
// download with caching, size/type limits, ride-chat file access, admin storage usage, emergency contact,
// profile stats, account deletion. Called from flow.js after the ride flow (P = rider, C = approved captain).
const crypto = require('crypto');
const jpeg = n => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(n), Buffer.from([0xff, 0xd9])]);
const pdf = n => Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(n)]);
const b64 = b => b.toString('base64');

module.exports = async function v23p2({ call, ok, BASE, P, C }) {
  const raw = (path, headers = {}) => fetch(BASE + path, { headers });
  const rel = u => u.replace(/^\/api/, '');
  const created = [];

  // ---- profile photo ----
  let r = await call('PUT', '/me/avatar', { data: b64(jpeg(1000)) });
  ok(r.status === 401, 'avatar upload needs login');
  r = await call('PUT', '/me/avatar', { data: b64(Buffer.from('<html>hello</html>')) }, P.token);
  ok(r.status === 400, 'non-image avatar refused');
  r = await call('PUT', '/me/avatar', { data: b64(jpeg(1024 * 1024 + 10)) }, P.token);
  ok(r.status === 413, 'avatar over 1 MB refused (' + r.status + ')');
  r = await call('PUT', '/me/avatar', { data: 'A'.repeat(4 * 1024 * 1024) }, P.token);
  ok(r.status === 413, 'request body over the upload limit refused (' + r.status + ')');
  const av1 = jpeg(60 * 1024);
  r = await call('PUT', '/me/avatar', { data: b64(av1) }, P.token);
  ok(r.user && /^\/api\/media\/[a-f0-9]{24}\?e=\d+&s=/.test(r.user.avatarUrl || ''), 'rider profile photo saved, signed URL returned');
  const url1 = r.user && r.user.avatarUrl;
  const id1 = url1 && url1.split('/')[3].split('?')[0];

  let res = await raw(rel(url1));
  const body = Buffer.from(await res.arrayBuffer());
  ok(res.status === 200 && res.headers.get('content-type') === 'image/jpeg' && body.equals(av1), 'signed URL serves the exact photo');
  ok(/immutable/.test(res.headers.get('cache-control') || '') && /private/.test(res.headers.get('cache-control') || '') && res.headers.get('etag') === `"${id1}"`, 'photo has private immutable cache headers + ETag');
  res = await raw(rel(url1), { 'If-None-Match': `"${id1}"` });
  ok(res.status === 304, 'If-None-Match -> 304 (no re-download)');
  res = await raw(`/media/${id1}`);
  ok(res.status === 401, 'media without signature or token -> 401');
  res = await raw(rel(url1).replace(/s=[^&]+/, 's=AAAAAAAAAAAAAAAAAAAAAAAAAAA'));
  ok(res.status === 403, 'tampered signature -> 403');
  res = await raw(rel(url1).replace(/e=\d+/, 'e=1700000000'));
  ok(res.status === 403, 'expired signature -> 403');
  res = await raw(`/media/${id1}`, { Authorization: 'Bearer ' + C.token });
  ok(res.status === 200, 'another signed-in user can see a profile photo with a token');
  res = await raw(`/media/${id1}`, { Authorization: 'Bearer nonsense' });
  ok(res.status === 403, 'bad token -> 403');

  // replace -> old file deleted
  r = await call('PUT', '/me/avatar', { data: b64(jpeg(30 * 1024)) }, P.token);
  ok(r.user && r.user.avatarUrl && r.user.avatarUrl !== url1, 'profile photo changed');
  res = await raw(rel(url1));
  ok(res.status === 404, 'old photo deleted from storage on change');
  r = await call('GET', '/me', null, P.token);
  ok(r.user && r.user.avatarUrl, '/me returns avatarUrl');

  // captain photo + vehicle photo, visible on rides both ways
  r = await call('PUT', '/me/vehicle-photo', { data: b64(jpeg(1000)) }, P.token);
  ok(r.status === 403, 'rider cannot add a vehicle photo');
  r = await call('PUT', '/me/avatar', { data: b64(jpeg(20 * 1024)) }, C.token);
  ok(r.user && r.user.avatarUrl, 'captain profile photo saved');
  r = await call('PUT', '/me/vehicle-photo', { data: b64(jpeg(80 * 1024)) }, C.token);
  ok(r.user && r.user.vehiclePhotoUrl, 'captain vehicle photo saved');
  r = await call('GET', '/rides/history', null, P.token);
  const withCap = (r.rides || []).find(x => x.captain && String(x.captain.id) === String(C.user.id));
  ok(withCap && withCap.captain.avatarUrl && withCap.captain.vehiclePhotoUrl && withCap.captain.vehicle.plate, 'rider ride history: captain photo + vehicle photo + plate (old fields kept)');
  r = await call('GET', '/rides/history?as=captain', null, C.token);
  const withP = (r.rides || []).find(x => x.passenger && String(x.passenger.id) === String(P.user.id));
  ok(withP && withP.passenger.avatarUrl && withP.passenger.name, 'captain ride history: rider photo');
  res = await raw(rel(withCap.captain.vehiclePhotoUrl));
  ok(res.status === 200, 'vehicle photo URL loads');

  // ---- generic media: ride chat photo (Phase 4 storage) ----
  const rideId = withCap && withCap.id;
  await call('POST', '/auth/request-otp', { phone: '0346' + P.user.phone.slice(-7) });
  const S = await call('POST', '/auth/verify-otp', { phone: '0346' + P.user.phone.slice(-7), code: '123456', name: 'Stranger Test' });
  ok(!!S.token, 'stranger account for access checks');
  r = await call('POST', '/media', { kind: 'chatPhoto', data: b64(jpeg(5000)), rideId }, S.token);
  ok(r.status === 403, 'stranger cannot attach a file to someone else\'s ride');
  r = await call('POST', '/media', { kind: 'chatPhoto', data: b64(jpeg(5000)) }, P.token);
  ok(r.status === 403, 'chat file without a ride refused');
  r = await call('POST', '/media', { kind: 'chatPhoto', data: b64(jpeg(50 * 1024)), rideId }, P.token);
  ok(r.status === 201 && r.media && r.media.url, 'rider uploads a chat photo for the ride');
  const chatId = r.media && r.media.id; if (chatId) created.push([P.token, chatId]);
  res = await raw(`/media/${chatId}`, { Authorization: 'Bearer ' + C.token });
  ok(res.status === 200, 'captain of the ride can open the chat photo');
  res = await raw(`/media/${chatId}`, { Authorization: 'Bearer ' + S.token });
  ok(res.status === 403, 'stranger cannot open the chat photo');
  r = await call('POST', '/media', { kind: 'chatDoc', data: b64(Buffer.alloc(2.6 * 1024 * 1024, 1)), rideId }, P.token);
  ok(r.status === 413 && r.chunked, 'single upload over 2.5 MB is told to use chunks');
  r = await call('POST', '/media', { kind: 'virus', data: b64(jpeg(10)) }, P.token);
  ok(r.status === 400, 'unknown media kind refused');

  // ---- chunked upload: 3.2 MB PDF in 1.5 MB chunks ----
  const doc = pdf(3.2 * 1024 * 1024);
  const sha = crypto.createHash('sha256').update(doc).digest('hex');
  r = await call('POST', '/media/uploads', { kind: 'chatDoc', size: 6 * 1024 * 1024, contentType: 'application/pdf', rideId }, P.token);
  ok(r.status === 413, 'document over 5 MB refused before upload');
  const st = await call('POST', '/media/uploads', { kind: 'chatDoc', size: doc.length, contentType: 'application/pdf', filename: 'fare receipt.pdf', rideId, sha256: sha }, P.token);
  ok(st.status === 201 && st.chunks === 3 && st.chunkSize === 1.5 * 1024 * 1024, 'chunked upload started (3 chunks)');
  const cs = st.chunkSize;
  r = await call('POST', `/media/uploads/${st.uploadId}/chunks/0`, { data: b64(doc.slice(0, 1000)) }, P.token);
  ok(r.status === 400, 'wrong-size chunk refused');
  r = await call('POST', `/media/uploads/${st.uploadId}/chunks/0`, { data: b64(doc.slice(0, cs)) }, S.token);
  ok(r.status === 404, 'another user cannot write into my upload');
  for (let i = 0; i < 2; i++) await call('POST', `/media/uploads/${st.uploadId}/chunks/${i}`, { data: b64(doc.slice(i * cs, (i + 1) * cs)) }, P.token);
  r = await call('POST', `/media/uploads/${st.uploadId}/complete`, {}, P.token);
  ok(r.status === 400 && Array.isArray(r.missing) && r.missing[0] === 2, 'complete with a missing chunk refused');
  await call('POST', `/media/uploads/${st.uploadId}/chunks/2`, { data: b64(doc.slice(2 * cs)) }, P.token);
  r = await call('POST', `/media/uploads/${st.uploadId}/complete`, {}, P.token);
  ok(r.status === 201 && r.media && r.media.size === doc.length && r.media.contentType === 'application/pdf', 'chunked document assembled and stored');
  const docId = r.media && r.media.id; if (docId) created.push([P.token, docId]);
  res = await raw(rel(r.media.url));
  const got = Buffer.from(await res.arrayBuffer());
  ok(res.status === 200 && crypto.createHash('sha256').update(got).digest('hex') === sha && /attachment/.test(res.headers.get('content-disposition') || ''), 'document downloads intact (sha256 match, as attachment)');
  const st2 = await call('POST', '/media/uploads', { kind: 'chatDoc', size: 2000, contentType: 'application/pdf', rideId, sha256: 'a'.repeat(64) }, P.token);
  await call('POST', `/media/uploads/${st2.uploadId}/chunks/0`, { data: b64(pdf(2000 - 9)) }, P.token);
  r = await call('POST', `/media/uploads/${st2.uploadId}/complete`, {}, P.token);
  ok(r.status === 400, 'damaged upload (sha256 mismatch) refused');

  // ---- emergency contact, stats ----
  r = await call('PATCH', '/me', { emergencyContact: { name: 'Brother', phone: '12345' } }, P.token);
  ok(r.status === 400, 'invalid emergency number refused');
  r = await call('PATCH', '/me', { emergencyContact: { name: 'Me', phone: P.user.phone } }, P.token);
  ok(r.status === 400, 'own number as emergency contact refused');
  r = await call('PATCH', '/me', { emergencyContact: { name: 'Brother', phone: '+92 345 1234567' } }, P.token);
  ok(r.user && r.user.emergencyContact && r.user.emergencyContact.phone === '03451234567', 'emergency contact saved (number normalised)');
  r = await call('PATCH', '/me', { name: ' ' }, P.token);
  ok(r.status === 400, 'empty name refused');
  r = await call('GET', '/me/stats', null, P.token);
  ok(r.ridesTaken >= 1 && r.memberSince && r.rating > 0, `rider stats (${r.ridesTaken} rides, ${r.kmRidden} km)`);
  r = await call('GET', '/me/stats', null, C.token);
  ok(r.tripsDriven >= 1, `captain stats (${r.tripsDriven} trips)`);

  // ---- admin ----
  r = await call('GET', '/admin/storage');
  ok(r.status === 401, 'admin storage usage needs admin');
  r = await call('GET', '/admin/storage', null, P.token);
  ok(r.status === 401, 'user token cannot read storage usage');
  if (process.env.ADMIN_PASSWORD) {
    const A = (await call('POST', '/admin/login', { password: process.env.ADMIN_PASSWORD })).token;
    r = await call('GET', '/admin/storage?fresh=1', null, A);
    ok(r.storage && r.storage.mediaBytes >= doc.length && r.storage.limitBytes === 512 * 1024 * 1024 && r.storage.kinds.avatar, `admin storage usage (media ${(r.storage && r.storage.mediaBytes / 1048576 || 0).toFixed(1)} MB, db ${r.storage && r.storage.usedPct}% of 512 MB)`);
    r = await call('GET', `/admin/users/${C.user.id}`, null, A);
    ok(r.user && r.user.avatarUrl && r.user.vehiclePhotoUrl && r.stats && r.stats.tripsDriven >= 1, 'admin user detail: photos + stats');
    r = await call('GET', `/admin/users/${P.user.id}`, null, A);
    ok(r.user && r.user.emergencyContact && r.user.emergencyContact.name === 'Brother', 'admin sees emergency contact');
    res = await raw(`/media/${chatId}`, { Authorization: 'Bearer ' + A });
    ok(res.status === 200, 'admin can open any media with the admin token');
    r = await call('GET', '/admin/users?captains=1', null, A);
    ok((r.users || []).some(u => String(u.id) === String(C.user.id) && u.avatarUrl), 'admin captain list carries photo URLs');
  }

  // ---- account deletion ----
  await call('PUT', '/me/avatar', { data: b64(jpeg(2000)) }, S.token);
  const sMe = await call('GET', '/me', null, S.token);
  r = await call('POST', '/me/delete', {}, S.token);
  ok(r.status === 400, 'delete needs explicit confirmation');
  r = await call('POST', '/me/delete', { confirm: 'DELETE' }, S.token);
  ok(r.ok, 'account deleted');
  r = await call('GET', '/me', null, S.token);
  ok(r.status === 403 || r.status === 401, 'deleted account token no longer works');
  res = await raw(rel(sMe.user.avatarUrl));
  ok(res.status === 404, 'deleted account photo removed from storage');
  await call('POST', '/auth/request-otp', { phone: '0346' + P.user.phone.slice(-7) });
  const again = await call('POST', '/auth/verify-otp', { phone: '0346' + P.user.phone.slice(-7), code: '123456', name: 'New Stranger' });
  ok(again.token && again.user && again.user.id !== S.user.id, 'same number can sign up fresh after deletion');
  if (again.token) await call('POST', '/me/delete', { confirm: 'DELETE' }, again.token);

  // ---- cleanup (keep the shared test DB small) ----
  r = await call('DELETE', `/media/${docId}`, null, C.token);
  ok(r.status === 404, 'only the owner can delete a file');
  for (const [tok, id] of created) await call('DELETE', `/media/${id}`, null, tok);
  r = await call('DELETE', '/me/avatar', null, P.token);
  ok(r.user && !r.user.avatarUrl, 'profile photo removed');
  await call('DELETE', '/me/avatar', null, C.token); await call('DELETE', '/me/vehicle-photo', null, C.token);
  await call('PATCH', '/me', { emergencyContact: null }, P.token);
  res = await raw(`/media/${docId}`, { Authorization: 'Bearer ' + P.token });
  ok(res.status === 404, 'deleted file is gone');
};
