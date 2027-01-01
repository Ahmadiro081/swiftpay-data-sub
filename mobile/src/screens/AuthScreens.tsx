import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  type TextInputProps,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { contactFormSchema, loginSchema, registerSchema } from '../../../shared/validation';
import { BUSINESS_IDENTITY, NIGERIAN_STATES } from '../../../shared/constants/vtu';
import { LARAVEL_API_ROUTES } from '../../../shared/constants/api';
import type { AuthStackParamList } from '../navigation/AppNavigator';
import { useMobileAuth } from '../contexts/AuthContext';
import { getProfileAvatarSource } from '../utils/avatar';
import { useGlobalLoading } from '../contexts/LoadingContext';
import { useAppTheme } from '../contexts/ThemeContext';
import { mobileApiRequest } from '../services/mobileApiClient';
import { BrandMark, ButtonLoadingContent, FintechInput } from '../components/FintechUI';
import { mobileNotify } from '../services/notify';
import { THEME } from '../theme/tokens';

function getPasswordStrength(pw: string): {
  label: string;
  color: string;
  segments: number;
} {
  if (!pw) return { label: '', color: '#94A3B8', segments: 0 };
  let score = 0;
  if (pw.length >= 8) score++;
  if (/[A-Z]/.test(pw)) score++;
  if (/[0-9]/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  if (score <= 1) return { label: 'Weak — use 8+ chars, uppercase & number', color: THEME.colors.danger, segments: 1 };
  if (score === 2) return { label: 'Fair — add uppercase or a number', color: THEME.colors.warning, segments: 2 };
  return { label: 'Strong password', color: THEME.colors.tealDark, segments: 3 };
}

function AuthBackdrop() {
  return (
    <View style={styles.backdrop} pointerEvents="none">
      <View style={styles.heroGlowNavy} />
      <View style={styles.heroGlowBright} />
    </View>
  );
}

function GoogleBrandMark() {
  return (
    <View style={styles.googleLogoOuter} accessible={false}>
      <View style={styles.googleArcTop} />
      <View style={styles.googleArcLeft} />
      <View style={styles.googleArcBottom} />
      <View style={styles.googleArcRight} />
      <View style={styles.googleLogoInner} />
      <View style={styles.googleGapCutout} />
      <View style={styles.googleCrossbar} />
    </View>
  );
}

function ContinueWithGoogleButton({
  disabled,
  loading = false,
  onPress,
}: {
  disabled: boolean;
  loading?: boolean;
  onPress: () => void;
}) {
  const { colors, isDark } = useAppTheme();
  return (
    <Pressable
      style={({ pressed }) => [
        styles.googleBtn,
        { backgroundColor: colors.surface, borderColor: colors.border },
        (disabled || loading) && styles.btnDisabled,
        pressed && !disabled && !loading && styles.btnPressed,
      ]}
      disabled={disabled || loading}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Continue with Google"
    >
      {loading ? (
        <ButtonLoadingContent label="Verifying..." color={colors.textPrimary} />
      ) : (
        <>
          <GoogleBrandMark />
          <Text style={[styles.googleBtnText, { color: isDark ? colors.textPrimary : '#1F1F1F' }]}>
            Continue with Google
          </Text>
        </>
      )}
    </Pressable>
  );
}

function StateOfOriginSelector({
  value,
  onSelect,
  disabled,
  compact = false,
}: {
  value: string;
  onSelect: (state: string) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const { colors } = useAppTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const filteredStates = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [...NIGERIAN_STATES];
    return NIGERIAN_STATES.filter((st) => st.toLowerCase().includes(q));
  }, [query]);

  return (
    <>
      <Pressable
        style={({ pressed }) => [
          styles.selectTrigger,
          compact && styles.selectTriggerCompact,
          { backgroundColor: colors.background, borderColor: colors.border },
          disabled && styles.btnDisabled,
          pressed && !disabled && styles.btnPressed,
        ]}
        disabled={disabled}
        onPress={() => {
          setQuery('');
          setOpen(true);
        }}
        accessibilityRole="button"
        accessibilityLabel="State of Origin"
      >
        <Ionicons
          name="location-outline"
          size={17}
          color={colors.textSecondary}
          style={styles.inputLeadIcon}
        />
        <Text
          style={[
            styles.selectTriggerText,
            { color: value ? colors.textPrimary : colors.textSecondary },
          ]}
          numberOfLines={1}
        >
          {value || 'Select your State of Origin'}
        </Text>
        <Ionicons name="chevron-down" size={16} color={colors.textSecondary} />
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="slide"
        onRequestClose={() => setOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <SafeAreaView style={styles.modalSheet} edges={['bottom']}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Select your State of Origin</Text>
              <Pressable
                onPress={() => setOpen(false)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Close state picker"
              >
                <Text style={styles.modalClose}>Close</Text>
              </Pressable>
            </View>

            <View style={styles.modalSearchWrap}>
              <FintechInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search Nigerian state or FCT..."
                autoCapitalize="words"
                autoCorrect={false}
                accessibilityLabel="Search State of Origin"
              />
            </View>

            <FlatList
              data={filteredStates}
              keyExtractor={(item) => item}
              keyboardShouldPersistTaps="handled"
              style={styles.stateList}
              ListEmptyComponent={
                <Text style={styles.emptyStateText}>No matching Nigerian state found.</Text>
              }
              renderItem={({ item }) => {
                const selected = item === value;
                return (
                  <Pressable
                    style={[styles.stateRow, selected && styles.stateRowSelected]}
                    onPress={() => {
                      onSelect(item);
                      setOpen(false);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                  >
                    <Text style={[styles.stateRowText, selected && styles.stateRowTextSelected]}>
                      {item}
                    </Text>
                    {selected ? <Text style={styles.stateCheck}>✓</Text> : null}
                  </Pressable>
                );
              }}
            />
          </SafeAreaView>
        </View>
      </Modal>
    </>
  );
}

function AuthShell({
  heroTitle,
  subtitle,
  children,
}: {
  heroTitle: string;
  subtitle?: string;
  isDemoMode: boolean;
  centerContent?: boolean;
  children: React.ReactNode;
}) {
  return (
    <SafeAreaView style={styles.quickFullScreen} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 12}
      >
        <ScrollView
          contentContainerStyle={styles.quickScrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <View style={styles.quickFloatingCard}>
            <View style={styles.authCardHeader}>
              <View style={styles.authBrandRing}>
                <BrandMark size={40} />
              </View>
              <Text style={styles.quickWelcomeTitle}>{heroTitle}</Text>
              <Text style={styles.authCardSub} numberOfLines={1}>
                {subtitle || BUSINESS_IDENTITY.name}
              </Text>
            </View>

            {children}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function IconInputField({
  icon,
  compact = false,
  style,
  ...props
}: TextInputProps & { icon: keyof typeof Ionicons.glyphMap; compact?: boolean }) {
  const { colors } = useAppTheme();
  return (
    <View
      style={[
        styles.iconInputWrap,
        compact && styles.iconInputWrapCompact,
        { backgroundColor: colors.background, borderColor: colors.border },
      ]}
    >
      <Ionicons name={icon} size={17} color={colors.textSecondary} style={styles.inputLeadIcon} />
      <FintechInput
        {...props}
        style={[
          styles.iconInputInner,
          compact && styles.iconInputInnerCompact,
          { color: colors.textPrimary },
          style,
        ]}
      />
    </View>
  );
}

function PasswordInput({
  visible,
  onToggleVisible,
  toggleAccessibilityLabel,
  compact = false,
  style,
  ...props
}: TextInputProps & {
  visible: boolean;
  onToggleVisible: () => void;
  toggleAccessibilityLabel: string;
  compact?: boolean;
}) {
  const { colors } = useAppTheme();
  return (
    <View
      style={[
        styles.iconInputWrap,
        compact && styles.iconInputWrapCompact,
        { backgroundColor: colors.background, borderColor: colors.border },
      ]}
    >
      <Ionicons
        name="lock-closed-outline"
        size={17}
        color={colors.textSecondary}
        style={styles.inputLeadIcon}
      />
      <FintechInput
        {...props}
        secureTextEntry={!visible}
        autoCapitalize="none"
        autoCorrect={false}
        style={[
          styles.iconInputInner,
          compact && styles.iconInputInnerCompact,
          styles.passwordInput,
          { color: colors.textPrimary },
          style,
        ]}
      />
      <Pressable
        onPress={onToggleVisible}
        style={styles.passwordToggleBtn}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={toggleAccessibilityLabel}
      >
        <Ionicons
          name={visible ? 'eye-off-outline' : 'eye-outline'}
          size={18}
          color={THEME.colors.electricBlue}
        />
      </Pressable>
    </View>
  );
}

function PublicSupportModal({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const { colors } = useAppTheme();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [topic, setTopic] = useState<
    'Customer Support' | 'Reseller Onboarding' | 'API Partnership' | 'General Enquiry'
  >('Customer Support');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [sentReference, setSentReference] = useState<string | null>(null);

  const resetForm = () => {
    setFullName('');
    setEmail('');
    setPhone('');
    setTopic('Customer Support');
    setMessage('');
    setErrorText('');
    setSentReference(null);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const handleSubmit = async () => {
    setErrorText('');
    const parsed = contactFormSchema.safeParse({
      fullName: fullName.trim(),
      email: email.trim(),
      phone: phone.trim(),
      topic,
      message: message.trim(),
    });
    if (!parsed.success) {
      setErrorText(parsed.error.issues[0]?.message || 'Please check all required fields.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await mobileApiRequest<{ reference?: string }>(
        LARAVEL_API_ROUTES.PUBLIC.CONTACT,
        {
          method: 'POST',
          body: JSON.stringify({
            full_name: parsed.data.fullName,
            email: parsed.data.email,
            phone: parsed.data.phone,
            topic: parsed.data.topic,
            message: parsed.data.message,
          }),
        }
      );
      if (!res.success) {
        setErrorText(res.message || 'Unable to submit enquiry right now.');
        return;
      }
      const ref = res.data?.reference || 'Submitted';
      setSentReference(ref);
      mobileNotify.success(`Enquiry received (${ref}).`);
    } catch {
      setErrorText('Network error while sending enquiry. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={handleClose}>
      <View
        style={{
          flex: 1,
          backgroundColor: 'rgba(11, 31, 74, 0.55)',
          justifyContent: 'flex-end',
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ maxHeight: '90%' }}
        >
          <View
            style={{
              backgroundColor: colors.surface,
              borderTopLeftRadius: 20,
              borderTopRightRadius: 20,
              paddingHorizontal: 18,
              paddingTop: 16,
              paddingBottom: 24,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 12,
              }}
            >
              <Text
                style={{
                  fontFamily: THEME.fonts.bold,
                  fontSize: 17,
                  color: colors.textPrimary,
                }}
              >
                Contact Support
              </Text>
              <Pressable onPress={handleClose} hitSlop={10} accessibilityRole="button">
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }}>
                <Pressable
                  onPress={() => void Linking.openURL('https://wa.me/2348111335568')}
                  style={{
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    height: 42,
                    borderRadius: 12,
                    backgroundColor: '#16A34A',
                  }}
                >
                  <Ionicons name="logo-whatsapp" size={16} color="#FFFFFF" />
                  <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 12, color: '#FFFFFF' }}>
                    WhatsApp
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => void Linking.openURL(`mailto:${BUSINESS_IDENTITY.supportEmail}`)}
                  style={{
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    height: 42,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.background,
                  }}
                >
                  <Ionicons name="mail-outline" size={16} color={colors.textPrimary} />
                  <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 12, color: colors.textPrimary }}>
                    Email Support
                  </Text>
                </Pressable>
              </View>

              {sentReference ? (
                <View
                  style={{
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: '#BBF7D0',
                    backgroundColor: '#F0FDF4',
                    padding: 16,
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <Ionicons name="checkmark-circle" size={32} color="#16A34A" />
                  <Text style={{ fontFamily: THEME.fonts.bold, fontSize: 15, color: '#111827' }}>
                    Enquiry Submitted
                  </Text>
                  <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 12, color: '#0B1F4A' }}>
                    Reference: {sentReference}
                  </Text>
                  <Text
                    style={{
                      fontFamily: THEME.fonts.regular,
                      fontSize: 12,
                      color: '#4B5563',
                      textAlign: 'center',
                    }}
                  >
                    Our support team has received your message and will respond shortly.
                  </Text>
                  <Pressable
                    onPress={resetForm}
                    style={{
                      marginTop: 6,
                      paddingHorizontal: 16,
                      paddingVertical: 10,
                      borderRadius: 10,
                      backgroundColor: '#2563EB',
                    }}
                  >
                    <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 12, color: '#FFFFFF' }}>
                      Send Another Enquiry
                    </Text>
                  </Pressable>
                </View>
              ) : (
                <View style={{ gap: 10 }}>
                  {errorText ? (
                    <View
                      style={{
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: '#FECACA',
                        backgroundColor: '#FEF2F2',
                        padding: 10,
                      }}
                    >
                      <Text style={{ fontFamily: THEME.fonts.medium, fontSize: 12, color: '#DC2626' }}>
                        {errorText}
                      </Text>
                    </View>
                  ) : null}

                  <View>
                    <Text style={[styles.label, { color: colors.textSecondary }]}>Full Name</Text>
                    <FintechInput
                      placeholder="Your full name"
                      value={fullName}
                      onChangeText={setFullName}
                    />
                  </View>
                  <View>
                    <Text style={[styles.label, { color: colors.textSecondary }]}>Email Address</Text>
                    <FintechInput
                      placeholder="you@example.com"
                      keyboardType="email-address"
                      autoCapitalize="none"
                      value={email}
                      onChangeText={setEmail}
                    />
                  </View>
                  <View>
                    <Text style={[styles.label, { color: colors.textSecondary }]}>Phone Number</Text>
                    <FintechInput
                      placeholder="0803 123 4567"
                      keyboardType="phone-pad"
                      value={phone}
                      onChangeText={setPhone}
                    />
                  </View>

                  <View>
                    <Text
                      style={{
                        fontFamily: THEME.fonts.semibold,
                        fontSize: 12,
                        color: colors.textSecondary,
                        marginBottom: 6,
                      }}
                    >
                      Topic
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {(
                        [
                          'Customer Support',
                          'Reseller Onboarding',
                          'API Partnership',
                          'General Enquiry',
                        ] as const
                      ).map((t) => {
                        const active = topic === t;
                        return (
                          <Pressable
                            key={t}
                            onPress={() => setTopic(t)}
                            style={{
                              paddingHorizontal: 10,
                              paddingVertical: 6,
                              borderRadius: 8,
                              borderWidth: 1,
                              borderColor: active ? '#2563EB' : colors.border,
                              backgroundColor: active ? '#EFF6FF' : colors.background,
                            }}
                          >
                            <Text
                              style={{
                                fontFamily: THEME.fonts.semibold,
                                fontSize: 11,
                                color: active ? '#2563EB' : colors.textSecondary,
                              }}
                            >
                              {t}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>

                  <View>
                    <Text style={[styles.label, { color: colors.textSecondary }]}>Message</Text>
                    <FintechInput
                      placeholder="Describe how we can help you (min. 12 characters)..."
                      multiline
                      numberOfLines={4}
                      style={{ minHeight: 88, textAlignVertical: 'top', paddingTop: 10 }}
                      value={message}
                      onChangeText={setMessage}
                    />
                  </View>

                  <Pressable
                    disabled={submitting}
                    onPress={() => void handleSubmit()}
                    style={{
                      marginTop: 4,
                      height: 48,
                      borderRadius: 12,
                      backgroundColor: '#2563EB',
                      alignItems: 'center',
                      justifyContent: 'center',
                      opacity: submitting ? 0.65 : 1,
                    }}
                  >
                    {submitting ? (
                      <ButtonLoadingContent label="Submitting..." />
                    ) : (
                      <Text style={{ fontFamily: THEME.fonts.bold, fontSize: 14, color: '#FFFFFF' }}>
                        Submit Enquiry
                      </Text>
                    )}
                  </Pressable>
                </View>
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

export function LoginScreen({ navigation }: NativeStackScreenProps<AuthStackParamList, 'Login'>) {
  const {
    signInDemo,
    signInWithLaravel,
    signInWithBiometrics,
    refreshBiometricStatus,
    biometricAvailability,
    biometricEnabled,
    biometricAccountHint,
    biometricBusy,
    rememberedUser,
    clearRememberedUser,
    isDemoMode,
  } = useMobileAuth();
  const { withLoading, isLoading: globalLoading } = useGlobalLoading();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [useStandardLogin, setUseStandardLogin] = useState(false);
  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [activeAction, setActiveAction] = useState<'login' | 'biometric' | null>(null);
  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const inFlightRef = useRef(false);

  useEffect(() => {
    void refreshBiometricStatus();
  }, [refreshBiometricStatus]);

  const canUseBiometricLogin = Boolean(
    !isDemoMode && biometricEnabled && biometricAvailability?.isAvailable
  );
  const showQuickUnlock = Boolean(!isDemoMode && rememberedUser && !useStandardLogin);
  const effectiveIdentifier = showQuickUnlock && rememberedUser ? rememberedUser.identifier : identifier;
  const isBusy = globalLoading || biometricBusy || activeAction !== null;

  const handleSubmit = async () => {
    if (inFlightRef.current || isBusy) return;
    setError('');
    setInfoMessage('');

    const parsed = loginSchema.safeParse({ identifier: effectiveIdentifier, password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Check your login details.');
      return;
    }
    if (isDemoMode) {
      signInDemo();
      mobileNotify.success('Signed in to local demo mode.');
      return;
    }

    inFlightRef.current = true;
    setActiveAction('login');
    try {
      const res = await withLoading('Verifying...', () =>
        signInWithLaravel(parsed.data.identifier, parsed.data.password)
      );
      if (!res.ok) {
        const msg = res.error || 'Unable to sign in.';
        setError(msg);
        mobileNotify.error(msg);
      } else {
        mobileNotify.success('Welcome back! Signed in successfully.');
      }
    } finally {
      inFlightRef.current = false;
      setActiveAction(null);
    }
  };

  const handleBiometricLogin = async () => {
    if (inFlightRef.current || isBusy) return;
    setError('');
    setInfoMessage('');
    inFlightRef.current = true;
    setActiveAction('biometric');
    try {
      const res = await withLoading('Verifying...', () => signInWithBiometrics());
      if (!res.ok) {
        const msg = res.error || 'Fingerprint sign-in failed. Sign in with your password instead.';
        setError(msg);
        mobileNotify.error(msg);
      } else {
        mobileNotify.success('Welcome back! Signed in successfully.');
      }
    } finally {
      inFlightRef.current = false;
      setActiveAction(null);
    }
  };

  const handleSwitchAccount = async () => {
    if (isBusy) return;
    setError('');
    setInfoMessage('');
    setPassword('');
    setIdentifier('');
    setUseStandardLogin(true);
    await clearRememberedUser();
  };

  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? 'Welcome, Good Morning' : hour < 17 ? 'Welcome, Good Afternoon' : 'Welcome, Good Evening';

  if (showQuickUnlock && rememberedUser) {
    return (
      <SafeAreaView style={styles.quickFullScreen} edges={['top', 'bottom']}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            contentContainerStyle={styles.quickScrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.quickFloatingCard}>
              <View style={styles.quickProfileHeader}>
                <View style={styles.quickAvatarRing}>
                  <View style={styles.quickAvatarInner}>
                    <Image
                      source={getProfileAvatarSource(rememberedUser.gender)}
                      style={styles.quickAvatarImage}
                      resizeMode="cover"
                    />
                  </View>
                </View>
                <Text style={styles.quickWelcomeTitle}>Welcome Back</Text>
                <Text style={styles.quickAccountName} numberOfLines={1}>
                  {rememberedUser.fullName.toUpperCase()}
                </Text>
              </View>

              {canUseBiometricLogin ? (
                <View style={styles.quickBiometricBlock}>
                  <Pressable
                    disabled={isBusy}
                    onPress={() => void handleBiometricLogin()}
                    accessibilityRole="button"
                    accessibilityLabel="Scan Your Fingerprint"
                    style={({ pressed }) => [
                      styles.quickFingerprintCircle,
                      isBusy && styles.btnDisabled,
                      pressed && !isBusy && styles.btnPressed,
                    ]}
                  >
                    {activeAction === 'biometric' || biometricBusy ? (
                      <ButtonLoadingContent label="" color="#FFFFFF" />
                    ) : (
                      <Ionicons name="finger-print" size={44} color="#FFFFFF" />
                    )}
                  </Pressable>
                  <Text style={styles.quickFingerprintTitle}>Scan Your Fingerprint</Text>
                  <Text style={styles.quickFingerprintSub}>
                    Please use your fingerprint to verify your identity
                  </Text>
                </View>
              ) : null}

              {error ? (
                <View
                  style={styles.errorBanner}
                  accessibilityRole="alert"
                  accessibilityLiveRegion="polite"
                >
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}

              {infoMessage ? (
                <View style={styles.infoBanner} accessibilityRole="alert" accessibilityLiveRegion="polite">
                  <Text style={styles.infoText}>{infoMessage}</Text>
                </View>
              ) : null}

              <View style={styles.fieldGroupFirst}>
                <Text style={styles.quickPasswordLabel}>Password</Text>
                <PasswordInput
                  value={password}
                  onChangeText={(value) => {
                    setPassword(value);
                    if (error) setError('');
                  }}
                  visible={showPassword}
                  onToggleVisible={() => setShowPassword((prev) => !prev)}
                  toggleAccessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                  placeholder="Enter your password"
                  textContentType="password"
                  returnKeyType="done"
                  editable={!isBusy}
                  onSubmitEditing={() => void handleSubmit()}
                  accessibilityLabel="Password"
                />
                <View style={styles.forgotRightRow}>
                  <Pressable
                    onPress={() => navigation.navigate('ForgotPassword')}
                    hitSlop={8}
                    disabled={isBusy}
                    accessibilityRole="button"
                    accessibilityLabel="Forgot Password"
                  >
                    <Text style={styles.forgotLinkText}>Forgot password?</Text>
                  </Pressable>
                </View>
              </View>

              <Pressable
                style={({ pressed }) => [
                  styles.quickLoginBtn,
                  isBusy && styles.btnDisabled,
                  pressed && !isBusy && styles.btnPressed,
                ]}
                disabled={isBusy}
                onPress={() => void handleSubmit()}
                accessibilityRole="button"
                accessibilityLabel="Login"
              >
                {activeAction === 'login' ? (
                  <ButtonLoadingContent label="Verifying..." />
                ) : (
                  <Text style={styles.primaryBtnText}>Login</Text>
                )}
              </Pressable>

              <Pressable
                disabled={isBusy}
                onPress={() => void handleSwitchAccount()}
                style={({ pressed }) => [
                  styles.switchAccountBtn,
                  pressed && !isBusy && styles.btnPressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Not my Account? Logout"
              >
                <Ionicons name="log-out-outline" size={16} color="#DC2626" />
                <Text style={styles.switchAccountText}>Not my Account? Logout</Text>
              </Pressable>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  return (
    <AuthShell heroTitle="Sign In" subtitle={greeting} isDemoMode={isDemoMode} centerContent>
      {error ? (
        <View
          style={styles.errorBanner}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {infoMessage ? (
        <View style={styles.infoBanner} accessibilityRole="alert" accessibilityLiveRegion="polite">
          <Text style={styles.infoText}>{infoMessage}</Text>
        </View>
      ) : null}

      <View style={styles.fieldGroupFirst}>
        <Text style={styles.label}>Email or Phone</Text>
        <IconInputField
          icon="person-outline"
          value={identifier}
          onChangeText={(value) => {
            setIdentifier(value);
            if (error) setError('');
          }}
          placeholder="Enter your email or phone"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="username"
          returnKeyType="next"
          editable={!isBusy}
          accessibilityLabel="Email or Phone Number"
        />
      </View>

      <View style={styles.fieldGroup}>
        <Text style={styles.label}>Password</Text>
        <PasswordInput
          value={password}
          onChangeText={(value) => {
            setPassword(value);
            if (error) setError('');
          }}
          visible={showPassword}
          onToggleVisible={() => setShowPassword((prev) => !prev)}
          toggleAccessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
          placeholder="••••••••"
          textContentType="password"
          returnKeyType="done"
          editable={!isBusy}
          onSubmitEditing={() => void handleSubmit()}
          accessibilityLabel="Password"
        />
        <View style={styles.forgotRightRow}>
          <Pressable
            onPress={() => navigation.navigate('ForgotPassword')}
            hitSlop={8}
            disabled={isBusy}
            accessibilityRole="button"
            accessibilityLabel="Forgot Password"
          >
            <Text style={styles.forgotLinkText}>Forgot password?</Text>
          </Pressable>
        </View>
      </View>

      <Pressable
        style={({ pressed }) => [
          styles.primaryBtn,
          isBusy && styles.btnDisabled,
          pressed && !isBusy && styles.btnPressed,
        ]}
        disabled={isBusy}
        onPress={() => void handleSubmit()}
        accessibilityRole="button"
        accessibilityLabel="Sign in"
      >
        {activeAction === 'login' ? (
          <ButtonLoadingContent label="Verifying..." />
        ) : (
          <Text style={styles.primaryBtnText}>Login</Text>
        )}
      </Pressable>

      {canUseBiometricLogin ? (
        <Pressable
          style={({ pressed }) => [
            styles.biometricBtn,
            isBusy && styles.btnDisabled,
            pressed && !isBusy && styles.btnPressed,
          ]}
          disabled={isBusy}
          onPress={() => void handleBiometricLogin()}
          accessibilityRole="button"
          accessibilityLabel="Sign in with Fingerprint"
        >
          {activeAction === 'biometric' || biometricBusy ? (
            <ButtonLoadingContent label="Verifying..." color={THEME.colors.white} />
          ) : (
            <View style={styles.biometricContentRow}>
              <Ionicons name="finger-print-outline" size={18} color={THEME.colors.white} />
              <Text style={styles.biometricBtnText}>SIGN IN WITH FINGERPRINT</Text>
            </View>
          )}
        </Pressable>
      ) : null}

      {isDemoMode ? (
        <>
          <View style={styles.dividerRow}>
            <View style={styles.dividerLine} />
            <Text style={styles.dividerText}>Offline Fallback</Text>
            <View style={styles.dividerLine} />
          </View>

          <Pressable
            style={({ pressed }) => [
              styles.demoBtnCustomer,
              pressed && styles.btnPressed,
            ]}
            disabled={isBusy}
            onPress={signInDemo}
            accessibilityRole="button"
            accessibilityLabel="Continue in Offline Demo"
          >
            <Text style={styles.demoBtnCustomerText}>Continue in Offline Demo</Text>
          </Pressable>
        </>
      ) : null}

      <Pressable
        onPress={() => navigation.navigate('Register')}
        style={styles.linkRow}
        hitSlop={10}
        accessibilityRole="button"
      >
        <Text style={styles.linkMuted}>
          Don't have an account?  <Text style={styles.linkText}>Register</Text>
        </Text>
      </Pressable>

      <Pressable
        onPress={() => setSupportModalOpen(true)}
        style={{ marginTop: 10, alignItems: 'center' }}
        hitSlop={10}
        accessibilityRole="button"
      >
        <Text style={styles.linkMuted}>
          Need help?  <Text style={styles.linkText}>Contact Support</Text>
        </Text>
      </Pressable>

      <PublicSupportModal
        visible={supportModalOpen}
        onClose={() => setSupportModalOpen(false)}
      />

      <Text
        style={{
          marginTop: 18,
          paddingTop: 12,
          borderTopWidth: 1,
          borderTopColor: '#F1F5F9',
          textAlign: 'center',
          fontFamily: THEME.fonts.medium,
          fontSize: 11,
          color: '#94A3B8',
        }}
      >
        Developed by Ahmad Ibrahim · 08146557980
      </Text>
    </AuthShell>
  );
}

export function RegisterScreen({
  navigation,
}: NativeStackScreenProps<AuthStackParamList, 'Register'>) {
  const { signInDemo, registerWithLaravel, isDemoMode } = useMobileAuth();
  const { withLoading, isLoading: globalLoading } = useGlobalLoading();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [stateOfOrigin, setStateOfOrigin] = useState('');
  const [gender, setGender] = useState<'male' | 'female'>('male');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [activeAction, setActiveAction] = useState<'register' | null>(null);
  const inFlightRef = useRef(false);
  const isBusy = globalLoading || activeAction !== null;

  const handleRegister = async () => {
    if (inFlightRef.current || isBusy) return;
    setError('');
    setInfoMessage('');

    const parsed = registerSchema.safeParse({
      fullName,
      email,
      phone,
      password,
      confirmPassword,
      accountType: 'customer',
      acceptTerms: true,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Check registration fields.');
      return;
    }

    if (!stateOfOrigin || !NIGERIAN_STATES.includes(stateOfOrigin as (typeof NIGERIAN_STATES)[number])) {
      setError('Please select your State of Origin.');
      return;
    }

    if (isDemoMode) {
      signInDemo();
      mobileNotify.success('Signed in to local demo mode.');
      return;
    }

    inFlightRef.current = true;
    setActiveAction('register');
    try {
      const res = await withLoading('Loading...', () =>
        registerWithLaravel({
          fullName: parsed.data.fullName,
          email: parsed.data.email,
          phone: parsed.data.phone,
          password: parsed.data.password,
          confirmPassword: parsed.data.confirmPassword,
          state: stateOfOrigin,
          gender,
        })
      );
      if (!res.ok) {
        const msg = res.error || 'Unable to create account.';
        setError(msg);
        mobileNotify.error(msg);
      } else {
        mobileNotify.success('Account created successfully.');
      }
    } finally {
      inFlightRef.current = false;
      setActiveAction(null);
    }
  };

  return (
    <AuthShell heroTitle="Create Account" subtitle={BUSINESS_IDENTITY.name} isDemoMode={isDemoMode}>
      {error ? (
        <View
          style={styles.errorBanner}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {infoMessage ? (
        <View style={styles.infoBanner} accessibilityRole="alert" accessibilityLiveRegion="polite">
          <Text style={styles.infoText}>{infoMessage}</Text>
        </View>
      ) : null}

      <View style={styles.fieldGroupFirst}>
        <Text style={styles.regLabel}>Full Name</Text>
        <IconInputField
          compact
          icon="person-outline"
          value={fullName}
          onChangeText={(value) => {
            setFullName(value);
            if (error) setError('');
          }}
          placeholder="e.g. Ibrahim Musa Danjuma"
          autoCapitalize="words"
          textContentType="name"
          returnKeyType="next"
          editable={!isBusy}
          accessibilityLabel="Full Name"
        />
      </View>

      <View style={styles.regFieldGroup}>
        <Text style={styles.regLabel}>Email Address</Text>
        <IconInputField
          compact
          icon="mail-outline"
          value={email}
          onChangeText={(value) => {
            setEmail(value);
            if (error) setError('');
          }}
          placeholder="you@example.com"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="emailAddress"
          returnKeyType="next"
          editable={!isBusy}
          accessibilityLabel="Email Address"
        />
      </View>

      <View style={styles.regFieldGroup}>
        <Text style={styles.regLabel}>Phone Number</Text>
        <IconInputField
          compact
          icon="call-outline"
          value={phone}
          onChangeText={(value) => {
            setPhone(value);
            if (error) setError('');
          }}
          placeholder="0803 123 4567"
          keyboardType="phone-pad"
          textContentType="telephoneNumber"
          returnKeyType="next"
          editable={!isBusy}
          accessibilityLabel="Nigerian Phone Number"
        />
      </View>

      <View style={styles.regFieldGroup}>
        <Text style={styles.regLabel}>State of Origin</Text>
        <StateOfOriginSelector
          compact
          value={stateOfOrigin}
          disabled={isBusy}
          onSelect={(selected) => {
            setStateOfOrigin(selected);
            if (error) setError('');
          }}
        />
      </View>

      <View style={styles.regFieldGroup}>
        <Text style={styles.regLabel}>Profile Avatar</Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {(['male', 'female'] as const).map((g) => {
            const active = gender === g;
            return (
              <Pressable
                key={g}
                disabled={isBusy}
                onPress={() => setGender(g)}
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  borderRadius: 12,
                  borderWidth: 1.5,
                  borderColor: active ? '#2474E8' : '#E2E8F0',
                  backgroundColor: active ? '#EAF2FF' : '#FFFFFF',
                }}
              >
                <Image
                  source={getProfileAvatarSource(g)}
                  style={{ width: 28, height: 28, borderRadius: 14 }}
                  resizeMode="cover"
                />
                <Text
                  style={{
                    fontFamily: THEME.fonts.bold,
                    fontSize: 12.5,
                    fontWeight: '700',
                    color: active ? '#101D35' : '#64748B',
                  }}
                >
                  {g === 'female' ? 'Female' : 'Male'}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.regFieldGroup}>
        <Text style={styles.regLabel}>Password</Text>
        <PasswordInput
          compact
          value={password}
          onChangeText={(value) => {
            setPassword(value);
            if (error) setError('');
          }}
          visible={showPassword}
          onToggleVisible={() => setShowPassword((prev) => !prev)}
          toggleAccessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
          placeholder="Enter password (8+ chars)"
          textContentType="newPassword"
          returnKeyType="next"
          editable={!isBusy}
          accessibilityLabel="Password"
        />
        {password.length > 0 ? (
          <View style={styles.strengthWrap}>
            <View style={styles.strengthBarsRow}>
              {[1, 2, 3].map((seg) => {
                const strength = getPasswordStrength(password);
                return (
                  <View
                    key={seg}
                    style={[
                      styles.strengthBar,
                      {
                        backgroundColor:
                          strength.segments >= seg ? strength.color : '#E2E8F0',
                      },
                    ]}
                  />
                );
              })}
            </View>
            <Text style={[styles.strengthLabel, { color: getPasswordStrength(password).color }]}>
              {getPasswordStrength(password).label}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.regFieldGroup}>
        <Text style={styles.regLabel}>Confirm Password</Text>
        <PasswordInput
          compact
          value={confirmPassword}
          onChangeText={(value) => {
            setConfirmPassword(value);
            if (error) setError('');
          }}
          visible={showConfirmPassword}
          onToggleVisible={() => setShowConfirmPassword((prev) => !prev)}
          toggleAccessibilityLabel={
            showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
          }
          placeholder="Re-enter your password"
          textContentType="newPassword"
          returnKeyType="done"
          editable={!isBusy}
          onSubmitEditing={() => void handleRegister()}
          accessibilityLabel="Confirm Password"
        />
        {confirmPassword.length > 0 && confirmPassword !== password ? (
          <Text style={styles.fieldMismatchText}>Passwords do not match yet.</Text>
        ) : null}
      </View>

      <Pressable
        style={({ pressed }) => [
          styles.regPrimaryBtn,
          isBusy && styles.btnDisabled,
          pressed && !isBusy && styles.btnPressed,
        ]}
        disabled={isBusy}
        onPress={() => void handleRegister()}
        accessibilityRole="button"
        accessibilityLabel="Create account"
      >
        {activeAction === 'register' ? (
          <ButtonLoadingContent label="Loading..." />
        ) : (
          <Text style={styles.primaryBtnText}>Create Account</Text>
        )}
      </Pressable>

      <Pressable
        onPress={() => navigation.goBack()}
        style={styles.regLinkRow}
        hitSlop={10}
        accessibilityRole="button"
      >
        <Text style={styles.linkMuted}>
          Already have an account?  <Text style={styles.linkText}>Sign in</Text>
        </Text>
      </Pressable>
    </AuthShell>
  );
}

export function ForgotPasswordScreen({
  navigation,
}: NativeStackScreenProps<AuthStackParamList, 'ForgotPassword'>) {
  const { requestPasswordReset, confirmPasswordReset, isDemoMode } = useMobileAuth();
  const { withLoading, isLoading: globalLoading } = useGlobalLoading();

  const [step, setStep] = useState<'request' | 'reset' | 'done'>('request');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const inFlightRef = useRef(false);

  const handleRequestLink = async () => {
    if (inFlightRef.current || globalLoading) return;
    setError('');
    setNotice('');
    inFlightRef.current = true;
    try {
      const res = await withLoading('Sending reset code...', () =>
        requestPasswordReset(email)
      );
      if (!res.ok) {
        setError(res.error || 'Could not send reset code.');
        return;
      }
      setNotice(
        res.message ||
          'If an account with that email address exists, a 6-digit password reset code has been sent.'
      );
      setStep('reset');
    } finally {
      inFlightRef.current = false;
    }
  };

  const handleConfirmReset = async () => {
    if (inFlightRef.current || globalLoading) return;
    setError('');
    setNotice('');
    inFlightRef.current = true;
    try {
      const res = await withLoading('Updating your password...', () =>
        confirmPasswordReset({
          email,
          token,
          password,
          confirmPassword,
        })
      );
      if (!res.ok) {
        setError(res.error || 'Could not reset your password.');
        return;
      }
      setNotice(
        res.message || 'Your password has been reset successfully. Please sign in with your new password.'
      );
      setStep('done');
    } finally {
      inFlightRef.current = false;
    }
  };

  return (
    <AuthShell
      heroTitle={
        step === 'request'
          ? 'RESET PASSWORD'
          : step === 'reset'
          ? 'NEW PASSWORD'
          : 'UPDATED'
      }
      subtitle="Account Recovery"
      isDemoMode={isDemoMode}
    >
      <Text style={styles.recoverySubtitle}>
        {step === 'request'
          ? 'Enter your registered email address to receive a 6-digit reset code.'
          : step === 'reset'
          ? 'Enter the 6-digit code sent to your email and choose a strong new password.'
          : 'Your password has been updated. All previous sessions were signed out for your security.'}
      </Text>

        {error ? (
          <View style={styles.errorBanner} accessibilityRole="alert" accessibilityLiveRegion="polite">
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {notice ? (
          <View style={styles.successBanner} accessibilityRole="alert" accessibilityLiveRegion="polite">
            <Text style={styles.successText}>{notice}</Text>
          </View>
        ) : null}

        {step === 'request' ? (
          <>
            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Registered Email Address</Text>
              <FintechInput
                value={email}
                onChangeText={(value) => {
                  setEmail(value);
                  if (error) setError('');
                }}
                placeholder="you@example.com"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                textContentType="emailAddress"
                returnKeyType="done"
                editable={!globalLoading}
                onSubmitEditing={() => void handleRequestLink()}
                accessibilityLabel="Registered Email Address"
              />
            </View>

            <Pressable
              style={({ pressed }) => [
                styles.primaryBtn,
                globalLoading && styles.btnDisabled,
                pressed && !globalLoading && styles.btnPressed,
              ]}
              disabled={globalLoading}
              onPress={() => void handleRequestLink()}
              accessibilityRole="button"
              accessibilityLabel="Send Reset Code"
            >
              {globalLoading ? (
                <ButtonLoadingContent label="Sending..." />
              ) : (
                <Text style={styles.primaryBtnText}>Send Reset Code</Text>
              )}
            </Pressable>

            <Pressable
              onPress={() => {
                setError('');
                setStep('reset');
              }}
              style={styles.linkRow}
              hitSlop={10}
              accessibilityRole="button"
            >
              <Text style={styles.linkMuted}>
                Already have a reset code? <Text style={styles.linkText}>Enter code</Text>
              </Text>
            </Pressable>
          </>
        ) : null}

        {step === 'reset' ? (
          <>
            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Registered Email Address</Text>
              <FintechInput
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                editable={!globalLoading}
                accessibilityLabel="Registered Email Address"
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>6-Digit Reset Code</Text>
              <FintechInput
                value={token}
                onChangeText={(value) => {
                  setToken(value.replace(/[^0-9]/g, '').slice(0, 6));
                  if (error) setError('');
                }}
                placeholder="123456"
                keyboardType="number-pad"
                maxLength={6}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!globalLoading}
                accessibilityLabel="Reset Token"
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>New Password</Text>
              <PasswordInput
                value={password}
                onChangeText={(value) => {
                  setPassword(value);
                  if (error) setError('');
                }}
                visible={showPassword}
                onToggleVisible={() => setShowPassword((prev) => !prev)}
                toggleAccessibilityLabel={showPassword ? 'Hide new password' : 'Show new password'}
                placeholder="Min 8 chars, 1 uppercase, 1 number"
                textContentType="newPassword"
                editable={!globalLoading}
                accessibilityLabel="New Password"
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Confirm New Password</Text>
              <PasswordInput
                value={confirmPassword}
                onChangeText={(value) => {
                  setConfirmPassword(value);
                  if (error) setError('');
                }}
                visible={showConfirmPassword}
                onToggleVisible={() => setShowConfirmPassword((prev) => !prev)}
                toggleAccessibilityLabel={
                  showConfirmPassword ? 'Hide confirm new password' : 'Show confirm new password'
                }
                placeholder="Re-enter your new password"
                textContentType="newPassword"
                editable={!globalLoading}
                onSubmitEditing={() => void handleConfirmReset()}
                accessibilityLabel="Confirm New Password"
              />
            </View>

            <Pressable
              style={({ pressed }) => [
                styles.primaryBtn,
                globalLoading && styles.btnDisabled,
                pressed && !globalLoading && styles.btnPressed,
              ]}
              disabled={globalLoading}
              onPress={() => void handleConfirmReset()}
              accessibilityRole="button"
              accessibilityLabel="Reset Password"
            >
              {globalLoading ? (
                <ButtonLoadingContent label="Loading..." />
              ) : (
                <Text style={styles.primaryBtnText}>Reset Password</Text>
              )}
            </Pressable>
          </>
        ) : null}

        {step === 'done' ? (
          <Pressable
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.btnPressed]}
            onPress={() => navigation.navigate('Login')}
            accessibilityRole="button"
            accessibilityLabel="Return to Sign In"
          >
            <Text style={styles.primaryBtnText}>Return to Sign In</Text>
          </Pressable>
        ) : null}

        <Pressable
          onPress={() => navigation.navigate('Login')}
          style={styles.linkRow}
          hitSlop={10}
          accessibilityRole="button"
        >
          <Text style={styles.linkMuted}>
            REMEMBERED YOUR PASSWORD?  <Text style={styles.linkText}>Sign in</Text>
          </Text>
        </Pressable>
    </AuthShell>
  );
}

export function VerifyEmailScreen() {
  const { user, isDemoMode, markEmailVerified, signOut } = useMobileAuth();
  const { withLoading, isLoading } = useGlobalLoading();
  const { colors } = useAppTheme();
  const inFlightRef = useRef(false);
  const [otp, setOtp] = useState('');
  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState(
    user?.email
      ? `Enter the 6-digit verification code sent to ${user.email}.`
      : 'Enter the 6-digit verification code sent to your email address.'
  );
  const cooldownEndAtRef = useRef<number>(Date.now() + 60_000);
  const [resendCooldown, setResendCooldown] = useState(60);
  const [activeAction, setActiveAction] = useState<'verify' | 'resend' | null>(null);

  useEffect(() => {
    const syncCooldown = () => {
      const remaining = Math.max(0, Math.ceil((cooldownEndAtRef.current - Date.now()) / 1000));
      setResendCooldown(remaining);
    };

    syncCooldown();
    const timer = setInterval(syncCooldown, 1000);
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        syncCooldown();
      }
    });

    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);

  const isBusy = activeAction !== null || isLoading;

  const handleVerify = async () => {
    if (inFlightRef.current || isBusy) return;
    setError('');
    const cleanOtp = otp.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanOtp)) {
      setError('Enter the 6-digit numeric verification code.');
      return;
    }

    inFlightRef.current = true;
    setActiveAction('verify');
    try {
      const res = await withLoading('Verifying email...', () =>
        mobileApiRequest<{ verified?: boolean }>(LARAVEL_API_ROUTES.AUTH.OTP_VERIFY, {
          method: 'POST',
          body: JSON.stringify({
            channel: 'email',
            purpose: 'email_verification',
            code: cleanOtp,
          }),
        })
      );

      if (!res.success) {
        const msg = res.message || 'Invalid or expired verification code.';
        setError(msg);
        mobileNotify.error(msg);
        return;
      }

      mobileNotify.success(res.message || 'Email verified successfully.');
      markEmailVerified();
    } finally {
      inFlightRef.current = false;
      setActiveAction(null);
    }
  };

  const handleResend = async () => {
    if (inFlightRef.current || isBusy || resendCooldown > 0) return;
    setError('');
    inFlightRef.current = true;
    setActiveAction('resend');
    try {
      const res = await withLoading('Sending verification code...', () =>
        mobileApiRequest<{ delivery_status?: string }>(LARAVEL_API_ROUTES.AUTH.OTP_REQUEST, {
          method: 'POST',
          body: JSON.stringify({
            channel: 'email',
            purpose: 'email_verification',
          }),
        })
      );

      if (!res.success) {
        const msg = res.message || 'Unable to send verification code right now.';
        setError(msg);
        mobileNotify.error(msg);
        return;
      }

      cooldownEndAtRef.current = Date.now() + 60_000;
      setResendCooldown(60);
      setInfoMessage(res.message || 'A new 6-digit verification code has been sent to your email.');
      mobileNotify.success('Verification code sent.');
    } finally {
      inFlightRef.current = false;
      setActiveAction(null);
    }
  };

  return (
    <AuthShell
      heroTitle="VERIFY EMAIL"
      subtitle={user?.email || 'Email Verification'}
      isDemoMode={isDemoMode}
    >
      {error ? (
        <View style={styles.errorBanner} accessibilityRole="alert" accessibilityLiveRegion="polite">
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {infoMessage ? (
        <View style={styles.infoBanner}>
          <Text style={styles.infoText}>{infoMessage}</Text>
        </View>
      ) : null}

      <View style={styles.fieldGroupFirst}>
        <Text style={[styles.regLabel, { color: colors.textPrimary }]}>
          6-Digit Verification Code
        </Text>
        <IconInputField
          icon="shield-checkmark-outline"
          value={otp}
          onChangeText={(value) => {
            setOtp(value.replace(/[^0-9]/g, '').slice(0, 6));
            setError('');
          }}
          keyboardType="number-pad"
          maxLength={6}
          placeholder="123456"
          editable={!isBusy}
          accessibilityLabel="6-Digit Verification Code"
        />
      </View>

      <Pressable
        style={({ pressed }) => [
          styles.primaryBtn,
          (pressed || isBusy) && { opacity: 0.7 },
        ]}
        disabled={isBusy}
        onPress={() => void handleVerify()}
      >
        {activeAction === 'verify' ? (
          <ButtonLoadingContent label="Verifying..." />
        ) : (
          <Text style={styles.primaryBtnText}>Verify Email</Text>
        )}
      </Pressable>

      <Pressable
        style={({ pressed }) => [
          styles.demoBtnReseller,
          { marginTop: 10 },
          (pressed || isBusy || resendCooldown > 0) && { opacity: 0.65 },
        ]}
        disabled={isBusy || resendCooldown > 0}
        onPress={() => void handleResend()}
      >
        {activeAction === 'resend' ? (
          <ButtonLoadingContent label="Sending..." color={THEME.colors.electricBlue} />
        ) : (
          <Text style={styles.demoBtnResellerText}>
            {resendCooldown > 0
              ? `Resend Code (${resendCooldown}s)`
              : 'Resend Verification Code'}
          </Text>
        )}
      </Pressable>

      <Pressable
        style={styles.linkRow}
        disabled={isBusy}
        onPress={() => void signOut()}
      >
        <Text style={styles.linkText}>Sign out and use another account</Text>
      </Pressable>
    </AuthShell>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  container: {
    flex: 1,
    backgroundColor: THEME.colors.electricBlue,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },
  heroGlowNavy: {
    position: 'absolute',
    top: -90,
    left: -70,
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: THEME.colors.deepNavy,
    opacity: 0.28,
  },
  heroGlowBright: {
    position: 'absolute',
    top: -40,
    right: -60,
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: THEME.colors.brightBlue,
    opacity: 0.35,
  },
  scroll: {
    flexGrow: 1,
  },
  heroHeader: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 12,
    maxWidth: 460,
    width: '100%',
    alignSelf: 'center',
  },
  heroHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  heroHeaderTextCol: {
    flex: 1,
  },
  heroRightCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  heroTitle: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 20,
    fontWeight: '600',
    color: THEME.colors.white,
    letterSpacing: -0.2,
  },
  heroBrandSub: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 10.5,
    fontWeight: '600',
    color: '#DBEAFE',
    letterSpacing: 1.1,
    textTransform: 'uppercase',
    marginTop: 1,
  },
  heroDesc: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#E0EAFF',
    marginTop: 2,
  },
  heroIconBadge: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modePill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    marginTop: 7,
    paddingHorizontal: 10,
    paddingVertical: 3.5,
    borderRadius: THEME.radius.pill,
    borderWidth: 1,
  },
  modePillLive: {
    backgroundColor: 'rgba(16, 29, 53, 0.22)',
    borderColor: 'rgba(255, 255, 255, 0.22)',
  },
  modePillDemo: {
    backgroundColor: 'rgba(112, 39, 217, 0.34)',
    borderColor: 'rgba(221, 214, 254, 0.4)',
  },
  modeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  modePillText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
  },
  sheet: {
    flex: 1,
    backgroundColor: THEME.colors.white,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 28,
    ...THEME.shadows.hero,
  },
  sheetInner: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
  },
  sheetInnerCentered: {
    flexGrow: 1,
    justifyContent: 'space-between',
  },
  sheetCenterBody: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingTop: 18,
    paddingBottom: 12,
  },
  recoverySubtitle: {
    fontFamily: THEME.fonts.regular,
    fontSize: 13,
    color: THEME.colors.secondaryText,
    lineHeight: 19,
    marginBottom: 8,
  },
  fieldGroupFirst: {
    marginTop: 2,
  },
  fieldGroup: {
    marginTop: 14,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  label: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
    marginBottom: 7,
  },
  framedInput: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    borderRadius: 14,
    backgroundColor: THEME.colors.background,
    paddingHorizontal: 14,
  },
  iconInputWrap: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 12,
    paddingRight: 6,
  },
  inputLeadIcon: {
    marginRight: 8,
  },
  iconInputWrapCompact: {
    minHeight: 44,
  },
  iconInputInner: {
    flex: 1,
    minHeight: 46,
    borderWidth: 0,
    backgroundColor: 'transparent',
    paddingHorizontal: 0,
    paddingVertical: 10,
  },
  iconInputInnerCompact: {
    minHeight: 42,
    paddingVertical: 8,
  },
  regFieldGroup: {
    marginTop: 10,
  },
  regLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12.5,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
    marginBottom: 4,
  },
  selectTriggerCompact: {
    minHeight: 44,
  },
  regPrimaryBtn: {
    backgroundColor: THEME.colors.deepNavy,
    borderRadius: 14,
    minHeight: 50,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 14,
    ...THEME.shadows.primaryButton,
  },
  regDividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 12,
    marginBottom: 10,
  },
  regLinkRow: {
    marginTop: 14,
    paddingVertical: 4,
    alignItems: 'center',
  },
  forgotRightRow: {
    alignItems: 'flex-end',
    marginTop: 8,
    marginBottom: 2,
  },
  forgotLinkText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  passwordWrap: {
    position: 'relative',
    justifyContent: 'center',
  },
  passwordInput: {
    paddingRight: 42,
  },
  passwordToggleBtn: {
    minWidth: 40,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  passwordToggleText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  selectTrigger: {
    minHeight: 48,
    backgroundColor: THEME.colors.background,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  strengthWrap: {
    marginTop: 7,
    gap: 4,
  },
  strengthBarsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  strengthBar: {
    flex: 1,
    height: 4,
    borderRadius: 2,
  },
  strengthLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
  },
  fieldMismatchText: {
    marginTop: 5,
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    color: THEME.colors.danger,
  },
  selectTriggerText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 14,
    color: THEME.colors.deepNavy,
    flex: 1,
  },
  selectPlaceholderText: {
    color: THEME.colors.secondaryText,
  },
  selectChevron: {
    fontSize: 14,
    color: THEME.colors.secondaryText,
    marginLeft: 8,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(16, 29, 53, 0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: THEME.colors.white,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: '78%',
    paddingTop: 16,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.border,
  },
  modalTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 16,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  modalClose: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  modalSearchWrap: {
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  stateList: {
    paddingHorizontal: 12,
  },
  stateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    paddingHorizontal: 12,
    borderRadius: THEME.radius.md,
  },
  stateRowSelected: {
    backgroundColor: THEME.colors.softBlue,
  },
  stateRowText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 14,
    color: THEME.colors.deepNavy,
  },
  stateRowTextSelected: {
    fontFamily: THEME.fonts.bold,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  stateCheck: {
    fontSize: 15,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  emptyStateText: {
    textAlign: 'center',
    paddingVertical: 24,
    color: THEME.colors.secondaryText,
    fontSize: 13,
  },
  errorBanner: {
    backgroundColor: THEME.colors.dangerSoft,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderLeftWidth: 3,
    borderLeftColor: THEME.colors.danger,
    borderRadius: THEME.radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
  },
  errorText: {
    fontFamily: THEME.fonts.medium,
    color: THEME.colors.danger,
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 18,
  },
  infoBanner: {
    backgroundColor: '#EAF2FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderLeftWidth: 3,
    borderLeftColor: '#2474E8',
    borderRadius: THEME.radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
  },
  infoText: {
    fontFamily: THEME.fonts.medium,
    color: '#101D35',
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 18,
  },
  successBanner: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderLeftWidth: 3,
    borderLeftColor: '#059669',
    borderRadius: THEME.radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
  },
  successText: {
    fontFamily: THEME.fonts.medium,
    color: '#065F46',
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 18,
  },
  primaryBtn: {
    backgroundColor: THEME.colors.deepNavy,
    borderRadius: 14,
    minHeight: 52,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 16,
    ...THEME.shadows.primaryButton,
  },
  primaryBtnText: {
    fontFamily: THEME.fonts.extrabold,
    color: THEME.colors.white,
    fontWeight: '800',
    fontSize: 14,
    letterSpacing: 0.7,
  },
  googleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#747775',
    borderRadius: 14,
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 18,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 2,
    elevation: 1,
  },
  googleLogoOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: '#FFFFFF',
  },
  googleArcTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 10,
    backgroundColor: '#EA4335',
  },
  googleArcLeft: {
    position: 'absolute',
    top: 5,
    bottom: 5,
    left: 0,
    width: 10,
    backgroundColor: '#FBBC05',
  },
  googleArcBottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 10,
    backgroundColor: '#34A853',
  },
  googleArcRight: {
    position: 'absolute',
    top: 9,
    bottom: 0,
    right: 0,
    width: 10,
    backgroundColor: '#4285F4',
  },
  googleLogoInner: {
    position: 'absolute',
    top: 4,
    left: 4,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
  },
  googleGapCutout: {
    position: 'absolute',
    top: 4,
    right: 0,
    width: 10,
    height: 5,
    backgroundColor: '#FFFFFF',
  },
  googleCrossbar: {
    position: 'absolute',
    top: 8.5,
    right: 0,
    width: 10,
    height: 3.5,
    backgroundColor: '#4285F4',
    borderTopRightRadius: 2,
    borderBottomRightRadius: 2,
  },
  googleBtnText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 15,
    fontWeight: '600',
    color: '#1F1F1F',
    letterSpacing: 0.1,
  },
  btnDisabled: {
    opacity: 0.65,
  },
  btnPressed: {
    opacity: 0.88,
  },
  biometricBtn: {
    backgroundColor: THEME.colors.deepNavy,
    borderRadius: 14,
    minHeight: 48,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
  },
  biometricContentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  biometricBtnText: {
    fontFamily: THEME.fonts.bold,
    color: THEME.colors.white,
    fontWeight: '700',
    fontSize: 14,
  },
  biometricBtnHint: {
    fontFamily: THEME.fonts.regular,
    color: THEME.colors.teal,
    fontSize: 11,
    marginTop: 2,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 16,
    marginBottom: 12,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: THEME.colors.border,
  },
  dividerText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 10,
    color: THEME.colors.secondaryText,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  demoRow: {
    flexDirection: 'row',
    gap: 10,
  },
  demoBtnCustomer: {
    flex: 1,
    minHeight: 44,
    backgroundColor: THEME.colors.softLavender,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: '#DDD6FE',
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  demoBtnCustomerText: {
    fontFamily: THEME.fonts.semibold,
    color: THEME.colors.violet,
    fontWeight: '600',
    fontSize: 12,
  },
  demoBtnReseller: {
    flex: 1,
    minHeight: 44,
    backgroundColor: THEME.colors.softBlue,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  demoBtnResellerText: {
    fontFamily: THEME.fonts.semibold,
    color: THEME.colors.electricBlue,
    fontWeight: '600',
    fontSize: 12,
  },
  linkRow: {
    marginTop: 18,
    paddingVertical: 4,
    alignItems: 'center',
  },
  linkMuted: {
    fontFamily: THEME.fonts.regular,
    color: THEME.colors.secondaryText,
    fontSize: 13,
  },
  linkText: {
    fontFamily: THEME.fonts.bold,
    color: THEME.colors.electricBlue,
    fontSize: 13,
    fontWeight: '700',
  },
  footerNote: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    textAlign: 'center',
    marginTop: 16,
  },
  quickFullScreen: {
    flex: 1,
    backgroundColor: THEME.colors.deepNavy,
  },
  quickScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: 24,
  },
  quickFloatingCard: {
    backgroundColor: THEME.colors.white,
    borderRadius: 28,
    paddingHorizontal: 22,
    paddingVertical: 28,
    ...THEME.shadows.card,
  },
  authCardHeader: {
    alignItems: 'center',
    marginBottom: 20,
  },
  authBrandRing: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 2,
    borderColor: THEME.colors.electricBlue,
    backgroundColor: '#EAF2FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  authCardSub: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12.5,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
    marginTop: 4,
  },
  quickProfileHeader: {
    alignItems: 'center',
    marginBottom: 18,
  },
  quickAvatarRing: {
    width: 92,
    height: 92,
    borderRadius: 46,
    borderWidth: 2.5,
    borderColor: THEME.colors.electricBlue,
    padding: 3,
    marginBottom: 14,
  },
  quickAvatarInner: {
    flex: 1,
    borderRadius: 42,
    backgroundColor: '#EAF2FF',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickAvatarImage: {
    width: '100%',
    height: '100%',
    transform: [{ scale: 1.06 }],
  },
  quickAvatarText: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 24,
    fontWeight: '800',
    color: THEME.colors.deepNavy,
  },
  quickWelcomeTitle: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 25,
    fontWeight: '800',
    color: THEME.colors.deepNavy,
  },
  quickAccountName: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13.5,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
    letterSpacing: 0.7,
    marginTop: 4,
  },
  quickBiometricBlock: {
    alignItems: 'center',
    marginBottom: 20,
  },
  quickFingerprintCircle: {
    width: 82,
    height: 82,
    borderRadius: 41,
    backgroundColor: THEME.colors.electricBlue,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
    ...THEME.shadows.primaryButton,
  },
  quickFingerprintTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 16,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  quickFingerprintSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12.5,
    color: THEME.colors.secondaryText,
    textAlign: 'center',
    lineHeight: 18,
    marginTop: 4,
    paddingHorizontal: 16,
  },
  quickPasswordLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
    marginBottom: 8,
  },
  quickLoginBtn: {
    minHeight: 52,
    backgroundColor: THEME.colors.deepNavy,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 16,
    ...THEME.shadows.primaryButton,
  },
  switchAccountBtn: {
    minHeight: 46,
    width: '82%',
    alignSelf: 'center',
    marginTop: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
  },
  switchAccountText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: '#DC2626',
  },
});
