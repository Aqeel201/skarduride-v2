import { API_URL } from '../config';
import { translate, translateError } from '../i18n/LanguageContext';
import type { AppVersion, Overdue, PaymentMethod, PaymentOption, RidePaymentAttempt, CommissionPayment, CommissionSummary, Earnings, KycInfo, KycKind, Estimate, Place, Ride, RideRequest, User, Vehicle, VehicleType, LatLng } from '../types';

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
      headers: { 'Content-Type': 'application/json', ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) },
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
  updateMe: (patch: { name?: string; vehicle?: Partial<Vehicle> }) => request<{ user: User }>('PATCH', '/me', patch),
  becomeCaptain: (vehicle: Vehicle) => request<{ user: User }>('POST', '/me/captain', { vehicle }),
  kyc: () => request<{ kyc: KycInfo }>('GET', '/kyc'),
  uploadKycImage: (kind: KycKind, base64: string) =>
    request<{ ok: boolean; kind: KycKind; size: number }>('POST', '/kyc/image', { kind, data: base64 }, 90000),
  submitKyc: (data: { fullName: string; cnic: string; vehicle: Vehicle }) =>
    request<{ user: User; kyc: KycInfo }>('POST', '/kyc/submit', data),

  estimate: (pickup: Place, drop: Place) => request<Estimate>('POST', '/fare/estimate', { pickup, drop }),
  requestRide: (pickup: Place, drop: Place, vehicleType: VehicleType, paymentMethod: PaymentMethod = 'cash') =>
    request<{ ride: Ride }>('POST', '/rides', { pickup, drop, vehicleType, paymentMethod }),
  paymentMethods: () => request<{ methods: PaymentOption[] }>('GET', '/payments/methods'),
  setRidePayment: (id: string, method: PaymentMethod) => request<{ ride: Ride }>('POST', `/rides/${id}/payment`, { method }),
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
  captainRequests: () => request<{ current: Ride | null; requests: RideRequest[]; overdue?: Overdue; blockedMessage?: string }>('GET', '/captain/requests'),
  acceptRide: (id: string) => request<{ ride: Ride }>('POST', `/captain/rides/${id}/accept`),
  updateRideStatus: (id: string, status: 'arriving' | 'ontrip' | 'completed') =>
    request<{ ride: Ride }>('POST', `/captain/rides/${id}/status`, { status }),
  earnings: () => request<Earnings>('GET', '/captain/earnings'),
  commission: () => request<CommissionSummary>('GET', '/captain/commission'),
  payEasypaisa: (tid: string, amount: number) => request<CommissionSummary & { ok: boolean }>('POST', '/captain/commission/easypaisa', { tid, amount }),
  startSafepay: (amount?: number) => request<{ paymentId: string; url: string; returnPrefix: string; env: string }>('POST', '/captain/commission/safepay', { amount }, 30000),
  checkSafepay: (id: string, cancelled?: boolean) =>
    request<CommissionSummary & { payment: CommissionPayment }>('POST', `/captain/commission/safepay/${id}/check`, { cancelled }, 30000),
};
