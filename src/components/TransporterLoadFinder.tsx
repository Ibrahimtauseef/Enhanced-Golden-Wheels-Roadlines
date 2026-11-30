import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowRight,
  BellRing,
  Check,
  ChevronDown,
  ChevronUp,
  Gavel,
  MapPin,
  MessageSquare,
  Navigation,
  Package,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Truck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { Link, useRouter } from '../lib/router';
import {
  VEHICLE_DEFAULT_PASSING_MT,
  VEHICLE_TYPE_GROUPS,
  formatDateIN,
  formatINR,
  type Load,
  type LoadRecommendedTruck,
  type RecommendedLoad,
  type RoutePreference,
  type SavedFrequentRoute,
  type TransporterLoadSearchResponse,
  type Vehicle,
} from '../types';
import { PlaceBidModal } from './FreightBidPanel';
import { LocationPicker } from './LocationPicker';
import {
  PartnerTruckBidModal,
  truckToPartnerTarget,
  type PartnerTruckTarget,
} from './PartnerTruckBidModal';
import { useToast } from './ToastContext';
import { ROUTE_PREFS_UPDATED_EVENT, emitRoutePrefsUpdated } from './TransporterRouteAlertBar';

export const BODY_FAMILY_FILTER_OPTIONS = [
  { value: 'all', label: 'Select Truck Body / Type' },
  { value: 'open', label: 'Open Body / Dala / Multi-Axle' },
  { value: 'closed', label: 'Closed Body / Container' },
  { value: 'dumper', label: 'Dumper / Hyva / Tipper' },
  { value: 'trailer', label: 'Trailer / Flatbed' },
  { value: 'tanker', label: 'Tanker / Bulker' },
  { value: 'reefer', label: 'Reefer / Cold Chain' },
  { value: 'lcv', label: 'LCV / Mini Truck' },
];

export const FUNCTIONALITY_OPTIONS = [
  { value: 'any', label: 'Any Freight Functionality (Optional)' },
  {
    value: 'WEATHERPROOF_FMCG',
    label: 'Weatherproof / Sealed Box (FMCG, Pharma, Electronics)',
  },
  {
    value: 'HEAVY_STEEL_INDUSTRIAL',
    label: 'Heavy Industrial (Steel Coils, Pipes, Cement)',
  },
  {
    value: 'BULK_TIPPER_MINING',
    label: 'Bulk Tipper / Mining (Sand, Coal, Aggregates)',
  },
  {
    value: 'ODC_PROJECT_FLATBED',
    label: 'ODC / Flatbed Project Cargo (Machinery, Transformers)',
  },
  {
    value: 'LIQUID_CHEMICAL_BULK',
    label: 'Liquid / Chemical / Bulk Tanker',
  },
  {
    value: 'COLD_CHAIN_REEFER',
    label: 'Cold Chain / Temperature-Controlled Perishables',
  },
  {
    value: 'EXIM_CONTAINER_PORT',
    label: 'Port / EXIM Container Movement',
  },
  {
    value: 'PARCEL_EXPRESS_LCL',
    label: 'Express Parcel / LCV Urban Distribution',
  },
];

export const TRUCK_LENGTH_OPTIONS = [
  { value: '', label: 'Any Truck Length (Optional)' },
  { value: '14ft', label: '14 ft (Light / LCV)' },
  { value: '17ft', label: '17 ft (Medium Commercial)' },
  { value: '19ft', label: '19 ft (Standard 6-Wheeler)' },
  { value: '20ft', label: '20 ft (SXL Container)' },
  { value: '22ft', label: '22 ft (Multi-Axle / Container)' },
  { value: '24ft', label: '24 ft (Long Body)' },
  { value: '28ft', label: '28 ft (Heavy Open / Multi-Axle)' },
  { value: '32ft', label: '32 ft (SXL / MXL Corridor Standard)' },
  { value: '40ft', label: '40 ft (High-Bed / Low-Bed Trailer)' },
];

export const WHEELS_OPTIONS = [
  { value: '', label: 'Any Wheels / Axle (Optional)' },
  { value: '6-Wheeler', label: '6-Wheeler (9–12 MT)' },
  { value: '10-Wheeler', label: '10-Wheeler (16–19 MT)' },
  { value: '12-Wheeler', label: '12-Wheeler (25 MT)' },
  { value: '14-Wheeler', label: '14-Wheeler (30 MT)' },
  { value: '16-Wheeler', label: '16-Wheeler (35 MT)' },
  { value: '18-Wheeler', label: '18-Wheeler (40–45 MT)' },
  { value: '22-Wheeler', label: '22-Wheeler (50 MT Heavy)' },
];

export const WEIGHT_PRESETS_MT = [9, 16, 18, 25, 32, 40];

export interface IntelligentLoadSearchCriteria {
  originCity: string;
  destCity: string;
  vehicleType: string;
  netWeightMt: number;
  functionality: string;
  truckLength: string;
  wheels?: string;
  material: string;
  includeReturn: boolean;
}

