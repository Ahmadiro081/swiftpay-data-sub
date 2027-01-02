import React from 'react';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { cn } from '../../utils/cn';
import { DS_ICON_STROKE } from '../../design-system';

export function ListSearchInput({
  value,
  onChange,
  placeholder = 'Search reference, phone, network...',
  ariaLabel = 'Search list',
  className,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div className={cn('relative w-full sm:flex-1 sm:min-w-[200px]', className)}>
      <Search
        className="h-4 w-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
        strokeWidth={DS_ICON_STROKE}
      />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="w-full h-11 rounded-[14px] border border-[#E2E8F0] bg-white pl-10 pr-9 text-[16px] sm:text-[14px] text-[#0A1633] placeholder:text-[#94A3B8] transition-colors focus:outline-none focus:border-[#0B3CFF] focus:ring-4 focus:ring-[#EAF0FF]"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 h-7 w-7 rounded-full flex items-center justify-center text-[#64748B] hover:text-[#0A1633] hover:bg-[#F6F8FF] cursor-pointer"
        >
          <X className="h-3.5 w-3.5" strokeWidth={DS_ICON_STROKE} />
        </button>
      ) : null}
    </div>
  );
}

function getVisiblePages(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 5) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  if (current <= 3) {
    return [1, 2, 3, 4, 'ellipsis', total];
  }
  if (current >= total - 2) {
    return [1, 'ellipsis', total - 3, total - 2, total - 1, total];
  }
  return [1, 'ellipsis', current - 1, current, current + 1, 'ellipsis', total];
}

export function PaginationBar({
  page,
  totalPages,
  totalLabel,
  onPageChange,
  scrollTargetRef,
  className,
}: {
  page: number;
  totalPages: number;
  totalLabel?: string;
  onPageChange: (nextPage: number) => void;
  scrollTargetRef?: React.RefObject<HTMLElement | null>;
  className?: string;
}) {
  const safeTotal = Math.max(1, totalPages);
  const pages = getVisiblePages(page, safeTotal);

  const goTo = (next: number) => {
    const clamped = Math.max(1, Math.min(safeTotal, next));
    if (clamped === page) return;
    onPageChange(clamped);
    if (scrollTargetRef?.current) {
      scrollTargetRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <div
      className={cn(
        'px-4 py-3 border-t border-[#E2E8F0] flex flex-col sm:flex-row items-center justify-between gap-3 text-[13px] text-[#64748B]',
        className
      )}
    >
      <span>{totalLabel || `Page ${page} of ${safeTotal}`}</span>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => goTo(page - 1)}
          className="h-11 sm:h-10 px-3 rounded-[12px] border border-[#E2E8F0] bg-white hover:bg-[#F6F8FF] text-[#0A1633] text-[13px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
          <span>Previous</span>
        </button>

        {/* Desktop page numbers (max 5 visible with ellipsis) */}
        <div className="hidden sm:flex items-center gap-1">
          {pages.map((p, idx) =>
            p === 'ellipsis' ? (
              <span key={`el-${idx}`} className="px-1.5 text-[#94A3B8]">
                …
              </span>
            ) : (
              <button
                key={p}
                type="button"
                onClick={() => goTo(p)}
                aria-current={p === page ? 'page' : undefined}
                className={cn(
                  'h-10 min-w-[40px] px-2.5 rounded-[12px] text-[13px] font-semibold tabular-nums transition-colors cursor-pointer',
                  p === page
                    ? 'bg-[#0B3CFF] text-white'
                    : 'border border-[#E2E8F0] bg-white text-[#0A1633] hover:bg-[#F6F8FF]'
                )}
              >
                {p}
              </button>
            )
          )}
        </div>

        {/* Mobile compact Page X of Y */}
        <span className="sm:hidden px-2 text-[13px] font-semibold tabular-nums text-[#0A1633]">
          Page {page} of {safeTotal}
        </span>

        <button
          type="button"
          disabled={page >= safeTotal}
          onClick={() => goTo(page + 1)}
          className="h-11 sm:h-10 px-3 rounded-[12px] border border-[#E2E8F0] bg-white hover:bg-[#F6F8FF] text-[#0A1633] text-[13px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <span>Next</span>
          <ChevronRight className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
        </button>
      </div>
    </div>
  );
}
