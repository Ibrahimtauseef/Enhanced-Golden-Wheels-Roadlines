import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Clock,
  Download,
  RefreshCw,
  Route,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { api } from '../lib/api';
import { exportToCsv } from '../lib/csv';
import { useRouter } from '../lib/router';
import { formatINR, type TripAnalyticsResponse } from '../types';
import { SkeletonBlock } from './Skeleton';
import { StatusBadge } from './StatusBadge';
import { useToast } from './ToastContext';

interface TripAnalyticsPanelProps {
  title?: string;
  subtitle?: string;
  embedded?: boolean;
  compact?: boolean;
  refreshSignal?: number;
}

export function TripAnalyticsPanel({
  title = 'Trip Telemetry & Freight Economics',
  subtitle = 'Live corridor throughput, on-time SLA adherence, speed telemetry, and unit rate benchmarks.',
  embedded = false,
  compact = false,
  refreshSignal = 0,
}: TripAnalyticsPanelProps) {
  const { navigate } = useRouter();
  const { pushToast } = useToast();

  const [range, setRange] = useState<'7d' | '30d' | 'all'>('all');
  const [data, setData] = useState<TripAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<TripAnalyticsResponse>(`/analytics/trips?range=${range}`);
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    void fetchAnalytics();
  }, [fetchAnalytics, refreshSignal]);

  const handleExportAnalytics = () => {
    if (!data || data.corridors.length === 0) {
      pushToast('No corridor analytics available to export.', 'info');
      return;
    }
    exportToCsv(
      `trip-analytics-${data.range}.csv`,
      [
        'Corridor',
        'Trips',
        'Completed',
        'Total Distance (km)',
        'Total Freight (INR)',
        'Avg Rate (INR/km)',
        'Avg Transit (hrs)',
      ],
      data.corridors.map((c) => [
        c.corridor,
        c.tripsCount,
        c.completedCount,
        c.totalDistanceKm,
        (c.totalFreightPaise / 100).toFixed(2),
        (c.avgRatePerKmPaise / 100).toFixed(2),
        c.avgTransitHours ?? 'N/A',
      ])
    );
    pushToast(`Exported ${data.corridors.length} corridor analytics row(s).`, 'success');
  };

  const s = data?.summary;
  const maxCorridorFreight = Math.max(
    1,
    ...(data?.corridors.map((c) => c.totalFreightPaise) ?? [1])
  );
  const totalStatusCount = Math.max(
    1,
    data?.statusBreakdown.reduce((sum, item) => sum + item.count, 0) ?? 0
  );

  const containerClass = embedded
    ? 'divide-y divide-[#e0e3e6]'
    : 'bg-white border border-[#e0e3e6] rounded-lg overflow-hidden';

  return (
    <section className={containerClass} aria-label="Trip Analytics">
      {/* Header */}
      <div className="px-5 py-4 border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-3 bg-[#f7f9fc]">
        <div className="min-w-0">
          <h2 className="font-display text-base font-bold text-[#001633] flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#3e608b] shrink-0" />
            <span>{title}</span>
          </h2>
          <p className="text-xs text-[#44474e] mt-0.5">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label="Analytics Time Range"
            className="inline-flex rounded-lg border border-[#c4c6cf] bg-white p-0.5"
          >
            {(
              [
                { id: '7d', label: '7D' },
                { id: '30d', label: '30D' },
                { id: 'all', label: 'All Time' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`px-2.5 h-7 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                  range === opt.id
                    ? 'bg-[#001633] text-white'
                    : 'text-[#44474e] hover:text-[#001633]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void fetchAnalytics()}
            title="Refresh Trip Analytics"
            aria-label="Refresh Trip Analytics"
            className="h-8 w-8 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] flex items-center justify-center cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={handleExportAnalytics}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#3e608b]" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((i) => (
              <SkeletonBlock key={i} className="h-24 rounded-lg" />
            ))}
          </div>
          <SkeletonBlock className="h-44 rounded-lg" />
        </div>
      ) : error ? (
        <div className="p-6 text-xs text-[#ba1a1a] flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void fetchAnalytics()}
            className="px-3 h-8 rounded border border-[#ba1a1a] text-xs font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : !data || !s || s.totalTrips === 0 ? (
        <div className="p-8 text-center space-y-2">
          <Route className="w-7 h-7 text-[#74777f] mx-auto" />
          <div className="text-sm font-semibold text-[#001633]">
            {data && data.totalAllTimeTrips > 0 && range !== 'all'
              ? `No trips recorded in the last ${range === '7d' ? '7 days' : '30 days'}`
              : 'No trip telemetry records available yet'}
          </div>
          <p className="text-xs text-[#44474e]">
            {data && data.totalAllTimeTrips > 0 && range !== 'all'
              ? 'Switch to All Time to view historical corridor metrics and unit freight economics.'
              : 'Trip distance, ₹/km economics, corridor throughput, and SLA metrics populate once dispatches start.'}
          </p>
          {data && data.totalAllTimeTrips > 0 && range !== 'all' && (
            <button
              type="button"
              onClick={() => setRange('all')}
              className="mt-1 px-3.5 h-9 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
            >
              Show All-Time Trips ({data.totalAllTimeTrips})
            </button>
          )}
        </div>
      ) : (
        <div className="p-5 space-y-5">
          {/* 4-Card KPI Telemetry Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="p-3.5 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc]">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e]">
                <span>Freight Volume</span>
                <TrendingUp className="w-3.5 h-3.5 text-[#3e608b]" />
              </div>
              <div className="font-display text-xl font-bold text-[#001633] tabular-nums mt-1">
                {formatINR(s.totalFreightPaise)}
              </div>
              <div className="text-[11px] text-[#44474e] tabular-nums mt-0.5">
                {s.totalTrips} trip(s) · Avg {formatINR(s.avgFreightPaise)}/trip
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc]">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e]">
                <span>Unit Freight Rate</span>
                <Route className="w-3.5 h-3.5 text-[#3e608b]" />
              </div>
              <div className="font-display text-xl font-bold text-[#001633] tabular-nums mt-1">
                {s.avgRatePerKmPaise > 0 ? `${formatINR(s.avgRatePerKmPaise)}/km` : '—'}
              </div>
              <div className="text-[11px] text-[#44474e] tabular-nums mt-0.5">
                {s.totalDistanceKm.toLocaleString('en-IN')} km ·{' '}
                {s.avgRatePerMtKmPaise > 0
                  ? `₹${(s.avgRatePerMtKmPaise / 100).toFixed(2)}/MT-km`
                  : `${s.totalTonnageMt} MT`}
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc]">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e]">
                <span>On-Time &amp; SLA</span>
                <ShieldCheck className="w-3.5 h-3.5 text-[#218653]" />
              </div>
              <div className="font-display text-xl font-bold text-[#001633] tabular-nums mt-1">
                {s.onTimeDeliveryRatePct !== null ? `${s.onTimeDeliveryRatePct}%` : 'Live'}
              </div>
              <div className="text-[11px] text-[#44474e] tabular-nums mt-0.5">
                {s.completedTrips} delivered · {s.activeTrips} active · {s.disputeRatePct}% disputes
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc]">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e]">
                <span>Speed &amp; Transit</span>
                <Clock className="w-3.5 h-3.5 text-[#da7912]" />
              </div>
              <div className="font-display text-xl font-bold text-[#001633] tabular-nums mt-1">
                {s.avgSpeedKmph !== null ? `${s.avgSpeedKmph} km/h` : '—'}
              </div>
              <div className="text-[11px] text-[#44474e] tabular-nums mt-0.5">
                {s.avgTransitHours !== null ? `Avg ${s.avgTransitHours}h transit` : 'In transit'} ·{' '}
                {s.avgRating !== null ? `${s.avgRating}★ rating` : 'Telemetry live'}
              </div>
            </div>
          </div>

          {/* Status Mix Bar + Escrow Summary */}
          <div className="p-4 rounded-lg border border-[#e0e3e6] bg-white space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold uppercase tracking-[0.06em] text-[#001633] inline-flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-[#3e608b]" />
                <span>Trip Lifecycle Distribution &amp; Escrow Settlement</span>
              </span>
              <span className="text-[#44474e] tabular-nums">
                Released:{' '}
                <strong className="text-[#218653]">{formatINR(s.escrowReleasedPaise)}</strong> ·
                Pending POD:{' '}
                <strong className="text-[#b55f06]">{formatINR(s.escrowPendingPaise)}</strong>
              </span>
            </div>

            <div className="h-2.5 w-full rounded-full overflow-hidden bg-[#eceef1] flex">
              {data.statusBreakdown.map((item) => {
                if (item.count === 0) return null;
                const pct = (item.count / totalStatusCount) * 100;
                const colorClass =
                  item.key === 'DELIVERED'
                    ? 'bg-[#218653]'
                    : item.key === 'IN_TRANSIT'
                    ? 'bg-[#3e608b]'
                    : 'bg-[#ba1a1a]';
                return (
                  <div
                    key={item.key}
                    style={{ width: `${pct}%` }}
                    className={`${colorClass} h-full`}
                    title={`${item.label}: ${item.count} trip(s)`}
                  />
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-[#44474e] tabular-nums">
              {data.statusBreakdown.map((item) => {
                const dotColor =
                  item.key === 'DELIVERED'
                    ? 'bg-[#218653]'
                    : item.key === 'IN_TRANSIT'
                    ? 'bg-[#3e608b]'
                    : 'bg-[#ba1a1a]';
                return (
                  <div key={item.key} className="inline-flex items-center gap-1.5">
                    <span className={`w-2.5 h-2.5 rounded-xs ${dotColor}`} aria-hidden="true" />
                    <span className="font-medium text-[#191c1e]">{item.label}:</span>
                    <strong className="text-[#001633]">{item.count}</strong>
                    <span className="text-[#74777f]">({formatINR(item.freightPaise)})</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Corridors + Recent Trips */}
          <div className={`grid grid-cols-1 ${compact ? '' : 'lg:grid-cols-12'} gap-5`}>
            {/* Top Freight Corridors Bar Breakdown */}
            <div className={`${compact ? '' : 'lg:col-span-5'} border border-[#e0e3e6] rounded-lg p-4 space-y-3`}>
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-[#001633]">
                  Top Corridors by Freight Value
                </h3>
                <span className="text-[11px] text-[#74777f] tabular-nums">
                  {data.corridors.length} lane(s)
                </span>
              </div>

              <div className="space-y-3">
                {data.corridors.slice(0, compact ? 4 : 6).map((c) => {
                  const pct = Math.max(8, Math.round((c.totalFreightPaise / maxCorridorFreight) * 100));
                  return (
                    <div key={c.corridor} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#001633] truncate">{c.corridor}</span>
                        <span className="font-bold text-[#001633] tabular-nums shrink-0">
                          {formatINR(c.totalFreightPaise)}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#eceef1] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#001633]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#44474e] tabular-nums">
                        <span>
                          {c.tripsCount} trip(s) · {c.totalDistanceKm} km
                        </span>
                        <span>
                          {c.avgRatePerKmPaise > 0 ? `${formatINR(c.avgRatePerKmPaise)}/km` : '—'}
                          {c.avgTransitHours !== null ? ` · ${c.avgTransitHours}h avg` : ''}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Recent Trip Performance Table */}
            <div className={`${compact ? '' : 'lg:col-span-7'} border border-[#e0e3e6] rounded-lg overflow-hidden`}>
              <div className="px-4 py-3 bg-[#f7f9fc] border-b border-[#e0e3e6] flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-[#001633]">
                  Trip-Level Economics &amp; SLA Log
                </h3>
                <span className="text-[11px] text-[#74777f] tabular-nums">
                  Latest {data.recentTrips.length} trip(s)
                </span>
              </div>

              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#f2f4f7] border-b border-[#e0e3e6] text-[10px] font-bold uppercase tracking-[0.06em] text-[#44474e]">
                      <th className="py-2.5 px-3">Load / Corridor</th>
                      <th className="py-2.5 px-3 text-right">Freight &amp; ₹/km</th>
                      <th className="py-2.5 px-3 text-right">Telemetry</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e0e3e6]">
                    {data.recentTrips.slice(0, compact ? 4 : 6).map((row) => (
                      <tr
                        key={row.tripId}
                        onClick={() => navigate(`/trips/${row.tripId}`)}
                        className="hover:bg-[#f7f9fc] cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-[#001633] inline-flex items-center gap-1">
                            <span>{row.route}</span>
                            <ArrowUpRight className="w-3 h-3 text-[#3e608b]" />
                          </div>
                          <div className="text-[11px] text-[#44474e] font-mono tabular-nums">
                            {row.loadCode} · {row.vehicleRegNo} · {row.distanceKm} km
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          <div className="font-bold text-[#001633]">
                            {formatINR(row.agreedPaise)}
                          </div>
                          <div className="text-[11px] text-[#44474e]">
                            {row.perKmPaise > 0 ? `${formatINR(row.perKmPaise)}/km` : `${row.weightMt} MT`}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-[11px] text-[#44474e]">
                          <div>
                            {row.avgSpeedKmph !== null ? `${row.avgSpeedKmph} km/h` : 'GPS ready'}
                          </div>
                          <div>
                            {row.transitHours !== null ? `${row.transitHours}h transit` : 'En route'}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <StatusBadge status={row.status} />
                          {row.onTime !== null && (
                            <div
                              className={`text-[10px] font-semibold mt-0.5 ${
                                row.onTime ? 'text-[#218653]' : 'text-[#b55f06]'
                              }`}
                            >
                              {row.onTime ? 'On-time SLA' : 'Delayed SLA'}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Rows */}
              <div className="sm:hidden divide-y divide-[#e0e3e6]">
                {data.recentTrips.slice(0, 4).map((row) => (
                  <button
                    key={row.tripId}
                    type="button"
                    onClick={() => navigate(`/trips/${row.tripId}`)}
                    className="w-full p-3.5 text-left hover:bg-[#f7f9fc] space-y-1 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#001633]">{row.route}</span>
                      <StatusBadge status={row.status} />
                    </div>
                    <div className="text-[11px] text-[#44474e] tabular-nums flex items-center justify-between">
                      <span>
                        {row.loadCode} · {row.distanceKm} km
                      </span>
                      <strong className="text-[#001633]">
                        {formatINR(row.agreedPaise)} ({formatINR(row.perKmPaise)}/km)
                      </strong>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
