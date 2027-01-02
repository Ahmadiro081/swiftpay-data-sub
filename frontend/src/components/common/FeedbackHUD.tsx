import React from 'react';
import { AlertTriangle, Check, Info, Loader2, X } from 'lucide-react';
import { dismissNotification, notify, type NotifyOptions } from '../../services/notify';

export type FeedbackHUDVariant = 'success' | 'error' | 'warning' | 'info' | 'processing';

export interface FeedbackHUDProps {
  visible: boolean;
  exiting?: boolean;
  variant: FeedbackHUDVariant;
  message: string;
  subtitle?: string;
  isDark?: boolean;
  onDismiss?: () => void;
}

const HUD_VARIANT_STYLES: Record<
  FeedbackHUDVariant,
  { iconColor: string }
> = {
  success: {
    iconColor: '#00A651',
  },
  error: {
    iconColor: '#E5484D',
  },
  warning: {
    iconColor: '#D97706',
  },
  info: {
    iconColor: '#0B3CFF',
  },
  processing: {
    iconColor: '#0B3CFF',
  },
};

export function showSuccess(message: string, options?: NotifyOptions): string {
  return notify.success(message, options);
}

export function showError(message: string, options?: NotifyOptions): string {
  return notify.error(message, options);
}

export function showWarning(message: string, options?: NotifyOptions): string {
  return notify.warning(message, options);
}

export function showInfo(message: string, options?: NotifyOptions): string {
  return notify.info(message, options);
}

export function dismissFeedbackHUD(id?: string): void {
  dismissNotification(id);
}

export function FeedbackHUD({
  visible,
  exiting = false,
  variant,
  message,
  isDark = false,
  onDismiss,
}: FeedbackHUDProps) {
  if (!visible) return null;

  const tone = HUD_VARIANT_STYLES[variant];
  const isProcessing = variant === 'processing';

  const Icon =
    variant === 'success'
      ? Check
      : variant === 'error'
        ? X
        : variant === 'warning'
          ? AlertTriangle
          : variant === 'processing'
            ? Loader2
            : Info;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center px-4 transition-opacity duration-150"
      style={{
        backgroundColor: 'rgba(7, 22, 51, 0.16)',
        opacity: exiting ? 0 : 1,
      }}
      onClick={() => {
        if (!isProcessing && onDismiss) {
          onDismiss();
        }
      }}
      aria-live="polite"
    >
      <div
        role={variant === 'error' ? 'alert' : 'status'}
        onClick={(e) => {
          e.stopPropagation();
          if (!isProcessing && onDismiss) {
            onDismiss();
          }
        }}
        className="swiftpay-hud-enter flex flex-col items-center justify-center text-center w-[112px] h-[112px] rounded-full p-[14px] overflow-hidden select-none"
        style={{
          backgroundColor: isDark ? '#101B33' : '#FFFFFF',
          boxShadow: isDark
            ? '0 12px 32px rgba(0, 0, 0, 0.4)'
            : '0 12px 32px rgba(7, 22, 51, 0.16)',
        }}
      >
        <span
          className="swiftpay-hud-icon-pop flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full"
          style={{
            backgroundColor: 'transparent',
            color: tone.iconColor,
            border: `2px solid ${tone.iconColor}`,
          }}
          aria-hidden="true"
        >
          <Icon
            className={isProcessing ? 'h-[14px] w-[14px] animate-spin' : 'h-[14px] w-[14px]'}
            strokeWidth={2.5}
          />
        </span>

        <p
          className="mt-[6px] max-w-[84px] font-sans text-[12px] font-semibold leading-[15px] line-clamp-2 break-words overflow-hidden"
          style={{ color: isDark ? '#FFFFFF' : '#071633' }}
        >
          {message}
        </p>
      </div>
    </div>
  );
}
