const { Schema, model, models } = require('mongoose');
// One row per phone + app: the Expo push token the SkarduRide (customer) or SkarduRide Captain app registered after login.
const PushTokenSchema = new Schema({
  token: { type: String, required: true, unique: true },               // ExponentPushToken[...]
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  app: { type: String, enum: ['customer', 'captain'], required: true, index: true },
  platform: { type: String, default: 'android' },
  lang: { type: String, enum: ['en', 'ur'], default: 'en' },
  enabled: { type: Boolean, default: true },                            // Profile > Notifications toggle
  lastSentAt: Date,
  failures: { type: Number, default: 0 },
}, { timestamps: true });
PushTokenSchema.index({ user: 1, app: 1, enabled: 1 });
module.exports = models.PushToken || model('PushToken', PushTokenSchema);
