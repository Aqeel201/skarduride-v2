export type LatLng = { lat: number; lng: number };
export type Place = LatLng & { name: string; area?: string };
export type VehicleType = 'bike' | 'mini' | 'car';
export type RideStatus = 'searching' | 'accepted' | 'arriving' | 'ontrip' | 'completed' | 'cancelled';

export type Vehicle = { type: VehicleType; model: string; plate: string; color: string };
export type User = {
  id: string; phone: string; name: string; isCaptain: boolean; vehicle?: Vehicle;
  online: boolean; rating: number; ratingCount: number; createdAt: string;
  email?: string; google?: boolean;
  kyc?: { status: KycStatus; reason?: string };
  avatarUrl?: string; vehiclePhotoUrl?: string; emergencyContact?: EmergencyContact; // v2.3
};
export type EmergencyContact = { name: string; phone: string };
export type ProfileStats = { ridesTaken: number; kmRidden: number; tripsDriven: number; kmDriven: number; rating: number; ratingCount: number; memberSince: string };
export type MediaKind = 'avatar' | 'vehicle' | 'chatPhoto' | 'chatDoc';
export type MediaFile = { id: string; kind: MediaKind; size: number; contentType: string; url: string };
export type CommissionPaymentStatus = 'pending' | 'approved' | 'rejected';
export type CommissionPayment = {
  id: string; amount: number; method: 'easypaisa' | 'safepay' | 'offset'; status: CommissionPaymentStatus | 'initiated' | 'failed';
  tid?: string; reason?: string; createdAt: string; reviewedAt?: string;
};
export type UnpaidRide = {
  id: string; fare: number; commission: number; due: number; ratePct?: number; pickup?: string; drop?: string;
  distanceKm?: number; vehicleType?: VehicleType; completedAt: string;
};
export type Overdue = {
  blocked: boolean; warn: boolean; owed: number; limitPkr: number; maxDays: number; oldestDays: number;
  daysLeft: number | null; leftPkr: number | null; reason: 'amount' | 'days' | null;
};
export type CaptainPayout = { id: string; share: number; offset: number; amount: number; method: string; tid?: string; rides: number; paidAt: string };
export type CommissionSummary = {
  ratePct: number;
  earnings: { gross: number; trips: number; net: number; cashTrips?: number; onlineTrips?: number };
  commission: { total: number; paid: number; pending: number; owed: number; payable: number; credit: number; kept?: number };
  online?: { trips: number; kept: number; shareDue: number; paidOut: number; payouts: CaptainPayout[] };
  overdue?: Overdue;
  unpaidRides: UnpaidRide[]; unpaidCount: number;
  payments: CommissionPayment[];
  payTo: { easypaisaName: string; easypaisaNumber: string; androidPackage: string };
  safepay: { enabled: boolean; env?: 'sandbox' | 'production' };
};
export type KycStatus = 'not_submitted' | 'pending' | 'approved' | 'rejected';
export type KycKind = 'cnicFront' | 'cnicBack' | 'selfie' | 'license' | 'vehicleReg';
export type KycInfo = {
  status: KycStatus; reason?: string; fullName: string; cnic: string;
  submittedAt?: string; reviewedAt?: string; vehicle?: Vehicle; images: Record<KycKind, boolean>;
};
export type AppVersion = {
  latestVersion: string; versionCode: number; apkUrl: string; releaseUrl?: string;
  notes: string[]; notesUr?: string[]; minSupportedVersionCode?: number;
};
export type Captain = { id: string; name: string; phone: string; vehicle: Vehicle; rating: number; ratingCount?: number; location?: LatLng; heading?: number; locationAt?: string; avatarUrl?: string; vehiclePhotoUrl?: string };
export type PaymentMethod = 'cash' | 'easypaisa' | 'jazzcash' | 'safepay';
export type RidePaymentInfo = { method: PaymentMethod; status: 'unpaid' | 'pending' | 'paid' | 'failed'; collectedBy?: 'captain' | 'skarduride'; paidAt?: string };
export type PaymentOption = {
  id: PaymentMethod; env?: 'sandbox' | 'production'; checkout?: boolean; wallet?: boolean;
  payTo?: { name: string; number: string; androidPackage: string };
};
export type RidePaymentAttempt = {
  id: string; method: PaymentMethod; mode?: 'checkout' | 'wallet'; amount: number; status: 'initiated' | 'pending' | 'paid' | 'failed' | 'rejected';
  tid?: string; txnRef?: string; reason?: string; createdAt: string;
};
export type Ride = {
  id: string; status: RideStatus; vehicleType: VehicleType; pickup: Place; drop: Place;
  distanceKm: number; durationMin: number; fare: number; rating?: number; cancelledBy?: string;
  payment?: RidePaymentInfo; commission?: number; captainShare?: number;
  createdAt: string; captain: Captain | null;
  /** v2.3 P3: live distance / ETA from the server (straight line x road factor); apps refine it with the route. */
  tracking?: { target: 'pickup' | 'drop'; distanceKm: number; etaMin: number | null; heading?: number; updatedAt?: string; stale: boolean };
  passenger: { id: string; name: string; phone: string; rating: number; avatarUrl?: string } | null;
};
export type RideRequest = {
  id: string; pickup: Place; drop: Place; fare: number; distanceKm: number; durationMin: number;
  vehicleType: VehicleType; createdAt: string; awayKm: number | null;
  passenger: { name: string; rating: number; ratingCount?: number; avatarUrl?: string } | null;
};
export type FareOption = { type: VehicleType; label: string; seats: number; fare: number };
export type Estimate = { distanceKm: number; durationMin: number; source: string; options: FareOption[] };
export type EarningsBlock = { gross: number; commission: number; net: number; trips: number; km: number };
export type Earnings = { today: EarningsBlock; week: EarningsBlock; all: EarningsBlock; commissionRate: number; rating: number };
