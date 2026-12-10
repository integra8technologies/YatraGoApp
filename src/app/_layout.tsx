import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Animated,
  StyleSheet,
  View,
} from 'react-native';

import { ClerkProvider, useAuth } from '@clerk/expo';
import { tokenCache } from '@clerk/expo/token-cache';
import { Stack, router } from 'expo-router';

import Splash from './Splash';
import Subscription from './Subscription';

export default function RootLayout() {
  const publishableKey =
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;

  if (!publishableKey) {
    throw new Error(
      'Add EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY to your .env file'
    );
  }

  return (
    <ClerkProvider
      publishableKey={publishableKey}
      tokenCache={tokenCache}
    >
      <AppContent />
    </ClerkProvider>
  );
}

function AppContent() {
  const { isLoaded, isSignedIn } = useAuth();

  const [isReadyForApp, setIsReadyForApp] = useState(false);
  const [showStartupSplash, setShowStartupSplash] = useState(true);
  const [showMainScreen, setShowMainScreen] = useState(false);

  const splashOpacity = useRef(new Animated.Value(1)).current;
  const splashScale = useRef(new Animated.Value(0.85)).current;

  const contentOpacity = useRef(new Animated.Value(0)).current;
  const contentTranslateY = useRef(new Animated.Value(20)).current;

  const handleAccessExpired = useCallback(() => {
    setIsReadyForApp(false);
  }, []);

  useEffect(() => {
    if (!isLoaded) {
      return;
    }

    Animated.sequence([
      Animated.spring(splashScale, {
        toValue: 1,
        friction: 6,
        tension: 45,
        useNativeDriver: true,
      }),
      Animated.delay(700),
      Animated.parallel([
        Animated.timing(splashOpacity, {
          toValue: 0,
          duration: 500,
          useNativeDriver: true,
        }),
        Animated.timing(splashScale, {
          toValue: 1.08,
          duration: 500,
          useNativeDriver: true,
        }),
      ]),
    ]).start(() => {
      setShowStartupSplash(false);
      setShowMainScreen(true);

      Animated.parallel([
        Animated.timing(contentOpacity, {
          toValue: 1,
          duration: 500,
          useNativeDriver: true,
        }),
        Animated.timing(contentTranslateY, {
          toValue: 0,
          duration: 500,
          useNativeDriver: true,
        }),
      ]).start();
    });
  }, [
    isLoaded,
    splashOpacity,
    splashScale,
    contentOpacity,
    contentTranslateY,
  ]);

  useEffect(() => {
    if (isLoaded && !isSignedIn) {
      setIsReadyForApp(false);
    }
  }, [isLoaded, isSignedIn]);

  useEffect(() => {
    if (isLoaded && isSignedIn && isReadyForApp && showMainScreen) {
      router.replace('/map');
    }
  }, [isLoaded, isSignedIn, isReadyForApp, showMainScreen]);

  if (!isLoaded || showStartupSplash || !showMainScreen) {
    return (
      <View style={styles.splashContainer}>
        <Animated.Image
          source={require('../../assets/logo.png')}
          style={[
            styles.logo,
            {
              opacity: splashOpacity,
              transform: [
                {
                  scale: splashScale,
                },
              ],
            },
          ]}
        />
      </View>
    );
  }

  return (
    <Animated.View
      style={[
        styles.mainContainer,
        {
          opacity: contentOpacity,
          transform: [
            {
              translateY: contentTranslateY,
            },
          ],
        },
      ]}
    >
      {isReadyForApp && isSignedIn ? (
        <Stack
          screenOptions={{ headerShown: false }}
          screenListeners={{
            state: () => {
              // Keeps stack mounted cleanly while subscription checks run
            },
          }}
        />
      ) : isSignedIn ? (
        <Subscription
          onSubscribe={() => {
            setIsReadyForApp(true);
          }}
          onProfilePress={() => {
            console.log('Profile pressed');
          }}
        />
      ) : (
        <Splash
          onFinish={() => {
            setIsReadyForApp(false);
          }}
        />
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  splashContainer: {
    flex: 1,
    backgroundColor: '#0F1C3F',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: {
    width: 150,
    height: 150,
    borderRadius: 40,
    resizeMode: 'cover',
  },
  mainContainer: {
    flex: 1,
  },
});