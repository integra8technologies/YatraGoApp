// src/components/CornerSpeakerControl.tsx
import React, { useEffect, useRef } from 'react';
import {
  Animated,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

interface CornerSpeakerControlProps {
  visible: boolean;
  isSpeaking: boolean;
  onStop: () => void;
  onReplay: () => void;
}

const BUTTON_SIZE = 52;

export function CornerSpeakerControl({
  visible,
  isSpeaking,
  onStop,
  onReplay,
}: CornerSpeakerControlProps) {
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!visible || !isSpeaking) {
      pulseAnim.setValue(1);
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.08,
          duration: 550,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 550,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();

    return () => {
      loop.stop();
    };
  }, [visible, isSpeaking, pulseAnim]);

  if (!visible) return null;

  return (
    <Animated.View
      style={[
        styles.container,
        { transform: [{ scale: pulseAnim }] },
      ]}
    >
      <TouchableOpacity
        style={[styles.button, isSpeaking ? styles.buttonActive : styles.buttonIdle]}
        activeOpacity={0.85}
        onPress={isSpeaking ? onStop : onReplay}
        accessibilityLabel={
          isSpeaking ? 'Stop spoken notification' : 'Replay last spoken notification'
        }
      >
        <View style={styles.iconWrap}>
          <Ionicons
            name={isSpeaking ? 'volume-high' : 'volume-medium-outline'}
            size={21}
            color={isSpeaking ? '#0F1C3F' : '#FFFFFF'}
          />
        </View>
        <Text style={[styles.label, isSpeaking ? styles.labelActive : styles.labelIdle]}>
          {isSpeaking ? 'Stop' : 'Replay'}
        </Text>
      </TouchableOpacity>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    right: 16,
    bottom: 166,
    zIndex: 28,
  },
  button: {
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    borderRadius: BUTTON_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 8,
  },
  buttonActive: {
    backgroundColor: '#FFC000',
    borderColor: '#FFFFFF',
  },
  buttonIdle: {
    backgroundColor: '#0F1C3F',
    borderColor: 'rgba(96, 165, 250, 0.55)',
  },
  iconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    lineHeight: 20,
  },
  label: {
    fontSize: 9.5,
    fontWeight: '800',
    marginTop: 1,
  },
  labelActive: {
    color: '#0F1C3F',
  },
  labelIdle: {
    color: '#FFFFFF',
  },
});