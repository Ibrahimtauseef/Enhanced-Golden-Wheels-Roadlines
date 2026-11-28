import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, BellRing, Calendar, Check, Download, Filter, Gavel, MapPin, Radio, RotateCcw, X } from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { CitySelect } from '../components/CitySelect';
import { PlaceBidModal } from '../components/FreightBidPanel';
import { PaginationBar } from '../components/PaginationBar';
import { RatingStars } from '../components/RatingStars';
import { SkeletonBlock } from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import {
  BODY_FAMILY_FILTER_OPTIONS,
  FUNCTIONALITY_OPTIONS,
  RecommendedTrucksInline,
  TRUCK_LENGTH_OPTIONS,
  TransporterLoadFinder,
  type IntelligentLoadSearchCriteria,
} from '../components/TransporterLoadFinder';
import { ROUTE_PREFS_UPDATED_EVENT, emitRoutePrefsUpdated } from '../components/TransporterRouteAlertBar';
import { VehicleCategorySelect } from '../components/VehicleCategorySelect';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';
import { exportToCsv } from '../lib/csv';
import { useRouter } from '../lib/router';
import {
  formatDateIN,
  formatINR,
  type Load,
  type RoutePreference,
  type SavedFrequentRoute,
  type TransporterLoadSearchItem,
  type TransporterLoadSearchResponse,
} from '../types';

