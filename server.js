// server.js
require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const crypto = require('crypto');
const {
  haversineMeters,
  normalizeQuery,
  getStopCoords,
  getStopObj,
  doesRouteMatchDestinationAndDirection,
  hasBusPassedRelevantStop,
  getUserDisplayNameReadOnly,
  getDestinationStopsReadOnly,
  getApproachingBusesForStopReadOnly,
  getBusActivityReadOnly,
} = require('./services/transitReadOnlyService');
const {
  DEFAULT_STOP_UPDATE_COOLDOWN_MS,
  notificationEmitter,
  normalizeLanguage,
  generateStructuredNotification,
  buildArrivalSnapshot,
  evaluateStopArrivalChange,
  emitPredictiveNotificationEvent,
  emitBusLocationUpdatedEvent,
} = require('./services/geminiNotificationService');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const PORT = process.env.PORT || 3000;
const MONGO_URI =
  process.env.MONGODB_URI ||
  process.env.MONGO_URI ||
  'mongodb://127.0.0.1:27017/yatrago';
const SERVER_BASE_URL = (process.env.SERVER_BASE_URL || `http://10.200.39.43:${PORT}`).replace(
  /\/+$/,
  ''
);

const PAYHERE_MERCHANT_ID = process.env.PAYHERE_MERCHANT_ID || '1239428';
const PAYHERE_MERCHANT_SECRET = process.env.PAYHERE_MERCHANT_SECRET || '';
const SANDBOX_SIMULATOR =
  process.env.SANDBOX_SIMULATOR === 'true' ||
  process.env.PAYHERE_SANDBOX_SIMULATOR === 'true';

mongoose
  .connect(MONGO_URI)
  .then(() => console.log(`Connected to MongoDB (${MONGO_URI})`))
  .catch((err) => console.error('MongoDB connection error:', err));

// ==========================================
// MONGOOSE SCHEMAS & MODELS
// ==========================================

const UserSchema = new mongoose.Schema(
  {
    clerkId: { type: String, required: true, unique: true, index: true },
    email: { type: String, default: 'pending@yatrago.com' },
    fullName: { type: String, default: '' },
    trial: {
      trialUsed: { type: Boolean, default: false },
      trialStartedAt: { type: Date, default: null },
      trialExpiresAt: { type: Date, default: null },
    },
    subscription: {
      planType: { type: String, enum: ['monthly', 'annual', 'none'], default: 'none' },
      status: { type: String, enum: ['active', 'expired', 'canceled', 'none'], default: 'none' },
      subscribedAt: { type: Date, default: null },
      expiresAt: { type: Date, default: null },
      lastPaymentId: { type: String, default: null },
    },
  },
  { timestamps: true }
);

const TransactionSchema = new mongoose.Schema(
  {
    clerkId: { type: String, required: true, index: true },
    orderId: { type: String, required: true, unique: true },
    paymentId: { type: String, default: null },
    planType: { type: String, enum: ['monthly', 'annual'], required: true },
    amount: { type: Number, required: true },
    currency: { type: String, default: 'LKR' },
    status: { type: String, enum: ['pending', 'completed', 'failed', 'canceled'], default: 'pending' },
  },
  { timestamps: true }
);

const BusStopSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    stopId: { type: String, default: '' },
    routesPassing: [{ type: String }],
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true }, // [lon, lat]
    },
  },
  { timestamps: true }
);
BusStopSchema.index({ location: '2dsphere' });

const RouteStopItemSchema = new mongoose.Schema(
  {
    stopRef: { type: mongoose.Schema.Types.ObjectId, ref: 'BusStop', required: false },
    sequenceOrder: { type: Number, required: true },
  },
  { _id: false }
);

const RouteSchema = new mongoose.Schema(
  {
    routeNumber: { type: String, required: true, index: true },
    routeName: { type: String, default: '' },
    name: { type: String, default: '' },
    direction: { type: String, default: '' },
    origin: { type: String, default: '' },
    originName: { type: String, default: '' },
    destination: { type: String, default: '' },
    destinationName: { type: String, default: '' },
    stops: [RouteStopItemSchema],
    geometry: {
      type: { type: String, enum: ['LineString'], default: 'LineString' },
      coordinates: { type: [[Number]], default: [] }, // [[lon, lat], ...]
    },
  },
  { timestamps: true }
);

