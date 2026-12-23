const { Schema, model, models } = require('mongoose');
// 24 Dec 2026 "Share trip + safety check-in" (src/share.js). Additive collection: a rider answered a safety check-in with
// "I need help", or did not answer one in time. Admin sees these in Rides -> Safety; the support team calls the rider.
const SafetyAlertSchema = new Schema({
  ride: { type: Schema.Types.ObjectId, ref: 'Ride', required: true, index: true },
  rider: { type: Schema.Types.ObjectId, ref: 'User' },
  captain: { type: Schema.Types.ObjectId, ref: 'User' },
  kind: { type: String, enum: ['help', 'no_reply'], required: true },
  reason: { type: String, enum: ['stopped', 'overrun', 'manual'] },
  location: { lat: Number, lng: Number },
  status: { type: String, enum: ['open', 'resolved'], default: 'open', index: true },
  resolvedAt: Date, note: String,
}, { timestamps: true });
module.exports = models.SafetyAlert || model('SafetyAlert', SafetyAlertSchema);
