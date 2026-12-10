// services/transitReadOnlyService.js
// STRICTLY READ-ONLY MongoDB query helpers and deterministic transit arrival calculations.
// Never insert, update, modify, or delete any MongoDB documents in this module.

const mongoose = require('mongoose');

const DEFAULT_TIME_ZONE = 'Asia/Colombo';
const URBAN_FALLBACK_SPEED_KMH = 20;

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function normalizeQuery(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getStopCoords(stop) {
  const coords = stop?.location?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const lon = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  if (lat === 0 && lon === 0) return null;
  return { lat, lon };
}

function getStopObj(stopItem) {
  if (!stopItem?.stopRef || typeof stopItem.stopRef !== 'object') return null;
  if (!stopItem.stopRef._id) return null;
  return stopItem.stopRef;
}

function findNearestStopIndexInSequence(orderedStops, lat, lon) {
  let bestIdx = -1;
  let bestDist = Infinity;

  orderedStops.forEach((item, idx) => {
    const stopObj = getStopObj(item);
    const sc = getStopCoords(stopObj);
    if (!sc) return;
    const d = haversineMeters(lat, lon, sc.lat, sc.lon);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = idx;
    }
  });

  return bestIdx;
}

function findNearestGeometryIndex(geomCoords, lat, lon) {
  let bestIdx = -1;
  let bestDist = Infinity;

  geomCoords.forEach((pair, idx) => {
    if (!Array.isArray(pair) || pair.length < 2) return;
    const gLon = Number(pair[0]);
    const gLat = Number(pair[1]);
    if (!Number.isFinite(gLat) || !Number.isFinite(gLon)) return;
    const d = haversineMeters(lat, lon, gLat, gLon);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = idx;
    }
  });

  return bestIdx;
}

function getRouteDestinationText(route) {
  return route?.destination || route?.destinationName || '';
}

function getRouteOriginText(route) {
  return route?.origin || route?.originName || '';
}

function getRouteTitleText(route) {
  return route?.routeName || route?.name || '';
}

function extractTokens(text) {
  const stopWords = new Set([
    'sri',
    'lanka',
    'road',
    'rd',
    'street',
    'st',
    'junction',
    'bus',
    'stop',
    'stand',
    'corridor',
    'western',
    'province',
    'near',
    'opposite',
    'to',
  ]);
  return normalizeQuery(text)
    .split(' ')
    .filter((tok) => tok.length >= 3 && !stopWords.has(tok));
}

