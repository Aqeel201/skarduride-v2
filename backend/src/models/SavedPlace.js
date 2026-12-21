const { Schema, model, models } = require('mongoose');
// 22 Dec 2026 "Saved places" (src/savedPlaces.js). Additive collection: a user's Home, Work and named places.
const SavedPlaceSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  kind: { type: String, enum: ['home', 'work', 'other'], required: true },
  label: { type: String, required: true },
  name: String, lat: Number, lng: Number,
}, { timestamps: true });
SavedPlaceSchema.index({ user: 1, kind: 1 });
module.exports = models.SavedPlace || model('SavedPlace', SavedPlaceSchema);
