// seedAndLinkRoutes.js
require('dotenv').config();
const mongoose = require('mongoose');
const Route = require('./models/Route');

const MONGO_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/yatrago';

// Define a Bus model mapping to your 'buses' collection
const busSchema = new mongoose.Schema({}, { strict: false });
const Bus = mongoose.model('Bus', busSchema, 'buses');

async function seedAndLink() {
  try {
    await mongoose.connect(MONGO_URI);
    console.log('Connected to MongoDB...');

    // 1. Define Route 262 using your exact Bus Stop ObjectIds and coordinates
    const route262Data = {
      routeNumber: '262',
      routeName: 'Thotalanga - Peliyagoda Corridor',
      origin: 'Thotalanga Junction',
      destination: 'Peliyagoda Nawaloka',
      stops: [
        {
          stopRef: new mongoose.Types.ObjectId('6b157d39b2942b2a73c9dcf4'), // Thotalanga Junction Bus Stop
          sequenceOrder: 1,
        },
        {
          stopRef: new mongoose.Types.ObjectId('6b157e61b2942b2a73c9dcf7'), // Thotalanga Junction (Near Benz Showroom)
          sequenceOrder: 2,
        },
        {
          stopRef: new mongoose.Types.ObjectId('6b164f131822fc3cd1e1c95d'), // Peliyagoda Bus Stop Opposite Nawaloka Building
          sequenceOrder: 3,
        },
      ],
      geometry: {
        type: 'LineString',
        coordinates: [
          [79.8756023, 6.9578426], // Matches Stop 1 [Longitude, Latitude]
          [79.8761184, 6.9579716], // Matches Stop 2
          [79.881029, 6.9619412],  // Matches Stop 3
        ],
      },
    };

    // 2. Insert or update Route 262 and let MongoDB generate its unique _id
    let savedRoute = await Route.findOne({ routeNumber: '262' });
    if (!savedRoute) {
      savedRoute = await Route.create(route262Data);
      console.log(`Successfully created Route 262 with generated ID: ${savedRoute._id}`);
    } else {
      console.log(`Route 262 already exists with ID: ${savedRoute._id}`);
    }

    // 3. Update the bus with gpsDeviceId 'ESP32_GPS_001' (Bus Number '262') to assign routeId
    const updateResult = await Bus.updateOne(
      { gpsDeviceId: 'ESP32_GPS_001' },
      { $set: { routeId: savedRoute._id, busNumber: '262' } }
    );

    console.log(`Successfully updated bus route association! Modified count: ${updateResult.modifiedCount}`);

    await mongoose.connection.close();
    console.log('Database connection closed.');
  } catch (error) {
    console.error('Error during seeding and linking:', error);
    process.exit(1);
  }
}

seedAndLink();