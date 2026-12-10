// src/components/LanguageDeliveryModal.tsx
import React from 'react';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import type {
  DeliveryMode,
  NotificationLanguage,
  PredictiveNotificationPayload,
} from '@/utils/predictiveNotifications';

interface LanguageDeliveryModalProps {
  visible: boolean;
  step: 'language' | 'delivery' | null;
  selectedLanguage: NotificationLanguage;
  deliveryMode: DeliveryMode;
  welcomeNotification: PredictiveNotificationPayload | null;
  loadingPrompt: boolean;
  onSelectLanguage: (lang: NotificationLanguage) => void;
  onSelectDeliveryMode: (mode: DeliveryMode) => void;
  onBackToLanguage: () => void;
  onClose: () => void;
}

const LANGUAGE_OPTIONS: {
  code: NotificationLanguage;
  title: string;
  subtitle: string;
}[] = [
  { code: 'en', title: 'English', subtitle: 'en-US • English Alerts' },
  { code: 'si', title: 'සිංහල (Sinhala)', subtitle: 'si-LK • සිංහල දැනුම්දීම්' },
  { code: 'ta', title: 'தமிழ் (Tamil)', subtitle: 'ta-LK • தமிழ் அறிவிப்புகள்' },
];

export function LanguageDeliveryModal({
  visible,
  step,
  selectedLanguage,
  deliveryMode,
  welcomeNotification,
  loadingPrompt,
  onSelectLanguage,
  onSelectDeliveryMode,
  onBackToLanguage,
  onClose,
}: LanguageDeliveryModalProps) {
  if (!visible || !step) return null;

  const welcomeTitle = welcomeNotification?.title || 'Welcome back!';
  const promptText =
    step === 'language'
      ? welcomeNotification?.languagePrompt ||
        'Choose your preferred language: English, Sinhala, or Tamil.'
      : welcomeNotification?.deliveryPrompt ||
        'Choose how you want alerts delivered: Notification or Voice.';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <LinearGradient
          colors={['#1E44A5', '#0F1C3F']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.card}
        >
          <View style={styles.headerRow}>
            <View style={styles.badge}>
              <Ionicons
                name={step === 'language' ? 'language' : 'notifications-outline'}
                size={15}
                color="#93C5FD"
              />
              <Text style={styles.badgeText}>
                {step === 'language' ? 'STEP 1 • LANGUAGE' : 'STEP 2 • DELIVERY MODE'}
              </Text>
            </View>

            <TouchableOpacity
              style={styles.closeBtn}
              onPress={onClose}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityLabel="Close welcome prompt"
            >
              <Ionicons name="close" size={18} color="#CBD5E1" />
            </TouchableOpacity>
          </View>

          <Text style={styles.welcomeTitle}>{welcomeTitle}</Text>
          {welcomeNotification?.body ? (
            <Text style={styles.welcomeBody}>{welcomeNotification.body}</Text>
          ) : null}

          <View style={styles.promptDivider} />
          <Text style={styles.promptText}>{promptText}</Text>

          {loadingPrompt ? (
            <View style={styles.loadingWrap}>
              <ActivityIndicator size="small" color="#93C5FD" />
              <Text style={styles.loadingText}>Preparing localized greeting...</Text>
            </View>
          ) : step === 'language' ? (
            <View style={styles.optionsWrap}>
              {LANGUAGE_OPTIONS.map((opt) => {
                const active = selectedLanguage === opt.code;
                return (
                  <TouchableOpacity
                    key={opt.code}
                    style={[styles.optionCard, active && styles.optionCardActive]}
                    activeOpacity={0.85}
                    onPress={() => onSelectLanguage(opt.code)}
                  >
                    <View style={styles.optionTextWrap}>
                      <Text style={styles.optionTitle}>{opt.title}</Text>
                      <Text style={styles.optionSubtitle}>{opt.subtitle}</Text>
                    </View>
                    <Ionicons
                      name={active ? 'checkmark-circle' : 'chevron-forward'}
                      size={20}
                      color={active ? '#FFC000' : '#93C5FD'}
                    />
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : (
            <View style={styles.optionsWrap}>
              <TouchableOpacity
                style={[
                  styles.optionCard,
                  deliveryMode === 'notification' && styles.optionCardActive,
                ]}
                activeOpacity={0.85}
                onPress={() => onSelectDeliveryMode('notification')}
              >
                <View style={styles.modeIconBox}>
                  <Ionicons name="notifications" size={20} color="#60A5FA" />
                </View>
                <View style={styles.optionTextWrap}>
                  <Text style={styles.optionTitle}>Notification</Text>
                  <Text style={styles.optionSubtitle}>
                    Show predictive push banners on screen
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color="#93C5FD" />
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.optionCard,
                  deliveryMode === 'voice' && styles.optionCardActive,
                ]}
                activeOpacity={0.85}
                onPress={() => onSelectDeliveryMode('voice')}
              >
                <View style={styles.modeIconBox}>
                  <Ionicons name="volume-high" size={20} color="#FBBF24" />
                </View>
                <View style={styles.optionTextWrap}>
                  <Text style={styles.optionTitle}>Voice</Text>
                  <Text style={styles.optionSubtitle}>
                    Speak live stops & bus arrivals aloud
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color="#93C5FD" />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.backBtn}
                activeOpacity={0.75}
                onPress={onBackToLanguage}
              >
                <Ionicons name="arrow-back" size={14} color="#BAE6FD" />
                <Text style={styles.backBtnText}>Change language</Text>
              </TouchableOpacity>
            </View>
          )}
        </LinearGradient>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 28, 63, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 22,
  },
  card: {
    width: '100%',
    borderRadius: 26,
    padding: 22,
    borderWidth: 1,
    borderColor: 'rgba(147, 197, 253, 0.3)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.35,
    shadowRadius: 20,
    elevation: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  badgeText: {
    color: '#BAE6FD',
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  closeBtn: {
    padding: 4,
  },
  welcomeTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 6,
  },
  welcomeBody: {
    color: '#DBEAFE',
    fontSize: 13.5,
    lineHeight: 19,
  },
  promptDivider: {
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    marginVertical: 14,
  },
  promptText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
    marginBottom: 12,
  },
  loadingWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 24,
  },
  loadingText: {
    color: '#DBEAFE',
    fontSize: 13,
    fontWeight: '500',
  },
  optionsWrap: {
    gap: 10,
  },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 16,
    paddingVertical: 13,
    paddingHorizontal: 14,
    gap: 12,
  },
  optionCardActive: {
    borderColor: '#FFC000',
    backgroundColor: 'rgba(255, 192, 0, 0.14)',
  },
  modeIconBox: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(15, 28, 63, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionTextWrap: {
    flex: 1,
  },
  optionTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  optionSubtitle: {
    color: '#CBD5E1',
    fontSize: 12,
    marginTop: 2,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: 6,
    paddingVertical: 8,
    marginTop: 4,
  },
  backBtnText: {
    color: '#BAE6FD',
    fontSize: 13,
    fontWeight: '600',
  },
});
