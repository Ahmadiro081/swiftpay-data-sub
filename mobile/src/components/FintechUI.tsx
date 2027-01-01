import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
} from 'react-native';
import { THEME } from '../theme/tokens';

export type SpinnerSizeVariant = 'button' | 'inline' | 'page';

const MOBILE_SPINNER_PX: Record<SpinnerSizeVariant, number> = {
  button: 18,
  inline: 20,
  page: 26,
};

export function LoadingSpinner({
  size = 'inline',
  color = THEME.colors.electricBlue,
  label = 'Loading',
}: {
  size?: SpinnerSizeVariant;
  color?: string;
  label?: string;
}) {
  const indicatorSize = Platform.OS === 'android'
    ? MOBILE_SPINNER_PX[size]
    : size === 'page'
    ? 'large'
    : 'small';

  return (
    <ActivityIndicator
      size={indicatorSize}
      color={color}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
    />
  );
}

export function InlineLoading({
  size = 'inline',
  label = 'Loading...',
  color = THEME.colors.electricBlue,
  textColor = THEME.colors.secondaryText,
}: {
  size?: 'inline' | 'page';
  label?: string;
  color?: string;
  textColor?: string;
}) {
  return (
    <View style={styles.inlineLoadingRow}>
      <LoadingSpinner size={size} color={color} label={label} />
      {label ? <Text style={[styles.inlineLoadingText, { color: textColor }]}>{label}</Text> : null}
    </View>
  );
}

export function ButtonLoadingContent({
  label = 'Loading...',
  color = THEME.colors.white,
}: {
  label?: string;
  color?: string;
}) {
  return (
    <View style={styles.btnLoadingRow}>
      <LoadingSpinner size="button" color={color} label={label} />
      <Text style={[styles.btnLoadingText, { color }]}>{label}</Text>
    </View>
  );
}

const LANDING_LOGO = require('../../assets/brand/danmusa-logo-landing.png');

