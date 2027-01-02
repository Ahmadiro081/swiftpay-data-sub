import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  ArrowLeft,
  Bell,
  Check,
  Copy,
  Menu,
  RefreshCw,
  Search,
  X,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '../utils/cn';
import { toast as Toast } from '../services/notify';
import { DS_ICON_STROKE, formatKobo, formatNaira } from './tokens';

export { Toast };

export function AppHeader({
  title,
  onBack,
  onMenu,
  unreadCount = 0,
  onNotificationsClick,
}: {
  title: string;
  onBack?: () => void;
  onMenu?: () => void;
  unreadCount?: number;
  onNotificationsClick?: () => void;
}) {
  return (
    <header className="sticky top-0 z-30 h-14 bg-white border-b border-[#E5E7EB] px-4 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            aria-label="Go back"
            className="h-9 w-9 rounded-[14px] flex items-center justify-center text-[#071633] hover:bg-[#F6F8FF] cursor-pointer shrink-0"
          >
            <ArrowLeft className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />
          </button>
        ) : onMenu ? (
          <button
            type="button"
            onClick={onMenu}
            aria-label="Open navigation"
            className="lg:hidden h-9 w-9 rounded-[14px] flex items-center justify-center text-[#071633] hover:bg-[#F6F8FF] cursor-pointer shrink-0"
          >
            <Menu className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />
          </button>
        ) : null}
        <h1 className="font-sans text-[16px] font-semibold text-[#071633] truncate">{title}</h1>
      </div>

      {onNotificationsClick ? (
        <button
          type="button"
          onClick={onNotificationsClick}
          aria-label="Notifications"
          className="relative h-9 w-9 rounded-[14px] border border-[#E5E7EB] bg-white hover:bg-[#F6F8FF] flex items-center justify-center text-[#071633] cursor-pointer shrink-0"
        >
          <Bell className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
          {unreadCount > 0 && (
            <span className="absolute -right-1 -top-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#DC2626] px-1 text-[10px] font-bold text-white tabular-nums">
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </button>
      ) : null}
    </header>
  );
}

export interface BottomNavItem {
  to?: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  onClick?: () => void;
}

