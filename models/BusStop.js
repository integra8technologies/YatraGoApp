// models/BusStop.js
const mongoose = require('mongoose');

const BusStopSchema = new mongoose.Schema({
  stopId: {
    type: String,
    required: true,
    unique: true,
    trim: true,
  },
  name: {
    type: String,
    required: true,
    trim: true,
  },
  location: {
    type: {
      type: String,
      enum: ['Point'],
      default: 'Point',
      required: true,
    },
    coordinates: {
      type: [Number], // [Longitude, Latitude]
      required: true,
    },
  },
  routesPassing: {
    type: [String],
    default: [],
  },
  shelterAvailable: {
    type: Boolean,
    default: false,
  },
}, {
  timestamps: true,
});

// Enable 2dsphere indexing for geo-spatial queries (e.g., finding nearby stops)
BusStopSchema.index({ location: '2dsphere' });

const BusStop = mongoose.model('BusStop', BusStopSchema);

module.exports = BusStop;