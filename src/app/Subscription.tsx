// Subscription.tsx
import React, { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Image,
  Modal,
  ActivityIndicator,
  Alert,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useUser, useAuth } from '@clerk/expo';

const BACKEND_API = (
  process.env.EXPO_PUBLIC_BACKEND_API || 'https://rethink-tug-barley.ngrok-free.dev'
).replace(/\/+$/, '');

type SimMethod = 'card' | 'lankaqr' | 'wallet';

interface SubscriptionProps {
  onSubscribe: () => void;
  onProfilePress?: () => void;
}

export default function Subscription({
  onSubscribe,
  onProfilePress,
}: SubscriptionProps) {
  const { user, isLoaded: isUserLoaded } = useUser();
  const { signOut } = useAuth();

  const [selectedPlan, setSelectedPlan] = useState<'monthly' | 'annual'>('annual');
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [showTrialPopup, setShowTrialPopup] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  // PayHere-style simulated gateway state
  const [showGatewayModal, setShowGatewayModal] = useState(false);
  const [simOrderId, setSimOrderId] = useState('');
  const [simMethod, setSimMethod] = useState<SimMethod>('card');
  const [simProcessing, setSimProcessing] = useState(false);

  const showServerUnavailable = useCallback(() => {
    Alert.alert(
      'Server Unavailable',
      'The YatraGo server is currently offline. Please try again later.',
      [{ text: 'OK' }]
    );
  }, []);

  const checkUserStatus = useCallback(async () => {
    if (!user?.id) {
      setLoadingStatus(false);
      return;
    }

    setLoadingStatus(true);

    try {
      const email = user.primaryEmailAddress?.emailAddress || '';
      const fullName = user.fullName || '';

      const res = await fetch(
        `${BACKEND_API}/api/user/status/${encodeURIComponent(user.id)}?email=${encodeURIComponent(email)}&fullName=${encodeURIComponent(fullName)}`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
        }
      );

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const data = await res.json();

      if (data.isSubActive || data.isTrialActive) {
        setShowTrialPopup(false);
        onSubscribe();
        return;
      }

      setShowTrialPopup(!data.trialUsed);
    } catch {
      setShowTrialPopup(false);
      showServerUnavailable();
    } finally {
      setLoadingStatus(false);
    }
  }, [user, onSubscribe, showServerUnavailable]);

  useEffect(() => {
    if (!isUserLoaded) return;

    if (user?.id) {
      checkUserStatus();
    } else {
      setLoadingStatus(false);
    }
  }, [isUserLoaded, user?.id, checkUserStatus]);

  const handleActivateTrial = async () => {
    if (actionLoading) return;

    if (!user?.id) {
      Alert.alert('Account Missing', 'User session is not ready yet. Please try again.');
      return;
    }

    setActionLoading(true);
    try {
      const res = await fetch(`${BACKEND_API}/api/subscription/start-trial`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clerkId: user.id }),
      });

      const rawText = await res.text();
      let data: any = null;
      try {
        data = JSON.parse(rawText);
      } catch {
        Alert.alert('Server Error', `Unexpected server response (${res.status}).`);
        return;
      }

      if (res.ok) {
        setShowTrialPopup(false);
        onSubscribe();
      } else {
        Alert.alert('Trial Unavailable', data?.error || 'Could not start 7-day free trial.');
      }
    } catch {
      showServerUnavailable();
    } finally {
      setActionLoading(false);
    }
  };

  const openSimulatedGateway = () => {
    if (actionLoading || simProcessing) return;

    if (!user?.id) {
      Alert.alert('Account Error', 'User session not found. Please sign in again.');
      return;
    }

    const generatedOrderId = `PH_SIM_${selectedPlan.toUpperCase()}_${Date.now()}`;
    setSimOrderId(generatedOrderId);
    setSimMethod('card');
    setShowGatewayModal(true);
  };

  const closeSimulatedGateway = () => {
    if (simProcessing) return;
    setShowGatewayModal(false);
  };

  const handleConfirmSimulatedPayment = async () => {
    if (!user?.id || simProcessing) return;

    setSimProcessing(true);
    setActionLoading(true);

    try {
      // Brief realistic PayHere checkout processing delay
      await new Promise((resolve) => setTimeout(resolve, 650));

      const paymentRef = `${simOrderId}_${simMethod.toUpperCase()}`;
      const res = await fetch(`${BACKEND_API}/api/subscription/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clerkId: user.id,
          planType: selectedPlan,
          orderId: paymentRef,
          simulated: true,
          method: simMethod,
        }),
      });

      const rawText = await res.text();
      let data: any = null;
      try {
        data = JSON.parse(rawText);
      } catch {
        Alert.alert('Activation Error', `Unexpected server response (${res.status}).`);
        return;
      }

      if (res.ok) {
        setShowGatewayModal(false);
        Alert.alert(
          'Simulated Payment Approved',
          `Order ${simOrderId} succeeded. Your ${
            selectedPlan === 'annual' ? 'Annual Plan' : 'Monthly Plan'
          } is now active.`
        );
        onSubscribe();
      } else {
        Alert.alert('Activation Error', data?.error || 'Could not activate subscription.');
      }
    } catch {
      showServerUnavailable();
    } finally {
      setSimProcessing(false);
      setActionLoading(false);
    }
  };

  const handleDeclineSimulatedPayment = () => {
    if (simProcessing) return;
    setShowGatewayModal(false);
    Alert.alert(
      'Simulated Payment Declined',
      `Order ${simOrderId} was declined (simulation only). No charge was made and your subscription was not activated.`
    );
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
    } catch (error) {
      console.error('Sign out error:', error);
      Alert.alert('Sign Out Error', 'Could not sign out cleanly. Please try again.');
    } finally {
      setSigningOut(false);
    }
  };

  if (loadingStatus) {
    return (
      <LinearGradient colors={['#5C8DF6', '#1E44A5', '#0F1C3F']} style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#FFFFFF" />
        <Text style={styles.loadingText}>Checking account status...</Text>
      </LinearGradient>
    );
  }

  const planAmountText = selectedPlan === 'annual' ? 'LKR 4,499.00' : 'LKR 499.99';
  const planLabelText =
    selectedPlan === 'annual'
      ? 'YatraGo Annual Pass (365 Days)'
      : 'YatraGo Monthly Pass (30 Days)';
  const customerEmail = user?.primaryEmailAddress?.emailAddress || 'commuter@yatrago.lk';
  const customerName = user?.fullName || 'YatraGo Commuter';

  return (
    <LinearGradient
      colors={['#5C8DF6', '#1E44A5', '#0F1C3F']}
      start={{ x: 1, y: 0 }}
      end={{ x: 0, y: 1 }}
      style={styles.container}
    >
      {/* PAYHERE-STYLE SIMULATED PAYMENT GATEWAY MODAL */}
      <Modal
        visible={showGatewayModal}
        transparent={true}
        animationType="slide"
        onRequestClose={closeSimulatedGateway}
      >
        <View style={styles.gatewayBackdrop}>
          <View style={styles.gatewayCard}>
            {/* Gateway Top Bar */}
            <View style={styles.gatewayHeader}>
              <View>
                <View style={styles.gatewayBrandRow}>
                  <Ionicons name="shield-checkmark" size={18} color="#1E44A5" />
                  <Text style={styles.gatewayBrandTitle}>PayHere Checkout (Simulated)</Text>
                </View>
                <Text style={styles.gatewaySubBadge}>
                  DEMO / SIMULATION ONLY • NO REAL CHARGE
                </Text>
              </View>

              <TouchableOpacity
                onPress={closeSimulatedGateway}
                style={styles.gatewayCloseBtn}
                disabled={simProcessing}
              >
                <Ionicons name="close" size={20} color="#374151" />
              </TouchableOpacity>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.gatewayScrollBody}
            >
              {/* Order Summary Box */}
              <View style={styles.orderSummaryBox}>
                <View style={styles.orderRow}>
                  <Text style={styles.orderMetaLabel}>Merchant</Text>
                  <Text style={styles.orderMetaValue}>YatraGo Sri Lanka</Text>
                </View>
                <View style={styles.orderRow}>
                  <Text style={styles.orderMetaLabel}>Order ID</Text>
                  <Text style={styles.orderMetaMono} numberOfLines={1}>
                    {simOrderId}
                  </Text>
                </View>
                <View style={styles.orderRow}>
                  <Text style={styles.orderMetaLabel}>Package</Text>
                  <Text style={styles.orderMetaValue}>{planLabelText}</Text>
                </View>
                <View style={styles.orderRow}>
                  <Text style={styles.orderMetaLabel}>Commuter</Text>
                  <Text style={styles.orderMetaValue} numberOfLines={1}>
                    {customerName} ({customerEmail})
                  </Text>
                </View>
                <View style={styles.orderDivider} />
                <View style={styles.orderTotalRow}>
                  <Text style={styles.orderTotalLabel}>Total Amount</Text>
                  <Text style={styles.orderTotalAmount}>{planAmountText}</Text>
                </View>
              </View>

              {/* Simulated Payment Method Selector */}
              <Text style={styles.sectionLabel}>Select Simulated Payment Method</Text>

              <TouchableOpacity
                style={[
                  styles.methodOption,
                  simMethod === 'card' && styles.methodOptionSelected,
                ]}
                activeOpacity={0.8}
                disabled={simProcessing}
                onPress={() => setSimMethod('card')}
              >
                <Ionicons
                  name="card-outline"
                  size={20}
                  color={simMethod === 'card' ? '#1E44A5' : '#4B5563'}
                />
                <View style={styles.methodTextWrap}>
                  <Text
                    style={[
                      styles.methodTitle,
                      simMethod === 'card' && styles.methodTitleSelected,
                    ]}
                  >
                    Visa / Mastercard (Demo Card •••• 4242)
                  </Text>
                  <Text style={styles.methodSubtitle}>3D-Secure simulated card authorization</Text>
                </View>
                <Ionicons
                  name={simMethod === 'card' ? 'radio-button-on' : 'radio-button-off'}
                  size={20}
                  color={simMethod === 'card' ? '#1E44A5' : '#9CA3AF'}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.methodOption,
                  simMethod === 'lankaqr' && styles.methodOptionSelected,
                ]}
                activeOpacity={0.8}
                disabled={simProcessing}
                onPress={() => setSimMethod('lankaqr')}
              >
                <Ionicons
                  name="qr-code-outline"
                  size={20}
                  color={simMethod === 'lankaqr' ? '#1E44A5' : '#4B5563'}
                />
                <View style={styles.methodTextWrap}>
                  <Text
                    style={[
                      styles.methodTitle,
                      simMethod === 'lankaqr' && styles.methodTitleSelected,
                    ]}
                  >
                    LankaQR / Bank Transfer (Simulated)
                  </Text>
                  <Text style={styles.methodSubtitle}>Instant QR payment confirmation simulation</Text>
                </View>
                <Ionicons
                  name={simMethod === 'lankaqr' ? 'radio-button-on' : 'radio-button-off'}
                  size={20}
                  color={simMethod === 'lankaqr' ? '#1E44A5' : '#9CA3AF'}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.methodOption,
                  simMethod === 'wallet' && styles.methodOptionSelected,
                ]}
                activeOpacity={0.8}
                disabled={simProcessing}
                onPress={() => setSimMethod('wallet')}
              >
                <Ionicons
                  name="wallet-outline"
                  size={20}
                  color={simMethod === 'wallet' ? '#1E44A5' : '#4B5563'}
                />
                <View style={styles.methodTextWrap}>
                  <Text
                    style={[
                      styles.methodTitle,
                      simMethod === 'wallet' && styles.methodTitleSelected,
                    ]}
                  >
                    Mobile Wallet / iPay (Simulated)
                  </Text>
                  <Text style={styles.methodSubtitle}>Local Sri Lankan wallet checkout simulation</Text>
                </View>
                <Ionicons
                  name={simMethod === 'wallet' ? 'radio-button-on' : 'radio-button-off'}
                  size={20}
                  color={simMethod === 'wallet' ? '#1E44A5' : '#9CA3AF'}
                />
              </TouchableOpacity>

              {/* Simulation Action Buttons */}
              <TouchableOpacity
                style={[styles.payApproveBtn, simProcessing && styles.btnDisabled]}
                activeOpacity={0.85}
                disabled={simProcessing}
                onPress={handleConfirmSimulatedPayment}
              >
                {simProcessing ? (
                  <View style={styles.processingRow}>
                    <ActivityIndicator size="small" color="#FFFFFF" />
                    <Text style={styles.payApproveText}>Processing Simulated Payment...</Text>
                  </View>
                ) : (
                  <Text style={styles.payApproveText}>Pay {planAmountText} (Simulate Success)</Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.payDeclineBtn, simProcessing && styles.btnDisabled]}
                activeOpacity={0.85}
                disabled={simProcessing}
                onPress={handleDeclineSimulatedPayment}
              >
                <Text style={styles.payDeclineText}>Simulate Failed / Declined Payment</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.payCancelLinkBtn}
                disabled={simProcessing}
                onPress={closeSimulatedGateway}
              >
                <Text style={styles.simCancelText}>Cancel & Return to Plans</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* MANDATORY 7-DAY TRIAL POPUP */}
      <Modal
        visible={showTrialPopup}
        transparent={true}
        animationType="fade"
        onRequestClose={() => {}}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.trialPopupCard}>
            <View style={styles.trialIconBadge}>
              <Ionicons name="gift-outline" size={32} color="#1E44A5" />
            </View>

            <Text style={styles.trialPopupTitle}>Start Your 7-Day Free Trial!</Text>
            <Text style={styles.trialPopupBody}>
              Welcome to YatraGo! Enjoy full access to real-time bus tracking, nearby bus stop detection, and live routes completely free for your first 7 days.
            </Text>

            <TouchableOpacity
              style={styles.trialButton}
              activeOpacity={0.85}
              onPress={handleActivateTrial}
              disabled={actionLoading}
            >
              {actionLoading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.trialButtonText}>Use 7 Days Free Trial</Text>
              )}
            </TouchableOpacity>

            <Text style={styles.trialNoticeText}>
              No credit card required right now. Trial expires automatically after 7 days.
            </Text>
          </View>
        </View>
      </Modal>

      <SafeAreaView style={styles.safeArea}>
        <View style={styles.topBar}>
          <TouchableOpacity
            style={styles.signOutButton}
            onPress={handleSignOut}
            activeOpacity={0.8}
            disabled={signingOut}
          >
            <Ionicons name="log-out-outline" size={18} color="#FFFFFF" />
            <Text style={styles.signOutText}>
              {signingOut ? 'Signing Out...' : 'Sign Out'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.userBadge}
            onPress={onProfilePress}
            activeOpacity={0.8}
          >
            {user?.imageUrl ? (
              <Image source={{ uri: user.imageUrl }} style={styles.profileImage} />
            ) : (
              <Ionicons name="person-circle" size={22} color="#FFFFFF" />
            )}
            <Text style={styles.userEmailText}>Signed In</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.header}>
          <Text style={styles.title}>Unlock Full Access</Text>
          <Text style={styles.subtitle}>
            Your trial has expired. Choose a subscription plan to continue tracking buses in real-time.
          </Text>
        </View>

        <View style={styles.plansContainer}>
          <TouchableOpacity
            style={[
              styles.planCard,
              selectedPlan === 'monthly' && styles.selectedCard,
            ]}
            onPress={() => setSelectedPlan('monthly')}
            activeOpacity={0.8}
          >
            <View>
              <Text style={styles.planTitle}>Monthly Plan</Text>
              <Text style={styles.planDescription}>Billed every month (30 days)</Text>
            </View>

            <View style={styles.priceContainer}>
              <Text style={styles.price}>LKR 499.99</Text>
              <Text style={styles.duration}>/ month</Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.planCard,
              selectedPlan === 'annual' && styles.selectedCard,
            ]}
            onPress={() => setSelectedPlan('annual')}
            activeOpacity={0.8}
          >
            <View style={styles.badge}>
              <Text style={styles.badgeText}>BEST VALUE</Text>
            </View>

            <View>
              <Text style={styles.planTitle}>Annual Plan</Text>
              <Text style={styles.planDescription}>Billed yearly (365 days)</Text>
            </View>

            <View style={styles.priceContainer}>
              <Text style={styles.price}>LKR 4499.00</Text>
              <Text style={styles.duration}>/ annual</Text>
            </View>
          </TouchableOpacity>
        </View>

        <View style={styles.footer}>
          <TouchableOpacity
            style={styles.continueButton}
            onPress={openSimulatedGateway}
            activeOpacity={0.8}
            disabled={actionLoading}
          >
            {actionLoading ? (
              <ActivityIndicator color="#333333" />
            ) : (
              <>
                <Text style={styles.continueButtonText}>Proceed to Payment</Text>
                <Ionicons
                  name="arrow-forward"
                  size={20}
                  color="#333333"
                  style={styles.buttonIcon}
                />
              </>
            )}
          </TouchableOpacity>

          <Text style={styles.termsText}>
            Simulated PayHere checkout for testing & demonstration. Subscriptions automatically renew unless canceled.
          </Text>
        </View>
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingText: { color: '#FFFFFF', marginTop: 12, fontSize: 14 },
  safeArea: {
    flex: 1,
    paddingHorizontal: 24,
    justifyContent: 'space-between',
    paddingVertical: 20,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    width: '100%',
    marginTop: 10,
    zIndex: 10,
  },
  signOutButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 20,
  },
  signOutText: { color: '#FFFFFF', fontSize: 12, fontWeight: '600', marginLeft: 6 },
  userBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  profileImage: { width: 22, height: 22, borderRadius: 11 },
  userEmailText: { color: '#FFFFFF', fontSize: 12, marginLeft: 6, fontWeight: '600' },
  header: { marginTop: 10, alignItems: 'center' },
  title: { fontSize: 32, fontWeight: 'bold', color: '#FFFFFF', textAlign: 'center', marginBottom: 12 },
  subtitle: { fontSize: 15, color: '#D0D8F0', textAlign: 'center', lineHeight: 22, paddingHorizontal: 10 },
  plansContainer: { gap: 16 },
  planCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: 20,
    padding: 20,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  selectedCard: { backgroundColor: 'rgba(255, 255, 255, 0.20)', borderColor: '#FFFFFF' },
  badge: {
    position: 'absolute',
    top: -12,
    right: 20,
    backgroundColor: '#FFD700',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 10,
  },
  badgeText: { fontSize: 10, fontWeight: 'bold', color: '#333333' },
  planTitle: { fontSize: 20, fontWeight: 'bold', color: '#FFFFFF', marginBottom: 4 },
  planDescription: { fontSize: 13, color: '#A0B0C0' },
  priceContainer: { alignItems: 'flex-end' },
  price: { fontSize: 24, fontWeight: 'bold', color: '#FFFFFF' },
  duration: { fontSize: 12, color: '#A0B0C0' },
  footer: { marginBottom: 10 },
  continueButton: {
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    borderRadius: 30,
    marginBottom: 16,
  },
  continueButtonText: { fontSize: 18, fontWeight: '600', color: '#333333' },
  buttonIcon: { marginLeft: 8 },
  termsText: { fontSize: 12, color: '#A0B0C0', textAlign: 'center', lineHeight: 16, paddingHorizontal: 20 },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 28, 63, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  trialPopupCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 28,
    padding: 26,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 20,
    elevation: 15,
  },
  trialIconBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#E6F4FE',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  trialPopupTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#111827',
    textAlign: 'center',
    marginBottom: 10,
  },
  trialPopupBody: {
    fontSize: 14,
    color: '#4B5563',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  trialButton: {
    width: '100%',
    backgroundColor: '#1E44A5',
    paddingVertical: 15,
    borderRadius: 30,
    alignItems: 'center',
    marginBottom: 12,
  },
  trialButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  simCancelText: { color: '#6B7280', fontSize: 14, fontWeight: '600', marginTop: 4 },
  trialNoticeText: {
    fontSize: 11.5,
    color: '#9CA3AF',
    textAlign: 'center',
    lineHeight: 16,
  },

  // Simulated Gateway Styles
  gatewayBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 28, 63, 0.88)',
    justifyContent: 'flex-end',
  },
  gatewayCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    maxHeight: '90%',
    paddingTop: 18,
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  gatewayHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  gatewayBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  gatewayBrandTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F1C3F',
  },
  gatewaySubBadge: {
    marginTop: 4,
    fontSize: 10.5,
    fontWeight: '700',
    color: '#1E44A5',
    letterSpacing: 0.4,
  },
  gatewayCloseBtn: {
    padding: 4,
  },
  gatewayScrollBody: {
    paddingTop: 14,
    paddingBottom: 10,
  },
  orderSummaryBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 14,
    marginBottom: 16,
    gap: 8,
  },
  orderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  orderMetaLabel: {
    fontSize: 12.5,
    color: '#64748B',
    fontWeight: '600',
  },
  orderMetaValue: {
    fontSize: 12.5,
    color: '#0F172A',
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'right',
  },
  orderMetaMono: {
    fontSize: 11.5,
    color: '#1E44A5',
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'right',
  },
  orderDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 4,
  },
  orderTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  orderTotalLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  orderTotalAmount: {
    fontSize: 18,
    fontWeight: '800',
    color: '#1E44A5',
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
    marginBottom: 10,
  },
  methodOption: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
    backgroundColor: '#FFFFFF',
    gap: 10,
  },
  methodOptionSelected: {
    borderColor: '#1E44A5',
    backgroundColor: '#EFF6FF',
  },
  methodTextWrap: {
    flex: 1,
  },
  methodTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#1F2937',
  },
  methodTitleSelected: {
    color: '#1E44A5',
  },
  methodSubtitle: {
    fontSize: 11.5,
    color: '#6B7280',
    marginTop: 2,
  },
  payApproveBtn: {
    marginTop: 8,
    backgroundColor: '#1E44A5',
    paddingVertical: 15,
    borderRadius: 30,
    alignItems: 'center',
    marginBottom: 10,
  },
  payApproveText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  processingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  payDeclineBtn: {
    backgroundColor: '#FEE2E2',
    paddingVertical: 13,
    borderRadius: 30,
    alignItems: 'center',
    marginBottom: 8,
  },
  payDeclineText: {
    color: '#B91C1C',
    fontSize: 13.5,
    fontWeight: '700',
  },
  payCancelLinkBtn: {
    alignItems: 'center',
    paddingVertical: 6,
  },
  btnDisabled: {
    opacity: 0.6,
  },
});