export function BottomNav({ items }: { items: BottomNavItem[] }) {
  return (
    <nav
      className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-white border-t border-[#E5E7EB] grid"
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      aria-label="Bottom navigation"
    >
      {items.map((item) => {
        const Icon = item.icon;
        if (!item.to) {
          return (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-[#6B7280] hover:text-[#111827] cursor-pointer"
            >
              <span className="inline-flex items-center justify-center px-3 py-0.5 rounded-full">
                <Icon className="h-[18px] w-[18px]" strokeWidth={DS_ICON_STROKE} />
              </span>
              <span>{item.label}</span>
            </button>
          );
        }

        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn(
                'flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors',
                isActive ? 'text-[#0B3CFF]' : 'text-[#6B7280]'
              )
            }
          >
            {({ isActive }) => (
              <>
                <span className="inline-flex flex-col items-center justify-center gap-0.5">
                  <Icon className="h-[18px] w-[18px]" strokeWidth={DS_ICON_STROKE} />
                  {isActive ? (
                    <span className="h-1 w-1 rounded-full bg-[#00C2FF]" aria-hidden="true" />
                  ) : null}
                </span>
                <span>{item.label}</span>
              </>
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}

export function Card({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn('rounded-[20px] border border-[#E5E7EB] bg-white p-4', className)}>
      {children}
    </div>
  );
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger';
  fullWidth?: boolean;
  isLoading?: boolean;
}

export function Button({
  variant = 'primary',
  fullWidth = true,
  isLoading = false,
  disabled,
  className,
  children,
  ...props
}: ButtonProps) {
  const variantCls =
    variant === 'danger'
      ? 'bg-[#DC2626] hover:bg-[#B91C1C] text-white'
      : variant === 'secondary'
      ? 'bg-white border border-[#D1D5DB] hover:bg-[#F6F8FF] text-[#111827]'
      : 'bg-[#0B3CFF] hover:bg-[#0930CC] text-white';

  return (
    <button
      disabled={disabled || isLoading}
      className={cn(
        'h-12 rounded-[14px] px-4 text-[15px] font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B3CFF] focus-visible:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed',
        fullWidth && 'w-full',
        variantCls,
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  leftAdornment?: React.ReactNode;
  rightAdornment?: React.ReactNode;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, error, leftAdornment, rightAdornment, id, className, ...props },
  ref
) {
  return (
    <div>
      {label ? (
        <label htmlFor={id} className="block text-[13px] font-medium text-[#111827] mb-1.5">
          {label}
        </label>
      ) : null}
      <div className="relative">
        {leftAdornment ? (
          <div className="absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-[#6B7280]">
            {leftAdornment}
          </div>
        ) : null}
        <input
          ref={ref}
          id={id}
          className={cn(
            'w-full h-12 rounded-[14px] border bg-white text-[16px] font-normal text-[#111827] placeholder:text-[#9CA3AF] transition-colors focus:outline-none focus:ring-2',
            leftAdornment ? 'pl-10' : 'px-4',
            rightAdornment ? 'pr-12' : 'pr-4',
            error
              ? 'border-[#DC2626] focus:border-[#DC2626] focus:ring-[#DC2626]/15'
              : 'border-[#D1D5DB] focus:border-[#0B3CFF] focus:ring-[#0B3CFF]/15',
            className
          )}
          {...props}
        />
        {rightAdornment ? (
          <div className="absolute right-3 top-1/2 -translate-y-1/2">{rightAdornment}</div>
        ) : null}
      </div>
      {error ? <p className="mt-1 text-xs text-[#DC2626]">{error}</p> : null}
    </div>
  );
});

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search...',
  id,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  id?: string;
  label?: string;
}) {
  return (
    <Input
      id={id}
      label={label}
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      leftAdornment={<Search className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />}
    />
  );
}

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
}

export function Select({ label, error, id, className, children, ...props }: SelectProps) {
  return (
    <div>
      {label ? (
        <label htmlFor={id} className="block text-[13px] font-medium text-[#111827] mb-1.5">
          {label}
        </label>
      ) : null}
      <select
        id={id}
        className={cn(
          'w-full h-12 rounded-[14px] border bg-white px-4 text-[16px] font-normal text-[#111827] transition-colors focus:outline-none focus:ring-2',
          error
            ? 'border-[#DC2626] focus:border-[#DC2626] focus:ring-[#DC2626]/15'
            : 'border-[#D1D5DB] focus:border-[#0B3CFF] focus:ring-[#0B3CFF]/15',
          className
        )}
        {...props}
      >
        {children}
      </select>
      {error ? <p className="mt-1 text-xs text-[#DC2626]">{error}</p> : null}
    </div>
  );
}

export function MoneyText({
  amountNaira,
  amountKobo,
  className,
}: {
  amountNaira?: number;
  amountKobo?: number;
  className?: string;
}) {
  const formatted =
    typeof amountKobo === 'number' ? formatKobo(amountKobo) : formatNaira(amountNaira ?? 0);
  return <span className={cn('font-sans tabular-nums', className)}>{formatted}</span>;
}

export function StatCard({
  label,
  value,
  sublabel,
  className,
}: {
  label: string;
  value: React.ReactNode;
  sublabel?: string;
  className?: string;
}) {
  return (
    <Card className={cn('space-y-1', className)}>
      <p className="text-xs font-medium text-[#6B7280]">{label}</p>
      <p className="text-xl font-bold text-[#111827] tabular-nums">{value}</p>
      {sublabel ? <p className="text-xs text-[#6B7280]">{sublabel}</p> : null}
    </Card>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="py-8 px-4 text-center space-y-2">
      {icon ? (
        <div className="mx-auto h-10 w-10 rounded-[14px] bg-[#F6F8FF] border border-[#E5E7EB] flex items-center justify-center text-[#6B7280]">
          {icon}
        </div>
      ) : null}
      <p className="text-sm font-semibold text-[#111827]">{title}</p>
      <p className="text-xs text-[#6B7280] max-w-xs mx-auto">{description}</p>
      {action ? <div className="pt-2">{action}</div> : null}
    </div>
  );
}

export function Badge({ status }: { status: string }) {
  const normalized = status.trim().toLowerCase();
  const cls =
    normalized === 'successful' || normalized === 'approved' || normalized === 'resolved'
      ? 'bg-[#DCFCE7] text-[#16A34A]'
      : normalized === 'pending' || normalized === 'in progress' || normalized === 'open'
      ? 'bg-[#FEF3C7] text-[#B45309]'
      : normalized === 'failed' || normalized === 'suspended' || normalized === 'rejected'
      ? 'bg-[#FEE2E2] text-[#DC2626]'
      : 'bg-[#F3F4F6] text-[#6B7280]';

  return (
    <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-semibold', cls)}>
      {status}
    </span>
  );
}

export function ConfirmModal({
  open,
  title,
  onClose,
  onConfirm,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  loading = false,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  onConfirm: () => void;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
  children: React.ReactNode;
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#071633]/50 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-[20px] border border-[#E5E7EB] bg-white p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-[#111827]">{title}</h3>
          <button
            type="button"
            disabled={loading}
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 rounded-[8px] flex items-center justify-center text-[#6B7280] hover:bg-[#F6F8FF] cursor-pointer"
          >
            <X className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
          </button>
        </div>

        <div>{children}</div>

        <div className="grid grid-cols-2 gap-3">
          <Button type="button" variant="secondary" disabled={loading} onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={danger ? 'danger' : 'primary'}
            isLoading={loading}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function TransactionRow({
  icon,
  title,
  subtitle,
  amountNaira,
  isCredit = false,
  status,
  onClick,
}: {
  icon?: React.ReactNode;
  title: string;
  subtitle: string;
  amountNaira: number;
  isCredit?: boolean;
  status: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full text-left px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#F6F8FF] transition-colors cursor-pointer"
    >
      <div className="flex items-center gap-3 min-w-0">
        {icon ? <div className="shrink-0">{icon}</div> : null}
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#111827] truncate">{title}</p>
          <p className="text-xs text-[#6B7280] mt-0.5 truncate">{subtitle}</p>
        </div>
      </div>
      <div className="text-right shrink-0 space-y-1">
        <p
          className={cn(
            'text-sm font-bold tabular-nums',
            isCredit ? 'text-[#16A34A]' : 'text-[#111827]'
          )}
        >
          {isCredit ? '+' : '-'}
          <MoneyText amountNaira={Math.abs(amountNaira)} />
        </p>
        <Badge status={status} />
      </div>
    </button>
  );
}

export function WalletBalanceCard({
  label = 'Wallet Balance',
  balanceNaira,
  loading = false,
  onRefresh,
  footer,
}: {
  label?: string;
  balanceNaira: number;
  loading?: boolean;
  onRefresh?: () => void;
  footer?: React.ReactNode;
}) {
  return (
    <div className="rounded-[20px] bg-[#071633] text-white p-4 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-slate-300 font-medium">{label}</p>
        {onRefresh ? (
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            aria-label="Refresh balance"
            className="h-8 w-8 rounded-[8px] flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={cn('h-4 w-4', loading && 'animate-spin')}
              strokeWidth={DS_ICON_STROKE}
            />
          </button>
        ) : null}
      </div>
      <p className="text-[32px] leading-tight font-bold tabular-nums text-white">
        <MoneyText amountNaira={balanceNaira} />
      </p>
      {footer}
    </div>
  );
}

export function AccountDetailsCard({
  accountNumber,
  bankName,
  accountName,
  onCopy,
}: {
  accountNumber: string;
  bankName: string;
  accountName: string;
  onCopy?: () => void;
}) {
  const handleCopy = () => {
    navigator.clipboard?.writeText(accountNumber);
    if (onCopy) onCopy();
    else Toast.success('Account number copied.');
  };

  return (
    <Card className="space-y-3">
      <div>
        <h2 className="text-[15px] font-bold text-[#111827]">
          Transfer to your dedicated account
        </h2>
        <p className="text-xs text-[#6B7280] mt-1">Automatic credit, no confirmation needed.</p>
      </div>

      <div className="rounded-[14px] border border-[#E5E7EB] bg-[#F6F8FF] p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[12px] font-normal text-[#6B7280]">Account Number</p>
            <p className="mt-0.5 text-xl font-bold tabular-nums tracking-wide text-[#111827]">
              {accountNumber}
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopy}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-[14px] bg-[#0B3CFF] hover:bg-[#0930CC] text-white px-3.5 py-2 text-xs font-semibold cursor-pointer"
          >
            <Copy className="h-3.5 w-3.5" strokeWidth={DS_ICON_STROKE} />
            <span>Copy</span>
          </button>
        </div>

        <div className="border-t border-[#E5E7EB] pt-2.5 space-y-2">
          <div>
            <p className="text-[12px] font-normal text-[#6B7280]">Bank Name</p>
            <p className="text-xs font-semibold text-[#111827]">{bankName}</p>
          </div>
          <div>
            <p className="text-[12px] font-normal text-[#6B7280]">Account Name</p>
            <p className="text-xs font-semibold text-[#111827] break-words">{accountName}</p>
          </div>
        </div>
      </div>

      <div className="pt-2 border-t border-[#E5E7EB] flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#6B7280]">
        <span className="inline-flex items-center gap-1.5">
          <Check className="h-3.5 w-3.5 text-[#16A34A]" strokeWidth={DS_ICON_STROKE} />
          <span>
            Charges: <strong className="font-semibold text-[#111827]">FREE</strong>
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Check className="h-3.5 w-3.5 text-[#16A34A]" strokeWidth={DS_ICON_STROKE} />
          <span>Instant Credit</span>
        </span>
      </div>
    </Card>
  );
}
