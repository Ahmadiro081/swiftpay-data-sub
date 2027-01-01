import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import * as Google from 'expo-auth-session/providers/google';
import type { AuthSessionResult } from 'expo-auth-session';

// Complete pending auth sessions cleanly when returning from Chrome Custom Tabs.
WebBrowser.maybeCompleteAuthSession();

export interface MobileGoogleConfig {
  webClientId: string;
  androidClientId: string;
  isExpoGo: boolean;
  platform: string;
}

export interface MobileGoogleReadiness {
  canLaunchInteractive: boolean;
  reasonCode:
    | 'ready'
    | 'demo_mode'
    | 'missing_web_client_id'
    | 'expo_go_unsupported'
    | 'missing_android_client_id';
  message?: string;
}

export type MobileGooglePromptOutcome =
  | { status: 'success'; idToken: string }
  | { status: 'cancelled'; message: string }
  | { status: 'blocked'; reasonCode: MobileGoogleReadiness['reasonCode']; message: string }
  | { status: 'error'; message: string };

export function detectIsExpoGo(): boolean {
  try {
    return (
      Constants.executionEnvironment === ExecutionEnvironment.StoreClient ||
      Constants.appOwnership === 'expo'
    );
  } catch {
    return false;
  }
}

export function getMobileGoogleConfig(): MobileGoogleConfig {
  return {
    webClientId: (process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID || '').trim(),
    androidClientId: (process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID || '').trim(),
    isExpoGo: detectIsExpoGo(),
    platform: Platform.OS,
  };
}

export function evaluateMobileGoogleReadiness(params: {
  isDemoMode: boolean;
  config: MobileGoogleConfig;
}): MobileGoogleReadiness {
  const { isDemoMode, config } = params;

  if (isDemoMode) {
    return {
      canLaunchInteractive: false,
      reasonCode: 'demo_mode',
      message:
        'Google Sign-In requires a live Laravel API connection (EXPO_PUBLIC_API_BASE_URL). Use Demo Customer/Reseller or email/phone login.',
    };
  }

  if (!config.webClientId) {
    return {
      canLaunchInteractive: false,
      reasonCode: 'missing_web_client_id',
      message:
        'Google Sign-In is temporarily unavailable on this build. Please sign in with your email/phone and password.',
    };
  }

  if (config.isExpoGo) {
    return {
      canLaunchInteractive: false,
      reasonCode: 'expo_go_unsupported',
      message:
        'Google Sign-In is not available in Expo Go preview. Use the Android app build or sign in with your email/phone and password.',
    };
  }

  if (config.platform === 'android' && !config.androidClientId) {
    return {
      canLaunchInteractive: false,
      reasonCode: 'missing_android_client_id',
      message:
        'Google Sign-In is not yet configured for this Android app build. Please sign in with your email/phone and password.',
    };
  }

  return { canLaunchInteractive: true, reasonCode: 'ready' };
}

export function extractGoogleIdTokenFromAuthResult(
  result: AuthSessionResult | null | undefined
): MobileGooglePromptOutcome {
  if (!result) {
    return { status: 'error', message: 'Google Sign-In did not return a response.' };
  }

  if (result.type === 'cancel' || result.type === 'dismiss') {
    return { status: 'cancelled', message: 'Google Sign-In was cancelled.' };
  }

  if (result.type === 'locked') {
    return {
      status: 'error',
      message: 'Another Google Sign-In prompt is already open. Please complete or dismiss it first.',
    };
  }

  if (result.type === 'error') {
    const errMsg =
      result.error?.message ||
      result.params?.error_description ||
      result.params?.error ||
      'Google authentication failed.';
    return { status: 'error', message: errMsg };
  }

  if (result.type === 'success') {
    const idToken = (result.params?.id_token || result.authentication?.idToken || '').trim();
    if (!idToken) {
      return {
        status: 'error',
        message: 'Google Sign-In completed without returning an OIDC ID token.',
      };
    }
    return { status: 'success', idToken };
  }

  return { status: 'error', message: 'Unexpected Google Sign-In result.' };
}

export function useMobileGoogleAuth(isDemoMode: boolean) {
  const config = getMobileGoogleConfig();
  const readiness = evaluateMobileGoogleReadiness({ isDemoMode, config });

  // Always call the Expo AuthSession hook unconditionally to preserve React Hook rules.
  const [request, , promptAsync] = Google.useIdTokenAuthRequest({
    webClientId: config.webClientId || undefined,
    androidClientId: config.androidClientId || config.webClientId || undefined,
    clientId: config.webClientId || undefined,
  });

  const startGoogleAuth = async (): Promise<MobileGooglePromptOutcome> => {
    if (!readiness.canLaunchInteractive) {
      return {
        status: 'blocked',
        reasonCode: readiness.reasonCode,
        message:
          readiness.message ||
          'Google Sign-In is not available in this build environment.',
      };
    }

    if (!request) {
      return {
        status: 'error',
        message: 'Google Sign-In is still initializing. Please try again in a moment.',
      };
    }

    try {
      const result = await promptAsync();
      return extractGoogleIdTokenFromAuthResult(result);
    } catch (err: unknown) {
      return {
        status: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to open Google Sign-In. Please sign in with your email/phone and password.',
      };
    }
  };

  return {
    readiness,
    isRequestReady: Boolean(request),
    startGoogleAuth,
  };
}
