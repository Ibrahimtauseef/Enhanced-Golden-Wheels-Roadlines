import { useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Fuel,
  History,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  formatDateIN,
  formatINR,
  type Load,
  type MarketBenchmark,
} from '../types';

interface MarketRateReferencePanelProps {
  load: Load;
  benchmark: MarketBenchmark;
  selectedOfferPaise?: number;
  canApplyBenchmark?: boolean;
  onApplyBenchmark?: (paise: number) => void;
}

export function MarketRateReferencePanel({
  load,
  benchmark,
  selectedOfferPaise,
  canApplyBenchmark = false,
  onApplyBenchmark,
}: MarketRateReferencePanelProps) {
  const [viewMode, setViewMode] = useState<'trend' | 'fixtures'>('trend');
  const history = benchmark.history ?? [];
  const fixtures = benchmark.recentFixtures ?? [];
  const [selectedMonthIdx, setSelectedMonthIdx] = useState<number>(
    Math.max(0, history.length - 1)
  );

  const activeOfferPaise = selectedOfferPaise ?? load.budgetPaise;
  const variancePct =
    ((activeOfferPaise - benchmark.midPaise) / Math.max(1, benchmark.midPaise)) * 100;
  const withinBand =
    activeOfferPaise >= benchmark.lowPaise && activeOfferPaise <= benchmark.highPaise;

  const pointsToScale = [
    benchmark.lowPaise,
    benchmark.highPaise,
    load.budgetPaise,
    selectedOfferPaise ?? benchmark.midPaise,
  ];
  const scaleMin = Math.min(...pointsToScale) * 0.94;
  const scaleMax = Math.max(...pointsToScale) * 1.06;
  const span = Math.max(1, scaleMax - scaleMin);

  const toPct = (paise: number) =>
    Math.max(2, Math.min(98, ((paise - scaleMin) / span) * 100));

  const bandLeftPct = toPct(benchmark.lowPaise);
  const bandRightPct = toPct(benchmark.highPaise);
  const medianPct = toPct(benchmark.midPaise);
  const budgetPct = toPct(load.budgetPaise);
  const offerPct = selectedOfferPaise ? toPct(selectedOfferPaise) : null;

  const chartMin = history.length
    ? Math.min(...history.map((h) => h.ratePerMtPaise)) * 0.95
    : 0;
  const chartMax = history.length
    ? Math.max(...history.map((h) => h.ratePerMtPaise)) * 1.04
    : 1;
  const activePoint =
    history[Math.min(selectedMonthIdx, Math.max(0, history.length - 1))] ?? null;

  const sixMonthDelta = benchmark.sixMonthChangePct ?? 0;
  const perKmPaise =
    benchmark.perKmMidPaise ??
    Math.round(benchmark.midPaise / Math.max(1, benchmark.distanceKm));

  return (
    <section
      aria-label="Market rate reference and industry benchmarks"
      className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#e0e3e6]">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
            <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Market Rate Reference</span>
          </div>
          <h2 className="font-display text-base font-bold text-[#001633] mt-0.5">
            {load.originCity} → {load.destCity} Benchmarks
          </h2>
          <div className="text-xs text-[#44474e] tabular-nums">
            {benchmark.distanceKm} km · {load.weightMt} MT · {load.vehicleType}
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-bold tabular-nums whitespace-nowrap shrink-0 ${
            sixMonthDelta >= 0
              ? 'bg-[#fff3e6] text-[#b55f06] border-[#ffb77d]'
              : 'bg-[#e6f4ec] text-[#218653] border-[#a7dec0]'
          }`}
        >
          {sixMonthDelta >= 0 ? (
            <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <TrendingDown className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>
            {sixMonthDelta >= 0 ? '+' : ''}
            {sixMonthDelta.toFixed(1)}% 6M
          </span>
        </span>
      </div>

      {/* Price Position Gauge */}
      <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[#001633] inline-flex items-center gap-1.5">
            {withinBand ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#218653] shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-[#da7912] shrink-0" aria-hidden="true" />
            )}
            <span>
              {selectedOfferPaise ? 'Selected offer' : 'Target budget'} is{' '}
              <strong className="tabular-nums">
                {variancePct >= 0 ? '+' : ''}
                {variancePct.toFixed(1)}%
              </strong>{' '}
              vs median
            </span>
          </span>
          <span className="text-[11px] text-[#74777f] tabular-nums whitespace-nowrap">
            {withinBand ? 'Fair Band' : activeOfferPaise < benchmark.lowPaise ? 'Below Low' : 'Above High'}
          </span>
        </div>

        {/* Visual Band Track */}
        <div className="relative pt-4 pb-5">
          <div className="h-2 rounded-full bg-[#e6e8eb] relative overflow-hidden">
            <div
              className="absolute inset-y-0 bg-[#afc7f3]"
              style={{
                left: `${bandLeftPct}%`,
                width: `${Math.max(4, bandRightPct - bandLeftPct)}%`,
              }}
            />
          </div>

          {/* Median Line */}
          <div
            className="absolute top-3.5 w-0.5 h-3.5 bg-[#3e608b]"
            style={{ left: `${medianPct}%` }}
            title={`Industry Median ${formatINR(benchmark.midPaise)}`}
          />

          {/* Consignor Budget Pin */}
          <div
            className="absolute top-2 -translate-x-1/2 flex flex-col items-center"
            style={{ left: `${budgetPct}%` }}
            title={`Consignor Budget ${formatINR(load.budgetPaise)}`}
          >
            <span className="text-[9px] font-bold uppercase text-[#44474e] leading-none mb-0.5">
              B
            </span>
            <span className="w-2.5 h-2.5 rounded-full bg-white border-2 border-[#001633]" />
          </div>

          {/* Selected Offer Pin */}
          {offerPct !== null && selectedOfferPaise && (
            <div
              className="absolute bottom-1 -translate-x-1/2 flex flex-col items-center"
              style={{ left: `${offerPct}%` }}
              title={`Selected Offer ${formatINR(selectedOfferPaise)}`}
            >
              <span className="w-2.5 h-2.5 rounded-full bg-[#da7912] border border-white" />
              <span className="text-[9px] font-bold uppercase text-[#b55f06] leading-none mt-0.5">
                Offer
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between text-[11px] text-[#44474e] tabular-nums">
          <span>Low {formatINR(benchmark.lowPaise)}</span>
          <span className="font-semibold text-[#001633]">
            Median {formatINR(benchmark.midPaise)}
          </span>
          <span>High {formatINR(benchmark.highPaise)}</span>
        </div>
      </div>

      {/* Industry Benchmarks KPI Grid */}
      <div className="grid grid-cols-2 gap-2.5 text-xs">
        <div className="p-2.5 rounded bg-[#f7f9fc] border border-[#e0e3e6]">
          <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-[#74777f]">
            Industry Rate / MT
          </div>
          <div className="mt-0.5 text-sm font-bold text-[#001633] tabular-nums">
            {formatINR(benchmark.perMtMidPaise)}
          </div>
        </div>
        <div className="p-2.5 rounded bg-[#f7f9fc] border border-[#e0e3e6]">
          <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-[#74777f]">
            Rate / km (Corridor)
          </div>
          <div className="mt-0.5 text-sm font-bold text-[#001633] tabular-nums">
            {formatINR(perKmPaise)}/km
          </div>
        </div>
      </div>

      {/* Index Context Metadata */}
      {(benchmark.vehicleMultiplierLabel || benchmark.dieselIndexNote) && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#44474e]">
          <Fuel className="w-3.5 h-3.5 text-[#3e608b] shrink-0" aria-hidden="true" />
          <span>{benchmark.vehicleMultiplierLabel || 'Standard Index'}</span>
          <span aria-hidden="true">·</span>
          <span>{benchmark.dieselIndexNote || 'NHAI Toll Indexed'}</span>
        </div>
      )}

      {/* Historical Rates vs Recent Fixtures Switcher */}
      <div className="pt-2 border-t border-[#e0e3e6] space-y-3">
        <div className="flex items-center justify-between gap-2 no-print">
          <div className="inline-flex items-center gap-1 p-0.5 bg-[#f2f4f7] rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('trend')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === 'trend'
                  ? 'bg-white text-[#001633] shadow-xs'
                  : 'text-[#44474e] hover:text-[#001633]'
              }`}
            >
              6-Month History
            </button>
            <button
              type="button"
              onClick={() => setViewMode('fixtures')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === 'fixtures'
                  ? 'bg-white text-[#001633] shadow-xs'
                  : 'text-[#44474e] hover:text-[#001633]'
              }`}
            >
              Settled Fixtures ({fixtures.length})
            </button>
          </div>
        </div>

        {viewMode === 'trend' && history.length > 0 && (
          <div className="space-y-2.5">
            <div className="bg-[#f7f9fc] border border-[#e0e3e6] rounded-lg p-3">
              <svg
                viewBox="0 0 240 68"
                className="w-full h-16"
                aria-label="6-month historical freight rate chart"
              >
                <polyline
                  fill="none"
                  stroke="#3e608b"
                  strokeWidth="2"
                  points={history
                    .map((pt, idx) => {
                      const x = 14 + (idx / Math.max(1, history.length - 1)) * 212;
                      const y =
                        56 -
                        ((pt.ratePerMtPaise - chartMin) / Math.max(1, chartMax - chartMin)) * 44;
                      return `${x},${y}`;
                    })
                    .join(' ')}
                />
                {history.map((pt, idx) => {
                  const x = 14 + (idx / Math.max(1, history.length - 1)) * 212;
                  const y =
                    56 -
                    ((pt.ratePerMtPaise - chartMin) / Math.max(1, chartMax - chartMin)) * 44;
                  const isActive = idx === selectedMonthIdx;
                  return (
                    <g
                      key={pt.month}
                      onClick={() => setSelectedMonthIdx(idx)}
                      className="cursor-pointer"
                    >
                      <circle cx={x} cy={y} r={isActive ? 5 : 3.2} fill={isActive ? '#da7912' : '#001633'} />
                      <title>{`${pt.month}: ${formatINR(pt.ratePerMtPaise)} / MT`}</title>
                    </g>
                  );
                })}
              </svg>

              {/* Month Buttons */}
              <div className="grid grid-cols-6 gap-1 mt-1">
                {history.map((pt, idx) => (
                  <button
                    key={pt.month}
                    type="button"
                    onClick={() => setSelectedMonthIdx(idx)}
                    className={`py-1 rounded text-[11px] font-medium tabular-nums cursor-pointer transition-colors ${
                      idx === selectedMonthIdx
                        ? 'bg-[#001633] text-white font-semibold'
                        : 'text-[#44474e] hover:bg-[#eceef1]'
                    }`}
                  >
                    {pt.month}
                  </button>
                ))}
              </div>
            </div>

            {activePoint && (
              <div className="flex items-center justify-between gap-2 px-1 text-xs text-[#44474e] tabular-nums">
                <span>
                  <strong className="text-[#001633]">{activePoint.month} 2026:</strong>{' '}
                  {formatINR(activePoint.ratePerMtPaise)}/MT
                </span>
                <span>
                  Trip ~{formatINR(activePoint.tripRatePaise)} · {activePoint.volumeLoads} loads
                </span>
              </div>
            )}
          </div>
        )}

        {viewMode === 'fixtures' && (
          <div className="divide-y divide-[#e0e3e6] border border-[#e0e3e6] rounded-lg overflow-hidden">
            {fixtures.length === 0 ? (
              <div className="p-4 text-xs text-[#74777f] text-center">
                No historical corridor fixtures recorded yet.
              </div>
            ) : (
              fixtures.map((fx) => (
                <div
                  key={fx.code}
                  className="p-3 bg-white flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <History className="w-3 h-3 text-[#3e608b] shrink-0" aria-hidden="true" />
                      <span className="font-mono font-semibold text-[#001633]">{fx.code}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#44474e] truncate">{fx.route}</span>
                    </div>
                    <div className="text-[11px] text-[#74777f] tabular-nums mt-0.5">
                      {fx.weightMt} MT · {formatDateIN(fx.settledAt)} ·{' '}
                      {fx.isLiveBooking ? 'Marketplace booking' : 'Corridor index'}
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <div className="font-semibold text-[#001633]">
                      {formatINR(fx.agreedPaise)}
                    </div>
                    <div className="text-[11px] text-[#44474e]">
                      {formatINR(fx.perMtPaise)}/MT
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Quick Apply Counteroffer */}
      {canApplyBenchmark && onApplyBenchmark && (
        <button
          type="button"
          onClick={() => onApplyBenchmark(benchmark.midPaise)}
          className="no-print w-full h-10 rounded-lg border border-[#001633] text-[#001633] hover:bg-[#d5e3ff]/40 text-xs font-semibold transition-colors cursor-pointer tabular-nums"
        >
          Apply Industry Median ({formatINR(benchmark.midPaise)}) to Counteroffer
        </button>
      )}
    </section>
  );
}
