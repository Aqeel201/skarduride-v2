export type LatLng = { lat: number; lng: number };
export type Place = LatLng & { name: string; area?: string };
export type VehicleType = 'bike' | 'mini' | 'car';
export type RideStatus = 'searching' | 'accepted' | 'arriving' | 'ontrip' | 'completed' | 'cancelled';

export type Vehicle = { type: VehicleType; model: string; plate: string; color: string };
export type User = {
  id: string; phone: string; name: string; isCaptain: boolean; vehicle?: Vehicle;
  online: boolean; rating: number; ratingCount: number; createdAt: string;
  /** Dec 2026: rating this user got as a rider from captains (missing on an older server). */
  riderRating?: number; riderRatingCount?: number;
  email?: string; google?: boolean;
  kyc?: { status: KycStatus; reason?: string };
  avatarUrl?: string; vehiclePhotoUrl?: string; emergencyContact?: EmergencyContact; // v2.3
};
export type EmergencyContact = { name: string; phone: string };
export type ProfileStats = { ridesTaken: number; kmRidden: number; tripsDriven: number; kmDriven: number; rating: number; ratingCount: number; memberSince: string; riderRating?: number; riderRatingCount?: number };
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
export type CaptainPayout = { id: string; share: number; offset: number; discounts?: number; bonuses?: number; amount: number; method: string; tid?: string; rides: number; paidAt: string };
export type CommissionSummary = {
  ratePct: number;
  earnings: { gross: number; trips: number; net: number; cashTrips?: number; onlineTrips?: number; bonuses?: number };
  commission: { total: number; paid: number; pending: number; owed: number; payable: number; credit: number; kept?: number };
  online?: { trips: number; kept: number; shareDue: number; rideShareDue?: number; rewardsDue?: number; paidOut: number; payouts: CaptainPayout[] };
  overdue?: Overdue;
  rewards?: RewardsDue;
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
  expiry?: string; lifetime?: boolean; dob?: string; // 19 Dec 2026 ('YYYY-MM-DD')
};
export type AppVersion = {
  latestVersion: string; versionCode: number; apkUrl: string; releaseUrl?: string;
  notes: string[]; notesUr?: string[]; minSupportedVersionCode?: number;
};
export type Captain = { id: string; name: string; phone: string; vehicle: Vehicle; rating: number; ratingCount?: number; location?: LatLng; heading?: number; locationAt?: string; avatarUrl?: string; vehiclePhotoUrl?: string };
/** manual = "Pay online": rider transfers to a SkarduRide bank / Raast / wallet account and types the TID (2026-12-16). */
export type PaymentMethod = 'cash' | 'easypaisa' | 'jazzcash' | 'safepay' | 'manual';
export type TransferChannel = 'bank' | 'easypaisa' | 'jazzcash';
/** A SkarduRide receiving account (admin-set on the server; empty ones are never sent). */
export type ManualAccount = { channel: TransferChannel; title: string; bankName?: string; iban?: string; raast?: string; number?: string; androidPackage?: string };
export type RidePaymentInfo = { method: PaymentMethod; channel?: TransferChannel; status: 'unpaid' | 'pending' | 'paid' | 'failed'; collectedBy?: 'captain' | 'skarduride'; paidAt?: string };
export type PaymentOption = {
  id: PaymentMethod; env?: 'sandbox' | 'production'; checkout?: boolean; wallet?: boolean;
  payTo?: { name: string; number: string; androidPackage: string };
  accounts?: ManualAccount[]; note?: string;
};
export type RidePaymentAttempt = {
  id: string; method: PaymentMethod; channel?: TransferChannel; hasProof?: boolean; mode?: 'checkout' | 'wallet'; amount: number; status: 'initiated' | 'pending' | 'paid' | 'failed' | 'rejected';
  tid?: string; txnRef?: string; reason?: string; createdAt: string;
};
export type Ride = {
  id: string; status: RideStatus; vehicleType: VehicleType; pickup: Place; drop: Place;
  /** v2.3 P5: `fare` = what the rider pays; fareFull = full fare (captain earns it); discount paid by SkarduRide. */
  distanceKm: number; durationMin: number; fare: number; fareFull?: number; discount?: number; reward?: { kind: 'welcome' | 'quiet'; n?: number; of?: number };
  /** 18 Dec 2026 demand pricing: multiplier the ride was booked at (> 1 surge, < 1 quiet time); baseFare = normal fare. */
  surge?: { multiplier: number; level: SurgeLevel; baseFare?: number };
  /** 20 Dec 2026 "Offer your fare": the rider's offer vs the normal fare; counters (rider only, while searching). */
  offer?: RideOffer;
  /** 23 Dec 2026 "Add a stop": stops between pickup and drop, in order; stopFee = part of the fare for them. */
  stops?: Place[]; stopFee?: number;
  /** 21 Dec 2026 scheduled rides: the pickup time this ride was booked for (set when it started from a booking for later). */
  scheduledFor?: string;
  rating?: number; cancelledBy?: string;
  /** Dec 2026: has the captain rated (or skipped) the rider? undefined = server without the feature / not completed.
   *  riderRating (stars the captain gave) only in the captain's own history. */
  riderRated?: boolean; riderRating?: { stars: number; tags: string[]; comment?: string; at?: string };
  payment?: RidePaymentInfo; commission?: number; captainShare?: number;
  createdAt: string; captain: Captain | null;
  /** v2.3 P3: live distance / ETA from the server (straight line x road factor); apps refine it with the route. */
  tracking?: { target: 'pickup' | 'drop'; distanceKm: number; etaMin: number | null; heading?: number; updatedAt?: string; stale: boolean };
  passenger: { id: string; name: string; phone: string; rating: number; ratingCount?: number; avatarUrl?: string } | null;
  /** v2.3 P4: in-ride chat summary (unread badge, open / read-only, ringing call). */
  chat?: RideChat;
  /** OTA 2026-12-17 (server src/rideRules.js). serverTime lets timers run on the server's clock. */
  serverTime?: string;
  fareBase?: number; waitCharge?: number;
  waiting?: RideWaiting;
  /** Rider: { code } to tell the captain. Captain: attemptsLeft / lockedUntil (never the code). After start: verified. */
  startOtp?: { required: boolean; code?: string; attemptsLeft?: number; lockedUntil?: string; verified?: boolean };
  searchExpiresAt?: string; searchTimeoutMin?: number; cancelReason?: string;
  /** 24 Dec 2026 "Share trip + safety check-in" (server src/share.js; only for apps sending the share feature).
   *  Rider: available / active / url. Captain: active only (no link). checkIn.pending = rider is being asked "Are you OK?". */
  share?: { available?: boolean; active?: boolean; url?: string };
  checkIn?: { pending: boolean; reason?: 'stopped' | 'overrun'; askedAt?: string; escalateMin?: number };
};
export type WaitPhase = 'enroute' | 'free' | 'charging' | 'done';
export type RideWaiting = {
  phase: WaitPhase; freeMin: number; baseFreeMin: number; extendedMin: number; ratePkr: number; maxPkr: number;
  extend: 'none' | 'pending' | 'accepted' | 'declined';
  arrivedAt?: string; freeUntil?: string; waitedSec: number; chargeableMin: number; charge: number;
  minutes?: number; waived?: string; canAskMore?: boolean;
};
export type ChatRole = 'rider' | 'captain';
export type LiveCall = { id: string; from: ChatRole; status: 'ringing' | 'accepted'; at: string };
export type RideChat = {
  status: 'open' | 'readonly' | 'none'; closesAt?: string; count: number; unread: { rider: number; captain: number };
  lastAt?: string; reports?: number; apps?: { rider: boolean; captain: boolean }; call?: LiveCall;
};
export type ChatMessageType = 'text' | 'photo' | 'doc' | 'location' | 'call';
export type ChatMessage = {
  id: string; from: ChatRole | 'system'; mine: boolean; type: ChatMessageType; text: string; createdAt: string;
  quick?: string; clientId?: string; reported?: boolean;
  media?: { url: string; contentType: string; size: number; name?: string };
  location?: { lat: number; lng: number; name: string };
  call?: { status: string; durationS: number };
  // app-only (optimistic send)
  pending?: boolean; failed?: boolean; localUri?: string; progress?: number;
};
export type ChatPeer = {
  role: ChatRole; name: string; phone: string; avatarUrl?: string; vehicle?: Vehicle;
  typing: boolean; seenUpTo: string | null; deliveredUpTo: string | null; canChat: boolean;
};
export type ChatResponse = {
  me: ChatRole; messages: ChatMessage[]; serverTime: string;
  chat: { status: 'open' | 'readonly'; closesAt?: string; closedAt?: string; maxText: number };
  peer: ChatPeer; call: LiveCall | null;
};
export type IceServer = { urls: string | string[]; username?: string; credential?: string };
export type CallInfo = {
  id: string; rideId: string; status: 'ringing' | 'accepted' | 'ended' | 'declined' | 'missed' | 'cancelled' | 'failed';
  from: ChatRole; mine: boolean; offer?: { type: 'offer'; sdp: string }; answer?: { type: 'answer'; sdp: string };
  ice: { candidate: string; sdpMid?: string; sdpMLineIndex?: number }[]; iceTotal?: number;
  createdAt: string; answeredAt?: string; endedAt?: string; durationS: number; reason?: string;
};
export type RideRequest = {
  id: string; pickup: Place; drop: Place; fare: number; riderPays?: number; discount?: number; distanceKm: number; durationMin: number;
  vehicleType: VehicleType; createdAt: string; awayKm: number | null;
  surge?: { multiplier: number; level: SurgeLevel; baseFare?: number }; // 18 Dec 2026
  /** 20 Dec 2026: set on rides from Rider 2.3.7+ (counter-offers possible). amount = current fare; max = highest counter; picks = quick counters. */
  offer?: { amount: number; baseFare: number; pct: number; max: number; picks: number[]; counter?: { amount: number; stale?: boolean } };
  /** 21 Dec 2026: booked for a set pickup time (scheduled rides). */
  scheduledFor?: string;
  /** 22 Dec 2026: the drop is on the way to the captain's saved Home (Captain 1.1.10+). Information only. */
  towardHome?: boolean;
  /** 23 Dec 2026: stops between pickup and drop, in order (shown only to Captain 1.1.11+). */
  stops?: Place[];
  passenger: { name: string; rating: number; ratingCount?: number; avatarUrl?: string } | null;
};
/** Dec 2026: the captain's last trip whose rider is not rated yet (from the requests poll). */
export type RideToRate = { id: string; fare?: number; drop?: Place; completedAt?: string; passenger: { name: string; avatarUrl?: string } | null };
export type FareOption = { type: VehicleType; label: string; seats: number; fare: number; discount?: number; payable?: number; fareBase?: number; quiet?: boolean; offerMin?: number; offerMax?: number; offerPicks?: number[] };
// 20 Dec 2026 "Offer your fare" (server src/offerFare.js)
export type CounterOffer = { id: string; amount: number; at?: string; captain: { name: string; rating: number; ratingCount?: number; avatarUrl?: string; vehicle?: { type?: string; model?: string; color?: string }; awayKm?: number | null } };
export type RideOffer = { amount: number; baseFare: number; pct: number; agreed?: number; min?: number; max?: number; counters?: CounterOffer[] };
// 18 Dec 2026 demand pricing (server src/surge.js)
export type SurgeLevel = 'high' | 'busy' | 'normal' | 'quiet';
export type SurgeInfo = { multiplier: number; level: SurgeLevel };
export type DemandZone = { name: string; lat: number; lng: number; multiplier: number; level: SurgeLevel; requests: number; captains: number; awayKm?: number };
export type Demand = { enabled: boolean; here?: SurgeInfo; zones: DemandZone[]; windowMin: number };
export type Estimate = { distanceKm: number; durationMin: number; source: string; options: FareOption[]; reward?: { kind: 'welcome'; amount: number; n: number; of: number; left: number }; surge?: SurgeInfo; offer?: { enabled: boolean; minPct: number; maxPct: number; step: number };
  /** 23 Dec 2026 "Add a stop": rules + the stops counted in this estimate (only when the app sends the stops feature). */
  stops?: { enabled: boolean; max: number; fee: number; count: number; feeTotal: number };
  /** 21 Dec 2026 scheduled rides: window the server allows (only when the app sends the schedule feature). */
  schedule?: { enabled: boolean; minLeadMin: number; maxDays: number; dispatchLeadMin: number } };
