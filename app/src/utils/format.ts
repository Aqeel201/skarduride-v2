import type { StringKey } from '../i18n/strings';
import type { RideStatus, VehicleType } from '../types';

type T = (key: StringKey, params?: Record<string, string | number>) => string;

export const pkr = (n: number) => `Rs ${Math.round(n).toLocaleString('en-PK')}`;
export const km = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)} km`;
export const mins = (n: number) => (n < 60 ? `${Math.round(n)} min` : `${Math.floor(n / 60)}h ${Math.round(n % 60)}m`);

export const VEHICLES: Record<VehicleType, { label: string; icon: string; descKey: StringKey }> = {
  bike: { label: 'Bike', icon: '🏍️', descKey: 'v.bike.desc' },
  mini: { label: 'Mini', icon: '🚙', descKey: 'v.mini.desc' },
  car: { label: 'Car AC', icon: '🚗', descKey: 'v.car.desc' },
};

const STATUS_COLOR: Record<RideStatus, string> = {
  searching: '#F5A524', accepted: '#0E7C66', arriving: '#0E7C66', ontrip: '#3E63DD', completed: '#30A46C', cancelled: '#E5484D',
};

export function statusText(s: RideStatus, t: T) {
  return { title: t(`st.${s}.title` as StringKey), sub: t(`st.${s}.sub` as StringKey), color: STATUS_COLOR[s] };
}

export function captainStatusText(s: RideStatus, t: T) {
  return s === 'accepted' || s === 'arriving' || s === 'ontrip' ? t(`cst.${s}`) : s;
}

export function timeAgo(iso: string, t: T) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return t('t.now');
  if (s < 3600) return t('t.minAgo', { n: Math.floor(s / 60) });
  return new Date(iso).toLocaleString('en-PK', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}