function doesRouteMatchDestinationAndDirection(
  route,
  orderedStops,
  pLat,
  pLon,
  dLat,
  dLon,
  destinationName,
  destReachRadiusMeters
) {
  const normDest = normalizeQuery(destinationName);
  const routeOriginNorm = normalizeQuery(getRouteOriginText(route));
  const routeDestNorm = normalizeQuery(getRouteDestinationText(route));
  const routeNameNorm = normalizeQuery(getRouteTitleText(route));
  const destTokens = extractTokens(destinationName);

  const destExplicitlyMatchesOrigin =
    Boolean(normDest) &&
    routeOriginNorm &&
    (routeOriginNorm.includes(normDest) ||
      (destTokens.length > 0 && destTokens.every((tok) => routeOriginNorm.includes(tok))));

  const nameMatchesDest =
    Boolean(normDest) &&
    (routeDestNorm.includes(normDest) ||
      (routeDestNorm && routeDestNorm.length >= 3 && normDest.includes(routeDestNorm)) ||
      routeNameNorm.includes(normDest) ||
      (destTokens.length > 0 &&
        destTokens.some((tok) => routeDestNorm.includes(tok) || routeNameNorm.includes(tok))));

  const hasDestCoords = Number.isFinite(dLat) && Number.isFinite(dLon);

  if (orderedStops.length >= 2) {
    const pickupSeqIdx = findNearestStopIndexInSequence(orderedStops, pLat, pLon);

    let destSeqIdx = -1;
    if (hasDestCoords) {
      let bestDestDist = Infinity;
      orderedStops.forEach((item, idx) => {
        const stopObj = getStopObj(item);
        const sc = getStopCoords(stopObj);
        if (!sc) return;
        const d = haversineMeters(dLat, dLon, sc.lat, sc.lon);
        if (d <= destReachRadiusMeters && d < bestDestDist) {
          bestDestDist = d;
          destSeqIdx = idx;
        }
      });
    }

    if (destSeqIdx === -1 && normDest) {
      for (let i = orderedStops.length - 1; i >= 0; i--) {
        const stopObj = getStopObj(orderedStops[i]);
        const stopNameNorm = normalizeQuery(stopObj?.name);
        if (!stopNameNorm) continue;
        if (
          stopNameNorm.includes(normDest) ||
          destTokens.some((tok) => stopNameNorm.includes(tok))
        ) {
          destSeqIdx = i;
          break;
        }
      }
    }

    if (pickupSeqIdx !== -1 && destSeqIdx !== -1) {
      return pickupSeqIdx < destSeqIdx;
    }

    if (destSeqIdx !== -1 && pickupSeqIdx === -1 && nameMatchesDest && !destExplicitlyMatchesOrigin) {
      return true;
    }
  }

  const geomCoords = route?.geometry?.coordinates;
  if (Array.isArray(geomCoords) && geomCoords.length >= 2 && hasDestCoords) {
    const pickupGeomIdx = findNearestGeometryIndex(geomCoords, pLat, pLon);
    const destGeomIdx = findNearestGeometryIndex(geomCoords, dLat, dLon);
    const lastPair = geomCoords[geomCoords.length - 1];
    const firstPair = geomCoords[0];

    const endDistToDest =
      Array.isArray(lastPair) && lastPair.length >= 2
        ? haversineMeters(Number(lastPair[1]), Number(lastPair[0]), dLat, dLon)
        : Infinity;
    const startDistToDest =
      Array.isArray(firstPair) && firstPair.length >= 2
        ? haversineMeters(Number(firstPair[1]), Number(firstPair[0]), dLat, dLon)
        : Infinity;

    if (pickupGeomIdx !== -1 && destGeomIdx !== -1 && pickupGeomIdx < destGeomIdx) {
      return nameMatchesDest || endDistToDest <= destReachRadiusMeters * 2;
    }

    if (endDistToDest <= destReachRadiusMeters * 1.5 && endDistToDest < startDistToDest) {
      return true;
    }
  }

  return Boolean(nameMatchesDest && !destExplicitlyMatchesOrigin);
}

