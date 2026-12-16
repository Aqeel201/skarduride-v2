const { Schema, model, models } = require('mongoose');
// v2.3 P5: how many welcome-offer rides a PHONE NUMBER has used, kept as a keyed hash (never the number itself).
// Survives account deletion, so deleting the account and signing up again with the same number does not reset the offer.
const RewardClaimSchema = new Schema({
  phoneHash: { type: String, required: true, unique: true },
  welcomeUsed: { type: Number, default: 0 },
  rides: [{ type: Schema.Types.ObjectId, ref: 'Ride' }],   // completed rides that used the offer (idempotency)
}, { timestamps: true });
module.exports = models.RewardClaim || model('RewardClaim', RewardClaimSchema);
