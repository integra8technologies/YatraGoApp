// src/utils/predictiveNotifications.ts

export type NotificationLanguage = 'en' | 'si' | 'ta';
export type DeliveryMode = 'notification' | 'voice';

export type PredictiveNotificationType =
  | 'welcome'
  | 'destination_stops'
  | 'stop_arrivals'
  | 'no_buses'
  | 'bus_activity';

export type PredictiveNotificationPriority = 'low' | 'normal' | 'high';

export interface PredictiveNotificationPayload {
  notificationType: PredictiveNotificationType;
  language?: NotificationLanguage;
  speechLocale?: string;
  title: string;
  body: string;
  speechText?: string;
  languagePrompt?: string;
  deliveryPrompt?: string;
  priority: PredictiveNotificationPriority;
  highlights: string[];
  source?: string;
  model?: string;
  generatedAt?: string;
}

export interface ApproachingBusPrediction {
  busId: string;
  busNumber: string;
  gpsDeviceId?: string;
  routeId?: string | null;
  routeNumber: string;
  routeName?: string;
  distanceMeters: number;
  distanceKm: number;
  distanceText: string;
  speedKmh: number;
  effectiveSpeedKmh: number;
  speedSource?: string;
  etaMinutes: number;
  predictedArrivalTime: string;
  predictedArrivalIso: string;
  lastUpdated?: string | null;
}

export interface BusActivityDetails {
  busId: string;
  busNumber: string;
  gpsDeviceId?: string;
  status: string;
  speedKmh: number;
  heading?: number;
  coordinates?: { lat: number; lon: number } | null;
  lastUpdated?: string | null;
  lastUpdatedText?: string | null;
  route?: {
    routeId: string;
    routeNumber: string;
    routeName: string;
    origin: string;
    destination: string;
    direction: string;
  } | null;
  nearestStopName?: string;
  nearestStopDistanceText?: string;
  target?: { kind: string; name: string } | null;
  prediction?: ApproachingBusPrediction | null;
}

export interface StopArrivalSnapshot {
  stopId: string;
  notifiedAtMs: number;
  buses: {
    busId: string;
    busNumber: string;
    etaMinutes: number;
    distanceMeters: number;
    speedKmh: number;
    predictedArrivalTime: string;
  }[];
}

export interface PredictiveBannerData {
  id: string;
  notification: PredictiveNotificationPayload;
  arrivals?: ApproachingBusPrediction[];
  busActivity?: BusActivityDetails;
  stopName?: string;
  receivedAtMs: number;
  deliveryMode?: DeliveryMode;
}

export interface SessionNotificationEntry {
  id: string;
  notificationType: PredictiveNotificationType;
  language: NotificationLanguage;
  deliveryMode: DeliveryMode;
  title: string;
  body: string;
  speechText: string;
  highlights: string[];
  priority: PredictiveNotificationPriority;
  timeLabel: string;
  unread: boolean;
}

export const STOP_ARRIVALS_POLL_INTERVAL_MS = 12000;
export const STOP_ARRIVALS_COOLDOWN_MS = 25000;

export function getClientTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && tz.trim() ? tz : 'Asia/Colombo';
  } catch {
    return 'Asia/Colombo';
  }
}

export function normalizeClientLanguage(lang?: string | null): NotificationLanguage {
  const code = String(lang || 'en').toLowerCase().trim();
  if (code === 'si' || code === 'si-lk' || code === 'sinhala') return 'si';
  if (code === 'ta' || code === 'ta-lk' || code === 'tamil') return 'ta';
  return 'en';
}

