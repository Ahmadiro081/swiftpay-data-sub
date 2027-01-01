import React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  RotateCcw,
  X,
} from 'lucide-react';
import { cn } from '../../utils/cn';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2474E8] focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer active:scale-[0.99]',
  {
    variants: {
      variant: {
        primary:
          'bg-[#2474E8] text-white hover:bg-[#1B5FD1] shadow-[0_4px_14px_rgba(36,116,232,0.24)]',
        violet:
          'bg-[#101D35] text-white hover:bg-[#1A2B4C] shadow-[0_4px_14px_rgba(16,29,53,0.18)]',
        navy: 'bg-[#101D35] text-white hover:bg-[#1A2B4C] shadow-[0_4px_14px_rgba(16,29,53,0.18)]',
        secondary: 'bg-white text-[#101D35] border border-[#E2E8F0] hover:bg-[#F8FAFC] hover:border-slate-300',
        soft: 'bg-[#EAF2FF] text-[#2474E8] hover:bg-[#DCEAFE]',
        ghost: 'text-[#101D35] hover:bg-[#F1F5F9]',
        danger: 'bg-[#DC2626] text-white hover:bg-red-700',
        success: 'bg-[#0E7490] text-white hover:bg-[#155E75]',
      },
      size: {
        sm: 'h-8 px-3 text-xs',
        md: 'h-9 px-3.5 text-xs sm:text-sm',
        lg: 'h-10 sm:h-11 px-5 text-sm',
        icon: 'h-9 w-9 p-0',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  }
);

export interface SpinnerProps {
  size?: 'button' | 'inline' | 'page';
  tone?: 'primary' | 'current';
  className?: string;
  label?: string;
}

const SPINNER_SIZE_CLASSES: Record<NonNullable<SpinnerProps['size']>, string> = {
  button: 'h-[18px] w-[18px] border-2',
  inline: 'h-5 w-5 border-2',
  page: 'h-7 w-7 border-[2.5px]',
};

const SPINNER_TONE_CLASSES: Record<NonNullable<SpinnerProps['tone']>, string> = {
  primary: 'border-[#2474E8]/20 border-t-[#2474E8]',
  current: 'border-current/25 border-t-current',
};

export function Spinner({
  size = 'inline',
  tone = 'primary',
  className,
  label = 'Loading',
}: SpinnerProps) {
  return (
    <span
      role="status"
      aria-label={label}
      className={cn(
        'inline-block shrink-0 animate-spin rounded-full',
        SPINNER_SIZE_CLASSES[size],
        SPINNER_TONE_CLASSES[tone],
        className
      )}
    />
  );
}

export function InlineLoading({
  size = 'inline',
  label = 'Loading...',
  className,
}: {
  size?: 'inline' | 'page';
  label?: string;
  className?: string;
}) {
  return (
    <div
      className={cn('inline-flex items-center justify-center gap-2.5 text-sm text-[#64748B]', className)}
      role="status"
      aria-live="polite"
    >
      <Spinner size={size} tone="primary" label={label} />
      {label ? <span>{label}</span> : null}
    </div>
  );
}

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  isLoading?: boolean;
  loadingText?: string;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, isLoading, loadingText, children, disabled, ...props }, ref) => (
    <button
      ref={ref}
      disabled={disabled || isLoading}
      aria-busy={isLoading ? true : undefined}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    >
      {isLoading && <Spinner size="button" tone="current" label={loadingText || 'Loading'} />}
      {isLoading && loadingText ? <span>{loadingText}</span> : children}
    </button>
  )
);
Button.displayName = 'Button';

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & { error?: string }
>(({ className, error, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'w-full h-10 rounded-xl border bg-white px-3 text-sm text-[#101D35] placeholder:text-[#64748B]/70 transition-colors focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/15 disabled:bg-[#F6F8FF] disabled:text-[#64748B]',
      error ? 'border-[#DC2626] focus:border-[#DC2626] focus:ring-red-100' : 'border-[#E5EAF2]',
      className
    )}
    {...props}
  />
));
Input.displayName = 'Input';

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement> & { error?: string }
>(({ className, error, children, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      'w-full h-10 rounded-xl border bg-white px-3 text-sm text-[#101D35] transition-colors focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/15 disabled:bg-[#F6F8FF] disabled:text-[#64748B]',
      error ? 'border-[#DC2626]' : 'border-[#E5EAF2]',
      className
    )}
    {...props}
  >
    {children}
  </select>
));
Select.displayName = 'Select';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement> & { error?: string }
>(({ className, error, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      'w-full rounded-xl border bg-white p-3.5 text-sm text-[#101D35] placeholder:text-[#64748B]/70 transition-colors focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/15 disabled:bg-[#F6F8FF] disabled:text-[#64748B]',
      error ? 'border-[#DC2626]' : 'border-[#E5EAF2]',
      className
    )}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

export function FieldLabel({
  htmlFor,
  children,
  required,
  className,
}: {
  htmlFor?: string;
  children: React.ReactNode;
  required?: boolean;
  className?: string;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className={cn('block text-sm font-semibold text-[#101D35] mb-1.5', className)}
    >
      {children}
      {required && <span className="text-[#DC2626] ml-0.5">*</span>}
    </label>
  );
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="mt-1.5 text-xs font-medium text-[#DC2626] flex items-center gap-1.5" role="alert">
      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
      <span>{message}</span>
    </p>
  );
}

