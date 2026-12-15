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
  status: { type: String, enum: ['searching', 'accepted', 'arriving', 'ontrip', 'completed', 'cancelled'], default: 'searching', index: true },
  cancelledBy: String,
  cancelReason: String,
  rating: Number,
  ratingComment: String,
  times: { accepted: Date, arriving: Date, ontrip: Date, completed: Date, cancelled: Date },
  // How the rider pays. cash = captain collects the fare (and later pays SkarduRide its commission).
  // easypaisa / jazzcash / safepay = rider pays SkarduRide online: commission is kept automatically and the
  // captain's share (fare - commission) becomes a payout SkarduRide owes the captain.
  payment: {
    method: { type: String, enum: ['cash', 'easypaisa', 'jazzcash', 'safepay'], default: 'cash' },
    status: { type: String, enum: ['unpaid', 'pending', 'paid', 'failed'], default: 'unpaid' },
    collectedBy: { type: String, enum: ['captain', 'skarduride'] },
    amount: Number,
    reference: String,           // Easypaisa TID / JazzCash TxnRefNo / Safepay tracker
    paidAt: Date,
    txn: { type: Schema.Types.ObjectId, ref: 'RidePayment' },
  },
  captainShare: { type: Number, default: null },        // online-paid rides: PKR SkarduRide owes the captain
  payout: { type: Schema.Types.ObjectId, ref: 'CaptainPayout', default: null, index: true },
}, { timestamps: true });
RideSchema.index({ 'payment.status': 1, 'payment.method': 1 });
module.exports = models.Ride || model('Ride', RideSchema);
