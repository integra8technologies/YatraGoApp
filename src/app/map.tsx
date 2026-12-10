// map.tsx
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  StyleSheet,
  View,
  TextInput,
  TouchableOpacity,
  Text,
  StatusBar,
  ActivityIndicator,
  Modal,
  Linking,
  Image,
  ScrollView,
  PanResponder,
  Animated,
  Dimensions,
  Keyboard,
  Vibration,
  AppState,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import MapView, { Marker, Polyline, Circle, PROVIDER_GOOGLE } from 'react-native-maps';
import type { LatLng, Point } from 'react-native-maps';
import Svg, { Path, Circle as SvgCircle, Polygon } from 'react-native-svg';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useUser, useAuth } from '@clerk/expo';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { PredictiveNotificationBanner } from '@/components/PredictiveNotificationBanner';
import { CornerSpeakerControl } from '@/components/CornerSpeakerControl';
import { LanguageDeliveryModal } from '@/components/LanguageDeliveryModal';
import {
  buildSessionNotificationEntry,
  fetchWelcomeNotification,
  fetchDestinationStopsNotification,
  fetchStopArrivalsNotification,
  STOP_ARRIVALS_POLL_INTERVAL_MS,
  STOP_ARRIVALS_COOLDOWN_MS,
  type NotificationLanguage,
  type DeliveryMode,
  type PredictiveBannerData,
  type PredictiveNotificationPayload,
  type ApproachingBusPrediction,
  type StopArrivalSnapshot,
  type SessionNotificationEntry,
} from '@/utils/predictiveNotifications';
import {
  speakNotificationMessage,
  stopActiveSpeech,
} from '@/utils/speechNotifications';

const { height: SCREEN_HEIGHT, width: SCREEN_WIDTH } = Dimensions.get('window');

// Active backend URL
const BACKEND_BASE_URL = (
  process.env.EXPO_PUBLIC_BACKEND_API || 'https://rethink-tug-barley.ngrok-free.dev'
).replace(/\/+$/, '');
const BACKEND_GPS_API = `${BACKEND_BASE_URL}/api/bus-location`;

// Default radius is 1 km (1000 meters), increasing/decreasing by 500 m per tap
const DEFAULT_RADIUS_METERS = 1000;
const MIN_RADIUS_METERS = 500;    // 0.5 km
const MAX_RADIUS_METERS = 10000;  // 10 km
const RADIUS_STEP_METERS = 500;   // 500 m step

interface PlaceSuggestion {
  place_id: string | number;
  display_name: string;
  lat: string;
  lon: string;
}

interface Coords {
  lat: number;
  lon: number;
}

interface SelectedBusStop {
  title: string;
  lat: number;
  lon: number;
  rawData?: any;
}

const isValidMapCoordinate = (latitude: number, longitude: number) =>
  Number.isFinite(latitude) &&
  Number.isFinite(longitude) &&
  latitude >= -90 && latitude <= 90 &&
  longitude >= -180 && longitude <= 180;

function distanceMetersBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isBusPastDestination(
  busLat: number,
  busLon: number,
  originLat: number,
  originLon: number,
  destLat: number,
  destLon: number
): boolean {
  const distBusToDest = distanceMetersBetween(busLat, busLon, destLat, destLon);
  const distOriginToDest = distanceMetersBetween(originLat, originLon, destLat, destLon);
  const distBusToOrigin = distanceMetersBetween(busLat, busLon, originLat, originLon);

  const vOrigDestLat = destLat - originLat;
  const vOrigDestLon = destLon - originLon;
  const vDestBusLat = busLat - destLat;
  const vDestBusLon = busLon - destLon;

  const dotProduct = vOrigDestLat * vDestBusLat + vOrigDestLon * vDestBusLon;

  if (
    dotProduct > 0 &&
    distBusToDest > 150 &&
    distOriginToDest > 250 &&
    distBusToOrigin > distOriginToDest + 150
  ) {
    return true;
  }

  return false;
}

interface AccessStatus {
  trialUsed: boolean;
  isTrialActive: boolean;
  isSubActive: boolean;
  trialExpiresAt?: string | null;
  subscription?: {
    planType?: 'monthly' | 'annual' | 'none';
    status?: 'active' | 'expired' | 'canceled' | 'none';
    subscribedAt?: string | null;
    expiresAt?: string | null;
  } | null;
}

function formatRemainingCountdown(targetIso?: string | null, nowMs: number = Date.now()): string | null {
  if (!targetIso) return null;
  const targetMs = new Date(targetIso).getTime();
  if (Number.isNaN(targetMs)) return null;

  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return '00d 00h 00m 00s';

  const totalSeconds = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(days)}d ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
}

function formatRadiusKm(meters: number): string {
  const km = meters / 1000;
  return `${Number.isInteger(km) ? km : Number(km.toFixed(1))}km`;
}