export function SurfaceCard({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'bg-white min-w-0 rounded-2xl border border-[#E2E8F0] shadow-[0_1px_3px_rgba(16,29,53,0.03),0_8px_24px_rgba(16,29,53,0.035)]',
        className
      )}
    >
      {children}
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
      <div className="min-w-0">
        {eyebrow && (
          <p className="text-[11px] font-semibold text-[#7027D9] mb-0.5">{eyebrow}</p>
        )}
        <h2 className="font-display text-lg sm:text-xl font-extrabold text-[#101D35] tracking-tight text-balance-heading">
          {title}
        </h2>
        {description && (
          <p className="text-xs text-[#64748B] mt-0.5 max-w-2xl leading-snug">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </div>
  );
}

export function StatCard({
  label,
  value,
  sublabel,
  icon,
  iconTone = 'blue',
  valueClassName,
}: {
  label: string;
  value: React.ReactNode;
  sublabel?: React.ReactNode;
  icon?: React.ReactNode;
  iconTone?: 'blue' | 'violet' | 'teal' | 'green' | 'orange' | 'navy' | 'amber' | 'danger';
  valueClassName?: string;
}) {
  const toneClasses: Record<typeof iconTone, string> = {
    blue: 'bg-[#EAF2FF] text-[#2563EB]',
    violet: 'bg-[#F1EDFF] text-[#7027D9]',
    teal: 'bg-[#F0FDFA] text-[#0F766E]',
    green: 'bg-[#DCFCE7] text-[#16A34A]',
    orange: 'bg-[#FFEDD5] text-[#EA580C]',
    navy: 'bg-[#101D35] text-white',
    amber: 'bg-[#FFF9EB] text-[#B45309]',
    danger: 'bg-red-50 text-[#DC2626]',
  };

  return (
    <SurfaceCard className="p-3.5 sm:p-4 flex flex-col justify-between transition-shadow hover:shadow-[0_10px_24px_rgba(37,99,235,0.06)]">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-semibold text-[#64748B]">{label}</p>
        {icon && (
          <span
            className={cn(
              'h-8 w-8 rounded-lg flex items-center justify-center shrink-0',
              toneClasses[iconTone]
            )}
          >
            {icon}
          </span>
        )}
      </div>
      <div className={cn('mt-2 font-display text-xl sm:text-2xl font-extrabold text-[#101D35] tabular-nums tracking-tight truncate', valueClassName)}>
        {value}
      </div>
      {sublabel && <div className="mt-1 text-xs text-[#64748B]">{sublabel}</div>}
    </SurfaceCard>
  );
}

export function GradientHeroCard({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-[22px] bg-gradient-to-br from-[#06204E] via-[#041536] to-[#092E6D] text-white p-6 border border-[#123368] shadow-[0_14px_34px_rgba(4,21,54,0.34)]',
        className
      )}
    >
      <div className="pointer-events-none absolute -top-12 -right-12 h-40 w-40 rounded-full bg-[#2474E8]/25 blur-2xl" />
      <div className="relative z-10 h-full flex flex-col justify-between">{children}</div>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn('animate-pulse rounded-xl bg-[#E5EAF2]/70', className)}
      aria-hidden="true"
    />
  );
}

/**
 * Semantic status renderer using Teal (#14B8A6 / #0F766E),
 * Amber/Gold (#F4B942 / #B45309), and Crimson (#DC2626) with explicit icons.
 */
