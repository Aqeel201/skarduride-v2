const { Schema, model, models } = require('mongoose');
const UserSchema = new Schema({
  phone: { type: String, required: true, unique: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  email: { type: String, lowercase: true, trim: true, index: { unique: true, sparse: true } },
  googleId: { type: String, index: { unique: true, sparse: true } },
  isCaptain: { type: Boolean, default: false },
  vehicle: {
    type: { type: String, enum: ['bike', 'car', 'mini'], default: 'car' },
    model: { type: String, default: '' },
    plate: { type: String, default: '' },
    color: { type: String, default: '' },
  },
  online: { type: Boolean, default: false },
  location: { lat: Number, lng: Number },
  lastSeen: Date,
  rating: { type: Number, default: 5 },
  ratingCount: { type: Number, default: 0 },
  blocked: { type: Boolean, default: false },
}, { timestamps: true });
module.exports = models.User || model('User', UserSchema);
