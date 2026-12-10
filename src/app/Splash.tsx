import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSignUp, useSignIn, useAuth } from '@clerk/expo';
import { Ionicons } from '@expo/vector-icons';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Splash({ onFinish }: { onFinish: () => void }) {
  const scaleAnim = useRef(new Animated.Value(0)).current;
  const translateYAnim = useRef(new Animated.Value(0)).current;
  const uiOpacity = useRef(new Animated.Value(0)).current;

  // Minimalist Frosted Blue Alert
  const alertSlide = useRef(new Animated.Value(-100)).current;
  const alertOpacity = useRef(new Animated.Value(0)).current;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [alertState, setAlertState] = useState<{
    visible: boolean;
    message: string;
    type: 'error' | 'success';
  }>({ visible: false, message: '', type: 'error' });

  const showAlert = (message: string, type: 'error' | 'success' = 'error') => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setAlertState({ visible: true, message, type });

    Animated.parallel([
      Animated.spring(alertSlide, {
        toValue: Platform.OS === 'ios' ? 54 : 38,
        friction: 8,
        tension: 55,
        useNativeDriver: true,
      }),
      Animated.timing(alertOpacity, {
        toValue: 1,
        duration: 220,
        useNativeDriver: true,
      }),
    ]).start();

    timerRef.current = setTimeout(() => {
      Animated.parallel([
        Animated.timing(alertSlide, {
          toValue: -100,
          duration: 250,
          useNativeDriver: true,
        }),
        Animated.timing(alertOpacity, {
          toValue: 0,
          duration: 220,
          useNativeDriver: true,
        }),
      ]).start(() => setAlertState((prev) => ({ ...prev, visible: false })));
    }, 3200);
  };

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const { isSignedIn } = useAuth();
  const { signUp } = useSignUp();
  const { signIn, setActive } = useSignIn();

  const [mode, setMode] = useState<'signup' | 'signin'>('signup');
  const [emailAddress, setEmailAddress] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [secureText, setSecureText] = useState(true);

  useEffect(() => {
    Animated.spring(scaleAnim, {
      toValue: 1,
      friction: 6,
      tension: 40,
      useNativeDriver: true,
    }).start(() => {
      Animated.parallel([
        Animated.timing(translateYAnim, {
          toValue: -170,
          duration: 800,
          useNativeDriver: true,
        }),
        Animated.timing(uiOpacity, {
          toValue: 1,
          duration: 1000,
          useNativeDriver: true,
        }),
      ]).start();
    });
  }, [scaleAnim, translateYAnim, uiOpacity]);

  const validateCredentials = (trimmedEmail: string) => {
    if (!trimmedEmail || !password) {
      showAlert('Please enter both your email address and password.');
      return false;
    }

    if (!EMAIL_REGEX.test(trimmedEmail)) {
      showAlert('Please enter a valid email address.');
      return false;
    }

    if (mode === 'signup' && password.length < 8) {
      showAlert('Password must be at least 8 characters long.');
      return false;
    }

    return true;
  };

  const handleEmailAuth = async () => {
    if (loading) return;

    if (isSignedIn) {
      onFinish();
      return;
    }

    const trimmedEmail = emailAddress.trim().toLowerCase();
    if (!validateCredentials(trimmedEmail)) {
      return;
    }

    setLoading(true);
    try {
      if (mode === 'signup') {
        if (!signUp) {
          showAlert('Sign-up service is still initializing. Please try again.');
          return;
        }

        const { error } = await signUp.password({
          emailAddress: trimmedEmail,
          password,
        });

        if (error) {
          showAlert(error.message || 'Unable to create account.');
          return;
        }

        const { error: sendError } = await signUp.verifications.sendEmailCode();
        if (sendError) {
          showAlert(sendError.message || 'Could not send verification code.');
          return;
        }

        showAlert(`Verification code sent to ${trimmedEmail}`, 'success');
        setIsVerifying(true);
      } else {
        if (!signIn) {
          showAlert('Sign-in service is still initializing. Please try again.');
          return;
        }

        let signInResult: any;

        if (typeof (signIn as any).password === 'function') {
          signInResult = await (signIn as any).password({
            emailAddress: trimmedEmail,
            password,
          });
        } else if (typeof (signIn as any).create === 'function') {
          signInResult = await (signIn as any).create({
            identifier: trimmedEmail,
            password,
          });
        } else {
          showAlert('Sign-in method is unavailable in this Clerk SDK build.');
          return;
        }

        if (signInResult?.error) {
          const msg = signInResult.error.message || 'Invalid email or password.';
          if (msg.toLowerCase().includes('already signed in')) {
            onFinish();
            return;
          }
          showAlert(msg);
          return;
        }

        const activeSignIn = signInResult?.signIn || signIn;

        if (activeSignIn?.status === 'complete') {
          if (typeof (activeSignIn as any).finalize === 'function') {
            const { error: finalizeError } = await (activeSignIn as any).finalize();
            if (finalizeError) {
              showAlert(finalizeError.message || 'Could not complete sign in.');
              return;
            }
          } else if (activeSignIn.createdSessionId && typeof setActive === 'function') {
            await setActive({ session: activeSignIn.createdSessionId });
          }

          onFinish();
        } else {
          showAlert(`Additional verification required (${activeSignIn?.status || 'pending'}).`);
        }
      }
    } catch (err: any) {
      const msg = err?.errors?.[0]?.message || err?.message || 'Something went wrong.';
      if (msg.toLowerCase().includes('already signed in')) {
        onFinish();
        return;
      }
      showAlert(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyCode = async () => {
    if (loading) return;

    const trimmedCode = code.trim();
    if (!trimmedCode || trimmedCode.length < 6) {
      showAlert('Please enter the 6-digit verification code.');
      return;
    }

    if (!signUp) {
      showAlert('Verification service is unavailable. Please try again.');
      return;
    }

    setLoading(true);
    try {
      const { error } = await signUp.verifications.verifyEmailCode({ code: trimmedCode });
      if (error) {
        showAlert(error.message || 'Invalid verification code.');
        return;
      }

      const { error: finalizeError } = await signUp.finalize();
      if (finalizeError) {
        showAlert(finalizeError.message || 'Could not complete sign up.');
        return;
      }

      onFinish();
    } catch (err: any) {
      showAlert(err?.errors?.[0]?.message || err?.message || 'Verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const switchAuthMode = () => {
    setIsVerifying(false);
    setCode('');
    setMode((prev) => (prev === 'signup' ? 'signin' : 'signup'));
  };

  return (
    <LinearGradient
      colors={['#5C8DF6', '#1E44A5', '#0F1C3F']}
      start={{ x: 1, y: 0 }}
      end={{ x: 0, y: 1 }}
      style={styles.container}
    >
      {/* Minimalist Frosted-Blue Pill Alert */}
      {alertState.visible && (
        <Animated.View
          style={[
            styles.alertPill,
            {
              opacity: alertOpacity,
              transform: [{ translateY: alertSlide }],
            },
          ]}
        >
          <Ionicons
            name={
              alertState.type === 'success'
                ? 'checkmark-circle-outline'
                : 'information-circle-outline'
            }
            size={20}
            color={alertState.type === 'success' ? '#93C5FD' : '#FFFFFF'}
            style={styles.alertIcon}
          />
          <Text style={styles.alertText} numberOfLines={2}>
            {alertState.message}
          </Text>
        </Animated.View>
      )}

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.inner}
      >
        <Animated.View
          style={[
            styles.centerBlock,
            { transform: [{ translateY: translateYAnim }] },
          ]}
        >
          <Animated.Image
            source={require('../../assets/logo.png')}
            style={[
              styles.logo,
              { transform: [{ scale: scaleAnim }] },
            ]}
          />

          <Animated.View style={[styles.textContainer, { opacity: uiOpacity }]}>
            <Text style={styles.titleBold}>Find your next</Text>
            <Text style={styles.titleRegular}>Bus Route</Text>
            <Text style={styles.description}>
              Discover the best routes, track your bus in real-time,
              and travel safely to your destination.
            </Text>
          </Animated.View>
        </Animated.View>

        <Animated.View style={[styles.bottomContainer, { opacity: uiOpacity }]}>
          {isVerifying ? (
            <>
              <Text style={styles.verifyLabel}>
                Enter the 6-digit code sent to {emailAddress.trim()}
              </Text>
              <TextInput
                style={styles.input}
                value={code}
                placeholder="6-digit verification code"
                placeholderTextColor="#A0B0C0"
                onChangeText={setCode}
                keyboardType="number-pad"
                maxLength={6}
              />
              <TouchableOpacity
                style={styles.primaryButton}
                onPress={handleVerifyCode}
                activeOpacity={0.8}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator color="#1E44A5" />
                ) : (
                  <Text style={styles.primaryButtonText}>Verify & Continue</Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setIsVerifying(false)}
                style={styles.switchModeBtn}
                disabled={loading}
              >
                <Text style={styles.switchModeText}>Back to email & password</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <TextInput
                style={styles.input}
                autoCapitalize="none"
                autoCorrect={false}
                value={emailAddress}
                placeholder="Enter email address"
                placeholderTextColor="#A0B0C0"
                onChangeText={setEmailAddress}
                keyboardType="email-address"
              />

              <View style={styles.passwordContainer}>
                <TextInput
                  style={styles.passwordInput}
                  value={password}
                  placeholder="Enter password (min 8 chars)"
                  placeholderTextColor="#A0B0C0"
                  secureTextEntry={secureText}
                  onChangeText={setPassword}
                />
                <TouchableOpacity
                  onPress={() => setSecureText(!secureText)}
                  style={styles.eyeButton}
                  activeOpacity={0.7}
                >
                  <Ionicons
                    name={secureText ? 'eye-off-outline' : 'eye-outline'}
                    size={20}
                    color="#D0D8F0"
                  />
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                style={styles.primaryButton}
                onPress={handleEmailAuth}
                activeOpacity={0.8}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator color="#1E44A5" />
                ) : (
                  <Text style={styles.primaryButtonText}>
                    {mode === 'signup' ? 'Create Account' : 'Sign In'}
                  </Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                onPress={switchAuthMode}
                style={styles.switchModeBtn}
                disabled={loading}
              >
                <Text style={styles.switchModeText}>
                  {mode === 'signup'
                    ? 'Already have an account? Sign In'
                    : "Don't have an account? Sign Up"}
                </Text>
              </TouchableOpacity>
            </>
          )}
        </Animated.View>
      </KeyboardAvoidingView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  alertPill: {
    position: 'absolute',
    top: 0,
    left: 24,
    right: 24,
    zIndex: 999,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(15, 28, 63, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    borderRadius: 30,
    paddingVertical: 13,
    paddingHorizontal: 18,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 8,
  },
  alertIcon: {
    marginRight: 10,
  },
  alertText: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '500',
    lineHeight: 18,
  },
  inner: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  centerBlock: { alignItems: 'center', justifyContent: 'center' },
  logo: { width: 140, height: 140, borderRadius: 36, resizeMode: 'cover', overflow: 'hidden' },
  textContainer: { position: 'absolute', top: 160, width: 320, alignItems: 'center' },
  titleBold: { fontWeight: 'bold', fontSize: 34, color: '#FFFFFF', textAlign: 'center' },
  titleRegular: { fontSize: 38, color: '#FFFFFF', textAlign: 'center', marginTop: -5 },
  description: { fontSize: 14, color: '#D0D8F0', textAlign: 'center', marginTop: 10, lineHeight: 20, paddingHorizontal: 20 },
  bottomContainer: { position: 'absolute', bottom: 40, width: '100%', paddingHorizontal: 30 },
  verifyLabel: { color: '#FFFFFF', fontSize: 14, textAlign: 'center', marginBottom: 12 },
  input: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    borderRadius: 30,
    paddingVertical: 14,
    paddingHorizontal: 20,
    fontSize: 16,
    color: '#FFFFFF',
    marginBottom: 12,
  },
  passwordContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    borderRadius: 30,
    paddingHorizontal: 20,
    marginBottom: 12,
  },
  passwordInput: { flex: 1, paddingVertical: 14, fontSize: 16, color: '#FFFFFF' },
  eyeButton: { padding: 4 },
  primaryButton: {
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 15,
    borderRadius: 30,
    marginTop: 4,
  },
  primaryButtonText: { fontSize: 17, fontWeight: '600', color: '#1E44A5' },
  switchModeBtn: { marginTop: 14, alignItems: 'center' },
  switchModeText: { color: '#D0D8F0', fontSize: 14, fontWeight: '500' },
});