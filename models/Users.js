// models/Users.js
const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  clerkId: { type: String, required: true, unique: true },
  email: { type: String, required: true, lowercase: true, trim: true },
  fullName: { type: String },
  trial: {
    trialUsed: { type: Boolean, default: false },
    trialStartedAt: { type: Date },
    trialExpiresAt: { type: Date },
  },
  subscription: {
    planType: { type: String, enum: ['monthly', 'annual', 'none'], default: 'none' },
    status: { type: String, enum: ['active', 'expired', 'canceled', 'none'], default: 'none' },
    subscribedAt: { type: Date },
    expiresAt: { type: Date },
    paymentGatewayRef: { type: String },
  },
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);