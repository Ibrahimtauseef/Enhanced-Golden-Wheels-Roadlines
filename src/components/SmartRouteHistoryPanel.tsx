import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Bell,
  CheckCircle2,
  Download,
  History,
  Navigation,
  RefreshCw,
  Search,
  TrendingUp,
} from 'lucide-react';
import { api } from '../lib/api';
import { exportToCsv } from '../lib/csv';
import { useRouter } from '../lib/router';
import {
  formatDateTimeIN,
  formatINR,
  type RoutePreference,
  type SavedFrequentRoute,
  type SmartRouteHistoryCorridor,
  type SmartRouteHistoryResponse,
} from '../types';
import { SkeletonBlock } from './Skeleton';
import { useToast } from './ToastContext';
import { ROUTE_PREFS_UPDATED_EVENT, emitRoutePrefsUpdated } from './TransporterRouteAlertBar';

interface SmartRouteHistoryPanelProps {
  vehicleId?: string;
  compact?: boolean;
  refreshSignal?: number | string;
}

export function SmartRouteHistoryPanel({
  vehicleId,
  compact = false,
  refreshSignal,
}: SmartRouteHistoryPanelProps) {
  const { navigate } = useRouter();
  const { pushToast } = useToast();

  const [data, setData] = useState<SmartRouteHistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [onlyWithBackhaul, setOnlyWithBackhaul] = useState(false);
  const [savingCorridor, setSavingCorridor] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'corridors' | 'runs'>('corridors');

  const fetchHistory = useCallback(async () => {
    setLoading(true);
    try {
      const qs = vehicleId ? `?vehicleId=${encodeURIComponent(vehicleId)}` : '';
      const res = await api<SmartRouteHistoryResponse>(`/transporter/route-history${qs}`);
      setData(res);
    } catch (err) {
      pushToast((err as Error).message || 'Could not load route history.', 'error');
    } finally {
      setLoading(false);
    }
  }, [vehicleId, pushToast]);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory, refreshSignal]);

  useEffect(() => {
    const onPrefsChanged = () => {
      void fetchHistory();
    };
    window.addEventListener(ROUTE_PREFS_UPDATED_EVENT, onPrefsChanged);
    return () => window.removeEventListener(ROUTE_PREFS_UPDATED_EVENT, onPrefsChanged);
  }, [fetchHistory]);

  const filteredCorridors = useMemo(() => {
    const list = data?.corridors ?? [];
    const q = query.trim().toLowerCase();
    return list.filter((c) => {
      if (onlyWithBackhaul && c.liveReturnLoadsCount === 0) return false;
      if (!q) return true;
      return (
        c.corridor.toLowerCase().includes(q) ||
        c.originCity.toLowerCase().includes(q) ||
        c.destCity.toLowerCase().includes(q) ||
        c.vehiclesUsed.some((v) => v.toLowerCase().includes(q))
      );
    });
  }, [data, query, onlyWithBackhaul]);

  const filteredRuns = useMemo(() => {
    const list = data?.recentRuns ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (r) =>
        r.corridor.toLowerCase().includes(q) ||
        r.vehicleRegNo.toLowerCase().includes(q) ||
        r.source.toLowerCase().includes(q)
    );
  }, [data, query]);

  const handleSaveAlert = async (c: SmartRouteHistoryCorridor) => {
    setSavingCorridor(c.corridor);
    try {
      const res = await api<{ pref: RoutePreference; route: SavedFrequentRoute }>(
        '/transporter/saved-routes',
        {
          method: 'POST',
          body: JSON.stringify({
            originCity: c.originCity,
            destCity: c.destCity,
            label: `${c.originCity} ↔ ${c.destCity}`,
            alertsEnabled: true,
            pushEnabled: true,
            includeReturnRoute: true,
          }),
        }
      );
      if (res?.pref) {
        emitRoutePrefsUpdated(res.pref);
      }
      setData((prev) =>
        prev
          ? {
              ...prev,
              corridors: prev.corridors.map((item) =>
                item.corridor === c.corridor ? { ...item, alertSaved: true } : item
              ),
            }
          : prev
      );
      pushToast(
        `Route alert enabled for ${c.originCity} → ${c.destCity} (incl. return backhauls).`,
        'success'
      );
    } catch (err) {
      pushToast((err as Error).message || 'Could not save route alert.', 'error');
    } finally {
      setSavingCorridor(null);
    }
  };

  const handleExportCsv = () => {
    if (filteredCorridors.length === 0) {
      pushToast('No route history corridors to export.', 'info');
      return;
    }
    exportToCsv(
      vehicleId ? `vehicle-${vehicleId}-route-history.csv` : 'transporter-smart-route-history.csv',
      [
        'Corridor',
        'Origin',
        'Destination',
        'Logged Runs',
        'Completed Trips',
        'Total Distance (km)',
        'Total Freight (INR)',
        'Avg Rate / km (INR)',
        'Avg Transit (hrs)',
        'Live Forward Loads',
        'Live Backhaul Loads',
        'Route Alert Saved',
        'Vehicles Used',
        'Last Seen',
      ],
      filteredCorridors.map((c) => [
        c.corridor,
        c.originCity,
        c.destCity,
        c.runsCount,
        c.completedTripsCount,
        c.totalDistanceKm,
        (c.totalFreightPaise / 100).toFixed(2),
        c.avgRatePerKmPaise > 0 ? (c.avgRatePerKmPaise / 100).toFixed(2) : '0.00',
        c.avgTransitHours ?? '',
        c.liveForwardLoadsCount,
        c.liveReturnLoadsCount,
        c.alertSaved ? 'Yes' : 'No',
        c.vehiclesUsed.join(' | '),
        c.lastSeenAt,
      ])
    );
    pushToast(`Exported ${filteredCorridors.length} corridor(s) to CSV.`, 'success');
  };

  if (loading && !data) {
    return (
      <div className={compact ? 'space-y-3' : 'p-5 space-y-4'}>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <SkeletonBlock className="h-20 w-full rounded-lg" />
          <SkeletonBlock className="h-20 w-full rounded-lg" />
          <SkeletonBlock className="h-20 w-full rounded-lg" />
          <SkeletonBlock className="h-20 w-full rounded-lg" />
        </div>
        <SkeletonBlock className="h-40 w-full rounded-lg" />
      </div>
    );
  }

  const summary = data?.summary;

  return (
    <div className={compact ? 'space-y-4' : 'p-5 space-y-5'}>
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#3e608b]" />
            <h3 className="font-display text-sm sm:text-base font-bold text-[#001633]">
              Smart Route History &amp; Backhaul Intelligence
            </h3>
          </div>
          <p className="text-xs text-[#44474e] mt-0.5">
            Corridor yield, GPS fleet runs, return-load demand, and 1-click alert setup.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchHistory()}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#3e608b] ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#3e608b]" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* 4-Card KPI Strip */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6]">
            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              Corridors Logged
            </div>
            <div className="font-display text-xl font-bold text-[#001633] tabular-nums mt-1">
              {summary.totalCorridors}
            </div>
            <div className="text-[11px] text-[#44474e] tabular-nums">
              {summary.savedAlertsCoveredCount} alert-covered
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6]">
            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              Total Runs
            </div>
            <div className="font-display text-xl font-bold text-[#001633] tabular-nums mt-1">
              {summary.totalLoggedRuns}
            </div>
            <div className="text-[11px] text-[#44474e]">GPS + delivered trips</div>
          </div>

          <div className="p-3.5 rounded-lg bg-[#e6f4ec]/50 border border-[#a7dec0]">
            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#218653]">
              Top Yield ₹/km
            </div>
            <div className="font-display text-xl font-bold text-[#001633] tabular-nums mt-1">
              {summary.topYieldRatePerKmPaise > 0
                ? `${formatINR(summary.topYieldRatePerKmPaise)}/km`
                : summary.avgCorridorRatePerKmPaise > 0
                ? `${formatINR(summary.avgCorridorRatePerKmPaise)}/km`
                : '—'}
            </div>
            <div className="text-[11px] text-[#218653] truncate">
              {summary.topYieldCorridor || 'Log trip to compute yield'}
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-[#fff3e6]/60 border border-[#ffb77d]">
            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#b55f06]">
              Live Backhauls
            </div>
            <div className="font-display text-xl font-bold text-[#001633] tabular-nums mt-1">
              {summary.backhaulOpportunityCount}
            </div>
            <div className="text-[11px] text-[#b55f06]">Return loads on past lanes</div>
          </div>
        </div>
      )}

      {/* Search, View Switcher & Backhaul Filter */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-[#74777f] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter corridor, city, or truck reg..."
              className="w-full h-9 pl-8 pr-3 rounded-lg border border-[#c4c6cf] bg-white text-xs text-[#001633]"
            />
          </div>

          {viewMode === 'corridors' && (
            <button
              type="button"
              onClick={() => setOnlyWithBackhaul((v) => !v)}
              className={`h-9 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                onlyWithBackhaul
                  ? 'bg-[#001633] text-white border-[#001633]'
                  : 'bg-white text-[#001633] border-[#c4c6cf] hover:bg-[#f2f4f7]'
              }`}
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>Has Return Load</span>
            </button>
          )}
        </div>

        <div className="inline-flex rounded-lg border border-[#c4c6cf] bg-[#f7f9fc] p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('corridors')}
            className={`h-8 px-3 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
              viewMode === 'corridors'
                ? 'bg-white text-[#001633] shadow-xs'
                : 'text-[#44474e] hover:text-[#001633]'
            }`}
          >
            Corridors ({filteredCorridors.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('runs')}
            className={`h-8 px-3 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
              viewMode === 'runs'
                ? 'bg-white text-[#001633] shadow-xs'
                : 'text-[#44474e] hover:text-[#001633]'
            }`}
          >
            Recent Runs ({filteredRuns.length})
          </button>
        </div>
      </div>

      {/* Corridors List */}
      {viewMode === 'corridors' ? (
        filteredCorridors.length === 0 ? (
          <div className="p-8 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] text-center space-y-2">
            <div className="text-sm font-semibold text-[#001633]">
              No matching corridor history found
            </div>
            <p className="text-xs text-[#44474e]">
              {onlyWithBackhaul
                ? 'No logged corridors currently have open return loads. Toggle "Has Return Load" to view all corridors.'
                : 'Sync GPS telemetry or complete trips to build corridor analytics and backhaul discovery.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#e0e3e6] border border-[#e0e3e6] rounded-lg bg-white overflow-hidden">
            {filteredCorridors.map((c) => (
              <div key={c.corridor} className="p-4 space-y-3 hover:bg-[#fcfdfe] transition-colors">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-display text-sm sm:text-base font-bold text-[#001633]">
                        {c.corridor}
                      </span>
                      <span className="text-xs font-semibold text-[#3e608b] tabular-nums">
                        · {c.runsCount} run{c.runsCount === 1 ? '' : 's'}
                      </span>
                      {c.completedTripsCount > 0 && (
                        <span className="text-xs text-[#218653] font-semibold tabular-nums">
                          · {c.completedTripsCount} delivered
                        </span>
                      )}
                      {c.alertSaved && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#218653]">
                          · <CheckCircle2 className="w-3 h-3" /> Alert Active
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#44474e] tabular-nums">
                      <span>
                        Trucks:{' '}
                        <strong className="font-mono text-[#001633]">
                          {c.vehiclesUsed.slice(0, 3).join(', ')}
                          {c.vehiclesUsed.length > 3 ? ` +${c.vehiclesUsed.length - 3}` : ''}
                        </strong>
                      </span>
                      {c.avgRatePerKmPaise > 0 && (
                        <span className="inline-flex items-center gap-1 text-[#001633] font-semibold">
                          <TrendingUp className="w-3 h-3 text-[#218653]" />
                          {formatINR(c.avgRatePerKmPaise)}/km
                        </span>
                      )}
                      {c.totalFreightPaise > 0 && (
                        <span>Total Freight: {formatINR(c.totalFreightPaise)}</span>
                      )}
                      {c.avgTransitHours !== null && <span>Avg SLA: {c.avgTransitHours} hrs</span>}
                    </div>

                    <div className="text-[11px] text-[#74777f] tabular-nums">
                      Last movement: {formatDateTimeIN(c.lastSeenAt)} · Sources:{' '}
                      {c.sources.map((s) => s.replace(/_/g, ' ')).join(', ')}
                    </div>
                  </div>

                  {/* Live Forward / Backhaul Demand Strip */}
                  <div className="flex flex-wrap sm:flex-col items-start sm:items-end gap-1.5 shrink-0 text-xs tabular-nums">
                    <div className="font-semibold text-[#001633]">
                      {c.liveForwardLoadsCount} live forward ·{' '}
                      <span
                        className={
                          c.liveReturnLoadsCount > 0 ? 'text-[#218653] font-bold' : 'text-[#74777f]'
                        }
                      >
                        {c.liveReturnLoadsCount} return backhaul
                      </span>
                    </div>
                    {c.topReturnLoad && (
                      <div className="text-[11px] text-[#44474e]">
                        Top Backhaul: <span className="font-mono">{c.topReturnLoad.code}</span> ·{' '}
                        {formatINR(c.topReturnLoad.budgetPaise)}
                      </div>
                    )}
                  </div>
                </div>

                {/* Action Row */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      navigate(
                        `/transporter/loads?origin=${encodeURIComponent(c.originCity)}&dest=${encodeURIComponent(c.destCity)}`
                      )
                    }
                    className="h-9 px-3 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>
                      Find Corridor Loads
                      {c.liveForwardLoadsCount > 0 ? ` (${c.liveForwardLoadsCount})` : ''}
                    </span>
                  </button>

                  {c.liveReturnLoadsCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        navigate(
                          `/transporter/loads?origin=${encodeURIComponent(c.destCity)}&dest=${encodeURIComponent(c.originCity)}`
                        )
                      }
                      className="h-9 px-3 rounded-lg border border-[#218653] bg-[#e6f4ec]/50 hover:bg-[#e6f4ec] text-[#218653] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      <span>Find Backhaul ({c.liveReturnLoadsCount})</span>
                    </button>
                  )}

                  {!c.alertSaved && (
                    <button
                      type="button"
                      disabled={savingCorridor === c.corridor}
                      onClick={() => void handleSaveAlert(c)}
                      className="h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      <Bell className="w-3.5 h-3.5 text-[#3e608b]" />
                      <span>
                        {savingCorridor === c.corridor ? 'Saving Alert...' : 'Save Route Alert'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : filteredRuns.length === 0 ? (
        <div className="p-8 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] text-center text-xs text-[#44474e]">
          No recent fleet movements match the filter.
        </div>
      ) : (
        <div className="divide-y divide-[#e0e3e6] border border-[#e0e3e6] rounded-lg bg-white overflow-hidden">
          {filteredRuns.map((run) => (
            <div
              key={run.id}
              className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-[#fcfdfe]"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-[#001633]">{run.vehicleRegNo}</span>
                  <span className="text-[#74777f]" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-semibold text-[#001633]">{run.corridor}</span>
                  <span className="text-[11px] text-[#3e608b]">
                    · {run.source.replace(/_/g, ' ')}
                  </span>
                </div>
                <div className="text-[11px] text-[#44474e] tabular-nums">
                  {run.runsCount} run{run.runsCount === 1 ? '' : 's'} ·{' '}
                  {run.freightPaise ? `${formatINR(run.freightPaise)} · ` : ''}
                  {formatDateTimeIN(run.lastSeenAt)}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {run.tripId ? (
                  <button
                    type="button"
                    onClick={() => navigate(`/trips/${run.tripId}`)}
                    className="h-9 px-3 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    <span>Open Trip</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      navigate(
                        `/transporter/loads?origin=${encodeURIComponent(run.originCity)}&dest=${encodeURIComponent(run.destCity)}`
                      )
                    }
                    className="h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Search className="w-3.5 h-3.5 text-[#3e608b]" />
                    <span>Lane Loads</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
