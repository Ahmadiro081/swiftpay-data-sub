import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { THEME } from '../theme/tokens';

export type AppThemeMode = 'light' | 'dark';

export interface AppThemeColors {
  background: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  primary: string;
  softBlue: string;
  bannerBg: string;
  bannerBorder: string;
  bannerText: string;
  tabBg: string;
  headerBg: string;
}

const LIGHT_COLORS: AppThemeColors = {
  background: THEME.colors.background,
  surface: THEME.colors.white,
  surfaceElevated: THEME.colors.white,
  border: THEME.colors.border,
  textPrimary: THEME.colors.deepNavy,
  textSecondary: THEME.colors.textMuted,
  primary: THEME.colors.primary,
  softBlue: THEME.colors.softBlue,
  bannerBg: THEME.colors.softBlue,
  bannerBorder: THEME.colors.softBlueBorder,
  bannerText: THEME.colors.deepNavy,
  tabBg: THEME.colors.white,
  headerBg: THEME.colors.white,
};

const DARK_COLORS: AppThemeColors = {
  background: '#071633',
  surface: '#0D1F42',
  surfaceElevated: '#12295E',
  border: '#1E3A6E',
  textPrimary: '#FFFFFF',
  textSecondary: '#94A3B8',
  primary: '#00C2FF',
  softBlue: '#12295E',
  bannerBg: '#0D1F42',
  bannerBorder: '#1E3A6E',
  bannerText: '#E2E8F0',
  tabBg: '#071633',
  headerBg: '#0D1F42',
};

const THEME_STORAGE_KEY = 'swiftpay_mobile_theme_mode';

interface ThemeContextValue {
  mode: AppThemeMode;
  isDark: boolean;
  colors: AppThemeColors;
  toggleTheme: () => void;
  setTheme: (next: AppThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [mode, setMode] = useState<AppThemeMode>('light');

  useEffect(() => {
    let mounted = true;
    SecureStore.getItemAsync(THEME_STORAGE_KEY)
      .then((saved) => {
        if (mounted && (saved === 'light' || saved === 'dark')) {
          setMode(saved);
        }
      })
      .catch(() => {
        // Ignore storage read failure in restricted environments
      });
    return () => {
      mounted = false;
    };
  }, []);

  const setTheme = useCallback((next: AppThemeMode) => {
    setMode(next);
    SecureStore.setItemAsync(THEME_STORAGE_KEY, next).catch(() => {
      // Ignore persistence error
    });
  }, []);

  const toggleTheme = useCallback(() => {
    setMode((prev) => {
      const next: AppThemeMode = prev === 'dark' ? 'light' : 'dark';
      SecureStore.setItemAsync(THEME_STORAGE_KEY, next).catch(() => {
        // Ignore persistence error
      });
      return next;
    });
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      isDark: mode === 'dark',
      colors: mode === 'dark' ? DARK_COLORS : LIGHT_COLORS,
      toggleTheme,
      setTheme,
    }),
    [mode, setTheme, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export function useAppTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useAppTheme must be used inside ThemeProvider');
  }
  return ctx;
}

/**
 * Compact 36x20 pill light/dark mode toggle for mobile headers.
 */
export function CompactThemeToggle() {
  const { isDark, toggleTheme } = useAppTheme();
  const anim = useRef(new Animated.Value(isDark ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(anim, {
      toValue: isDark ? 1 : 0,
      duration: 180,
      useNativeDriver: true,
    }).start();
  }, [anim, isDark]);

  const translateX = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [2, 18],
  });

  return (
    <Pressable
      onPress={toggleTheme}
      hitSlop={10}
      accessibilityRole="switch"
      accessibilityState={{ checked: isDark }}
      accessibilityLabel={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      style={[
        styles.track,
        isDark ? styles.trackDark : styles.trackLight,
      ]}
    >
      <Animated.View
        style={[
          styles.thumb,
          isDark ? styles.thumbDark : styles.thumbLight,
          { transform: [{ translateX }] },
        ]}
      >
        <Ionicons
          name={isDark ? 'moon' : 'sunny'}
          size={10}
          color={isDark ? '#FFFFFF' : '#D97706'}
        />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: {
    width: 36,
    height: 20,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
    position: 'relative',
  },
  trackLight: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
  },
  trackDark: {
    backgroundColor: '#1E293B',
    borderColor: '#334155',
  },
  thumb: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.14,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  thumbLight: {
    backgroundColor: '#FFFFFF',
  },
  thumbDark: {
    backgroundColor: '#0B3CFF',
  },
});
