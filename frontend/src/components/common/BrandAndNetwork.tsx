import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Copy, Download, Image as ImageIcon, Info, Printer, RotateCcw, Share2, ShieldAlert } from 'lucide-react';
import { formatShareableReceiptText } from '../../../../shared/constants/vtu';
import { useAppState } from '../../contexts/AppStateContext';
import { toast } from '../../services/notify';
import type { NetworkId, Transaction } from '../../types';
import { cn } from '../../utils/cn';
import { downloadBrandedPdfReceipt, formatDateTime, formatNaira, shareBrandedReceiptImage } from '../../utils/formatters';
import { Button, Modal, StatusLabel } from '../ui/primitives';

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
          src={inverted ? '/images/danmusa-logo-login.png' : '/images/danmusa-logo-landing.png'}
          alt=""
          aria-hidden="true"
          className="h-full w-full object-cover"
        />
      </span>
      <span
        className={cn(
          'font-display font-extrabold tracking-tight whitespace-nowrap',
          compact ? 'text-[13px]' : 'text-sm sm:text-base',
          inverted ? 'text-white' : 'text-[#101D35]'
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
          className="absolute inset-0 rounded-2xl bg-[#2563EB]/20 animate-ping"
          style={{ animationDuration: '1.8s' }}
          aria-hidden="true"
        />
        <span className="danmusa-logo-pop relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl bg-[#2563EB] shadow-lg shadow-[#2563EB]/25">
          <img
            src="/images/danmusa-logo-landing.png"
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
    borderSelected: 'border-[#2563EB] ring-2 ring-[#2563EB]/20',
    textHex: '#101D35',
    tagline: 'SME, Corporate & Direct 4G/5G',
    samplePrefix: '0803 · 0806 · 0813 · 0903',
  },
  Airtel: {
    name: 'Airtel',
    accentHex: '#DC2626',
    softBg: 'bg-red-50/70',
    borderSelected: 'border-[#2563EB] ring-2 ring-[#2563EB]/20',
    textHex: '#991B1B',
    tagline: 'Corporate Gifting & Direct Data',
    samplePrefix: '0802 · 0808 · 0812 · 0902',
  },
  Glo: {
    name: 'Glo',
    accentHex: '#14B8A6',
    softBg: 'bg-[#F0FDFA]',
    borderSelected: 'border-[#2563EB] ring-2 ring-[#2563EB]/20',
    textHex: '#0F766E',
    tagline: 'Mega Bundles & Nationwide 4G',
    samplePrefix: '0805 · 0807 · 0815 · 0905',
  },
  '9mobile': {
    name: '9mobile',
    accentHex: '#0F766E',
    softBg: 'bg-[#F0FDFA]',
    borderSelected: 'border-[#2563EB] ring-2 ring-[#2563EB]/20',
    textHex: '#115E59',
    tagline: 'Corporate & Flexible Validity',
    samplePrefix: '0809 · 0817 · 0818 · 0909',
  },
};

