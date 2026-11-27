import React from 'react';

export function SkeletonBlock({ className = '' }: { className?: string }) {
  return <div className={`gw-skeleton rounded ${className}`} aria-hidden="true" />;
}

export function KpiStripSkeleton({ count = 4 }: { count?: number }) {
  const colsClass =
    count === 3
      ? 'grid-cols-1 sm:grid-cols-3'
      : count === 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';
  return (
    <div
      className={`grid ${colsClass} gap-4`}
      aria-busy="true"
      aria-label="Loading summary metrics"
    >
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="bg-white border border-[#e0e3e6] rounded-lg p-4 space-y-2.5"
        >
          <SkeletonBlock className="h-3 w-24" />
          <SkeletonBlock className="h-7 w-28" />
          <SkeletonBlock className="h-3 w-36" />
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({
  columns = 6,
  rows = 5,
  withFilterHeader = false,
}: {
  columns?: number;
  rows?: number;
  withFilterHeader?: boolean;
}) {
  return (
    <div
      className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden"
      aria-busy="true"
      aria-label="Loading table records"
    >
      {withFilterHeader && (
        <div className="px-4 py-3 border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <SkeletonBlock className="h-8 w-24 rounded-md" />
            <SkeletonBlock className="h-8 w-24 rounded-md" />
            <SkeletonBlock className="h-8 w-20 rounded-md" />
          </div>
          <SkeletonBlock className="h-8 w-44 rounded-md" />
        </div>
      )}

      {/* Desktop table skeleton */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-[#f2f4f7] border-b border-[#e0e3e6]">
              {Array.from({ length: columns }).map((_, c) => (
                <th key={c} className="py-3 px-4">
                  <SkeletonBlock className={`h-3 ${c === 0 ? 'w-20' : 'w-24'}`} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#e0e3e6]">
            {Array.from({ length: rows }).map((_, r) => (
              <tr key={r}>
                {Array.from({ length: columns }).map((__, c) => (
                  <td key={c} className="py-3.5 px-4">
                    <SkeletonBlock
                      className={`h-4 ${
                        c === 0
                          ? 'w-24'
                          : c === columns - 1
                          ? 'w-20 ml-auto'
                          : (r + c) % 2 === 0
                          ? 'w-32'
                          : 'w-24'
                      }`}
                    />
                    {c === 1 && <SkeletonBlock className="h-3 w-20 mt-1.5" />}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile stacked card skeleton */}
      <div className="md:hidden divide-y divide-[#e0e3e6]">
        {Array.from({ length: Math.min(rows, 4) }).map((_, r) => (
          <div key={r} className="p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <SkeletonBlock className="h-4 w-28" />
              <SkeletonBlock className="h-5 w-20 rounded-md" />
            </div>
            <SkeletonBlock className="h-4 w-48" />
            <div className="flex items-center justify-between pt-1">
              <SkeletonBlock className="h-3 w-32" />
              <SkeletonBlock className="h-8 w-24 rounded-md" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function CardGridSkeleton({
  count = 6,
  columns = 3,
}: {
  count?: number;
  columns?: 2 | 3;
}) {
  const gridCls =
    columns === 2
      ? 'grid-cols-1 md:grid-cols-2'
      : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3';
  return (
    <div
      className={`grid ${gridCls} gap-4`}
      aria-busy="true"
      aria-label="Loading cards"
    >
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-3"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2 flex-1">
              <SkeletonBlock className="h-5 w-36" />
              <SkeletonBlock className="h-3 w-48" />
            </div>
            <SkeletonBlock className="h-6 w-20 rounded-md" />
          </div>
          <div className="pt-2 border-t border-[#e0e3e6] space-y-2">
            <SkeletonBlock className="h-3.5 w-full" />
            <SkeletonBlock className="h-3.5 w-3/4" />
          </div>
          <div className="pt-2 flex items-center justify-between gap-2">
            <SkeletonBlock className="h-4 w-24" />
            <SkeletonBlock className="h-9 w-28 rounded-lg" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SplitDetailSkeleton({ mapHeight = false }: { mapHeight?: boolean }) {
  return (
    <div
      className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
      aria-busy="true"
      aria-label="Loading detailed view"
    >
      <div className="lg:col-span-7 space-y-6">
        <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#e0e3e6] bg-[#f2f4f7] flex items-center justify-between">
            <SkeletonBlock className="h-4 w-44" />
            <SkeletonBlock className="h-5 w-32" />
          </div>
          <SkeletonBlock
            className={`${mapHeight ? 'h-[380px] sm:h-[440px]' : 'h-64'} w-full rounded-none`}
          />
          <div className="p-4 border-t border-[#e0e3e6] grid grid-cols-2 gap-3">
            <SkeletonBlock className="h-14 w-full" />
            <SkeletonBlock className="h-14 w-full" />
          </div>
        </div>

        <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-3">
          <SkeletonBlock className="h-5 w-48" />
          <SkeletonBlock className="h-12 w-full" />
          <SkeletonBlock className="h-12 w-full" />
        </div>
      </div>

      <aside className="lg:col-span-5 space-y-6">
        <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between">
            <SkeletonBlock className="h-5 w-36" />
            <SkeletonBlock className="h-6 w-24 rounded-md" />
          </div>
          <SkeletonBlock className="h-12 w-full" />
          <SkeletonBlock className="h-4 w-2/3" />
        </div>

        <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4">
          <SkeletonBlock className="h-5 w-40" />
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex items-start gap-3">
              <SkeletonBlock className="w-5 h-5 rounded-full shrink-0" />
              <div className="flex-1 space-y-1.5">
                <SkeletonBlock className="h-4 w-40" />
                <SkeletonBlock className="h-3 w-52" />
              </div>
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}

export function ListRowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2.5 p-3" aria-busy="true" aria-label="Loading list">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="p-3 rounded-lg border border-[#e0e3e6] bg-white space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <SkeletonBlock className="h-4 w-40" />
            <SkeletonBlock className="h-3 w-16" />
          </div>
          <SkeletonBlock className="h-3.5 w-3/4" />
        </div>
      ))}
    </div>
  );
}