function hasBusPassedRelevantStop(bus, route, orderedStops, relevantStop, pLat, pLon, dLat, dLon) {
  const busCoords = bus?.currentLocation?.coordinates;
  if (!Array.isArray(busCoords) || busCoords.length < 2) return false;
  const bLon = Number(busCoords[0]);
  const bLat = Number(busCoords[1]);
  if (!Number.isFinite(bLat) || !Number.isFinite(bLon)) return false;

  const stopCoords = relevantStop ? getStopCoords(relevantStop) : null;

  if (relevantStop && stopCoords && orderedStops.length > 1) {
    const targetStopId = relevantStop._id ? String(relevantStop._id) : null;
    const targetSeqIdx = targetStopId
      ? orderedStops.findIndex(
          (item) => String(getStopObj(item)?._id || item?.stopRef) === targetStopId
        )
      : findNearestStopIndexInSequence(orderedStops, stopCoords.lat, stopCoords.lon);

    if (targetSeqIdx !== -1) {
      const nearestBusStopIdx = findNearestStopIndexInSequence(orderedStops, bLat, bLon);
      const distBusToTargetStop = haversineMeters(bLat, bLon, stopCoords.lat, stopCoords.lon);
      const distUserToTargetStop =
        Number.isFinite(pLat) && Number.isFinite(pLon)
          ? haversineMeters(pLat, pLon, stopCoords.lat, stopCoords.lon)
          : 0;

      if (
        nearestBusStopIdx > targetSeqIdx &&
        distBusToTargetStop > Math.max(120, distUserToTargetStop + 80)
      ) {
        return true;
      }
    }
  }

  const geomCoords = route?.geometry?.coordinates;
  if (Array.isArray(geomCoords) && geomCoords.length >= 2) {
    const refPoint =
      stopCoords || (Number.isFinite(pLat) && Number.isFinite(pLon) ? { lat: pLat, lon: pLon } : null);
    if (refPoint) {
      const busGeomIdx = findNearestGeometryIndex(geomCoords, bLat, bLon);
      const refGeomIdx = findNearestGeometryIndex(geomCoords, refPoint.lat, refPoint.lon);
      const distBusToRef = haversineMeters(bLat, bLon, refPoint.lat, refPoint.lon);

      if (busGeomIdx !== -1 && refGeomIdx !== -1 && busGeomIdx > refGeomIdx && distBusToRef > 150) {
        return true;
      }
    }
  }

  if (
    Number.isFinite(dLat) &&
    Number.isFinite(dLon) &&
    Number.isFinite(pLat) &&
    Number.isFinite(pLon)
  ) {
    const distBusToDest = haversineMeters(bLat, bLon, dLat, dLon);
    const distOriginToDest = haversineMeters(pLat, pLon, dLat, dLon);
    const distBusToOrigin = haversineMeters(bLat, bLon, pLat, pLon);
    const dotProduct = (dLat - pLat) * (bLat - dLat) + (dLon - pLon) * (bLon - dLon);

    if (
      dotProduct > 0 &&
      distBusToDest > 150 &&
      distOriginToDest > 250 &&
      distBusToOrigin > distOriginToDest + 150
    ) {
      return true;
    }
  }

  return false;
}

function formatDistanceText(distanceMeters) {
  if (distanceMeters < 1000) {
    return `${Math.round(distanceMeters)} m`;
  }
  return `${(distanceMeters / 1000).toFixed(1)} km`;
}

function formatClockTime(dateObj, timeZone = DEFAULT_TIME_ZONE) {
  const safeZone = typeof timeZone === 'string' && timeZone.trim() ? timeZone.trim() : DEFAULT_TIME_ZONE;
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: safeZone,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(dateObj);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: DEFAULT_TIME_ZONE,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(dateObj);
  }
}

function computeDistanceAlongRouteOrDirect(busLat, busLon, stopLat, stopLon, route) {
  const directMeters = haversineMeters(busLat, busLon, stopLat, stopLon);
  const geomCoords = route?.geometry?.coordinates;

  if (!Array.isArray(geomCoords) || geomCoords.length < 2) {
    return directMeters;
  }

  const busIdx = findNearestGeometryIndex(geomCoords, busLat, busLon);
  const stopIdx = findNearestGeometryIndex(geomCoords, stopLat, stopLon);

  if (busIdx === -1 || stopIdx === -1 || busIdx >= stopIdx) {
    return directMeters;
  }

  let polylineMeters = 0;
  for (let i = busIdx; i < stopIdx; i++) {
    const p1 = geomCoords[i];
    const p2 = geomCoords[i + 1];
    if (!Array.isArray(p1) || !Array.isArray(p2) || p1.length < 2 || p2.length < 2) continue;
    polylineMeters += haversineMeters(Number(p1[1]), Number(p1[0]), Number(p2[1]), Number(p2[0]));
  }

  return Math.max(directMeters, polylineMeters);
}

