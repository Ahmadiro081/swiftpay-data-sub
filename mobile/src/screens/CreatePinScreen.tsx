import React, { useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LARAVEL_API_ROUTES } from '../../../shared/constants/api';
import { useMobileAuth } from '../contexts/AuthContext';
import { getProfileAvatarSource } from '../utils/avatar';
import { useAppTheme } from '../contexts/ThemeContext';
import type { MainStackParamList } from '../navigation/AppNavigator';
import { mobileApiRequest } from '../services/mobileApiClient';
import { mobileNotify } from '../services/notify';
import { ButtonLoadingContent } from '../components/FintechUI';
import { THEME } from '../theme/tokens';

type Props = NativeStackScreenProps<MainStackParamList, 'CreatePin'>;

const KEYPAD_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
] as const;

export function CreatePinScreen({ navigation, route }: Props) {
  const { user, isDemoMode, authSource, markTransactionPinSet, refreshLaravelWalletData } =
    useMobileAuth();
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const isChangeMode = route.params?.mode === 'change';

  const [step, setStep] = useState<'create' | 'confirm'>('create');
  const [firstPin, setFirstPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const activePin = step === 'create' ? firstPin : confirmPin;
  const initials = (user?.fullName || 'D')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const handleDigit = (digit: string) => {
    if (saving) return;
    setError('');
    if (step === 'create') {
      if (firstPin.length >= 4) return;
      const next = `${firstPin}${digit}`;
      setFirstPin(next);
      if (next.length === 4) {
        setStep('confirm');
      }
      return;
    }

    if (confirmPin.length >= 4) return;
    const next = `${confirmPin}${digit}`;
    setConfirmPin(next);
  };

  const handleBackspace = () => {
    if (saving) return;
    setError('');
    if (step === 'create') {
      setFirstPin((prev) => prev.slice(0, -1));
      return;
    }
    if (confirmPin.length > 0) {
      setConfirmPin((prev) => prev.slice(0, -1));
    } else {
      setStep('create');
      setFirstPin((prev) => prev.slice(0, -1));
    }
  };

  const handleReset = () => {
    if (saving) return;
    setError('');
    setStep('create');
    setFirstPin('');
    setConfirmPin('');
  };

  const handleSubmit = async () => {
    if (saving) return;
    if (step === 'create') {
      if (firstPin.length < 4) {
        setError('Enter a 4-digit transaction PIN.');
        return;
      }
      setStep('confirm');
      return;
    }

    if (confirmPin.length < 4) {
      setError('Re-enter all 4 digits to confirm your PIN.');
      return;
    }
    if (firstPin !== confirmPin) {
      setError('PINs do not match. Please try again.');
      setConfirmPin('');
      return;
    }

    if (isDemoMode || authSource !== 'laravel') {
      markTransactionPinSet();
      mobileNotify.success('Transaction PIN updated.');
      if (isChangeMode && navigation.canGoBack()) {
        navigation.goBack();
      } else {
        navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] });
      }
      return;
    }

    setSaving(true);
    setError('');
    try {
      const res = await mobileApiRequest<unknown>(LARAVEL_API_ROUTES.AUTH.TRANSACTION_PIN, {
        method: 'POST',
        body: JSON.stringify({
          pin: firstPin,
          pin_confirmation: confirmPin,
        }),
      });
      if (!res.success) {
        setError(res.message || 'Could not save your transaction PIN.');
        return;
      }

      markTransactionPinSet();
      void refreshLaravelWalletData();
      mobileNotify.success('4-digit transaction PIN saved.');
      if (isChangeMode && navigation.canGoBack()) {
        navigation.goBack();
      } else {
        navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] });
      }
    } finally {
      setSaving(false);
    }
  };

  const keyBg = isDark ? colors.surface : '#EAEFF7';
  const keyBorder = isDark ? colors.border : '#DCE5F2';

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={[styles.scrollContent, { paddingBottom: Math.max(24, insets.bottom + 16) }]}
      bounces={false}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.heroSection, { paddingTop: Math.max(28, insets.top + 18) }]}>
        {isChangeMode && navigation.canGoBack() ? (
          <Pressable
            onPress={() => navigation.goBack()}
            hitSlop={10}
            style={[styles.backBtn, { top: Math.max(16, insets.top + 8) }]}
          >
            <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
          </Pressable>
        ) : null}

        <View style={styles.avatarRing}>
          <View style={styles.avatarInner}>
            <Image
              source={getProfileAvatarSource(user?.gender)}
              style={styles.avatarImage}
              resizeMode="cover"
            />
          </View>
        </View>

        <Text style={styles.heroTitle}>
          {step === 'create'
            ? isChangeMode
              ? 'New Transaction PIN'
              : 'Create Transaction PIN'
            : 'Confirm Transaction PIN'}
        </Text>
        <Text style={styles.heroSubtitle}>
          {step === 'create'
            ? 'Set a 4-digit PIN to authorize purchases and transfers'
            : 'Re-enter your 4-digit PIN to confirm'}
        </Text>

        <View style={styles.pinBox}>
          {[0, 1, 2, 3].map((index) => {
            const filled = index < activePin.length;
            const isCurrent = index === activePin.length;
            return (
              <View
                key={index}
                style={[
                  styles.pinDotSlot,
                  filled && styles.pinDotSlotFilled,
                  isCurrent && styles.pinDotSlotActive,
                ]}
              >
                {filled ? <View style={styles.pinDotFill} /> : null}
              </View>
            );
          })}
        </View>

        {error ? (
          <View style={styles.errorPill}>
            <Text style={styles.errorPillText}>{error}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.keypadWrap}>
        {KEYPAD_ROWS.map((row) => (
          <View key={row.join('-')} style={styles.keypadRow}>
            {row.map((digit) => (
              <Pressable
                key={digit}
                onPress={() => handleDigit(digit)}
                style={({ pressed }) => [
                  styles.keyCircle,
                  { backgroundColor: keyBg, borderColor: keyBorder },
                  pressed && styles.keyPressed,
                ]}
              >
                <Text style={[styles.keyText, { color: colors.textPrimary }]}>{digit}</Text>
              </Pressable>
            ))}
          </View>
        ))}

        <View style={styles.keypadRow}>
          <Pressable
            onPress={handleReset}
            style={({ pressed }) => [
              styles.keyCircle,
              styles.keyGhost,
              pressed && styles.keyPressed,
            ]}
          >
            <Text style={[styles.resetText, { color: colors.textSecondary }]}>
              {step === 'confirm' || firstPin.length > 0 ? 'Reset' : ''}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => handleDigit('0')}
            style={({ pressed }) => [
              styles.keyCircle,
              { backgroundColor: keyBg, borderColor: keyBorder },
              pressed && styles.keyPressed,
            ]}
          >
            <Text style={[styles.keyText, { color: colors.textPrimary }]}>0</Text>
          </Pressable>

          <Pressable
            onPress={handleBackspace}
            accessibilityLabel="Backspace"
            style={({ pressed }) => [
              styles.keyCircle,
              { backgroundColor: keyBg, borderColor: keyBorder },
              pressed && styles.keyPressed,
            ]}
          >
            <Ionicons name="backspace-outline" size={24} color={colors.textPrimary} />
          </Pressable>
        </View>

        <Pressable
          disabled={saving || activePin.length < 4}
          onPress={() => void handleSubmit()}
          accessibilityLabel="Confirm Transaction PIN"
          style={({ pressed }) => [
            styles.confirmCircle,
            activePin.length < 4 && {
              backgroundColor: keyBg,
              borderWidth: 1,
              borderColor: keyBorder,
            },
            pressed && styles.keyPressed,
          ]}
        >
          {saving ? (
            <ButtonLoadingContent label="" color="#FFFFFF" />
          ) : (
            <Ionicons
              name="checkmark"
              size={28}
              color={activePin.length < 4 ? colors.textSecondary : '#FFFFFF'}
            />
          )}
        </Pressable>

        {!isChangeMode ? (
          <Pressable
            disabled={saving}
            onPress={() => navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] })}
            hitSlop={10}
            style={styles.skipBtn}
          >
            <Text style={[styles.skipText, { color: colors.textSecondary }]}>
              Set up later
            </Text>
          </Pressable>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  heroSection: {
    backgroundColor: THEME.colors.deepNavy,
    paddingHorizontal: 24,
    paddingBottom: 34,
    borderBottomLeftRadius: 34,
    borderBottomRightRadius: 34,
    alignItems: 'center',
  },
  backBtn: {
    position: 'absolute',
    left: 18,
    padding: 6,
  },
  avatarRing: {
    width: 82,
    height: 82,
    borderRadius: 41,
    backgroundColor: 'rgba(255,255,255,0.18)',
    padding: 4,
    marginBottom: 16,
  },
  avatarInner: {
    flex: 1,
    borderRadius: 38,
    backgroundColor: '#EFF6FF',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImage: {
    width: '100%',
    height: '100%',
    transform: [{ scale: 1.06 }],
  },
  avatarText: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 26,
    fontWeight: '800',
    color: THEME.colors.deepNavy,
  },
  heroTitle: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 21,
    fontWeight: '800',
    color: '#FFFFFF',
    textAlign: 'center',
  },
  heroSubtitle: {
    fontFamily: THEME.fonts.regular,
    fontSize: 13,
    color: '#CBD5E1',
    textAlign: 'center',
    marginTop: 6,
    marginBottom: 20,
  },
  pinBox: {
    flexDirection: 'row',
    gap: 14,
    paddingHorizontal: 22,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: 'rgba(37, 99, 235, 0.55)',
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
  },
  pinDotSlot: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinDotSlotActive: {
    borderColor: THEME.colors.electricBlue,
  },
  pinDotSlotFilled: {
    borderColor: '#60A5FA',
    backgroundColor: 'rgba(37, 99, 235, 0.25)',
  },
  pinDotFill: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
  },
  errorPill: {
    marginTop: 12,
    backgroundColor: 'rgba(220, 38, 38, 0.22)',
    borderColor: 'rgba(248, 113, 113, 0.5)',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  errorPillText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#FECACA',
    textAlign: 'center',
  },
  keypadWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    paddingTop: 24,
    gap: 14,
  },
  keypadRow: {
    flexDirection: 'row',
    gap: 24,
    justifyContent: 'center',
  },
  keyCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyGhost: {
    borderWidth: 0,
    backgroundColor: 'transparent',
  },
  keyPressed: {
    opacity: 0.72,
    transform: [{ scale: 0.96 }],
  },
  keyText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 24,
    fontWeight: '700',
  },
  resetText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
  },
  confirmCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: THEME.colors.electricBlue,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
    ...THEME.shadows.primaryButton,
  },
  skipBtn: {
    marginTop: 4,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  skipText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
  },
});
