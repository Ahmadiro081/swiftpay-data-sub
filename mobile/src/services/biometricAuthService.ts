import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';

export const BIOMETRIC_ENABLED_KEY = 'dds_biometric_enabled_v1';
export const BIOMETRIC_TOKEN_KEY = 'dds_biometric_sanctum_token_v1';
export const BIOMETRIC_ACCOUNT_HINT_KEY = 'dds_biometric_account_hint_v1';

export interface BiometricAccountHint {
  userId: string;
  maskedIdentifier: string;
  role: string;
  gender?: 'male' | 'female' | null;
}

export interface BiometricAvailability {
  hasHardware: boolean;
  isEnrolled: boolean;
  isAvailable: boolean;
  supportsFingerprint: boolean;
  supportedTypes: number[];
  statusLabel: string;
  detailMessage: string;
}

export interface BiometricPromptResult {
  success: boolean;
  error?: string;
  errorCode?: string;
}

export interface BiometricAuthDeps {
  localAuth: Pick<
    typeof LocalAuthentication,
    | 'hasHardwareAsync'
    | 'isEnrolledAsync'
    | 'supportedAuthenticationTypesAsync'
    | 'authenticateAsync'
  >;
  secureStore: Pick<
    typeof SecureStore,
    'getItemAsync' | 'setItemAsync' | 'deleteItemAsync'
  >;
}

const defaultDeps: BiometricAuthDeps = {
  localAuth: LocalAuthentication,
  secureStore: SecureStore,
};

export function maskIdentifierForDisplay(identifier: string): string {
  const trimmed = identifier.trim();
  if (!trimmed) return 'Account';
  const atIndex = trimmed.indexOf('@');
  if (atIndex > 1) {
    const local = trimmed.slice(0, atIndex);
    const domain = trimmed.slice(atIndex);
    return `${local.slice(0, 2)}***${domain}`;
  }
  if (trimmed.length >= 7) {
    return `${trimmed.slice(0, 4)}***${trimmed.slice(-3)}`;
  }
  return `${trimmed.slice(0, 2)}***`;
}

export async function getBiometricAvailability(
  deps: BiometricAuthDeps = defaultDeps
): Promise<BiometricAvailability> {
  try {
    const [hasHardware, isEnrolled, supportedTypes] = await Promise.all([
      deps.localAuth.hasHardwareAsync(),
      deps.localAuth.isEnrolledAsync(),
      deps.localAuth.supportedAuthenticationTypesAsync(),
    ]);

    const supportsFingerprint = supportedTypes.includes(
      LocalAuthentication.AuthenticationType.FINGERPRINT
    );
    const isAvailable = Boolean(hasHardware && isEnrolled);

    if (!hasHardware) {
      return {
        hasHardware: false,
        isEnrolled: false,
        isAvailable: false,
        supportsFingerprint: false,
        supportedTypes,
        statusLabel: 'Hardware Unavailable',
        detailMessage:
          'This device does not have a supported fingerprint sensor. Sign in using your email/phone and password.',
      };
    }

    if (!isEnrolled) {
      return {
        hasHardware: true,
        isEnrolled: false,
        isAvailable: false,
        supportsFingerprint,
        supportedTypes,
        statusLabel: 'No Fingerprints Enrolled',
        detailMessage:
          'No fingerprint is enrolled on this Android device. Add a fingerprint in Device Settings → Security, then return here to enable fingerprint login.',
      };
    }

    return {
      hasHardware: true,
      isEnrolled: true,
      isAvailable: true,
      supportsFingerprint,
      supportedTypes,
      statusLabel: supportsFingerprint ? 'Fingerprint Ready' : 'Biometrics Ready',
      detailMessage: supportsFingerprint
        ? 'Android fingerprint authentication is available on this device.'
        : 'Device biometric authentication is available on this device.',
    };
  } catch {
    return {
      hasHardware: false,
      isEnrolled: false,
      isAvailable: false,
      supportsFingerprint: false,
      supportedTypes: [],
      statusLabel: 'Biometrics Unavailable',
      detailMessage:
        'Could not access native biometric hardware in this runtime. Use email/phone and password to sign in.',
    };
  }
}

export async function promptBiometricAuthentication(
  promptMessage: string,
  deps: BiometricAuthDeps = defaultDeps
): Promise<BiometricPromptResult> {
  try {
    const result = await deps.localAuth.authenticateAsync({
      promptMessage,
      cancelLabel: 'Use Password',
      fallbackLabel: 'Use Password',
      disableDeviceFallback: true,
    });

    if (result.success) {
      return { success: true };
    }

    const code = result.error || 'authentication_failed';
    if (code === 'user_cancel' || code === 'system_cancel' || code === 'app_cancel') {
      return {
        success: false,
        errorCode: code,
        error: 'Fingerprint verification cancelled. You can sign in with your password instead.',
      };
    }
    if (code === 'lockout' || code === 'lockout_permanent') {
      return {
        success: false,
        errorCode: code,
        error:
          'Biometric sensor is temporarily locked after too many attempts. Sign in with your email/phone and password.',
      };
    }
    if (code === 'not_enrolled') {
      return {
        success: false,
        errorCode: code,
        error:
          'No fingerprints are currently enrolled on this device. Sign in with your password and re-enroll your fingerprint.',
      };
    }
    return {
      success: false,
      errorCode: code,
      error: 'Fingerprint verification failed. Try again or sign in with your password.',
    };
  } catch {
    return {
      success: false,
      errorCode: 'biometric_runtime_error',
      error: 'Native biometric prompt could not start. Please sign in with your password.',
    };
  }
}