function computeDeterministicArrival({
  bus,
  route,
  stopLat,
  stopLon,
  nowMs = Date.now(),
  timeZone = DEFAULT_TIME_ZONE,
}) {
  const coords = bus?.currentLocation?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const bLon = Number(coords[0]);
  const bLat = Number(coords[1]);
  if (!Number.isFinite(bLat) || !Number.isFinite(bLon) || (bLat === 0 && bLon === 0)) {
    return null;
  }

  const rawMeters = computeDistanceAlongRouteOrDirect(bLat, bLon, stopLat, stopLon, route);
  const distanceMeters = Math.max(0, Math.round(rawMeters));
  const distanceKm = Number((distanceMeters / 1000).toFixed(2));
  const distanceText = formatDistanceText(distanceMeters);

  const rawSpeed = Number(bus.speed);
  const reportedSpeedKmh = Number.isFinite(rawSpeed) && rawSpeed >= 0 ? Math.round(rawSpeed) : 0;
  const hasLiveMovingSpeed = Number.isFinite(rawSpeed) && rawSpeed >= 5;
  const calculationSpeedKmh = hasLiveMovingSpeed
    ? Math.min(rawSpeed, 110)
    : URBAN_FALLBACK_SPEED_KMH;

  const etaMinutes =
    distanceMeters <= 60
      ? 1
      : Math.max(1, Math.round((distanceMeters / 1000 / calculationSpeedKmh) * 60));

  const arrivalDate = new Date(nowMs + etaMinutes * 60 * 1000);
  const predictedArrivalTime = formatClockTime(arrivalDate, timeZone);

  return {
    busId: String(bus._id || bus.gpsDeviceId || bus.busNumber),
    busNumber: String(bus.busNumber || 'Bus'),
    gpsDeviceId: String(bus.gpsDeviceId || ''),
    routeId: route?._id ? String(route._id) : bus.routeId ? String(bus.routeId) : null,
    routeNumber: String(route?.routeNumber || bus.busNumber || ''),
    routeName: String(getRouteTitleText(route) || ''),
    distanceMeters,
    distanceKm,
    distanceText,
    speedKmh: reportedSpeedKmh,
    effectiveSpeedKmh: Math.round(calculationSpeedKmh),
    speedSource: hasLiveMovingSpeed ? 'live_gps' : 'urban_fallback',
    etaMinutes,
    predictedArrivalTime,
    predictedArrivalIso: arrivalDate.toISOString(),
    lastUpdated: bus.lastUpdated ? new Date(bus.lastUpdated).toISOString() : null,
  };
}

function routeMatchesPassingList(routeNumberStr, passingList) {
  if (!routeNumberStr || !Array.isArray(passingList) || passingList.length === 0) return false;
  const target = routeNumberStr.toLowerCase();
  return passingList.some((entry) => {
    const norm = String(entry || '').toLowerCase().trim();
    if (!norm) return false;
    return norm === target || norm.includes(`route ${target}`) || norm.split(/\s+/).includes(target);
  });
}

async function getUserDisplayNameReadOnly(User, clerkId, fallbackName = '') {
  let resolvedName = '';

  if (clerkId && User) {
    const userDoc = await User.findOne({ clerkId }).select('fullName email').lean();
    if (userDoc?.fullName && String(userDoc.fullName).trim()) {
      resolvedName = String(userDoc.fullName).trim();
    } else if (userDoc?.email && userDoc.email !== 'pending@yatrago.com') {
      resolvedName = String(userDoc.email).split('@')[0];
    }
  }

  if (!resolvedName && fallbackName && String(fallbackName).trim()) {
    resolvedName = String(fallbackName).trim();
  }

  const firstName = resolvedName ? resolvedName.split(/\s+/)[0] : 'Commuter';
  return {
    fullName: resolvedName || 'Commuter',
    firstName,
  };
}

