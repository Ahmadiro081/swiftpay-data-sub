import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  NOTIFICATION_COLORS,
  NOTIFICATION_SPECS,
  type NotificationType,
} from '../../../shared/constants/notifications';
import {
  dismissMobileNotification,
  subscribeMobileNotifications,
  type MobileNotificationItem,
} from '../services/notify';
import { THEME } from '../theme/tokens';

function getIconSymbol(type: NotificationType): string {
  switch (type) {
    case 'success':
      return '✓';
    case 'error':
      return '✕';
    case 'warning':
      return '!';
    case 'info':
      return 'i';
  }
}

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<MobileNotificationItem[]>([]);
  const { width } = useWindowDimensions();
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(-12)).current;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissingRef = useRef(false);

  const current = items[0] ?? null;

  const clearAutoTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const handleDismiss = useCallback(
    (id: string) => {
      if (dismissingRef.current) return;
      dismissingRef.current = true;
      clearAutoTimer();

      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 0,
          duration: 150,
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: -10,
          duration: 150,
          useNativeDriver: true,
        }),
      ]).start(() => {
        dismissingRef.current = false;
        dismissMobileNotification(id);
      });
    },
    [clearAutoTimer, opacity, translateY]
  );

  useEffect(() => {
    return subscribeMobileNotifications((nextItems) => {
      setItems(nextItems);
    });
  }, []);

  useEffect(() => {
    clearAutoTimer();
    dismissingRef.current = false;

    if (!current) {
      opacity.setValue(0);
      translateY.setValue(-12);
      return;
    }

    opacity.setValue(0);
    translateY.setValue(-12);

    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }),
      Animated.spring(translateY, {
        toValue: 0,
        friction: 9,
        tension: 100,
        useNativeDriver: true,
      }),
    ]).start();

    const autoDuration = Math.min(current.durationMs, current.type === 'error' ? 4000 : 2500);
    timerRef.current = setTimeout(() => {
      handleDismiss(current.id);
    }, autoDuration);

    return () => {
      clearAutoTimer();
    };
  }, [current, clearAutoTimer, handleDismiss, opacity, translateY]);

  const spec = current ? NOTIFICATION_SPECS[current.type] : null;
  const maxToastWidth = Math.min(340, Math.max(220, width - 32));

  return (
    <View style={styles.root}>
      {children}

      {current && spec ? (
        <SafeAreaView pointerEvents="box-none" style={styles.overlay} edges={['top']}>
          <Animated.View
            style={{
              opacity,
              transform: [{ translateY }],
              maxWidth: maxToastWidth,
            }}
            accessibilityLiveRegion="polite"
          >
            <Pressable
              onPress={() => handleDismiss(current.id)}
              style={[styles.pill, { borderColor: spec.border }]}
              accessibilityRole="button"
              accessibilityLabel={current.description}
            >
              <View style={[styles.iconCircle, { backgroundColor: spec.accent }]}>
                <Text style={styles.iconSymbol}>{getIconSymbol(current.type)}</Text>
              </View>
              <Text style={styles.message} numberOfLines={2}>
                {current.description}
              </Text>
            </Pressable>
          </Animated.View>
        </SafeAreaView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 20,
    alignItems: 'center',
    paddingTop: 10,
    paddingHorizontal: 16,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: NOTIFICATION_COLORS.white,
    borderRadius: 999,
    borderWidth: 1,
    paddingVertical: 8,
    paddingLeft: 10,
    paddingRight: 16,
    shadowColor: NOTIFICATION_COLORS.navy,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 14,
    elevation: 8,
  },
  iconCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconSymbol: {
    fontSize: 13,
    fontWeight: '800',
    color: NOTIFICATION_COLORS.white,
    includeFontPadding: false,
  },
  message: {
    flexShrink: 1,
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '600',
    color: NOTIFICATION_COLORS.navy,
    lineHeight: 18,
  },
});
