// models/Route.js
const mongoose = require('mongoose');

const routeSchema = new mongoose.Schema(
  {
    routeNumber: {
      type: String,
      required: true,
      trim: true,
    },
    routeName: {
      type: String,
      required: true,
      trim: true,
    },
    direction: {
      type: String,
      trim: true,
    },
    origin: {
      type: String,
      required: true,
      trim: true,
    },
    destination: {
      type: String,
      required: true,
      trim: true,
    },
    stops: [
      {
        stopRef: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'BusStop',
          required: true,
        },
        sequenceOrder: {
          type: Number,
          required: true,
        },
      },
    ],
    geometry: {
      type: {
        type: String,
        enum: ['LineString'],
        required: true,
        default: 'LineString',
      },
      coordinates: {
        type: [[Number]], // Array of [longitude, latitude] pairs
        required: true,
      },
    },
  },
  { timestamps: true }
);

// Enable geospatial queries on the route geometry line
routeSchema.index({ geometry: '2dsphere' });

module.exports = mongoose.model('Route', routeSchema);