export async function isBiometricLoginConfigured(
  deps: BiometricAuthDeps = defaultDeps
): Promise<boolean> {
  try {
    const flag = await deps.secureStore.getItemAsync(BIOMETRIC_ENABLED_KEY);
    return flag === 'true';
  } catch {
    return false;
  }
}

export async function getBiometricAccountHint(
  deps: BiometricAuthDeps = defaultDeps
): Promise<BiometricAccountHint | null> {
  try {
    const raw = await deps.secureStore.getItemAsync(BIOMETRIC_ACCOUNT_HINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BiometricAccountHint>;
    if (
      typeof parsed.userId === 'string' &&
      parsed.userId.trim() !== '' &&
      typeof parsed.maskedIdentifier === 'string' &&
      typeof parsed.role === 'string'
    ) {
      return {
        userId: parsed.userId.trim(),
        maskedIdentifier: parsed.maskedIdentifier,
        role: parsed.role,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Stores ONLY an active Laravel Sanctum API token in Expo SecureStore.
 * Never stores plaintext passwords, biometric templates, or demo session credentials.
 */
export async function saveBiometricSessionCredential(
  token: string,
  accountHint: BiometricAccountHint,
  deps: BiometricAuthDeps = defaultDeps
): Promise<{ ok: boolean; error?: string }> {
  const cleanToken = token.trim();
  if (!cleanToken || cleanToken.toLowerCase().startsWith('demo')) {
    return {
      ok: false,
      error: 'A valid Laravel session credential is required to enable fingerprint login.',
    };
  }

  if (!accountHint.userId || !accountHint.userId.trim()) {
    return {
      ok: false,
      error: 'A valid account identity is required to bind fingerprint login.',
    };
  }

  try {
    await deps.secureStore.setItemAsync(BIOMETRIC_TOKEN_KEY, cleanToken);
    await deps.secureStore.setItemAsync(BIOMETRIC_ENABLED_KEY, 'true');
    await deps.secureStore.setItemAsync(BIOMETRIC_ACCOUNT_HINT_KEY, JSON.stringify(accountHint));
    return { ok: true };
  } catch {
    await clearBiometricSessionCredential(deps);
    return {
      ok: false,
      error: 'Could not save session credential to Android SecureStore.',
    };
  }
}

/**
 * When the already-enrolled user signs in with their password and receives a fresh Sanctum token,
 * update the stored biometric token for THAT SAME userId only. Never modifies another user's enrollment.
 */
export async function refreshBiometricTokenIfSameUser(
  userId: string,
  freshToken: string,
  accountHint: BiometricAccountHint,
  deps: BiometricAuthDeps = defaultDeps
): Promise<boolean> {
  const configured = await isBiometricLoginConfigured(deps);
  if (!configured) return false;
  const existingHint = await getBiometricAccountHint(deps);
  if (!existingHint || existingHint.userId !== userId) {
    return false;
  }
  const res = await saveBiometricSessionCredential(freshToken, accountHint, deps);
  return res.ok;
}

export async function clearBiometricSessionCredential(
  deps: BiometricAuthDeps = defaultDeps
): Promise<void> {
  try {
    await Promise.all([
      deps.secureStore.deleteItemAsync(BIOMETRIC_TOKEN_KEY),
      deps.secureStore.deleteItemAsync(BIOMETRIC_ENABLED_KEY),
      deps.secureStore.deleteItemAsync(BIOMETRIC_ACCOUNT_HINT_KEY),
    ]);
  } catch {
    // SecureStore unavailable outside native runtime
  }
}

/**
 * Enforces native biometric verification BEFORE reading any stored authentication token.
 */
export async function authenticateAndRetrieveBiometricToken(
  deps: BiometricAuthDeps = defaultDeps
): Promise<{
  ok: boolean;
  token?: string;
  accountHint?: BiometricAccountHint;
  error?: string;
  errorCode?: string;
  shouldDisableBiometric?: boolean;
}> {
  const availability = await getBiometricAvailability(deps);
  if (!availability.isAvailable) {
    return {
      ok: false,
      errorCode: availability.hasHardware ? 'not_enrolled' : 'no_hardware',
      error: availability.detailMessage,
    };
  }

  const configured = await isBiometricLoginConfigured(deps);
  if (!configured) {
    return {
      ok: false,
      errorCode: 'not_configured',
      error: 'Fingerprint login is not enabled on this device. Sign in with your password first.',
    };
  }

  const prompt = await promptBiometricAuthentication(
    'Verify your fingerprint to sign in to SWIFTPAY DATA SUB',
    deps
  );
  if (!prompt.success) {
    return {
      ok: false,
      errorCode: prompt.errorCode,
      error: prompt.error,
    };
  }

  let storedToken: string | null = null;
  try {
    storedToken = await deps.secureStore.getItemAsync(BIOMETRIC_TOKEN_KEY);
  } catch {
    storedToken = null;
  }

  if (!storedToken || !storedToken.trim() || storedToken.toLowerCase().startsWith('demo')) {
    await clearBiometricSessionCredential(deps);
    return {
      ok: false,
      errorCode: 'missing_credential',
      shouldDisableBiometric: true,
      error:
        'Stored fingerprint session is no longer available (for example, after device fingerprint changes or sign-out). Sign in with your password and re-enable fingerprint login.',
    };
  }

  const accountHint = await getBiometricAccountHint(deps);
  if (!accountHint || !accountHint.userId) {
    await clearBiometricSessionCredential(deps);
    return {
      ok: false,
      errorCode: 'account_binding_missing',
      shouldDisableBiometric: true,
      error:
        'Biometric enrollment is missing account binding. Please sign in with your password and re-enable fingerprint login.',
    };
  }

  return {
    ok: true,
    token: storedToken.trim(),
    accountHint,
  };
}
