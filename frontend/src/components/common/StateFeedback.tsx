import React from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, Inbox, RefreshCw } from 'lucide-react';
import { cn } from '../../utils/cn';
import { DS_ICON_STROKE } from '../../design-system/tokens';

/**
 * Prevents raw SQL, stack traces, internal endpoints, tokens, or technical
 * exception details from ever leaking into user-facing error states.
 */
export function sanitizeUserError(
  raw?: string | null,
  fallback = 'We could not load this section right now. Please try again.'
): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 180) return fallback;
  const unsafePattern =
    /(sqlstate|select\s+.+\s+from|stack trace|exception|syntax error|bearer\s+[a-z0-9]|\/api\/v\d|c:\\|\/var\/www|undefined is not|cannot read propert|econnrefused|cors|500 internal)/i;
  if (unsafePattern.test(trimmed)) return fallback;
  return trimmed;
}

export function SkeletonBlock({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'bg-[#E8EDF7] rounded-[12px] motion-safe:animate-pulse',
        className
      )}
    />
  );
}

export type PageSkeletonVariant = 'dashboard' | 'list' | 'form' | 'plan-grid';

export function PageSkeleton({
  variant = 'list',
  rows = 5,
  className,
}: {
  variant?: PageSkeletonVariant;
  rows?: number;
  className?: string;
}) {
  if (variant === 'dashboard') {
    return (
      <div className={cn('space-y-4', className)} aria-busy="true" aria-label="Loading dashboard">
        <SkeletonBlock className="h-40 w-full rounded-[20px]" />
        <div className="grid grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <SkeletonBlock key={i} className="h-20 rounded-[16px]" />
          ))}
        </div>
        <SkeletonBlock className="h-48 w-full rounded-[20px]" />
      </div>
    );
  }

  if (variant === 'plan-grid') {
    return (
      <div
        className={cn('grid grid-cols-2 sm:grid-cols-3 gap-2.5', className)}
        aria-busy="true"
        aria-label="Loading plans"
      >
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="rounded-[14px] border border-[#E2E8F0] bg-white p-3.5 flex flex-col items-center justify-center gap-2 min-h-[104px]"
          >
            <SkeletonBlock className="h-5 w-14" />
            <SkeletonBlock className="h-4 w-16 rounded-full" />
            <SkeletonBlock className="h-4 w-12" />
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'form') {
    return (
      <div className={cn('space-y-4 p-1', className)} aria-busy="true" aria-label="Loading form">
        <div className="grid grid-cols-4 gap-2">
          {[0, 1, 2, 3].map((i) => (
            <SkeletonBlock key={i} className="h-16 rounded-[14px]" />
          ))}
        </div>
        <SkeletonBlock className="h-12 w-full rounded-[14px]" />
        <SkeletonBlock className="h-12 w-full rounded-[14px]" />
        <SkeletonBlock className="h-12 w-40 rounded-[14px]" />
      </div>
    );
  }

  return (
    <div
      className={cn('divide-y divide-[#E2E8F0]', className)}
      aria-busy="true"
      aria-label="Loading list"
    >
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <SkeletonBlock className="h-9 w-9 rounded-[12px] shrink-0" />
            <div className="space-y-2 flex-1 min-w-0">
              <SkeletonBlock className="h-3.5 w-2/5 max-w-[180px]" />
              <SkeletonBlock className="h-3 w-3/5 max-w-[220px]" />
            </div>
          </div>
          <div className="space-y-2 flex flex-col items-end shrink-0">
            <SkeletonBlock className="h-3.5 w-16" />
            <SkeletonBlock className="h-3 w-12" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  subtitle,
  actionLabel,
  actionTo,
  onAction,
  variant = 'primary',
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  subtitle?: string;
  actionLabel?: string;
  actionTo?: string;
  onAction?: () => void;
  variant?: 'primary' | 'secondary';
  className?: string;
}) {
  const btnCls =
    variant === 'primary'
      ? 'inline-flex items-center justify-center min-h-[44px] px-5 rounded-[14px] bg-[#0B3CFF] hover:bg-[#0930CC] text-white text-[14px] font-semibold transition-colors cursor-pointer'
      : 'inline-flex items-center justify-center min-h-[44px] px-5 rounded-[14px] border border-[#E2E8F0] bg-white hover:bg-[#F6F8FF] text-[#0A1633] text-[14px] font-semibold transition-colors cursor-pointer';

  return (
    <div
      className={cn(
        'px-5 py-8 flex flex-col items-center justify-center text-center',
        className
      )}
    >
      <div className="h-11 w-11 rounded-full bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center mb-3">
        {icon || <Inbox className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />}
      </div>
      <h3 className="font-sans text-[15px] font-semibold text-[#0A1633]">{title}</h3>
      {subtitle ? (
        <p className="mt-1 text-[13px] text-[#64748B] max-w-xs line-clamp-2 leading-relaxed">
          {subtitle}
        </p>
      ) : null}
      {actionLabel && actionTo ? (
        <Link to={actionTo} className={cn(btnCls, 'mt-4')}>
          {actionLabel}
        </Link>
      ) : actionLabel && onAction ? (
        <button type="button" onClick={onAction} className={cn(btnCls, 'mt-4')}>
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}

export function ErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
  retrying = false,
  className,
}: {
  title?: string;
  message?: string | null;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}) {
  const safeMessage = sanitizeUserError(message);

  return (
    <div
      role="alert"
      className={cn(
        'px-5 py-7 flex flex-col items-center justify-center text-center',
        className
      )}
    >
      <div className="h-11 w-11 rounded-full bg-[#FEE2E2] text-[#DC2626] flex items-center justify-center mb-3">
        <AlertCircle className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />
      </div>
      <h3 className="font-sans text-[15px] font-semibold text-[#0A1633]">{title}</h3>
      <p className="mt-1 text-[13px] text-[#64748B] max-w-xs line-clamp-2 leading-relaxed">
        {safeMessage}
      </p>
      {onRetry ? (
        <button
          type="button"
          disabled={retrying}
          onClick={onRetry}
          className="mt-4 inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-[14px] bg-[#0B3CFF] hover:bg-[#0930CC] text-white text-[14px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw
            className={cn('h-4 w-4', retrying && 'animate-spin')}
            strokeWidth={DS_ICON_STROKE}
          />
          <span>{retrying ? 'Retrying...' : 'Retry'}</span>
        </button>
      ) : null}
    </div>
  );
}