async function getDestinationStopsReadOnly(
  { BusStop, Route },
  {
    pickupLat,
    pickupLon,
    destinationLat,
    destinationLon,
    destinationName = '',
    radiusMeters = 1000,
  }
) {
  const pLat = parseFloat(pickupLat);
  const pLon = parseFloat(pickupLon);
  const dLat = parseFloat(destinationLat);
  const dLon = parseFloat(destinationLon);
  const searchRadius = Number.isFinite(parseFloat(radiusMeters)) ? parseFloat(radiusMeters) : 1000;

  if (!Number.isFinite(pLat) || !Number.isFinite(pLon)) {
    throw new Error('Valid pickup/user coordinates are required.');
  }

  const hasDestCoords = Number.isFinite(dLat) && Number.isFinite(dLon);
  if (!hasDestCoords && !normalizeQuery(destinationName)) {
    throw new Error('Destination coordinates or name is required.');
  }

  const [allStops, allRoutes] = await Promise.all([
    BusStop.find({}).lean(),
    Route.find({}).populate('stops.stopRef').lean(),
  ]);

  const stopsInsideRadius = allStops
    .map((stop) => {
      const sc = getStopCoords(stop);
      if (!sc) return null;
      const dist = haversineMeters(pLat, pLon, sc.lat, sc.lon);
      if (dist > searchRadius) return null;
      return { ...stop, distanceFromUserMeters: Math.round(dist) };
    })
    .filter(Boolean);

  const nearbyStopById = new Map(stopsInsideRadius.map((s) => [String(s._id), s]));
  const destReachRadiusMeters = Math.max(searchRadius, 4000);

  const matchingRoutes = [];
  const nearbyStopsMap = new Map();
  const routeStopsMap = new Map();

  for (const route of allRoutes) {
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

    if (!validDirection) continue;

    const routeNumberStr = String(route.routeNumber || '').trim();
    matchingRoutes.push({
      routeId: String(route._id),
      routeNumber: routeNumberStr,
      routeName: getRouteTitleText(route),
      direction: route.direction || '',
    });

    for (const item of orderedStops) {
      const stopObj = getStopObj(item);
      const sc = getStopCoords(stopObj);
      if (!stopObj || !sc) continue;

      const passingList = Array.isArray(stopObj.routesPassing)
        ? stopObj.routesPassing.map((r) => String(r).trim())
        : null;
      if (
        passingList &&
        passingList.length > 0 &&
        routeNumberStr &&
        !routeMatchesPassingList(routeNumberStr, passingList)
      ) {
        continue;
      }

      const stopIdStr = String(stopObj._id);
      const dist = Math.round(haversineMeters(pLat, pLon, sc.lat, sc.lon));
      const stopSummary = {
        stopId: stopIdStr,
        name: stopObj.name,
        distanceFromUserMeters: dist,
        distanceText: formatDistanceText(dist),
        routeNumber: routeNumberStr,
        withinRadius: nearbyStopById.has(stopIdStr) && dist <= searchRadius,
      };

      if (!routeStopsMap.has(stopIdStr)) {
        routeStopsMap.set(stopIdStr, stopSummary);
      }
      if (stopSummary.withinRadius && !nearbyStopsMap.has(stopIdStr)) {
        nearbyStopsMap.set(stopIdStr, stopSummary);
      }
    }
  }

  const nearbyStops = Array.from(nearbyStopsMap.values()).sort(
    (a, b) => a.distanceFromUserMeters - b.distanceFromUserMeters
  );
  const allRouteStops = Array.from(routeStopsMap.values()).sort(
    (a, b) => a.distanceFromUserMeters - b.distanceFromUserMeters
  );

  return {
    destinationName: String(destinationName || 'selected destination'),
    radiusMeters: searchRadius,
    matchingRoutes,
    availableStops: nearbyStops.length > 0 ? nearbyStops : allRouteStops.slice(0, 5),
    nearbyStopsCount: nearbyStops.length,
    totalRouteStopsCount: allRouteStops.length,
  };
}

