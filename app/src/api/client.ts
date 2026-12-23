import { API_URL } from '../config';
import { translate, translateError } from '../i18n/LanguageContext';
import { base64Bytes, base64Chunks, SINGLE_MAX_BYTES } from '../media/mediaUtils';
import type { Celebrate, Demand, Rewards, CallInfo, ChatMessage, ChatResponse, IceServer, EmergencyContact, MediaFile, MediaKind, ProfileStats, AppVersion, Overdue, PaymentMethod, PaymentOption, RidePaymentAttempt, CommissionPayment, CommissionSummary, Earnings, KycInfo, KycKind, Estimate, Place, ScheduledRide, Ride, RideRequest, RideToRate, User, Vehicle, VehicleType, LatLng } from '../types';

let authToken: string | null = null;
export const setAuthToken = (t: string | null) => { authToken = t; };

export class ApiError extends Error {
  constructor(message: string, public status: number, public data?: any) { super(message); }
}

async function request<T>(method: string, path: string, body?: unknown, timeoutMs = 20000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_URL}/api${path}`, {
      method,
      // X-SR-Features: tells the server this app can chat + take in-app calls (v2.3 P4) and shows rewards (v2.3 P5:
      // welcome discount is only applied for apps that can show the struck-through fare), manualpay = "Pay online"
      // bank / Raast / wallet transfer with TID (2026-12-16; older apps never get that method), waitotp = waiting charge
      // timer, "5 more min" and the ride-start code (OTA 2026-12-17; rides with an app without it never use them),
      // places = saved Home / Work + recent destinations (22 Dec 2026, Rider 2.3.9 / Captain 1.1.10).
      // stops = "Add a stop" multi-stop rides (23 Dec 2026, Rider 2.3.10 / Captain 1.1.11; captains without it never see rides with stops).
      // share = share trip link + safety check-in (24 Dec 2026, Rider 2.3.12 / Captain 1.1.13; older apps never get the new ride fields).
      // surge = demand pricing + quiet-time discount (18 Dec 2026, Rider 2.3.3 / Captain 1.1.3; older apps: normal fares).
      headers: { 'Content-Type': 'application/json', 'X-SR-Features': 'chat,call,rewards,manualpay,waitotp,surge,cnicauto,offerfare,schedule,places,stops,share', ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(data.error ? translateError(data.error) : `Request failed (${res.status})`, res.status, data);
    return data as T;
  } catch (e: any) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(e?.name === 'AbortError' ? translate('net.slow') : translate('net.offline'), 0);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Generic file upload (v2.3, used by Phase 4 chat): files up to 2.5 MB go in one request,
 * bigger ones (documents up to 5 MB) in 1.5 MB chunks so no request passes Vercel's 4.5 MB limit.
 */
async function uploadMedia(f: { kind: MediaKind | 'payProof'; base64: string; contentType: string; filename?: string; rideId?: string }, onProgress?: (done: number) => void): Promise<MediaFile> {
  const size = base64Bytes(f.base64);
  if (size <= SINGLE_MAX_BYTES) {
    const r = await request<{ media: MediaFile }>('POST', '/media', { kind: f.kind, data: f.base64, contentType: f.contentType, filename: f.filename, rideId: f.rideId }, 90000);
    onProgress?.(1); return r.media;
  }
  const start = await request<{ uploadId: string; chunks: number }>('POST', '/media/uploads', { kind: f.kind, size, contentType: f.contentType, filename: f.filename, rideId: f.rideId });
  const parts = base64Chunks(f.base64);
  for (let i = 0; i < parts.length; i++) {
    let tries = 0;
    for (;;) { // one retry per chunk on a flaky connection
      try { await request('POST', `/media/uploads/${start.uploadId}/chunks/${i}`, { data: parts[i] }, 90000); break; }
      catch (e) { if (++tries > 1 || (e instanceof ApiError && e.status >= 400 && e.status < 500)) throw e; }
    }
    onProgress?.((i + 1) / (parts.length + 1));
  }
  const r = await request<{ media: MediaFile }>('POST', `/media/uploads/${start.uploadId}/complete`, {}, 60000);
  onProgress?.(1); return r.media;
}

/** ?lat=&lng=&hd=&sp=&acc= for the captain poll (rounded: ~1 m is plenty, keeps URLs short). */
export function fixQuery(f?: { lat: number; lng: number; heading?: number; speed?: number; accuracy?: number } | null): string {
  if (!f || !Number.isFinite(f.lat) || !Number.isFinite(f.lng)) return '';
  let q = `?lat=${f.lat.toFixed(6)}&lng=${f.lng.toFixed(6)}`;
  if (f.heading != null && f.heading >= 0) q += `&hd=${Math.round(f.heading)}`;
  if (f.speed != null && f.speed >= 0) q += `&sp=${f.speed.toFixed(1)}`;
  if (f.accuracy != null && f.accuracy >= 0) q += `&acc=${Math.round(f.accuracy)}`;
  return q;
}

export const api = {
  requestOtp: (phone: string) =>
    request<{ ok: boolean; phone: string; isNewUser: boolean; demo: boolean; demoCode?: string }>('POST', '/auth/request-otp', { phone }),
  verifyOtp: (phone: string, code: string, name?: string) =>
    request<{ token: string; user: User }>('POST', '/auth/verify-otp', { phone, code, name }),
  googleLogin: (idToken: string, profile?: { phone: string; name: string }) =>
    request<{ token?: string; user?: User; needProfile?: boolean; email?: string; name?: string }>('POST', '/auth/google', { idToken, ...profile }),
  appVersion: (app: 'customer' | 'captain' = 'customer') => request<AppVersion>('GET', `/app/version${app === 'captain' ? '?app=captain' : ''}`),
  me: () => request<{ user: User }>('GET', '/me'),
  registerPush: (b: { token: string; app: 'customer' | 'captain'; platform: string; enabled: boolean; lang?: string }) =>
    request<{ ok: boolean; enabled: boolean }>('POST', '/push/register', b),
  unregisterPush: (token: string) => request<{ ok: boolean }>('POST', '/push/unregister', { token }),
  updateMe: (patch: { name?: string; vehicle?: Partial<Vehicle>; emergencyContact?: EmergencyContact | null }) => request<{ user: User }>('PATCH', '/me', patch),
  // v2.3 profile: photos (base64 JPEG from src/media/photo.ts), stats, account deletion
  setAvatar: (base64: string) => request<{ user: User }>('PUT', '/me/avatar', { data: base64, contentType: 'image/jpeg' }, 60000),
  removeAvatar: () => request<{ user: User }>('DELETE', '/me/avatar'),
  setVehiclePhoto: (base64: string) => request<{ user: User }>('PUT', '/me/vehicle-photo', { data: base64, contentType: 'image/jpeg' }, 60000),
  removeVehiclePhoto: () => request<{ user: User }>('DELETE', '/me/vehicle-photo'),
  meStats: () => request<ProfileStats>('GET', '/me/stats'),
  deleteAccount: () => request<{ ok: boolean }>('POST', '/me/delete', { confirm: 'DELETE' }),
  uploadMedia,
  becomeCaptain: (vehicle: Vehicle) => request<{ user: User }>('POST', '/me/captain', { vehicle }),
  kyc: () => request<{ kyc: KycInfo }>('GET', '/kyc'),
  uploadKycImage: (kind: KycKind, base64: string) =>
    request<{ ok: boolean; kind: KycKind; size: number }>('POST', '/kyc/image', { kind, data: base64 }, 90000),
  // 19 Dec 2026: reads an uploaded CNIC side on the server (OCR) to auto-fill the form
  scanKyc: (kind: 'cnicFront' | 'cnicBack') =>
    request<{ ok: boolean; kind: string; fields?: { cnic: string; name: string; fatherName: string; dob: string; issue: string; expiry: string; lifetime: boolean }; expired?: boolean; confidence?: number }>('POST', '/kyc/scan', { kind }, 60000),
  submitKyc: (data: { fullName: string; cnic: string; vehicle: Vehicle; expiry?: string; dob?: string; lifetime?: boolean }) =>
    request<{ user: User; kyc: KycInfo }>('POST', '/kyc/submit', data, 60000),

  estimate: (pickup: Place, drop: Place, stops?: { name: string; lat: number; lng: number }[]) => request<Estimate>('POST', '/fare/estimate', { pickup, drop, ...(stops ? { stops } : {}) }),
  /** surgeAccepted = the demand multiplier the rider saw (18 Dec 2026); the server answers 409 surgeChanged if it rose. */
  requestRide: (pickup: Place, drop: Place, vehicleType: VehicleType, paymentMethod: PaymentMethod = 'cash', surgeAccepted = 1, offerFare?: number, stops?: { name: string; lat: number; lng: number }[]) =>
    request<{ ride: Ride }>('POST', '/rides', { pickup, drop, vehicleType, paymentMethod, surgeAccepted, ...(offerFare ? { offerFare } : {}), ...(stops ? { stops } : {}) }),
  /** 22 Dec 2026 saved places (Home / Work / named) + recent destinations. Older servers: 404 -> callers show nothing. */
  places: () => request<any>('GET', '/places'),
  savePlace: (kind: 'home' | 'work', p: { name: string; lat: number; lng: number }) => request<any>('PUT', `/places/${kind}`, p),
  addPlace: (p: { label: string; name: string; lat: number; lng: number }) => request<any>('POST', '/places', p),
  removePlace: (id: string) => request<any>('DELETE', `/places/${encodeURIComponent(id)}`),
  clearRecentPlaces: () => request<any>('POST', '/places/recent/clear', {}),
  /** 21 Dec 2026 scheduled rides: book for later, list upcoming, cancel before captains are alerted. */
  scheduleRide: (pickup: Place, drop: Place, vehicleType: VehicleType, when: string) => request<{ scheduled: ScheduledRide }>('POST', '/scheduled-rides', { pickup, drop, vehicleType, when }),
  scheduledRides: () => request<{ scheduled: ScheduledRide[] }>('GET', '/scheduled-rides'),
  cancelScheduled: (id: string) => request<{ scheduled: ScheduledRide }>('POST', `/scheduled-rides/${id}/cancel`, {}),
  /** 20 Dec 2026 "Offer your fare": rider raises the offer / accepts or declines a captain's counter; captain counters. */
  raiseOffer: (id: string, amount: number) => request<{ ride: Ride }>('POST', `/rides/${id}/offer/raise`, { amount }),
  acceptCounter: (id: string, counterId: string) => request<{ ride: Ride }>('POST', `/rides/${id}/offer/accept`, { counterId }),
  declineCounter: (id: string, counterId: string) => request<{ ride: Ride }>('POST', `/rides/${id}/offer/decline`, { counterId }),
  counterRide: (id: string, amount: number) => request<{ ok: boolean; counter: { amount: number } }>('POST', `/captain/rides/${id}/counter`, { amount }),
  /** 18 Dec 2026: busy areas for the Captain app (where riders wait and captains are few). */
  captainDemand: (at?: { lat: number; lng: number } | null) =>
    request<Demand>('GET', '/captain/demand' + (at && Number.isFinite(at.lat) && Number.isFinite(at.lng) ? `?lat=${at.lat.toFixed(4)}&lng=${at.lng.toFixed(4)}` : '')),
  paymentMethods: () => request<{ methods: PaymentOption[] }>('GET', '/payments/methods'),
  setRidePayment: (id: string, method: PaymentMethod) => request<{ ride: Ride }>('POST', `/rides/${id}/payment`, { method }),
  payRideManual: (id: string, body: { channel: import('../types').TransferChannel; tid: string; proofMediaId?: string }) =>
    request<{ ride: Ride; payment: RidePaymentAttempt }>('POST', `/rides/${id}/pay/manual`, body),
  payRideEasypaisa: (id: string, tid: string) => request<{ ride: Ride; payment: RidePaymentAttempt }>('POST', `/rides/${id}/pay/easypaisa`, { tid }),
  payRideJazzCashCheckout: (id: string) =>
    request<{ paymentId: string; url: string; returnPrefix: string; txnRef: string; env: string }>('POST', `/rides/${id}/pay/jazzcash`, { mode: 'checkout' }, 30000),
  payRideJazzCashWallet: (id: string, mobile: string, cnicLast6: string) =>
    request<{ ride: Ride; payment: RidePaymentAttempt; message?: string }>('POST', `/rides/${id}/pay/jazzcash`, { mode: 'wallet', mobile, cnicLast6 }, 70000),
  payRideSafepay: (id: string) => request<{ paymentId: string; url: string; returnPrefix: string; env: string }>('POST', `/rides/${id}/pay/safepay`, {}, 30000),
  checkRidePayment: (id: string, cancelled?: boolean) =>
    request<{ ride: Ride; payment: RidePaymentAttempt | null }>('POST', `/rides/${id}/pay/check`, { cancelled }, 30000),
  cashCollected: (id: string) => request<{ ride: Ride }>('POST', `/captain/rides/${id}/cash-collected`),
  activeRide: () => request<{ ride: Ride | null; expired?: boolean }>('GET', '/rides/active'),
  ride: (id: string) => request<{ ride: Ride }>('GET', `/rides/${id}`),
  cancelRide: (id: string, reason?: string) => request<{ ride: Ride }>('POST', `/rides/${id}/cancel`, { reason }),
  rateRide: (id: string, stars: number, comment?: string) => request<{ ride: Ride }>('POST', `/rides/${id}/rate`, { stars, comment }),
  history: (as: 'passenger' | 'captain') => request<{ rides: Ride[] }>('GET', `/rides/history?as=${as}`),

  setOnline: (online: boolean, location?: LatLng) => request<{ user: User }>('POST', '/captain/status', { online, location }),
  sendLocation: (location: LatLng) => request<{ ok: boolean }>('POST', '/captain/location', { location }),
  // v2.3 P3: the GPS fix rides along on the poll (no extra request); older servers ignore the query.
  captainRequests: (fix?: { lat: number; lng: number; heading?: number; speed?: number; accuracy?: number } | null) =>
    request<{ current: Ride | null; requests: RideRequest[]; overdue?: Overdue; blockedMessage?: string; toRate?: RideToRate; online?: boolean }>('GET', '/captain/requests' + fixQuery(fix)), // online: false = server switched us Offline (19 Dec 2026)
  /** Dec 2026: captain rates the rider after a completed trip, or skips (once per ride). */
  rateRider: (id: string, body: { stars: number; tags?: string[]; comment?: string } | { skip: true }) => request<{ ride: Ride }>('POST', `/captain/rides/${id}/rate-rider`, body),
  nearbyCaptains: (p: LatLng, type?: VehicleType) =>
    request<{ cars: { lat: number; lng: number; heading: number; type: VehicleType }[]; nearestEtaMin: number | null }>('GET', `/captains/nearby?lat=${p.lat.toFixed(5)}&lng=${p.lng.toFixed(5)}${type ? `&type=${type}` : ''}`),
  acceptRide: (id: string) => request<{ ride: Ride }>('POST', `/captain/rides/${id}/accept`),
  updateRideStatus: (id: string, status: 'arriving' | 'ontrip' | 'completed', otp?: string) =>
    request<{ ride: Ride; celebrate?: Celebrate }>('POST', `/captain/rides/${id}/status`, otp !== undefined ? { status, otp } : { status }),
  // OTA 2026-12-17: "Please give me 5 min" (rider asks once) and the captain's Yes / No
  // 24 Dec 2026 share trip link + safety check-in (feature header share)
  shareTrip: (id: string) => request<{ url: string; ride: Ride }>('POST', `/rides/${id}/share`, {}),
  stopShareTrip: (id: string) => request<{ ride: Ride }>('DELETE', `/rides/${id}/share`),
  checkIn: (id: string, answer: 'ok' | 'help') => request<{ ok: boolean; ride: Ride }>('POST', `/rides/${id}/checkin`, { answer }),
  askWaitMore: (id: string) => request<{ ride: Ride }>('POST', `/rides/${id}/wait-more`, {}),
  answerWaitMore: (id: string, accept: boolean) => request<{ ride: Ride }>('POST', `/captain/rides/${id}/wait-more`, { accept }),
  rewards: () => request<Rewards>('GET', '/rewards'),
  earnings: () => request<Earnings>('GET', '/captain/earnings'),
  commission: () => request<CommissionSummary>('GET', '/captain/commission'),
  payEasypaisa: (tid: string, amount: number) => request<CommissionSummary & { ok: boolean }>('POST', '/captain/commission/easypaisa', { tid, amount }),
  startSafepay: (amount?: number) => request<{ paymentId: string; url: string; returnPrefix: string; env: string }>('POST', '/captain/commission/safepay', { amount }, 30000),
  // v2.3 P4: in-ride chat
  chat: (rideId: string, opts: { after?: string; open?: boolean } = {}) =>
    request<ChatResponse>('GET', `/rides/${rideId}/chat?${opts.after ? `after=${encodeURIComponent(opts.after)}&` : ''}${opts.open ? 'open=1' : ''}`, undefined, 15000),
  sendChat: (rideId: string, body: { clientId: string; type: 'text' | 'photo' | 'doc' | 'location'; text?: string; mediaId?: string; location?: { lat: number; lng: number; name: string }; quick?: string }) =>
    request<{ message: ChatMessage; duplicate?: boolean }>('POST', `/rides/${rideId}/chat`, body),
  chatTyping: (rideId: string, typing = true) => request<{ ok: boolean }>('POST', `/rides/${rideId}/chat/typing`, { typing }, 8000),
  reportChat: (rideId: string, reason: string, messageId?: string) => request<{ ok: boolean }>('POST', `/rides/${rideId}/chat/report`, { reason, messageId }),
  // v2.3 P4: in-app voice call signalling (WebRTC offer / answer / ICE through the server)
  startCall: (rideId: string, offer: { type: string; sdp: string }) =>
    request<{ call: CallInfo; iceServers: IceServer[] }>('POST', `/rides/${rideId}/calls`, { offer }),
  getCall: (id: string, iceFrom = 0, servers = false) => request<{ call: CallInfo; iceServers?: IceServer[] }>('GET', `/calls/${id}?ice=${iceFrom}${servers ? '&servers=1' : ''}`, undefined, 10000),
  answerCall: (id: string, answer: { type: string; sdp: string }) => request<{ call: CallInfo }>('POST', `/calls/${id}/answer`, { answer }),
  sendIce: (id: string, candidates: object[]) => request<{ ok: boolean }>('POST', `/calls/${id}/ice`, { candidates }, 10000),
  endCall: (id: string, reason?: 'failed' | 'busy') => request<{ call: CallInfo }>('POST', `/calls/${id}/end`, { reason }, 10000),
  iceServers: () => request<{ iceServers: IceServer[] }>('GET', '/calls/ice-servers'),
  checkSafepay: (id: string, cancelled?: boolean) =>
    request<CommissionSummary & { payment: CommissionPayment }>('POST', `/captain/commission/safepay/${id}/check`, { cancelled }, 30000),
};
