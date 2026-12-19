const { Schema, model, models } = require('mongoose');
// v2.3 P5: a captain challenge bonus SkarduRide owes a captain (e.g. Rs 200 for 10 rides this week).
// Paid from SkarduRide's share: it is added to what SkarduRide owes the captain and settled in a captain payout.
// Unique per captain + period + tier, so a tier can never be credited twice.
const CaptainBonusSchema = new Schema({
  captain: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  period: { type: String, default: 'week' },       // 'day' | 'week' | 'month'
  periodKey: { type: String, required: true },     // 'cap:week:2026-12-17' = weekly offer round starting that day PKT; other offers 'off:<id>:<days>d:<day>'
                                                   // (before 19 Dec 2026: calendar keys like 'week:2026-12-14')
  offer: { type: String, default: 'weekly' },       // 19 Dec 2026 multi offers: 'daily' | 'weekly' | 'welcome' | custom id
  offerName: { type: String },                     // name shown to the captain when it was earned
  offerNameUr: { type: String },
  tier: { type: Number, required: true },          // rides needed (10, 20, 30)
  amount: { type: Number, required: true },        // PKR
  rides: { type: Number, default: 0 },             // qualifying rides counted when it was earned
  ride: { type: Schema.Types.ObjectId, ref: 'Ride' }, // the ride that unlocked it
  payout: { type: Schema.Types.ObjectId, ref: 'CaptainPayout', default: null, index: true },
}, { timestamps: true });
CaptainBonusSchema.index({ captain: 1, periodKey: 1, tier: 1 }, { unique: true });
module.exports = models.CaptainBonus || model('CaptainBonus', CaptainBonusSchema);
