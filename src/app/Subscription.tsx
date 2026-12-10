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
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useUser, useAuth } from '@clerk/expo';
import { WebView } from 'react-native-webview';

const BACKEND_API = (
  process.env.EXPO_PUBLIC_BACKEND_API || 'https://rethink-tug-barley.ngrok-free.dev'
).replace(/\/+$/, '');
const RETURN_URL = `${BACKEND_API}/api/payhere/return`;
const CANCEL_URL = `${BACKEND_API}/api/payhere/cancel`;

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
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [showSimulatorModal, setShowSimulatorModal] = useState(false);
  const [checkoutCompleted, setCheckoutCompleted] = useState(false);

  // Show a friendly message when the backend is offline or unreachable.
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
      // Intentionally do not log the caught fetch error. React Native LogBox
      // would otherwise display the low-level Java connection exception.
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

  const finalizeSubscriptionAfterReturn = async (orderRef: string) => {
    if (!user?.id || checkoutCompleted) return;
    setCheckoutCompleted(true);
    setCheckoutUrl(null);
    setShowSimulatorModal(false);
    setActionLoading(true);

    try {
      const res = await fetch(`${BACKEND_API}/api/subscription/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clerkId: user.id,
          planType: selectedPlan,
          orderId: orderRef,
        }),
      });

      const rawText = await res.text();
      let data: any = null;
      try {
        data = JSON.parse(rawText);
      } catch {
        setCheckoutCompleted(false);
        Alert.alert('Activation Error', `Unexpected server response (${res.status}).`);
        return;
      }

      if (res.ok) {
        Alert.alert('Payment Successful', 'Your YatraGo subscription is now active!');
        onSubscribe();
      } else {
        setCheckoutCompleted(false);
        Alert.alert('Activation Error', data?.error || 'Could not activate subscription.');
      }
    } catch {
      setCheckoutCompleted(false);
      showServerUnavailable();
    } finally {
      setActionLoading(false);
    }
  };

  const handleProceedToPayment = async () => {
    if (actionLoading) return;

    if (!user?.id) {
      Alert.alert('Account Error', 'User session not found. Please sign in again.');
      return;
    }

    setCheckoutCompleted(false);
    setActionLoading(true);

    try {
      const cfgRes = await fetch(`${BACKEND_API}/api/payhere/config`);
      const cfgRaw = await cfgRes.text();
      let useSimulator = false;
      try {
        const cfg = JSON.parse(cfgRaw);
        useSimulator = Boolean(cfg?.sandboxSimulator);
      } catch {
        useSimulator = false;
      }

      if (useSimulator) {
        setShowSimulatorModal(true);
        setActionLoading(false);
        return;
      }

      const email = encodeURIComponent(user.primaryEmailAddress?.emailAddress || '');
      const fullName = encodeURIComponent(user.fullName || '');
      const url = `${BACKEND_API}/api/payhere/checkout-page?clerkId=${encodeURIComponent(
        user.id
      )}&planType=${encodeURIComponent(selectedPlan)}&email=${email}&fullName=${fullName}`;

      setCheckoutUrl(url);
    } catch {
      showServerUnavailable();
    } finally {
      setActionLoading(false);
    }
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

  const planAmountText = selectedPlan === 'annual' ? 'LKR 4499.00' : 'LKR 499.99';
  const planLabelText = selectedPlan === 'annual' ? 'Annual Plan' : 'Monthly Plan';

  return (
    <LinearGradient
      colors={['#5C8DF6', '#1E44A5', '#0F1C3F']}
      start={{ x: 1, y: 0 }}
      end={{ x: 0, y: 1 }}
      style={styles.container}
    >
      {/* LOCAL SANDBOX SIMULATOR MODAL */}
      <Modal
        visible={showSimulatorModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowSimulatorModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.trialPopupCard}>
            <Text style={styles.trialPopupTitle}>Dev Payment Simulator</Text>
            <Text style={styles.trialPopupBody}>
              {planLabelText} ({planAmountText}) for YatraGo. Simulate a PayHere Sandbox callback to test your subscription and expiry date.
            </Text>

            <TouchableOpacity
              style={styles.trialButton}
              onPress={() =>
                finalizeSubscriptionAfterReturn(`SIM_${selectedPlan.toUpperCase()}_${Date.now()}`)
              }
            >
              <Text style={styles.trialButtonText}>Simulate Successful Payment</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.simDeclineButton}
              onPress={() => {
                setShowSimulatorModal(false);
                Alert.alert('Payment Declined', 'Simulated failed payment. Subscription not activated.');
                setActionLoading(false);
              }}
            >
              <Text style={styles.simDeclineText}>Simulate Failed Payment</Text>
            </TouchableOpacity>

            <TouchableOpacity onPress={() => { setShowSimulatorModal(false); setActionLoading(false); }}>
              <Text style={styles.simCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* PAYHERE SANDBOX WEBVIEW MODAL */}
      <Modal
        visible={Boolean(checkoutUrl)}
        animationType="slide"
        onRequestClose={() => { setCheckoutUrl(null); setActionLoading(false); }}
      >
        <SafeAreaView style={styles.webviewContainer}>
          <View style={styles.webviewHeader}>
            <Text style={styles.webviewTitle}>PayHere Sandbox Checkout</Text>
            <TouchableOpacity
              onPress={() => { setCheckoutUrl(null); setActionLoading(false); }}
              style={styles.webviewCloseBtn}
            >
              <Ionicons name="close" size={22} color="#111827" />
            </TouchableOpacity>
          </View>

          {checkoutUrl && (
            <WebView
              source={{ uri: checkoutUrl }}
              javaScriptEnabled
              domStorageEnabled
              onNavigationStateChange={(navState) => {
                const currentUrl = navState.url || '';
                if (currentUrl.startsWith(RETURN_URL)) {
                  finalizeSubscriptionAfterReturn(
                    `PAYHERE_${selectedPlan.toUpperCase()}_${Date.now()}`
                  );
                } else if (currentUrl.startsWith(CANCEL_URL)) {
                  setCheckoutUrl(null);
                  setActionLoading(false);
                  Alert.alert('Payment Canceled', 'Your payment was canceled.');
                }
              }}
            />
          )}
        </SafeAreaView>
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
            <View style={styles.badge}>
              <Text style={styles.badgeText}>BEST VALUE</Text>
            </View>

            <View>
              <Text style={styles.planTitle}>Monthly Plan</Text>
              <Text style={styles.planDescription}>Billed every month</Text>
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
            <View>
              <Text style={styles.planTitle}>Annual Plan</Text>
              <Text style={styles.planDescription}>Billed yearly</Text>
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
            onPress={handleProceedToPayment}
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
            Subscriptions automatically renew unless canceled. Cancel anytime in your wallet settings.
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
  simDeclineButton: {
    width: '100%',
    backgroundColor: '#FEE2E2',
    paddingVertical: 13,
    borderRadius: 30,
    alignItems: 'center',
    marginBottom: 12,
  },
  simDeclineText: { color: '#B91C1C', fontSize: 14, fontWeight: '700' },
  simCancelText: { color: '#6B7280', fontSize: 14, fontWeight: '600', marginTop: 4 },
  trialNoticeText: {
    fontSize: 11.5,
    color: '#9CA3AF',
    textAlign: 'center',
    lineHeight: 16,
  },

  webviewContainer: { flex: 1, backgroundColor: '#FFFFFF' },
  webviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  webviewTitle: { fontSize: 16, fontWeight: '700', color: '#111827' },
  webviewCloseBtn: { padding: 4 },
});