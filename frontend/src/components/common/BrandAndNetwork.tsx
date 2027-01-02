import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Copy, Download, Image as ImageIcon, Printer, RotateCcw, Share2 } from 'lucide-react';
import { BUSINESS_IDENTITY, formatShareableReceiptText } from '../../../../shared/constants/vtu';
import { useAppState } from '../../contexts/AppStateContext';
import { toast } from '../../services/notify';
import type { NetworkId, Transaction } from '../../types';
import { cn } from '../../utils/cn';
import { downloadBrandedPdfReceipt, formatDateTime, formatNaira, shareBrandedReceiptImage } from '../../utils/formatters';
import { setOneTimePhonePrefill } from '../../utils/smartBuy';
import { Button, Modal } from '../ui/primitives';

export function BrandLogo({
  inverted = false,
  compact = false,
}: {
  inverted?: boolean;
  compact?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <span
        className={cn(
          'inline-flex items-center justify-center rounded-xl shrink-0 overflow-hidden',
          compact ? 'h-8 w-8' : 'h-9 w-9',
          inverted
            ? 'shadow-xs'
            : 'shadow-xs'
        )}
      >
        <img
          src="/images/swiftpay-logo-icon.png"
          alt=""
          aria-hidden="true"
          className="h-full w-full object-cover"
        />
      </span>
      <span
        className={cn(
          'font-display font-extrabold tracking-tight whitespace-nowrap',
          compact ? 'text-[13px]' : 'text-sm sm:text-base',
          inverted ? 'text-white' : 'text-[#071633]'
        )}
      >
        SWIFTPAY DATA SUB
      </span>
    </span>
  );
}

export function DanmusaWelcomeLoader({
  message = 'Preparing your dashboard...',
  overlay = false,
}: {
  message?: string;
  subcaption?: string;
  overlay?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex items-center justify-center p-6 select-none',
        overlay
          ? 'fixed inset-0 z-50 bg-[#F6F8FF]/75 backdrop-blur-sm transition-opacity duration-200'
          : 'min-h-screen bg-[#F6F8FF]'
      )}
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={message}
    >
      <div className="relative flex h-16 w-16 items-center justify-center">
        <span
          className="absolute inset-0 rounded-2xl bg-[#0B3CFF]/20 animate-ping"
          style={{ animationDuration: '1.8s' }}
          aria-hidden="true"
        />
        <span className="danmusa-logo-pop relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl bg-[#0B3CFF] shadow-lg shadow-[#0B3CFF]/25">
          <img
            src="/images/swiftpay-logo-icon.png"
            alt="SWIFTPAY DATA SUB"
            className="h-full w-full object-cover"
          />
        </span>
      </div>
      <span className="sr-only">{message}</span>
    </div>
  );
}

export const NETWORK_META: Record<
  NetworkId,
  {
    name: NetworkId;
    accentHex: string;
    softBg: string;
    borderSelected: string;
    textHex: string;
    tagline: string;
    samplePrefix: string;
  }
> = {
  MTN: {
    name: 'MTN',
    accentHex: '#F4B942',
    softBg: 'bg-[#FFF9EB]',
    borderSelected: 'border-[#0B3CFF] ring-2 ring-[#0B3CFF]/20',
    textHex: '#101D35',
    tagline: 'SME, Corporate & Direct 4G/5G',
    samplePrefix: '0803 · 0806 · 0813 · 0903',
  },
  Airtel: {
    name: 'Airtel',
    accentHex: '#DC2626',
    softBg: 'bg-red-50/70',
    borderSelected: 'border-[#0B3CFF] ring-2 ring-[#0B3CFF]/20',
    textHex: '#991B1B',
    tagline: 'Corporate Gifting & Direct Data',
    samplePrefix: '0802 · 0808 · 0812 · 0902',
  },
  Glo: {
    name: 'Glo',
    accentHex: '#14B8A6',
    softBg: 'bg-[#F0FDFA]',
    borderSelected: 'border-[#0B3CFF] ring-2 ring-[#0B3CFF]/20',
    textHex: '#0F766E',
    tagline: 'Mega Bundles & Nationwide 4G',
    samplePrefix: '0805 · 0807 · 0815 · 0905',
  },
  '9mobile': {
    name: '9mobile',
    accentHex: '#FF5500',
    softBg: 'bg-orange-50/70',
    borderSelected: 'border-[#0B3CFF] ring-2 ring-[#0B3CFF]/20',
    textHex: '#C2410C',
    tagline: 'Corporate & Flexible Validity',
    samplePrefix: '0809 · 0817 · 0818 · 0909',
  },
};

const NETWORK_LOGO_SRC: Record<NetworkId, string> = {
  MTN: '/images/networks/mtn.png',
  Airtel: '/images/networks/airtel.png',
  Glo: '/images/networks/glo.png',
  '9mobile': '/images/networks/9mobile.png',
};

