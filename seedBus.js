// seedBus.js
const mongoose = require('mongoose');
require('dotenv').config();
const Bus = require('./models/Bus');

const MONGODB_URI = (process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/yatrago').trim();

const initialFleet = [
  {
    busNumber: 'NB-4210',
    gpsDeviceId: 'ESP32_GPS_002',
    ipAddress: '10.230.202.199',
    routeId: null,
    currentLocation: {
      type: 'Point',
      coordinates: [0, 0]
    },
    heading: 0,
    speed: 0,
    status: 'inactive',
    lastUpdated: null
  }
];

async function seedFleet() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log('Connected to MongoDB for fleet seeding...');

    // Automatically drop the old stale index if it exists in MongoDB
    try {
      await Bus.collection.dropIndex('iotDeviceId_1');
      console.log('Dropped old conflicting index: iotDeviceId_1');
    } catch (err) {
      // Ignore if the index doesn't exist or was already dropped
    }

    for (const busData of initialFleet) {
      // Safely check and upsert without hitting duplicate key index faults
      const result = await Bus.updateOne(
        { 
          $or: [{ ipAddress: busData.ipAddress }, { gpsDeviceId: busData.gpsDeviceId }] 
        },
        { 
          $setOnInsert: busData 
        },
        { 
          upsert: true 
        }
      );

      if (result.upsertedCount > 0) {
        console.log(`[NEW ROW ADDED] Seeded Bus: ${busData.busNumber} | IP: ${busData.ipAddress}`);
      } else {
        console.log(`[ALREADY EXISTS] Bus ${busData.busNumber} with IP ${busData.ipAddress} is already registered. Skipping insertion.`);
      }
    }

    console.log('Fleet seeding check complete!');
    process.exit(0);
  } catch (error) {
    console.error('Error seeding fleet:', error);
    process.exit(1);
  }
}

seedFleet();