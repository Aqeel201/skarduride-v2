const { Schema, model, models } = require('mongoose');
// One row per code sent, kept 10 minutes, for the per-number send limit.
const OtpSendSchema = new Schema({
  phone: { type: String, index: true },
  provider: String,
  createdAt: { type: Date, default: Date.now, index: { expires: 600 } },
});
module.exports = models.OtpSend || model('OtpSend', OtpSendSchema);
