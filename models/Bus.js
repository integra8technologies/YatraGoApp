// models/Bus.js
const mongoose = require('mongoose');

const busSchema = new mongoose.Schema(
  {
    busNumber: { type: String, required: true }, // e.g. '262'
    gpsDeviceId: { type: String, required: true, unique: true },
    ipAddress: { type: String },
    routeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Route',
      default: null,
    },
    currentLocation: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true }, // [Longitude, Latitude]
    },
    heading: { type: Number, default: 0 },
    speed: { type: Number, default: 0 },
    status: { type: String, enum: ['active', 'inactive', 'maintenance'], default: 'active' },
    lastUpdated: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

busSchema.index({ currentLocation: '2dsphere' });

module.exports = mongoose.model('Bus', busSchema);