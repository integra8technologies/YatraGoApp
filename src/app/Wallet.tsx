// Wallet.tsx
import React, { useState, useRef, useCallback } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StatusBar,
  Modal,
  Animated,
  Dimensions,
  FlatList,
  TextInput,
  Alert,
  PanResponder,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useUser } from '@clerk/expo';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');
const BACKEND_API = (
  process.env.EXPO_PUBLIC_BACKEND_API || 'https://rethink-tug-barley.ngrok-free.dev'
).replace(/\/+$/, '');

interface InvoiceItem {
  id: string;
  month: string;
  amount: string;
  paidDate: string;
  expiryDate: string;
}

interface PaymentCard {
  id: string;
  last4: string;
  expiry: string;
  isDefault: boolean;
}

export default function WalletScreen() {
  const router = useRouter();
  const { user } = useUser();

  const [autoRenew, setAutoRenew] = useState(true);

  const [cards, setCards] = useState<PaymentCard[]>([
    { id: '1', last4: '4821', expiry: '08/28', isDefault: true },
  ]);

  const [showAddCardModal, setShowAddCardModal] = useState(false);
  const [cardNumber, setCardNumber] = useState('');
  const [cardExpiry, setCardExpiry] = useState('');
  const [cardCvv, setCardCvv] = useState('');

  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [loadingInvoices, setLoadingInvoices] = useState(false);

  const [showInvoicesModal, setShowInvoicesModal] = useState(false);
  const slideAnim = useRef(new Animated.Value(SCREEN_HEIGHT)).current;
  const backdropOpacity = useRef(new Animated.Value(0)).current;

  const fetchInvoices = useCallback(async () => {
    if (!user?.id) return;
    setLoadingInvoices(true);
    try {
      const res = await fetch(`${BACKEND_API}/api/transactions/${user.id}`);
      const data = await res.json();
      if (data.success && data.transactions) {
        const formatted: InvoiceItem[] = data.transactions.map((tx: any) => {
          const paid = new Date(tx.createdAt);
          const expiry = new Date(paid);
          if (tx.planType === 'annual') {
            expiry.setFullYear(expiry.getFullYear() + 1);
          } else {
            expiry.setMonth(expiry.getMonth() + 1);
          }
          return {
            id: tx._id,
            month: paid.toLocaleString('default', { month: 'long', year: 'numeric' }),
            amount: `LKR ${Number(tx.amountPaid).toFixed(2)}`,
            paidDate: paid.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
            expiryDate: expiry.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
          };
        });
        setInvoices(formatted);
      }
    } catch (error) {
      console.warn('Error fetching transactions:', error);
    } finally {
      setLoadingInvoices(false);
    }
  }, [user?.id]);

  const openInvoicesDrawer = () => {
    fetchInvoices();
    setShowInvoicesModal(true);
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

  const closeInvoicesDrawer = () => {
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
      setShowInvoicesModal(false);
    });
  };

  const invoicePanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderMove: (_, gestureState) => {
        if (gestureState.dy > 0) {
          slideAnim.setValue(gestureState.dy);
        }
      },
      onPanResponderRelease: (_, gestureState) => {
        if (gestureState.dy > 120 || gestureState.vy > 0.5) {
          closeInvoicesDrawer();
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

  const handleSaveCard = () => {
    if (cardNumber.length < 4 || !cardExpiry || !cardCvv) {
      Alert.alert('Invalid Details', 'Please fill in all valid card information.');
      return;
    }

    const newLast4 = cardNumber.slice(-4);
    const newCard: PaymentCard = {
      id: Date.now().toString(),
      last4: newLast4,
      expiry: cardExpiry,
      isDefault: cards.length === 0,
    };

    setCards([...cards, newCard]);
    setCardNumber('');
    setCardExpiry('');
    setCardCvv('');
    setShowAddCardModal(false);
    Alert.alert('Success', 'New payment method added successfully!');
  };

  return (
    <LinearGradient
      colors={['#5C8DF6', '#1E44A5', '#0F1C3F']}
      start={{ x: 1, y: 0 }}
      end={{ x: 0, y: 1 }}
      style={styles.container}
    >
      <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />

      <SafeAreaView style={{ flex: 1 }} edges={['top', 'left', 'right']}>
        <View style={styles.navBar}>
          <TouchableOpacity
            style={styles.backButton}
            activeOpacity={0.7}
            onPress={() => router.back()}
          >
            <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.navTitle}>YatraGo Wallet & Pass</Text>
          <View style={{ width: 38 }} />
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.passCard}>
            <View style={styles.passHeader}>
              <View style={styles.activeBadgeRow}>
                <View style={styles.greenDot} />
                <Text style={styles.passBadgeText}>ACTIVE PASS</Text>
              </View>
              <Text style={styles.passType}>Monthly Commuter Pass</Text>
            </View>

            <View style={styles.passDetailsRow}>
              <View>
                <Text style={styles.passLabel}>Renews On</Text>
                <Text style={styles.passValue}>Dec 16, 2026</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.passLabel}>Billing Price</Text>
                <Text style={styles.passValue}>LKR 499.99 / mo</Text>
              </View>
            </View>
          </View>

          <TouchableOpacity
            style={styles.menuRow}
            activeOpacity={0.8}
            onPress={openInvoicesDrawer}
          >
            <Ionicons name="receipt-outline" size={20} color="#FFFFFF" />
            <View style={styles.menuTextWrap}>
              <Text style={styles.menuTitle}>Billing & Invoices</Text>
              <Text style={styles.menuSubtitle}>View past paid months, receipts & dates</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#D0D8F0" />
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>

      <Modal
        visible={showAddCardModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowAddCardModal(false)}
      >
        <View style={styles.modalBackdropContainer}>
          <View style={styles.addCardPopup}>
            <View style={styles.addCardHeader}>
              <Text style={styles.addCardTitle}>Add Payment Card</Text>
              <TouchableOpacity onPress={() => setShowAddCardModal(false)}>
                <Ionicons name="close" size={22} color="#1F2937" />
              </TouchableOpacity>
            </View>

            <Text style={styles.inputLabel}>Card Number</Text>
            <TextInput
              style={styles.textInputBox}
              placeholder="4532 •••• •••• 4821"
              placeholderTextColor="#9CA3AF"
              keyboardType="number-pad"
              value={cardNumber}
              onChangeText={setCardNumber}
              maxLength={19}
            />

            <View style={styles.cardRowInputs}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.inputLabel}>Expiry Date</Text>
                <TextInput
                  style={styles.textInputBox}
                  placeholder="MM/YY"
                  placeholderTextColor="#9CA3AF"
                  value={cardExpiry}
                  onChangeText={setCardExpiry}
                  maxLength={5}
                />
              </View>
              <View style={{ flex: 1, marginLeft: 8 }}>
                <Text style={styles.inputLabel}>CVV</Text>
                <TextInput
                  style={styles.textInputBox}
                  placeholder="123"
                  placeholderTextColor="#9CA3AF"
                  keyboardType="number-pad"
                  secureTextEntry
                  value={cardCvv}
                  onChangeText={setCardCvv}
                  maxLength={4}
                />
              </View>
            </View>

            <TouchableOpacity style={styles.saveCardButton} activeOpacity={0.85} onPress={handleSaveCard}>
              <Text style={styles.saveCardButtonText}>Save Card</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={showInvoicesModal}
        transparent={true}
        animationType="none"
        onRequestClose={closeInvoicesDrawer}
      >
        <View style={styles.modalBackdropContainer}>
          <Animated.View
            style={[
              StyleSheet.absoluteFillObject,
              { backgroundColor: '#000000', opacity: backdropOpacity },
            ]}
          >
            <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={closeInvoicesDrawer} />
          </Animated.View>

          <Animated.View
            style={[
              styles.drawerSheet,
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
                <View {...invoicePanResponder.panHandlers} style={styles.drawerHeaderBar}>
                  <View style={styles.drawerHandleBar} />
                </View>

                <View style={styles.drawerTitleBox}>
                  <Text style={styles.drawerMainTitle}>Billing & Invoices</Text>
                  <Text style={styles.drawerSubtitle}>History of your monthly YatraGo subscription payments</Text>
                </View>

                <View style={{ flex: 1 }}>
                  <FlatList
                    data={invoices}
                    keyExtractor={(item) => item.id}
                    contentContainerStyle={styles.invoicesListContent}
                    showsVerticalScrollIndicator={true}
                    ListEmptyComponent={
                      loadingInvoices ? (
                        <View style={{ padding: 30, alignItems: 'center' }}>
                          <ActivityIndicator color="#FFFFFF" size="small" />
                          <Text style={{ color: '#D0D8F0', marginTop: 10, fontSize: 13 }}>Loading invoices...</Text>
                        </View>
                      ) : (
                        <View style={{ padding: 30, alignItems: 'center' }}>
                          <Ionicons name="receipt-outline" size={36} color="#D0D8F0" />
                          <Text style={{ color: '#FFFFFF', marginTop: 10, fontWeight: '600' }}>No Invoices Found</Text>
                          <Text style={{ color: '#D0D8F0', fontSize: 12, textAlign: 'center', marginTop: 4 }}>
                            Your paid subscription invoices will appear here.
                          </Text>
                        </View>
                      )
                    }
                    renderItem={({ item }) => (
                      <View style={styles.invoiceCard}>
                        <View style={styles.invoiceRowTop}>
                          <Text style={styles.invoiceMonth}>{item.month}</Text>
                          <Text style={styles.invoiceAmount}>{item.amount}</Text>
                        </View>
                        <View style={styles.invoiceDivider} />
                        <View style={styles.invoiceRowBottom}>
                          <View>
                            <Text style={styles.invoiceDetailLabel}>Paid Date</Text>
                            <Text style={styles.invoiceDetailValue}>{item.paidDate}</Text>
                          </View>
                          <View style={{ alignItems: 'flex-end' }}>
                            <Text style={styles.invoiceDetailLabel}>Valid Until</Text>
                            <Text style={styles.invoiceDetailValue}>{item.expiryDate}</Text>
                          </View>
                        </View>
                      </View>
                    )}
                  />
                </View>
              </SafeAreaView>
            </LinearGradient>
          </Animated.View>
        </View>
      </Modal>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  backButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  navTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 40,
    gap: 14,
  },
  passCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.2,
    shadowRadius: 10,
    elevation: 8,
  },
  passHeader: {
    marginBottom: 16,
  },
  activeBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  greenDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10B981',
    marginRight: 6,
  },
  passBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#10B981',
    letterSpacing: 0.5,
  },
  passType: {
    fontSize: 20,
    fontWeight: '800',
    color: '#111827',
  },
  passDetailsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  passLabel: {
    fontSize: 12,
    color: '#6B7280',
    marginBottom: 2,
  },
  passValue: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1F2937',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  cardItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
  },
  cardBrandIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  cardDetailsWrap: {
    flex: 1,
  },
  cardName: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  cardExpiry: {
    fontSize: 12,
    color: '#D0D8F0',
    marginTop: 1,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    paddingVertical: 16,
    paddingHorizontal: 18,
    borderRadius: 20,
  },
  menuTextWrap: {
    flex: 1,
    marginLeft: 14,
  },
  menuTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  menuSubtitle: {
    fontSize: 12,
    color: '#D0D8F0',
    marginTop: 1,
  },
  toggleBase: {
    width: 46,
    height: 26,
    borderRadius: 13,
    padding: 2,
    justifyContent: 'center',
  },
  toggleActiveBg: {
    backgroundColor: '#FFFFFF',
    alignItems: 'flex-end',
  },
  toggleInactiveBg: {
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
    alignItems: 'flex-start',
  },
  toggleKnob: {
    width: 22,
    height: 22,
    borderRadius: 11,
  },
  toggleKnobActive: {
    backgroundColor: '#1E44A5',
  },
  toggleKnobInactive: {
    backgroundColor: '#FFFFFF',
  },
  cancelPlanButton: {
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.4)',
    borderRadius: 20,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 10,
  },
  cancelPlanText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FCA5A5',
  },

  modalBackdropContainer: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  addCardPopup: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 22,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 15,
    elevation: 10,
  },
  addCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  addCardTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
  },
  inputLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#4B5563',
    marginBottom: 6,
  },
  textInputBox: {
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 44,
    fontSize: 14,
    color: '#1F2937',
    marginBottom: 14,
  },
  cardRowInputs: {
    flexDirection: 'row',
  },
  saveCardButton: {
    backgroundColor: '#1E44A5',
    borderRadius: 14,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  saveCardButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },

  drawerSheet: {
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
  drawerHeaderBar: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
  drawerHandleBar: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.4)',
  },
  drawerTitleBox: {
    paddingHorizontal: 20,
    marginBottom: 16,
  },
  drawerMainTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  drawerSubtitle: {
    fontSize: 13,
    color: '#D0D8F0',
  },
  invoicesListContent: {
    paddingHorizontal: 16,
    paddingBottom: 40,
    gap: 12,
  },
  invoiceCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 20,
    padding: 16,
  },
  invoiceRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  invoiceMonth: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  invoiceAmount: {
    fontSize: 16,
    fontWeight: '800',
    color: '#4ADE80',
  },
  invoiceDivider: {
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    marginBottom: 10,
  },
  invoiceRowBottom: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  invoiceDetailLabel: {
    fontSize: 11,
    color: '#A5B4FC',
    marginBottom: 2,
  },
  invoiceDetailValue: {
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
  },
});