const BusSchema = new mongoose.Schema(
  {
    busNumber: { type: String, required: true },
    gpsDeviceId: { type: String, default: '' },
    ipAddress: { type: String, default: '' },
    routeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Route', default: null },
    currentLocation: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true }, // [lon, lat]
    },
    speed: { type: Number, default: 0 },
    heading: { type: Number, default: 0 },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
    lastUpdated: { type: Date, default: Date.now },
  },
  { timestamps: true }
);
BusSchema.index({ currentLocation: '2dsphere' });

const User = mongoose.models.User || mongoose.model('User', UserSchema);
const Transaction = mongoose.models.Transaction || mongoose.model('Transaction', TransactionSchema);
const BusStop = mongoose.models.BusStop || mongoose.model('BusStop', BusStopSchema);
const Route = mongoose.models.Route || mongoose.model('Route', RouteSchema);
const Bus = mongoose.models.Bus || mongoose.model('Bus', BusSchema);

// ==========================================
// PAYHERE & SUBSCRIPTION HELPERS
// ==========================================

function md5Upper(str) {
  return crypto.createHash('md5').update(str).digest('hex').toUpperCase();
}

function generatePayHereCheckoutHash({ merchantId, orderId, amountFormatted, currency, merchantSecret }) {
  const hashedSecret = md5Upper(merchantSecret);
  return md5Upper(`${merchantId}${orderId}${amountFormatted}${currency}${hashedSecret}`);
}

function generatePayHereNotifySig({
  merchantId,
  orderId,
  payhereAmount,
  payhereCurrency,
  statusCode,
  merchantSecret,
}) {
  const hashedSecret = md5Upper(merchantSecret);
  return md5Upper(
    `${merchantId}${orderId}${payhereAmount}${payhereCurrency}${statusCode}${hashedSecret}`
  );
}

async function applyPaidSubscription(clerkId, planType, paymentId) {
  if (!clerkId || !['monthly', 'annual'].includes(planType)) {
    return { status: 400, error: 'Valid clerkId and planType (monthly or annual) are required.' };
  }

  let user = await User.findOne({ clerkId });
  if (!user) {
    user = await User.create({ clerkId });
  }

  const now = new Date();
  const baseDate =
    user.subscription?.expiresAt && new Date(user.subscription.expiresAt) > now
      ? new Date(user.subscription.expiresAt)
      : now;

  const expiresAt = new Date(baseDate);
  if (planType === 'annual') {
    expiresAt.setFullYear(expiresAt.getFullYear() + 1);
  } else {
    expiresAt.setDate(expiresAt.getDate() + 30);
  }

  user.subscription = {
    planType,
    status: 'active',
    subscribedAt: now,
    expiresAt,
    lastPaymentId: paymentId || `PAY_${Date.now()}`,
  };

  await user.save();

  const amount = planType === 'annual' ? 4499.0 : 499.99;
  const orderId = String(paymentId || `ORDER_${Date.now()}`);

  await Transaction.findOneAndUpdate(
    { orderId },
    {
      clerkId,
      orderId,
      paymentId: String(paymentId || orderId),
      planType,
      amount,
      currency: 'LKR',
      status: 'completed',
    },
    { upsert: true, new: true }
  );

  return { status: 200, subscription: user.subscription };
}

// ==========================================
// GEOSPATIAL & ROUTE DIRECTION HELPERS
// (Shared read-only implementations imported from ./services/transitReadOnlyService)
// ==========================================

// ==========================================
// USER, TRIAL & PAYHERE SUBSCRIPTION ROUTES
// ==========================================

