const { Schema, model, models } = require('mongoose');
// v2.3 P4: an in-app voice call (WebRTC). Vercel has no websockets, so signalling is stored here and polled:
// the caller writes the offer, the callee the answer, both append ICE candidates. SDP / ICE are removed when
// the call ends; the small record itself expires after 30 days (TTL on expiresAt).
const Ice = { candidate: String, sdpMid: String, sdpMLineIndex: Number };
const CallSchema = new Schema({
  ride: { type: Schema.Types.ObjectId, ref: 'Ride', required: true, index: true },
  caller: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  callee: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  from: { type: String, enum: ['rider', 'captain'], required: true },
  status: { type: String, enum: ['ringing', 'accepted', 'ended', 'declined', 'missed', 'cancelled', 'failed'], default: 'ringing', index: true },
  offer: { type: { type: String }, sdp: String },
  answer: { type: { type: String }, sdp: String },
  callerIce: [Ice],
  calleeIce: [Ice],
  seen: { caller: Date, callee: Date },            // last poll from each side (dead phone = call ends)
  answeredAt: Date,
  endedAt: Date,
  endedBy: String,
  reason: String,
  durationS: Number,
  expiresAt: { type: Date, default: () => new Date(Date.now() + 30 * 864e5) },
}, { timestamps: true });
CallSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = models.Call || model('Call', CallSchema);