export function buildSessionNotificationEntry(
  notification: PredictiveNotificationPayload,
  deliveryMode: DeliveryMode
): SessionNotificationEntry {
  const now = new Date();
  let timeLabel = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  try {
    timeLabel = new Intl.DateTimeFormat('en-US', {
      timeZone: getClientTimeZone(),
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(now);
  } catch {
    // Fallback to default locale formatting
  }

  return {
    id: `session_notif_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    notificationType: notification.notificationType,
    language: normalizeClientLanguage(notification.language),
    deliveryMode,
    title: notification.title,
    body: notification.body,
    speechText: notification.speechText || notification.body,
    highlights: Array.isArray(notification.highlights) ? notification.highlights.slice(0, 3) : [],
    priority: notification.priority || 'normal',
    timeLabel,
    unread: true,
  };
}

export async function fetchWelcomeNotification(
  backendBaseUrl: string,
  params: {
    clerkId: string;
    fallbackName?: string;
    language?: NotificationLanguage;
  }
): Promise<{
  success: boolean;
  language?: NotificationLanguage;
  notification?: PredictiveNotificationPayload;
}> {
  const res = await fetch(`${backendBaseUrl}/api/notifications/welcome`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clerkId: params.clerkId,
      fallbackName: params.fallbackName || '',
      language: normalizeClientLanguage(params.language),
    }),
  });

  if (!res.ok) {
    throw new Error(`Welcome notification request failed (${res.status})`);
  }
  return res.json();
}

export async function fetchDestinationStopsNotification(
  backendBaseUrl: string,
  params: {
    clerkId?: string;
    pickupLat: number;
    pickupLon: number;
    destinationLat: number;
    destinationLon: number;
    destinationName: string;
    radiusMeters: number;
    language?: NotificationLanguage;
  }
): Promise<{
  success: boolean;
  shouldNotify?: boolean;
  language?: NotificationLanguage;
  notification?: PredictiveNotificationPayload;
  stops?: {
    stopId: string;
    name: string;
    distanceFromUserMeters: number;
    distanceText: string;
    routeNumber?: string;
    withinRadius?: boolean;
  }[];
}> {
  const res = await fetch(`${backendBaseUrl}/api/notifications/destination-stops`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...params,
      language: normalizeClientLanguage(params.language),
    }),
  });

  if (!res.ok) {
    throw new Error(`Destination stops notification request failed (${res.status})`);
  }
  return res.json();
}

export async function fetchStopArrivalsNotification(
  backendBaseUrl: string,
  params: {
    clerkId?: string;
    stopId?: string;
    stopName: string;
    stopLat: number;
    stopLon: number;
    pickupLat?: number;
    pickupLon?: number;
    destinationLat?: number;
    destinationLon?: number;
    destinationName?: string;
    language?: NotificationLanguage;
    previousSnapshot?: StopArrivalSnapshot | null;
    cooldownMs?: number;
    force?: boolean;
  }
): Promise<{
  success: boolean;
  shouldNotify?: boolean;
  reason?: string;
  language?: NotificationLanguage;
  notification?: PredictiveNotificationPayload;
  approachingBuses?: ApproachingBusPrediction[];
  snapshot?: StopArrivalSnapshot;
  stop?: { stopId: string; name: string; lat: number; lon: number };
}> {
  const res = await fetch(`${backendBaseUrl}/api/notifications/stop-arrivals`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...params,
      language: normalizeClientLanguage(params.language),
      timeZone: getClientTimeZone(),
      cooldownMs: params.cooldownMs ?? STOP_ARRIVALS_COOLDOWN_MS,
    }),
  });

  if (!res.ok) {
    throw new Error(`Stop arrivals notification request failed (${res.status})`);
  }
  return res.json();
}

export async function fetchBusActivityNotification(
  backendBaseUrl: string,
  params: {
    clerkId?: string;
    busId?: string;
    gpsDeviceId?: string;
    busNumber?: string;
    stopId?: string;
    stopName?: string;
    stopLat?: number;
    stopLon?: number;
    pickupLat?: number;
    pickupLon?: number;
    destinationLat?: number;
    destinationLon?: number;
    destinationName?: string;
    language?: NotificationLanguage;
  }
): Promise<{
  success: boolean;
  shouldNotify?: boolean;
  language?: NotificationLanguage;
  notification?: PredictiveNotificationPayload;
  busActivity?: BusActivityDetails;
}> {
  const res = await fetch(`${backendBaseUrl}/api/notifications/bus-activity`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...params,
      language: normalizeClientLanguage(params.language),
      timeZone: getClientTimeZone(),
    }),
  });

  if (!res.ok) {
    throw new Error(`Bus activity notification request failed (${res.status})`);
  }
  return res.json();
}