app.get('/api/user/status/:clerkId', async (req, res) => {
  try {
    const { clerkId } = req.params;
    const { email, fullName } = req.query;

    let user = await User.findOne({ clerkId });

    if (!user) {
      user = await User.create({
        clerkId,
        email: email || 'pending@yatrago.com',
        fullName: fullName || '',
      });
    } else if (email && user.email === 'pending@yatrago.com') {
      user.email = email;
      if (fullName) user.fullName = fullName;
      await user.save();
    }

    const now = new Date();
    const isTrialActive = Boolean(user.trial?.trialExpiresAt && now < new Date(user.trial.trialExpiresAt));
    const isSubActive = Boolean(user.subscription?.expiresAt && now < new Date(user.subscription.expiresAt));

    res.json({
      success: true,
      trialUsed: user.trial?.trialUsed || false,
      isTrialActive,
      isSubActive,
      trialExpiresAt: user.trial?.trialExpiresAt,
      subscription: user.subscription,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/subscription/start-trial', async (req, res) => {
  try {
    const { clerkId } = req.body;
    const user = await User.findOne({ clerkId });

    if (!user) {
      return res.status(404).json({ error: 'User not found in database' });
    }

    if (user.trial && user.trial.trialUsed) {
      return res.status(400).json({ error: 'Trial already used by this user.' });
    }

    const startedAt = new Date();
    const expiresAt = new Date(startedAt);
    expiresAt.setDate(expiresAt.getDate() + 7);

    user.trial = {
      trialUsed: true,
      trialStartedAt: startedAt,
      trialExpiresAt: expiresAt,
    };

    await user.save();
    res.json({ success: true, message: '7-day trial activated!', trialExpiresAt: expiresAt });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/transactions/:clerkId', async (req, res) => {
  try {
    const { clerkId } = req.params;
    const transactions = await Transaction.find({ clerkId }).sort({ createdAt: -1 });
    res.json({ success: true, transactions });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/payhere/config', (req, res) => {
  res.json({
    success: true,
    sandboxSimulator: SANDBOX_SIMULATOR,
    merchantId: PAYHERE_MERCHANT_ID,
  });
});

app.post('/api/payhere/create-checkout', (req, res) => {
  try {
    const { clerkId, planType, email, fullName } = req.body;

    if (!clerkId || !['monthly', 'annual'].includes(planType)) {
      return res.status(400).json({ error: 'Valid clerkId and planType are required.' });
    }

    if (!PAYHERE_MERCHANT_SECRET) {
      return res.status(500).json({ error: 'PAYHERE_MERCHANT_SECRET is not configured in .env.' });
    }

    const amountFormatted = planType === 'annual' ? '4499.00' : '499.99';
    const currency = 'LKR';
    const orderId = `YATRA_${planType.toUpperCase()}_${Date.now()}`;
    const items = planType === 'annual' ? 'YatraGo Annual Commuter Pass' : 'YatraGo Monthly Commuter Pass';

    const hash = generatePayHereCheckoutHash({
      merchantId: PAYHERE_MERCHANT_ID,
      orderId,
      amountFormatted,
      currency,
      merchantSecret: PAYHERE_MERCHANT_SECRET,
    });

    const nameParts = String(fullName || 'YatraGo Commuter').trim().split(/\s+/);
    const firstName = nameParts[0] || 'YatraGo';
    const lastName = nameParts.slice(1).join(' ') || 'Commuter';

    const returnUrl = `${SERVER_BASE_URL}/api/payhere/return`;
    const cancelUrl = `${SERVER_BASE_URL}/api/payhere/cancel`;
    const notifyUrl = `${SERVER_BASE_URL}/api/payhere/notify`;

    return res.json({
      success: true,
      checkoutUrl: 'https://sandbox.payhere.lk/pay/checkout',
      returnUrl,
      cancelUrl,
      fields: {
        merchant_id: PAYHERE_MERCHANT_ID,
        return_url: returnUrl,
        cancel_url: cancelUrl,
        notify_url: notifyUrl,
        order_id: orderId,
        items,
        currency,
        amount: amountFormatted,
        first_name: firstName,
        last_name: lastName,
        email: String(email || 'commuter@yatrago.com'),
        phone: '0771234567',
        address: 'No. 1, Galle Road',
        city: 'Colombo',
        country: 'Sri Lanka',
        custom_1: String(clerkId),
        custom_2: planType,
        hash,
      },
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get('/api/payhere/checkout-page', (req, res) => {
  const { clerkId, planType, email, fullName } = req.query;

  if (!clerkId || !['monthly', 'annual'].includes(String(planType))) {
    return res.status(400).send('Invalid checkout parameters.');
  }

  if (!PAYHERE_MERCHANT_SECRET) {
    return res.status(500).send('PAYHERE_MERCHANT_SECRET is missing in .env.');
  }

  const plan = String(planType);
  const amountFormatted = plan === 'annual' ? '4499.00' : '499.99';
  const currency = 'LKR';
  const orderId = `YATRA_${plan.toUpperCase()}_${Date.now()}`;
  const items = plan === 'annual' ? 'YatraGo Annual Commuter Pass' : 'YatraGo Monthly Commuter Pass';

  const hash = generatePayHereCheckoutHash({
    merchantId: PAYHERE_MERCHANT_ID,
    orderId,
    amountFormatted,
    currency,
    merchantSecret: PAYHERE_MERCHANT_SECRET,
  });

  const nameParts = String(fullName || 'YatraGo Commuter').trim().split(/\s+/);
  const firstName = nameParts[0] || 'YatraGo';
  const lastName = nameParts.slice(1).join(' ') || 'Commuter';

  const returnUrl = `${SERVER_BASE_URL}/api/payhere/return`;
  const cancelUrl = `${SERVER_BASE_URL}/api/payhere/cancel`;
  const notifyUrl = `${SERVER_BASE_URL}/api/payhere/notify`;

  const fields = {
    merchant_id: PAYHERE_MERCHANT_ID,
    return_url: returnUrl,
    cancel_url: cancelUrl,
    notify_url: notifyUrl,
    order_id: orderId,
    items,
    currency,
    amount: amountFormatted,
    first_name: firstName,
    last_name: lastName,
    email: String(email || 'commuter@yatrago.com'),
    phone: '0771234567',
    address: 'No. 1, Galle Road',
    city: 'Colombo',
    country: 'Sri Lanka',
    custom_1: String(clerkId),
    custom_2: plan,
    hash,
  };

  const inputsHtml = Object.entries(fields)
    .map(([k, v]) => `<input type="hidden" name="${k}" value="${String(v).replace(/"/g, '&quot;')}" />`)
    .join('\n');

  res.send(`
    <!DOCTYPE html>
    <html>
      <head><meta name="viewport" content="width=device-width, initial-scale=1.0" /></head>
      <body style="background:#0F1C3F;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
        <p>Connecting to PayHere Sandbox...</p>
        <form id="phForm" method="POST" action="https://sandbox.payhere.lk/pay/checkout">
          ${inputsHtml}
        </form>
        <script>document.getElementById('phForm').submit();</script>
      </body>
    </html>
  `);
});

app.get('/api/payhere/return', (req, res) => {
  res.send('<html><body><h3>Payment completed. Returning to YatraGo...</h3></body></html>');
});

app.get('/api/payhere/cancel', (req, res) => {
  res.send('<html><body><h3>Payment canceled. Returning to YatraGo...</h3></body></html>');
});

app.post('/api/payhere/notify', async (req, res) => {
  try {
    const {
      merchant_id,
      order_id,
      payhere_amount,
      payhere_currency,
      status_code,
      md5sig,
      custom_1: clerkId,
      custom_2: planType,
      payment_id,
    } = req.body;

    if (!PAYHERE_MERCHANT_SECRET) return res.sendStatus(500);

    const localSig = generatePayHereNotifySig({
      merchantId: merchant_id,
      orderId: order_id,
      payhereAmount: payhere_amount,
      payhereCurrency: payhere_currency,
      statusCode: status_code,
      merchantSecret: PAYHERE_MERCHANT_SECRET,
    });

    if (localSig === md5sig && String(status_code) === '2' && clerkId) {
      await applyPaidSubscription(clerkId, planType, payment_id || order_id);
    }

    return res.sendStatus(200);
  } catch (err) {
    console.error('[PayHere Notify Error]', err);
    return res.sendStatus(500);
  }
});

app.post('/api/subscription/activate', async (req, res) => {
  try {
    const { clerkId, planType, orderId } = req.body;
    const result = await applyPaidSubscription(clerkId, planType, orderId);

    if (result.error) {
      return res.status(result.status).json({ error: result.error });
    }

    return res.json({
      success: true,
      message: `${planType} subscription activated!`,
      subscription: result.subscription,
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

// ==========================================
// BUS STOPS API ENDPOINT
// ==========================================

app.get('/api/bus-stops', async (req, res) => {
  try {
    const stops = await BusStop.find({}).lean();
    res.status(200).json({ success: true, stops });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ==========================================
// FILTERED TRANSIT DATA API ENDPOINT
// ==========================================

app.post('/api/transit/filtered-data', async (req, res) => {
  try {
    const rawPickupLat = req.body.pickupLat ?? req.body.userLat;
    const rawPickupLon = req.body.pickupLon ?? req.body.userLon;
    const rawDestLat = req.body.destinationLat;
    const rawDestLon = req.body.destinationLon;
    const destinationName = req.body.destinationName || req.body.destination || '';
    const searchRadius = parseFloat(req.body.radiusMeters) || 1000;

    const pLat = parseFloat(rawPickupLat);
    const pLon = parseFloat(rawPickupLon);
    const dLat = parseFloat(rawDestLat);
    const dLon = parseFloat(rawDestLon);

    if (!Number.isFinite(pLat) || !Number.isFinite(pLon)) {
      return res.status(400).json({ success: false, error: 'Missing user/pickup coordinates' });
    }

    const hasDestCoords = Number.isFinite(dLat) && Number.isFinite(dLon);
    if (!hasDestCoords && !normalizeQuery(destinationName)) {
      return res.status(400).json({ success: false, error: 'Missing destination coordinates or name' });
    }

    const [allStops, allRoutes, activeBuses] = await Promise.all([
      BusStop.find({}).lean(),
      Route.find({}).populate('stops.stopRef').lean(),
      Bus.find({ status: 'active' }).lean(),
    ]);

    // 1. All bus stops within the user's selected radius around pickup/current location
    const stopsInsideRadius = allStops
      .map((stop) => {
        const sc = getStopCoords(stop);
        if (!sc) return null;
        const dist = haversineMeters(pLat, pLon, sc.lat, sc.lon);
        if (dist > searchRadius) return null;
        return {
          ...stop,
          distanceFromUserMeters: Math.round(dist),
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.distanceFromUserMeters - b.distanceFromUserMeters);

    const nearbyStopById = new Map(stopsInsideRadius.map((s) => [String(s._id), s]));
    const destReachRadiusMeters = Math.max(searchRadius, 4000);

    // 2. Match directional routes that travel toward the selected destination
    const routeEntries = allRoutes
      .map((route) => {
        const orderedStops = [...(route.stops || [])]
          .filter((item) => Boolean(getStopObj(item)))
          .sort((a, b) => (a.sequenceOrder || 0) - (b.sequenceOrder || 0));

        const validDirection = doesRouteMatchDestinationAndDirection(
          route,
          orderedStops,
          pLat,
          pLon,
          dLat,
          dLon,
          destinationName,
          destReachRadiusMeters
        );
        if (!validDirection) return null;

        const routeNumberStr = String(route.routeNumber || '').trim();
        const routeStopIdSet = new Set(
          orderedStops.map((item) => String(getStopObj(item)._id))
        );

        const matchingNearbyStops =
          nearbyStopById.size === 0
            ? []
            : orderedStops
                .map((item) => {
                  const stopObj = getStopObj(item);
                  if (!stopObj) return null;
                  const stopIdStr = String(stopObj._id);
                  if (!nearbyStopById.has(stopIdStr) || !routeStopIdSet.has(stopIdStr)) return null;

                  const passingList = Array.isArray(stopObj.routesPassing)
                    ? stopObj.routesPassing.map((r) => String(r).trim())
                    : null;
                  if (
                    passingList &&
                    passingList.length > 0 &&
                    routeNumberStr &&
                    !passingList.includes(routeNumberStr)
                  ) {
                    return null;
                  }

                  const sc = getStopCoords(stopObj);
                  if (!sc) return null;
                  const dist = Math.round(haversineMeters(pLat, pLon, sc.lat, sc.lon));
                  if (dist > searchRadius) return null;

                  return {
                    ...stopObj,
                    distanceFromUserMeters: dist,
                    sequenceOrder: item.sequenceOrder,
                    matchedRouteId: String(route._id),
                    matchedRouteNumber: routeNumberStr,
                    matchedRouteDirection: route.direction || '',
                  };
                })
                .filter(Boolean);

        return {
          route,
          orderedStops,
          matchingNearbyStops,
        };
      })
      .filter(Boolean);

    if (routeEntries.length === 0) {
      return res.status(200).json({ success: true, buses: [], stops: [] });
    }

    // 3. Deduplicate nearby stops belonging to the matching directional route(s)
    const validStopsMap = new Map();
    routeEntries.forEach(({ matchingNearbyStops }) => {
      matchingNearbyStops.forEach((stop) => {
        const key = String(stop._id);
        if (!validStopsMap.has(key)) {
          validStopsMap.set(key, stop);
        }
      });
    });
    const stopsList = Array.from(validStopsMap.values()).sort(
      (a, b) => a.distanceFromUserMeters - b.distanceFromUserMeters
    );

    const routeById = new Map();
    routeEntries.forEach((entry) => {
      routeById.set(String(entry.route._id), entry);
    });

    // 4. Filter active buses whose routeId points to a matching directional route and haven't passed the relevant stop
    const filteredBuses = activeBuses.filter((bus) => {
      const busCoords = bus?.currentLocation?.coordinates;
      if (!Array.isArray(busCoords) || busCoords.length < 2) return false;
      const bLon = Number(busCoords[0]);
      const bLat = Number(busCoords[1]);
      if (!Number.isFinite(bLat) || !Number.isFinite(bLon) || (bLat === 0 && bLon === 0)) {
        return false;
      }

      if (!bus.routeId) return false;
      const entry = routeById.get(String(bus.routeId));
      if (!entry) return false;

      const relevantStop = entry.matchingNearbyStops[0] || null;
      if (
        hasBusPassedRelevantStop(bus, entry.route, entry.orderedStops, relevantStop, pLat, pLon, dLat, dLon)
      ) {
        return false;
      }

      return true;
    });

    res.status(200).json({
      success: true,
      buses: filteredBuses,
      stops: stopsList,
    });
  } catch (error) {
    console.error('[Transit Filter Error]', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ==========================================
// REAL-TIME FLEET GPS TELEMETRY ENDPOINT (Live Updates & Auto-Insertion)
// ==========================================

app.post('/api/bus-location', async (req, res) => {
  try {
    const { deviceId, busNumber, lat, lon, speed, ipAddress, timestamp, routeId, heading } = req.body;
    const currentIp = ipAddress || '';
    const targetDeviceId = deviceId || 'ESP32_GPS_001';
    const currentBusNumber = busNumber || '262';

    if (!lat || !lon || !currentIp) {
      return res.status(400).json({ status: 'error', message: 'Missing latitude, longitude, or IP address' });
    }

    const parsedLat = parseFloat(lat);
    const parsedLon = parseFloat(lon);
    const parsedSpeed = speed !== undefined ? parseFloat(speed) : 0.0;
    const packetTime = timestamp ? new Date(timestamp) : new Date();

    let targetBus = await Bus.findOne({ ipAddress: currentIp });
    if (!targetBus) {
      targetBus = await Bus.findOne({ gpsDeviceId: targetDeviceId });
    }

    if (!targetBus) {
      console.log(`[NEW IP DETECTED] IP: ${currentIp} not found. Creating a new row...`);

      targetBus = new Bus({
        busNumber: currentBusNumber,
        gpsDeviceId: targetDeviceId,
        ipAddress: currentIp,
        routeId: routeId || null,
        currentLocation: {
          type: 'Point',
          coordinates: [parsedLon, parsedLat],
        },
        speed: parsedSpeed,
        heading: heading !== undefined ? parseFloat(heading) : 0,
        status: 'active',
        lastUpdated: packetTime,
      });

      const savedNewBus = await targetBus.save();
      emitBusLocationUpdatedEvent(savedNewBus);
      console.log(`[NEW ROW CREATED] Bus: ${savedNewBus.busNumber} | IP: ${currentIp}`);
      return res.status(201).json({ status: 'success', message: 'New bus row created successfully', bus: savedNewBus });
    }

    targetBus.busNumber = currentBusNumber;
    targetBus.ipAddress = currentIp;
    if (routeId) {
      targetBus.routeId = routeId;
    }
    if (heading !== undefined && Number.isFinite(parseFloat(heading))) {
      targetBus.heading = parseFloat(heading);
    }
    targetBus.currentLocation = {
      type: 'Point',
      coordinates: [parsedLon, parsedLat],
    };
    targetBus.speed = parsedSpeed;
    targetBus.status = 'active';
    targetBus.lastUpdated = packetTime;

    const updatedBus = await targetBus.save();
    emitBusLocationUpdatedEvent(updatedBus);

    console.log(
      `[IP MATCHED & UPDATED] Bus: ${updatedBus.busNumber} | IP: ${currentIp} | Lat: ${parsedLat} | Lon: ${parsedLon} | Speed: ${parsedSpeed} km/h`
    );
    return res.status(200).json({ status: 'success', message: 'Existing row updated successfully', bus: updatedBus });
  } catch (error) {
    console.error('[GPS Error]', error);
    return res.status(500).json({ status: 'error', message: error.message });
  }
});

app.get('/api/bus-location', async (req, res) => {
  try {
    const buses = await Bus.find({});
    res.status(200).json({ success: true, buses });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// PREDICTIVE AI PUSH NOTIFICATION ENDPOINTS (STRICTLY READ-ONLY DB ACCESS)
// ==========================================

app.post('/api/notifications/welcome', async (req, res) => {
  try {
    const { clerkId = '', fallbackName = '', language = 'en' } = req.body || {};
    const targetLang = normalizeLanguage(language);
    const userIdentity = await getUserDisplayNameReadOnly(User, clerkId, fallbackName);
    const notification = await generateStructuredNotification('welcome', userIdentity, targetLang);

    emitPredictiveNotificationEvent({
      clerkId: String(clerkId || ''),
      kind: 'welcome',
      language: targetLang,
      notification,
    });

    return res.status(200).json({
      success: true,
      shouldNotify: true,
      language: targetLang,
      user: userIdentity,
      notification,
    });
  } catch (error) {
    console.error('[Welcome Notification Error]', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/notifications/destination-stops', async (req, res) => {
  try {
    const {
      clerkId = '',
      pickupLat,
      pickupLon,
      userLat,
      userLon,
      destinationLat,
      destinationLon,
      destinationName,
      destination,
      radiusMeters = 1000,
      language = 'en',
    } = req.body || {};

    const targetLang = normalizeLanguage(language);
    const stopsData = await getDestinationStopsReadOnly(
      { BusStop, Route },
      {
        pickupLat: pickupLat ?? userLat,
        pickupLon: pickupLon ?? userLon,
        destinationLat,
        destinationLon,
        destinationName: destinationName || destination || '',
        radiusMeters,
      }
    );

    const notification = await generateStructuredNotification(
      'destination_stops',
      stopsData,
      targetLang
    );

    emitPredictiveNotificationEvent({
      clerkId: String(clerkId || ''),
      kind: 'destination_stops',
      language: targetLang,
      notification,
      stops: stopsData.availableStops,
    });

    return res.status(200).json({
      success: true,
      shouldNotify: true,
      language: targetLang,
      notification,
      stops: stopsData.availableStops,
      matchingRoutes: stopsData.matchingRoutes,
      nearbyStopsCount: stopsData.nearbyStopsCount,
      totalRouteStopsCount: stopsData.totalRouteStopsCount,
    });
  } catch (error) {
    console.error('[Destination Stops Notification Error]', error);
    const statusCode = /required/i.test(error.message) ? 400 : 500;
    return res.status(statusCode).json({ success: false, error: error.message });
  }
});

app.post('/api/notifications/stop-arrivals', async (req, res) => {
  try {
    const {
      clerkId = '',
      stopId = '',
      stopName = '',
      stopLat,
      stopLon,
      pickupLat,
      pickupLon,
      userLat,
      userLon,
      destinationLat,
      destinationLon,
      destinationName,
      destination,
      timeZone,
      language = 'en',
      previousSnapshot = null,
      cooldownMs = DEFAULT_STOP_UPDATE_COOLDOWN_MS,
      force = false,
    } = req.body || {};

    const targetLang = normalizeLanguage(language);
    const nowMs = Date.now();
    const predictionData = await getApproachingBusesForStopReadOnly(
      { BusStop, Route, Bus },
      {
        stopId,
        stopName,
        stopLat,
        stopLon,
        pickupLat: pickupLat ?? userLat,
        pickupLon: pickupLon ?? userLon,
        destinationLat,
        destinationLon,
        destinationName: destinationName || destination || '',
        timeZone,
        nowMs,
      }
    );

    const resolvedStopKey = predictionData.stop.stopId || predictionData.stop.name;
    const changeEval = force
      ? { shouldNotify: true, reason: 'forced' }
      : evaluateStopArrivalChange(
          previousSnapshot,
          resolvedStopKey,
          predictionData.approachingBuses,
          nowMs,
          Number(cooldownMs) || DEFAULT_STOP_UPDATE_COOLDOWN_MS
        );

    if (!changeEval.shouldNotify) {
      return res.status(200).json({
        success: true,
        shouldNotify: false,
        reason: changeEval.reason,
        language: targetLang,
        stop: predictionData.stop,
        approachingBuses: predictionData.approachingBuses,
        totalApproachingCount: predictionData.totalApproachingCount,
      });
    }

    const kind = predictionData.approachingBuses.length > 0 ? 'stop_arrivals' : 'no_buses';
    const notification = await generateStructuredNotification(kind, predictionData, targetLang);
    const snapshot = buildArrivalSnapshot(
      resolvedStopKey,
      predictionData.approachingBuses,
      nowMs
    );

    emitPredictiveNotificationEvent({
      clerkId: String(clerkId || ''),
      kind,
      language: targetLang,
      stopId: resolvedStopKey,
      notification,
      approachingBuses: predictionData.approachingBuses,
    });

    return res.status(200).json({
      success: true,
      shouldNotify: true,
      reason: changeEval.reason,
      language: targetLang,
      notification,
      stop: predictionData.stop,
      approachingBuses: predictionData.approachingBuses,
      totalApproachingCount: predictionData.totalApproachingCount,
      snapshot,
    });
  } catch (error) {
    console.error('[Stop Arrivals Notification Error]', error);
    const statusCode = /could not be resolved/i.test(error.message) ? 400 : 500;
    return res.status(statusCode).json({ success: false, error: error.message });
  }
});

app.post('/api/notifications/bus-activity', async (req, res) => {
  try {
    const {
      clerkId = '',
      busId = '',
      gpsDeviceId = '',
      busNumber = '',
      stopId = '',
      stopName = '',
      stopLat,
      stopLon,
      pickupLat,
      pickupLon,
      userLat,
      userLon,
      destinationLat,
      destinationLon,
      destinationName,
      destination,
      timeZone,
      language = 'en',
    } = req.body || {};

    const targetLang = normalizeLanguage(language);
    const activityData = await getBusActivityReadOnly(
      { Bus, Route, BusStop },
      {
        busId,
        gpsDeviceId,
        busNumber,
        stopId,
        stopName,
        stopLat,
        stopLon,
        pickupLat: pickupLat ?? userLat,
        pickupLon: pickupLon ?? userLon,
        destinationLat,
        destinationLon,
        destinationName: destinationName || destination || '',
        timeZone,
        nowMs: Date.now(),
      }
    );

    const notification = await generateStructuredNotification(
      'bus_activity',
      activityData,
      targetLang
    );

    emitPredictiveNotificationEvent({
      clerkId: String(clerkId || ''),
      kind: 'bus_activity',
      language: targetLang,
      busId: activityData.busId,
      notification,
      busActivity: activityData,
    });

    return res.status(200).json({
      success: true,
      shouldNotify: true,
      language: targetLang,
      notification,
      busActivity: activityData,
    });
  } catch (error) {
    console.error('[Bus Activity Notification Error]', error);
    const statusCode = /could not be found/i.test(error.message) ? 404 : 500;
    return res.status(statusCode).json({ success: false, error: error.message });
  }
});

app.get('/api/notifications/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  const filterClerkId = String(req.query.clerkId || '').trim();
  const watchStopId = String(req.query.stopId || '').trim();
  const watchStopLat = req.query.stopLat;
  const watchStopLon = req.query.stopLon;
  const watchTimeZone = String(req.query.timeZone || '').trim();
  const watchLanguage = normalizeLanguage(req.query.language || 'en');
  let streamSnapshot = null;

  const writeSseEvent = (eventName, data) => {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  writeSseEvent('connected', {
    status: 'listening',
    timestamp: new Date().toISOString(),
  });

  const onPredictiveNotification = (payload) => {
    if (filterClerkId && payload.clerkId && payload.clerkId !== filterClerkId) return;
    if (watchStopId && payload.stopId && payload.stopId !== watchStopId) return;
    writeSseEvent('predictive-notification', payload);
  };

  const onBusLocationUpdated = async (busEvent) => {
    writeSseEvent('bus-location-updated', busEvent);

    if (!watchStopId && (!watchStopLat || !watchStopLon)) return;
    try {
      const nowMs = Date.now();
      const predictionData = await getApproachingBusesForStopReadOnly(
        { BusStop, Route, Bus },
        {
          stopId: watchStopId,
          stopLat: watchStopLat,
          stopLon: watchStopLon,
          timeZone: watchTimeZone || undefined,
          nowMs,
        }
      );
      const stopKey = predictionData.stop.stopId || predictionData.stop.name;
      const evalResult = evaluateStopArrivalChange(
        streamSnapshot,
        stopKey,
        predictionData.approachingBuses,
        nowMs,
        DEFAULT_STOP_UPDATE_COOLDOWN_MS
      );
      if (evalResult.shouldNotify) {
        const kind = predictionData.approachingBuses.length > 0 ? 'stop_arrivals' : 'no_buses';
        const notification = await generateStructuredNotification(
          kind,
          predictionData,
          watchLanguage
        );
        streamSnapshot = buildArrivalSnapshot(stopKey, predictionData.approachingBuses, nowMs);
        writeSseEvent('predictive-notification', {
          clerkId: filterClerkId,
          kind,
          language: watchLanguage,
          stopId: stopKey,
          reason: evalResult.reason,
          notification,
          approachingBuses: predictionData.approachingBuses,
        });
      }
    } catch (err) {
      console.warn('[SSE Stop Arrival Push Error]', err?.message || err);
    }
  };

  notificationEmitter.on('predictive-notification', onPredictiveNotification);
  notificationEmitter.on('bus-location-updated', onBusLocationUpdated);

  const keepAliveTimer = setInterval(() => {
    res.write(': ping\n\n');
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAliveTimer);
    notificationEmitter.off('predictive-notification', onPredictiveNotification);
    notificationEmitter.off('bus-location-updated', onBusLocationUpdated);
    res.end();
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`YatraGo Fleet Server active on ${SERVER_BASE_URL}`);
});