import React, { useRef } from 'react';
import { Lock } from 'lucide-react';
import { cn } from '../../utils/cn';
import { Button, Modal } from '../ui/primitives';

interface PinAuthorizeModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  amountLabel: string;
  summaryText: string;
  pin: string;
  onChangePin: (next: string) => void;
  onConfirm: () => void;
  loading?: boolean;
  error?: string | null;
  warning?: string | null;
}

/**
 * Compact OPay/Moniepoint-style payment authorization modal with 4-digit PIN boxes.
 */
export function PinAuthorizeModal({
  open,
  onClose,
  title,
  amountLabel,
  summaryText,
  pin,
  onChangePin,
  onConfirm,
  loading = false,
  error = null,
  warning = null,
}: PinAuthorizeModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const digits = pin.slice(0, 4);

  return (
    <Modal
      open={open}
      locked={loading}
      onClose={() => {
        if (!loading) onClose();
      }}
      title={title}
      maxWidth="max-w-[360px]"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (/^\d{4}$/.test(digits) && !loading) {
            onConfirm();
          }
        }}
        className="space-y-4"
      >
        {/* Amount-first summary */}
        <div className="text-center space-y-1.5 pb-3 border-b border-[#E5EAF2]">
          <p className="font-sans tabular-nums text-[22px] font-bold text-[#101D35]">
            {amountLabel}
          </p>
          <p className="inline-block max-w-full truncate rounded-full bg-[#EAF0FF] px-3 py-1 text-[11px] font-semibold text-[#0B3CFF]">
            {summaryText}
          </p>
        </div>

        {/* 4 separate PIN digit boxes backed by one numeric input */}
        <div className="space-y-2">
          <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold text-[#64748B]">
            <Lock className="h-3 w-3 text-[#0B3CFF]" />
            <span>Enter 4-Digit Payment PIN</span>
          </div>

          <div
            role="button"
            tabIndex={0}
            onClick={() => inputRef.current?.focus()}
            onKeyDown={() => inputRef.current?.focus()}
            className="relative flex items-center justify-center gap-2.5 cursor-text py-1"
          >
            <input
              ref={inputRef}
              type="password"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={4}
              autoFocus
              value={digits}
              disabled={loading}
              onChange={(e) => onChangePin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              className="absolute inset-0 opacity-0 w-full h-full cursor-text"
              aria-label="4-Digit Payment PIN"
            />
            {[0, 1, 2, 3].map((idx) => {
              const filled = idx < digits.length;
              const active = idx === digits.length && !loading;
              return (
                <div
                  key={idx}
                  className={cn(
                    'h-14 w-14 rounded-xl border-2 flex items-center justify-center transition-all',
                    filled
                      ? 'border-[#071633] bg-[#F6F8FF]'
                      : active
                      ? 'border-[#0B3CFF] bg-[#EAF0FF]/60 ring-2 ring-[#0B3CFF]/15'
                      : 'border-[#E5EAF2] bg-white'
                  )}
                >
                  {filled ? (
                    <span className="h-2.5 w-2.5 rounded-full bg-[#101D35]" />
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        {warning && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-center text-[11px] font-semibold text-amber-900">
            {warning}
          </div>
        )}

        {error && (
          <div
            className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-center text-xs font-medium text-[#DC2626]"
            role="alert"
          >
            {error}
          </div>
        )}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="w-full h-12 rounded-[14px]"
          isLoading={loading}
          loadingText="Processing..."
          disabled={loading || !/^\d{4}$/.test(digits)}
        >
          Pay {amountLabel}
        </Button>
      </form>
    </Modal>
  );
}