export function NetworkMark({ network, size = 'md' }: { network: NetworkId; size?: 'sm' | 'md' | 'lg' }) {
  const dims = size === 'sm' ? 'h-7 w-7' : size === 'lg' ? 'h-12 w-12' : 'h-9 w-9';

  if (network === 'MTN') {
    return (
      <span
        className={cn('inline-flex items-center justify-center rounded-xl overflow-hidden shrink-0 select-none', dims)}
        style={{ backgroundColor: '#FFCC00' }}
        aria-label="MTN"
      >
        <svg viewBox="0 0 40 40" className="h-full w-full">
          <rect width="40" height="40" rx="10" fill="#FFCC00" />
          <ellipse cx="20" cy="20" rx="15" ry="9.5" fill="none" stroke="#002D5A" strokeWidth="2.2" />
          <text
            x="20"
            y="23.5"
            textAnchor="middle"
            fill="#002D5A"
            fontSize="10.5"
            fontWeight="900"
            fontFamily="Arial, sans-serif"
          >
            MTN
          </text>
        </svg>
      </span>
    );
  }

  if (network === 'Airtel') {
    return (
      <span
        className={cn('inline-flex items-center justify-center rounded-xl overflow-hidden shrink-0 select-none', dims)}
        style={{ backgroundColor: '#E40000' }}
        aria-label="Airtel"
      >
        <svg viewBox="0 0 40 40" className="h-full w-full">
          <rect width="40" height="40" rx="10" fill="#E40000" />
          <path
            d="M12 24 C14 14, 24 10, 29 14 C32 16.5, 29 21, 23 20.5 C19 20, 17.5 17, 21 15.5"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <text
            x="20"
            y="31"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="8.5"
            fontWeight="800"
            fontStyle="italic"
            fontFamily="Arial, sans-serif"
          >
            airtel
          </text>
        </svg>
      </span>
    );
  }

  if (network === 'Glo') {
    return (
      <span
        className={cn('inline-flex items-center justify-center rounded-xl overflow-hidden shrink-0 select-none', dims)}
        style={{ backgroundColor: '#00A859' }}
        aria-label="Glo"
      >
        <svg viewBox="0 0 40 40" className="h-full w-full">
          <rect width="40" height="40" rx="10" fill="#00A859" />
          <circle cx="20" cy="20" r="13.5" fill="none" stroke="#FFFFFF" strokeWidth="1.8" opacity="0.9" />
          <text
            x="20"
            y="24"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="12"
            fontWeight="900"
            fontFamily="Arial, sans-serif"
          >
            glo
          </text>
        </svg>
      </span>
    );
  }

  return (
    <span
      className={cn('inline-flex items-center justify-center rounded-xl overflow-hidden shrink-0 select-none', dims)}
      style={{ backgroundColor: '#006B4D' }}
      aria-label="9mobile"
    >
      <svg viewBox="0 0 40 40" className="h-full w-full">
        <rect width="40" height="40" rx="10" fill="#006B4D" />
        <circle cx="20" cy="16.5" r="7" fill="none" stroke="#A3E635" strokeWidth="2.4" />
        <text
          x="20"
          y="20"
          textAnchor="middle"
          fill="#FFFFFF"
          fontSize="10.5"
          fontWeight="900"
          fontFamily="Arial, sans-serif"
        >
          9
        </text>
        <text
          x="20"
          y="32"
          textAnchor="middle"
          fill="#A3E635"
          fontSize="7.2"
          fontWeight="800"
          fontFamily="Arial, sans-serif"
        >
          9mobile
        </text>
      </svg>
    </span>
  );
}

