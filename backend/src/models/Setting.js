const { Schema, model, models } = require('mongoose');
// Small key/value store for admin-editable settings (e.g. key 'driverFee').
const SettingSchema = new Schema({
  key: { type: String, required: true, unique: true },
  value: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: true, minimize: false });
module.exports = models.Setting || model('Setting', SettingSchema);
