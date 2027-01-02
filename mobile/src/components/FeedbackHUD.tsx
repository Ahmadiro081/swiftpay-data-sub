import React, { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  dismissMobileNotification,
  mobileNotify,
  type MobileNotifyOptions,
} from '../services/notify';
import { THEME } from '../theme/tokens';

export type MobileFeedbackHUDVariant =
  | 'success'
  | 'error'
  | 'warning'
  | 'info'
  | 'processing';

export interface MobileFeedbackHUDProps {
  visible: boolean;
  variant: MobileFeedbackHUDVariant;
  message: string;
  subtitle?: string;
  isDark?: boolean;
  onDismiss?: () => void;
}

const MOBILE_HUD_STYLES: Record<
  MobileFeedbackHUDVariant,
  { iconColor: string; icon: keyof typeof Ionicons.glyphMap }
> = {
  success: {
    iconColor: '#00A651',
    icon: 'checkmark',
  },
  error: {
    iconColor: '#E5484D',
    icon: 'close',
  },
  warning: {
    iconColor: '#D97706',
    icon: 'alert',
  },
  info: {
    iconColor: '#0B3CFF',
    icon: 'information',
  },
  processing: {
    iconColor: '#0B3CFF',
    icon: 'sync',
  },
};

export function showSuccess(message: string, options?: MobileNotifyOptions): string {
  return mobileNotify.success(message, options);
}

export function showError(message: string, options?: MobileNotifyOptions): string {
  return mobileNotify.error(message, options);
}

export function showWarning(message: string, options?: MobileNotifyOptions): string {
  return mobileNotify.warning(message, options);
}

export function showInfo(message: string, options?: MobileNotifyOptions): string {
  return mobileNotify.info(message, options);
}

export function dismissFeedbackHUD(id?: string): void {
  dismissMobileNotification(id);
}

export function FeedbackHUD({
  visible,
  variant,
  message,
  isDark = false,
  onDismiss,
}: MobileFeedbackHUDProps) {
  const opacity = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(0.94)).current;
  const iconScale = useRef(new Animated.Value(0.88)).current;

  const isProcessing = variant === 'processing';

  useEffect(() => {
    if (!visible) {
      opacity.setValue(0);
      scale.setValue(0.94);
      iconScale.setValue(0.88);
      return;
    }

    opacity.setValue(0);
    scale.setValue(0.94);
    iconScale.setValue(0.88);

    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 150,
        useNativeDriver: true,
      }),
      Animated.timing(scale, {
        toValue: 1,
        duration: 150,
        useNativeDriver: true,
      }),
      Animated.timing(iconScale, {
        toValue: 1,
        duration: 150,
        useNativeDriver: true,
      }),
    ]).start();
  }, [visible, variant, message, opacity, scale, iconScale]);

  // Android hardware back button dismisses non-processing HUD without navigating
  useEffect(() => {
    if (!visible || isProcessing || !onDismiss) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onDismiss();
      return true;
    });
    return () => sub.remove();
  }, [visible, isProcessing, onDismiss]);

  if (!visible) return null;

  const tone = MOBILE_HUD_STYLES[variant];

  const triggerDismiss = () => {
    if (isProcessing || !onDismiss) return;
    Animated.timing(opacity, {
      toValue: 0,
      duration: 150,
      useNativeDriver: true,
    }).start(() => {
      onDismiss();
    });
  };

  return (
    <Animated.View
      style={[styles.backdrop, { opacity }]}
      accessibilityLiveRegion="polite"
    >
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={triggerDismiss}
        disabled={isProcessing}
      />
      <Animated.View
        style={[
          styles.card,
          {
            backgroundColor: isDark ? '#101B33' : '#FFFFFF',
            transform: [{ scale }],
          },
        ]}
      >
        <Pressable
          onPress={triggerDismiss}
          disabled={isProcessing}
          style={styles.cardInner}
          accessibilityRole="alert"
          accessibilityLabel={message}
        >
          <Animated.View
            style={[
              styles.iconCircle,
              {
                backgroundColor: 'transparent',
                borderColor: tone.iconColor,
                transform: [{ scale: iconScale }],
              },
            ]}
          >
            {isProcessing ? (
              <ActivityIndicator size="small" color={tone.iconColor} style={{ transform: [{ scale: 0.65 }] }} />
            ) : (
              <Ionicons name={tone.icon} size={14} color={tone.iconColor} />
            )}
          </Animated.View>

          <Text
            style={[styles.title, { color: isDark ? '#FFFFFF' : '#071633' }]}
            numberOfLines={2}
            ellipsizeMode="tail"
          >
            {message}
          </Text>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 24,
    backgroundColor: 'rgba(7, 22, 51, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  card: {
    width: 112,
    height: 112,
    borderRadius: 56,
    overflow: 'hidden',
    shadowColor: '#071633',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.16,
    shadowRadius: 16,
    elevation: 10,
  },
  cardInner: {
    width: 112,
    height: 112,
    padding: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    marginTop: 6,
    maxWidth: 84,
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 15,
  },
});
