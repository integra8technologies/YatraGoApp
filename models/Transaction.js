// models/Transaction.js
const mongoose = require('mongoose');

const transactionSchema = new mongoose.Schema({
  clerkId: { type: String, required: true },
  planType: { type: String, enum: ['monthly', 'annual'], required: true },
  amountPaid: { type: Number, required: true },
  paymentRef: { type: String, required: true, unique: true },
  status: { type: String, enum: ['success', 'failed'], default: 'success' },
}, { timestamps: true });

module.exports = mongoose.model('Transaction', transactionSchema);