import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  MailCheck,
  MapPin,
  Search,
  ShieldCheck,
  Wifi,
  Zap,
} from 'lucide-react';
import { toast } from '../../services/notify';
import { NIGERIAN_STATES } from '../../../../shared/constants/vtu';
import { useAppState } from '../../contexts/AppStateContext';
import { useGlobalLoading } from '../../contexts/LoadingContext';
import {
  apiRequest,
  getStoredWebAuthToken,
  integrationConfig,
  LARAVEL_API_ROUTES,
} from '../../services/apiClient';
import {
  getGoogleWebClientId,
  loadGoogleIdentityServices,
} from '../../services/googleIdentity';
import { isAdminRole } from '../../types';
import type { UserRole } from '../../types';
import { cn } from '../../utils/cn';
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  type ForgotPasswordFormValues,
  type LoginFormValues,
  type RegisterFormValues,
} from '../../utils/validation';
import { BrandLogo } from '../../components/common/BrandAndNetwork';
import { Button, FieldError, FieldLabel, Input, Spinner } from '../../components/ui/primitives';

const DEMO_LOGIN_PLACEHOLDER = 'Enter your email or phone';

function getWebPasswordStrength(pw: string): {
  label: string;
  color: string;
  segments: number;
} {
  if (!pw) return { label: '', color: '#94A3B8', segments: 0 };
  let score = 0;
  if (pw.length >= 8) score++;
  if (/[A-Z]/.test(pw)) score++;
  if (/[0-9]/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  if (score <= 1) return { label: 'Weak — use 8+ chars, uppercase & number', color: '#DC2626', segments: 1 };
  if (score === 2) return { label: 'Fair — add uppercase or a number', color: '#D97706', segments: 2 };
  return { label: 'Strong password', color: '#0F766E', segments: 3 };
}

function GoogleBrandSvg() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

function ContinueWithGoogleButton({
  disabled,
  loading = false,
  context = 'signin',
  onCredential,
  onStatusMessage,
}: {
  disabled?: boolean;
  loading?: boolean;
  context?: 'signin' | 'signup';
  onCredential: (idToken: string) => Promise<void> | void;
  onStatusMessage: (message: string, isError?: boolean) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onCredentialRef = useRef(onCredential);
  const onStatusMessageRef = useRef(onStatusMessage);
  const [gsiReady, setGsiReady] = useState(false);
  const [gsiLoadError, setGsiLoadError] = useState('');

  onCredentialRef.current = onCredential;
  onStatusMessageRef.current = onStatusMessage;

  const clientId = getGoogleWebClientId();
  const canUseLiveGoogle = Boolean(clientId && integrationConfig.laravelApiConfigured);

  useEffect(() => {
    if (!canUseLiveGoogle) {
      setGsiReady(false);
      return;
    }

    let cancelled = false;
    setGsiLoadError('');

    loadGoogleIdentityServices()
      .then((googleId) => {
        if (cancelled || !containerRef.current) return;

        googleId.initialize({
          client_id: clientId,
          context,
          ux_mode: 'popup',
          cancel_on_tap_outside: true,
          callback: (response) => {
            const token = response?.credential?.trim();
            if (!token) {
              onStatusMessageRef.current(
                'Google Sign-In was cancelled or did not return an identity token.',
                false
              );
              return;
            }
            void onCredentialRef.current(token);
          },
        });

        containerRef.current.innerHTML = '';
        const targetWidth = Math.max(
          240,
          Math.min(400, Math.floor(containerRef.current.getBoundingClientRect().width || 360))
        );
        googleId.renderButton(containerRef.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: context === 'signup' ? 'signup_with' : 'continue_with',
          shape: 'pill',
          logo_alignment: 'left',
          width: targetWidth,
        });
        setGsiReady(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to load Google Identity Services right now.';
        setGsiLoadError(msg);
        setGsiReady(false);
      });

    return () => {
      cancelled = true;
    };
  }, [canUseLiveGoogle, clientId, context]);

  const handleFallbackClick = () => {
    if (!clientId) {
      onStatusMessage(
        'Google Sign-In is currently unavailable. Please sign in with your email/phone and password.',
        false
      );
      return;
    }
    if (!integrationConfig.laravelApiConfigured) {
      onStatusMessage(
        'Google Sign-In is unavailable in offline demo mode. Please sign in with your email/phone and password.',
        false
      );
      return;
    }
    if (gsiLoadError) {
      onStatusMessage(
        `${gsiLoadError} Please check your connection or sign in with your email/phone and password.`,
        true
      );
      return;
    }
    onStatusMessage('Loading Google Sign-In. Please wait a moment and try again.', false);
  };

  return (
    <div className={cn('w-full', (disabled || loading) && 'pointer-events-none opacity-65')}>
      {loading ? (
        <button
          type="button"
          disabled
          aria-busy="true"
          className="w-full h-11 rounded-full bg-white border border-[#747775]/45 text-[#1F1F1F] text-sm font-medium inline-flex items-center justify-center gap-3 shadow-xs"
        >
          <Spinner size="button" tone="primary" label="Verifying Google sign-in" />
          <span>Verifying with Google...</span>
        </button>
      ) : (
        <>
          {canUseLiveGoogle && (
            <div
              ref={containerRef}
              className={cn(
                'w-full flex justify-center overflow-hidden rounded-full',
                !gsiReady && 'hidden'
              )}
              aria-label="Continue with Google"
            />
          )}
          {(!canUseLiveGoogle || !gsiReady) && (
            <button
              type="button"
              disabled={disabled}
              onClick={handleFallbackClick}
              className="w-full h-11 rounded-full bg-white border border-[#747775]/45 hover:bg-[#F8F9FA] hover:border-[#747775]/75 active:bg-[#F1F3F4] text-[#1F1F1F] text-sm font-medium inline-flex items-center justify-center gap-3 shadow-xs transition-all cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4285F4]"
            >
              <GoogleBrandSvg />
              <span>{context === 'signup' ? 'Sign up with Google' : 'Continue with Google'}</span>
            </button>
          )}
        </>
      )}
    </div>
  );
}

function StateOfOriginSelect({
  id,
  value,
  onChange,
  disabled,
  error,
}: {
  id: string;
  value: string;
  onChange: (state: string) => void;
  disabled?: boolean;
  error?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const wrapperRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [...NIGERIAN_STATES];
    return NIGERIAN_STATES.filter((st) => st.toLowerCase().includes(q));
  }, [search]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  return (
    <div ref={wrapperRef} className="relative">
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          setSearch('');
          setOpen((prev) => !prev);
        }}
        className={cn(
          'w-full h-[50px] rounded-[14px] border bg-white pl-9 pr-3.5 text-left text-[15px] flex items-center justify-between gap-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#EAF0FF] disabled:opacity-50 relative',
          error ? 'border-[#DC2626]' : 'border-[#E2E8F0] hover:border-[#0B3CFF]'
        )}
      >
        <MapPin className="h-4 w-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <span className={cn('truncate', value ? 'text-[#101D35] font-medium' : 'text-[#94A3B8]')}>
          {value || 'Select your State of Origin'}
        </span>
        <ChevronDown className={cn('h-4 w-4 text-[#64748B] shrink-0 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="absolute z-40 mt-1.5 w-full rounded-xl border border-[#CBD5E1] bg-white shadow-[0_12px_32px_rgba(16,29,53,0.14)] overflow-hidden">
          <div className="p-2 border-b border-[#E2E8F0] bg-[#F6F8FF]">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search state or FCT..."
                autoFocus
                aria-label="Search State of Origin"
                className="w-full h-9 rounded-lg border border-[#CBD5E1] bg-white pl-8 pr-3 text-xs text-[#101D35] focus:outline-none focus:ring-2 focus:ring-[#2474E8]"
              />
            </div>
          </div>
          <ul
            role="listbox"
            aria-label="Nigerian States of Origin"
            className="max-h-56 overflow-y-auto py-1"
          >
            {filtered.length === 0 ? (
              <li className="px-3.5 py-3 text-xs text-[#64748B] text-center">
                No matching Nigerian state found.
              </li>
            ) : (
              filtered.map((stateItem) => {
                const selected = stateItem === value;
                return (
                  <li key={stateItem} role="option" aria-selected={selected}>
                    <button
                      type="button"
                      onClick={() => {
                        onChange(stateItem);
                        setOpen(false);
                      }}
                      className={cn(
                        'w-full px-3.5 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer',
                        selected
                          ? 'bg-[#EAF0FF] text-[#0B3CFF] font-bold'
                          : 'text-[#0A1633] hover:bg-[#F6F8FF]'
                      )}
                    >
                      <span>{stateItem}</span>
                      {selected && <Check className="h-3.5 w-3.5 text-[#0B3CFF] shrink-0" />}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

const AUTH_INPUT_BASE =
  'w-full h-[50px] rounded-[14px] border bg-white px-4 text-[15px] text-[#0A1633] placeholder:text-[#94A3B8] transition-colors focus:outline-none focus:ring-4';
const AUTH_INPUT_NORMAL = 'border-[#E2E8F0] focus:border-[#0B3CFF] focus:ring-[#EAF0FF]';
const AUTH_INPUT_ERROR = 'border-[#DC2626] focus:border-[#DC2626] focus:ring-[#FEE2E2]';
const AUTH_PRIMARY_BTN =
  'w-full h-[50px] rounded-[14px] bg-[#0B3CFF] hover:bg-[#0930CC] active:bg-[#0930CC] text-white text-[15px] font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:bg-[#93C5FD] disabled:cursor-not-allowed';

function OtpCodeInput({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] || '');

  const updateAt = (index: number, char: string) => {
    const clean = char.replace(/\D/g, '');
    if (!clean) {
      const next = digits.map((d, idx) => (idx === index ? '' : d)).join('');
      onChange(next);
      return;
    }
    if (clean.length > 1) {
      const pasted = clean.slice(0, 6);
      onChange(pasted);
      const focusIdx = Math.min(pasted.length, 5);
      inputsRef.current[focusIdx]?.focus();
      return;
    }
    const nextArr = [...digits];
    nextArr[index] = clean;
    onChange(nextArr.join(''));
    if (index < 5) {
      inputsRef.current[index + 1]?.focus();
    }
  };

  return (
    <div className="grid grid-cols-6 gap-2">
      {digits.map((digit, index) => (
        <input
          key={index}
          id={index === 0 ? id : `${id}-${index}`}
          ref={(el) => {
            inputsRef.current[index] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          maxLength={6}
          disabled={disabled}
          value={digit}
          aria-label={`Digit ${index + 1} of 6`}
          onChange={(e) => updateAt(index, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !digit && index > 0) {
              inputsRef.current[index - 1]?.focus();
            }
          }}
          className="h-12 w-full rounded-[14px] border border-[#E2E8F0] bg-white text-center text-[18px] font-bold tabular-nums text-[#0A1633] transition-colors focus:outline-none focus:border-[#0B3CFF] focus:ring-4 focus:ring-[#EAF0FF] disabled:opacity-50"
        />
      ))}
    </div>
  );
}

function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  icon?: 'user' | 'register' | 'reset';
  activeTab?: 'login' | 'register';
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-[100dvh] w-full bg-[#F6F8FF] font-sans flex flex-col lg:flex-row overflow-x-clip">
      {/* Desktop 45% Left Brand Panel */}
      <aside className="hidden lg:flex lg:w-[45%] lg:min-h-[100dvh] bg-[#071633] text-white p-10 xl:p-14 flex-col justify-between shrink-0">
        <div>
          <Link
            to="/"
            className="inline-flex items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00C2FF]"
          >
            <BrandLogo inverted />
          </Link>
        </div>

        <div className="max-w-md space-y-4 my-10">
          <h2 className="font-sans text-[34px] leading-[1.15] font-bold tracking-tight text-white">
            Data, airtime and bills. Fast and secure.
          </h2>
          <p className="text-[15px] leading-[1.6] text-[#CBD5E1]">
            Fund your wallet once and pay for MTN, Airtel, Glo, 9mobile data, airtime, electricity,
            cable TV, and exam PINs from one reliable dashboard.
          </p>
        </div>

        <div className="space-y-3.5 border-t border-white/10 pt-6">
          {[
            { icon: Zap, label: 'Instant delivery' },
            { icon: ShieldCheck, label: 'Secure wallet' },
            { icon: Wifi, label: 'All major networks' },
          ].map(({ icon: Icon, label }) => (
            <div key={label} className="flex items-center gap-3 text-[14px] font-medium text-white">
              <span className="h-8 w-8 rounded-[10px] bg-white/10 text-[#00C2FF] flex items-center justify-center shrink-0">
                <Icon className="h-4 w-4" />
              </span>
              <span>{label}</span>
            </div>
          ))}
        </div>
      </aside>

      {/* Mobile/Tablet Top Navy Header (< 1024px) */}
      <div className="lg:hidden bg-[#071633] text-white rounded-b-[24px] px-4 pt-5 pb-11">
        <div className="max-w-[440px] mx-auto space-y-4">
          <div className="flex items-center justify-between gap-3">
            <Link
              to="/"
              className="inline-flex items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00C2FF]"
            >
              <BrandLogo inverted compact />
            </Link>
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#CBD5E1] hover:text-white transition-colors rounded-[10px] px-2.5 py-1.5 border border-white/15"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Website</span>
            </Link>
          </div>
          <p className="font-sans text-[18px] leading-[1.3] font-bold text-white">
            Data, airtime and bills. Fast and secure.
          </p>
        </div>
      </div>

      {/* Desktop 55% Right Form Panel / Mobile Form Area */}
      <main className="flex-1 lg:w-[55%] flex flex-col items-center justify-start lg:justify-center px-4 pb-10 lg:py-10 -mt-6 lg:mt-0">
        <div className="w-full max-w-[440px] space-y-4">
          <div className="hidden lg:flex justify-end">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#64748B] hover:text-[#0A1633] transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Website</span>
            </Link>
          </div>

          <div className="w-full bg-white rounded-[20px] border border-[#E2E8F0] p-6 sm:p-8">
            <div className="mb-6">
              <h1 className="font-sans text-[24px] leading-[1.2] font-bold tracking-tight text-[#0A1633]">
                {title}
              </h1>
              {subtitle ? (
                <p className="mt-1.5 text-[14px] text-[#64748B] leading-[1.5]">{subtitle}</p>
              ) : null}
            </div>

            {children}
          </div>
        </div>
      </main>
    </div>
  );
}

export function LoginPage() {
  const { loginWithIdentifier, loginAsDemoPersona, loginWithGoogleIdToken, loginWithLaravel } =
    useAppState();
  const { isLoading: globalLoading } = useGlobalLoading();
  const navigate = useNavigate();

  // Preload portal layout and customer dashboard chunks while the user types.
  useEffect(() => {
    void import('../../components/layout/PortalLayout');
    void import('../customer/CustomerOverviewPage');
  }, []);
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState('');
  const [googleNotice, setGoogleNotice] = useState('');
  const [searchParams] = useSearchParams();
  const isIdleLogout = searchParams.get('reason') === 'idle';
  const [maintenanceInfo, setMaintenanceInfo] = useState<{ active: boolean; message: string }>({
    active: false,
    message: '',
  });
  const [activeAction, setActiveAction] = useState<'login' | 'google' | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!integrationConfig.laravelApiConfigured) return;
    let cancelled = false;
    void apiRequest<{
      data?: { maintenance_mode?: boolean; maintenance_message?: string };
    }>('/api/v1/platform/status', { method: 'GET' }).then((res) => {
      if (cancelled || !res.ok || !res.data?.data) return;
      if (res.data.data.maintenance_mode) {
        setMaintenanceInfo({
          active: true,
          message:
            res.data.data.maintenance_message ||
            'Platform is undergoing scheduled maintenance.',
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { rememberMe: true },
  });

  const busy = isSubmitting || globalLoading || activeAction !== null;
  const loginIncomplete = !watch('identifier')?.trim() || !watch('password');

  // Role is always taken from the authenticated account, never from user selection.
  const redirectForRole = (role: UserRole, userId?: string) => {
    try {
      const savedRoute = localStorage.getItem('swiftpay_idle_resume_route') || '';
      const savedUserId = localStorage.getItem('swiftpay_idle_resume_user_id') || '';
      localStorage.removeItem('swiftpay_idle_resume_route');
      localStorage.removeItem('swiftpay_idle_resume_user_id');

      if (savedRoute && (!userId || !savedUserId || savedUserId === String(userId))) {
        const allowedPrefix = isAdminRole(role)
          ? '/admin'
          : role === 'reseller'
          ? '/reseller'
          : '/dashboard';
        if (savedRoute.startsWith(allowedPrefix)) {
          navigate(savedRoute, { replace: true });
          return;
        }
      }
    } catch {
      // Ignore storage errors.
    }

    if (isAdminRole(role)) navigate('/admin');
    else if (role === 'reseller') navigate('/reseller');
    else navigate('/dashboard');
  };

  const onSubmit = async (data: LoginFormValues) => {
    if (inFlightRef.current || busy) return;
    setAuthError('');
    setGoogleNotice('');
    inFlightRef.current = true;
    setActiveAction('login');
    try {
      const useLaravel = integrationConfig.laravelApiConfigured;
      let result;
      if (useLaravel) {
        result = await loginWithLaravel(data.identifier, data.password);
      } else {
        await new Promise((r) => setTimeout(r, 150));
        result = loginWithIdentifier(data.identifier);
      }
      if (!result.ok || !result.user) {
        const errMsg = result.error || 'Unable to sign in. Please check your credentials.';
        if (maintenanceInfo.active && errMsg.toLowerCase().includes('maintenance')) {
          toast.warning(errMsg);
          navigate('/', { replace: true });
          return;
        }
        setAuthError(errMsg);
        return;
      }
      toast.success(`Welcome back, ${result.user.fullName}.`);
      redirectForRole(result.user.role, result.user.id);
    } finally {
      inFlightRef.current = false;
      setActiveAction(null);
    }
  };

  const handleGoogleCredential = async (idToken: string) => {
    if (inFlightRef.current || busy) return;
    setAuthError('');
    setGoogleNotice('');
    inFlightRef.current = true;
    setActiveAction('google');
    try {
      const result = await loginWithGoogleIdToken(idToken);
      if (!result.ok || !result.user) {
        const errMsg = result.error || 'Google Sign-In failed. Please try again.';
        if (maintenanceInfo.active && errMsg.toLowerCase().includes('maintenance')) {
          toast.warning(errMsg);
          navigate('/', { replace: true });
          return;
        }
        setAuthError(errMsg);
        return;
      }
      toast.success(
        result.isNewUser
          ? `Account created with Google. Welcome, ${result.user.fullName}.`
          : `Welcome back, ${result.user.fullName}.`
      );
      redirectForRole(result.user.role, result.user.id);
    } finally {
      inFlightRef.current = false;
      setActiveAction(null);
    }
  };

  const handleGoogleStatusMessage = (message: string, isError?: boolean) => {
    if (isError) {
      setGoogleNotice('');
      setAuthError(message);
    } else {
      setAuthError('');
      setGoogleNotice(message);
    }
  };

  const handleQuickDemo = () => {
    const u = loginAsDemoPersona('customer');
    toast.success(`Demo session started for ${u.fullName}.`);
    redirectForRole(u.role);
  };

  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? 'Welcome, Good Morning' : hour < 17 ? 'Welcome, Good Afternoon' : 'Welcome, Good Evening';

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to access your wallet and services.">
      {isIdleLogout && (
        <div
          className="mb-4 rounded-[14px] border border-[#BFDBFE] bg-[#EAF0FF] px-3.5 py-3 text-[14px] font-medium text-[#071633] flex items-start gap-2.5"
          role="status"
        >
          <AlertCircle className="h-4 w-4 text-[#0B3CFF] shrink-0 mt-0.5" />
          <span>You were signed out after 15 minutes of inactivity. Sign in to resume where you left off.</span>
        </div>
      )}

      {maintenanceInfo.active && (
        <div
          className="mb-4 rounded-[14px] border border-amber-300 bg-[#FEF3C7] px-3.5 py-3 text-[14px] text-[#92400E] space-y-1.5"
          role="status"
        >
          <p className="font-semibold">Scheduled Maintenance Active</p>
          <p>{maintenanceInfo.message}</p>
          <Link to="/" className="inline-block font-bold underline">
            Go to Main Website →
          </Link>
        </div>
      )}

      {authError && (
        <div
          className="mb-4 rounded-[14px] border border-[#FECACA] bg-[#FEE2E2] px-3.5 py-3 text-[14px] font-medium text-[#DC2626] flex items-start gap-2.5"
          role="alert"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{authError}</span>
        </div>
      )}

      {googleNotice && (
        <div
          className="mb-4 rounded-[14px] border border-[#BFDBFE] bg-[#EAF0FF] px-3.5 py-3 text-[14px] font-medium text-[#071633] flex items-start gap-2.5"
          role="status"
        >
          <CheckCircle2 className="h-4 w-4 text-[#0B3CFF] shrink-0 mt-0.5" />
          <span>{googleNotice}</span>
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <div>
          <label
            htmlFor="login-id"
            className="block text-[13px] font-semibold text-[#0A1633] mb-1.5"
          >
            Email or Phone Number
          </label>
          <input
            id="login-id"
            type="text"
            autoComplete="username"
            placeholder="Enter your email or phone"
            disabled={busy}
            className={cn(
              AUTH_INPUT_BASE,
              errors.identifier ? AUTH_INPUT_ERROR : AUTH_INPUT_NORMAL
            )}
            {...register('identifier')}
          />
          {errors.identifier?.message && (
            <p className="mt-1.5 text-[12px] font-medium text-[#DC2626]">{errors.identifier.message}</p>
          )}
        </div>

        <div>
          <label
            htmlFor="login-pw"
            className="block text-[13px] font-semibold text-[#0A1633] mb-1.5"
          >
            Password
          </label>
          <div className="relative">
            <input
              id="login-pw"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="Enter your password"
              disabled={busy}
              className={cn(
                AUTH_INPUT_BASE,
                'pr-12',
                errors.password ? AUTH_INPUT_ERROR : AUTH_INPUT_NORMAL
              )}
              {...register('password')}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 h-8 w-8 rounded-[8px] flex items-center justify-center text-[#64748B] hover:text-[#0A1633] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B3CFF]"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {errors.password?.message && (
            <p className="mt-1.5 text-[12px] font-medium text-[#DC2626]">{errors.password.message}</p>
          )}
          <div className="mt-2 flex justify-end">
            <Link
              to="/forgot-password"
              className="text-[13px] font-semibold text-[#0B3CFF] hover:text-[#0930CC] hover:underline"
            >
              Forgot Password?
            </Link>
          </div>
        </div>

        <div className="pt-1">
          <button
            type="submit"
            disabled={busy || loginIncomplete}
            className={AUTH_PRIMARY_BTN}
          >
            {activeAction === 'login' ? (
              <>
                <Spinner size="button" tone="current" label="Signing in" />
                <span>Signing in...</span>
              </>
            ) : (
              'Sign In'
            )}
          </button>
        </div>

        <p className="text-center text-[14px] text-[#64748B] pt-2">
          New here?{' '}
          <Link
            to="/register"
            className="font-semibold text-[#0B3CFF] hover:text-[#0930CC] hover:underline"
          >
            Create account
          </Link>
        </p>
      </form>

      {/* Single-click demo access (offline demo mode only) */}
      {!integrationConfig.laravelApiConfigured && (
        <div className="mt-5 pt-4 border-t border-[#E2E8F0]">
          <button
            type="button"
            disabled={busy}
            onClick={handleQuickDemo}
            className="w-full h-11 rounded-[14px] bg-[#EAF0FF] hover:bg-[#DBEAFE] text-[#0B3CFF] text-[13px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
          >
            Instant Demo Sign In
          </button>
        </div>
      )}
    </AuthShell>
  );
}

export function RegisterPage() {
  const { registerDemoUser, registerWithLaravel, loginWithGoogleIdToken } = useAppState();
  const { withLoading, isLoading: globalLoading } = useGlobalLoading();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [regError, setRegError] = useState('');
  const [googleNotice, setGoogleNotice] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [showReferralInput, setShowReferralInput] = useState(
    Boolean(searchParams.get('ref')?.trim())
  );
  const [activeAction, setActiveAction] = useState<'register' | 'google' | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!integrationConfig.laravelApiConfigured) return;
    let cancelled = false;
    void apiRequest<{
      data?: { maintenance_mode?: boolean; maintenance_message?: string };
    }>('/api/v1/platform/status', { method: 'GET' }).then((res) => {
      if (cancelled || !res.ok || !res.data?.data?.maintenance_mode) return;
      toast.warning(
        res.data.data.maintenance_message ||
          'Platform is currently under maintenance. Please check back shortly.'
      );
      navigate('/', { replace: true });
    });
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      accountType: 'customer',
      referralCode: searchParams.get('ref')?.trim() || '',
      acceptTerms: false,
    },
  });

  const busy = isSubmitting || globalLoading || activeAction !== null;
  const registerIncomplete =
    !watch('fullName')?.trim() ||
    !watch('email')?.trim() ||
    !watch('phone')?.trim() ||
    !watch('password') ||
    !watch('confirmPassword') ||
    !watch('acceptTerms');

  const onSubmit = async (data: RegisterFormValues) => {
    if (inFlightRef.current || busy) return;
    setRegError('');
    setGoogleNotice('');

    inFlightRef.current = true;
    setActiveAction('register');
    try {
      const useLaravel = integrationConfig.laravelApiConfigured;
      const res = await withLoading('Creating your account...', async () => {
        if (useLaravel) {
          return registerWithLaravel({
            fullName: data.fullName,
            email: data.email,
            phone: data.phone,
            password: data.password,
            confirmPassword: data.confirmPassword,
            state: '',
            referralCode: data.referralCode,
          });
        }
        await new Promise((r) => setTimeout(r, 340));
        return registerDemoUser({
          fullName: data.fullName,
          email: data.email,
          phone: data.phone,
          state: '',
          accountType: data.accountType,
          referralCode: data.referralCode,
        });
      });

      if (!res.ok) {
        setRegError(res.error || 'Could not create account.');
        return;
      }
      const otpFailed =
        useLaravel && 'otpDeliveryStatus' in res && res.otpDeliveryStatus === 'failed';
      const warningMsg =
        'warningMessage' in res && typeof res.warningMessage === 'string'
          ? res.warningMessage
          : undefined;
      toast.success('Account created! Welcome to SWIFTPAY DATA SUB.');
      if (useLaravel && res.user) {
        if (isAdminRole(res.user.role)) {
          navigate('/admin');
        } else if (res.user.role === 'reseller') {
          navigate('/reseller');
        } else {
          navigate('/dashboard');
        }
      } else if (useLaravel) {
        navigate('/login');
      } else {
        navigate('/dashboard');
      }
    } finally {
      inFlightRef.current = false;
      setActiveAction(null);
    }
  };

  const handleGoogleCredential = async (idToken: string) => {
    if (inFlightRef.current || busy) return;
    setRegError('');
    setGoogleNotice('');
    inFlightRef.current = true;
    setActiveAction('google');
    try {
      const res = await withLoading('Creating your account...', () =>
        loginWithGoogleIdToken(idToken)
      );
      if (!res.ok || !res.user) {
        setRegError(res.error || 'Could not complete Google registration.');
        return;
      }
      toast.success(
        res.isNewUser
          ? `Account created with Google. Welcome, ${res.user.fullName}.`
          : `Signed in with Google. Welcome back, ${res.user.fullName}.`
      );
      if (isAdminRole(res.user.role)) navigate('/admin');
      else if (res.user.role === 'reseller') navigate('/reseller');
      else navigate('/dashboard');
    } finally {
      inFlightRef.current = false;
      setActiveAction(null);
    }
  };

  const handleGoogleStatusMessage = (message: string, isError?: boolean) => {
    if (isError) {
      setGoogleNotice('');
      setRegError(message);
    } else {
      setRegError('');
      setGoogleNotice(message);
    }
  };

  const pwStrength = getWebPasswordStrength(watch('password') || '');

  return (
    <AuthShell
      title="Create account"
      subtitle="Start buying data, airtime, and bills in minutes."
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {regError && (
          <div
            className="rounded-[14px] border border-[#FECACA] bg-[#FEE2E2] px-3.5 py-3 text-[14px] font-medium text-[#DC2626] flex items-start gap-2.5"
            role="alert"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{regError}</span>
          </div>
        )}

        <div>
          <label
            htmlFor="reg-name"
            className="block text-[13px] font-semibold text-[#0A1633] mb-1.5"
          >
            Full Name
          </label>
          <input
            id="reg-name"
            type="text"
            autoComplete="name"
            placeholder="Enter your full name"
            disabled={busy}
            className={cn(
              AUTH_INPUT_BASE,
              errors.fullName ? AUTH_INPUT_ERROR : AUTH_INPUT_NORMAL
            )}
            {...register('fullName')}
          />
          {errors.fullName?.message && (
            <p className="mt-1.5 text-[12px] font-medium text-[#DC2626]">{errors.fullName.message}</p>
          )}
        </div>

        <div>
          <label
            htmlFor="reg-phone"
            className="block text-[13px] font-semibold text-[#0A1633] mb-1.5"
          >
            Phone Number
          </label>
          <input
            id="reg-phone"
            type="tel"
            autoComplete="tel"
            placeholder="Enter your phone number"
            disabled={busy}
            className={cn(
              AUTH_INPUT_BASE,
              'tabular-nums',
              errors.phone ? AUTH_INPUT_ERROR : AUTH_INPUT_NORMAL
            )}
            {...register('phone')}
          />
          {errors.phone?.message && (
            <p className="mt-1.5 text-[12px] font-medium text-[#DC2626]">{errors.phone.message}</p>
          )}
        </div>

        <div>
          <label
            htmlFor="reg-email"
            className="block text-[13px] font-semibold text-[#0A1633] mb-1.5"
          >
            Email Address
          </label>
          <input
            id="reg-email"
            type="email"
            autoComplete="email"
            placeholder="Enter your email address"
            disabled={busy}
            className={cn(
              AUTH_INPUT_BASE,
              errors.email ? AUTH_INPUT_ERROR : AUTH_INPUT_NORMAL
            )}
            {...register('email')}
          />
          {errors.email?.message && (
            <p className="mt-1.5 text-[12px] font-medium text-[#DC2626]">{errors.email.message}</p>
          )}
        </div>

        <div>
          <label
            htmlFor="reg-pw"
            className="block text-[13px] font-semibold text-[#0A1633] mb-1.5"
          >
            Password
          </label>
          <div className="relative">
            <input
              id="reg-pw"
              type={showPw ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Enter your password"
              disabled={busy}
              className={cn(
                AUTH_INPUT_BASE,
                'pr-12',
                errors.password ? AUTH_INPUT_ERROR : AUTH_INPUT_NORMAL
              )}
              {...register('password')}
            />
            <button
              type="button"
              onClick={() => setShowPw((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 h-8 w-8 rounded-[8px] flex items-center justify-center text-[#64748B] hover:text-[#0A1633] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B3CFF]"
              aria-label={showPw ? 'Hide password' : 'Show password'}
            >
              {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {pwStrength.segments > 0 && (
            <div className="mt-2 space-y-1">
              <div className="grid grid-cols-3 gap-1.5">
                {[1, 2, 3].map((seg) => (
                  <div
                    key={seg}
                    className="h-1 rounded-full transition-colors"
                    style={{
                      backgroundColor: seg <= pwStrength.segments ? pwStrength.color : '#E2E8F0',
                    }}
                  />
                ))}
              </div>
              <p className="text-[12px] font-medium" style={{ color: pwStrength.color }}>
                {pwStrength.label}
              </p>
            </div>
          )}
          {errors.password?.message && (
            <p className="mt-1.5 text-[12px] font-medium text-[#DC2626]">{errors.password.message}</p>
          )}
        </div>

        <div>
          <label
            htmlFor="reg-cpw"
            className="block text-[13px] font-semibold text-[#0A1633] mb-1.5"
          >
            Confirm Password
          </label>
          <input
            id="reg-cpw"
            type={showPw ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder="Re-enter your password"
            disabled={busy}
            className={cn(
              AUTH_INPUT_BASE,
              errors.confirmPassword ? AUTH_INPUT_ERROR : AUTH_INPUT_NORMAL
            )}
            {...register('confirmPassword')}
          />
          {errors.confirmPassword?.message && (
            <p className="mt-1.5 text-[12px] font-medium text-[#DC2626]">{errors.confirmPassword.message}</p>
          )}
        </div>

        <div>
          {showReferralInput ? (
            <>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="reg-ref"
                  className="block text-[13px] font-semibold text-[#0A1633]"
                >
                  Referral Code (Optional)
                </label>
                <button
                  type="button"
                  onClick={() => setShowReferralInput(false)}
                  className="text-xs font-medium text-[#64748B] hover:text-[#0A1633] cursor-pointer"
                >
                  Hide
                </button>
              </div>
              <input
                id="reg-ref"
                type="text"
                placeholder="Enter referral code"
                disabled={busy}
                className={cn(AUTH_INPUT_BASE, AUTH_INPUT_NORMAL)}
                {...register('referralCode')}
              />
            </>
          ) : (
            <button
              type="button"
              onClick={() => setShowReferralInput(true)}
              className="text-[13px] font-semibold text-[#0B3CFF] hover:text-[#0930CC] hover:underline cursor-pointer"
            >
              Have a referral code? (Optional)
            </button>
          )}
        </div>

        <div>
          <label className="flex items-start gap-2.5 text-[13px] text-[#64748B] cursor-pointer leading-snug">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1] text-[#0B3CFF] focus:ring-[#0B3CFF] cursor-pointer shrink-0"
              {...register('acceptTerms')}
            />
            <span>
              I agree to the{' '}
              <Link to="/terms" className="font-semibold text-[#0B3CFF] hover:underline">
                Terms of Service
              </Link>{' '}
              and{' '}
              <Link to="/privacy-policy" className="font-semibold text-[#0B3CFF] hover:underline">
                Privacy Policy
              </Link>
              .
            </span>
          </label>
          {errors.acceptTerms?.message && (
            <p className="mt-1.5 text-[12px] font-medium text-[#DC2626]">{errors.acceptTerms.message}</p>
          )}
        </div>

        <div className="pt-1">
          <button
            type="submit"
            disabled={busy || registerIncomplete}
            className={AUTH_PRIMARY_BTN}
          >
            {activeAction === 'register' ? (
              <>
                <Spinner size="button" tone="current" label="Creating account" />
                <span>Creating account...</span>
              </>
            ) : (
              'Create Account'
            )}
          </button>
        </div>

        <p className="text-center text-[14px] text-[#64748B] pt-2">
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-[#0B3CFF] hover:text-[#0930CC] hover:underline">
            Sign In
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const [searchParams] = useSearchParams();
  const { withLoading, isLoading: globalLoading } = useGlobalLoading();
  const initialToken = searchParams.get('token')?.trim() || '';
  const initialEmail = searchParams.get('email')?.trim() || '';

  const [step, setStep] = useState<'request' | 'reset' | 'done'>(initialToken ? 'reset' : 'request');
  const [emailTarget, setEmailTarget] = useState(initialEmail);
  const [tokenInput, setTokenInput] = useState(initialToken);
  const [hasUrlToken, setHasUrlToken] = useState(Boolean(initialToken));
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const inFlightRef = useRef(false);

  useEffect(() => {
    const urlToken = searchParams.get('token')?.trim() || '';
    const urlEmail = searchParams.get('email')?.trim() || '';
    if (urlToken) {
      setTokenInput(urlToken);
      setHasUrlToken(true);
      setStep('reset');
      setErrorMessage('');
    }
    if (urlEmail) {
      setEmailTarget(urlEmail);
    }
  }, [searchParams]);

  const reqForm = useForm<ForgotPasswordFormValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: initialEmail },
  });

  const onRequest = async (data: ForgotPasswordFormValues) => {
    if (inFlightRef.current || globalLoading) return;
    setErrorMessage('');
    setStatusMessage('');

    const cleanEmail = data.email.trim().toLowerCase();
    setEmailTarget(cleanEmail);

    if (!integrationConfig.laravelApiConfigured) {
      setErrorMessage(
        'Unable to reach the server. Please check your internet connection and try again.'
      );
      return;
    }

    inFlightRef.current = true;
    try {
      const result = await withLoading('Sending 6-digit reset code...', () =>
        apiRequest<{ success?: boolean; message?: string }>(
          LARAVEL_API_ROUTES.AUTH.FORGOT_PASSWORD,
          {
            method: 'POST',
            body: JSON.stringify({ email: cleanEmail }),
          }
        )
      );

      if (!result.ok) {
        setErrorMessage(result.error || 'Could not process password reset request right now.');
        return;
      }

      const neutralMsg =
        result.data?.message ||
        'If an account with that email address exists, a 6-digit password reset code has been sent.';
      setStatusMessage(neutralMsg);
      setStep('reset');
      toast.success(neutralMsg);
    } finally {
      inFlightRef.current = false;
    }
  };

  const onReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || globalLoading) return;
    setErrorMessage('');
    setStatusMessage('');

    const cleanEmail = emailTarget.trim().toLowerCase();
    const cleanToken = tokenInput.replace(/\s+/g, '');

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMessage('Enter a valid registered email address.');
      return;
    }
    if (!/^\d{6}$/.test(cleanToken)) {
      setErrorMessage('Enter the 6-digit reset code sent to your email.');
      return;
    }
    if (
      newPassword.length < 8 ||
      !/[A-Z]/.test(newPassword) ||
      !/[a-z]/.test(newPassword) ||
      !/[0-9]/.test(newPassword)
    ) {
      setErrorMessage(
        'Password must be at least 8 characters and include uppercase, lowercase, and a number.'
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    if (!integrationConfig.laravelApiConfigured) {
      setErrorMessage(
        'Unable to reach the server. Please check your internet connection and try again.'
      );
      return;
    }

    inFlightRef.current = true;
    try {
      const result = await withLoading('Updating your password...', () =>
        apiRequest<{ success?: boolean; message?: string }>(
          LARAVEL_API_ROUTES.AUTH.RESET_PASSWORD,
          {
            method: 'POST',
            body: JSON.stringify({
              email: cleanEmail,
              code: cleanToken,
              token: cleanToken,
              password: newPassword,
              password_confirmation: confirmPassword,
            }),
          }
        )
      );

      if (!result.ok) {
        setErrorMessage(
          result.error ||
            'The password reset link or token is invalid or has expired. Please request a new one.'
        );
        return;
      }

      setStatusMessage(
        result.data?.message ||
          'Your password has been reset successfully. Sign in with your new password.'
      );
      setStep('done');
      toast.success('Password reset completed.');
    } finally {
      inFlightRef.current = false;
    }
  };

  return (
    <AuthShell
      title="Reset password"
      subtitle="Enter your registered email to receive a 6-digit password reset code."
      icon="reset"
    >
      {errorMessage && (
        <div
          className="mb-4 rounded-[14px] border border-[#FECACA] bg-[#FEE2E2] px-3.5 py-3 text-[14px] font-medium text-[#DC2626] flex items-start gap-2.5"
          role="alert"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{errorMessage}</span>
        </div>
      )}

      {statusMessage && step !== 'done' && (
        <div
          className="mb-4 rounded-[14px] border border-[#BBF7D0] bg-[#DCFCE7] px-3.5 py-3 text-[14px] font-medium text-[#15803D] flex items-start gap-2.5"
          role="status"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{statusMessage}</span>
        </div>
      )}

      {step === 'request' && (
        <form onSubmit={reqForm.handleSubmit(onRequest)} className="space-y-4" noValidate>
          <div>
            <label
              htmlFor="fp-email"
              className="block text-[13px] font-semibold text-[#0A1633] mb-1.5"
            >
              Registered Email Address
            </label>
            <input
              id="fp-email"
              type="email"
              placeholder="Enter your email address"
              disabled={globalLoading}
              className={cn(
                AUTH_INPUT_BASE,
                reqForm.formState.errors.email ? AUTH_INPUT_ERROR : AUTH_INPUT_NORMAL
              )}
              {...reqForm.register('email')}
            />
            {reqForm.formState.errors.email?.message && (
              <p className="mt-1.5 text-[12px] font-medium text-[#DC2626]">
                {reqForm.formState.errors.email.message}
              </p>
            )}
          </div>
          <button
            type="submit"
            disabled={globalLoading}
            className={AUTH_PRIMARY_BTN}
          >
            {globalLoading ? (
              <>
                <Spinner size="button" tone="current" label="Sending" />
                <span>Sending...</span>
              </>
            ) : (
              'Send Reset Code'
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setErrorMessage('');
              setStep('reset');
            }}
            className="w-full text-[13px] font-semibold text-[#0B3CFF] hover:text-[#0930CC] hover:underline py-1 cursor-pointer"
          >
            Already have a reset code? Enter it here
          </button>
          <p className="text-center text-[14px] text-[#64748B]">
            Remembered your password?{' '}
            <Link to="/login" className="font-semibold text-[#0B3CFF] hover:text-[#0930CC] hover:underline">
              Back to Sign In
            </Link>
          </p>
        </form>
      )}

      {step === 'reset' && (
        <form onSubmit={onReset} className="space-y-4" noValidate>
          {hasUrlToken && emailTarget ? (
            <div className="rounded-[14px] border border-[#BFDBFE] bg-[#EAF0FF] px-3.5 py-3 text-[13px] text-[#0A1633]">
              Resetting password for <span className="font-bold">{emailTarget}</span> using your verified email link.
            </div>
          ) : (
            <>
              <div>
                <label
                  htmlFor="rp-email"
                  className="block text-[13px] font-semibold text-[#0A1633] mb-1.5"
                >
                  Registered Email Address
                </label>
                <input
                  id="rp-email"
                  type="email"
                  value={emailTarget}
                  disabled={globalLoading}
                  onChange={(e) => setEmailTarget(e.target.value)}
                  placeholder="Enter your email address"
                  className={cn(AUTH_INPUT_BASE, AUTH_INPUT_NORMAL)}
                />
              </div>
              <div>
                <label
                  htmlFor="rp-token"
                  className="block text-[13px] font-semibold text-[#0A1633] mb-1.5"
                >
                  6-Digit Reset Code
                </label>
                <OtpCodeInput
                  id="rp-token"
                  value={tokenInput}
                  disabled={globalLoading}
                  onChange={(next) => setTokenInput(next)}
                />
              </div>
            </>
          )}
          <div>
            <label
              htmlFor="rp-pw"
              className="block text-[13px] font-semibold text-[#0A1633] mb-1.5"
            >
              New Password
            </label>
            <div className="relative">
              <input
                id="rp-pw"
                type={showPw ? 'text' : 'password'}
                value={newPassword}
                disabled={globalLoading}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 8 chars, 1 uppercase, 1 number"
                className={cn(AUTH_INPUT_BASE, AUTH_INPUT_NORMAL, 'pr-12')}
              />
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 h-8 w-8 rounded-[8px] flex items-center justify-center text-[#64748B] hover:text-[#0A1633] cursor-pointer"
                aria-label={showPw ? 'Hide new password' : 'Show new password'}
              >
                {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <div>
            <label
              htmlFor="rp-cpw"
              className="block text-[13px] font-semibold text-[#0A1633] mb-1.5"
            >
              Confirm New Password
            </label>
            <input
              id="rp-cpw"
              type={showPw ? 'text' : 'password'}
              value={confirmPassword}
              disabled={globalLoading}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Confirm new password"
              className={cn(AUTH_INPUT_BASE, AUTH_INPUT_NORMAL)}
            />
          </div>
          <button
            type="submit"
            disabled={globalLoading}
            className={AUTH_PRIMARY_BTN}
          >
            {globalLoading ? (
              <>
                <Spinner size="button" tone="current" label="Updating" />
                <span>Updating...</span>
              </>
            ) : (
              'Update Password'
            )}
          </button>
          <p className="text-center text-[14px] text-[#64748B]">
            Need a fresh code?{' '}
            <button
              type="button"
              onClick={() => {
                setErrorMessage('');
                setStep('request');
              }}
              className="font-semibold text-[#0B3CFF] hover:text-[#0930CC] hover:underline cursor-pointer"
            >
              Request again
            </button>
          </p>
        </form>
      )}

      {step === 'done' && (
        <div className="text-center space-y-4 py-4">
          <div className="h-12 w-12 rounded-full bg-[#DCFCE7] text-[#16A34A] flex items-center justify-center mx-auto">
            <CheckCircle2 className="h-6 w-6" />
          </div>
          <h2 className="font-sans text-[18px] font-bold text-[#0A1633]">Password updated</h2>
          <p className="text-[14px] text-[#64748B]">{statusMessage}</p>
          <Link to="/login" className={AUTH_PRIMARY_BTN}>
            Return to Sign In
          </Link>
        </div>
      )}
    </AuthShell>
  );
}

export function VerifyEmailPage() {
  const { currentUser, isLiveSession, verifyCurrentUserEmail } = useAppState();
  const { withLoading, isLoading: globalLoading } = useGlobalLoading();
  const navigate = useNavigate();
  const location = useLocation();
  const navState = (location.state ?? null) as
    | { otpDeliveryFailed?: boolean; otpNotice?: string }
    | null;

  const hasLiveToken = Boolean(isLiveSession && getStoredWebAuthToken());
  const isDemoOffline = !integrationConfig.laravelApiConfigured;

  const [code, setCode] = useState(isDemoOffline ? '240819' : '');
  const [errorMsg, setErrorMsg] = useState(
    !isDemoOffline && navState?.otpDeliveryFailed
      ? navState.otpNotice ||
          'Verification email delivery is temporarily unavailable. Please try resending your code shortly.'
      : ''
  );
  const [infoMsg, setInfoMsg] = useState('');
  const [resending, setResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const redirectAfterVerify = () => {
    if (isAdminRole(currentUser?.role)) {
      navigate('/admin');
    } else if (currentUser?.role === 'reseller') {
      navigate('/reseller');
    } else {
      navigate('/dashboard');
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (globalLoading || resending) return;
    setErrorMsg('');
    setInfoMsg('');

    const cleanCode = code.replace(/\D/g, '').slice(0, 6);
    if (cleanCode.length !== 6) {
      setErrorMsg('Please enter the 6-digit verification code sent to your email.');
      return;
    }

    if (isDemoOffline) {
      await withLoading('Confirming your verification code...', async () => {
        await new Promise((r) => setTimeout(r, 320));
        verifyCurrentUserEmail();
      });
      toast.success('Email verified in demo mode.');
      navigate('/account-verification');
      return;
    }

    if (!hasLiveToken) {
      setErrorMsg('Please sign in first to verify your email address.');
      return;
    }

    const res = await withLoading('Confirming your verification code...', () =>
      apiRequest<{ success?: boolean; message?: string; data?: { email_verified?: boolean } }>(
        LARAVEL_API_ROUTES.AUTH.OTP_VERIFY,
        {
          method: 'POST',
          body: JSON.stringify({
            channel: 'email',
            purpose: 'email_verification',
            code: cleanCode,
          }),
        }
      )
    );

    if (!res.ok) {
      const msg = res.error || 'Unable to verify code. Please check and try again.';
      setErrorMsg(msg);
      toast.error(msg);
      return;
    }

    verifyCurrentUserEmail();
    toast.success(res.data?.message || 'Email verified successfully.');
    redirectAfterVerify();
  };

  const handleResend = async () => {
    if (globalLoading || resending || resendCooldown > 0) return;
    setErrorMsg('');
    setInfoMsg('');

    if (isDemoOffline) {
      toast.info('Simulated verification code resent (240819).');
      return;
    }

    if (!hasLiveToken) {
      setErrorMsg('Please sign in first to request a verification code.');
      return;
    }

    setResending(true);
    try {
      const res = await apiRequest<{
        success?: boolean;
        message?: string;
        data?: { resend_cooldown_seconds?: number; destination_masked?: string };
      }>(LARAVEL_API_ROUTES.AUTH.OTP_REQUEST, {
        method: 'POST',
        body: JSON.stringify({
          channel: 'email',
          purpose: 'email_verification',
        }),
      });

      if (!res.ok) {
        const msg = res.error || 'Unable to resend verification code. Please try again later.';
        setErrorMsg(msg);
        toast.error(msg);
        if (res.statusCode === 429) {
          setResendCooldown(60);
        }
        return;
      }

      const cooldown = Number(res.data?.data?.resend_cooldown_seconds ?? 60);
      setResendCooldown(Number.isFinite(cooldown) && cooldown > 0 ? cooldown : 60);
      const sentMsg =
        res.data?.message || 'A new 6-digit verification code has been sent to your email.';
      setInfoMsg(sentMsg);
      toast.success(sentMsg);
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthShell
      title="Verify email"
      subtitle="Enter the 6-digit verification code sent to your inbox."
    >
      {!isDemoOffline && !hasLiveToken ? (
        <div className="space-y-4 py-2 text-center">
          <div className="rounded-[14px] border border-[#BFDBFE] bg-[#EAF0FF] px-4 py-3 text-[14px] text-[#0A1633]">
            Sign in to your account to verify your email address or request a new OTP code.
          </div>
          <Link to="/login" className={AUTH_PRIMARY_BTN}>
            Sign In to Continue
          </Link>
        </div>
      ) : (
        <form onSubmit={handleVerify} className="space-y-4" noValidate>
          <div className="flex items-center gap-3 p-3.5 rounded-[14px] bg-[#EAF0FF] border border-[#BFDBFE]">
            <MailCheck className="h-5 w-5 text-[#0B3CFF] shrink-0" />
            <div className="text-[13px] min-w-0">
              <p className="font-semibold text-[#0A1633] break-all">
                {currentUser?.email || 'your registered email'}
              </p>
              <p className="text-[#64748B] mt-0.5">
                {isDemoOffline
                  ? 'Demo OTP pre-filled for convenience. No real email was dispatched.'
                  : 'Enter the 6-digit verification code delivered to your email.'}
              </p>
            </div>
          </div>

          {errorMsg && (
            <div
              className="rounded-[14px] border border-[#FECACA] bg-[#FEE2E2] px-3.5 py-3 text-[14px] font-medium text-[#DC2626] flex items-start gap-2.5"
              role="alert"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {infoMsg && (
            <div
              className="rounded-[14px] border border-[#BFDBFE] bg-[#EAF0FF] px-3.5 py-3 text-[14px] font-medium text-[#0A1633] flex items-start gap-2.5"
              role="status"
            >
              <CheckCircle2 className="h-4 w-4 text-[#0B3CFF] shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="otp-code"
              className="block text-[13px] font-semibold text-[#0A1633] mb-2"
            >
              6-Digit Verification Code
            </label>
            <OtpCodeInput
              id="otp-code"
              value={code}
              disabled={globalLoading || resending}
              onChange={(next) => setCode(next)}
            />
          </div>

          <button
            type="submit"
            disabled={globalLoading || resending}
            className={AUTH_PRIMARY_BTN}
          >
            {globalLoading ? (
              <>
                <Spinner size="button" tone="current" label="Verifying" />
                <span>Verifying...</span>
              </>
            ) : (
              'Verify Email'
            )}
          </button>

          <button
            type="button"
            disabled={globalLoading || resending || resendCooldown > 0}
            onClick={() => void handleResend()}
            className="w-full text-[13px] font-semibold text-[#0B3CFF] hover:text-[#0930CC] hover:underline disabled:text-[#94A3B8] disabled:no-underline py-1 cursor-pointer disabled:cursor-not-allowed"
          >
            {resending
              ? 'Sending code...'
              : resendCooldown > 0
              ? `Resend code in ${resendCooldown}s`
              : isDemoOffline
              ? 'Resend demo code'
              : 'Resend verification code'}
          </button>

          {!isDemoOffline && (
            <p className="text-center text-[14px] text-[#64748B]">
              <button
                type="button"
                onClick={redirectAfterVerify}
                className="font-semibold text-[#64748B] hover:text-[#0A1633] hover:underline cursor-pointer"
              >
                Verify later · Go to Dashboard
              </button>
            </p>
          )}
        </form>
      )}
    </AuthShell>
  );
}

export function AccountVerificationPage() {
  const { currentUser, completeCurrentUserKyc } = useAppState();
  const { withLoading, isLoading: globalLoading } = useGlobalLoading();
  const navigate = useNavigate();
  const [stateName, setStateName] = useState(currentUser?.state || '');

  const destination =
    currentUser?.role === 'reseller'
      ? '/reseller'
      : isAdminRole(currentUser?.role)
      ? '/admin'
      : '/dashboard';

  const handleComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (globalLoading) return;
    if (!stateName) {
      toast.error('Please select your State of Origin.');
      return;
    }
    await withLoading('Completing verification...', async () => {
      await new Promise((r) => setTimeout(r, 340));
      completeCurrentUserKyc(stateName);
    });
    toast.success('Demo account verification completed.');
    navigate(destination);
  };

  return (
    <AuthShell
      title="Account Verification"
      subtitle="Complete basic profile verification to unlock simulated wallet funding and purchasing."
    >
      <form onSubmit={handleComplete} className="space-y-4">
        <div className="flex items-start gap-3 p-3.5 rounded-xl bg-[#ECFEFF] border border-[#0891B2]/25 text-xs text-[#0E7490]">
          <ShieldCheck className="h-4 w-4 text-[#0891B2] shrink-0 mt-0.5" />
          <span>
            Do not submit real government IDs (NIN/BVN) during frontend demo testing. Live KYC
            verification connects via secure server-side compliance APIs in production.
          </span>
        </div>

        <div>
          <FieldLabel htmlFor="kyc-state" required>
            State of Origin
          </FieldLabel>
          <StateOfOriginSelect
            id="kyc-state"
            value={stateName}
            disabled={globalLoading}
            onChange={setStateName}
          />
        </div>

        <div>
          <FieldLabel htmlFor="kyc-tier">Verification Tier (Demo)</FieldLabel>
          <Input
            id="kyc-tier"
            value={
              currentUser?.role === 'reseller'
                ? 'Tier 2 — Reseller Business Profile'
                : 'Tier 1 — Standard Customer Profile'
            }
            disabled
          />
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="w-full"
          disabled={globalLoading}
          isLoading={globalLoading}
          loadingText="Verifying..."
        >
          Complete Verification &amp; Open Portal
        </Button>

        <button
          type="button"
          onClick={() => navigate(destination)}
          className="w-full text-xs font-semibold text-[#64748B] hover:text-[#101D35] py-1 cursor-pointer"
        >
          Skip for now and go to dashboard
        </button>
      </form>
    </AuthShell>
  );
}