export function DanmusaWelcomeLoader({
  message = 'Preparing your dashboard...',
  overlay = false,
}: {
  message?: string;
  overlay?: boolean;
}) {
  const pulseScale = useRef(new Animated.Value(0.88)).current;
  const pulseOpacity = useRef(new Animated.Value(0.55)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.parallel([
        Animated.sequence([
          Animated.timing(pulseScale, {
            toValue: 1.45,
            duration: 1200,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(pulseScale, {
            toValue: 0.88,
            duration: 0,
            useNativeDriver: true,
          }),
        ]),
        Animated.sequence([
          Animated.timing(pulseOpacity, {
            toValue: 0,
            duration: 1200,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(pulseOpacity, {
            toValue: 0.55,
            duration: 0,
            useNativeDriver: true,
          }),
        ]),
      ])
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [pulseOpacity, pulseScale]);

  return (
    <View
      style={[
        styles.welcomeLoaderRoot,
        overlay ? styles.welcomeLoaderOverlay : styles.welcomeLoaderFull,
      ]}
      pointerEvents="auto"
      accessibilityRole="progressbar"
      accessibilityLabel={message}
    >
      <View style={styles.welcomeLoaderStage}>
        <Animated.View
          style={[
            styles.welcomeLoaderPulse,
            {
              opacity: pulseOpacity,
              transform: [{ scale: pulseScale }],
            },
          ]}
        />
        <View style={styles.welcomeLoaderBadge}>
          <Image
            source={LANDING_LOGO}
            style={styles.welcomeLoaderLogo}
            resizeMode="cover"
            accessibilityLabel="SWIFTPAY DATA SUB"
          />
        </View>
      </View>
    </View>
  );
}

const LOGO_3_SYMBOL = require('../../assets/brand/danmusa-logo-3-symbol.png');
const LOGO_3_SYMBOL_LIGHT = require('../../assets/brand/danmusa-logo-3-symbol-light.png');

export function BrandMark({
  size = 36,
  inverted = false,
}: {
  size?: number;
  inverted?: boolean;
}) {
  return (
    <View
      style={[
        styles.logoMarkWrap,
        { width: size, height: size, borderRadius: Math.round(size * 0.24) },
      ]}
    >
      <Image
        source={inverted ? LOGO_3_SYMBOL_LIGHT : LOGO_3_SYMBOL}
        style={{ width: size, height: size, borderRadius: Math.round(size * 0.24) }}
        resizeMode="cover"
        accessibilityLabel="SWIFTPAY DATA SUB logo"
      />
    </View>
  );
}

export function BrandHeader({
  subtitle,
  inverted = false,
}: {
  subtitle?: string;
  inverted?: boolean;
}) {
  return (
    <View style={styles.brandWrap}>
      <View style={styles.brandRow}>
        <BrandMark size={42} inverted={inverted} />
        <View>
          <Text style={[styles.brandName, inverted && styles.brandNameInverted]}>
            SWIFTPAY <Text style={styles.brandHighlight}>DATA SUB</Text>
          </Text>
          {subtitle ? (
            <Text style={[styles.brandSubtitle, inverted && styles.brandSubtitleInverted]}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>
    </View>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  const isSuccess =
    normalized === 'successful' ||
    normalized === 'active' ||
    normalized === 'approved' ||
    normalized === 'paid' ||
    normalized === 'resolved';
  const isPending =
    normalized === 'pending' ||
    normalized === 'in progress' ||
    normalized === 'open' ||
    normalized === 'pending verification';
  const isReversed = normalized === 'reversed' || normalized === 'closed';

  const bg = isSuccess
    ? '#DCFCE7'
    : isPending
    ? '#FFEDD5'
    : isReversed
    ? THEME.colors.background
    : THEME.colors.dangerSoft;

  const dot = isSuccess
    ? '#16A34A'
    : isPending
    ? '#F97316'
    : isReversed
    ? THEME.colors.secondaryText
    : THEME.colors.danger;

  const text = isSuccess
    ? '#15803D'
    : isPending
    ? '#C2410C'
    : isReversed
    ? THEME.colors.secondaryText
    : THEME.colors.danger;

  const formattedStatus = status
    ? status.charAt(0).toUpperCase() + status.slice(1)
    : status;

  return (
    <View style={[styles.statusPill, { backgroundColor: bg }]}>
      <View style={[styles.statusDot, { backgroundColor: dot }]} />
      <Text style={[styles.statusText, { color: text }]}>{formattedStatus}</Text>
    </View>
  );
}

export function FintechInput({
  style,
  onFocus,
  onBlur,
  ...props
}: TextInputProps) {
  const [focused, setFocused] = useState(false);

  return (
    <TextInput
      placeholderTextColor={`${THEME.colors.secondaryText}99`}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        onBlur?.(e);
      }}
      style={[
        styles.input,
        focused && styles.inputFocused,
        style,
      ]}
      {...props}
    />
  );
}

const styles = StyleSheet.create({
  brandWrap: {
    alignItems: 'center',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  logoMarkWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  logoMarkLight: {
    backgroundColor: THEME.colors.white,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    ...THEME.shadows.card,
  },
  logoMarkInverted: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
  brandName: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 17,
    fontWeight: '800',
    color: THEME.colors.deepNavy,
    letterSpacing: -0.3,
  },
  brandNameInverted: {
    color: THEME.colors.white,
  },
  brandHighlight: {
    color: THEME.colors.electricBlue,
  },
  brandSubtitle: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    marginTop: 1,
  },
  brandSubtitleInverted: {
    color: '#CBD5E1',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: THEME.radius.pill,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
  },
  input: {
    fontFamily: THEME.fonts.regular,
    backgroundColor: THEME.colors.white,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    borderRadius: THEME.radius.md,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    color: THEME.colors.deepNavy,
  },
  inputFocused: {
    borderColor: THEME.colors.electricBlue,
    backgroundColor: THEME.colors.white,
  },
  inlineLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 12,
  },
  inlineLoadingText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 13,
  },
  btnLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  btnLoadingText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
  },
  welcomeLoaderRoot: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  welcomeLoaderFull: {
    flex: 1,
    backgroundColor: THEME.colors.background,
  },
  welcomeLoaderOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 999,
    backgroundColor: 'rgba(246, 248, 255, 0.82)',
  },
  welcomeLoaderStage: {
    width: 64,
    height: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  welcomeLoaderPulse: {
    position: 'absolute',
    width: 60,
    height: 60,
    borderRadius: 16,
    backgroundColor: 'rgba(37, 99, 235, 0.28)',
  },
  welcomeLoaderBadge: {
    width: 56,
    height: 56,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: THEME.colors.electricBlue,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: THEME.colors.electricBlue,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 6,
  },
  welcomeLoaderLogo: {
    width: '100%',
    height: '100%',
  },
});
