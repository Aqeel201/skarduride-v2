const { Schema, model, models } = require('mongoose');
const Place = { name: String, lat: Number, lng: Number };
const RideSchema = new Schema({
  passenger: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  captain: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  pickup: Place,
  drop: Place,
  vehicleType: { type: String, enum: ['bike', 'car', 'mini'], required: true },
  distanceKm: Number,
  durationMin: Number,
  fare: Number,
  commission: { type: Number, default: null },        // PKR owed to SkarduRide, stamped when the ride completes
  commissionRatePct: Number,
  status: { type: String, enum: ['searching', 'accepted', 'arriving', 'ontrip', 'completed', 'cancelled'], default: 'searching', index: true },
  cancelledBy: String,
  cancelReason: String,
  rating: Number,
  ratingComment: String,
  times: { accepted: Date, arriving: Date, ontrip: Date, completed: Date, cancelled: Date },
}, { timestamps: true });
module.exports = models.Ride || model('Ride', RideSchema);
