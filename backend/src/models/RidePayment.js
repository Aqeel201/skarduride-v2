const { Schema, model, models } = require('mongoose');
// One attempt by a rider to pay a ride's fare online (a ride can have several: a failed JazzCash try, then Easypaisa...).
//  - easypaisa: rider paid the SkarduRide Easypaisa account and typed the TID -> 'pending' until an admin approves.
//  - jazzcash:  hosted checkout ('checkout') or mobile wallet API ('wallet'); settled by a hash-verified callback/API reply.
//  - safepay:   card checkout; settled when Safepay reports the tracker as paid.
const RidePaymentSchema = new Schema({
  ride: { type: Schema.Types.ObjectId, ref: 'Ride', required: true, index: true },
  passenger: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  method: { type: String, enum: ['easypaisa', 'jazzcash', 'safepay'], required: true },
  mode: { type: String, default: '' },                         // jazzcash: checkout | wallet
  amount: { type: Number, required: true },                    // PKR
  status: { type: String, enum: ['initiated', 'pending', 'paid', 'failed', 'rejected'], default: 'initiated', index: true },
  txnRef: { type: String, index: { unique: true, sparse: true } }, // JazzCash pp_TxnRefNo
  tid: { type: String, trim: true, index: { sparse: true } },     // Easypaisa transaction ID
  tracker: { type: String, index: { unique: true, sparse: true } }, // Safepay tracker
  env: String,                                                 // sandbox | production
  responseCode: String,
  responseMessage: String,
  verified: Boolean,                                           // hash on the gateway reply matched
  reason: { type: String, default: '' },                       // rejection / failure reason shown to the rider
  reviewedBy: { type: String, default: '' },                   // admin | jazzcash | safepay
  reviewedAt: Date,
  expiresAt: Date,
}, { timestamps: true });
module.exports = models.RidePayment || model('RidePayment', RidePaymentSchema);
