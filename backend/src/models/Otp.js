const { Schema, model, models } = require('mongoose');
const OtpSchema = new Schema({
  phone: { type: String, index: true },
  codeHash: String, // HMAC of phone:code, never the code itself
  attempts: { type: Number, default: 0 },
  expiresAt: { type: Date, index: { expires: 0 } },
});
module.exports = models.Otp || model('Otp', OtpSchema);
