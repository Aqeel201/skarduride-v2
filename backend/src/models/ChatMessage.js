const { Schema, model, models } = require('mongoose');
// v2.3 P4: one message in a ride's rider <-> captain chat. Kept (no TTL) so an admin can review a dispute;
// `captain` is the ride's captain when it was sent, so a captain who leaves a ride never sees the next captain's chat.
const ChatMessageSchema = new Schema({
  ride: { type: Schema.Types.ObjectId, ref: 'Ride', required: true },
  captain: { type: Schema.Types.ObjectId, ref: 'User' },
  sender: { type: Schema.Types.ObjectId, ref: 'User' },
  from: { type: String, enum: ['rider', 'captain', 'system'], required: true },
  type: { type: String, enum: ['text', 'photo', 'doc', 'location', 'call'], required: true },
  text: { type: String, default: '' },
  quick: String,                                   // quick-reply key ('here', 'twoMin', ...) when tapped
  media: { id: Schema.Types.ObjectId, contentType: String, size: Number, name: String },
  location: { lat: Number, lng: Number, name: String },
  call: { id: Schema.Types.ObjectId, status: String, durationS: Number },
  clientId: String,                                // app-side id: a retried send never creates a duplicate
  reports: [{ by: { type: Schema.Types.ObjectId, ref: 'User' }, reason: String, at: Date }],
}, { timestamps: true });
ChatMessageSchema.index({ ride: 1, createdAt: 1 });
ChatMessageSchema.index({ ride: 1, sender: 1, clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } });
ChatMessageSchema.index({ sender: 1, createdAt: -1 });
module.exports = models.ChatMessage || model('ChatMessage', ChatMessageSchema);