export default function MapScreen() {
  const mapRef = useRef<MapView>(null);
  const mapReadyRef = useRef(false);
  const busPreviousCoordsRef = useRef<Record<string, Coords>>({});
  const busHeadingsRef = useRef<Record<string, number>>({});
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeSearchQueryRef = useRef<string>('');
  const hasRedirectedToSubscriptionRef = useRef(false);
  const locationWatcherRef = useRef<Location.LocationSubscription | null>(null);

  const [liveBuses, setLiveBuses] = useState<any[]>([]);
  const [routeCoordinates, setRouteCoordinates] = useState<LatLng[]>([]);
  const [walkingCoordinates, setWalkingCoordinates] = useState<LatLng[]>([]);

  // Destination filtering state (inactive until a destination is selected)
  const [isDestinationSelected, setIsDestinationSelected] = useState(false);
  const [filteredBusStops, setFilteredBusStops] = useState<any[]>([]);
  const [filteredLiveBuses, setFilteredLiveBuses] = useState<any[]>([]);
  const matchedBusIdsRef = useRef<Set<string>>(new Set());

  // Real-world detected GPS location and radius state (default 1 km, active after destination selection)
  const [userCurrentCoords, setUserCurrentCoords] = useState<Coords | null>(null);
  const [currentRadiusMeters, setCurrentRadiusMeters] = useState<number>(DEFAULT_RADIUS_METERS);

  const [selectedBusStop, setSelectedBusStop] = useState<SelectedBusStop | null>(null);
  const [popoverScreenPoint, setPopoverScreenPoint] = useState<Point | null>(null);

  const { user } = useUser();
  const { signOut } = useAuth();
  const router = useRouter();

  const [pickup, setPickup] = useState('');
  const [destination, setDestination] = useState('');

  const [pickupCoords, setPickupCoords] = useState<Coords | null>(null);
  const [destinationCoords, setDestinationCoords] = useState<Coords | null>(null);

  const originRef = useRef<Coords | null>(null);
  const destRef = useRef<Coords | null>(null);
  const isDestSelectedRef = useRef<boolean>(false);

  useEffect(() => {
    originRef.current = pickupCoords || userCurrentCoords;
  }, [pickupCoords, userCurrentCoords]);

  useEffect(() => {
    destRef.current = destinationCoords;
  }, [destinationCoords]);

  useEffect(() => {
    isDestSelectedRef.current = isDestinationSelected;
  }, [isDestinationSelected]);

  const [activeField, setActiveField] = useState<'pickup' | 'destination' | null>(null);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [routingLoading, setRoutingLoading] = useState(false);
  const [showPermissionModal, setShowPermissionModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);

  const [accessStatus, setAccessStatus] = useState<AccessStatus | null>(null);
  const [loadingAccess, setLoadingAccess] = useState(false);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  // Session-only notification store (clears automatically when app closes / component unmounts)
  const [sessionNotifications, setSessionNotifications] = useState<SessionNotificationEntry[]>([]);
  const [showNotificationsModal, setShowNotificationsModal] = useState(false);

  // Predictive non-chat push notification, language, and voice state
  const [predictiveBanner, setPredictiveBanner] = useState<PredictiveBannerData | null>(null);
  const [selectedLanguage, setSelectedLanguage] = useState<NotificationLanguage>('en');
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>('notification');
  const [setupStep, setSetupStep] = useState<'language' | 'delivery' | null>(null);
  const [welcomePromptData, setWelcomePromptData] =
    useState<PredictiveNotificationPayload | null>(null);
  const [loadingLanguagePrompt, setLoadingLanguagePrompt] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [hasSpokenHistory, setHasSpokenHistory] = useState(false);

  const selectedLanguageRef = useRef<NotificationLanguage>('en');
  const deliveryModeRef = useRef<DeliveryMode>('notification');
  const appStateRef = useRef<string>(AppState.currentState || 'active');
  const hasTriggeredInitialWelcomeRef = useRef<boolean>(false);
  const lastWelcomeTriggerAtRef = useRef<number>(0);
  const lastDestNotifyKeyRef = useRef<string>('');
  const lastStopSnapshotRef = useRef<StopArrivalSnapshot | null>(null);
  const activeStopSelectionKeyRef = useRef<string>('');
  const lastSpokenMessageRef = useRef<{
    text: string;
    language: NotificationLanguage;
    notification: PredictiveNotificationPayload;
    options?: { arrivals?: ApproachingBusPrediction[]; stopName?: string };
  } | null>(null);

  useEffect(() => {
    selectedLanguageRef.current = selectedLanguage;
  }, [selectedLanguage]);

  useEffect(() => {
    deliveryModeRef.current = deliveryMode;
  }, [deliveryMode]);

  const storeSessionNotification = useCallback(
    (notification: PredictiveNotificationPayload, mode: DeliveryMode) => {
      const entry = buildSessionNotificationEntry(notification, mode);
      setSessionNotifications((prev) => [entry, ...prev].slice(0, 50));
    },
    []
  );

  const unreadNotificationsCount = sessionNotifications.filter((n) => n.unread).length;

  const handleOpenNotificationsModal = useCallback(() => {
    setShowNotificationsModal(true);
    setSessionNotifications((prev) => prev.map((item) => ({ ...item, unread: false })));
  }, []);

  const handleClearSessionNotifications = useCallback(() => {
    setSessionNotifications([]);
  }, []);

  const showPredictiveBanner = useCallback(
    (
      notification: PredictiveNotificationPayload,
      options?: { arrivals?: ApproachingBusPrediction[]; stopName?: string }
    ) => {
      setPredictiveBanner({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        notification,
        arrivals: options?.arrivals,
        stopName: options?.stopName,
        receivedAtMs: Date.now(),
      });

      if (notification.priority === 'high') {
        try {
          Vibration.vibrate(45);
        } catch {}
      }
    },
    []
  );

  const deliverPredictiveMessage = useCallback(
    async (
      notification: PredictiveNotificationPayload,
      options?: { arrivals?: ApproachingBusPrediction[]; stopName?: string }
    ) => {
      const activeMode = deliveryModeRef.current;
      const activeLang = notification.language || selectedLanguageRef.current;

      storeSessionNotification(notification, activeMode);

      if (activeMode === 'voice') {
        const spokenText =
          (notification.speechText && notification.speechText.trim()) ||
          `${notification.title}. ${notification.body}`;

        lastSpokenMessageRef.current = {
          text: spokenText,
          language: activeLang,
          notification,
          options,
        };
        setHasSpokenHistory(true);
        setPredictiveBanner(null);

        await speakNotificationMessage(spokenText, activeLang, {
          onStart: () => setIsSpeaking(true),
          onFinishOrStop: () => setIsSpeaking(false),
          onFallbackToBanner: () => {
            setIsSpeaking(false);
            showPredictiveBanner(notification, options);
          },
        });
        return;
      }

      await stopActiveSpeech();
      setIsSpeaking(false);
      showPredictiveBanner(notification, options);
    },
    [showPredictiveBanner, storeSessionNotification]
  );

  const handleStopSpeech = useCallback(async () => {
    await stopActiveSpeech();
    setIsSpeaking(false);
  }, []);

  const handleReplaySpeech = useCallback(async () => {
    const last = lastSpokenMessageRef.current;
    if (!last) return;

    await speakNotificationMessage(last.text, last.language, {
      onStart: () => setIsSpeaking(true),
      onFinishOrStop: () => setIsSpeaking(false),
      onFallbackToBanner: () => {
        setIsSpeaking(false);
        showPredictiveBanner(last.notification, last.options);
      },
    });
  }, [showPredictiveBanner]);

  const slideAnim = useRef(new Animated.Value(SCREEN_HEIGHT)).current;
  const backdropOpacity = useRef(new Animated.Value(0)).current;

  const syncPopoverToMarker = useCallback(async (stop: SelectedBusStop | null) => {
    if (!stop || !mapRef.current || !mapReadyRef.current) {
      setPopoverScreenPoint(null);
      return;
    }

    try {
      const pt = await mapRef.current.pointForCoordinate({
        latitude: stop.lat,
        longitude: stop.lon,
      });
      if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
        setPopoverScreenPoint(pt);
      }
    } catch {}
  }, []);

  useEffect(() => {
    syncPopoverToMarker(selectedBusStop);
  }, [selectedBusStop, syncPopoverToMarker]);

  const redirectToSubscriptionScreen = useCallback(() => {
    if (hasRedirectedToSubscriptionRef.current) return;
    hasRedirectedToSubscriptionRef.current = true;
    setShowProfileModal(false);
    router.replace('/');
  }, [router]);

  const fetchAccessStatus = useCallback(async () => {
    if (!user?.id) return;

    setLoadingAccess(true);
    try {
      const email = user.primaryEmailAddress?.emailAddress || '';
      const fullName = user.fullName || '';
      const res = await fetch(
        `${BACKEND_BASE_URL}/api/user/status/${encodeURIComponent(user.id)}?email=${encodeURIComponent(email)}&fullName=${encodeURIComponent(fullName)}`
      );
      if (res.ok) {
        const data: AccessStatus = await res.json();
        setAccessStatus(data);

        const now = Date.now();
        const trialStillValid =
          Boolean(data.isTrialActive) &&
          (!data.trialExpiresAt || new Date(data.trialExpiresAt).getTime() > now);
        const subStillValid =
          Boolean(data.isSubActive) &&
          (!data.subscription?.expiresAt ||
            new Date(data.subscription.expiresAt).getTime() > now);

        if (!trialStillValid && !subStillValid) {
          redirectToSubscriptionScreen();
        }
      }
    } catch (error) {
      console.warn('Could not load subscription/trial status:', error);
    } finally {
      setLoadingAccess(false);
    }
  }, [user, redirectToSubscriptionScreen]);

  useEffect(() => {
    if (user?.id) {
      fetchAccessStatus();
    }
  }, [user?.id, fetchAccessStatus]);

  const getFallbackUserName = useCallback(() => {
    if (!user) return '';
    return (
      user.fullName ||
      [user.firstName, user.lastName].filter(Boolean).join(' ') ||
      user.primaryEmailAddress?.emailAddress?.split('@')[0] ||
      ''
    );
  }, [user]);

  const triggerWelcomeFlow = useCallback(async () => {
    if (!user?.id) return;
    lastWelcomeTriggerAtRef.current = Date.now();

    await stopActiveSpeech();
    setIsSpeaking(false);
    setSetupStep('language');
    setLoadingLanguagePrompt(true);

    try {
      const res = await fetchWelcomeNotification(BACKEND_BASE_URL, {
        clerkId: user.id,
        fallbackName: getFallbackUserName(),
        language: selectedLanguageRef.current,
      });
      if (res.success && res.notification) {
        setWelcomePromptData(res.notification);
      }
    } catch (err) {
      console.warn('Welcome notification error:', err);
      const fallbackFirst = getFallbackUserName().split(/\s+/)[0] || 'Commuter';
      setWelcomePromptData({
        notificationType: 'welcome',
        language: selectedLanguageRef.current,
        title: `Welcome back, ${fallbackFirst}!`,
        body: 'Live GPS tracking is active.',
        speechText: `Welcome back, ${fallbackFirst}! Live GPS tracking is active.`,
        languagePrompt: 'Choose your preferred language: English, Sinhala, or Tamil.',
        deliveryPrompt: 'Choose how you want alerts delivered: Notification or Voice.',
        priority: 'normal',
        highlights: ['Location tracking started'],
      });
    } finally {
      setLoadingLanguagePrompt(false);
    }
  }, [user?.id, getFallbackUserName]);

  const handleSelectLanguage = useCallback(
    async (lang: NotificationLanguage) => {
      selectedLanguageRef.current = lang;
      setSelectedLanguage(lang);
      lastDestNotifyKeyRef.current = '';
      lastStopSnapshotRef.current = null;
      setSetupStep('delivery');

      if (!user?.id) return;
      setLoadingLanguagePrompt(true);
      try {
        const res = await fetchWelcomeNotification(BACKEND_BASE_URL, {
          clerkId: user.id,
          fallbackName: getFallbackUserName(),
          language: lang,
        });
        if (res.success && res.notification) {
          setWelcomePromptData(res.notification);
        }
      } catch (err) {
        console.warn('Localized welcome prompt error:', err);
      } finally {
        setLoadingLanguagePrompt(false);
      }
    },
    [user?.id, getFallbackUserName]
  );

  const handleSelectDeliveryMode = useCallback(
    async (mode: DeliveryMode) => {
      deliveryModeRef.current = mode;
      setDeliveryMode(mode);
      setSetupStep(null);

      if (mode === 'notification') {
        await stopActiveSpeech();
        setIsSpeaking(false);
      }

      if (welcomePromptData) {
        await deliverPredictiveMessage(welcomePromptData);
      }
    },
    [welcomePromptData, deliverPredictiveMessage]
  );

  // 1a. Trigger welcome + language prompt on initial open of map.tsx after login
  useEffect(() => {
    if (!user?.id || hasTriggeredInitialWelcomeRef.current) return;
    hasTriggeredInitialWelcomeRef.current = true;
    triggerWelcomeFlow();
  }, [user?.id, triggerWelcomeFlow]);

  // 1b. Re-trigger welcome + language prompt whenever app reopens / transitions to active state
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState) => {
      const prevState = appStateRef.current;
      appStateRef.current = nextAppState;

      const cameFromBackground = prevState === 'background';
      const cameFromLongInactive =
        prevState === 'inactive' &&
        Date.now() - lastWelcomeTriggerAtRef.current > 8000;

      if (
        nextAppState === 'active' &&
        (cameFromBackground || cameFromLongInactive) &&
        user?.id &&
        !showPermissionModal
      ) {
        triggerWelcomeFlow();
      }
    });

    return () => {
      subscription.remove();
    };
  }, [user?.id, showPermissionModal, triggerWelcomeFlow]);

  useEffect(() => {
    return () => {
      stopActiveSpeech();
      setSessionNotifications([]);
    };
  }, []);

  // 2. Destination-selected notification: read bus stops along matching route(s)
  useEffect(() => {
    if (!isDestinationSelected || !destinationCoords) {
      lastDestNotifyKeyRef.current = '';
      return;
    }

    const pCoords = pickupCoords || userCurrentCoords;
    if (!pCoords) return;

    const destKey = `${selectedLanguage}|${destination}|${destinationCoords.lat.toFixed(4)}|${destinationCoords.lon.toFixed(4)}|${currentRadiusMeters}|${pCoords.lat.toFixed(3)}|${pCoords.lon.toFixed(3)}`;
    if (lastDestNotifyKeyRef.current === destKey) return;
    lastDestNotifyKeyRef.current = destKey;

    let cancelled = false;

    fetchDestinationStopsNotification(BACKEND_BASE_URL, {
      clerkId: user?.id,
      pickupLat: pCoords.lat,
      pickupLon: pCoords.lon,
      destinationLat: destinationCoords.lat,
      destinationLon: destinationCoords.lon,
      destinationName: destination,
      radiusMeters: currentRadiusMeters,
      language: selectedLanguage,
    })
      .then((res) => {
        if (!cancelled && isDestSelectedRef.current && res.success && res.notification) {
          deliverPredictiveMessage(res.notification);
        }
      })
      .catch((err) => {
        console.warn('Destination stops notification error:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [
    isDestinationSelected,
    destinationCoords,
    destination,
    currentRadiusMeters,
    pickupCoords,
    userCurrentCoords,
    user?.id,
    selectedLanguage,
    deliverPredictiveMessage,
  ]);

  // 3 & 4. Selected bus stop approaching buses notification + cooldown-guarded live updates
  useEffect(() => {
    if (!selectedBusStop) {
      activeStopSelectionKeyRef.current = '';
      lastStopSnapshotRef.current = null;
      return;
    }

    const stopId = String(
      selectedBusStop.rawData?._id || selectedBusStop.rawData?.stopId || ''
    );
    const stopKey = `${selectedLanguage}|${stopId}|${selectedBusStop.title}|${selectedBusStop.lat.toFixed(5)}|${selectedBusStop.lon.toFixed(5)}`;
    const isNewSelection = activeStopSelectionKeyRef.current !== stopKey;

    if (isNewSelection) {
      activeStopSelectionKeyRef.current = stopKey;
      lastStopSnapshotRef.current = null;
    }

    let cancelled = false;

    const runStopArrivalCheck = async (force: boolean) => {
      try {
        const res = await fetchStopArrivalsNotification(BACKEND_BASE_URL, {
          clerkId: user?.id,
          stopId,
          stopName: selectedBusStop.title,
          stopLat: selectedBusStop.lat,
          stopLon: selectedBusStop.lon,
          pickupLat: originRef.current?.lat,
          pickupLon: originRef.current?.lon,
          destinationLat: destRef.current?.lat,
          destinationLon: destRef.current?.lon,
          destinationName: destination,
          language: selectedLanguage,
          previousSnapshot: lastStopSnapshotRef.current,
          cooldownMs: STOP_ARRIVALS_COOLDOWN_MS,
          force,
        });

        if (cancelled || activeStopSelectionKeyRef.current !== stopKey) return;

        if (res.success && res.shouldNotify && res.notification) {
          if (res.snapshot) {
            lastStopSnapshotRef.current = res.snapshot;
          }
          deliverPredictiveMessage(res.notification, {
            arrivals: res.approachingBuses,
            stopName: selectedBusStop.title,
          });
        }
      } catch (err) {
        console.warn('Stop arrival notification error:', err);
      }
    };

    runStopArrivalCheck(isNewSelection);

    const pollTimer = setInterval(() => {
      runStopArrivalCheck(false);
    }, STOP_ARRIVALS_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(pollTimer);
    };
  }, [
    selectedBusStop,
    destination,
    destinationCoords,
    user?.id,
    selectedLanguage,
    deliverPredictiveMessage,
  ]);

  useEffect(() => {
    if (!showProfileModal) return;

    fetchAccessStatus();
    setNowTick(Date.now());
    const timerInterval = setInterval(() => {
      setNowTick(Date.now());
    }, 1000);

    return () => clearInterval(timerInterval);
  }, [showProfileModal, fetchAccessStatus]);

  const openProfileModal = () => {
    setShowProfileModal(true);
    Animated.parallel([
      Animated.spring(slideAnim, {
        toValue: 0,
        friction: 8,
        tension: 50,
        useNativeDriver: true,
      }),
      Animated.timing(backdropOpacity, {
        toValue: 1,
        duration: 250,
        useNativeDriver: true,
      }),
    ]).start();
  };

  const closeProfileModal = () => {
    Animated.parallel([
      Animated.timing(slideAnim, {
        toValue: SCREEN_HEIGHT,
        duration: 220,
        useNativeDriver: true,
      }),
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: 220,
        useNativeDriver: true,
      }),
    ]).start(() => {
      setShowProfileModal(false);
    });
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderMove: (_, gestureState) => {
        if (gestureState.dy > 0) {
          slideAnim.setValue(gestureState.dy);
        }
      },
      onPanResponderRelease: (_, gestureState) => {
        if (gestureState.dy > 120 || gestureState.vy > 0.5) {
          closeProfileModal();
        } else {
          Animated.spring(slideAnim, {
            toValue: 0,
            friction: 7,
            tension: 50,
            useNativeDriver: true,
          }).start();
        }
      },
    })
  ).current;

  const startLocationWatcher = useCallback(async () => {
    try {
      const { status } = await Location.getForegroundPermissionsAsync();
      if (status !== 'granted') return;

      if (locationWatcherRef.current) {
        locationWatcherRef.current.remove();
      }

      locationWatcherRef.current = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.Balanced,
          distanceInterval: 30,
          timeInterval: 8000,
        },
        (loc) => {
          const { latitude, longitude } = loc.coords;
          if (isValidMapCoordinate(latitude, longitude)) {
            setUserCurrentCoords({ lat: latitude, lon: longitude });
            setPickupCoords((prev) => prev || { lat: latitude, lon: longitude });
          }
        }
      );
    } catch (err) {
      console.warn('Error starting live GPS watcher:', err);
    }
  }, []);

  useEffect(() => {
    getCurrentGPSLocation();
    startLocationWatcher();

    return () => {
      locationWatcherRef.current?.remove();
    };
  }, [startLocationWatcher]);

  // Poll live fleet GPS updates every 3 seconds
  useEffect(() => {
    const fetchLiveBusLocations = async () => {
      try {
        const response = await fetch(BACKEND_GPS_API);
        if (response.ok) {
          const data = await response.json();
          if (data && data.success && Array.isArray(data.buses)) {
            updateAllBusMarkersOnMap(data.buses);
          }
        }
      } catch (error) {
        console.warn('Error fetching live bus locations:', error);
      }
    };

    fetchLiveBusLocations();
    const interval = setInterval(fetchLiveBusLocations, 3000);

    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!user?.id) return;

    const checkTrialOrSubscriptionExpiry = async () => {
      try {
        const res = await fetch(
          `${BACKEND_BASE_URL}/api/user/status/${encodeURIComponent(user.id)}`
        );
        if (!res.ok) return;

        const data: AccessStatus = await res.json();
        setAccessStatus(data);
        const now = Date.now();

        const trialStillValid =
          Boolean(data.isTrialActive) &&
          (!data.trialExpiresAt || new Date(data.trialExpiresAt).getTime() > now);

        const subStillValid =
          Boolean(data.isSubActive) &&
          (!data.subscription?.expiresAt ||
            new Date(data.subscription.expiresAt).getTime() > now);

        if (!trialStillValid && !subStillValid) {
          redirectToSubscriptionScreen();
        }
      } catch (err) {
        console.warn('Error verifying trial/subscription expiration:', err);
      }
    };

    checkTrialOrSubscriptionExpiry();
    const expiryInterval = setInterval(checkTrialOrSubscriptionExpiry, 5000);

    return () => clearInterval(expiryInterval);
  }, [user?.id, redirectToSubscriptionScreen]);

  useEffect(() => {
    if (!accessStatus) return;

    const expiryIso = accessStatus.isSubActive
      ? accessStatus.subscription?.expiresAt
      : accessStatus.isTrialActive
      ? accessStatus.trialExpiresAt
      : null;

    if (!expiryIso) return;

    const remainingMs = new Date(expiryIso).getTime() - Date.now();
    if (remainingMs <= 0) {
      redirectToSubscriptionScreen();
      return;
    }

    const exactTimeout = setTimeout(() => {
      redirectToSubscriptionScreen();
    }, remainingMs + 250);

    return () => clearTimeout(exactTimeout);
  }, [accessStatus, redirectToSubscriptionScreen]);

  useEffect(() => {
    const effectiveOrigin = pickupCoords || userCurrentCoords;
    if (effectiveOrigin && destinationCoords) {
      calculateRoute(effectiveOrigin, destinationCoords);
    } else {
      clearRouteOnMap();
    }
  }, [pickupCoords, userCurrentCoords, destinationCoords]);

  const filterVisibleBuses = useCallback((buses: any[]) => {
    const dest = destRef.current;
    const orig = originRef.current;
    return buses.filter((b) => {
      const isMatched =
        matchedBusIdsRef.current.has(String(b._id)) ||
        matchedBusIdsRef.current.has(String(b._mapId)) ||
        (b.gpsDeviceId && matchedBusIdsRef.current.has(String(b.gpsDeviceId)));
      if (!isMatched) return false;
      if (
        dest &&
        orig &&
        isBusPastDestination(b._mapLat, b._mapLon, orig.lat, orig.lon, dest.lat, dest.lon)
      ) {
        return false;
      }
      return true;
    });
  }, []);

  const updateAllBusMarkersOnMap = (buses: any[]) => {
    const validBuses = Array.isArray(buses)
      ? buses.filter((bus: any) => {
          const coordinates = bus?.currentLocation?.coordinates;
          if (!Array.isArray(coordinates) || coordinates.length < 2) return false;
          const longitude = Number(coordinates[0]);
          const latitude = Number(coordinates[1]);
          return (
            isValidMapCoordinate(latitude, longitude) &&
            !(latitude === 0 && longitude === 0) &&
            bus?.status !== 'inactive'
          );
        })
      : [];

    const nextBuses = validBuses.map((bus: any) => {
      const [lon, lat] = bus.currentLocation.coordinates;
      const id = String(bus.gpsDeviceId || bus._id);
      const previous = busPreviousCoordsRef.current[id];
      let heading = busHeadingsRef.current[id] || Number(bus.heading) || 0;

      if (previous) {
        const distanceMoved = Math.hypot(Number(lat) - previous.lat, Number(lon) - previous.lon);
        if (distanceMoved > 0.00002) {
          const startLat = (previous.lat * Math.PI) / 180;
          const startLng = (previous.lon * Math.PI) / 180;
          const endLat = (Number(lat) * Math.PI) / 180;
          const endLng = (Number(lon) * Math.PI) / 180;
          const dLng = endLng - startLng;
          const y = Math.sin(dLng) * Math.cos(endLat);
          const x =
            Math.cos(startLat) * Math.sin(endLat) -
            Math.sin(startLat) * Math.cos(endLat) * Math.cos(dLng);
          heading = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
          busHeadingsRef.current[id] = heading;
        }
      }

      busPreviousCoordsRef.current[id] = { lat: Number(lat), lon: Number(lon) };
      return { ...bus, _mapId: id, _mapLat: Number(lat), _mapLon: Number(lon), _mapHeading: heading };
    });

    setLiveBuses(nextBuses);

    if (isDestSelectedRef.current) {
      setFilteredLiveBuses((prevFiltered) => {
        if (matchedBusIdsRef.current.size === 0 && prevFiltered.length > 0) {
          return prevFiltered;
        }
        return filterVisibleBuses(nextBuses);
      });
    }
  };

  const getCurrentGPSLocation = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setShowPermissionModal(true);
        return;
      }

      setShowPermissionModal(false);
      startLocationWatcher();

      const location = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });

      const { latitude, longitude } = location.coords;
      const detected = { lat: latitude, lon: longitude };

      setUserCurrentCoords(detected);
      setPickupCoords(detected);
      setPickup('My Location');
      setSuggestions([]);
      setHasSearched(false);
      setActiveField(null);

      try {
        const reverseGeocode = await Location.reverseGeocodeAsync({ latitude, longitude });
        if (reverseGeocode.length > 0) {
          const place = reverseGeocode[0];
          const name = [place.name || place.street, place.city].filter(Boolean).join(', ');
          if (name) setPickup(name);
        }
      } catch (geocodeErr) {
        console.warn('Reverse geocoder failed, falling back to coordinates:', geocodeErr);
        setPickup(`${latitude.toFixed(4)}, ${longitude.toFixed(4)}`);
      }

      if (isDestinationSelected && destinationCoords) {
        fetchFilteredTransitData(
          latitude,
          longitude,
          destinationCoords.lat,
          destinationCoords.lon,
          destination,
          currentRadiusMeters
        );
      }

      if (mapReadyRef.current) {
        mapRef.current?.animateToRegion(
          {
            latitude,
            longitude,
            latitudeDelta: 0.035,
            longitudeDelta: 0.035,
          },
          450
        );
      }
    } catch (error) {
      console.error('Error getting GPS location:', error);
    }
  };

  const handlePickupMarkerDragEnd = async (event: any) => {
    const { latitude, longitude } = event.nativeEvent.coordinate;
    setPickupCoords({ lat: latitude, lon: longitude });

    try {
      const reverseGeocode = await Location.reverseGeocodeAsync({ latitude, longitude });
      if (reverseGeocode.length > 0) {
        const place = reverseGeocode[0];
        const name = [place.name || place.street, place.city].filter(Boolean).join(', ');
        setPickup(name || `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`);
      } else {
        setPickup(`${latitude.toFixed(4)}, ${longitude.toFixed(4)}`);
      }
    } catch {
      setPickup(`${latitude.toFixed(4)}, ${longitude.toFixed(4)}`);
    }

    if (isDestinationSelected && destinationCoords) {
      fetchFilteredTransitData(
        latitude,
        longitude,
        destinationCoords.lat,
        destinationCoords.lon,
        destination,
        currentRadiusMeters
      );
    }
  };

  const clearPickupField = () => {
    setPickup('');
    setPickupCoords(userCurrentCoords || null);
    setSuggestions([]);
    setHasSearched(false);
    setLoading(false);
    setActiveField('pickup');
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
  };

  const clearDestinationField = () => {
    setDestination('');
    setDestinationCoords(null);
    setIsDestinationSelected(false);
    setSelectedBusStop(null);
    setPopoverScreenPoint(null);
    matchedBusIdsRef.current = new Set();
    setFilteredBusStops([]);
    setFilteredLiveBuses([]);
    setSuggestions([]);
    setHasSearched(false);
    setLoading(false);
    setActiveField('destination');
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
  };

  const handlePickupChange = (text: string) => {
    setPickup(text);
    setActiveField('pickup');

    if (!text.trim()) {
      setPickupCoords(userCurrentCoords || null);
      setSuggestions([]);
      setHasSearched(false);
      setLoading(false);
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
      return;
    }

    triggerDebouncedSearch(text);
  };

  const handleDestinationChange = (text: string) => {
    setDestination(text);
    setActiveField('destination');

    if (!text.trim()) {
      setDestinationCoords(null);
      setIsDestinationSelected(false);
      setSelectedBusStop(null);
      setPopoverScreenPoint(null);
      matchedBusIdsRef.current = new Set();
      setFilteredBusStops([]);
      setFilteredLiveBuses([]);
      setSuggestions([]);
      setHasSearched(false);
      setLoading(false);
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
      return;
    }

    triggerDebouncedSearch(text);
  };

  const triggerDebouncedSearch = (text: string) => {
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);

    const trimmed = text.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setHasSearched(false);
      setLoading(false);
      return;
    }

    activeSearchQueryRef.current = trimmed;
    setLoading(true);
    setHasSearched(false);

    searchTimeoutRef.current = setTimeout(() => {
      fetchSuggestions(trimmed);
    }, 350);
  };

  const fetchSuggestions = async (queryText: string) => {
    try {
      const nominatimUrl =
        `https://nominatim.openstreetmap.org/search?` +
        `q=${encodeURIComponent(queryText)}` +
        `&countrycodes=lk` +
        `&format=json` +
        `&addressdetails=1` +
        `&limit=8`;

      const response = await fetch(nominatimUrl, {
        headers: {
          'User-Agent': 'YatraGoTransitApp/1.0 (contact@yatrago.lk)',
          'Accept-Language': 'en',
          'Accept': 'application/json',
        },
      });

      if (response.ok) {
        const data = await response.json();
        if (activeSearchQueryRef.current !== queryText) return;

        if (Array.isArray(data) && data.length > 0) {
          const formatted: PlaceSuggestion[] = data.map((item: any, index: number) => {
            const addr = item.address || {};
            const primary =
              item.name ||
              addr.amenity ||
              addr.road ||
              addr.suburb ||
              addr.town ||
              addr.city ||
              item.display_name?.split(',')[0];
            const secondary = [
              addr.suburb,
              addr.town || addr.city || addr.village,
              addr.state_district || addr.district,
            ]
              .filter((part, idx, arr) => part && part !== primary && arr.indexOf(part) === idx)
              .slice(0, 2)
              .join(', ');

            const cleanLabel = secondary ? `${primary}, ${secondary}` : item.display_name;

            return {
              place_id: item.place_id || `${queryText}-${index}`,
              display_name: cleanLabel,
              lat: String(item.lat),
              lon: String(item.lon),
            };
          });

          setSuggestions(formatted);
          setHasSearched(true);
          return;
        }
      }

      const photonUrl =
        `https://photon.komoot.io/api/?q=${encodeURIComponent(queryText)}` +
        `&bbox=79.5,5.8,81.9,9.9&limit=8`;

      const photonRes = await fetch(photonUrl, {
        headers: {
          'User-Agent': 'YatraGoTransitApp/1.0 (contact@yatrago.lk)',
          'Accept': 'application/json',
        },
      });

      if (photonRes.ok) {
        const photonData = await photonRes.json();
        if (activeSearchQueryRef.current !== queryText) return;

        const formattedPhoton: PlaceSuggestion[] = (photonData?.features || [])
          .filter((f: any) => {
            const code = (f?.properties?.countrycode || '').toLowerCase();
            const country = (f?.properties?.country || '').toLowerCase();
            return code === 'lk' || country.includes('sri lanka');
          })
          .map((item: any, index: number) => {
            const props = item.properties || {};
            const nameParts = [props.name, props.street, props.city, props.district]
              .filter((v, i, arr) => v && arr.indexOf(v) === i);
            return {
              place_id: props.osm_id || `photon-${index}`,
              display_name: nameParts.join(', ') || 'Sri Lanka',
              lat: String(item.geometry.coordinates[1]),
              lon: String(item.geometry.coordinates[0]),
            };
          });

        setSuggestions(formattedPhoton);
        setHasSearched(true);
      } else {
        setSuggestions([]);
        setHasSearched(true);
      }
    } catch (error) {
      console.error('Error fetching Sri Lanka suggestions:', error);
      setSuggestions([]);
      setHasSearched(true);
    } finally {
      if (activeSearchQueryRef.current === queryText) {
        setLoading(false);
      }
    }
  };

  const fetchFilteredTransitData = useCallback(
    async (
      uLat: number,
      uLon: number,
      dLat: number,
      dLon: number,
      destLabel: string,
      radius: number
    ) => {
      try {
        const res = await fetch(`${BACKEND_BASE_URL}/api/transit/filtered-data`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pickupLat: uLat,
            pickupLon: uLon,
            userLat: uLat,
            userLon: uLon,
            destinationLat: dLat,
            destinationLon: dLon,
            destinationName: destLabel,
            radiusMeters: radius,
          }),
        });
        const data = await res.json();
        if (data.success && isDestSelectedRef.current) {
          const stopsWithinRadius = (data.stops || []).filter((stop: any) => {
            const coords = stop?.location?.coordinates;
            if (!Array.isArray(coords) || coords.length < 2) return false;
            const sLon = Number(coords[0]);
            const sLat = Number(coords[1]);
            if (!isValidMapCoordinate(sLat, sLon)) return false;
            return distanceMetersBetween(uLat, uLon, sLat, sLon) <= radius;
          });
          setFilteredBusStops(stopsWithinRadius);

          const matchedBuses = data.buses || [];
          const idSet = new Set<string>();
          matchedBuses.forEach((mb: any) => {
            if (mb._id) idSet.add(String(mb._id));
            if (mb.gpsDeviceId) idSet.add(String(mb.gpsDeviceId));
          });
          matchedBusIdsRef.current = idSet;

          const formattedMatchedBuses = matchedBuses
            .map((mb: any) => {
              const coords = mb?.currentLocation?.coordinates;
              if (!Array.isArray(coords) || coords.length < 2) return null;
              const lon = Number(coords[0]);
              const lat = Number(coords[1]);
              if (!isValidMapCoordinate(lat, lon) || (lat === 0 && lon === 0)) return null;
              const id = String(mb.gpsDeviceId || mb._id);
              const heading = busHeadingsRef.current[id] ?? Number(mb.heading) ?? 0;
              return {
                ...mb,
                _mapId: id,
                _mapLat: lat,
                _mapLon: lon,
                _mapHeading: heading,
              };
            })
            .filter(Boolean);

          setFilteredLiveBuses(formattedMatchedBuses);
        }
      } catch (err) {
        console.warn('Error fetching filtered transit data:', err);
      }
    },
    []
  );

  // Sync route, stops, and approaching buses whenever destination/origin/radius is active
  useEffect(() => {
    if (!isDestinationSelected || !destinationCoords) return;
    const pCoords = pickupCoords || userCurrentCoords;
    if (!pCoords) return;

    fetchFilteredTransitData(
      pCoords.lat,
      pCoords.lon,
      destinationCoords.lat,
      destinationCoords.lon,
      destination,
      currentRadiusMeters
    );

    const refreshInterval = setInterval(() => {
      fetchFilteredTransitData(
        pCoords.lat,
        pCoords.lon,
        destinationCoords.lat,
        destinationCoords.lon,
        destination,
        currentRadiusMeters
      );
    }, 3000);

    return () => clearInterval(refreshInterval);
  }, [
    isDestinationSelected,
    destinationCoords,
    pickupCoords,
    userCurrentCoords,
    destination,
    currentRadiusMeters,
    fetchFilteredTransitData,
  ]);

  const handleSelectLocation = (item: PlaceSuggestion) => {
    const shortName = item.display_name.split(',').slice(0, 2).join(',').trim();
    const lat = parseFloat(item.lat);
    const lon = parseFloat(item.lon);

    if (activeField === 'pickup') {
      setPickup(shortName);
      setPickupCoords({ lat, lon });
      updateMapMarker('pickup', lat, lon, shortName, true);
      if (isDestinationSelected && destinationCoords) {
        fetchFilteredTransitData(
          lat,
          lon,
          destinationCoords.lat,
          destinationCoords.lon,
          destination,
          currentRadiusMeters
        );
      }
    } else if (activeField === 'destination') {
      setDestination(shortName);
      setDestinationCoords({ lat, lon });
      setIsDestinationSelected(true);
      updateMapMarker('destination', lat, lon, shortName, true);

      const pCoords = pickupCoords || userCurrentCoords;
      if (pCoords) {
        fetchFilteredTransitData(
          pCoords.lat,
          pCoords.lon,
          lat,
          lon,
          shortName,
          currentRadiusMeters
        );
      }
    }

    setSuggestions([]);
    setHasSearched(false);
    setActiveField(null);
    Keyboard.dismiss();
  };

  const updateMapMarker = (
    _type: 'pickup' | 'destination',
    lat: number,
    lon: number,
    _label: string,
    autoZoom: boolean = true
  ) => {
    if (autoZoom && mapReadyRef.current) {
      mapRef.current?.animateToRegion(
        { latitude: lat, longitude: lon, latitudeDelta: 0.015, longitudeDelta: 0.015 },
        450
      );
    }
  };

  const clearRouteOnMap = () => {
    setRouteCoordinates([]);
    setWalkingCoordinates([]);
  };

  const calculateRoute = async (origin: Coords, dest: Coords) => {
    setRoutingLoading(true);
    try {
      const routeUrl = `https://router.project-osrm.org/route/v1/driving/${origin.lon},${origin.lat};${dest.lon},${dest.lat}?overview=full&geometries=geojson`;
      const routeRes = await fetch(routeUrl);

      if (routeRes.ok) {
        const routeData = await routeRes.json();
        if (routeData.routes && routeData.routes.length > 0) {
          const coordinates = routeData.routes[0].geometry.coordinates || [];
          const nativeRoute: LatLng[] = coordinates.map(([lon, lat]: number[]) => ({
            latitude: lat,
            longitude: lon,
          }));
          setRouteCoordinates(nativeRoute);

          const firstPoint = coordinates[0];
          setWalkingCoordinates(
            firstPoint
              ? [
                  { latitude: origin.lat, longitude: origin.lon },
                  { latitude: firstPoint[1], longitude: firstPoint[0] },
                ]
              : []
          );

          const fitPoints = [
            { latitude: origin.lat, longitude: origin.lon },
            { latitude: dest.lat, longitude: dest.lon },
            ...nativeRoute,
          ];
          if (fitPoints.length > 1) {
            setTimeout(() => {
              if (mapReadyRef.current) {
                mapRef.current?.fitToCoordinates(fitPoints, {
                  edgePadding: { top: 150, right: 70, bottom: 240, left: 70 },
                  animated: true,
                });
              }
            }, 250);
          }
        } else {
          setRouteCoordinates([
            { latitude: origin.lat, longitude: origin.lon },
            { latitude: dest.lat, longitude: dest.lon },
          ]);
          setWalkingCoordinates([]);
        }
      } else {
        setRouteCoordinates([
          { latitude: origin.lat, longitude: origin.lon },
          { latitude: dest.lat, longitude: dest.lon },
        ]);
        setWalkingCoordinates([]);
      }
    } catch (error) {
      console.warn('Error fetching OSRM route:', error);
      setRouteCoordinates([
        { latitude: origin.lat, longitude: origin.lon },
        { latitude: dest.lat, longitude: dest.lon },
      ]);
      setWalkingCoordinates([]);
    } finally {
      setRoutingLoading(false);
    }
  };

  const handleIncreaseRadius = () => {
    setCurrentRadiusMeters((prev) => {
      const next = Math.min(MAX_RADIUS_METERS, prev + RADIUS_STEP_METERS);
      if (isDestinationSelected) {
        adjustMapZoomForRadius(next);
        const pCoords = pickupCoords || userCurrentCoords;
        if (pCoords && destinationCoords) {
          fetchFilteredTransitData(
            pCoords.lat,
            pCoords.lon,
            destinationCoords.lat,
            destinationCoords.lon,
            destination,
            next
          );
        }
      }
      return next;
    });
  };

  const handleDecreaseRadius = () => {
    setCurrentRadiusMeters((prev) => {
      const next = Math.max(MIN_RADIUS_METERS, prev - RADIUS_STEP_METERS);
      const center = pickupCoords || userCurrentCoords;
      if (isDestinationSelected) {
        adjustMapZoomForRadius(next);
        if (center) {
          setFilteredBusStops((prevStops) =>
            prevStops.filter((stop: any) => {
              const coords = stop?.location?.coordinates;
              if (!Array.isArray(coords) || coords.length < 2) return false;
              const sLon = Number(coords[0]);
              const sLat = Number(coords[1]);
              if (!isValidMapCoordinate(sLat, sLon)) return false;
              return distanceMetersBetween(center.lat, center.lon, sLat, sLon) <= next;
            })
          );
        }
        const pCoords = pickupCoords || userCurrentCoords;
        if (pCoords && destinationCoords) {
          fetchFilteredTransitData(
            pCoords.lat,
            pCoords.lon,
            destinationCoords.lat,
            destinationCoords.lon,
            destination,
            next
          );
        }
      }
      return next;
    });
  };

  const adjustMapZoomForRadius = (radiusMeters: number) => {
    const target = pickupCoords || userCurrentCoords;
    if (target && mapReadyRef.current) {
      const delta = Math.max(0.02, (radiusMeters / 1000) * 0.045);
      mapRef.current.animateToRegion(
        {
          latitude: target.lat,
          longitude: target.lon,
          latitudeDelta: delta,
          longitudeDelta: delta,
        },
        300
      );
    }
  };

  const handleGetDirectionsToSelected = () => {
    if (!selectedBusStop) return;
    const { title, lat, lon } = selectedBusStop;

    const googleMapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&destination_place_name=${encodeURIComponent(title)}&dir_action=navigate`;

    Linking.canOpenURL(googleMapsUrl)
      .then((supported) => {
        if (supported) {
          return Linking.openURL(googleMapsUrl);
        } else {
          return Linking.openURL(`https://maps.google.com/?q=${lat},${lon}`);
        }
      })
      .catch((err) => console.warn('An error occurred opening Google Maps:', err));
  };

  const handleRecenterMap = () => {
    const target = pickupCoords || userCurrentCoords;
    if (target && mapReadyRef.current) {
      const delta = isDestinationSelected
        ? Math.max(0.02, (currentRadiusMeters / 1000) * 0.045)
        : 0.035;
      mapRef.current?.animateToRegion(
        {
          latitude: target.lat,
          longitude: target.lon,
          latitudeDelta: delta,
          longitudeDelta: delta,
        },
        450
      );
    } else {
      getCurrentGPSLocation();
    }
  };

  const renderTimerInfo = () => {
    if (loadingAccess) {
      return {
        label: 'Checking access timer...',
        countdown: '--d --h --m --s',
        subtitle: 'Syncing with YatraGo account',
      };
    }

    if (accessStatus?.isSubActive && accessStatus.subscription?.expiresAt) {
      const planLabel =
        accessStatus.subscription.planType === 'annual'
          ? 'Annual Plan Remaining'
          : 'Monthly Plan Remaining';
      return {
        label: planLabel,
        countdown:
          formatRemainingCountdown(accessStatus.subscription.expiresAt, nowTick) ||
          '00d 00h 00m 00s',
        subtitle: `Expires on ${new Date(accessStatus.subscription.expiresAt).toLocaleDateString()}`,
      };
    }

    if (accessStatus?.isTrialActive && accessStatus.trialExpiresAt) {
      return {
        label: '7-Day Free Trial Timer',
        countdown:
          formatRemainingCountdown(accessStatus.trialExpiresAt, nowTick) || '00d 00h 00m 00s',
        subtitle: `Trial ends ${new Date(accessStatus.trialExpiresAt).toLocaleDateString()}`,
      };
    }

    return {
      label: 'No Active Trial or Plan',
      countdown: '00d 00h 00m 00s',
      subtitle: 'Subscribe in Wallet to unlock remaining time',
    };
  };

  const timerInfo = renderTimerInfo();

  const showDropdown =
    activeField !== null &&
    (loading || suggestions.length > 0 || hasSearched);

  const isBusStopSelected = Boolean(selectedBusStop);

  const bubbleWidth = Math.min(280, SCREEN_WIDTH - 48);
  const minLeft = 16;
  const maxLeft = Math.max(minLeft, SCREEN_WIDTH - bubbleWidth - 16);
  const anchorX = popoverScreenPoint?.x ?? SCREEN_WIDTH / 2;
  const bubbleLeft = Math.min(maxLeft, Math.max(minLeft, anchorX - bubbleWidth / 2));
  const tailOffsetX = Math.min(
    bubbleWidth / 2 - 20,
    Math.max(-(bubbleWidth / 2 - 20), anchorX - (bubbleLeft + bubbleWidth / 2))
  );
  const anchorY = popoverScreenPoint?.y ?? SCREEN_HEIGHT - 160;

  const radiusLabelFormatted = formatRadiusKm(currentRadiusMeters);
  const radiusCenter = pickupCoords || userCurrentCoords;
  const effectiveOriginForRender = pickupCoords || userCurrentCoords;

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor="transparent" translucent />

      <MapView
        ref={mapRef}
        provider={PROVIDER_GOOGLE}
        style={styles.map}
        initialRegion={{
          latitude: 6.9271,
          longitude: 79.8612,
          latitudeDelta: 0.045,
          longitudeDelta: 0.045,
        }}
        mapType="standard"
        loadingEnabled
        toolbarEnabled={false}
        onPress={() => {
          setSelectedBusStop(null);
          setPopoverScreenPoint(null);
        }}
        onRegionChange={() => {
          if (selectedBusStop) {
            syncPopoverToMarker(selectedBusStop);
          }
        }}
        onRegionChangeComplete={() => {
          if (selectedBusStop) {
            syncPopoverToMarker(selectedBusStop);
          }
        }}
        onMapReady={() => {
          mapReadyRef.current = true;
          if (selectedBusStop) {
            syncPopoverToMarker(selectedBusStop);
          }
        }}
      >
        {/* Radius Circle & Label Centered on Currently Selected Location (Shown ONLY After Destination Is Selected) */}
        {isDestinationSelected &&
          radiusCenter &&
          isValidMapCoordinate(radiusCenter.lat, radiusCenter.lon) && (
            <>
              <Circle
                center={{
                  latitude: radiusCenter.lat,
                  longitude: radiusCenter.lon,
                }}
                radius={currentRadiusMeters}
                strokeWidth={2.5}
                strokeColor="#1A73E8"
                fillColor="rgba(26, 115, 232, 0.08)"
                zIndex={4}
              />

              <Marker
                key={`radius-center-${radiusCenter.lat.toFixed(6)}-${radiusCenter.lon.toFixed(6)}-${radiusLabelFormatted}`}
                coordinate={{
                  latitude: radiusCenter.lat,
                  longitude: radiusCenter.lon,
                }}
                anchor={{ x: 0.5, y: 0.25 }}
                tracksViewChanges={true}
                zIndex={6}
              >
                <View style={styles.radiusCenterWrapper} pointerEvents="none">
                  <View style={styles.radiusCenterDot} />
                  <View style={styles.radiusLabelBadge}>
                    <Text style={styles.radiusLabelText}>Radius: {radiusLabelFormatted}</Text>
                  </View>
                </View>
              </Marker>
            </>
          )}

        {/* Filtered Bus Stops Within Radius & Selected Route Direction (Shown ONLY After Destination Selection) */}
        {isDestinationSelected &&
          filteredBusStops.map((stop: any, index: number) => {
            const coordinates = stop?.location?.coordinates;
            if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
            const longitude = Number(coordinates[0]);
            const latitude = Number(coordinates[1]);
            if (!isValidMapCoordinate(latitude, longitude)) return null;
            if (
              radiusCenter &&
              distanceMetersBetween(radiusCenter.lat, radiusCenter.lon, latitude, longitude) >
                currentRadiusMeters
            ) {
              return null;
            }
            return (
              <Marker
                key={`filtered-stop-${stop._id || stop.stopId || index}`}
                coordinate={{ latitude, longitude }}
                tracksViewChanges={false}
                onPress={(e) => {
                  e.stopPropagation();
                  setSelectedBusStop({
                    title: stop.name || 'Bus Stop',
                    lat: latitude,
                    lon: longitude,
                    rawData: stop,
                  });
                }}
              >
                <View style={styles.dbStopMarker}>
                  <Svg width={13} height={13} viewBox="0 0 24 24">
                    <Path
                      d="M4 16C4 16.88 4.39 17.67 5 18.22V20C5 20.55 5.45 21 6 21H7C7.55 21 8 20.55 8 20V19H16V20C16 20.55 16.45 21 17 21H18C18.55 21 19 20.55 19 20V18.22C19.61 17.67 20 16.88 20 16V6C20 2.5 16.42 2 12 2C7.58 2 4 2.5 4 6V16ZM7.5 17C6.67 17 6 16.33 6 15.5C6 14.67 6.67 14 7.5 14C8.33 14 9 14.67 9 15.5C9 16.33 8.33 17 7.5 17ZM16.5 17C15.67 17 15 16.33 15 15.5C15 14.67 15.67 14 16.5 14C17.33 14 18 14.67 18 15.5C18 16.33 17.33 17 16.5 17ZM18 11H6V6H18V11Z"
                      fill="#FFFFFF"
                    />
                  </Svg>
                </View>
              </Marker>
            );
          })}

        {/* Approaching Buses Associated With Selected Route & Direction (Shown ONLY After Destination Selection) */}
        {isDestinationSelected &&
          filteredLiveBuses.map((bus: any) => {
            if (
              destinationCoords &&
              effectiveOriginForRender &&
              isBusPastDestination(
                bus._mapLat,
                bus._mapLon,
                effectiveOriginForRender.lat,
                effectiveOriginForRender.lon,
                destinationCoords.lat,
                destinationCoords.lon
              )
            ) {
              return null;
            }
            return (
              <Marker
                key={`filtered-bus-${bus._mapId}`}
                coordinate={{ latitude: bus._mapLat, longitude: bus._mapLon }}
                anchor={{ x: 0.5, y: 0.5 }}
                tracksViewChanges
                zIndex={15}
              >
                <View style={styles.busMarkerWrap}>
                  <View style={styles.busPulse} />
                  <View style={styles.busLabelPill}>
                    <Text style={styles.busLabelText}>{bus.busNumber || 'BUS'}</Text>
                  </View>
                  <View style={styles.busHeadingArrow}>
                    <Svg
                      width={42}
                      height={42}
                      viewBox="0 0 42 42"
                      style={{ transform: [{ rotate: `${bus._mapHeading || 0}deg` }] }}
                    >
                      <Polygon
                        points="21,1 26,8 16,8"
                        fill="#1E44A5"
                        stroke="#FFFFFF"
                        strokeWidth={1.5}
                      />
                    </Svg>
                  </View>
                  <View style={styles.bus3dBadge}>
                    <Svg width={18} height={18} viewBox="0 0 24 24">
                      <Path
                        d="M4 16C4 16.88 4.39 17.67 5 18.22V20C5 20.55 5.45 21 6 21H7C7.55 21 8 20.55 8 20V19H16V20C16 20.55 16.45 21 17 21H18C18.55 21 19 20.55 19 20V18.22C19.61 17.67 20 16.88 20 16V6C20 2.5 16.42 2 12 2C7.58 2 4 2.5 4 6V16ZM7.5 17C6.67 17 6 16.33 6 15.5C6 14.67 6.67 14 7.5 14C8.33 14 9 14.67 9 15.5C9 16.33 8.33 17 7.5 17ZM16.5 17C15.67 17 15 16.33 15 15.5C15 14.67 15.67 14 16.5 14C17.33 14 18 14.67 18 15.5C18 16.33 17.33 17 16.5 17ZM18 11H6V6H18V11Z"
                        fill="#0F1C3F"
                      />
                    </Svg>
                  </View>
                </View>
              </Marker>
            );
          })}

        {/* User's Current / Selected Location Marker */}
        {pickupCoords && isValidMapCoordinate(pickupCoords.lat, pickupCoords.lon) && (
          <Marker
            coordinate={{ latitude: pickupCoords.lat, longitude: pickupCoords.lon }}
            draggable
            onDragEnd={handlePickupMarkerDragEnd}
            zIndex={20}
            anchor={{ x: 0.5, y: 1 }}
            tracksViewChanges={false}
          >
            <Svg width={32} height={42} viewBox="0 0 24 36">
              <Path
                d="M12 0C5.37 0 0 5.37 0 12C0 21 12 36 12 36C12 36 24 21 24 12C24 5.37 18.63 0 12 0Z"
                fill="#4285F4"
              />
              <SvgCircle cx={12} cy={12} r={5} fill="#FFFFFF" />
            </Svg>
          </Marker>
        )}

        {/* Destination Marker & Route Polylines (Shown ONLY After Destination Is Selected) */}
        {isDestinationSelected &&
          destinationCoords &&
          isValidMapCoordinate(destinationCoords.lat, destinationCoords.lon) && (
            <Marker
              coordinate={{ latitude: destinationCoords.lat, longitude: destinationCoords.lon }}
              zIndex={21}
              anchor={{ x: 0.5, y: 1 }}
              tracksViewChanges={false}
            >
              <Svg width={32} height={42} viewBox="0 0 24 36">
                <Path
                  d="M12 0C5.37 0 0 5.37 0 12C0 21 12 36 12 36C12 36 24 21 24 12C24 5.37 18.63 0 12 0Z"
                  fill="#EA4335"
                />
                <SvgCircle cx={12} cy={12} r={5} fill="#FFFFFF" />
              </Svg>
            </Marker>
          )}

        {isDestinationSelected && walkingCoordinates.length > 1 && (
          <Polyline
            coordinates={walkingCoordinates}
            strokeColor="#444444"
            strokeWidth={4}
            lineDashPattern={[6, 8]}
          />
        )}
        {isDestinationSelected && routeCoordinates.length > 1 && (
          <Polyline coordinates={routeCoordinates} strokeColor="#000000" strokeWidth={6} />
        )}
      </MapView>

      {routingLoading && (
        <View style={styles.routingLoader}>
          <ActivityIndicator size="small" color="#000" />
          <Text style={styles.routingText}>Finding best route...</Text>
        </View>
      )}

      <SafeAreaView
        style={styles.overlayWrapper}
        edges={['top', 'left', 'right']}
        pointerEvents="box-none"
      >
        <View style={styles.searchRow}>
          <View style={styles.card}>
            <View style={styles.iconColumn}>
              <Ionicons name="ellipse" size={12} color="#4285F4" />
              <View style={styles.dottedLine} />
              <Ionicons name="location" size={16} color="#EA4335" />
            </View>

            <View style={styles.inputColumn}>
              <View style={styles.fieldRow}>
                <TextInput
                  style={styles.input}
                  value={pickup}
                  onChangeText={handlePickupChange}
                  onFocus={() => {
                    setActiveField('pickup');
                    if (pickup.trim().length >= 2) triggerDebouncedSearch(pickup);
                  }}
                  placeholder="Your location"
                  placeholderTextColor="#888"
                />
                {pickup.length > 0 && (
                  <TouchableOpacity
                    style={styles.clearBtn}
                    onPress={clearPickupField}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="close-circle" size={17} color="#9CA3AF" />
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.embeddedProfileButton}
                  activeOpacity={0.8}
                  onPress={openProfileModal}
                >
                  {user?.imageUrl ? (
                    <Image source={{ uri: user.imageUrl }} style={styles.profileAvatarImg} />
                  ) : (
                    <Ionicons name="person" size={15} color="#1E44A5" />
                  )}
                </TouchableOpacity>
              </View>

              <View style={styles.separator} />

              <View style={styles.fieldRow}>
                <TextInput
                  style={styles.input}
                  value={destination}
                  onChangeText={handleDestinationChange}
                  onFocus={() => {
                    setActiveField('destination');
                    if (destination.trim().length >= 2) triggerDebouncedSearch(destination);
                  }}
                  placeholder="Choose destination"
                  placeholderTextColor="#888"
                />
                {destination.length > 0 && (
                  <TouchableOpacity
                    style={styles.clearBtn}
                    onPress={clearDestinationField}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="close-circle" size={17} color="#9CA3AF" />
                  </TouchableOpacity>
                )}
              </View>
            </View>
          </View>
        </View>

        <TouchableOpacity style={styles.gpsButton} onPress={getCurrentGPSLocation}>
          <Ionicons name="locate" size={18} color="#4285F4" />
          <Text style={styles.gpsText}>Use exact current location</Text>
        </TouchableOpacity>

        {showDropdown && (
          <View style={styles.suggestionsContainer}>
            {loading ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator size="small" color="#4285F4" />
                <Text style={styles.loadingText}>Searching Sri Lanka locations...</Text>
              </View>
            ) : suggestions.length > 0 ? (
              <ScrollView
                keyboardShouldPersistTaps="always"
                showsVerticalScrollIndicator={true}
              >
                {suggestions.map((item, idx) => (
                  <TouchableOpacity
                    key={`${item.place_id}-${idx}`}
                    style={styles.suggestionItem}
                    activeOpacity={0.7}
                    onPress={() => handleSelectLocation(item)}
                  >
                    <Ionicons
                      name="location-outline"
                      size={18}
                      color="#1E44A5"
                      style={styles.itemIcon}
                    />
                    <Text style={styles.suggestionText} numberOfLines={2}>
                      {item.display_name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : (
              <View style={styles.loadingRow}>
                <Ionicons name="alert-circle-outline" size={18} color="#888" />
                <Text style={styles.loadingText}>
                  No matching locations found in Sri Lanka
                </Text>
              </View>
            )}
          </View>
        )}
      </SafeAreaView>

      <View style={styles.radiusControlStack} pointerEvents="box-none">
        <TouchableOpacity
          style={[
            styles.radiusControlBtn,
            currentRadiusMeters >= MAX_RADIUS_METERS && styles.radiusControlDisabled,
          ]}
          activeOpacity={0.8}
          onPress={handleIncreaseRadius}
          disabled={currentRadiusMeters >= MAX_RADIUS_METERS}
          accessibilityLabel="Increase search radius by 500 meters"
        >
          <Ionicons
            name="add"
            size={20}
            color={currentRadiusMeters >= MAX_RADIUS_METERS ? '#9AA0A6' : '#3C4043'}
          />
        </TouchableOpacity>

        <View style={styles.radiusIndicatorBadge}>
          <Text style={styles.radiusIndicatorText}>{radiusLabelFormatted}</Text>
        </View>

        <TouchableOpacity
          style={[
            styles.radiusControlBtn,
            currentRadiusMeters <= MIN_RADIUS_METERS && styles.radiusControlDisabled,
          ]}
          activeOpacity={0.8}
          onPress={handleDecreaseRadius}
          disabled={currentRadiusMeters <= MIN_RADIUS_METERS}
          accessibilityLabel="Decrease search radius by 500 meters"
        >
          <Ionicons
            name="remove"
            size={20}
            color={currentRadiusMeters <= MIN_RADIUS_METERS ? '#9AA0A6' : '#3C4043'}
          />
        </TouchableOpacity>
      </View>

      <View style={styles.mapFabStack} pointerEvents="box-none">
        <TouchableOpacity
          style={styles.gmapsFabSecondary}
          activeOpacity={0.85}
          onPress={handleRecenterMap}
          accessibilityLabel="Recenter map"
        >
          <MaterialIcons name="my-location" size={22} color="#3C4043" />
        </TouchableOpacity>

        {/* Notification Bell Icon right beside Directions button */}
        <View style={styles.directionsActionRow}>
          <TouchableOpacity
            style={styles.notificationBellFab}
            activeOpacity={0.85}
            onPress={handleOpenNotificationsModal}
            accessibilityLabel="View session notifications"
          >
            <Ionicons
              name={unreadNotificationsCount > 0 ? 'notifications' : 'notifications-outline'}
              size={22}
              color="#1E44A5"
            />
            {unreadNotificationsCount > 0 && (
              <View style={styles.notificationBadge}>
                <Text style={styles.notificationBadgeText}>
                  {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
                </Text>
              </View>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.gmapsFabPrimary,
              !isBusStopSelected && styles.gmapsFabDisabled,
            ]}
            activeOpacity={isBusStopSelected ? 0.85 : 1}
            disabled={!isBusStopSelected}
            onPress={handleGetDirectionsToSelected}
            accessibilityLabel="Directions to bus stop"
          >
            <MaterialIcons
              name="directions"
              size={26}
              color={isBusStopSelected ? '#FFFFFF' : '#9AA0A6'}
            />
          </TouchableOpacity>
        </View>
      </View>

      {selectedBusStop && (
        <View
          style={[
            styles.anchoredPopoverWrapper,
            {
              left: bubbleLeft,
              width: bubbleWidth,
              top: Math.max(120, anchorY - 16),
              transform: [{ translateY: -72 }],
            },
          ]}
          pointerEvents="box-none"
        >
          <View style={styles.popoverBubble}>
            <View style={styles.popoverBodyRow}>
              <View style={styles.popoverTextContainer}>
                <Text style={styles.popoverTitle}>{selectedBusStop.title}</Text>
              </View>

              <TouchableOpacity
                style={styles.popoverCloseBtn}
                onPress={() => {
                  setSelectedBusStop(null);
                  setPopoverScreenPoint(null);
                }}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              >
                <Ionicons name="close" size={18} color="#1F2937" />
              </TouchableOpacity>
            </View>
          </View>

          <View
            style={[
              styles.popoverTailContainer,
              { transform: [{ translateX: tailOffsetX }] },
            ]}
          >
            <View style={styles.popoverTail} />
          </View>
        </View>
      )}

      {/* Session Notifications Inbox Modal (Clears automatically when app closes) */}
      <Modal
        visible={showNotificationsModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowNotificationsModal(false)}
      >
        <View style={styles.notifModalBackdrop}>
          <View style={styles.notifModalCard}>
            <View style={styles.notifModalHeader}>
              <View style={styles.notifHeaderTitleWrap}>
                <Ionicons name="notifications" size={20} color="#1E44A5" />
                <Text style={styles.notifModalTitle}>Session Notifications</Text>
              </View>

              <View style={styles.notifHeaderActions}>
                {sessionNotifications.length > 0 && (
                  <TouchableOpacity
                    style={styles.clearNotifsBtn}
                    onPress={handleClearSessionNotifications}
                  >
                    <Text style={styles.clearNotifsText}>Clear</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.notifCloseBtn}
                  onPress={() => setShowNotificationsModal(false)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close" size={20} color="#374151" />
                </TouchableOpacity>
              </View>
            </View>

            <Text style={styles.notifSessionHint}>
              Stored for this app session only • Automatically clears when the app closes.
            </Text>

            {sessionNotifications.length === 0 ? (
              <View style={styles.emptyNotifWrap}>
                <Ionicons name="notifications-off-outline" size={34} color="#9CA3AF" />
                <Text style={styles.emptyNotifTitle}>No notifications yet</Text>
                <Text style={styles.emptyNotifSubtitle}>
                  AI route, stop, and bus arrival notifications will appear here during this session.
                </Text>
              </View>
            ) : (
              <ScrollView
                style={styles.notifListScroll}
                contentContainerStyle={styles.notifListContent}
                showsVerticalScrollIndicator={false}
              >
                {sessionNotifications.map((item) => (
                  <View key={item.id} style={styles.notifItemCard}>
                    <View style={styles.notifItemTopRow}>
                      <View style={styles.notifTagPill}>
                        <Text style={styles.notifTagText}>
                          {item.notificationType.replace('_', ' ').toUpperCase()} •{' '}
                          {item.deliveryMode.toUpperCase()}
                        </Text>
                      </View>
                      <Text style={styles.notifTimeText}>{item.timeLabel}</Text>
                    </View>
                    <Text style={styles.notifItemTitle}>{item.title}</Text>
                    <Text style={styles.notifItemBody}>{item.body}</Text>
                    {item.highlights.length > 0 && (
                      <Text style={styles.notifItemHighlights} numberOfLines={2}>
                        {item.highlights.join(' • ')}
                      </Text>
                    )}
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      <CornerSpeakerControl
        visible={deliveryMode === 'voice' && (isSpeaking || hasSpokenHistory)}
        isSpeaking={isSpeaking}
        onStop={handleStopSpeech}
        onReplay={handleReplaySpeech}
      />

      <PredictiveNotificationBanner
        banner={predictiveBanner}
        onDismiss={() => setPredictiveBanner(null)}
      />

      <LanguageDeliveryModal
        visible={setupStep !== null}
        step={setupStep}
        selectedLanguage={selectedLanguage}
        deliveryMode={deliveryMode}
        welcomeNotification={welcomePromptData}
        loadingPrompt={loadingLanguagePrompt}
        onSelectLanguage={handleSelectLanguage}
        onSelectDeliveryMode={handleSelectDeliveryMode}
        onBackToLanguage={() => setSetupStep('language')}
        onClose={() => setSetupStep(null)}
      />

      <Modal
        visible={showProfileModal}
        transparent={true}
        animationType="none"
        onRequestClose={closeProfileModal}
      >
        <View style={styles.modalBackdropContainer}>
          <Animated.View
            style={[
              StyleSheet.absoluteFillObject,
              { backgroundColor: '#000000', opacity: backdropOpacity },
            ]}
          >
            <TouchableOpacity
              style={{ flex: 1 }}
              activeOpacity={1}
              onPress={closeProfileModal}
            />
          </Animated.View>

          <Animated.View
            style={[
              styles.fullModalSafe,
              { transform: [{ translateY: slideAnim }] },
            ]}
          >
            <LinearGradient
              colors={['#5C8DF6', '#1E44A5', '#0F1C3F']}
              start={{ x: 1, y: 0 }}
              end={{ x: 0, y: 1 }}
              style={{ flex: 1 }}
            >
              <SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom', 'left', 'right']}>
                <View {...panResponder.panHandlers} style={styles.googleHeaderBar}>
                  <View style={{ width: 36 }} />
                  <View style={styles.googleHandleBar} />
                  <TouchableOpacity
                    style={styles.googleCloseBtnModal}
                    activeOpacity={0.7}
                    onPress={closeProfileModal}
                  >
                    <Ionicons name="close" size={20} color="#1E44A5" />
                  </TouchableOpacity>
                </View>

                <View style={styles.drawerBodyFlex}>
                  <ScrollView
                    contentContainerStyle={styles.googleScrollContent}
                    showsVerticalScrollIndicator={false}
                  >
                    <View style={styles.googleProfileCard}>
                      <View style={styles.googleAvatarWrapper}>
                        {user?.imageUrl ? (
                          <Image source={{ uri: user.imageUrl }} style={styles.googleAvatarImg} />
                        ) : (
                          <View style={styles.googleAvatarPlaceholder}>
                            <Text style={styles.googleAvatarInitial}>
                              {user?.primaryEmailAddress?.emailAddress?.charAt(0).toUpperCase() ||
                                'Y'}
                            </Text>
                          </View>
                        )}
                        <View style={styles.googleEditBadge}>
                          <Ionicons name="pencil" size={11} color="#FFFFFF" />
                        </View>
                      </View>
                      <View style={styles.googleProfileTextWrap}>
                        <Text style={styles.googleProfileName}>
                          {user?.fullName ||
                            user?.primaryEmailAddress?.emailAddress?.split('@')[0] ||
                            'YatraGo User'}
                        </Text>
                        <Text style={styles.googleProfileEmail}>
                          {user?.primaryEmailAddress?.emailAddress || 'commuter@yatrago.com'}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.googleActionCard}>
                      <View style={styles.googleActionHeaderRow}>
                        <View style={styles.warningDot} />
                        <Text style={styles.googleActionTitle}>Active YatraGo Pass</Text>
                      </View>
                      <Text style={styles.googleActionDesc}>
                        Your subscription is active and verified for real-time bus tracking.
                      </Text>
                      <TouchableOpacity
                        style={styles.googleActionButton}
                        activeOpacity={0.85}
                        onPress={() => {
                          closeProfileModal();
                          router.push('/Wallet');
                        }}
                      >
                        <Text style={styles.googleActionButtonText}>Manage Subscription</Text>
                      </TouchableOpacity>
                    </View>

                    <TouchableOpacity
                      style={styles.googleSignOutRow}
                      activeOpacity={0.8}
                      onPress={async () => {
                        closeProfileModal();
                        await signOut();
                        router.replace('/Splash');
                      }}
                    >
                      <Ionicons name="log-out-outline" size={20} color="#FCA5A5" />
                      <View style={styles.googleMenuTextWrap}>
                        <Text style={styles.googleSignOutTitle}>Sign out of YatraGo</Text>
                      </View>
                    </TouchableOpacity>
                  </ScrollView>

                  <View style={styles.drawerBottomTimerCard}>
                    <View style={styles.timerHeaderRow}>
                      <Ionicons name="time-outline" size={18} color="#93C5FD" />
                      <Text style={styles.timerLabel}>{timerInfo.label}</Text>
                    </View>
                    <Text style={styles.timerCountdownText}>{timerInfo.countdown}</Text>
                    <Text style={styles.timerSubtitleText}>{timerInfo.subtitle}</Text>
                  </View>
                </View>
              </SafeAreaView>
            </LinearGradient>
          </Animated.View>
        </View>
      </Modal>

      <Modal
        visible={showPermissionModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowPermissionModal(false)}
      >
        <View style={styles.permissionBackdrop}>
          <LinearGradient
            colors={['#5C8DF6', '#1E44A5', '#0F1C3F']}
            start={{ x: 1, y: 0 }}
            end={{ x: 0, y: 1 }}
            style={styles.permissionCard}
          >
            <View style={styles.permissionIconBox}>
              <Ionicons name="location-outline" size={26} color="#FFFFFF" />
            </View>

            <Text style={styles.permissionTitle}>Location Access</Text>
            <Text style={styles.permissionBody}>
              Allow YatraGo to access your location to find nearby bus stops and live routes.
            </Text>

            <TouchableOpacity
              style={styles.allowButton}
              activeOpacity={0.85}
              onPress={async () => {
                const { status, canAskAgain } =
                  await Location.requestForegroundPermissionsAsync();
                if (status === 'granted') {
                  setShowPermissionModal(false);
                  getCurrentGPSLocation();
                } else if (!canAskAgain) {
                  Linking.openSettings();
                }
              }}
            >
              <Text style={styles.allowButtonText}>Allow</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.denyButton}
              activeOpacity={0.7}
              onPress={() => setShowPermissionModal(false)}
            >
              <Text style={styles.denyButtonText}>Not Now</Text>
            </TouchableOpacity>
          </LinearGradient>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  radiusCenterWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  radiusCenterDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#1A73E8',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.3,
    shadowRadius: 2,
    elevation: 4,
  },
  radiusLabelBadge: {
    marginTop: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(26, 115, 232, 0.35)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.15,
    shadowRadius: 2,
    elevation: 3,
  },
  radiusLabelText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#111827',
  },
  radiusControlStack: {
    position: 'absolute',
    left: 16,
    bottom: 32,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    alignItems: 'center',
    paddingVertical: 4,
    minWidth: 48,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.22,
    shadowRadius: 6,
    elevation: 6,
    zIndex: 25,
  },
  radiusControlBtn: {
    width: 44,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radiusControlDisabled: {
    opacity: 0.4,
  },
  radiusIndicatorBadge: {
    paddingVertical: 2,
    paddingHorizontal: 6,
  },
  radiusIndicatorText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#1A73E8',
  },
  dbStopMarker: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: '#0284C7',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 4,
    elevation: 5,
  },
  busMarkerWrap: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center' },
  busPulse: {
    position: 'absolute',
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 192, 0, 0.28)',
  },
  busLabelPill: {
    position: 'absolute',
    top: -2,
    zIndex: 3,
    backgroundColor: '#0F1C3F',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FFFFFF',
  },
  busLabelText: { color: '#FFFFFF', fontSize: 10, fontWeight: '700' },
  busHeadingArrow: {
    position: 'absolute',
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  bus3dBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#FFC000',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.45,
    shadowRadius: 5,
    elevation: 7,
    zIndex: 2,
  },
  container: { flex: 1, backgroundColor: '#fff' },
  map: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    width: '100%',
    height: '100%',
  },
  overlayWrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  card: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 12,
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    alignItems: 'center',
  },
  fieldRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  clearBtn: {
    paddingHorizontal: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  embeddedProfileButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F3F4F6',
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 6,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    overflow: 'hidden',
  },
  profileAvatarImg: {
    width: '100%',
    height: '100%',
  },
  iconColumn: { alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  dottedLine: {
    height: 16,
    borderWidth: 0.8,
    borderColor: '#999',
    borderStyle: 'dashed',
    marginVertical: 2,
  },
  inputColumn: { flex: 1, justifyContent: 'center' },
  input: { flex: 1, height: 34, fontSize: 14, color: '#333', paddingVertical: 0 },
  separator: { height: 1, backgroundColor: '#EEEEEE', marginVertical: 4 },
  gpsButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    alignSelf: 'flex-start',
    marginLeft: 12,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    elevation: 3,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
  },
  gpsText: { fontSize: 12, color: '#4285F4', fontWeight: '500', marginLeft: 4 },
  suggestionsContainer: {
    backgroundColor: '#FFFFFF',
    marginHorizontal: 12,
    marginTop: 6,
    borderRadius: 12,
    maxHeight: 240,
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 5,
    overflow: 'hidden',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
  },
  loadingText: {
    marginLeft: 10,
    fontSize: 13,
    color: '#666',
  },
  suggestionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F0F0F0',
  },
  itemIcon: { marginRight: 10 },
  suggestionText: { fontSize: 13.5, color: '#1F2937', flex: 1 },
  routingLoader: {
    position: 'absolute',
    bottom: 40,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
    elevation: 5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    zIndex: 20,
  },
  routingText: { fontSize: 13, color: '#333', marginLeft: 8, fontWeight: '500' },
  mapFabStack: {
    position: 'absolute',
    right: 16,
    bottom: 32,
    alignItems: 'flex-end',
    gap: 14,
    zIndex: 25,
  },
  directionsActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  notificationBellFab: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.22,
    shadowRadius: 6,
    elevation: 6,
  },
  notificationBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 19,
    height: 19,
    borderRadius: 9.5,
    paddingHorizontal: 4,
    backgroundColor: '#EF4444',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  notificationBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  gmapsFabSecondary: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.22,
    shadowRadius: 6,
    elevation: 6,
  },
  gmapsFabPrimary: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: '#1A73E8',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#1A73E8',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 8,
  },
  gmapsFabDisabled: {
    backgroundColor: '#F1F3F4',
    shadowColor: '#000',
    shadowOpacity: 0.14,
    elevation: 4,
  },
  notifModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 28, 63, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 18,
  },
  notifModalCard: {
    width: '100%',
    maxHeight: SCREEN_HEIGHT * 0.72,
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 18,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.28,
    shadowRadius: 18,
    elevation: 14,
  },
  notifModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  notifHeaderTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  notifModalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F1C3F',
  },
  notifHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  clearNotifsBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: '#FEE2E2',
  },
  clearNotifsText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#DC2626',
  },
  notifCloseBtn: {
    padding: 2,
  },
  notifSessionHint: {
    fontSize: 11.5,
    color: '#6B7280',
    marginBottom: 12,
  },
  emptyNotifWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 34,
    paddingHorizontal: 12,
    gap: 6,
  },
  emptyNotifTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#374151',
    marginTop: 4,
  },
  emptyNotifSubtitle: {
    fontSize: 12.5,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 18,
  },
  notifListScroll: {
    maxHeight: SCREEN_HEIGHT * 0.5,
  },
  notifListContent: {
    gap: 10,
    paddingBottom: 6,
  },
  notifItemCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  notifItemTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  notifTagPill: {
    backgroundColor: '#DBEAFE',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
  },
  notifTagText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1E44A5',
  },
  notifTimeText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  notifItemTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 2,
  },
  notifItemBody: {
    fontSize: 12.5,
    color: '#334155',
    lineHeight: 17.5,
  },
  notifItemHighlights: {
    marginTop: 5,
    fontSize: 11.5,
    color: '#1E44A5',
    fontWeight: '600',
  },
  anchoredPopoverWrapper: {
    position: 'absolute',
    alignItems: 'center',
    zIndex: 30,
  },
  popoverBubble: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    paddingVertical: 14,
    paddingHorizontal: 18,
    width: '100%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 16,
    elevation: 9,
  },
  popoverBodyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  popoverTextContainer: {
    flex: 1,
    paddingRight: 12,
  },
  popoverTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#1F2937',
    lineHeight: 20,
  },
  popoverCloseBtn: {
    padding: 2,
    marginRight: -4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  popoverTailContainer: {
    alignItems: 'center',
    marginTop: -1,
  },
  popoverTail: {
    width: 0,
    height: 0,
    backgroundColor: 'transparent',
    borderStyle: 'solid',
    borderLeftWidth: 10,
    borderRightWidth: 10,
    borderTopWidth: 11,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: '#FFFFFF',
  },
  modalBackdropContainer: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  fullModalSafe: {
    position: 'absolute',
    top: 60,
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.3,
    shadowRadius: 14,
    elevation: 20,
  },
  googleHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  googleHandleBar: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.4)',
  },
  googleCloseBtnModal: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.9)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  drawerBodyFlex: {
    flex: 1,
    justifyContent: 'space-between',
  },
  googleScrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 16,
    gap: 12,
  },
  googleProfileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 24,
    paddingVertical: 18,
    paddingHorizontal: 18,
  },
  googleAvatarWrapper: {
    position: 'relative',
    marginRight: 14,
  },
  googleAvatarImg: {
    width: 54,
    height: 54,
    borderRadius: 27,
  },
  googleAvatarPlaceholder: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleAvatarInitial: {
    color: '#1E44A5',
    fontSize: 22,
    fontWeight: 'bold',
  },
  googleEditBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    backgroundColor: '#0F1C3F',
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  googleProfileTextWrap: {
    flex: 1,
    justifyContent: 'center',
  },
  googleProfileName: {
    fontSize: 17,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  googleProfileEmail: {
    fontSize: 12.5,
    color: '#D0D8F0',
  },
  googleActionCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 24,
    padding: 18,
  },
  googleActionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  warningDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10B981',
    marginRight: 8,
  },
  googleActionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  googleActionDesc: {
    fontSize: 12.5,
    color: '#D0D8F0',
    lineHeight: 17,
    marginBottom: 14,
  },
  googleActionButton: {
    backgroundColor: '#FFFFFF',
    paddingVertical: 12,
    borderRadius: 22,
    alignItems: 'center',
  },
  googleActionButtonText: {
    color: '#1E44A5',
    fontSize: 14,
    fontWeight: '700',
  },
  googleMenuTextWrap: {
    flex: 1,
    marginLeft: 14,
  },
  googleSignOutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(239, 68, 68, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    paddingVertical: 16,
    paddingHorizontal: 18,
    borderRadius: 22,
    marginTop: 4,
  },
  googleSignOutTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FCA5A5',
  },
  drawerBottomTimerCard: {
    marginHorizontal: 16,
    marginBottom: 16,
    backgroundColor: 'rgba(15, 28, 63, 0.65)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.24)',
    borderRadius: 22,
    paddingVertical: 14,
    paddingHorizontal: 18,
    alignItems: 'center',
  },
  timerHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  timerLabel: {
    marginLeft: 6,
    fontSize: 12.5,
    fontWeight: '700',
    color: '#93C5FD',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  timerCountdownText: {
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.8,
    marginVertical: 2,
  },
  timerSubtitleText: {
    fontSize: 11.5,
    color: '#D0D8F0',
  },
  permissionBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 28, 63, 0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  permissionCard: {
    width: '100%',
    borderRadius: 28,
    padding: 26,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 20,
    elevation: 12,
  },
  permissionIconBox: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  permissionTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 8,
    textAlign: 'center',
  },
  permissionBody: {
    fontSize: 14,
    color: '#D0D8F0',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  allowButton: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    paddingVertical: 14,
    borderRadius: 30,
    alignItems: 'center',
    marginBottom: 10,
  },
  allowButtonText: {
    color: '#1E44A5',
    fontSize: 16,
    fontWeight: '600',
  },
  denyButton: {
    width: '100%',
    paddingVertical: 10,
    alignItems: 'center',
  },
  denyButtonText: {
    color: '#D0D8F0',
    fontSize: 14,
    fontWeight: '500',
  },
});