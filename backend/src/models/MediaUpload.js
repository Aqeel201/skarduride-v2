const { Schema, model, models } = require('mongoose');
// A chunked upload in progress (files bigger than one Vercel request, e.g. a 5 MB chat document).
// Serverless requests may land on different instances, so the chunks wait here, not in memory.
// Rows expire on their own after an hour (TTL index) if the app never calls /complete.
const MediaUploadSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  kind: { type: String, required: true },
  size: { type: Number, required: true },
  chunks: { type: Number, required: true },
  contentType: { type: String, default: '' },
  filename: { type: String, default: '' },
  rideId: { type: Schema.Types.ObjectId, ref: 'Ride' },
  sha256: { type: String, default: '' },
  parts: [{ index: Number, data: Buffer }],
  createdAt: { type: Date, default: Date.now, expires: 3600 },
});
module.exports = models.MediaUpload || model('MediaUpload', MediaUploadSchema);