export function RecommendedTrucksInline({
  trucks,
  recommendedBodySummary,
  originCity,
  load,
  onBidOwnTruck,
  onBidPartnerTruck,
  onOpenLoadRoom,
}: {
  trucks?: LoadRecommendedTruck[];
  recommendedBodySummary?: string;
  originCity: string;
  load?: Load;
  onBidOwnTruck?: (truck: LoadRecommendedTruck, load?: Load) => void;
  onBidPartnerTruck?: (truck: LoadRecommendedTruck, load?: Load) => void;
  onOpenLoadRoom?: (load: Load) => void;
}) {
  const { navigate } = useRouter();

  if (!trucks || trucks.length === 0) {
    return (
      <div className="mt-3 pt-3 border-t border-[#e0e3e6] text-xs text-[#44474e]">
        <span className="font-semibold text-[#001633]">Recommended Truck Spec:</span>{' '}
        {recommendedBodySummary || 'Verify Vahan-approved truck matching weight & body type.'}
      </div>
    );
  }

  const ownFleet = trucks.filter((t) => t.isOwnFleet);
  const partnerFleet = trucks.filter((t) => !t.isOwnFleet);

  const renderTruckRow = (tr: LoadRecommendedTruck) => (
    <div
      key={tr.id}
      className="py-2.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 text-xs"
    >
      <div className="space-y-0.5 min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-mono font-bold text-[#001633]">{tr.regNo}</span>
          <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
          <span className="font-medium text-[#191c1e]">{tr.category}</span>
          {tr.wheelsLabel && (
            <>
              <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
              <span className="text-[#44474e]">{tr.wheelsLabel}</span>
            </>
          )}
          <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
          <span className="tabular-nums text-[#44474e]">{tr.capacityMt} MT</span>
          <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
          <span className={tr.isOwnFleet ? 'font-semibold text-[#218653]' : 'font-semibold text-[#3e608b]'}>
            {tr.isOwnFleet ? 'Your Registered Fleet' : tr.ownerName}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#44474e]">
          <span>
            {tr.fitReasons.join(' · ') ||
              `${tr.availableCity}${
                typeof tr.distanceFromSourceKm === 'number'
                  ? ` (${tr.distanceFromSourceKm.toFixed(1)} km from ${originCity})`
                  : ''
              }`}
          </span>
          <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
          <span className="font-semibold text-[#218653] tabular-nums">{tr.fitScore}% fit</span>
          {!tr.isOwnFleet && tr.existingPartnerBidAmountPaise && (
            <>
              <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
              <span className="font-semibold text-[#001633] tabular-nums">
                2-Way Offer: {formatINR(tr.existingPartnerBidAmountPaise)} ({tr.existingPartnerBidStatus})
              </span>
            </>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {tr.isOwnFleet ? (
          <>
            {load && (
              <button
                type="button"
                onClick={() =>
                  onOpenLoadRoom ? onOpenLoadRoom(load) : navigate(`/loads/${load.id}/negotiate`)
                }
                className="h-8 px-2.5 rounded border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <MessageSquare className="w-3 h-3 text-[#3e608b]" />
                <span>2-Way Room</span>
              </button>
            )}
            {onBidOwnTruck && (
              <button
                type="button"
                onClick={() => onBidOwnTruck(tr, load)}
                className="h-8 px-3 rounded bg-[#001633] hover:bg-[#102b4e] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Gavel className="w-3 h-3" />
                <span>Bid with This Truck</span>
              </button>
            )}
          </>
        ) : (
          onBidPartnerTruck && (
            <button
              type="button"
              onClick={() => onBidPartnerTruck(tr, load)}
              className="h-8 px-3 rounded border border-[#3e608b] bg-[#f4f8ff] hover:bg-[#e8f0fe] text-[#001633] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <MessageSquare className="w-3 h-3 text-[#3e608b]" />
              <span>
                {tr.existingPartnerBidId ? 'Continue 2-Way Truck Bid' : 'Bid Partner Truck (2-Way)'}
              </span>
            </button>
          )
        )}
      </div>
    </div>
  );

  return (
    <div className="mt-3 pt-3 border-t border-[#e0e3e6] space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[#001633]">
          <Truck className="w-3.5 h-3.5 text-[#3e608b]" />
          <span>Available Trucks at Source · 2-Way Bidding Ready</span>
        </span>
        {recommendedBodySummary && (
          <span className="text-[#44474e]">Required Fit: {recommendedBodySummary}</span>
        )}
      </div>

      {ownFleet.length > 0 && (
        <div className="bg-[#f7f9fc] rounded-md px-3 border border-[#e0e3e6]">
          <div className="py-1.5 border-b border-[#e0e3e6] text-[11px] font-bold uppercase tracking-[0.06em] text-[#218653]">
            Option 1 · Your Registered Fleet ({ownFleet.length})
          </div>
          <div className="divide-y divide-[#eef0f3]">{ownFleet.map(renderTruckRow)}</div>
        </div>
      )}

      {partnerFleet.length > 0 && (
        <div className="bg-[#fcfdfe] rounded-md px-3 border border-[#e0e3e6]">
          <div className="py-1.5 border-b border-[#e0e3e6] text-[11px] font-bold uppercase tracking-[0.06em] text-[#3e608b]">
            Option 2 · Outside Partner Trucks at Source ({partnerFleet.length})
          </div>
          <div className="divide-y divide-[#eef0f3]">{partnerFleet.map(renderTruckRow)}</div>
        </div>
      )}
    </div>
  );
}

function mapCategoryToBodyFamily(category: string): string {
  const c = category.toLowerCase();
  if (c.includes('closed') || c.includes('container') || c.includes('sxl') || c.includes('mxl')) {
    return 'closed';
  }
  if (c.includes('dumper') || c.includes('hyva') || c.includes('tipper')) return 'dumper';
  if (c.includes('trailer') || c.includes('flatbed') || c.includes('low-bed') || c.includes('high-bed')) {
    return 'trailer';
  }
  if (c.includes('tanker') || c.includes('bulker')) return 'tanker';
  if (c.includes('reefer') || c.includes('cold')) return 'reefer';
  if (c.includes('lcv') || c.includes('mini')) return 'lcv';
  return 'open';
}

function extractLengthOption(category: string): string {
  const m = category.match(/(14|17|19|20|22|24|28|32|40)\s*ft/i);
  return m ? `${m[1]}ft` : '';
}

export function TransporterLoadFinder({
  defaultOrigin = '',
  defaultDest = '',
  initialCriteria,
  showInlineResults = true,
  showSuggestedForYou = false,
  refreshSignal = 0,
  onSelectLoadForBid,
  onBidLoad,
  onApplyCriteria,
  onResetAll,
  externalSearching = false,
  externalResultSummary = null,
}: {
  defaultOrigin?: string;
  defaultDest?: string;
  initialCriteria?: Partial<IntelligentLoadSearchCriteria>;
  showInlineResults?: boolean;
  showSuggestedForYou?: boolean;
  refreshSignal?: number;
  onSelectLoadForBid?: (loadId: string) => void;
  onBidLoad?: (load: Load) => void;
  onApplyCriteria?: (criteria: IntelligentLoadSearchCriteria) => void;
  onResetAll?: () => void;
  externalSearching?: boolean;
  externalResultSummary?: {
    totalCount: number;
    fallbackUsed: boolean;
    overweightExcludedCount?: number;
  } | null;
}) {
  const { navigate } = useRouter();
  const { user } = useAuth();
  const { pushToast } = useToast();

  const [originCity, setOriginCity] = useState(
    initialCriteria?.originCity ?? defaultOrigin
  );
  const [destCity, setDestCity] = useState(
    initialCriteria?.destCity ?? defaultDest
  );
  const appliedDefaultOriginRef = useRef(
    Boolean(initialCriteria?.originCity || defaultOrigin)
  );
  const appliedDefaultDestRef = useRef(
    Boolean(initialCriteria?.destCity || defaultDest)
  );

  const [vehicleType, setVehicleType] = useState(
    initialCriteria?.vehicleType || 'all'
  );
  const [netWeightStr, setNetWeightStr] = useState(
    initialCriteria?.netWeightMt && initialCriteria.netWeightMt > 0
      ? String(initialCriteria.netWeightMt)
      : ''
  );
  const [functionality, setFunctionality] = useState(
    initialCriteria?.functionality || 'any'
  );
  const [truckLength, setTruckLength] = useState(
    initialCriteria?.truckLength || ''
  );
  const [wheels, setWheels] = useState(initialCriteria?.wheels || '');
  const [material, setMaterial] = useState(initialCriteria?.material || '');
  const [includeReturn, setIncludeReturn] = useState(
    initialCriteria?.includeReturn ?? true
  );
  const [optionalExpanded, setOptionalExpanded] = useState(() =>
    Boolean(
      (initialCriteria?.functionality && initialCriteria.functionality !== 'any') ||
        initialCriteria?.truckLength ||
        initialCriteria?.wheels ||
        initialCriteria?.material
    )
  );
  const [formOpen, setFormOpen] = useState(true);

  const [validationError, setValidationError] = useState<string | null>(null);
  const [touchedSubmit, setTouchedSubmit] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TransporterLoadSearchResponse | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  const [allFleetVehicles, setAllFleetVehicles] = useState<Vehicle[]>([]);
  const [fleetVehicles, setFleetVehicles] = useState<Vehicle[]>([]);
  const [selectedFleetId, setSelectedFleetId] = useState('');
  const [routePref, setRoutePref] = useState<RoutePreference | null>(null);
  const [savedRoutes, setSavedRoutes] = useState<SavedFrequentRoute[]>([]);
  const [togglingRouteAlert, setTogglingRouteAlert] = useState(false);

  const [suggestedLoads, setSuggestedLoads] = useState<RecommendedLoad[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [suggestionsExpanded, setSuggestionsExpanded] = useState(true);
  const [showAllSuggestions, setShowAllSuggestions] = useState(false);
  const [internalBidLoad, setInternalBidLoad] = useState<Load | null>(null);
  const [internalBidDefaultVehicleId, setInternalBidDefaultVehicleId] = useState<string | undefined>(
    undefined
  );
  const [partnerBidTarget, setPartnerBidTarget] = useState<{
    truck: PartnerTruckTarget;
    load?: Load | null;
  } | null>(null);
  const lastSearchedCriteriaRef = useRef<IntelligentLoadSearchCriteria | null>(null);

  const fetchSuggestions = useCallback(async () => {
    if (!showSuggestedForYou || !user || user.role !== 'TRANSPORTER') return;
    setLoadingSuggestions(true);
    try {
      const data = await api<RecommendedLoad[]>('/transporter/recommended-loads');
      setSuggestedLoads(data);
    } catch {
      // keep existing suggestions silently if transient error
    } finally {
      setLoadingSuggestions(false);
    }
  }, [showSuggestedForYou, user]);

  useEffect(() => {
    if (!user || user.role !== 'TRANSPORTER') return;
    let active = true;
    api<RoutePreference>('/transporter/route-preferences')
      .then((pref) => {
        if (active) {
          setRoutePref(pref);
          setSavedRoutes(pref.savedRoutes ?? []);
        }
      })
      .catch(() => {});
    api<Vehicle[]>('/vehicles')
      .then((vList) => {
        if (active) {
          setAllFleetVehicles(vList);
          setFleetVehicles(vList.filter((v) => v.kyc === 'APPROVED' && !v.engagedBookingId));
        }
      })
      .catch(() => {});
    void fetchSuggestions();

    const onUpdated = (evt: Event) => {
      const custom = evt as CustomEvent<RoutePreference | undefined>;
      if (custom.detail) {
        setRoutePref(custom.detail);
        if (custom.detail.savedRoutes) {
          setSavedRoutes(custom.detail.savedRoutes);
        }
      }
      void fetchSuggestions();
    };
    window.addEventListener(ROUTE_PREFS_UPDATED_EVENT, onUpdated);
    return () => {
      active = false;
      window.removeEventListener(ROUTE_PREFS_UPDATED_EVENT, onUpdated);
    };
  }, [user, fetchSuggestions, refreshSignal]);

  useEffect(() => {
    if (defaultOrigin && !appliedDefaultOriginRef.current) {
      appliedDefaultOriginRef.current = true;
      setOriginCity((prev) => prev || defaultOrigin);
    }
    if (defaultDest && !appliedDefaultDestRef.current) {
      appliedDefaultDestRef.current = true;
      setDestCity((prev) => prev || defaultDest);
    }
  }, [defaultOrigin, defaultDest]);

  useEffect(() => {
    if (!onApplyCriteria || !initialCriteria) return;
    setOriginCity(initialCriteria.originCity ?? '');
    setDestCity(initialCriteria.destCity ?? '');
    setVehicleType(initialCriteria.vehicleType || 'all');
    setNetWeightStr(
      initialCriteria.netWeightMt && initialCriteria.netWeightMt > 0
        ? String(initialCriteria.netWeightMt)
        : ''
    );
    setFunctionality(initialCriteria.functionality || 'any');
    setTruckLength(initialCriteria.truckLength || '');
    setWheels(initialCriteria.wheels || '');
    setMaterial(initialCriteria.material || '');
    setIncludeReturn(initialCriteria.includeReturn ?? true);
  }, [
    onApplyCriteria,
    initialCriteria?.originCity,
    initialCriteria?.destCity,
    initialCriteria?.vehicleType,
    initialCriteria?.netWeightMt,
    initialCriteria?.functionality,
    initialCriteria?.truckLength,
    initialCriteria?.wheels,
    initialCriteria?.material,
    initialCriteria?.includeReturn,
  ]);

  const runSearch = useCallback(
    async (c: IntelligentLoadSearchCriteria) => {
      lastSearchedCriteriaRef.current = c;
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams();
        if (c.originCity.trim()) qs.set('originCity', c.originCity.trim());
        if (c.destCity.trim()) qs.set('destCity', c.destCity.trim());
        if (c.vehicleType && c.vehicleType !== 'all') qs.set('vehicleType', c.vehicleType);
        if (c.netWeightMt > 0) qs.set('netWeightMt', String(c.netWeightMt));
        if (c.functionality && c.functionality !== 'any') qs.set('functionality', c.functionality);
        if (c.truckLength) qs.set('truckLength', c.truckLength);
        if (c.wheels) qs.set('wheels', c.wheels);
        if (c.material.trim()) qs.set('material', c.material.trim());
        qs.set('includeReturn', String(c.includeReturn));
        const data = await api<TransporterLoadSearchResponse>(
          `/transporter/find-loads?${qs.toString()}`
        );
        setResult(data);
        setHasSearched(true);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    []
  );

  // Initial corridor preview search only when inline results mode is enabled
  useEffect(() => {
    if (!showInlineResults) return;
    void runSearch({
      originCity: defaultOrigin,
      destCity: defaultDest,
      vehicleType: 'all',
      netWeightMt: 0,
      functionality: 'any',
      truckLength: '',
      wheels: '',
      material: '',
      includeReturn: true,
    });
  }, [defaultOrigin, defaultDest, runSearch, showInlineResults]);

  // Live SSE exclusion: refresh matched/suggested loads when loads are booked/engaged or new loads/bids arrive
  useEffect(() => {
    if (!user || user.role !== 'TRANSPORTER') return;
    const es = new EventSource('/api/events');
    const refreshLive = () => {
      void fetchSuggestions();
      if (showInlineResults && lastSearchedCriteriaRef.current) {
        void runSearch(lastSearchedCriteriaRef.current);
      }
    };
    es.addEventListener('load:new', refreshLive);
    es.addEventListener('load:engaged', refreshLive);
    es.addEventListener('booking:updated', refreshLive);
    es.addEventListener('bid:new', refreshLive);
    es.addEventListener('truck-bid:new', refreshLive);
    es.addEventListener('truck-bid:accepted', refreshLive);
    return () => es.close();
  }, [user, showInlineResults, fetchSuggestions, runSearch]);

  const parsedNetWeight = Number(netWeightStr || 0);
  const missingMandatoryFields: string[] = [];
  if (!originCity.trim()) missingMandatoryFields.push('Source Location');
  if (!destCity.trim()) missingMandatoryFields.push('Destination Location');
  if (!vehicleType || vehicleType === 'all') missingMandatoryFields.push('Truck Type');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setTouchedSubmit(true);

    if (missingMandatoryFields.length > 0) {
      setValidationError(
        `Complete mandatory fields to run intelligent matching: ${missingMandatoryFields.join(', ')}.`
      );
      return;
    }
    if (originCity.trim().toLowerCase() === destCity.trim().toLowerCase()) {
      setValidationError('Source and Destination locations should be different.');
      return;
    }

    setValidationError(null);
    const criteria: IntelligentLoadSearchCriteria = {
      originCity: originCity.trim(),
      destCity: destCity.trim(),
      vehicleType,
      netWeightMt: parsedNetWeight,
      functionality,
      truckLength,
      wheels,
      material: material.trim(),
      includeReturn,
    };

    if (onApplyCriteria) {
      onApplyCriteria(criteria);
    } else {
      void runSearch(criteria);
    }
  };

  const handleShowAllOpenLoads = () => {
    setOriginCity('');
    setDestCity('');
    setVehicleType('all');
    setNetWeightStr('');
    setFunctionality('any');
    setTruckLength('');
    setWheels('');
    setMaterial('');
    setIncludeReturn(true);
    setSelectedFleetId('');
    setValidationError(null);
    setTouchedSubmit(false);
    if (onResetAll) {
      onResetAll();
    } else {
      void runSearch({
        originCity: '',
        destCity: '',
        vehicleType: 'all',
        netWeightMt: 0,
        functionality: 'any',
        truckLength: '',
        wheels: '',
        material: '',
        includeReturn: true,
      });
    }
  };

  const applyFleetPreset = (vehId: string) => {
    setSelectedFleetId(vehId);
    const v = fleetVehicles.find((item) => item.id === vehId);
    if (!v) return;
    if (v.availableCity && !originCity.trim()) setOriginCity(v.availableCity);
    if (v.preferredDest && !destCity.trim()) setDestCity(v.preferredDest);
    setVehicleType(mapCategoryToBodyFamily(v.category));
    setNetWeightStr(String(v.capacityMt));
    const len = extractLengthOption(v.category);
    if (len) setTruckLength(len);
    setValidationError(null);
  };

  const applySuggestedToFinder = (rec: RecommendedLoad) => {
    const { load } = rec;
    const bodyFam = mapCategoryToBodyFamily(
      rec.fleetMatch?.category || load.vehicleType
    );
    const weight = rec.fleetMatch?.capacityMt || Math.max(load.weightMt, 9);
    const nextCriteria: IntelligentLoadSearchCriteria = {
      originCity: load.originCity,
      destCity: load.destCity,
      vehicleType: bodyFam,
      netWeightMt: weight,
      functionality: 'any',
      truckLength: extractLengthOption(rec.fleetMatch?.category || load.vehicleType),
      wheels: '',
      material: '',
      includeReturn: true,
    };
    setOriginCity(nextCriteria.originCity);
    setDestCity(nextCriteria.destCity);
    setVehicleType(nextCriteria.vehicleType);
    setNetWeightStr(String(nextCriteria.netWeightMt));
    setTruckLength(nextCriteria.truckLength);
    setWheels('');
    setValidationError(null);
    setTouchedSubmit(false);
    if (onApplyCriteria) {
      onApplyCriteria(nextCriteria);
    } else {
      void runSearch(nextCriteria);
    }
    pushToast(
      `Applied ${load.originCity} → ${load.destCity} (${weight} MT) to Load Finder.`,
      'info'
    );
  };

  const swapRoute = () => {
    const prevO = originCity;
    const prevD = destCity;
    setOriginCity(prevD);
    setDestCity(prevO);
  };

  const optionalCount = [
    functionality !== 'any',
    Boolean(truckLength),
    Boolean(wheels),
    Boolean(material.trim()),
    !includeReturn,
  ].filter(Boolean).length;

  const fullBoardUrl = (() => {
    const qs = new URLSearchParams();
    if (originCity.trim()) qs.set('origin', originCity.trim());
    if (destCity.trim()) qs.set('dest', destCity.trim());
    if (vehicleType && vehicleType !== 'all') qs.set('vehicleType', vehicleType);
    if (parsedNetWeight > 0) qs.set('netWeightMt', String(parsedNetWeight));
    if (functionality && functionality !== 'any') qs.set('functionality', functionality);
    if (truckLength) qs.set('truckLength', truckLength);
    if (wheels) qs.set('wheels', wheels);
    if (material.trim()) qs.set('material', material.trim());
    const str = qs.toString();
    return str ? `/transporter/loads?${str}` : '/transporter/loads';
  })();

  const isBusy = loading || externalSearching;
  const effectiveSummary = showInlineResults
    ? result
      ? {
          totalCount: result.totalCount,
          fallbackUsed: result.fallbackUsed,
          overweightExcludedCount: result.overweightExcludedCount,
        }
      : null
    : externalResultSummary;

  return (
    <section
      id="transporter-find-loads"
      className="mb-6 bg-white border border-[#e0e3e6] rounded-lg"
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <h2 className="font-display text-base font-bold text-[#001633] inline-flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-[#da7912] shrink-0" aria-hidden="true" />
              <span>Intelligent Load Finder</span>
            </h2>
            <span aria-hidden="true" className="text-[#c4c6cf]">·</span>
            <span className="text-xs text-[#44474e]">
              <strong className="text-[#ba1a1a]">*</strong> Mandatory route &amp; truck type · Optional specs refine fit
            </span>
          </div>
          <p className="text-xs text-[#44474e] mt-0.5">
            Enter source, destination, and truck type to match verified consignor loads and launch live bidding.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {user?.role === 'TRANSPORTER' &&
            originCity.trim() &&
            destCity.trim() &&
            originCity.trim().toLowerCase() !== destCity.trim().toLowerCase() &&
            (() => {
              const existingMatch = savedRoutes.find(
                (r) =>
                  r.originCity.trim().toLowerCase() === originCity.trim().toLowerCase() &&
                  r.destCity.trim().toLowerCase() === destCity.trim().toLowerCase()
              );
              const isAlertActive = Boolean(existingMatch?.alertsEnabled);
              const handleToggleAlert = async () => {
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
                      `Removed alert for ${originCity.trim()} → ${destCity.trim()}.`,
                      'info'
                    );
                  } else {
                    const res = await api<{ pref: RoutePreference; route: SavedFrequentRoute }>(
                      '/transporter/saved-routes',
                      {
                        method: 'POST',
                        body: JSON.stringify({
                          originCity: originCity.trim(),
                          destCity: destCity.trim(),
                          alertsEnabled: true,
                          pushEnabled: true,
                          includeReturnRoute: includeReturn,
                          vehicleTypes: vehicleType !== 'all' ? [vehicleType] : [],
                          minWeightMt: parsedNetWeight > 0 ? Math.max(1, Math.round(parsedNetWeight * 0.5)) : undefined,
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
                      `Push & route alerts enabled for ${originCity.trim()} → ${destCity.trim()}.`,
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
                  onClick={() => void handleToggleAlert()}
                  className={`h-9 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 ${
                    isAlertActive
                      ? 'bg-[#e6f4ec] border-[#218653]/40 text-[#218653]'
                      : 'bg-white border-[#c4c6cf] hover:border-[#001633] text-[#001633]'
                  }`}
                >
                  {isAlertActive ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <BellRing className="w-3.5 h-3.5 text-[#da7912]" />
                  )}
                  <span>{isAlertActive ? 'Route Alert Saved' : 'Alert Me on Route'}</span>
                </button>
              );
            })()}

          {showInlineResults ? (
            <Link
              to={fullBoardUrl}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3e608b] hover:text-[#001633] whitespace-nowrap shrink-0"
            >
              <span>Open Full Load Board</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => setFormOpen((v) => !v)}
              className="h-9 px-3 rounded-lg border border-[#c4c6cf] bg-[#f7f9fc] hover:bg-[#eceef1] text-xs font-semibold text-[#001633] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>{formOpen ? 'Hide Finder' : 'Edit Load Criteria'}</span>
              {formOpen ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Form Body */}
      {formOpen && (
        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4">
          {/* Quick Smart Prefill from Transporter's Verified Fleet */}
          {fleetVehicles.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#e0e3e6] text-xs">
              <div className="text-[#44474e]">
                <strong className="text-[#001633]">Quick Auto-Fill from Your Fleet:</strong>{' '}
                Select a registered truck to populate truck type, net tonnage &amp; length automatically.
              </div>
              <select
                aria-label="Auto-fill from your fleet"
                value={selectedFleetId}
                onChange={(e) => applyFleetPreset(e.target.value)}
                className="h-9 sm:w-72 px-2.5 rounded border border-[#c4c6cf] bg-[#f7f9fc] text-xs font-medium text-[#001633]"
              >
                <option value="">Choose a truck from your fleet (Optional)</option>
                {fleetVehicles.slice(0, 15).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.regNo} · {v.capacityMt} MT · {v.category}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Mandatory Fields Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3.5 items-start">
            {/* 1. Source Location * */}
            <div className="lg:col-span-3">
              <LocationPicker
                id="finder-origin-city"
                label="Source Location *"
                value={originCity}
                onChange={(val) => {
                  setOriginCity(val);
                  if (validationError) setValidationError(null);
                }}
                placeholder="City, district, or state..."
              />
              {touchedSubmit && !originCity.trim() && (
                <p className="mt-1 text-[11px] text-[#ba1a1a]">Source location is mandatory.</p>
              )}
            </div>

            {/* Swap Button */}
            <div className="hidden lg:flex lg:col-span-1 justify-center pt-6">
              <button
                type="button"
                onClick={swapRoute}
                title="Swap Source and Destination"
                aria-label="Swap Source and Destination"
                className="h-11 w-10 rounded-lg border border-[#c4c6cf] hover:border-[#001633] bg-[#f7f9fc] flex items-center justify-center text-[#3e608b] cursor-pointer"
              >
                <ArrowLeftRight className="w-4 h-4" />
              </button>
            </div>

            {/* 2. Destination Location * */}
            <div className="lg:col-span-3">
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="finder-dest-city"
                  className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]"
                >
                  Destination Location <span className="text-[#ba1a1a]">*</span>
                </label>
                <button
                  type="button"
                  onClick={swapRoute}
                  className="lg:hidden inline-flex items-center gap-1 text-[11px] font-semibold text-[#3e608b] hover:text-[#001633] cursor-pointer"
                >
                  <ArrowLeftRight className="w-3 h-3" />
                  <span>Swap</span>
                </button>
              </div>
              <LocationPicker
                id="finder-dest-city"
                value={destCity}
                onChange={(val) => {
                  setDestCity(val);
                  if (validationError) setValidationError(null);
                }}
                placeholder="City, district, or state..."
              />
              {touchedSubmit && !destCity.trim() && (
                <p className="mt-1 text-[11px] text-[#ba1a1a]">Destination location is mandatory.</p>
              )}
            </div>

            {/* 3. Truck Type * */}
            <div className="lg:col-span-3">
              <label
                htmlFor="finder-body-type"
                className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5"
              >
                Truck Type <span className="text-[#ba1a1a]">*</span>
              </label>
              <select
                id="finder-body-type"
                value={vehicleType}
                onChange={(e) => {
                  const val = e.target.value;
                  setVehicleType(val);
                  const presetMt = VEHICLE_DEFAULT_PASSING_MT[val];
                  if (presetMt) {
                    setNetWeightStr(String(presetMt));
                    const len = extractLengthOption(val);
                    if (len) setTruckLength(len);
                  }
                  if (validationError) setValidationError(null);
                }}
                className={`w-full h-11 px-2.5 rounded border bg-white text-sm text-[#191c1e] focus:outline-none focus:ring-2 ${
                  touchedSubmit && (!vehicleType || vehicleType === 'all')
                    ? 'border-[#ba1a1a] focus:ring-[#ba1a1a]'
                    : 'border-[#c4c6cf] focus:ring-[#3e608b]'
                }`}
              >
                <optgroup label="Body Categories (Quick Match)">
                  {BODY_FAMILY_FILTER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </optgroup>
                {VEHICLE_TYPE_GROUPS.map((grp) => (
                  <optgroup key={grp.label} label={grp.label}>
                    {grp.options.map((o) => (
                      <option key={o.label} value={o.label}>
                        {o.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              {touchedSubmit && (!vehicleType || vehicleType === 'all') && (
                <p className="mt-1 text-[11px] text-[#ba1a1a]">Select a truck type.</p>
              )}
            </div>

            {/* 4. Net Weight in Tons (Optional) */}
            <div className="lg:col-span-2">
              <label
                htmlFor="finder-net-weight"
                className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5"
              >
                Net Weight <span className="font-normal normal-case">(Tons, Opt.)</span>
              </label>
              <div className="flex">
                <input
                  id="finder-net-weight"
                  type="number"
                  min={1}
                  max={60}
                  step="0.5"
                  value={netWeightStr}
                  onChange={(e) => {
                    setNetWeightStr(e.target.value);
                    if (validationError) setValidationError(null);
                  }}
                  placeholder="Optional"
                  className="w-full h-11 px-3 rounded-l border border-[#c4c6cf] bg-white text-sm font-semibold tabular-nums text-[#191c1e] focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
                />
                <span className="inline-flex items-center px-2.5 h-11 rounded-r border border-l-0 border-[#c4c6cf] bg-[#f7f9fc] text-xs font-bold text-[#44474e]">
                  MT
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {WEIGHT_PRESETS_MT.map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => {
                      setNetWeightStr(Number(netWeightStr) === w ? '' : String(w));
                      if (validationError) setValidationError(null);
                    }}
                    className={`px-1.5 py-0.5 rounded border text-[11px] font-semibold tabular-nums cursor-pointer ${
                      Number(netWeightStr) === w
                        ? 'bg-[#001633] border-[#001633] text-white'
                        : 'bg-[#f7f9fc] border-[#c4c6cf] text-[#44474e] hover:border-[#001633]'
                    }`}
                  >
                    {w}T
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Expandable Optional Requirements */}
          <div className="pt-2 border-t border-[#e0e3e6]">
            <button
              type="button"
              onClick={() => setOptionalExpanded((v) => !v)}
              className="w-full flex items-center justify-between gap-2 py-1 text-xs font-semibold text-[#001633] hover:text-[#3e608b] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <span>Optional Truck &amp; Cargo Requirements</span>
                <span className="text-[11px] font-normal text-[#44474e]">
                  Wheels · Functionality · Truck Length (ft) · Cargo Material · Return Loads
                  {optionalCount > 0 ? ` (${optionalCount} set)` : ''}
                </span>
              </span>
              {optionalExpanded ? (
                <ChevronUp className="w-4 h-4 text-[#44474e] shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[#44474e] shrink-0" />
              )}
            </button>

            {optionalExpanded && (
              <div className="pt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3.5 items-end">
                <div className="lg:col-span-3">
                  <label
                    htmlFor="finder-wheels"
                    className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5"
                  >
                    Wheels / Axle <span className="font-normal normal-case">(Optional)</span>
                  </label>
                  <select
                    id="finder-wheels"
                    value={wheels}
                    onChange={(e) => setWheels(e.target.value)}
                    className="w-full h-11 px-2.5 rounded border border-[#c4c6cf] bg-white text-sm text-[#191c1e] focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
                  >
                    {WHEELS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-4">
                  <label
                    htmlFor="finder-functionality"
                    className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5"
                  >
                    Functionality / Purpose <span className="font-normal normal-case">(Optional)</span>
                  </label>
                  <select
                    id="finder-functionality"
                    value={functionality}
                    onChange={(e) => setFunctionality(e.target.value)}
                    className="w-full h-11 px-2.5 rounded border border-[#c4c6cf] bg-white text-sm text-[#191c1e] focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
                  >
                    {FUNCTIONALITY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-2">
                  <label
                    htmlFor="finder-truck-length"
                    className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5"
                  >
                    Truck Length <span className="font-normal normal-case">(Opt.)</span>
                  </label>
                  <select
                    id="finder-truck-length"
                    value={truckLength}
                    onChange={(e) => setTruckLength(e.target.value)}
                    className="w-full h-11 px-2.5 rounded border border-[#c4c6cf] bg-white text-sm text-[#191c1e] focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
                  >
                    {TRUCK_LENGTH_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-3">
                  <label
                    htmlFor="finder-material"
                    className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5"
                  >
                    Required For / Cargo <span className="font-normal normal-case">(Opt.)</span>
                  </label>
                  <input
                    id="finder-material"
                    type="text"
                    value={material}
                    onChange={(e) => setMaterial(e.target.value)}
                    placeholder="Steel coils, FMCG, Cement..."
                    className="w-full h-11 px-3 rounded border border-[#c4c6cf] bg-white text-sm text-[#191c1e] focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
                  />
                </div>

                <div className="sm:col-span-2 lg:col-span-12">
                  <label className="inline-flex items-center gap-2 text-xs text-[#191c1e] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeReturn}
                      onChange={(e) => setIncludeReturn(e.target.checked)}
                      className="w-4 h-4 rounded border-[#c4c6cf] accent-[#001633]"
                    />
                    <span>
                      Also include return-trip loads ({destCity || 'Destination'} →{' '}
                      {originCity || 'Source'}) for backhaul utilization
                    </span>
                  </label>
                </div>
              </div>
            )}
          </div>

          {validationError && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-lg bg-[#ffdad6]/40 border border-[#ba1a1a]/30 text-xs text-[#ba1a1a] flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{validationError}</span>
            </div>
          )}

          {/* Action Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
            <div className="text-[11px] text-[#44474e]">
              {parsedNetWeight > 0
                ? `Matches loads ≤ ${parsedNetWeight} MT ranked by payload utilization & route score.`
                : 'Mandatory: Source, Destination & Truck Type · Net Weight (MT) optional.'}
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
              {(originCity || destCity || vehicleType !== 'all' || netWeightStr || optionalCount > 0) && (
                <button
                  type="button"
                  onClick={handleShowAllOpenLoads}
                  className="w-full sm:w-auto h-11 sm:h-10 px-3.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#44474e] hover:text-[#001633] inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>Browse All Loads</span>
                </button>
              )}
              <button
                type="submit"
                disabled={isBusy}
                className="w-full sm:w-auto h-11 sm:h-10 px-4 sm:px-5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                <Search className="w-4 h-4 shrink-0" />
                <span>{isBusy ? 'Matching Loads...' : 'Find Matching Loads'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Intelligent Weight Guidance Strip when on Board mode */}
      {!showInlineResults && effectiveSummary && (effectiveSummary.overweightExcludedCount ?? 0) > 0 && (
        <div className="px-4 sm:px-5 py-2.5 border-t border-[#e0e3e6] bg-[#f7f9fc] text-xs text-[#44474e] tabular-nums">
          Filtered out <strong className="text-[#001633]">{effectiveSummary.overweightExcludedCount}</strong>{' '}
          load(s) exceeding your <strong className="text-[#001633]">{parsedNetWeight} MT</strong> truck capacity.
        </div>
      )}

      {error && showInlineResults && (
        <div className="px-5 py-3 border-t border-[#e0e3e6] text-xs text-[#ba1a1a]">
          {error}
        </div>
      )}

      {showInlineResults && hasSearched && result && (
        <div className="border-t border-[#e0e3e6]">
          <div className="px-5 py-2.5 bg-[#f7f9fc] border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2 text-xs text-[#44474e]">
            <div className="tabular-nums">
              Found <strong className="text-[#001633]">{result.totalCount}</strong> matching load(s)
              {result.originCity || result.destCity ? (
                <span>
                  {' '}
                  for{' '}
                  <strong className="text-[#001633]">
                    {result.originCity || 'Any Source'} → {result.destCity || 'Any Destination'}
                  </strong>
                </span>
              ) : null}
              {result.netWeightMt ? (
                <span> · Max {result.netWeightMt} MT</span>
              ) : null}
              {(result.overweightExcludedCount ?? 0) > 0 ? (
                <span> · {result.overweightExcludedCount} overweight excluded</span>
              ) : null}
              {result.fallbackUsed && (
                <span> · Showing closest nearby corridor alternatives</span>
              )}
            </div>
            {(originCity || destCity || vehicleType !== 'all' || material || netWeightStr) && (
              <button
                type="button"
                onClick={handleShowAllOpenLoads}
                className="text-xs font-semibold text-[#3e608b] hover:underline cursor-pointer whitespace-nowrap"
              >
                Show All Open Loads
              </button>
            )}
          </div>

          {loading ? (
            <div className="p-6 text-center text-xs text-[#44474e]">
              Matching consignor loads and recommending verified trucks...
            </div>
          ) : result.items.length === 0 ? (
            <div className="p-8 text-center space-y-2.5">
              <Package className="w-7 h-7 text-[#74777f] mx-auto" />
              <div className="text-sm font-semibold text-[#001633]">
                No open consignor loads match this exact route, capacity &amp; truck filter
              </div>
              <p className="text-xs text-[#44474e]">
                Increase your net tonnage, clear optional filters, or view all open marketplace loads.
              </p>
              <Link
                to="/transporter/loads"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold"
              >
                <span>View All Open Loads</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          ) : (
            <div className="divide-y divide-[#e0e3e6]">
              {result.items.slice(0, 4).map((item) => {
                const { load } = item;
                return (
                  <div key={load.id} className="p-5 hover:bg-[#fcfdfe] transition-colors">
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#44474e]">
                          <span className="font-mono font-semibold text-[#3e608b]">{load.code}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-[#001633]">
                            {item.routeMatchType === 'EXACT_ROUTE'
                              ? 'Direct Route Match'
                              : item.routeMatchType === 'RETURN_CORRIDOR'
                              ? 'Return Corridor Load'
                              : 'Corridor Match'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums text-[#218653] font-semibold">
                            {item.matchScore}% match
                          </span>
                          {typeof item.payloadUtilizationPct === 'number' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums text-[#3e608b] font-semibold">
                                {item.payloadUtilizationPct}% truck capacity
                              </span>
                            </>
                          )}
                        </div>

                        <div className="font-display text-base font-bold text-[#001633] flex items-center gap-1.5">
                          <MapPin className="w-4 h-4 text-[#3e608b] shrink-0" />
                          <span>
                            {load.originCity} → {load.destCity}
                          </span>
                          <span className="text-xs font-normal text-[#44474e] tabular-nums">
                            ({load.distanceKm} km)
                          </span>
                        </div>

                        <div className="text-xs text-[#44474e] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-medium text-[#191c1e]">{load.material}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums font-semibold text-[#191c1e]">
                            {load.weightMt} MT
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{load.vehicleType}</span>
                          <span aria-hidden="true">·</span>
                          <span>{load.consignorName}</span>
                          <span aria-hidden="true">·</span>
                          <span>Loading {formatDateIN(load.loadingAt)}</span>
                        </div>
                      </div>

                      <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                        <div className="text-left sm:text-right">
                          <div className="text-[11px] text-[#74777f]">Consignor Target</div>
                          <div className="font-display text-lg font-bold text-[#001633] tabular-nums">
                            {formatINR(load.budgetPaise)}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => navigate(`/loads/${load.id}/negotiate`)}
                            className="h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <MessageSquare className="w-3.5 h-3.5 text-[#3e608b]" />
                            <span>Negotiate Live</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (onBidLoad) {
                                onBidLoad(load);
                              } else if (onSelectLoadForBid) {
                                onSelectLoadForBid(load.id);
                              } else {
                                setInternalBidLoad(load);
                              }
                            }}
                            className="h-9 px-3.5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <Gavel className="w-3.5 h-3.5" />
                            <span>{load.myLatestBid ? 'Update Bid' : 'Place Bid'}</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    <RecommendedTrucksInline
                      trucks={item.recommendedTrucks}
                      recommendedBodySummary={item.recommendedBodySummary}
                      originCity={load.originCity}
                      load={load}
                      onBidOwnTruck={(tr, targetLoad) => {
                        if (!targetLoad) return;
                        setInternalBidDefaultVehicleId(tr.id);
                        setInternalBidLoad(targetLoad);
                      }}
                      onBidPartnerTruck={(tr, targetLoad) => {
                        setPartnerBidTarget({
                          truck: truckToPartnerTarget(tr),
                          load: targetLoad ?? null,
                        });
                      }}
                      onOpenLoadRoom={(targetLoad) => navigate(`/loads/${targetLoad.id}/negotiate`)}
                    />
                  </div>
                );
              })}

              {result.items.length > 4 && (
                <div className="px-5 py-3 bg-[#f7f9fc] flex items-center justify-between text-xs">
                  <span className="text-[#44474e] tabular-nums">
                    Showing top 4 of {result.items.length} matching loads
                  </span>
                  <Link
                    to={fullBoardUrl}
                    className="font-semibold text-[#3e608b] hover:underline whitespace-nowrap"
                  >
                    See All {result.items.length} Matching Loads →
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* Bottom Search Summary: Available Trucks Ready at Source (Own Fleet + Outside Partner Trucks) */}
          {result.matchedTrucksSummary &&
            (result.matchedTrucksSummary.ownFleet.length > 0 ||
              result.matchedTrucksSummary.partnerFleet.length > 0 ||
              result.matchedTrucksSummary.excludedUnavailableCount > 0) && (
              <div className="border-t border-[#e0e3e6] p-5 bg-[#f7f9fc] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-bold text-[#001633] inline-flex items-center gap-1.5">
                      <Truck className="w-4 h-4 text-[#3e608b]" />
                      <span>
                        Available Trucks at {result.originCity || 'Source'} Matching Specs
                      </span>
                    </h3>
                    <p className="text-[11px] text-[#44474e]">
                      Only operational &ldquo;Available&rdquo; trucks ready for loading are shown
                      {result.matchedTrucksSummary.excludedUnavailableCount > 0
                        ? ` · Excluded ${result.matchedTrucksSummary.excludedUnavailableCount} truck(s) currently unloading (${result.matchedTrucksSummary.unloadingCount}) or under repair (${result.matchedTrucksSummary.underRepairCount})`
                        : ''}
                      .
                    </p>
                  </div>
                  <Link
                    to={`/consignor/trucks${result.originCity ? `?city=${encodeURIComponent(result.originCity)}` : ''}`}
                    className="text-xs font-semibold text-[#3e608b] hover:underline whitespace-nowrap"
                  >
                    Open Full Find Trucks Directory →
                  </Link>
                </div>

                <RecommendedTrucksInline
                  trucks={[
                    ...result.matchedTrucksSummary.ownFleet,
                    ...result.matchedTrucksSummary.partnerFleet,
                  ]}
                  recommendedBodySummary={
                    [
                      result.vehicleType && result.vehicleType !== 'all' ? result.vehicleType : null,
                      result.wheels || null,
                      result.netWeightMt ? `${result.netWeightMt} MT` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Source-ready verified fleet'
                  }
                  originCity={result.originCity || 'Origin'}
                  load={result.items[0]?.load}
                  onBidOwnTruck={(tr) => {
                    const topLoad = result.items[0]?.load;
                    if (!topLoad) {
                      navigate('/transporter/loads');
                      return;
                    }
                    setInternalBidDefaultVehicleId(tr.id);
                    setInternalBidLoad(topLoad);
                  }}
                  onBidPartnerTruck={(tr) => {
                    setPartnerBidTarget({
                      truck: truckToPartnerTarget(tr),
                      load: result.items[0]?.load ?? null,
                    });
                  }}
                  onOpenLoadRoom={(targetLoad) => navigate(`/loads/${targetLoad.id}/negotiate`)}
                />
              </div>
            )}
        </div>
      )}
      {/* Intelligent Suggested for You Section (cross-referencing Fleet Types, Historical Route Preferences & Live Vehicle Location) */}
      {showSuggestedForYou && user?.role === 'TRANSPORTER' && (
        <div className="border-t border-[#e0e3e6] bg-[#fcfdfe]">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2 bg-[#f7f9fc]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <h3 className="font-display text-sm font-bold text-[#001633] inline-flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-[#da7912] shrink-0" aria-hidden="true" />
                  <span>Suggested for You</span>
                </h3>
                {suggestedLoads[0]?.predictedPrimaryRoute && (
                  <>
                    <span aria-hidden="true" className="text-[#c4c6cf]">·</span>
                    <span className="text-xs font-semibold text-[#001633]">
                      Primary Lane: {suggestedLoads[0].predictedPrimaryRoute}
                    </span>
                  </>
                )}
              </div>
              <p className="text-xs text-[#44474e] mt-0.5">
                Cross-referenced from your registered fleet types, historical route preferences &amp; current vehicle GPS locations.
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {suggestedLoads.length > 3 && suggestionsExpanded && (
                <button
                  type="button"
                  onClick={() => setShowAllSuggestions((v) => !v)}
                  className="text-xs font-semibold text-[#3e608b] hover:underline cursor-pointer whitespace-nowrap"
                >
                  {showAllSuggestions ? 'Show Top 3' : `Show All (${suggestedLoads.length})`}
                </button>
              )}
              <button
                type="button"
                onClick={() => setSuggestionsExpanded((v) => !v)}
                className="h-8 px-2.5 rounded border border-[#c4c6cf] bg-white hover:bg-[#eceef1] text-xs font-semibold text-[#001633] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <span>{suggestionsExpanded ? 'Hide' : 'Show'}</span>
                {suggestionsExpanded ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {suggestionsExpanded && (
            <div className="p-4 sm:p-5 space-y-4">
              {/* Live Cross-Reference Context Summary */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs bg-white border border-[#e0e3e6] rounded-lg p-3">
                <div className="flex items-start gap-2 min-w-0">
                  <Truck className="w-3.5 h-3.5 text-[#3e608b] mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-[0.07em] text-[#74777f]">
                      Registered Fleet Types
                    </div>
                    <div className="text-[#191c1e] font-medium truncate">
                      {allFleetVehicles.length > 0
                        ? Array.from(
                            new Set(allFleetVehicles.map((v) => `${v.category.split('(')[0].trim()} (${v.capacityMt}T)`))
                          )
                            .slice(0, 2)
                            .join(', ') +
                          (allFleetVehicles.length > 2 ? ` +${allFleetVehicles.length - 2} more` : '')
                        : routePref?.vehicleTypes?.length
                        ? routePref.vehicleTypes.join(', ')
                        : 'Add truck in Manage Fleet'}
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-2 min-w-0">
                  <Navigation className="w-3.5 h-3.5 text-[#3e608b] mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-[0.07em] text-[#74777f]">
                      Historical Route Preferences
                    </div>
                    <div className="text-[#191c1e] font-medium truncate">
                      {savedRoutes.length > 0
                        ? `${savedRoutes[0].originCity} → ${savedRoutes[0].destCity}${
                            savedRoutes.length > 1 ? ` +${savedRoutes.length - 1} saved` : ''
                          }`
                        : routePref?.primaryOriginCity && routePref?.primaryDestCity
                        ? `${routePref.primaryOriginCity} → ${routePref.primaryDestCity}`
                        : 'Save routes for alerts & backhauls'}
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-2 min-w-0">
                  <MapPin className="w-3.5 h-3.5 text-[#3e608b] mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-[0.07em] text-[#74777f]">
                      Current Vehicle Locations
                    </div>
                    <div className="text-[#191c1e] font-medium truncate">
                      {(() => {
                        const located = allFleetVehicles.filter(
                          (v) => v.currentLocationLabel || v.availableCity
                        );
                        if (located.length === 0) return 'Update truck GPS in Dispatch';
                        const first = located[0];
                        return `${first.regNo} @ ${first.currentLocationLabel || first.availableCity}${
                          located.length > 1 ? ` (+${located.length - 1} fleet)` : ''
                        }`;
                      })()}
                    </div>
                  </div>
                </div>
              </div>

              {loadingSuggestions ? (
                <div className="py-6 text-center text-xs text-[#44474e]">
                  Cross-referencing your registered fleet, route history &amp; live GPS locations...
                </div>
              ) : suggestedLoads.length === 0 ? (
                <div className="py-6 text-center text-xs text-[#44474e]">
                  No open loads currently available to suggest. Check back as factory consignors publish new spot loads.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                  {(showAllSuggestions ? suggestedLoads : suggestedLoads.slice(0, 3)).map((rec) => {
                    const { load } = rec;
                    return (
                      <div
                        key={load.id}
                        className="bg-white border border-[#e0e3e6] hover:border-[#3e608b] rounded-lg p-4 flex flex-col justify-between gap-3 transition-colors"
                      >
                        <div className="space-y-2.5">
                          {/* Top Meta & Score */}
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-1.5 min-w-0 truncate">
                              <span className="font-mono font-semibold text-[#3e608b]">
                                {load.code}
                              </span>
                              <span aria-hidden="true" className="text-[#c4c6cf]">·</span>
                              <span className="font-bold text-[#218653] tabular-nums">
                                {rec.matchScore}% Match
                              </span>
                            </div>
                            <span className="text-[11px] font-semibold text-[#001633] tabular-nums shrink-0">
                              {rec.signalCount ?? 0}/3 signals
                            </span>
                          </div>

                          {/* Lane + Budget */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-display text-sm font-bold text-[#001633] truncate">
                                {load.originCity} → {load.destCity}
                              </div>
                              <div className="text-[11px] text-[#44474e] tabular-nums">
                                {load.distanceKm} km · {load.weightMt} MT · {load.material}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-display text-base font-bold text-[#001633] tabular-nums">
                                {formatINR(load.budgetPaise)}
                              </div>
                              <div className="text-[10px] text-[#74777f]">
                                {formatDateIN(load.loadingAt)}
                              </div>
                            </div>
                          </div>

                          {/* 3-Signal Cross-Reference Breakdown */}
                          <div className="bg-[#f7f9fc] rounded-md p-2.5 space-y-1.5 text-[11px]">
                            <div className="flex items-start gap-1.5">
                              <Truck
                                className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                                  rec.fleetMatch?.matched ? 'text-[#218653]' : 'text-[#74777f]'
                                }`}
                              />
                              <span
                                className={
                                  rec.fleetMatch?.matched
                                    ? 'text-[#001633] font-medium'
                                    : 'text-[#44474e]'
                                }
                              >
                                {rec.fleetMatch?.summary || load.vehicleType}
                              </span>
                            </div>
                            <div className="flex items-start gap-1.5">
                              <Navigation
                                className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                                  rec.routePreferenceMatch?.matched
                                    ? 'text-[#218653]'
                                    : 'text-[#74777f]'
                                }`}
                              />
                              <span
                                className={
                                  rec.routePreferenceMatch?.matched
                                    ? 'text-[#001633] font-medium'
                                    : 'text-[#44474e]'
                                }
                              >
                                {rec.routePreferenceMatch?.summary || 'Outside saved routes'}
                              </span>
                            </div>
                            <div className="flex items-start gap-1.5">
                              <MapPin
                                className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                                  rec.locationMatch?.matched ? 'text-[#218653]' : 'text-[#74777f]'
                                }`}
                              />
                              <span
                                className={
                                  rec.locationMatch?.matched
                                    ? 'text-[#001633] font-medium'
                                    : 'text-[#44474e]'
                                }
                              >
                                {rec.locationMatch?.summary || 'No live GPS posted'}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Card Actions */}
                        <div className="pt-2 border-t border-[#e0e3e6] flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => applySuggestedToFinder(rec)}
                            className="h-9 px-2.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                            title="Populate Intelligent Load Finder with this route & truck"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5 text-[#3e608b]" />
                            <span>Match Similar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => navigate(`/loads/${load.id}/negotiate`)}
                            className="h-9 px-2.5 rounded-lg border border-[#3e608b] bg-white hover:bg-[#f4f8ff] text-xs font-semibold text-[#3e608b] inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                            title="Open 2-way intelligent live negotiation room"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>Live Room</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (onBidLoad) {
                                onBidLoad(load);
                              } else if (onSelectLoadForBid) {
                                onSelectLoadForBid(load.id);
                              } else {
                                setInternalBidLoad(load);
                              }
                            }}
                            className="flex-1 min-w-[110px] h-9 px-3 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <Gavel className="w-3.5 h-3.5" />
                            <span>{load.myLatestBid ? 'Update Bid' : 'Place Bid'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <PlaceBidModal
        load={internalBidLoad}
        open={Boolean(internalBidLoad)}
        onClose={() => {
          setInternalBidLoad(null);
          setInternalBidDefaultVehicleId(undefined);
        }}
        fleetVehicles={fleetVehicles}
        defaultVehicleId={internalBidDefaultVehicleId ?? (selectedFleetId || undefined)}
        onSubmitted={() => {
          void fetchSuggestions();
          if (showInlineResults && lastSearchedCriteriaRef.current) {
            void runSearch(lastSearchedCriteriaRef.current);
          }
        }}
      />

      <PartnerTruckBidModal
        open={Boolean(partnerBidTarget)}
        truck={partnerBidTarget?.truck ?? null}
        load={partnerBidTarget?.load ?? null}
        onClose={() => setPartnerBidTarget(null)}
        onUpdated={() => {
          if (showInlineResults && lastSearchedCriteriaRef.current) {
            void runSearch(lastSearchedCriteriaRef.current);
          }
        }}
      />
    </section>
  );
}