function toInputDate(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function readParam(name: string, fallback = ''): string {
  try {
    return new URLSearchParams(window.location.search).get(name) || fallback;
  } catch {
    return fallback;
  }
}

export function LoadBoardPage() {
  const { navigate } = useRouter();
  const { user } = useAuth();
  const { pushToast } = useToast();
  const { t } = useI18n();

  const [items, setItems] = useState<TransporterLoadSearchItem[]>([]);
  const [fallbackUsed, setFallbackUsed] = useState(false);
  const [overweightExcludedCount, setOverweightExcludedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [originFilter, setOriginFilter] = useState(() => readParam('origin', ''));
  const [destFilter, setDestFilter] = useState(() => readParam('dest', ''));
  const [vehicleTypeFilter, setVehicleTypeFilter] = useState(() =>
    readParam('vehicleType', 'all')
  );
  const [netWeightMt, setNetWeightMt] = useState(() => Number(readParam('netWeightMt', '0')) || 0);
  const [functionalityFilter, setFunctionalityFilter] = useState(() =>
    readParam('functionality', 'any')
  );
  const [truckLengthFilter, setTruckLengthFilter] = useState(() =>
    readParam('truckLength', '')
  );
  const [includeReturnFilter, setIncludeReturnFilter] = useState(true);
  const [materialFilter, setMaterialFilter] = useState(() => readParam('material', ''));
  const [minWeight, setMinWeight] = useState(0);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sort, setSort] = useState<'best_match' | 'newest' | 'highest' | 'closest'>('best_match');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [newLoadFlag, setNewLoadFlag] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [savedRoutes, setSavedRoutes] = useState<SavedFrequentRoute[]>([]);
  const [togglingRouteAlert, setTogglingRouteAlert] = useState(false);
  const [suggestionsRefreshSignal, setSuggestionsRefreshSignal] = useState(0);

  const [bidLoad, setBidLoad] = useState<Load | null>(null);

  useEffect(() => {
    if (!user || user.role !== 'TRANSPORTER') return;
    let active = true;
    api<RoutePreference>('/transporter/route-preferences')
      .then((pref) => {
        if (active) setSavedRoutes(pref.savedRoutes ?? []);
      })
      .catch(() => {});
    const onUpdated = (evt: Event) => {
      const custom = evt as CustomEvent<RoutePreference | undefined>;
      if (custom.detail?.savedRoutes) {
        setSavedRoutes(custom.detail.savedRoutes);
      }
    };
    window.addEventListener(ROUTE_PREFS_UPDATED_EVENT, onUpdated);
    return () => {
      active = false;
      window.removeEventListener(ROUTE_PREFS_UPDATED_EVENT, onUpdated);
    };
  }, [user]);

  const dateRangeInvalid = Boolean(dateFrom && dateTo && dateFrom > dateTo);

  const fetchLoads = useCallback(async () => {
    if (dateRangeInvalid) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        originCity: originFilter,
        destCity: destFilter,
        vehicleType: vehicleTypeFilter,
        material: materialFilter,
        minWeight: String(minWeight || 0),
        includeReturn: String(includeReturnFilter),
        sort,
      });
      if (netWeightMt > 0) qs.set('netWeightMt', String(netWeightMt));
      if (functionalityFilter && functionalityFilter !== 'any') {
        qs.set('functionality', functionalityFilter);
      }
      if (truckLengthFilter) qs.set('truckLength', truckLengthFilter);
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      const data = await api<TransporterLoadSearchResponse>(
        `/transporter/find-loads?${qs.toString()}`
      );
      setItems(data.items);
      setFallbackUsed(Boolean(data.fallbackUsed));
      setOverweightExcludedCount(Number(data.overweightExcludedCount || 0));
      setPage(1);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [
    originFilter,
    destFilter,
    vehicleTypeFilter,
    netWeightMt,
    functionalityFilter,
    truckLengthFilter,
    includeReturnFilter,
    materialFilter,
    minWeight,
    dateFrom,
    dateTo,
    sort,
    dateRangeInvalid,
    pushToast,
  ]);

  useEffect(() => {
    void fetchLoads();
  }, [fetchLoads]);

  useEffect(() => {
    const es = new EventSource('/api/events');
    es.addEventListener('load:new', () => {
      setNewLoadFlag(true);
      setSuggestionsRefreshSignal((n) => n + 1);
      void fetchLoads();
    });
    es.addEventListener('bid:new', () => {
      setSuggestionsRefreshSignal((n) => n + 1);
      void fetchLoads();
    });
    es.addEventListener('load:engaged', () => {
      setSuggestionsRefreshSignal((n) => n + 1);
      void fetchLoads();
    });
    es.addEventListener('booking:updated', () => {
      setSuggestionsRefreshSignal((n) => n + 1);
      void fetchLoads();
    });
    return () => es.close();
  }, [fetchLoads]);

  const loads = useMemo(() => items.map((i) => i.load), [items]);

  const pagedItems = useMemo(() => {
    const start = (page - 1) * pageSize;
    return items.slice(start, start + pageSize);
  }, [items, page, pageSize]);

  const resetFilters = () => {
    setOriginFilter('');
    setDestFilter('');
    setVehicleTypeFilter('all');
    setNetWeightMt(0);
    setFunctionalityFilter('any');
    setTruckLengthFilter('');
    setIncludeReturnFilter(true);
    setMaterialFilter('');
    setMinWeight(0);
    setDateFrom('');
    setDateTo('');
    setSort('best_match');
    setPage(1);
  };

  const handleApplyIntelligentCriteria = (c: IntelligentLoadSearchCriteria) => {
    setOriginFilter(c.originCity);
    setDestFilter(c.destCity);
    setVehicleTypeFilter(c.vehicleType);
    setNetWeightMt(c.netWeightMt);
    setFunctionalityFilter(c.functionality);
    setTruckLengthFilter(c.truckLength);
    setMaterialFilter(c.material);
    setIncludeReturnFilter(c.includeReturn);
    setSort('best_match');
    setPage(1);
  };

  const swapCities = () => {
    setOriginFilter(destFilter);
    setDestFilter(originFilter);
    setPage(1);
  };

  const applyDatePreset = (preset: 'today' | '3days' | '7days' | 'all') => {
    setPage(1);
    if (preset === 'all') {
      setDateFrom('');
      setDateTo('');
      return;
    }
    setDateFrom(toInputDate(0));
    if (preset === 'today') setDateTo(toInputDate(0));
    if (preset === '3days') setDateTo(toInputDate(3));
    if (preset === '7days') setDateTo(toInputDate(7));
  };

  const activeFilterCount = [
    Boolean(originFilter),
    Boolean(destFilter),
    vehicleTypeFilter !== 'all',
    netWeightMt > 0,
    functionalityFilter !== 'any',
    Boolean(truckLengthFilter),
    Boolean(materialFilter.trim()),
    minWeight > 0,
    Boolean(dateFrom),
    Boolean(dateTo),
  ].filter(Boolean).length;

  const openBidModal = (load: Load) => {
    setBidLoad(load);
  };

  const renderFilterFields = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between pb-2 border-b border-[#e0e3e6]">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
          <Filter className="w-3.5 h-3.5" />
          <span>Filters {activeFilterCount > 0 ? `(${activeFilterCount})` : ''}</span>
        </span>
        {activeFilterCount > 0 && (
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#3e608b] hover:underline cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {/* Origin & Destination with Swap */}
      <div className="space-y-3">
        <CitySelect
          id="board-origin-filter"
          label="Source City"
          value={originFilter}
          onChange={setOriginFilter}
          allowAll
          allowCustom
          allLabel="All Sources"
          compact
        />

        <div className="flex justify-end -my-1">
          <button
            type="button"
            onClick={swapCities}
            disabled={!originFilter && !destFilter}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#3e608b] hover:text-[#001633] disabled:opacity-40 cursor-pointer"
          >
            <ArrowUpDown className="w-3 h-3" />
            <span>Swap Source / Destination</span>
          </button>
        </div>

        <CitySelect
          id="board-dest-filter"
          label="Destination City"
          value={destFilter}
          onChange={setDestFilter}
          allowAll
          allowCustom
          allLabel="All Destinations"
          compact
        />
      </div>

      {/* Material Search */}
      <div>
        <label
          htmlFor="board-material-filter"
          className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1"
        >
          Material / Cargo
        </label>
        <input
          id="board-material-filter"
          type="text"
          value={materialFilter}
          onChange={(e) => setMaterialFilter(e.target.value)}
          placeholder="e.g. Steel, Cement, FMCG, Agro"
          className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] bg-white text-sm text-[#191c1e] focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
        />
      </div>

      {/* Body Family Quick Filter */}
      <div>
        <label
          htmlFor="board-body-family-filter"
          className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1"
        >
          Truck Body Category
        </label>
        <select
          id="board-body-family-filter"
          value={BODY_FAMILY_FILTER_OPTIONS.some((o) => o.value === vehicleTypeFilter) ? vehicleTypeFilter : 'all'}
          onChange={(e) => setVehicleTypeFilter(e.target.value)}
          className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] bg-white text-sm text-[#191c1e] focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
        >
          {BODY_FAMILY_FILTER_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {/* Exact Vehicle Type */}
      <VehicleCategorySelect
        id="board-vehicle-filter"
        label="Exact Vehicle Size / Passing"
        value={BODY_FAMILY_FILTER_OPTIONS.some((o) => o.value === vehicleTypeFilter) ? 'all' : vehicleTypeFilter}
        onChange={setVehicleTypeFilter}
        allowAll
        allLabel="Any Exact Size"
        compact
      />

      {/* Loading Date Range */}
      <div className="pt-2 border-t border-[#e0e3e6] space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
            <Calendar className="w-3.5 h-3.5" />
            <span>Loading Date Range</span>
          </span>
          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => applyDatePreset('all')}
              className="text-[11px] text-[#3e608b] hover:underline cursor-pointer"
            >
              Clear dates
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {[
            { id: 'today', label: 'Today' },
            { id: '3days', label: 'Next 3d' },
            { id: '7days', label: 'Next 7d' },
          ].map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => applyDatePreset(preset.id as 'today' | '3days' | '7days')}
              className="py-1.5 px-2 rounded border border-[#c4c6cf] bg-[#f7f9fc] hover:border-[#001633] text-[11px] font-semibold text-[#191c1e] cursor-pointer whitespace-nowrap"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#44474e] mb-1">From Date</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] text-sm bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#44474e] mb-1">To Date</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className={`w-full h-10 px-2.5 rounded border text-sm bg-white tabular-nums focus:outline-none focus:ring-2 ${
              dateRangeInvalid
                ? 'border-[#ba1a1a] focus:ring-[#ba1a1a]'
                : 'border-[#c4c6cf] focus:ring-[#3e608b]'
            }`}
          />
        </div>

        {dateRangeInvalid && (
          <p className="text-xs text-[#ba1a1a]">
            From Date cannot be later than To Date.
          </p>
        )}
      </div>

      {/* Minimum Payload */}
      <div className="pt-2 border-t border-[#e0e3e6]">
        <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
          Minimum Payload (MT)
        </label>
        <input
          type="number"
          min={0}
          max={40}
          value={minWeight}
          onChange={(e) => setMinWeight(Number(e.target.value) || 0)}
          className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm tabular-nums"
        />
      </div>
    </div>
  );

  const handleExportCsv = () => {
    if (loads.length === 0) {
      pushToast('No loads to export.', 'info');
      return;
    }
    exportToCsv(
      'spot-load-board.csv',
      [
        'Load Code',
        'Origin',
        'Destination',
        'Distance (km)',
        'Material',
        'Weight (MT)',
        'Vehicle Type',
        'Target Budget (INR)',
        'Loading Date',
        'Status',
        'Consignor',
      ],
      loads.map((l) => [
        l.code,
        l.originCity,
        l.destCity,
        l.distanceKm,
        l.material,
        l.weightMt,
        l.vehicleType,
        (l.budgetPaise / 100).toFixed(2),
        formatDateIN(l.loadingAt),
        l.status,
        l.consignorName,
      ])
    );
    pushToast(`Exported ${loads.length} spot load(s) to CSV.`, 'success');
  };

  return (
    <DashboardShell
      title={t('loadBoard.title')}
      subtitle={t('loadBoard.subtitle')}
      actions={
        <div className="flex items-center gap-2 flex-wrap">
          {newLoadFlag && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#218653] bg-[#e6f4ec] border border-[#a7dec0] px-2.5 py-1.5 rounded">
              <Radio className="w-3.5 h-3.5" />
              <span>Board Updated Live</span>
            </span>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#3e608b]" />
            <span>Export to CSV</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileFiltersOpen(true)}
            className="lg:hidden inline-flex items-center gap-1.5 h-9 px-3 rounded border border-[#c4c6cf] bg-white text-xs font-semibold text-[#001633] cursor-pointer"
          >
            <Filter className="w-3.5 h-3.5" />
            <span>Filters {activeFilterCount > 0 ? `(${activeFilterCount})` : ''}</span>
          </button>
          <select
            value={sort}
            onChange={(e) =>
              setSort(e.target.value as 'best_match' | 'newest' | 'highest' | 'closest')
            }
            aria-label="Sort loads"
            className="h-9 px-3 rounded border border-[#c4c6cf] bg-white text-xs font-semibold text-[#001633]"
          >
            <option value="best_match">Sort: Best Route &amp; Fleet Match</option>
            <option value="newest">Sort: Newest</option>
            <option value="highest">Sort: Highest Budget</option>
            <option value="closest">Sort: Shortest Distance</option>
          </select>
        </div>
      }
    >
      <TransporterLoadFinder
        showInlineResults={false}
        showSuggestedForYou={true}
        refreshSignal={suggestionsRefreshSignal}
        onBidLoad={openBidModal}
        initialCriteria={{
          originCity: originFilter,
          destCity: destFilter,
          vehicleType: vehicleTypeFilter,
          netWeightMt,
          functionality: functionalityFilter,
          truckLength: truckLengthFilter,
          material: materialFilter,
          includeReturn: includeReturnFilter,
        }}
        onApplyCriteria={handleApplyIntelligentCriteria}
        onResetAll={resetFilters}
        externalSearching={loading}
        externalResultSummary={{
          totalCount: loads.length,
          fallbackUsed,
          overweightExcludedCount,
        }}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Desktop Left Filter Panel */}
        <aside className="hidden lg:block lg:col-span-3 bg-white border border-[#e0e3e6] rounded-lg p-5">
          {renderFilterFields()}
        </aside>

        {/* Main Load Cards */}
        <div className="lg:col-span-9 space-y-4">
          {/* Active Filter Summary Strip */}
          <div className="bg-white border border-[#e0e3e6] rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="text-[#44474e] tabular-nums">
              Showing <strong className="text-[#001633]">{loads.length}</strong> open load(s)
              {fallbackUsed && ' (showing nearby corridor alternatives)'}
              {activeFilterCount > 0 && (
                <span>
                  {' '}
                  · Active:{' '}
                  {[
                    originFilter && `From ${originFilter}`,
                    destFilter && `To ${destFilter}`,
                    vehicleTypeFilter !== 'all' && vehicleTypeFilter,
                    netWeightMt > 0 && `Max ${netWeightMt} MT`,
                    functionalityFilter !== 'any' &&
                      (FUNCTIONALITY_OPTIONS.find((f) => f.value === functionalityFilter)?.label.split('(')[0].trim() ||
                        functionalityFilter),
                    truckLengthFilter &&
                      (TRUCK_LENGTH_OPTIONS.find((tOpt) => tOpt.value === truckLengthFilter)?.label.split('(')[0].trim() ||
                        truckLengthFilter),
                    materialFilter.trim() && `Material: ${materialFilter.trim()}`,
                    (dateFrom || dateTo) &&
                      `${dateFrom || 'Any'} to ${dateTo || 'Any'}`,
                    minWeight > 0 && `≥ ${minWeight} MT`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {user?.role === 'TRANSPORTER' &&
                originFilter.trim() &&
                destFilter.trim() &&
                originFilter.trim().toLowerCase() !== destFilter.trim().toLowerCase() && (() => {
                  const existingMatch = savedRoutes.find(
                    (r) =>
                      r.originCity.trim().toLowerCase() === originFilter.trim().toLowerCase() &&
                      r.destCity.trim().toLowerCase() === destFilter.trim().toLowerCase()
                  );
                  const isAlertActive = Boolean(existingMatch?.alertsEnabled);
                  const toggleAlert = async () => {
                    setTogglingRouteAlert(true);
                    try {
                      if (existingMatch && isAlertActive) {
                        const updated = await api<RoutePreference>(
                          `/transporter/saved-routes/${existingMatch.id}`,
                          { method: 'DELETE' }
                        );
                        setSavedRoutes(updated.savedRoutes ?? []);
                        emitRoutePrefsUpdated(updated);
                        pushToast(
                          `Removed alert for ${originFilter.trim()} → ${destFilter.trim()}.`,
                          'info'
                        );
                      } else {
                        const res = await api<{ pref: RoutePreference; route: SavedFrequentRoute }>(
                          '/transporter/saved-routes',
                          {
                            method: 'POST',
                            body: JSON.stringify({
                              originCity: originFilter.trim(),
                              destCity: destFilter.trim(),
                              alertsEnabled: true,
                              pushEnabled: true,
                              includeReturnRoute: true,
                              vehicleTypes: vehicleTypeFilter !== 'all' ? [vehicleTypeFilter] : [],
                              minWeightMt: minWeight > 0 ? minWeight : undefined,
                            }),
                          }
                        );
                        setSavedRoutes(res.pref.savedRoutes ?? []);
                        emitRoutePrefsUpdated(res.pref);
                        if (
                          typeof window !== 'undefined' &&
                          'Notification' in window &&
                          Notification.permission === 'default'
                        ) {
                          void Notification.requestPermission().catch(() => {});
                        }
                        pushToast(
                          `Alerts enabled for ${originFilter.trim()} → ${destFilter.trim()}.`,
                          'success'
                        );
                      }
                    } catch (err) {
                      pushToast((err as Error).message, 'error');
                    } finally {
                      setTogglingRouteAlert(false);
                    }
                  };
                  return (
                    <button
                      type="button"
                      disabled={togglingRouteAlert}
                      onClick={() => void toggleAlert()}
                      className={`h-8 px-3 rounded border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                        isAlertActive
                          ? 'bg-[#e6f4ec] border-[#218653]/40 text-[#218653]'
                          : 'bg-[#f7f9fc] border-[#c4c6cf] hover:border-[#001633] text-[#001633]'
                      }`}
                    >
                      {isAlertActive ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <BellRing className="w-3.5 h-3.5 text-[#da7912]" />
                      )}
                      <span>
                        {isAlertActive ? 'Route Alert Saved' : 'Alert Me on This Route'}
                      </span>
                    </button>
                  );
                })()}
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="text-xs font-semibold text-[#3e608b] hover:underline cursor-pointer whitespace-nowrap"
                >
                  Clear All Filters
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <div className="space-y-4" aria-busy="true" aria-label="Loading spot loads">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center gap-2.5">
                        <SkeletonBlock className="h-3.5 w-24" />
                        <SkeletonBlock className="h-5 w-20 rounded-md" />
                      </div>
                      <SkeletonBlock className="h-6 w-64" />
                      <SkeletonBlock className="h-3.5 w-48" />
                    </div>
                    <div className="space-y-1.5 text-right">
                      <SkeletonBlock className="h-3 w-24 ml-auto" />
                      <SkeletonBlock className="h-7 w-28 ml-auto" />
                      <SkeletonBlock className="h-3 w-20 ml-auto" />
                    </div>
                  </div>
                  <div className="pt-3 border-t border-[#e0e3e6] flex flex-wrap items-center justify-between gap-3">
                    <SkeletonBlock className="h-4 w-56" />
                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      <SkeletonBlock className="h-9 w-32 rounded-lg" />
                      <SkeletonBlock className="h-9 w-28 rounded-lg" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : loads.length === 0 ? (
            <div className="bg-white border border-[#e0e3e6] rounded-lg p-10 text-center space-y-3">
              <p className="text-sm text-[#44474e]">
                No open loads match your selected origin, destination, vehicle type, or date range.
              </p>
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-4 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
                >
                  Clear Filters
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {pagedItems.map((item) => {
                const { load } = item;
                return (
                <div
                  key={load.id}
                  className="bg-white border border-[#e0e3e6] rounded-lg p-5 hover:border-[#3e608b] transition-colors"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[#3e608b]">
                          {load.code}
                        </span>
                        <StatusBadge status={load.status} />
                        <span className="text-xs font-semibold text-[#218653] tabular-nums">
                          {item.matchScore}% Match
                        </span>
                        {typeof item.payloadUtilizationPct === 'number' && (
                          <span className="text-xs font-semibold text-[#3e608b] tabular-nums">
                            · {item.payloadUtilizationPct}% capacity fit
                          </span>
                        )}
                        {item.matchReasons[0] && (
                          <span className="text-xs text-[#44474e]">
                            · {item.matchReasons.slice(0, 2).join(' · ')}
                          </span>
                        )}
                      </div>
                      <h2 className="font-display text-lg font-bold text-[#001633] flex items-center gap-2">
                        <MapPin className="w-4 h-4 text-[#3e608b] shrink-0" />
                        <span>
                          {load.originCity} → {load.destCity}
                        </span>
                        <span className="text-sm font-normal text-[#44474e] tabular-nums">
                          ({load.distanceKm} km)
                        </span>
                      </h2>
                      <div className="text-xs text-[#44474e] flex flex-wrap items-center gap-2">
                        <span>{load.consignorName}</span>
                        <RatingStars rating={4.8} size="xs" />
                        <span>· Loading {formatDateIN(load.loadingAt)}</span>
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                        Target Budget
                      </div>
                      <div className="font-display text-xl font-bold text-[#001633] tabular-nums">
                        {formatINR(load.budgetPaise)}
                      </div>
                      <div className="text-xs text-[#44474e] tabular-nums">
                        {load.bidCount ?? 0} bid(s) placed
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-[#e0e3e6] flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs sm:text-sm text-[#191c1e] flex flex-wrap items-center gap-2">
                      <span className="font-medium">{load.material}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums font-semibold">{load.weightMt} MT</span>
                      <span aria-hidden="true">·</span>
                      <span>{load.vehicleType}</span>
                    </div>

                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      <button
                        type="button"
                        onClick={() => navigate(`/loads/${load.id}/negotiate`)}
                        className="flex-1 sm:flex-initial h-11 sm:h-9 px-3.5 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#001633] hover:bg-[#f2f4f7] cursor-pointer whitespace-nowrap"
                      >
                        Negotiation Room
                      </button>
                      <button
                        type="button"
                        onClick={() => openBidModal(load)}
                        className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 h-11 sm:h-9 px-4 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <Gavel className="w-3.5 h-3.5" />
                        <span>Place Bid</span>
                      </button>
                    </div>
                  </div>

                  <RecommendedTrucksInline
                    trucks={item.recommendedTrucks}
                    recommendedBodySummary={item.recommendedBodySummary}
                    originCity={load.originCity}
                  />
                </div>
                );
              })}

              <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
                <PaginationBar
                  totalItems={loads.length}
                  page={page}
                  pageSize={pageSize}
                  onPageChange={setPage}
                  onPageSizeChange={(next) => {
                    setPageSize(next);
                    setPage(1);
                  }}
                  itemLabel="spot loads"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Mobile Bottom Sheet Filter Drawer */}
      {mobileFiltersOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end bg-[#001633]/50"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileFiltersOpen(false);
          }}
        >
          <div className="bg-white rounded-t-2xl border-t border-[#e0e3e6] p-5 max-h-[85vh] overflow-y-auto space-y-4">
            <div className="flex justify-center -mt-1">
              <span className="w-10 h-1 rounded-full bg-[#c4c6cf]" aria-hidden="true" />
            </div>
            <div className="flex items-center justify-between">
              <span className="font-display text-base font-bold text-[#001633]">
                Filter Spot Loads
              </span>
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                className="p-1.5 text-[#44474e]"
                aria-label="Close filters"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderFilterFields()}
            <button
              type="button"
              onClick={() => setMobileFiltersOpen(false)}
              className="w-full h-11 rounded-lg bg-[#001633] text-white text-sm font-semibold"
            >
              Show {loads.length} Matching Load(s)
            </button>
          </div>
        </div>
      )}

      <PlaceBidModal
        load={bidLoad}
        open={Boolean(bidLoad)}
        onClose={() => setBidLoad(null)}
        onSubmitted={() => {
          setSuggestionsRefreshSignal((n) => n + 1);
          void fetchLoads();
        }}
      />
    </DashboardShell>
  );
}
