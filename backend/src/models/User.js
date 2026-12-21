const { Schema, model, models } = require('mongoose');
const UserSchema = new Schema({
  phone: { type: String, required: true, unique: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  email: { type: String, lowercase: true, trim: true, index: { unique: true, sparse: true } },
  googleId: { type: String, index: { unique: true, sparse: true } },
  isCaptain: { type: Boolean, default: false },
  // 19 Dec 2026: when this user first became an approved captain. Their own challenge cycles (src/rewards.js) start here.
  captainSince: { type: Date, default: null },
  vehicle: {
    type: { type: String, enum: ['bike', 'car', 'mini'], default: 'car' },
    model: { type: String, default: '' },
    plate: { type: String, default: '' },
    color: { type: String, default: '' },
  },
  online: { type: Boolean, default: false },
  location: { lat: Number, lng: Number },
  lastSeen: Date,
  // v2.3 P3: live GPS extras for the moving car on the rider's map (src/tracking.js).
  // bg (19 Dec 2026): this fix came from the Captain app's background location service (src/presence.js).
  live: { heading: Number, speed: Number, accuracy: Number, at: Date, bg: Boolean },
  features: { chat: Date },   // v2.3 P4: last time an app that can chat + call (Rider 2.3 / Captain 1.1) checked in
  rating: { type: Number, default: 5 },
  ratingCount: { type: Number, default: 0 },
  // Dec 2026: rating this user gets AS A RIDER from captains (rating / ratingCount above are as a captain).
  riderRating: { type: Number, default: 5 },
  riderRatingCount: { type: Number, default: 0 },
  // 22 Dec 2026 saved places: recent destinations hidden up to this time ("Clear recent"). Additive only.
  placesRecentClearedAt: Date,
  blocked: { type: Boolean, default: false },
  // v2.3: profile photo + captain's vehicle photo (GridFS ids in bucket "media", see src/media.js).
  photo: { avatar: { type: Schema.Types.ObjectId }, vehicle: { type: Schema.Types.ObjectId } },
  // v2.3: someone to call in an emergency (shown only to the user themself and admins).
  emergencyContact: { name: { type: String, default: '' }, phone: { type: String, default: '' } },
  deletedAt: Date, // v2.3: account deleted by the user (anonymised; rides stay for records)
  // Driver verification (KYC). Drivers must be approved by an admin before going online or taking rides.
  kyc: {
    status: { type: String, enum: ['not_submitted', 'pending', 'approved', 'rejected'], default: 'not_submitted', index: true },
    fullName: { type: String, default: '' },
    cnic: { type: String, default: '' },
    reason: { type: String, default: '' },
    submittedAt: Date,
    reviewedAt: Date,
    // 19 Dec 2026 CNIC half-auto verification (src/cnicVerify.js). Dates are 'YYYY-MM-DD' as confirmed by the driver.
    expiry: { type: String, default: '' },
    lifetime: { type: Boolean, default: false },
    dob: { type: String, default: '' },
    ocr: { type: Schema.Types.Mixed }, // { cnicFront: {...parsed, confidence, at}, cnicBack: {...} }
    auto: { type: Schema.Types.Mixed }, // { checks, score, verdict, face, ocr, ranAt, error }
  },
  // Last overdue level we sent a push about ('ok' | 'warn' | 'blocked'), so warnings are sent once per step.
  pushState: { overdueLevel: { type: String, default: 'ok' } },
  // Driver monthly fee, marked paid manually by an admin (no payment gateway). Not enforced: drivers can still go online.
  subscription: {
    paidUntil: { type: Date, index: true },
    payments: [new Schema({
      amount: { type: Number, required: true },       // PKR
      months: { type: Number, default: 1 },
      month: { type: String, default: '' },          // 'YYYY-MM' of the period start (Pakistan time)
      method: { type: String, enum: ['easypaisa', 'jazzcash', 'cash', 'bank', 'other'], default: 'easypaisa' },
      reference: { type: String, default: '' },      // Easypaisa/JazzCash TID
      note: { type: String, default: '' },
      markedBy: { type: String, default: 'admin' },
      paidAt: Date,                                  // when the driver paid (admin's entry), defaults to now
      periodStart: Date,
      periodEnd: Date,
      prevPaidUntil: Date,                           // lets the latest entry be undone
    }, { timestamps: true })],
  },
}, { timestamps: true });
module.exports = models.User || model('User', UserSchema);
