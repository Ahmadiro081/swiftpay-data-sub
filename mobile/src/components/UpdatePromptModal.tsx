import React, { useEffect, useState } from 'react';
import {
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Application from 'expo-application';
import * as SecureStore from 'expo-secure-store';
import { useAppTheme } from '../contexts/ThemeContext';
import { mobileApiRequest } from '../services/mobileApiClient';
import { THEME } from '../theme/tokens';

const DEFAULT_PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=ng.swiftpaydatasub.app';
const DISMISS_KEY = 'swiftpay_update_dismissed_v1';
const DISMISS_WINDOW_MS = 24 * 60 * 60 * 1000;

interface PlatformStatusPayload {
  latest_android_version_code?: number;
  android_update_url?: string;
  android_force_update?: boolean;
}

export function UpdatePromptModal() {
  const { colors } = useAppTheme();
  const [visible, setVisible] = useState(false);
  const [updateUrl, setUpdateUrl] = useState(DEFAULT_PLAY_STORE_URL);
  const [forceUpdate, setForceUpdate] = useState(false);
  const [targetVersionCode, setTargetVersionCode] = useState<number>(0);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    if (!(process.env.EXPO_PUBLIC_API_BASE_URL || '').trim()) return;

    let cancelled = false;

    const checkForUpdate = async () => {
      const installedCode = Number(Application.nativeBuildVersion ?? 0);
      if (!Number.isFinite(installedCode) || installedCode <= 0) return;

      const res = await mobileApiRequest<PlatformStatusPayload>('/api/v1/platform/status', {
        method: 'GET',
        timeoutMs: 8000,
      });

      if (cancelled || !res.success || !res.data) return;

      const latestCode = Number(res.data.latest_android_version_code ?? 0);
      if (!Number.isFinite(latestCode) || latestCode <= installedCode) return;

      const forced = Boolean(res.data.android_force_update);
      if (!forced) {
        try {
          const raw = await SecureStore.getItemAsync(DISMISS_KEY);
          if (raw) {
            const parsed = JSON.parse(raw) as { versionCode?: number; at?: number };
            if (
              parsed.versionCode === latestCode &&
              typeof parsed.at === 'number' &&
              Date.now() - parsed.at < DISMISS_WINDOW_MS
            ) {
              return;
            }
          }
        } catch {
          // Ignore SecureStore errors.
        }
      }

      if (cancelled) return;
      setTargetVersionCode(latestCode);
      setForceUpdate(forced);
      setUpdateUrl(
        typeof res.data.android_update_url === 'string' && res.data.android_update_url.trim()
          ? res.data.android_update_url.trim()
          : DEFAULT_PLAY_STORE_URL
      );
      setVisible(true);
    };

    void checkForUpdate();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleUpdateNow = async () => {
    const targetUrl = updateUrl.trim() || DEFAULT_PLAY_STORE_URL;
    try {
      await Linking.openURL(targetUrl);
    } catch {
      await Linking.openURL(DEFAULT_PLAY_STORE_URL).catch(() => {});
    }
  };

  const handleDismiss = async () => {
    if (forceUpdate) return;
    setVisible(false);
    try {
      await SecureStore.setItemAsync(
        DISMISS_KEY,
        JSON.stringify({ versionCode: targetVersionCode, at: Date.now() })
      );
    } catch {
      // Ignore SecureStore errors.
    }
  };

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => void handleDismiss()}
    >
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={styles.iconCircle}>
            <Ionicons name="cloud-download-outline" size={28} color="#FFFFFF" />
          </View>

          <Text style={[styles.title, { color: colors.textPrimary }]}>Update Available</Text>
          <Text style={[styles.body, { color: colors.textSecondary }]}>
            A newer version of SWIFTPAY DATA SUB is available on Google Play with the latest fixes
            and improvements.
          </Text>

          <Pressable
            onPress={() => void handleUpdateNow()}
            style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.86 }]}
          >
            <Ionicons name="logo-google-playstore" size={18} color="#FFFFFF" />
            <Text style={styles.primaryBtnText}>Update on Play Store</Text>
          </Pressable>

          {!forceUpdate ? (
            <Pressable
              onPress={() => void handleDismiss()}
              style={({ pressed }) => [styles.laterBtn, pressed && { opacity: 0.72 }]}
            >
              <Text style={[styles.laterBtnText, { color: colors.textSecondary }]}>Later</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.62)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 22,
    borderWidth: 1,
    padding: 22,
    alignItems: 'center',
  },
  iconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: THEME.colors.electricBlue,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 19,
    fontWeight: '800',
    textAlign: 'center',
  },
  body: {
    fontFamily: THEME.fonts.regular,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: 8,
    marginBottom: 20,
  },
  primaryBtn: {
    width: '100%',
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: THEME.colors.electricBlue,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    ...THEME.shadows.primaryButton,
  },
  primaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  laterBtn: {
    marginTop: 10,
    paddingVertical: 8,
    paddingHorizontal: 18,
  },
  laterBtnText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13.5,
    fontWeight: '600',
  },
});
