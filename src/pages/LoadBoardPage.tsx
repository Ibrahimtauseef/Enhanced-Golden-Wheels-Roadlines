import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, BellRing, Bookmark, Calendar, Check, Download, Filter, Gavel, MapPin, Radio, RotateCcw, Sparkles, Trash2, X } from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { CitySelect } from '../components/CitySelect';
import { PlaceBidModal } from '../components/FreightBidPanel';
import { PaginationBar } from '../components/PaginationBar';
import {
  PartnerTruckBidModal,
  truckToPartnerTarget,
  type PartnerTruckTarget,
} from '../components/PartnerTruckBidModal';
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
  WHEELS_OPTIONS,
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
  type LoadRecommendedTruck,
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
  const [wheelsFilter, setWheelsFilter] = useState(() => readParam('wheels', ''));
  const [includeReturnFilter, setIncludeReturnFilter] = useState(true);
  const [materialFilter, setMaterialFilter] = useState(() => readParam('material', ''));
  const [minWeight, setMinWeight] = useState(0);
  const [maxWeightMt, setMaxWeightMt] = useState(0);
  const [minBudgetRupees, setMinBudgetRupees] = useState('');
  const [maxBudgetRupees, setMaxBudgetRupees] = useState('');
  const [distanceBand, setDistanceBand] = useState<'all' | 'short' | 'regional' | 'long'>('all');
  const [maxDistanceKm, setMaxDistanceKm] = useState('');
  const [bidFilter, setBidFilter] = useState<'all' | 'unbid' | 'bidded'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sort, setSort] = useState<
    'best_match' | 'newest' | 'highest' | 'lowest' | 'highest_per_km' | 'soonest_loading' | 'closest'
  >('best_match');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [newLoadFlag, setNewLoadFlag] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [savedRoutes, setSavedRoutes] = useState<SavedFrequentRoute[]>([]);
  const [togglingRouteAlert, setTogglingRouteAlert] = useState(false);
  const [suggestionsRefreshSignal, setSuggestionsRefreshSignal] = useState(0);
  const [matchedTrucksSummary, setMatchedTrucksSummary] =
    useState<TransporterLoadSearchResponse['matchedTrucksSummary'] | null>(null);

  const [bidLoad, setBidLoad] = useState<Load | null>(null);
  const [bidDefaultVehicleId, setBidDefaultVehicleId] = useState<string | undefined>(undefined);
  const [partnerBidTarget, setPartnerBidTarget] = useState<{
    truck: PartnerTruckTarget;
    load?: Load | null;
  } | null>(null);

  interface SavedFilterPreset {
    id: string;
    name: string;
    originFilter: string;
    destFilter: string;
    vehicleTypeFilter: string;
    wheelsFilter: string;
    minWeight: number;
    maxWeightMt: number;
    minBudgetRupees: string;
    maxBudgetRupees: string;
    distanceBand: 'all' | 'short' | 'regional' | 'long';
    maxDistanceKm: string;
    bidFilter: 'all' | 'unbid' | 'bidded';
    sort: 'best_match' | 'newest' | 'highest' | 'lowest' | 'highest_per_km' | 'soonest_loading' | 'closest';
  }
  const presetStorageKey = `gwr_load_filter_presets_${user?.companyId || 'default'}`;
  const [savedPresets, setSavedPresets] = useState<SavedFilterPreset[]>(() => {
    try {
      const raw = window.localStorage.getItem(`gwr_load_filter_presets_${user?.companyId || 'default'}`);
      return raw ? (JSON.parse(raw) as SavedFilterPreset[]) : [];
    } catch {
      return [];
    }
  });
  const [savingPresetOpen, setSavingPresetOpen] = useState(false);
  const [presetNameInput, setPresetNameInput] = useState('');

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
      if (maxWeightMt > 0) qs.set('maxWeightMt', String(maxWeightMt));
      if (functionalityFilter && functionalityFilter !== 'any') {
        qs.set('functionality', functionalityFilter);
      }
      if (truckLengthFilter) qs.set('truckLength', truckLengthFilter);
      if (wheelsFilter) qs.set('wheels', wheelsFilter);
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      const minBudgetNum = Number(minBudgetRupees || 0);
      const maxBudgetNum = Number(maxBudgetRupees || 0);
      if (minBudgetNum > 0) qs.set('minBudgetPaise', String(Math.round(minBudgetNum * 100)));
      if (maxBudgetNum > 0) qs.set('maxBudgetPaise', String(Math.round(maxBudgetNum * 100)));
      const bandMinDist =
        distanceBand === 'regional' ? 300 : distanceBand === 'long' ? 801 : 0;
      const bandMaxDist =
        distanceBand === 'short' ? 299 : distanceBand === 'regional' ? 800 : 0;
      const customMaxDist = Number(maxDistanceKm || 0);
      const effectiveMaxDist =
        customMaxDist > 0
          ? bandMaxDist > 0
            ? Math.min(customMaxDist, bandMaxDist)
            : customMaxDist
          : bandMaxDist;
      if (bandMinDist > 0) qs.set('minDistanceKm', String(bandMinDist));
      if (effectiveMaxDist > 0) qs.set('maxDistanceKm', String(effectiveMaxDist));
      if (bidFilter !== 'all') qs.set('bidFilter', bidFilter);

      const data = await api<TransporterLoadSearchResponse>(
        `/transporter/find-loads?${qs.toString()}`
      );
      setItems(data.items);
      setFallbackUsed(Boolean(data.fallbackUsed));
      setOverweightExcludedCount(Number(data.overweightExcludedCount || 0));
      setMatchedTrucksSummary(data.matchedTrucksSummary ?? null);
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
    wheelsFilter,
    includeReturnFilter,
    materialFilter,
    minWeight,
    maxWeightMt,
    minBudgetRupees,
    maxBudgetRupees,
    distanceBand,
    maxDistanceKm,
    bidFilter,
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
    es.addEventListener('truck-bid:new', () => {
      void fetchLoads();
    });
    es.addEventListener('truck-bid:accepted', () => {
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
    setWheelsFilter('');
    setIncludeReturnFilter(true);
    setMaterialFilter('');
    setMinWeight(0);
    setMaxWeightMt(0);
    setMinBudgetRupees('');
    setMaxBudgetRupees('');
    setDistanceBand('all');
    setMaxDistanceKm('');
    setBidFilter('all');
    setDateFrom('');
    setDateTo('');
    setSort('best_match');
    setPage(1);
  };

  const scrollToLoadResults = useCallback(() => {
    requestAnimationFrame(() => {
      document.getElementById('load-board-results')?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    });
  }, []);

  const handleApplyIntelligentCriteria = (c: IntelligentLoadSearchCriteria) => {
    setOriginFilter(c.originCity);
    setDestFilter(c.destCity);
    setVehicleTypeFilter(c.vehicleType);
    setNetWeightMt(c.netWeightMt);
    setFunctionalityFilter(c.functionality);
    setTruckLengthFilter(c.truckLength);
    setWheelsFilter(c.wheels || '');
    setMaterialFilter(c.material);
    setIncludeReturnFilter(c.includeReturn);
    setSort('best_match');
    setPage(1);
    scrollToLoadResults();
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
    Boolean(wheelsFilter),
    Boolean(materialFilter.trim()),
    minWeight > 0,
    maxWeightMt > 0,
    Number(minBudgetRupees || 0) > 0,
    Number(maxBudgetRupees || 0) > 0,
    distanceBand !== 'all',
    Number(maxDistanceKm || 0) > 0,
    bidFilter !== 'all',
    Boolean(dateFrom),
    Boolean(dateTo),
  ].filter(Boolean).length;

  const activeFilterChips: Array<{ id: string; label: string; clear: () => void }> = [];
  if (originFilter) activeFilterChips.push({ id: 'origin', label: `From: ${originFilter}`, clear: () => setOriginFilter('') });
  if (destFilter) activeFilterChips.push({ id: 'dest', label: `To: ${destFilter}`, clear: () => setDestFilter('') });
  if (vehicleTypeFilter !== 'all') activeFilterChips.push({ id: 'veh', label: `Body: ${vehicleTypeFilter}`, clear: () => setVehicleTypeFilter('all') });
  if (wheelsFilter) activeFilterChips.push({ id: 'wheels', label: `Axle: ${wheelsFilter}`, clear: () => setWheelsFilter('') });
  if (netWeightMt > 0) activeFilterChips.push({ id: 'netWt', label: `Truck Cap ≤ ${netWeightMt} MT`, clear: () => setNetWeightMt(0) });
  if (minWeight > 0 || maxWeightMt > 0) {
    activeFilterChips.push({
      id: 'wtRange',
      label: `Payload: ${minWeight || 0}–${maxWeightMt || '∞'} MT`,
      clear: () => {
        setMinWeight(0);
        setMaxWeightMt(0);
      },
    });
  }
  if (Number(minBudgetRupees || 0) > 0 || Number(maxBudgetRupees || 0) > 0) {
    activeFilterChips.push({
      id: 'budget',
      label: `Budget: ₹${minBudgetRupees || '0'}–${maxBudgetRupees || '∞'}`,
      clear: () => {
        setMinBudgetRupees('');
        setMaxBudgetRupees('');
      },
    });
  }
  if (distanceBand !== 'all' || Number(maxDistanceKm || 0) > 0) {
    activeFilterChips.push({
      id: 'dist',
      label:
        distanceBand === 'short'
          ? 'Short Haul (< 300 km)'
          : distanceBand === 'regional'
          ? 'Regional (300–800 km)'
          : distanceBand === 'long'
          ? 'Long Haul (> 800 km)'
          : `Max ${maxDistanceKm} km`,
      clear: () => {
        setDistanceBand('all');
        setMaxDistanceKm('');
      },
    });
  }
  if (bidFilter !== 'all') {
    activeFilterChips.push({
      id: 'bidFilter',
      label: bidFilter === 'unbid' ? 'Not Yet Bid' : 'My Active Bids',
      clear: () => setBidFilter('all'),
    });
  }
  if (functionalityFilter !== 'any') {
    activeFilterChips.push({
      id: 'func',
      label:
        FUNCTIONALITY_OPTIONS.find((f) => f.value === functionalityFilter)?.label.split('(')[0].trim() ||
        functionalityFilter,
      clear: () => setFunctionalityFilter('any'),
    });
  }
  if (truckLengthFilter) {
    activeFilterChips.push({
      id: 'len',
      label:
        TRUCK_LENGTH_OPTIONS.find((o) => o.value === truckLengthFilter)?.label.split('(')[0].trim() ||
        truckLengthFilter,
      clear: () => setTruckLengthFilter(''),
    });
  }
  if (materialFilter.trim()) {
    activeFilterChips.push({
      id: 'mat',
      label: `Cargo: ${materialFilter.trim()}`,
      clear: () => setMaterialFilter(''),
    });
  }
  if (dateFrom || dateTo) {
    activeFilterChips.push({
      id: 'dates',
      label: `Dates: ${dateFrom || 'Any'} → ${dateTo || 'Any'}`,
      clear: () => applyDatePreset('all'),
    });
  }

  const handleSaveCurrentPreset = (e: React.FormEvent) => {
    e.preventDefault();
    const label = presetNameInput.trim();
    if (!label) return;
    const next: SavedFilterPreset = {
      id: `preset-${Date.now()}`,
      name: label,
      originFilter,
      destFilter,
      vehicleTypeFilter,
      wheelsFilter,
      minWeight,
      maxWeightMt,
      minBudgetRupees,
      maxBudgetRupees,
      distanceBand,
      maxDistanceKm,
      bidFilter,
      sort,
    };
    const updated = [next, ...savedPresets].slice(0, 6);
    setSavedPresets(updated);
    try {
      window.localStorage.setItem(presetStorageKey, JSON.stringify(updated));
    } catch {
      // ignore storage quota errors
    }
    setPresetNameInput('');
    setSavingPresetOpen(false);
    pushToast(`Saved load filter preset "${label}".`, 'success');
  };

  const applySavedPreset = (p: SavedFilterPreset) => {
    setOriginFilter(p.originFilter);
    setDestFilter(p.destFilter);
    setVehicleTypeFilter(p.vehicleTypeFilter);
    setWheelsFilter(p.wheelsFilter);
    setMinWeight(p.minWeight);
    setMaxWeightMt(p.maxWeightMt);
    setMinBudgetRupees(p.minBudgetRupees);
    setMaxBudgetRupees(p.maxBudgetRupees);
    setDistanceBand(p.distanceBand);
    setMaxDistanceKm(p.maxDistanceKm);
    setBidFilter(p.bidFilter);
    setSort(p.sort);
    setPage(1);
    pushToast(`Applied filter preset "${p.name}".`, 'info');
    scrollToLoadResults();
  };

  const deleteSavedPreset = (id: string) => {
    const updated = savedPresets.filter((p) => p.id !== id);
    setSavedPresets(updated);
    try {
      window.localStorage.setItem(presetStorageKey, JSON.stringify(updated));
    } catch {
      // ignore
    }
  };

  const openBidModal = (load: Load, vehicleId?: string) => {
    setBidDefaultVehicleId(vehicleId);
    setBidLoad(load);
  };

  const handleBidOwnRecommendedTruck = (truck: LoadRecommendedTruck, targetLoad?: Load) => {
    const resolvedLoad = targetLoad ?? loads[0] ?? null;
    if (resolvedLoad) {
      openBidModal(resolvedLoad, truck.id);
    } else {
      pushToast(`Selected ${truck.regNo}. Pick an open load to place a bid.`, 'info');
    }
  };

  const handleBidPartnerRecommendedTruck = (truck: LoadRecommendedTruck, targetLoad?: Load) => {
    setPartnerBidTarget({
      truck: truckToPartnerTarget(truck),
      load: targetLoad ?? loads[0] ?? null,
    });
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

      {/* Wheels / Axle Filter */}
      <div>
        <label
          htmlFor="board-wheels-filter"
          className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1"
        >
          Wheels / Axle Configuration
        </label>
        <select
          id="board-wheels-filter"
          value={wheelsFilter}
          onChange={(e) => setWheelsFilter(e.target.value)}
          className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] bg-white text-sm text-[#191c1e] focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
        >
          {WHEELS_OPTIONS.map((opt) => (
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

      {/* Freight Budget Range (INR) */}
      <div className="pt-2 border-t border-[#e0e3e6] space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
            Freight Budget (₹)
          </span>
          {(minBudgetRupees || maxBudgetRupees) && (
            <button
              type="button"
              onClick={() => {
                setMinBudgetRupees('');
                setMaxBudgetRupees('');
              }}
              className="text-[11px] text-[#3e608b] hover:underline cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <input
            type="number"
            min={0}
            step={1000}
            value={minBudgetRupees}
            onChange={(e) => setMinBudgetRupees(e.target.value)}
            placeholder="Min ₹"
            aria-label="Minimum freight budget in rupees"
            className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] text-xs tabular-nums bg-white"
          />
          <input
            type="number"
            min={0}
            step={1000}
            value={maxBudgetRupees}
            onChange={(e) => setMaxBudgetRupees(e.target.value)}
            placeholder="Max ₹"
            aria-label="Maximum freight budget in rupees"
            className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] text-xs tabular-nums bg-white"
          />
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {[
            { label: '₹25k+', min: '25000' },
            { label: '₹50k+', min: '50000' },
            { label: '₹80k+', min: '80000' },
          ].map((b) => (
            <button
              key={b.min}
              type="button"
              onClick={() => setMinBudgetRupees(minBudgetRupees === b.min ? '' : b.min)}
              className={`py-1 px-2 rounded border text-[11px] font-semibold tabular-nums cursor-pointer ${
                minBudgetRupees === b.min
                  ? 'bg-[#001633] border-[#001633] text-white'
                  : 'bg-[#f7f9fc] border-[#c4c6cf] text-[#191c1e]'
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>

      {/* Haul Distance Corridor Band */}
      <div className="pt-2 border-t border-[#e0e3e6] space-y-2">
        <span className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
          Haul Distance (km)
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              { id: 'all', label: 'Any Haul' },
              { id: 'short', label: '< 300 km' },
              { id: 'regional', label: '300–800 km' },
              { id: 'long', label: '> 800 km' },
            ] as const
          ).map((band) => (
            <button
              key={band.id}
              type="button"
              onClick={() => setDistanceBand(band.id)}
              className={`py-1.5 px-2 rounded border text-[11px] font-semibold tabular-nums cursor-pointer ${
                distanceBand === band.id
                  ? 'bg-[#001633] border-[#001633] text-white'
                  : 'bg-[#f7f9fc] border-[#c4c6cf] text-[#191c1e]'
              }`}
            >
              {band.label}
            </button>
          ))}
        </div>
        <input
          type="number"
          min={50}
          max={4000}
          step={50}
          value={maxDistanceKm}
          onChange={(e) => setMaxDistanceKm(e.target.value)}
          placeholder="Custom Max Distance (km)"
          aria-label="Custom maximum distance in km"
          className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] text-xs tabular-nums bg-white"
        />
      </div>

      {/* My Bidding Status */}
      <div className="pt-2 border-t border-[#e0e3e6] space-y-2">
        <span className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
          Bidding Status
        </span>
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'unbid', label: 'Not Bid' },
              { id: 'bidded', label: 'My Bids' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setBidFilter(opt.id)}
              className={`py-1.5 px-2 rounded border text-[11px] font-semibold cursor-pointer ${
                bidFilter === opt.id
                  ? 'bg-[#001633] border-[#001633] text-white'
                  : 'bg-[#f7f9fc] border-[#c4c6cf] text-[#191c1e]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Payload Weight Range */}
      <div className="pt-2 border-t border-[#e0e3e6] space-y-2">
        <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
          Payload Weight Range (MT)
        </label>
        <div className="grid grid-cols-2 gap-2">
          <input
            type="number"
            min={0}
            max={60}
            value={minWeight || ''}
            onChange={(e) => setMinWeight(Number(e.target.value) || 0)}
            placeholder="Min MT"
            aria-label="Minimum payload in MT"
            className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] text-xs tabular-nums bg-white"
          />
          <input
            type="number"
            min={0}
            max={60}
            value={maxWeightMt || ''}
            onChange={(e) => setMaxWeightMt(Number(e.target.value) || 0)}
            placeholder="Max MT"
            aria-label="Maximum payload in MT"
            className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] text-xs tabular-nums bg-white"
          />
        </div>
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
              setSort(
                e.target.value as
                  | 'best_match'
                  | 'newest'
                  | 'highest'
                  | 'lowest'
                  | 'highest_per_km'
                  | 'soonest_loading'
                  | 'closest'
              )
            }
            aria-label="Sort loads"
            className="h-9 px-3 rounded border border-[#c4c6cf] bg-white text-xs font-semibold text-[#001633]"
          >
            <option value="best_match">Sort: Best Route &amp; Fleet Match</option>
            <option value="highest">Sort: Highest Budget (₹)</option>
            <option value="highest_per_km">Sort: Highest ₹/km Rate</option>
            <option value="soonest_loading">Sort: Soonest Loading Date</option>
            <option value="closest">Sort: Shortest Distance (km)</option>
            <option value="lowest">Sort: Lowest Budget (₹)</option>
            <option value="newest">Sort: Newest Posted</option>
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
          wheels: wheelsFilter,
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
        <div id="load-board-results" className="lg:col-span-9 space-y-4 scroll-mt-20">
          {/* Quick Smart Presets + Saved Filter Presets Strip */}
          <div className="bg-white border border-[#e0e3e6] rounded-lg px-4 py-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mr-1">
                  <Sparkles className="w-3.5 h-3.5 text-[#da7912]" />
                  <span>Quick Presets:</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setMinBudgetRupees(minBudgetRupees === '50000' ? '' : '50000');
                    setSort('highest');
                    scrollToLoadResults();
                  }}
                  className={`px-2.5 h-7 rounded-md border text-xs font-semibold cursor-pointer ${
                    minBudgetRupees === '50000'
                      ? 'bg-[#001633] border-[#001633] text-white'
                      : 'bg-[#f7f9fc] border-[#c4c6cf] hover:border-[#001633] text-[#191c1e]'
                  }`}
                >
                  High Budget (₹50k+)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBidFilter((prev) => (prev === 'unbid' ? 'all' : 'unbid'));
                    scrollToLoadResults();
                  }}
                  className={`px-2.5 h-7 rounded-md border text-xs font-semibold cursor-pointer ${
                    bidFilter === 'unbid'
                      ? 'bg-[#001633] border-[#001633] text-white'
                      : 'bg-[#f7f9fc] border-[#c4c6cf] hover:border-[#001633] text-[#191c1e]'
                  }`}
                >
                  Not Yet Bid
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDistanceBand((prev) => (prev === 'short' ? 'all' : 'short'));
                    scrollToLoadResults();
                  }}
                  className={`px-2.5 h-7 rounded-md border text-xs font-semibold cursor-pointer ${
                    distanceBand === 'short'
                      ? 'bg-[#001633] border-[#001633] text-white'
                      : 'bg-[#f7f9fc] border-[#c4c6cf] hover:border-[#001633] text-[#191c1e]'
                  }`}
                >
                  Short Haul (&lt;300 km)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMinWeight((prev) => (prev === 20 ? 0 : 20));
                    scrollToLoadResults();
                  }}
                  className={`px-2.5 h-7 rounded-md border text-xs font-semibold cursor-pointer ${
                    minWeight === 20
                      ? 'bg-[#001633] border-[#001633] text-white'
                      : 'bg-[#f7f9fc] border-[#c4c6cf] hover:border-[#001633] text-[#191c1e]'
                  }`}
                >
                  Heavy (≥20 MT)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    applyDatePreset(dateFrom === toInputDate(0) ? 'all' : 'today');
                    scrollToLoadResults();
                  }}
                  className={`px-2.5 h-7 rounded-md border text-xs font-semibold cursor-pointer ${
                    dateFrom === toInputDate(0) && dateTo === toInputDate(0)
                      ? 'bg-[#001633] border-[#001633] text-white'
                      : 'bg-[#f7f9fc] border-[#c4c6cf] hover:border-[#001633] text-[#191c1e]'
                  }`}
                >
                  Dispatch Today
                </button>
              </div>

              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={() => setSavingPresetOpen((v) => !v)}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-[#3e608b] bg-[#f4f8ff] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
                >
                  <Bookmark className="w-3 h-3 text-[#3e608b]" />
                  <span>Save Preset</span>
                </button>
              )}
            </div>

            {savingPresetOpen && (
              <form
                onSubmit={handleSaveCurrentPreset}
                className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#e0e3e6]"
              >
                <input
                  type="text"
                  required
                  value={presetNameInput}
                  onChange={(e) => setPresetNameInput(e.target.value)}
                  placeholder="Name this filter preset (e.g. Mumbai Closed >50k)"
                  className="flex-1 min-w-[200px] h-8 px-2.5 rounded border border-[#c4c6cf] text-xs"
                />
                <button
                  type="submit"
                  className="h-8 px-3 rounded bg-[#001633] text-white text-xs font-semibold cursor-pointer"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setSavingPresetOpen(false)}
                  className="h-8 px-2.5 rounded border border-[#c4c6cf] text-xs font-semibold text-[#44474e] cursor-pointer"
                >
                  Cancel
                </button>
              </form>
            )}

            {savedPresets.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#e0e3e6] text-xs">
                <span className="text-[11px] font-semibold text-[#74777f] mr-1">Saved:</span>
                {savedPresets.map((p) => (
                  <span
                    key={p.id}
                    className="inline-flex items-center gap-1 pl-2.5 pr-1 h-7 rounded-md bg-[#f2f4f7] border border-[#c4c6cf] text-[#001633] font-semibold"
                  >
                    <button
                      type="button"
                      onClick={() => applySavedPreset(p)}
                      className="hover:underline cursor-pointer"
                    >
                      {p.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteSavedPreset(p.id)}
                      aria-label={`Delete preset ${p.name}`}
                      className="p-0.5 text-[#74777f] hover:text-[#ba1a1a] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Active Filter Summary Strip & Removable Filter Chips */}
          <div className="bg-white border border-[#e0e3e6] rounded-lg px-4 py-2.5 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[#44474e] tabular-nums">
                Showing <strong className="text-[#001633]">{loads.length}</strong> open load(s)
                {fallbackUsed && ' (showing nearby corridor alternatives)'}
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

            {activeFilterChips.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#eef0f3]">
                {activeFilterChips.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={chip.clear}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#f4f8ff] border border-[#3e608b]/40 text-[#001633] text-[11px] font-semibold hover:bg-[#e8f0fe] cursor-pointer"
                  >
                    <span>{chip.label}</span>
                    <X className="w-3 h-3 text-[#3e608b]" />
                  </button>
                ))}
              </div>
            )}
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
                    load={load}
                    onBidOwnTruck={handleBidOwnRecommendedTruck}
                    onBidPartnerTruck={handleBidPartnerRecommendedTruck}
                    onOpenLoadRoom={(ld) => navigate(`/loads/${ld.id}/negotiate`)}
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

              {matchedTrucksSummary &&
                (matchedTrucksSummary.ownFleet.length > 0 ||
                  matchedTrucksSummary.partnerFleet.length > 0 ||
                  matchedTrucksSummary.excludedUnavailableCount > 0) && (
                  <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#e0e3e6]">
                      <div>
                        <h3 className="font-display text-sm font-bold text-[#001633]">
                          Available Trucks at Source Matching Specs
                          {originFilter ? ` · ${originFilter}` : ''}
                        </h3>
                        <p className="text-xs text-[#44474e]">
                          Only verified AVAILABLE trucks ready at origin are listed for 2-way bidding.
                        </p>
                      </div>
                      {matchedTrucksSummary.excludedUnavailableCount > 0 && (
                        <span className="text-[11px] text-[#74777f] tabular-nums">
                          {matchedTrucksSummary.excludedUnavailableCount} excluded (
                          {matchedTrucksSummary.unloadingCount} unloading ·{' '}
                          {matchedTrucksSummary.underRepairCount} under repair)
                        </span>
                      )}
                    </div>
                    <RecommendedTrucksInline
                      trucks={[
                        ...matchedTrucksSummary.ownFleet,
                        ...matchedTrucksSummary.partnerFleet,
                      ]}
                      originCity={originFilter || 'Source'}
                      load={loads[0]}
                      onBidOwnTruck={handleBidOwnRecommendedTruck}
                      onBidPartnerTruck={handleBidPartnerRecommendedTruck}
                      onOpenLoadRoom={(ld) => navigate(`/loads/${ld.id}/negotiate`)}
                    />
                  </div>
                )}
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
              onClick={() => {
                setMobileFiltersOpen(false);
                scrollToLoadResults();
              }}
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
        defaultVehicleId={bidDefaultVehicleId}
        onClose={() => {
          setBidLoad(null);
          setBidDefaultVehicleId(undefined);
        }}
        onSubmitted={() => {
          setSuggestionsRefreshSignal((n) => n + 1);
          void fetchLoads();
        }}
      />

      <PartnerTruckBidModal
        open={Boolean(partnerBidTarget)}
        truck={partnerBidTarget?.truck ?? null}
        load={partnerBidTarget?.load ?? null}
        onClose={() => setPartnerBidTarget(null)}
        onUpdated={() => {
          setSuggestionsRefreshSignal((n) => n + 1);
          void fetchLoads();
        }}
      />
    </DashboardShell>
  );
}
