const { Schema, model, models } = require('mongoose');
const Place = { name: String, lat: Number, lng: Number };
// 21 Dec 2026 "Scheduled rides" (src/scheduled.js). Additive collection; becomes a normal Ride at dispatchAt.
const ScheduledRideSchema = new Schema({
  passenger: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  pickup: Place, drop: Place,
  vehicleType: { type: String, enum: ['bike', 'car', 'mini'], required: true },
  distanceKm: Number, durationMin: Number,
  fare: Number,                                        // quoted normal fare (price lock)
  when: { type: Date, required: true },                // pickup time
  dispatchAt: { type: Date, required: true, index: true },
  status: { type: String, enum: ['scheduled', 'dispatching', 'dispatched', 'cancelled', 'missed'], default: 'scheduled', index: true },
  ride: { type: Schema.Types.ObjectId, ref: 'Ride' },
  cancelledBy: String,
  note: String,
}, { timestamps: true });
module.exports = models.ScheduledRide || model('ScheduledRide', ScheduledRideSchema);
