/**
 * SWIFTPAY DATA SUB — Google Identity Services (GIS) Web Loader & Helper
 *
 * Loads https://accounts.google.com/gsi/client at most once per page session
 * and exposes typed helpers for obtaining a Google OIDC ID token (credential)
 * to be verified server-side by Laravel POST /api/v1/auth/google.
 */

export const GOOGLE_GSI_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const GOOGLE_GSI_SCRIPT_ID = 'swiftpay-google-gsi-script';

export interface GoogleCredentialResponse {
  credential?: string;
  select_by?: string;
  clientId?: string;
}

export interface GooglePromptMomentNotification {
  isDisplayMoment?: () => boolean;
  isDisplayed?: () => boolean;
  isNotDisplayed?: () => boolean;
  getNotDisplayedReason?: () => string;
  isSkippedMoment?: () => boolean;
  getSkippedReason?: () => string;
  isDismissedMoment?: () => boolean;
  getDismissedReason?: () => string;
}

interface GoogleIdApi {
  initialize: (config: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    context?: 'signin' | 'signup' | 'use';
    ux_mode?: 'popup' | 'redirect';
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: {
      type?: 'standard' | 'icon';
      theme?: 'outline' | 'filled_blue' | 'filled_black';
      size?: 'large' | 'medium' | 'small';
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
      shape?: 'rectangular' | 'pill' | 'circle' | 'square';
      logo_alignment?: 'left' | 'center';
      width?: number | string;
    }
  ) => void;
  prompt: (momentListener?: (notification: GooglePromptMomentNotification) => void) => void;
  cancel: () => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleIdApi;
      };
    };
  }
}

let gsiLoadPromise: Promise<GoogleIdApi> | null = null;

export function getGoogleWebClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim();
}

export function resetGoogleIdentityLoaderForTests(): void {
  gsiLoadPromise = null;
}

/**
 * Safely loads Google Identity Services script once without creating duplicates.
 */
export function loadGoogleIdentityServices(timeoutMs = 10000): Promise<GoogleIdApi> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Google Sign-In is only available in a browser environment.'));
  }

  if (window.google?.accounts?.id) {
    return Promise.resolve(window.google.accounts.id);
  }

  if (gsiLoadPromise) {
    return gsiLoadPromise;
  }

  gsiLoadPromise = new Promise<GoogleIdApi>((resolve, reject) => {
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (err) {
        gsiLoadPromise = null;
        reject(err);
      } else if (window.google?.accounts?.id) {
        resolve(window.google.accounts.id);
      } else {
        gsiLoadPromise = null;
        reject(new Error('Google Identity Services loaded without exposing accounts.id.'));
      }
    };

    const timer = window.setTimeout(() => {
      finish(new Error('Timed out while loading Google Sign-In. Check your internet connection.'));
    }, timeoutMs);

    const existingScript =
      (document.getElementById(GOOGLE_GSI_SCRIPT_ID) as HTMLScriptElement | null) ??
      (document.querySelector(`script[src="${GOOGLE_GSI_SCRIPT_URL}"]`) as HTMLScriptElement | null);

    if (existingScript) {
      if (window.google?.accounts?.id) {
        finish();
        return;
      }
      existingScript.addEventListener('load', () => finish(), { once: true });
      existingScript.addEventListener(
        'error',
        () => finish(new Error('Failed to load Google Sign-In script.')),
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.id = GOOGLE_GSI_SCRIPT_ID;
    script.src = GOOGLE_GSI_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => finish();
    script.onerror = () => finish(new Error('Failed to load Google Sign-In script.'));
    document.head.appendChild(script);
  });

  return gsiLoadPromise;
}
