const { Schema, model, models } = require('mongoose');
const Place = { name: String, lat: Number, lng: Number };
const RideSchema = new Schema({
  passenger: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  captain: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  pickup: Place,
  drop: Place,
  vehicleType: { type: String, enum: ['bike', 'car', 'mini'], required: true },
  distanceKm: Number,
  durationMin: Number,
  fare: Number,
  commission: { type: Number, default: null },        // PKR owed to SkarduRide, stamped when the ride completes
  commissionRatePct: Number,
  // v2.3 P5 rewards. `fare` stays the FULL fare (what the captain earns and commission is taken on); the rider pays
  // fare - discount. SkarduRide pays the discount out of its own share (see src/rewards.js, src/ledger.js).
  discount: { type: Number, default: 0 },
  reward: { kind: String, n: Number, of: Number },   // e.g. { kind: 'welcome', n: 2, of: 3 }: 2nd of 3 welcome rides
  status: { type: String, enum: ['searching', 'accepted', 'arriving', 'ontrip', 'completed', 'cancelled'], default: 'searching', index: true },
  cancelledBy: String,
  cancelReason: String,
  rating: Number,
  ratingComment: String,
  // Dec 2026: the captain rates the rider after the trip (rating / ratingComment above are rider -> captain).
  // Additive only: older apps never send it. skipped = captain tapped Skip (so the sheet is not offered again).
  riderRating: { stars: Number, tags: [String], comment: String, skipped: Boolean, at: Date },
  times: { accepted: Date, arriving: Date, ontrip: Date, completed: Date, cancelled: Date },
  // How the rider pays. cash = captain collects the fare (and later pays SkarduRide its commission).
  // easypaisa / jazzcash / safepay = rider pays SkarduRide online: commission is kept automatically and the
  // captain's share (fare - commission) becomes a payout SkarduRide owes the captain.
  payment: {
    method: { type: String, enum: ['cash', 'easypaisa', 'jazzcash', 'safepay', 'manual'], default: 'cash' },
    channel: { type: String, enum: ['bank', 'easypaisa', 'jazzcash'] }, // manual transfer: which SkarduRide account
    status: { type: String, enum: ['unpaid', 'pending', 'paid', 'failed'], default: 'unpaid' },
    collectedBy: { type: String, enum: ['captain', 'skarduride'] },
    amount: Number,
    reference: String,           // Easypaisa TID / JazzCash TxnRefNo / Safepay tracker
    paidAt: Date,
    txn: { type: Schema.Types.ObjectId, ref: 'RidePayment' },
  },
  captainShare: { type: Number, default: null },        // online-paid rides: PKR SkarduRide owes the captain
  payout: { type: Schema.Types.ObjectId, ref: 'CaptainPayout', default: null, index: true },
  // v2.3 P4 in-ride chat: counters + read state live on the ride, so the 2.5 s ride poll shows the unread badge
  // and ticks without an extra query. Per side: rider / captain. Messages themselves are in ChatMessage.
  chat: {
    count: { type: Number, default: 0 },
    lastAt: Date,
    last: { from: String, type: { type: String }, text: String },
    unread: { rider: { type: Number, default: 0 }, captain: { type: Number, default: 0 } },
    seen: { rider: Date, captain: Date },        // that side has seen every message up to this time
    delivered: { rider: Date, captain: Date },   // that side's phone has fetched messages up to this time
    typing: { rider: Date, captain: Date },
    active: { rider: Date, captain: Date },      // chat screen open (last chat poll): no push needed
    pushedAt: { rider: Date, captain: Date },
    reports: { type: Number, default: 0 },
  },
  // OTA 2026-12-17 (src/rideRules.js): waiting charge, "5 more min", ride-start OTP. All additive; older apps ignore them.
  // feat: which side's app understood it (X-SR-Features waitotp) at booking (rider) / acceptance (captain).
  feat: { rider: Boolean, captain: Boolean },
  fareBase: Number,                                  // fare before the waiting charge (set only when a charge was added)
  waitCharge: { type: Number, default: 0 },          // PKR added to `fare` for waiting past the free minutes
  wait: {
    applies: Boolean, freeMin: Number, extendedMin: Number, ratePkr: Number, maxPkr: Number,
    minutes: Number,                                 // chargeable minutes, frozen when the trip starts
    waived: String,                                  // 'prepaid': rider had already paid online, nothing added
    extend: { status: { type: String, enum: ['pending', 'accepted', 'declined'] }, askedAt: Date, answeredAt: Date },
  },
  startOtp: { required: Boolean, code: String, attempts: Number, maxAttempts: Number, lockedUntil: Date, verifiedAt: Date },
  // 18 Dec 2026 demand pricing (src/surge.js). Additive; set only on rides booked by apps sending X-SR-Features surge.
  // multiplier > 1: `fare` is baseFare x multiplier (captain earns it). multiplier < 1: quiet time, `fare` = baseFare and
  // the rider's discount (reward.kind 'quiet') is paid from SkarduRide's share.
  surge: { multiplier: Number, level: String, baseFare: Number, demand: Number, supply: Number },
  // 20 Dec 2026 "Offer your fare" (src/offerFare.js). Additive. amount = the rider's current offer (== fare while searching),
  // baseFare = the normal fare it is measured against, counters = captains' higher prices (Captain 1.1.8+).
  offer: {
    amount: Number, baseFare: Number, raises: { type: Number, default: 0 },
    counters: [{ captain: { type: Schema.Types.ObjectId, ref: 'User' }, amount: Number, feat: Boolean, status: { type: String, enum: ['pending', 'declined', 'accepted'], default: 'pending' }, at: Date }],
  },
  // 21 Dec 2026 "Scheduled rides" (src/scheduled.js): set when this ride was created from a booking for later; the pickup time.
  scheduledFor: Date,
  // 23 Dec 2026 "Add a stop" (src/stops.js): stops between pickup and drop, in order (additive; absent on normal rides).
  // stopFee = flat PKR added to `fare` for them (the captain earns it like the rest of the fare).
  stops: { type: [new Schema({ name: String, lat: Number, lng: Number }, { _id: false })], default: undefined },
  stopFee: Number,
  // 24 Dec 2026 "Share trip + safety check-in" (src/share.js). Additive; absent on rides that never used it.
  // share: the family tracking link (token in the URL /t/<token>). checkIn: the rider's "are you OK?" state; anchor = where the
  // captain's car was last seen standing and since when.
  share: { token: String, createdAt: Date, revokedAt: Date, views: Number },
  checkIn: { pending: Boolean, reason: String, askedAt: Date, answeredAt: Date, answer: String, snoozeUntil: Date, escalatedAt: Date, count: Number, anchor: { lat: Number, lng: Number, at: Date } },
  // v2.3 P4 in-app voice call currently ringing / connected on this ride (full record in Call).
  liveCall: { callId: Schema.Types.ObjectId, from: String, status: String, at: Date },
}, { timestamps: true });
RideSchema.index({ 'share.token': 1 }, { sparse: true });
RideSchema.index({ 'payment.status': 1, 'payment.method': 1 });
module.exports = models.Ride || model('Ride', RideSchema);
