// init-transaction.js
const mongoose = require('mongoose');
const Transaction = require('../models/Transaction');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/yatrago';

async function initCollection() {
  try {
    console.log('Connecting to MongoDB...');
    await mongoose.connect(MONGODB_URI);
    console.log('Connected successfully!');

    // Creates the collection in MongoDB as an empty collection
    await Transaction.createCollection();
    console.log('Transactions collection created successfully (empty)!');
    
    process.exit(0);
  } catch (error) {
    console.error('Error initializing collection:', error);
    process.exit(1);
  }
}

initCollection();