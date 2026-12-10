// seed-transactions.js
const mongoose = require('mongoose');
const Transaction = require('../models/Transaction');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/yatrago';

async function seedTransactions() {
  try {
    console.log('Connecting to MongoDB...');
    await mongoose.connect(MONGODB_URI);
    console.log('Connected successfully!');

    // 1. Clear existing transactions to prevent duplicates
    console.log('Cleaning old transactions...');
    await Transaction.deleteMany({});

    // 2. Insert transaction records for your two active users
    console.log('Seeding transactions for real users...');
    await Transaction.create([
      {
        clerkId: 'user_3MJrIjeyIpGJ09xAMQP1N60FUb2', // priortechnologies1@gmail.com
        planType: 'monthly',
        amountPaid: 499.99,
        paymentRef: 'SIM_MONTHLY_1795111101786',
        status: 'success',
        createdAt: new Date('2026-11-19T17:58:19.645Z')
      },
      {
        clerkId: 'user_3MJy0FOkv4myavnfoibSsxMKLNo', // jonajonathan735@gmail.com
        planType: 'monthly',
        amountPaid: 499.99,
        paymentRef: 'SIM_MONTHLY_1795111185703',
        status: 'success',
        createdAt: new Date('2026-11-19T17:59:43.542Z')
      }
    ]);

    console.log('Transactions collection seeded successfully for both users!');
    process.exit(0);
  } catch (error) {
    console.error('Error seeding transactions:', error);
    process.exit(1);
  }
}

seedTransactions();