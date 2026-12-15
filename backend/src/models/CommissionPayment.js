const { Schema, model, models } = require('mongoose');
// A captain's payment towards the SkarduRide commission they owe on completed rides.
//  - easypaisa: captain pays to the SkarduRide Easypaisa account and submits the TID in the app -> 'pending'
//    until an admin approves or rejects it. Only approved payments reduce what the captain owes.
//  - safepay: card/wallet checkout (sandbox until live keys). 'initiated' while the checkout is open,
//    then 'approved' automatically once Safepay reports the tracker as paid, or 'failed'.
//  - offset: an admin paid the captain's online-ride share minus the commission they owed (auto-approved).
const CommissionPaymentSchema = new Schema({
  captain: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  amount: { type: Number, required: true },                 // PKR
  method: { type: String, enum: ['easypaisa', 'safepay', 'offset'], required: true }, // offset = deducted from a captain payout
  status: { type: String, enum: ['initiated', 'pending', 'approved', 'rejected', 'failed'], default: 'pending', index: true },
  tid: { type: String, trim: true },                        // Easypaisa transaction ID
  tracker: { type: String, index: { unique: true, sparse: true } }, // Safepay tracker token
  safepayEnv: String,
  reason: { type: String, default: '' },                     // rejection reason shown to the captain
  reviewedBy: { type: String, default: '' },                 // 'admin' | 'safepay'
  reviewedAt: Date,
  owedAtSubmit: Number,
  payout: { type: Schema.Types.ObjectId, ref: 'CaptainPayout' },   // offset entries point at their payout                                      // what the captain owed when they paid (for the admin)
}, { timestamps: true });
// One TID can only be used once (ignoring rejected entries is handled in code, so a typo can be resubmitted).
CommissionPaymentSchema.index({ tid: 1 }, { sparse: true });
module.exports = models.CommissionPayment || model('CommissionPayment', CommissionPaymentSchema);