async function getApproachingBusesForStopReadOnly(
  { BusStop, Route, Bus },
  {
    stopId = '',
    stopName = '',
    stopLat,
    stopLon,
    pickupLat,
    pickupLon,
    destinationLat,
    destinationLon,
    destinationName = '',
    timeZone = DEFAULT_TIME_ZONE,
    nowMs = Date.now(),
  }
) {
  const sLat = parseFloat(stopLat);
  const sLon = parseFloat(stopLon);
  const pLat = parseFloat(pickupLat);
  const pLon = parseFloat(pickupLon);
  const dLat = parseFloat(destinationLat);
  const dLon = parseFloat(destinationLon);

  const [allStops, allRoutes, activeBuses] = await Promise.all([
    BusStop.find({}).lean(),
    Route.find({}).populate('stops.stopRef').lean(),
    Bus.find({ status: 'active' }).lean(),
  ]);

  let targetStop = null;
  if (stopId) {
    const idStr = String(stopId).trim();
    if (mongoose.Types.ObjectId.isValid(idStr)) {
      targetStop = allStops.find((s) => String(s._id) === idStr) || null;
    }
    if (!targetStop) {
      targetStop = allStops.find((s) => String(s.stopId) === idStr) || null;
    }
  }

  if (!targetStop && Number.isFinite(sLat) && Number.isFinite(sLon)) {
    let bestDist = 150;
    for (const stop of allStops) {
      const sc = getStopCoords(stop);
      if (!sc) continue;
      const d = haversineMeters(sLat, sLon, sc.lat, sc.lon);
      if (d < bestDist) {
        bestDist = d;
        targetStop = stop;
      }
    }
  }

  if (!targetStop && stopName) {
    const normTargetName = normalizeQuery(stopName);
    targetStop = allStops.find((s) => normalizeQuery(s.name) === normTargetName) || null;
  }

  const resolvedCoords = targetStop
    ? getStopCoords(targetStop)
    : Number.isFinite(sLat) && Number.isFinite(sLon)
    ? { lat: sLat, lon: sLon }
    : null;

  if (!resolvedCoords) {
    throw new Error('Target bus stop coordinates could not be resolved.');
  }

  const resolvedStopName = targetStop?.name || stopName || 'Selected Bus Stop';
  const targetStopObj = targetStop || {
    _id: null,
    name: resolvedStopName,
    routesPassing: [],
    location: { type: 'Point', coordinates: [resolvedCoords.lon, resolvedCoords.lat] },
  };

  // Identify routes serving this target stop
  const stopCandidateRoutes = [];
  for (const route of allRoutes) {
    const orderedStops = [...(route.stops || [])]
      .filter((item) => Boolean(getStopObj(item)))
      .sort((a, b) => (a.sequenceOrder || 0) - (b.sequenceOrder || 0));

    const containsStopById =
      targetStop?._id &&
      orderedStops.some((item) => String(getStopObj(item)?._id) === String(targetStop._id));

    const containsStopByProximity = orderedStops.some((item) => {
      const sc = getStopCoords(getStopObj(item));
      return sc && haversineMeters(resolvedCoords.lat, resolvedCoords.lon, sc.lat, sc.lon) <= 80;
    });

    const containsStopByPassingList = routeMatchesPassingList(
      String(route.routeNumber || ''),
      targetStop?.routesPassing
    );

    if (containsStopById || containsStopByProximity || containsStopByPassingList) {
      stopCandidateRoutes.push({ route, orderedStops });
    }
  }

  // Narrow down to directional routes matching destination when destination is active
  let relevantRoutes = stopCandidateRoutes;
  const hasDestContext =
    Number.isFinite(pLat) &&
    Number.isFinite(pLon) &&
    ((Number.isFinite(dLat) && Number.isFinite(dLon)) || Boolean(normalizeQuery(destinationName)));

  if (hasDestContext && stopCandidateRoutes.length > 0) {
    const directionalMatches = stopCandidateRoutes.filter(({ route, orderedStops }) =>
      doesRouteMatchDestinationAndDirection(
        route,
        orderedStops,
        pLat,
        pLon,
        dLat,
        dLon,
        destinationName,
        4000
      )
    );
    if (directionalMatches.length > 0) {
      relevantRoutes = directionalMatches;
    }
  }

  const routeEntryById = new Map(
    relevantRoutes.map((entry) => [String(entry.route._id), entry])
  );

  const approachingBuses = [];
  for (const bus of activeBuses) {
    if (!bus.routeId) continue;
    const entry = routeEntryById.get(String(bus.routeId));
    if (!entry) continue;

    if (
      hasBusPassedRelevantStop(
        bus,
        entry.route,
        entry.orderedStops,
        targetStopObj,
        pLat,
        pLon,
        dLat,
        dLon
      )
    ) {
      continue;
    }

    const prediction = computeDeterministicArrival({
      bus,
      route: entry.route,
      stopLat: resolvedCoords.lat,
      stopLon: resolvedCoords.lon,
      nowMs,
      timeZone,
    });

    if (prediction) {
      approachingBuses.push(prediction);
    }
  }

  approachingBuses.sort((a, b) => {
    if (a.etaMinutes !== b.etaMinutes) return a.etaMinutes - b.etaMinutes;
    return a.distanceMeters - b.distanceMeters;
  });

  return {
    stop: {
      stopId: targetStop?._id ? String(targetStop._id) : String(stopId || ''),
      name: resolvedStopName,
      lat: resolvedCoords.lat,
      lon: resolvedCoords.lon,
    },
    matchingRoutes: relevantRoutes.map(({ route }) => ({
      routeId: String(route._id),
      routeNumber: String(route.routeNumber || ''),
      routeName: getRouteTitleText(route),
    })),
    approachingBuses: approachingBuses.slice(0, 3),
    totalApproachingCount: approachingBuses.length,
  };
}

