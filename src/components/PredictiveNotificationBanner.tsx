// src/components/PredictiveNotificationBanner.tsx
import React, { useEffect, useRef } from 'react';
import {
  Animated,
  PanResponder,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type {
  PredictiveBannerData,
  PredictiveNotificationType,
} from '@/utils/predictiveNotifications';

interface PredictiveNotificationBannerProps {
  banner: PredictiveBannerData | null;
  onDismiss: () => void;
}

const TYPE_META: Record<
  PredictiveNotificationType,
  { label: string; icon: keyof typeof Ionicons.glyphMap; accent: string }
> = {
  welcome: {
    label: 'YATRAGO LIVE',
    icon: 'sparkles',
    accent: '#60A5FA',
  },
  destination_stops: {
    label: 'ROUTE STOPS',
    icon: 'map-outline',
    accent: '#34D399',
  },
  stop_arrivals: {
    label: 'BUS ARRIVALS',
    icon: 'bus',
    accent: '#FBBF24',
  },
  no_buses: {
    label: 'STOP MONITOR',
    icon: 'time-outline',
    accent: '#94A3B8',
  },
};

export function PredictiveNotificationBanner({
  banner,
  onDismiss,
}: PredictiveNotificationBannerProps) {
  const insets = useSafeAreaInsets();
  const translateY = useRef(new Animated.Value(-160)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDismissRef = useRef(onDismiss);

  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }

    if (!banner) {
      Animated.parallel([
        Animated.timing(translateY, {
          toValue: -160,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
      ]).start();
      return;
    }

    translateY.setValue(-140);
    opacity.setValue(0);

    Animated.parallel([
      Animated.spring(translateY, {
        toValue: 0,
        friction: 8,
        tension: 60,
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 220,
        useNativeDriver: true,
      }),
    ]).start();

    const durationMs =
      banner.notification.notificationType === 'stop_arrivals' ? 11000 : 8000;

    dismissTimerRef.current = setTimeout(() => {
      onDismissRef.current();
    }, durationMs);

    return () => {
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
    };
  }, [banner, opacity, translateY]);

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dy) > 8,
      onPanResponderMove: (_, gesture) => {
        if (gesture.dy < 0) {
          translateY.setValue(gesture.dy);
        }
      },
      onPanResponderRelease: (_, gesture) => {
        if (gesture.dy < -32 || gesture.vy < -0.4) {
          onDismissRef.current();
        } else {
          Animated.spring(translateY, {
            toValue: 0,
            friction: 8,
            useNativeDriver: true,
          }).start();
        }
      },
    })
  ).current;

  if (!banner) return null;

  const { notification, arrivals } = banner;
  const meta = TYPE_META[notification.notificationType] || TYPE_META.welcome;
  const hasArrivals = Array.isArray(arrivals) && arrivals.length > 0;
  const isHighPriority = notification.priority === 'high';

  return (
    <View
      style={[styles.wrapper, { paddingTop: Math.max(insets.top, 10) + 4 }]}
      pointerEvents="box-none"
    >
      <Animated.View
        {...panResponder.panHandlers}
        style={[
          styles.card,
          isHighPriority && styles.cardHighPriority,
          {
            opacity,
            transform: [{ translateY }],
          },
        ]}
      >
        <View style={styles.topRow}>
          <View style={styles.badgeRow}>
            <View style={[styles.iconPill, { backgroundColor: `${meta.accent}22` }]}>
              <Ionicons name={meta.icon} size={14} color={meta.accent} />
            </View>
            <Text style={[styles.badgeText, { color: meta.accent }]}>{meta.label}</Text>
            {isHighPriority && <View style={styles.liveDot} />}
          </View>

          <TouchableOpacity
            style={styles.closeBtn}
            onPress={onDismiss}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityLabel="Dismiss notification"
          >
            <Ionicons name="close" size={16} color="#CBD5E1" />
          </TouchableOpacity>
        </View>

        <Text style={styles.titleText} numberOfLines={2}>
          {notification.title}
        </Text>
        <Text style={styles.bodyText} numberOfLines={3}>
          {notification.body}
        </Text>

        {hasArrivals ? (
          <View style={styles.arrivalsList}>
            {arrivals.slice(0, 3).map((bus, idx) => (
              <View key={`${bus.busId}-${idx}`} style={styles.arrivalRow}>
                <View style={styles.busTag}>
                  <Text style={styles.busTagText}>Bus {bus.busNumber}</Text>
                </View>
                <Text style={styles.arrivalMetaText} numberOfLines={1}>
                  {bus.etaMinutes} min ({bus.predictedArrivalTime}) • {bus.distanceText} •{' '}
                  {bus.speedKmh} km/h
                </Text>
              </View>
            ))}
          </View>
        ) : (
          Array.isArray(notification.highlights) &&
          notification.highlights.length > 0 && (
            <View style={styles.highlightsList}>
              {notification.highlights.slice(0, 3).map((line, idx) => (
                <Text key={`hl-${idx}`} style={styles.highlightText} numberOfLines={1}>
                  • {line}
                </Text>
              ))}
            </View>
          )
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 12,
    zIndex: 60,
  },
  card: {
    backgroundColor: 'rgba(15, 28, 63, 0.96)',
    borderRadius: 18,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: 'rgba(96, 165, 250, 0.35)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.28,
    shadowRadius: 14,
    elevation: 12,
  },
  cardHighPriority: {
    borderColor: 'rgba(251, 191, 36, 0.65)',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconPill: {
    width: 22,
    height: 22,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#FBBF24',
  },
  closeBtn: {
    padding: 2,
  },
  titleText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '700',
    marginBottom: 2,
  },
  bodyText: {
    color: '#E2E8F0',
    fontSize: 12.5,
    lineHeight: 17.5,
  },
  arrivalsList: {
    marginTop: 8,
    gap: 5,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.12)',
    paddingTop: 7,
  },
  arrivalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  busTag: {
    backgroundColor: '#FFC000',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  busTagText: {
    color: '#0F1C3F',
    fontSize: 11,
    fontWeight: '800',
  },
  arrivalMetaText: {
    flex: 1,
    color: '#F8FAFC',
    fontSize: 11.5,
    fontWeight: '600',
  },
  highlightsList: {
    marginTop: 6,
    gap: 2,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.1)',
    paddingTop: 6,
  },
  highlightText: {
    color: '#BAE6FD',
    fontSize: 11.5,
    fontWeight: '500',
  },
});
