import type { RideStatus, VehicleType } from '../types';

export const pkr = (n: number) => `Rs ${Math.round(n).toLocaleString('en-PK')}`;
export const km = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)} km`;
export const mins = (n: number) => (n < 60 ? `${Math.round(n)} min` : `${Math.floor(n / 60)}h ${Math.round(n % 60)}m`);

export const VEHICLES: Record<VehicleType, { label: string; icon: string; desc: string }> = {
  bike: { label: 'Bike', icon: '🏍️', desc: '1 seat · sasta aur tez' },
  mini: { label: 'Mini', icon: '🚙', desc: '3 seats · Mehran / Alto' },
  car: { label: 'Car AC', icon: '🚗', desc: '4 seats · comfort' },
};

export const STATUS_TEXT: Record<RideStatus, { title: string; sub: string; color: string }> = {
  searching: { title: 'Captain dhoond rahe hain…', sub: 'Qareeb captains ko request bhej di gayi hai', color: '#F5A524' },
  accepted: { title: 'Captain mil gaya!', sub: 'Captain aap ki taraf aa raha hai', color: '#0E7C66' },
  arriving: { title: 'Captain pohnch gaya', sub: 'Pickup point par aap ka intezar hai', color: '#0E7C66' },
  ontrip: { title: 'Safar jari hai', sub: 'Manzil ki taraf ja rahe hain', color: '#3E63DD' },
  completed: { title: 'Ride complete', sub: 'SkarduRide istemal karne ka shukriya', color: '#30A46C' },
  cancelled: { title: 'Ride cancel ho gayi', sub: '', color: '#E5484D' },
};

export const CAPTAIN_STATUS_TEXT: Partial<Record<RideStatus, string>> = {
  accepted: 'Pickup ki taraf jayein',
  arriving: 'Passenger ka intezar',
  ontrip: 'Trip jari hai',
};

export function timeAgo(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'abhi';
  if (s < 3600) return `${Math.floor(s / 60)} min pehle`;
  return new Date(iso).toLocaleString('en-PK', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}