export function NetworkMark({ network, size = 'md' }: { network: NetworkId; size?: 'sm' | 'md' | 'lg' }) {
  const dims = size === 'sm' ? 'h-[22px] w-[22px]' : size === 'lg' ? 'h-9 w-9' : 'h-7 w-7';
  const isT2 = network === '9mobile';

  return (
    <span
      className={cn(
        'inline-flex items-center justify-center rounded-full overflow-hidden shrink-0 select-none ring-1 ring-black/10',
        isT2 ? 'bg-white p-0.5' : '',
        dims
      )}
      aria-label={network}
    >
      <img
        src={NETWORK_LOGO_SRC[network]}
        alt={`${network} logo`}
        className={cn('h-full w-full rounded-full', isT2 ? 'object-contain' : 'object-cover')}
        loading="lazy"
      />
    </span>
  );
}

export function DemoNotice(_props: {
  title?: string;
  message: string;
  compact?: boolean;
}) {
  return null;
}

function maskReceiptPhone(recipient: string): string {
  const digits = recipient.replace(/\D/g, '');
  if (digits.length >= 10) {
    return `${digits.slice(0, 4)}***${digits.slice(-4)}`;
  }
  return recipient;
}

function getReceiptStatusStyle(status: string): {
  label: string;
  bg: string;
  text: string;
  isFailed: boolean;
  isPending: boolean;
} {
  const norm = status.trim().toLowerCase();
  if (norm === 'successful' || norm === 'approved' || norm === 'success') {
    return { label: 'Successful', bg: 'bg-[#DCFCE7]', text: 'text-[#15803D]', isFailed: false, isPending: false };
  }
  if (norm === 'processing') {
    return { label: 'Processing', bg: 'bg-[#EAF0FF]', text: 'text-[#0B3CFF]', isFailed: false, isPending: true };
  }
  if (norm === 'pending') {
    return { label: 'Pending', bg: 'bg-[#FEF3C7]', text: 'text-[#B45309]', isFailed: false, isPending: true };
  }
  if (norm === 'reversed') {
    return { label: 'Reversed', bg: 'bg-[#F1F5F9]', text: 'text-[#475569]', isFailed: true, isPending: false };
  }
  return { label: 'Failed', bg: 'bg-[#FEE2E2]', text: 'text-[#DC2626]', isFailed: true, isPending: false };
}