export function DemoNotice({
  title = 'Demo Simulation Mode',
  message,
  compact = false,
}: {
  title?: string;
  message: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        'rounded-xl border border-[#2474E8]/20 bg-[#EAF2FF]/70 text-[#101D35] flex items-start gap-3',
        compact ? 'px-4 py-2.5 text-xs' : 'p-4 text-sm'
      )}
    >
      <Info className="h-4 w-4 text-[#2563EB] shrink-0 mt-0.5" />
      <div className="leading-relaxed">
        <span className="font-semibold text-[#101D35]">{title}: </span>
        <span className="text-[#64748B]">{message}</span>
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

  const isLiveRecord = transaction.isDemo === false;
  const portalBase = currentUser?.role === 'reseller' ? '/reseller' : '/dashboard';
  const supportRoute = `${portalBase}/support`;
  const canBuyAgain = transaction.service === 'Data' || transaction.service === 'Airtime';

  const handleBuyAgain = () => {
    const params = new URLSearchParams();
    if (transaction.network) params.set('network', transaction.network);
    if (transaction.recipient && /^0[789][01]\d{8}$/.test(transaction.recipient.trim())) {
      params.set('phone', transaction.recipient.trim());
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
      subtitle={
        isLiveRecord
          ? 'SWIFTPAY DATA SUB — Official Transaction Receipt'
          : 'Simulated Demo Record — No real funds were processed'
      }
      maxWidth="max-w-lg"
    >
      <div className="printable-receipt space-y-5">
        <div className="flex items-center justify-between pb-4 border-b border-[#E5EAF2]">
          <div>
            <BrandLogo compact />
            <p className="text-xs text-[#64748B] mt-1">
              VTU, Airtime &amp; Data Services · Katsina State, Nigeria
            </p>
          </div>
          <div className="text-right">
            <StatusLabel status={transaction.status} />
            <p className="text-xs font-mono text-[#2474E8] mt-1">
              {isLiveRecord ? 'VERIFIED' : 'DEMO SIMULATION'}
            </p>
          </div>
        </div>

        <div className="rounded-2xl bg-gradient-to-br from-[#F6F8FF] to-[#F1EDFF]/70 border border-[#E5EAF2] p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-[#64748B]">Total Amount</p>
            <p className="text-2xl font-display font-bold text-[#101D35] font-mono tabular-nums mt-0.5">
              {formatNaira(transaction.totalCost)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs text-[#64748B]">Service</p>
            <p className="text-sm font-semibold text-[#2563EB] mt-0.5">
              {transaction.service}
            </p>
          </div>
        </div>

        <dl className="divide-y divide-[#E5EAF2]/80 text-sm">
          <div className="py-2.5 flex justify-between gap-4">
            <dt className="text-[#64748B]">Reference</dt>
            <dd className="font-mono text-xs font-medium text-[#101D35] text-right">
              {transaction.reference}
            </dd>
          </div>
          <div className="py-2.5 flex justify-between gap-4">
            <dt className="text-[#64748B]">Date & Time</dt>
            <dd className="text-[#172033] font-mono text-xs text-right">
              {formatDateTime(transaction.createdAt)}
            </dd>
          </div>
          <div className="py-2.5 flex justify-between gap-4">
            <dt className="text-[#64748B]">Package / Description</dt>
            <dd className="text-[#172033] font-medium text-right">{transaction.planName}</dd>
          </div>
          {(transaction.network || transaction.provider) && (
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#64748B]">Network / Provider</dt>
              <dd className="text-[#172033] font-medium text-right">
                {transaction.network || transaction.provider}
              </dd>
            </div>
          )}
          <div className="py-2.5 flex justify-between gap-4">
            <dt className="text-[#64748B]">Recipient</dt>
            <dd className="font-mono text-xs text-[#172033] text-right">{transaction.recipient}</dd>
          </div>
          <div className="py-2.5 flex justify-between gap-4">
            <dt className="text-[#64748B]">Account Holder</dt>
            <dd className="text-[#172033] text-right">{transaction.userName}</dd>
          </div>
          <div className="py-2.5 flex justify-between gap-4">
            <dt className="text-[#64748B]">Amount</dt>
            <dd className="font-mono tabular-nums text-[#172033] text-right">
              {formatNaira(transaction.amount)}
            </dd>
          </div>
          <div className="py-2.5 flex justify-between gap-4">
            <dt className="text-[#64748B]">Service Fee</dt>
            <dd className="font-mono tabular-nums text-[#172033] text-right">
              {formatNaira(transaction.fee)}
            </dd>
          </div>
          {transaction.metadata?.token && (
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#64748B]">Meter Token</dt>
              <dd className="font-mono text-xs font-semibold text-[#2563EB] text-right">
                {transaction.metadata.token}
              </dd>
            </div>
          )}
          {transaction.metadata?.pin && (
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#64748B]">Exam PIN</dt>
              <dd className="font-mono text-xs font-semibold text-[#2563EB] text-right">
                {transaction.metadata.pin}
              </dd>
            </div>
          )}
          {transaction.metadata?.adminNote && (
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#64748B]">Reference Note</dt>
              <dd className="text-xs text-[#172033] text-right">{transaction.metadata.adminNote}</dd>
            </div>
          )}
        </dl>

        {!isLiveRecord && (
          <div className="rounded-xl border border-[#F4B942]/40 bg-[#FFF9EB] p-3 text-xs text-[#78350F] flex items-start gap-2">
            <ShieldAlert className="h-4 w-4 text-[#B45309] shrink-0 mt-0.5" />
            <span>
              Demo preview receipt — no real payment or wallet charge was made.
            </span>
          </div>
        )}
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5 print:hidden">
        {canBuyAgain ? (
          <Button type="button" variant="primary" onClick={handleBuyAgain}>
            <RotateCcw className="h-4 w-4" />
            Buy Again
          </Button>
        ) : null}
        <Button
          type="button"
          variant="danger"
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
        >
          <AlertTriangle className="h-4 w-4" />
          Report Issue
        </Button>
        <Button
          type="button"
          variant="soft"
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
          Share on WhatsApp
        </Button>
        <Button
          type="button"
          variant="secondary"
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
            navigator.clipboard?.writeText(text);
            toast.success('Formatted receipt copied.');
          }}
        >
          <Copy className="h-4 w-4" />
          Copy
        </Button>
        <Button
          type="button"
          variant="secondary"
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
        <Button type="button" variant="secondary" onClick={() => downloadBrandedPdfReceipt(transaction)}>
          <Printer className="h-4 w-4" />
          Print PDF
        </Button>
        <Button type="button" variant="primary" onClick={() => downloadBrandedPdfReceipt(transaction)}>
          <Download className="h-4 w-4" />
          {isLiveRecord ? 'Download PDF' : 'Save PDF'}
        </Button>
      </div>
    </Modal>
  );
}