export function StatusLabel({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  if (
    normalized === 'successful' ||
    normalized === 'active' ||
    normalized === 'approved' ||
    normalized === 'paid' ||
    normalized === 'resolved' ||
    normalized === 'available'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D] whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A] shrink-0" />
        <span>{status}</span>
      </span>
    );
  }
  if (
    normalized === 'pending' ||
    normalized === 'in progress' ||
    normalized === 'pending verification' ||
    normalized === 'degraded' ||
    normalized === 'open'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C2410C] whitespace-nowrap">
        <Clock className="h-3.5 w-3.5 text-[#F97316] shrink-0" />
        <span>{status}</span>
      </span>
    );
  }
  if (normalized === 'reversed' || normalized === 'closed') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#64748B] whitespace-nowrap">
        <RotateCcw className="h-3.5 w-3.5 shrink-0" />
        <span>{status}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#DC2626] whitespace-nowrap">
      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
      <span>{status}</span>
    </span>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-8 px-4">
      {icon && (
        <div className="h-10 w-10 rounded-xl bg-[#F1EDFF] text-[#7027D9] flex items-center justify-center mb-3">
          {icon}
        </div>
      )}
      <h3 className="text-sm font-bold text-[#101D35]">{title}</h3>
      <p className="mt-1 text-xs text-[#64748B] max-w-md leading-relaxed">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  const titleId = React.useId();

  React.useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#101D35]/55 backdrop-blur-[3px] p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        className={cn(
          'w-full bg-white rounded-[24px] border border-[#E5EAF2] shadow-[0_24px_64px_rgba(16,29,53,0.24)] my-auto overflow-hidden',
          maxWidth
        )}
      >
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-[#E5EAF2] bg-[#F6F8FF]/60">
          <div>
            <h2 id={titleId} className="text-lg font-bold text-[#101D35]">{title}</h2>
            {subtitle && <p className="text-xs text-[#64748B] mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-9 w-9 rounded-xl flex items-center justify-center text-[#64748B] hover:text-[#101D35] hover:bg-white transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-6 max-h-[80vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  details,
  confirmLabel = 'Confirm',
  variant = 'primary',
  requireReason = false,
  reasonLabel = 'Audit Reason',
  reasonPlaceholder = 'Enter a clear operational reason for the audit log...',
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
  title: string;
  description: string;
  details?: React.ReactNode;
  confirmLabel?: string;
  variant?: 'primary' | 'danger' | 'navy' | 'success' | 'violet';
  requireReason?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
}) {
  const [reason, setReason] = React.useState('');
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    if (!open) {
      setReason('');
      setError('');
    }
  }, [open]);

  if (!open) return null;

  const handleConfirm = () => {
    if (requireReason && reason.trim().length < 8) {
      setError('Please enter an audit reason (at least 8 characters).');
      return;
    }
    onConfirm(reason.trim());
    onClose();
  };

  const isDanger = variant === 'danger';
  const accent = isDanger ? '#DC2626' : '#2474E8';
  const softBg = isDanger ? '#FEE2E2' : '#EAF2FF';
  const borderColor = isDanger ? '#FECACA' : '#BFDBFE';
  const badgeText = isDanger ? '#B91C1C' : '#1D4ED8';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#101D35]/45 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-[380px] rounded-2xl border bg-white p-5 shadow-[0_20px_50px_rgba(16,29,53,0.22)]"
        style={{ borderColor }}
      >
        <div className="flex items-start gap-3">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
            style={{ backgroundColor: softBg, borderColor, color: accent }}
          >
            {isDanger ? (
              <AlertCircle className="h-[18px] w-[18px]" />
            ) : (
              <CheckCircle2 className="h-[18px] w-[18px]" />
            )}
          </div>
          <div className="min-w-0 flex-1 pr-6 relative">
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold tracking-wider uppercase"
              style={{ backgroundColor: softBg, color: badgeText }}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: accent }} />
              {isDanger ? 'CONFIRM ACTION' : 'CONFIRMATION'}
            </span>
            <h2 className="mt-1.5 font-display text-base font-bold text-[#101D35] leading-snug">
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-7 w-7 rounded-lg flex items-center justify-center text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#101D35] cursor-pointer"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-xs sm:text-sm text-[#475569] leading-relaxed">{description}</p>

        {details && <div className="mt-3">{details}</div>}

        {requireReason && (
          <div className="mt-4">
            <FieldLabel required>{reasonLabel}</FieldLabel>
            <Textarea
              rows={3}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setError('');
              }}
              placeholder={reasonPlaceholder}
              error={error}
            />
            <FieldError message={error} />
          </div>
        )}

        <div className="mt-5 flex items-center justify-end gap-2.5">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant={variant} size="sm" onClick={handleConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