// 21 Dec 2026 scheduled rides (server src/scheduled.js)
export type ScheduledRide = { id: string; pickup: Place; drop: Place; vehicleType: VehicleType; distanceKm: number; durationMin: number; fare: number; when: string; dispatchAt: string; status: 'scheduled' | 'dispatched' | 'cancelled' | 'missed'; rideId?: string; rideStatus?: string };
export type EarningsBlock = { gross: number; commission: number; net: number; trips: number; km: number; bonus?: number };
// v2.3 P5 rewards
export type WelcomeStatus = { enabled: boolean; active: boolean; amount: number; total: number; used: number; left: number; minRiderPays: number; onCurrentRide: { discount: number; n: number } | null };
export type ChallengeTier = { rides: number; bonus: number; reached: boolean };
export type CaptainChallenge = {
  enabled: boolean; period: 'day' | 'week' | 'month'; from: string; to: string; completed: number; count: number; tiers: ChallengeTier[];
  next: { rides: number; bonus: number; left: number } | null; progress: number; earned: number; max: number; done: boolean; credited: number; minKm: number; maxPerRider: number;
  // 19 Dec 2026: each captain's own cycle (servers before this send only from/to = calendar week)
  endsAt?: string; startsAt?: string; daysLeft?: number; cycle?: number; cycleDays?: number; perCaptain?: boolean;
};
export type RewardsDue = { discountDue: number; bonusDue: number; due: number; discountRides: number; discountsCovered: number; bonusesTotal: number; bonusesCount: number };
export type BonusItem = { id: string; amount: number; tier: number; period: string; periodKey: string; at: string; paid: boolean; offer?: string; offerName?: string; offerNameUr?: string };
// 19 Dec 2026: several captain offers at once (Daily quest, Weekly challenge, New captain welcome, admin-made)
export type CaptainOffer = {
  id: string; name: string; nameUr?: string; kind: 'quest' | 'welcome'; oneTime: boolean; days: number; hours: { from: number; to: number } | null;
  period: string; key: string; round: number; from: string; to: string; startsAt: string; endsAt: string; nextStartsAt: string | null; daysLeft: number; msLeft: number;
  completed: number; count: number; tiers: ChallengeTier[]; next: { rides: number; bonus: number; left: number } | null; progress: number; earned: number; max: number; done: boolean;
  paidTiers: number[]; credited: number;
};
export type Rewards = { rider: WelcomeStatus; captain?: { challenge: CaptainChallenge; offers?: CaptainOffer[]; offersEnabled?: boolean; minKm?: number; maxPerRider?: number; due: RewardsDue; history: BonusItem[] } };
export type Celebrate = { bonuses: { amount: number; tier: number; period: string; offer?: string; offerName?: string; offerNameUr?: string }[] };
export type Earnings = { today: EarningsBlock; week: EarningsBlock; all: EarningsBlock; commissionRate: number; rating: number };