async function getBusActivityReadOnly(
  { Bus, Route, BusStop },
  {
    busId = '',
    gpsDeviceId = '',
    busNumber = '',
    stopId = '',
    stopName = '',
    stopLat,
    stopLon,
    pickupLat,
    pickupLon,
    destinationLat,
    destinationLon,
    destinationName = '',
    timeZone = DEFAULT_TIME_ZONE,
    nowMs = Date.now(),
  }
) {
  let bus = null;
  if (busId && mongoose.Types.ObjectId.isValid(String(busId).trim())) {
    bus = await Bus.findById(String(busId).trim()).lean();
  }
  if (!bus && gpsDeviceId) {
    bus = await Bus.findOne({ gpsDeviceId: String(gpsDeviceId).trim() }).lean();
  }
  if (!bus && busNumber) {
    bus = await Bus.findOne({ busNumber: String(busNumber).trim() }).lean();
  }

  if (!bus) {
    throw new Error('Bus record could not be found.');
  }

  let route = null;
  if (bus.routeId && Route) {
    route = await Route.findById(bus.routeId).populate('stops.stopRef').lean();
  }

  const coords = bus?.currentLocation?.coordinates;
  const hasBusCoords =
    Array.isArray(coords) &&
    coords.length >= 2 &&
    Number.isFinite(Number(coords[0])) &&
    Number.isFinite(Number(coords[1])) &&
    !(Number(coords[0]) === 0 && Number(coords[1]) === 0);

  const busLat = hasBusCoords ? Number(coords[1]) : null;
  const busLon = hasBusCoords ? Number(coords[0]) : null;

  let nearestStopName = '';
  let nearestStopDistanceMeters = null;
  if (hasBusCoords && route?.stops?.length) {
    const orderedStops = [...route.stops]
      .filter((item) => Boolean(getStopObj(item)))
      .sort((a, b) => (a.sequenceOrder || 0) - (b.sequenceOrder || 0));
    const nearestIdx = findNearestStopIndexInSequence(orderedStops, busLat, busLon);
    if (nearestIdx !== -1) {
      const nearestStopObj = getStopObj(orderedStops[nearestIdx]);
      const sc = getStopCoords(nearestStopObj);
      if (nearestStopObj && sc) {
        nearestStopName = nearestStopObj.name || '';
        nearestStopDistanceMeters = Math.round(haversineMeters(busLat, busLon, sc.lat, sc.lon));
      }
    }
  } else if (hasBusCoords && BusStop) {
    const allStops = await BusStop.find({}).lean();
    let bestStop = null;
    let bestDist = Infinity;
    for (const s of allStops) {
      const sc = getStopCoords(s);
      if (!sc) continue;
      const d = haversineMeters(busLat, busLon, sc.lat, sc.lon);
      if (d < bestDist) {
        bestDist = d;
        bestStop = s;
      }
    }
    if (bestStop && bestDist <= 1500) {
      nearestStopName = bestStop.name || '';
      nearestStopDistanceMeters = Math.round(bestDist);
    }
  }

  const sLat = parseFloat(stopLat);
  const sLon = parseFloat(stopLon);
  const dLat = parseFloat(destinationLat);
  const dLon = parseFloat(destinationLon);
  const pLat = parseFloat(pickupLat);
  const pLon = parseFloat(pickupLon);

  let target = null;
  if (Number.isFinite(sLat) && Number.isFinite(sLon)) {
    target = { kind: 'selected_stop', name: stopName || 'Selected Bus Stop', lat: sLat, lon: sLon };
  } else if (stopId && BusStop && mongoose.Types.ObjectId.isValid(String(stopId).trim())) {
    const stopDoc = await BusStop.findById(String(stopId).trim()).lean();
    const sc = getStopCoords(stopDoc);
    if (stopDoc && sc) {
      target = { kind: 'selected_stop', name: stopDoc.name || stopName || 'Selected Bus Stop', lat: sc.lat, lon: sc.lon };
    }
  } else if (Number.isFinite(dLat) && Number.isFinite(dLon)) {
    target = { kind: 'destination', name: destinationName || 'Selected Destination', lat: dLat, lon: dLon };
  } else if (Number.isFinite(pLat) && Number.isFinite(pLon)) {
    target = { kind: 'user_location', name: 'Your Location', lat: pLat, lon: pLon };
  }

  let arrivalPrediction = null;
  if (hasBusCoords && target) {
    arrivalPrediction = computeDeterministicArrival({
      bus,
      route,
      stopLat: target.lat,
      stopLon: target.lon,
      nowMs,
      timeZone,
    });
  }

  const rawSpeed = Number(bus.speed);
  const speedKmh = Number.isFinite(rawSpeed) && rawSpeed >= 0 ? Math.round(rawSpeed) : 0;

  return {
    busId: String(bus._id || bus.gpsDeviceId || bus.busNumber),
    busNumber: String(bus.busNumber || 'Bus'),
    gpsDeviceId: String(bus.gpsDeviceId || ''),
    status: String(bus.status || 'active'),
    speedKmh,
    heading: Number.isFinite(Number(bus.heading)) ? Math.round(Number(bus.heading)) : 0,
    coordinates: hasBusCoords ? { lat: busLat, lon: busLon } : null,
    lastUpdated: bus.lastUpdated ? new Date(bus.lastUpdated).toISOString() : null,
    lastUpdatedText: bus.lastUpdated ? formatClockTime(new Date(bus.lastUpdated), timeZone) : null,
    route: route
      ? {
          routeId: String(route._id),
          routeNumber: String(route.routeNumber || ''),
          routeName: getRouteTitleText(route),
          origin: getRouteOriginText(route),
          destination: getRouteDestinationText(route),
          direction: route.direction || '',
        }
      : null,
    nearestStopName,
    nearestStopDistanceText:
      nearestStopDistanceMeters !== null ? formatDistanceText(nearestStopDistanceMeters) : '',
    target: target ? { kind: target.kind, name: target.name } : null,
    prediction: arrivalPrediction,
  };
}

module.exports = {
  DEFAULT_TIME_ZONE,
  haversineMeters,
  normalizeQuery,
  getStopCoords,
  getStopObj,
  doesRouteMatchDestinationAndDirection,
  hasBusPassedRelevantStop,
  computeDeterministicArrival,
  getUserDisplayNameReadOnly,
  getDestinationStopsReadOnly,
  getApproachingBusesForStopReadOnly,
  getBusActivityReadOnly,
};
