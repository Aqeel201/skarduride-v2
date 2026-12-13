const { Schema, model, models } = require('mongoose');
// Driver verification photos. Kept in their own collection (never public URLs); only admin endpoints serve them.
const KycImageSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  kind: { type: String, enum: ['cnicFront', 'cnicBack', 'selfie', 'license', 'vehicleReg'], required: true },
  contentType: { type: String, default: 'image/jpeg' },
  size: Number,
  data: { type: Buffer, required: true },
}, { timestamps: true });
KycImageSchema.index({ user: 1, kind: 1 }, { unique: true });
module.exports = models.KycImage || model('KycImage', KycImageSchema);
