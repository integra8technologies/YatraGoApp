// seed.js
const mongoose = require('mongoose');

// Import your Mongoose Models (Ensure these filenames match your project structure)
const User = require('./models/Users');
const BusStop = require('./models/BusStop');
const Route = require('./models/Route');
const Bus = require('./models/Bus');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/yatrago';

async function seedDatabase() {
  try {
    console.log('Connecting to MongoDB...');
    await mongoose.connect(MONGODB_URI);
    console.log('Connected successfully!');

    // 1. Clear existing seed data to prevent duplicates
    console.log('Cleaning old collections...');
    await BusStop.deleteMany({});
    await Route.deleteMany({});
    await Bus.deleteMany({});

    // 2. Insert Bus Stops (Longitude first: [lon, lat])
    console.log('Seeding Bus Stops...');
    const wattalaStop = await BusStop.create({
      name: 'Wattala - St. Anne’s Church Halt',
      laneDirection: 'TO_PETTAH',
      location: { type: 'Point', coordinates: [79.8884, 6.9892] }
    });

    const peliyagodaStop = await BusStop.create({
      name: 'Peliyagoda Junction',
      laneDirection: 'TO_PETTAH',
      location: { type: 'Point', coordinates: [79.8781, 6.9602] }
    });

    const armourStreetStop = await BusStop.create({
      name: 'Armour Street Junction',
      laneDirection: 'TO_PETTAH',
      location: { type: 'Point', coordinates: [79.8654, 6.9421] }
    });

    const pettahStop = await BusStop.create({
      name: 'Pettah Central Bus Stand',
      laneDirection: 'TO_PETTAH',
      location: { type: 'Point', coordinates: [79.8542, 6.9388] }
    });

    // 3. Insert Directional Route (187 Negombo -> Pettah via Wattala)
    console.log('Seeding Routes...');
    const route187ToPettah = await Route.create({
      routeNumber: '187',
      routeName: 'Negombo - Pettah (Express)',
      direction: 'TO_PETTAH',
      stops: [
        { stopId: wattalaStop._id, sequence: 10 },
        { stopId: peliyagodaStop._id, sequence: 15 },
        { stopId: armourStreetStop._id, sequence: 20 },
        { stopId: pettahStop._id, sequence: 25 }
      ]
    });

    // 4. Insert Live IoT Bus
    console.log('Seeding Live Buses...');
    await Bus.create({
      busNumberPlate: 'ND-4582',
      iotDeviceId: 'ESP32_BUS_187_01',
      activeRouteId: route187ToPettah._id,
      routeNumber: '187',
      isOnline: true,
      currentLocation: { type: 'Point', coordinates: [79.8850, 6.9850] }, // Approaching Wattala
      lastPassedStopSequence: 8 // Behind Wattala (sequence 10), so it will appear on the user's map!
    });

    console.log('Database seeding completed successfully!');
    process.exit(0);
  } catch (error) {
    console.error('Error seeding database:', error);
    process.exit(1);
  }
}

seedDatabase();