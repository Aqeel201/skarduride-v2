const { Schema, model, models } = require('mongoose');
// Admin announcements sent as push notifications (history shown in /admin > Notifications).
const BroadcastSchema = new Schema({
  audience: { type: String, enum: ['riders', 'captains', 'all'], required: true },
  title: { type: String, required: true, maxlength: 65 },
  body: { type: String, required: true, maxlength: 240 },
  tokens: { type: Number, default: 0 },
  sent: { type: Number, default: 0 },
  failed: { type: Number, default: 0 },
  removed: { type: Number, default: 0 },
}, { timestamps: true });
module.exports = models.Broadcast || model('Broadcast', BroadcastSchema);