export function FintechReceiptCard({
  transaction,
  maskRecipient = false,
  notchBgClass = 'bg-white',
}: {
  transaction: Transaction;
  maskRecipient?: boolean;
  notchBgClass?: string;
}) {
  const statusStyle = getReceiptStatusStyle(transaction.status);
  const displayAmount = formatNaira(transaction.totalCost);
  const amountSizeClass = displayAmount.length > 13 ? 'text-[24px]' : 'text-[32px]';
  const serviceLine = [transaction.network || transaction.provider, transaction.service]
    .filter(Boolean)
    .join(' ');
  const displayRecipient = maskRecipient
    ? maskReceiptPhone(transaction.recipient)
    : transaction.recipient;
  const footerNote = statusStyle.isPending
    ? 'Confirmation in progress. Keep your reference.'
    : statusStyle.isFailed
      ? 'Transaction did not complete. Keep this reference for support.'
      : 'Keep this reference for support.';

  const handleCopyRef = () => {
    navigator.clipboard?.writeText(transaction.reference);
    toast.success('Copied');
  };

  return (
    <div className="printable-receipt relative overflow-hidden rounded-[24px] border border-[#E2E8F0] bg-white p-6 text-[#071633] max-w-[420px] mx-auto">
      {/* Diagonal repeated watermark behind receipt content */}
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute -inset-12 z-0 flex flex-col justify-center gap-12 -rotate-[24deg]"
      >
        {[0, 1, 2, 3, 4, 5].map((row) => (
          <div key={row} className="flex items-center justify-around gap-10 whitespace-nowrap">
            {[0, 1, 2].map((col) => (
              <span
                key={col}
                className="font-sans text-[28px] font-extrabold tracking-tight"
                style={{ color: 'rgba(11, 60, 255, 0.05)' }}
              >
                SwiftPay DataSub
              </span>
            ))}
          </div>
        ))}
      </div>

      <div className="relative z-10">
        {/* Top Row: Brand left + Status pill right */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src="/images/swiftpay-logo-icon.png"
              alt=""
              aria-hidden="true"
              className="h-7 w-7 rounded-lg object-cover shrink-0"
            />
            <span className="font-sans text-[14px] font-bold text-[#071633] truncate">
              SwiftPay DataSub
            </span>
          </div>
          <span
            className={cn(
              'inline-flex items-center rounded-full px-3 py-1 text-[12px] font-semibold shrink-0',
              statusStyle.bg,
              statusStyle.text
            )}
          >
            {statusStyle.label}
          </span>
        </div>

        {/* Center Amount Block */}
        <div className="mt-6 mb-5 text-center">
          <p className="text-[12px] font-semibold uppercase tracking-wider text-[#64748B]">
            {statusStyle.isFailed ? 'Order Amount' : 'Amount'}
          </p>
          <p
            className={cn(
              'mt-1 font-sans font-extrabold leading-tight text-[#071633] tabular-nums break-words',
              amountSizeClass
            )}
          >
            {displayAmount}
          </p>
          <p className="mt-1 text-[14px] text-[#64748B]">{serviceLine}</p>
        </div>

        {/* Dashed Divider with Side Notch Circles */}
        <div className="relative my-5 flex items-center">
          <span
            aria-hidden="true"
            className={cn(
              'absolute -left-9 h-6 w-6 rounded-full border border-[#E2E8F0]',
              notchBgClass
            )}
          />
          <div className="w-full border-t border-dashed border-[#CBD5E1]" />
          <span
            aria-hidden="true"
            className={cn(
              'absolute -right-9 h-6 w-6 rounded-full border border-[#E2E8F0]',
              notchBgClass
            )}
          />
        </div>

        {/* Detail Rows */}
        <dl className="space-y-3 text-[13px]">
          <div className="flex items-start justify-between gap-4">
            <dt className="text-[#64748B] shrink-0">Recipient</dt>
            <dd className="font-semibold text-[#071633] text-right tabular-nums break-all">
              {displayRecipient}
            </dd>
          </div>
          {(transaction.network || transaction.provider) && (
            <div className="flex items-start justify-between gap-4">
              <dt className="text-[#64748B] shrink-0">Network / Provider</dt>
              <dd className="font-semibold text-[#071633] text-right break-words">
                {transaction.network || transaction.provider}
              </dd>
            </div>
          )}
          {transaction.planName && (
            <div className="flex items-start justify-between gap-4">
              <dt className="text-[#64748B] shrink-0">Plan / Package</dt>
              <dd className="font-semibold text-[#071633] text-right break-words">
                {transaction.planName}
              </dd>
            </div>
          )}
          <div className="flex items-start justify-between gap-4">
            <dt className="text-[#64748B] shrink-0">Reference</dt>
            <dd className="flex items-center justify-end gap-1.5 min-w-0">
              <span className="font-semibold text-[#071633] text-right tabular-nums break-all">
                {transaction.reference}
              </span>
              <button
                type="button"
                onClick={handleCopyRef}
                aria-label="Copy reference"
                className="p-1 rounded-md text-[#64748B] hover:text-[#0B3CFF] hover:bg-[#EAF0FF] transition-colors shrink-0 cursor-pointer print:hidden"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </dd>
          </div>
          <div className="flex items-start justify-between gap-4">
            <dt className="text-[#64748B] shrink-0">Date &amp; Time</dt>
            <dd className="font-semibold text-[#071633] text-right tabular-nums">
              {formatDateTime(transaction.createdAt)}
            </dd>
          </div>
          {transaction.fee > 0 && (
            <>
              <div className="flex items-start justify-between gap-4">
                <dt className="text-[#64748B] shrink-0">Fee</dt>
                <dd className="font-semibold text-[#071633] text-right tabular-nums">
                  {formatNaira(transaction.fee)}
                </dd>
              </div>
              {!statusStyle.isFailed && (
                <div className="flex items-start justify-between gap-4">
                  <dt className="text-[#64748B] shrink-0">Total Paid</dt>
                  <dd className="font-semibold text-[#071633] text-right tabular-nums">
                    {formatNaira(transaction.totalCost)}
                  </dd>
                </div>
              )}
            </>
          )}
          {transaction.metadata?.token && (
            <div className="flex items-start justify-between gap-4">
              <dt className="text-[#64748B] shrink-0">Meter Token</dt>
              <dd className="font-semibold text-[#0B3CFF] text-right tabular-nums break-all">
                {transaction.metadata.token}
              </dd>
            </div>
          )}
          {transaction.metadata?.pin && (
            <div className="flex items-start justify-between gap-4">
              <dt className="text-[#64748B] shrink-0">Exam PIN</dt>
              <dd className="font-semibold text-[#0B3CFF] text-right tabular-nums break-all">
                {transaction.metadata.pin}
              </dd>
            </div>
          )}
        </dl>

        {/* Bottom Support Note */}
        <div className="mt-6 pt-4 border-t border-[#E2E8F0] text-center space-y-1">
          <p className="text-[12px] text-[#64748B]">{footerNote}</p>
          <p className="text-[12px] font-medium text-[#64748B]">
            {BUSINESS_IDENTITY.supportEmail} · {BUSINESS_IDENTITY.supportPhone}
          </p>
        </div>
      </div>
    </div>
  );
}

export function ReceiptModal({
  transaction,
  open,
  onClose,
}: {
  transaction: Transaction | null;
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const { currentUser } = useAppState();
  if (!transaction) return null;

  const isOwner = Boolean(currentUser?.id && transaction.userId === currentUser.id);
  const portalBase = currentUser?.role === 'reseller' ? '/reseller' : '/dashboard';
  const supportRoute = `${portalBase}/support`;
  const canBuyAgain = transaction.service === 'Data' || transaction.service === 'Airtime';

  const handleBuyAgain = () => {
    const params = new URLSearchParams();
    if (transaction.network) params.set('network', transaction.network);
    if (transaction.recipient && /^0[789][01]\d{8}$/.test(transaction.recipient.trim())) {
      setOneTimePhonePrefill(transaction.recipient.trim());
    }
    if (transaction.service === 'Data') {
      if (transaction.planName) params.set('planName', transaction.planName);
      onClose();
      navigate(`${portalBase}/buy-data?${params.toString()}`);
      return;
    }
    if (transaction.amount > 0) {
      params.set('amount', String(Math.round(transaction.amount)));
    }
    onClose();
    navigate(`${portalBase}/buy-airtime?${params.toString()}`);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Transaction Receipt"
      subtitle="SwiftPay DataSub"
      maxWidth="max-w-md"
    >
      <div className="space-y-4">
        <FintechReceiptCard
          transaction={transaction}
          maskRecipient={!isOwner}
          notchBgClass="bg-white"
        />

        {/* Actions below receipt card (never inside shared/printed receipt) */}
        <div className="max-w-[420px] mx-auto space-y-2.5 print:hidden">
          <div className="grid grid-cols-2 gap-2.5">
            <Button
              type="button"
              variant="primary"
              className="h-12 rounded-[14px]"
              onClick={() => {
                void shareBrandedReceiptImage(transaction)
                  .then((mode) => {
                    if (mode === 'downloaded') {
                      toast.success('Receipt image downloaded.');
                    }
                  })
                  .catch((err) => {
                    if (err instanceof Error && err.name === 'AbortError') return;
                    toast.error('Unable to export receipt image.');
                  });
              }}
            >
              <ImageIcon className="h-4 w-4" />
              Share Image
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="h-12 rounded-[14px] bg-white border-[#E2E8F0]"
              onClick={() => downloadBrandedPdfReceipt(transaction)}
            >
              <Download className="h-4 w-4" />
              Download PDF
            </Button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <Button
              type="button"
              variant="secondary"
              className="h-11 rounded-[14px] bg-white border-[#E2E8F0]"
              onClick={() => {
                const text = formatShareableReceiptText({
                  reference: transaction.reference,
                  service: transaction.service,
                  productName: transaction.planName,
                  networkOrProvider: transaction.network || transaction.provider,
                  recipient: transaction.recipient,
                  amountNaira: transaction.amount,
                  feeNaira: transaction.fee,
                  totalNaira: transaction.totalCost,
                  status: transaction.status,
                  createdAt: transaction.createdAt,
                  token: transaction.metadata?.token,
                  pin: transaction.metadata?.pin,
                  isDemo: transaction.isDemo,
                });
                window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
              }}
            >
              <Share2 className="h-4 w-4" />
              WhatsApp
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="h-11 rounded-[14px] bg-white border-[#E2E8F0]"
              onClick={() => downloadBrandedPdfReceipt(transaction)}
            >
              <Printer className="h-4 w-4" />
              Print
            </Button>
            {canBuyAgain ? (
              <Button
                type="button"
                variant="secondary"
                className="h-11 rounded-[14px] bg-white border-[#E2E8F0] col-span-2 sm:col-span-1"
                onClick={handleBuyAgain}
              >
                <RotateCcw className="h-4 w-4" />
                Buy Again
              </Button>
            ) : (
              <Button
                type="button"
                variant="secondary"
                className="h-11 rounded-[14px] bg-white border-[#E2E8F0] col-span-2 sm:col-span-1"
                onClick={onClose}
              >
                Done
              </Button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              const params = new URLSearchParams({
                ref: transaction.reference,
                service: transaction.service,
                amount: String(transaction.totalCost),
                status: transaction.status,
              });
              onClose();
              navigate(`${supportRoute}?${params.toString()}`);
            }}
            className="w-full py-2 text-xs font-semibold text-[#DC2626] hover:underline inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            Report an issue with this transaction
          </button>
        </div>
      </div>
    </Modal>
  );
}
