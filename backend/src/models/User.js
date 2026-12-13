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
  // Driver verification (KYC). Drivers must be approved by an admin before going online or taking rides.
  kyc: {
    status: { type: String, enum: ['not_submitted', 'pending', 'approved', 'rejected'], default: 'not_submitted', index: true },
    fullName: { type: String, default: '' },
    cnic: { type: String, default: '' },
    reason: { type: String, default: '' },
    submittedAt: Date,
    reviewedAt: Date,
  },
}, { timestamps: true });
module.exports = models.User || model('User', UserSchema);
