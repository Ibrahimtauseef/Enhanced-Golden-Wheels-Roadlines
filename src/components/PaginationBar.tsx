import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationBarProps {
  totalItems: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  itemLabel?: string;
  compact?: boolean;
  className?: string;
}

export function PaginationBar({
  totalItems,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50],
  itemLabel = 'items',
  compact = false,
  className = '',
}: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(totalItems, safePage * pageSize);

  return (
    <div
      className={`${
        compact ? 'px-3.5 py-2.5' : 'px-4 py-3'
      } border-t border-[#e0e3e6] bg-[#f7f9fc] flex flex-wrap items-center justify-between gap-3 text-xs text-[#44474e] ${className}`}
    >
      <div className="tabular-nums">
        Showing <strong className="text-[#001633]">{start}–{end}</strong> of{' '}
        <strong className="text-[#001633]">{totalItems}</strong> {itemLabel}
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        {onPageSizeChange && (
          <label className="flex items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#74777f]">
              Rows
            </span>
            <select
              value={pageSize}
              onChange={(e) => {
                onPageSizeChange(Number(e.target.value));
                onPageChange(1);
              }}
              className="h-10 sm:h-9 px-2 rounded border border-[#c4c6cf] bg-white text-xs font-semibold text-[#001633] tabular-nums"
            >
              {pageSizeOptions.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            className="h-10 sm:h-9 px-2.5 rounded border border-[#c4c6cf] bg-white text-[#001633] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed hover:bg-[#f2f4f7] whitespace-nowrap"
            aria-label="Previous page"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Prev</span>
          </button>
          <span className="px-2 font-semibold text-[#001633] tabular-nums whitespace-nowrap">
            Page {safePage} of {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            className="h-10 sm:h-9 px-2.5 rounded border border-[#c4c6cf] bg-white text-[#001633] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed hover:bg-[#f2f4f7] whitespace-nowrap"
            aria-label="Next page"
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
