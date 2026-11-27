import React from 'react';
import { ChevronRight } from 'lucide-react';

export function StatCard({
  label,
  value,
  subtext,
  tone = 'default',
  onClick,
  active = false,
  actionLabel,
}: {
  label: string;
  value: string | number;
  subtext?: string;
  tone?: 'default' | 'amber' | 'green' | 'red';
  onClick?: () => void;
  active?: boolean;
  actionLabel?: string;
}) {
  const valueTone =
    tone === 'amber'
      ? 'text-[#da7912]'
      : tone === 'green'
      ? 'text-[#218653]'
      : tone === 'red'
      ? 'text-[#ba1a1a]'
      : 'text-[#001633]';

  const baseClass = `bg-white rounded-lg p-5 flex flex-col justify-between text-left w-full transition-all ${
    active
      ? 'border-2 border-[#001633] bg-[#f7f9fc] shadow-sm'
      : 'border border-[#e0e3e6]'
  } ${
    onClick
      ? 'hover:border-[#001633] hover:shadow-sm active:scale-[0.99] cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#3e608b]'
      : ''
  }`;

  const content = (
    <>
      <div className="flex items-center justify-between gap-2 w-full">
        <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
          {label}
        </div>
        {onClick && (
          <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#3e608b] shrink-0">
            {actionLabel && <span>{actionLabel}</span>}
            <ChevronRight className="w-3.5 h-3.5" />
          </span>
        )}
      </div>
      <div className={`mt-2 text-2xl font-display font-bold tabular-nums ${valueTone}`}>
        {value}
      </div>
      {subtext && <div className="mt-1.5 text-xs text-[#44474e]">{subtext}</div>}
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={baseClass} aria-pressed={active}>
        {content}
      </button>
    );
  }

  return <div className={baseClass}>{content}</div>;
}
