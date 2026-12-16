const { Schema, model, models } = require('mongoose');
// Money SkarduRide sent a captain for their share of online-paid rides (fare - commission).
// share = total owed for the rides; offset = commission the captain owed on cash rides, deducted; amount = what was sent.
const CaptainPayoutSchema = new Schema({
  captain: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  rides: [{ type: Schema.Types.ObjectId, ref: 'Ride' }],
  share: { type: Number, required: true },
  offset: { type: Number, default: 0 },
  // v2.3 P5: share also includes rider discounts on cash rides + challenge bonuses (both paid from SkarduRide's share)
  discounts: { type: Number, default: 0 },
  bonuses: { type: Number, default: 0 },
  bonusIds: [{ type: Schema.Types.ObjectId, ref: 'CaptainBonus' }],
  amount: { type: Number, required: true },
  method: { type: String, enum: ['easypaisa', 'jazzcash', 'bank', 'cash'], required: true },
  tid: { type: String, trim: true, default: '' },
  note: { type: String, default: '' },
  markedBy: { type: String, default: 'admin' },
  paidAt: { type: Date, default: Date.now },
}, { timestamps: true });
module.exports = models.CaptainPayout || model('CaptainPayout', CaptainPayoutSchema);
