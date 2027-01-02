import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View, type DimensionValue } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '../contexts/ThemeContext';
import { THEME } from '../theme/tokens';

/**
 * Prevents raw SQL, stack traces, internal endpoints, tokens, or technical
 * exception messages from leaking into mobile error states.
 */
export function sanitizeMobileError(
  raw?: string | null,
  fallback = 'We could not load this section right now. Please try again.'
): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 180) return fallback;
  const unsafePattern =
    /(sqlstate|select\s+.+\s+from|stack trace|exception|syntax error|bearer\s+[a-z0-9]|\/api\/v\d|c:\\|\/var\/www|undefined is not|cannot read propert|econnrefused|500 internal)/i;
  if (unsafePattern.test(trimmed)) return fallback;
  return trimmed;
}

export function MobileSkeletonBlock({
  width = '100%',
  height = 16,
  radius = 12,
}: {
  width?: DimensionValue;
  height?: number;
  radius?: number;
}) {
  const { isDark } = useAppTheme();
  const opacity = useRef(new Animated.Value(0.65)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 750, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.55, duration: 750, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return (
    <Animated.View
      style={{
        width,
        height,
        borderRadius: radius,
        backgroundColor: isDark ? '#12295E' : '#E8EDF7',
        opacity,
      }}
    />
  );
}

export function MobileListSkeleton({ rows = 4 }: { rows?: number }) {
  const { colors } = useAppTheme();
  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      {Array.from({ length: rows }).map((_, i) => (
        <View
          key={i}
          style={[
            styles.listRow,
            i < rows - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
          ]}
        >
          <MobileSkeletonBlock width={38} height={38} radius={12} />
          <View style={{ flex: 1, gap: 6 }}>
            <MobileSkeletonBlock width="55%" height={13} radius={6} />
            <MobileSkeletonBlock width="75%" height={11} radius={6} />
          </View>
          <View style={{ alignItems: 'flex-end', gap: 6 }}>
            <MobileSkeletonBlock width={58} height={13} radius={6} />
            <MobileSkeletonBlock width={42} height={10} radius={6} />
          </View>
        </View>
      ))}
    </View>
  );
}

export function MobilePlanGridSkeleton() {
  const { colors } = useAppTheme();
  return (
    <View style={styles.planGrid}>
      {Array.from({ length: 6 }).map((_, i) => (
        <View
          key={i}
          style={[styles.planTile, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <MobileSkeletonBlock width={54} height={18} radius={6} />
          <MobileSkeletonBlock width={62} height={14} radius={999} />
          <MobileSkeletonBlock width={48} height={14} radius={6} />
        </View>
      ))}
    </View>
  );
}

export function MobileEmptyState({
  icon = 'file-tray-outline',
  title,
  subtitle,
  actionLabel,
  onAction,
}: {
  icon?: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const { colors, isDark } = useAppTheme();
  return (
    <View style={[styles.stateCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View
        style={[
          styles.iconCircle,
          { backgroundColor: isDark ? '#12295E' : '#EAF0FF' },
        ]}
      >
        <Ionicons name={icon} size={20} color="#0B3CFF" />
      </View>
      <Text style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
      {subtitle ? (
        <Text style={[styles.subtitle, { color: colors.textSecondary }]} numberOfLines={2}>
          {subtitle}
        </Text>
      ) : null}
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.85 }]}
        >
          <Text style={styles.primaryBtnText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function MobileErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
}: {
  title?: string;
  message?: string | null;
  onRetry?: () => void;
}) {
  const { colors } = useAppTheme();
  const safeMessage = sanitizeMobileError(message);

  return (
    <View
      accessibilityRole="alert"
      style={[styles.stateCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
    >
      <View style={[styles.iconCircle, { backgroundColor: '#FEE2E2' }]}>
        <Ionicons name="alert-circle-outline" size={20} color="#DC2626" />
      </View>
      <Text style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
      <Text style={[styles.subtitle, { color: colors.textSecondary }]} numberOfLines={2}>
        {safeMessage}
      </Text>
      {onRetry ? (
        <Pressable
          onPress={onRetry}
          style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.85 }]}
        >
          <Ionicons name="refresh" size={16} color="#FFFFFF" />
          <Text style={styles.primaryBtnText}>Retry</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  planGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 10,
  },
  planTile: {
    width: '48.2%',
    minHeight: 104,
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  stateCard: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingVertical: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  title: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
  subtitle: {
    fontFamily: THEME.fonts.regular,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 19,
  },
  primaryBtn: {
    marginTop: 14,
    minHeight: 44,
    paddingHorizontal: 20,
    borderRadius: 14,
    backgroundColor: '#0B3CFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  primaryBtnText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
});
