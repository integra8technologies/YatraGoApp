// clear.js
const mongoose = require('mongoose');

// Import your Mongoose Models
const User = require('./models/Users');
const BusStop = require('./models/BusStop');
const Route = require('./models/Route');
const Bus = require('./models/Bus');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/yatrago';

async function clearDatabase() {
  try {
    console.log('Connecting to MongoDB...');
    await mongoose.connect(MONGODB_URI);
    console.log('Connected successfully!');

    console.log('Deleting all documents from collections...');
    
    const userResult = await User.deleteMany({});
    const stopResult = await BusStop.deleteMany({});
    const routeResult = await Route.deleteMany({});
    const busResult = await Bus.deleteMany({});

    console.log('--- Clearance Summary ---');
    console.log(`Deleted users: ${userResult.deletedCount}`);
    console.log(`Deleted bus stops: ${stopResult.deletedCount}`);
    console.log(`Deleted routes: ${routeResult.deletedCount}`);
    console.log(`Deleted buses: ${busResult.deletedCount}`);
    console.log('-------------------------');

    console.log('All collections have been successfully wiped clean!');
    process.exit(0);
  } catch (error) {
    console.error('Error clearing database:', error);
    process.exit(1);
  }
}

clearDatabase();