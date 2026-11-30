import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
} from '@vis.gl/react-google-maps';
import {
  ArrowLeftRight,
  ArrowRight,
  Calendar,
  Compass,
  Crosshair,
  Filter,
  Gavel,
  MapPin,
  MessageSquare,
  Phone,
  RotateCcw,
  Route,
  Send,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { LocationPicker } from '../components/LocationPicker';
import { PaginationBar } from '../components/PaginationBar';
import {
  PartnerTruckBidModal,
  truckToPartnerTarget,
} from '../components/PartnerTruckBidModal';
import { RatingStars } from '../components/RatingStars';
import { SkeletonBlock } from '../components/Skeleton';
import { StatusBadge, VerifiedStamp } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { WHEELS_OPTIONS } from '../components/TransporterLoadFinder';
import { VehicleCategorySelect } from '../components/VehicleCategorySelect';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { useRouter } from '../lib/router';
import {
  formatDateIN,
  formatINR,
  type Load,
  type TruckDirectoryItem,
} from '../types';

export function FindTrucksPage() {
  const { user } = useAuth();
  const { navigate } = useRouter();
  const { pushToast } = useToast();

  const initialCity =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('city') || ''
      : '';
  const initialDest =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('dest') || ''
      : '';

  const [mode, setMode] = useState<'nearby' | 'directory'>('nearby');
  const [trucks, setTrucks] = useState<TruckDirectoryItem[]>([]);
  const [nearbyMeta, setNearbyMeta] = useState<{
    originCity: string;
    destCity?: string;
    originLat: number;
    originLng: number;
    radiusKm: number;
    withinRadiusCount: number;
    routeMatchedCount?: number;
    excludedUnavailableCount?: number;
    unloadingCount?: number;
    underRepairCount?: number;
    fallbackUsed: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  const [originHub, setOriginHub] = useState(initialCity || 'Mumbai');
  const [destHub, setDestHub] = useState(initialDest || 'Pune');
  const [radiusKm, setRadiusKm] = useState(10);
  const [customCoords, setCustomCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [mapsKey, setMapsKey] = useState('');

  const [city, setCity] = useState(initialCity);
  const [dest, setDest] = useState(initialDest);
  const [vehicleType, setVehicleType] = useState('all');
  const [wheels, setWheels] = useState('');
  const [minCapacity, setMinCapacity] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sort, setSort] = useState<'earliest' | 'capacity' | 'rate'>('earliest');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selectedTruck, setSelectedTruck] = useState<TruckDirectoryItem | null>(null);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [partnerBidTruck, setPartnerBidTruck] = useState<TruckDirectoryItem | null>(null);

  const [myOpenLoads, setMyOpenLoads] = useState<Load[]>([]);
  const [quoteTruck, setQuoteTruck] = useState<TruckDirectoryItem | null>(null);
  const [quoteLoadId, setQuoteLoadId] = useState('');
  const [quoteAmountRupees, setQuoteAmountRupees] = useState('50000');
  const [quoteAdvancePercent, setQuoteAdvancePercent] = useState('15');
  const [quoteNote, setQuoteNote] = useState('');
  const [sendingQuote, setSendingQuote] = useState(false);

  useEffect(() => {
    const buildKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
    if (buildKey && !buildKey.includes('YOUR_GOOGLE_MAPS_API_KEY')) {
      setMapsKey(buildKey);
    } else {
      api<{ apiKey: string }>('/maps/config')
        .then((res) => {
          if (res.apiKey && !res.apiKey.includes('YOUR_GOOGLE_MAPS_API_KEY')) {
            setMapsKey(res.apiKey);
          }
        })
        .catch(() => {});
    }

    if (user?.role === 'CONSIGNOR') {
      api<Load[]>('/loads/mine')
        .then((mine) => {
          const open = mine.filter((l) => l.status === 'OPEN' || l.status === 'NEGOTIATING');
          setMyOpenLoads(open);
          if (open[0]) {
            setQuoteLoadId(open[0].id);
            setQuoteAmountRupees(String(Math.round(open[0].budgetPaise / 100)));
          }
        })
        .catch(() => {});
    }
  }, [user?.role]);

  const routePairMissing = mode === 'nearby' && (!originHub.trim() || !destHub.trim());

  const loadTrucks = useCallback(async () => {
    if (mode === 'nearby' && (!originHub.trim() || !destHub.trim())) {
      setTrucks([]);
      setNearbyMeta(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      if (mode === 'nearby') {
        const qs = new URLSearchParams({
          originCity: originHub.trim(),
          destCity: destHub.trim(),
          radiusKm: String(radiusKm),
        });
        if (customCoords) {
          qs.set('lat', String(customCoords.lat));
          qs.set('lng', String(customCoords.lng));
        }
        if (vehicleType && vehicleType !== 'all') qs.set('vehicleType', vehicleType);
        if (wheels) qs.set('wheels', wheels);
        if (minCapacity && Number(minCapacity) > 0) qs.set('minCapacity', minCapacity);

        const res = await api<{
          originCity: string;
          destCity?: string;
          originLat: number;
          originLng: number;
          radiusKm: number;
          withinRadiusCount: number;
          routeMatchedCount?: number;
          excludedUnavailableCount?: number;
          unloadingCount?: number;
          underRepairCount?: number;
          trucks: TruckDirectoryItem[];
          fallbackUsed: boolean;
        }>(`/trucks/nearby?${qs.toString()}`);

        setTrucks(res.trucks);
        setNearbyMeta({
          originCity: res.originCity,
          destCity: res.destCity,
          originLat: res.originLat,
          originLng: res.originLng,
          radiusKm: res.radiusKm,
          withinRadiusCount: res.withinRadiusCount,
          routeMatchedCount: res.routeMatchedCount,
          excludedUnavailableCount: res.excludedUnavailableCount,
          unloadingCount: res.unloadingCount,
          underRepairCount: res.underRepairCount,
          fallbackUsed: res.fallbackUsed,
        });
        setPage(1);
      } else {
        const qs = new URLSearchParams();
        if (city.trim()) qs.set('city', city.trim());
        if (dest.trim()) qs.set('dest', dest.trim());
        if (vehicleType && vehicleType !== 'all') qs.set('vehicleType', vehicleType);
        if (wheels) qs.set('wheels', wheels);
        if (minCapacity && Number(minCapacity) > 0) qs.set('minCapacity', minCapacity);
        if (dateFrom) qs.set('dateFrom', dateFrom);
        if (dateTo) qs.set('dateTo', dateTo);
        qs.set('sort', sort);
        const data = await api<TruckDirectoryItem[]>(`/trucks?${qs.toString()}`);
        setTrucks(data);
        setNearbyMeta(null);
        setPage(1);
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [
    mode,
    originHub,
    destHub,
    radiusKm,
    customCoords,
    city,
    dest,
    vehicleType,
    wheels,
    minCapacity,
    dateFrom,
    dateTo,
    sort,
    pushToast,
  ]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadTrucks();
    }, 180);
    return () => clearTimeout(timer);
  }, [loadTrucks]);

  useEffect(() => {
    const es = new EventSource('/api/events');
    es.addEventListener('booking:updated', () => void loadTrucks());
    es.addEventListener('load:engaged', () => void loadTrucks());
    es.addEventListener('truck-bid:new', () => void loadTrucks());
    es.addEventListener('truck-bid:accepted', () => void loadTrucks());
    return () => es.close();
  }, [loadTrucks]);

  const detectBrowserGps = () => {
    if (!navigator.geolocation) {
      pushToast('Browser geolocation unavailable; using selected origin hub.', 'info');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCustomCoords({
          lat: Number(pos.coords.latitude.toFixed(5)),
          lng: Number(pos.coords.longitude.toFixed(5)),
        });
        pushToast('Captured live source GPS coordinates for route proximity match.', 'success');
      },
      () => {
        pushToast('Location permission denied; using hub coordinates instead.', 'info');
      }
    );
  };

  const resetFilters = () => {
    setOriginHub('Mumbai');
    setDestHub('Pune');
    setRadiusKm(10);
    setCustomCoords(null);
    setCity('');
    setDest('');
    setVehicleType('all');
    setWheels('');
    setMinCapacity('');
    setDateFrom('');
    setDateTo('');
    setSort('earliest');
  };

  const hasFilters = Boolean(
    city.trim() || dest.trim() || vehicleType !== 'all' || wheels || minCapacity || dateFrom || dateTo
  );

  const pagedTrucks = useMemo(() => {
    const start = (page - 1) * pageSize;
    return trucks.slice(start, start + pageSize);
  }, [trucks, page, pageSize]);

  const openPostLoadForTruck = (truck: TruckDirectoryItem) => {
    const qs = new URLSearchParams({
      origin: (mode === 'nearby' && originHub.trim()) || truck.availableCity,
      dest:
        (mode === 'nearby' && destHub.trim()) ||
        (truck.preferredDest === 'Any Corridor' ? 'Pune' : truck.preferredDest),
      vehicleType: truck.category,
      weightMt: String(truck.capacityMt),
    });
    navigate(`/consignor/post-load?${qs.toString()}`);
  };

  const openQuoteModal = (truck: TruckDirectoryItem) => {
    if (user?.role === 'TRANSPORTER') {
      setSelectedTruck(truck);
      return;
    }
    if (myOpenLoads.length === 0) {
      openPostLoadForTruck(truck);
      return;
    }
    setQuoteTruck(truck);
    const activeOrigin = (mode === 'nearby' ? originHub : city).trim().toLowerCase();
    const activeDest = (mode === 'nearby' ? destHub : dest).trim().toLowerCase();
    const routeMatchedLoad = myOpenLoads.find(
      (l) =>
        (!activeOrigin || l.originCity.toLowerCase() === activeOrigin) &&
        (!activeDest || l.destCity.toLowerCase() === activeDest)
    );
    const chosen = routeMatchedLoad || myOpenLoads[0];
    setQuoteLoadId(chosen.id);
    setQuoteAmountRupees(String(Math.round((truck.indicativeRatePaise || chosen.budgetPaise) / 100)));
    setQuoteAdvancePercent('15');
    setQuoteNote(
      `Route-matched quotation (${chosen.originCity} → ${chosen.destCity} · ${
        truck.distanceFromSourceKm !== undefined
          ? `${truck.distanceFromSourceKm.toFixed(1)} km from ${originHub}`
          : truck.availableCity
      })`
    );
  };

  const submitQuotation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quoteTruck || !quoteLoadId) return;
    const paise = Math.round(Number(quoteAmountRupees) * 100);
    if (!paise || paise <= 0) {
      pushToast('Enter a valid quotation amount.', 'error');
      return;
    }
    const advPct = Number(quoteAdvancePercent);
    if (!Number.isInteger(advPct) || advPct < 1 || advPct > 100) {
      pushToast('Escrow advance percentage must be a whole number between 1% and 100%.', 'error');
      return;
    }
    setSendingQuote(true);
    try {
      await api(`/loads/${quoteLoadId}/quote-truck`, {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: quoteTruck.id,
          amountPaise: paise,
          advancePercent: advPct,
          note: quoteNote,
        }),
      });
      pushToast(
        `Bid quotation (${advPct}% advance) sent to ${quoteTruck.ownerContactName || quoteTruck.ownerName} (${quoteTruck.ownerPhone}).`,
        'success'
      );
      setQuoteTruck(null);
      navigate(`/loads/${quoteLoadId}/negotiate`);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSendingQuote(false);
    }
  };

  const renderFilterFields = () => (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
      <LocationPicker
        id="find-trucks-dir-city"
        label="Available City / District"
        value={city}
        onChange={setCity}
        allowAll
        allLabel="All Source Locations"
        placeholder="Search state, district, or city..."
      />

      <LocationPicker
        id="find-trucks-dir-dest"
        label="Preferred Dest / District"
        value={dest}
        onChange={setDest}
        allowAll
        allLabel="All Destinations"
        placeholder="Search state, district, or city..."
      />

      <VehicleCategorySelect
        id="find-trucks-vehicle-body"
        label="Vehicle Body"
        value={vehicleType}
        onChange={setVehicleType}
        allowAll
        allLabel="All Truck Types"
      />

      <div>
        <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
          Wheels / Axle
        </label>
        <select
          value={wheels}
          onChange={(e) => setWheels(e.target.value)}
          className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm bg-white"
        >
          {WHEELS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
          Min Capacity (MT)
        </label>
        <input
          type="number"
          min={1}
          max={45}
          value={minCapacity}
          onChange={(e) => setMinCapacity(e.target.value)}
          placeholder="e.g. 16"
          className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm tabular-nums"
        />
      </div>

      <div>
        <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
          Ready From
        </label>
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm"
        />
      </div>

      <div>
        <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
          Sort By
        </label>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as 'earliest' | 'capacity' | 'rate')}
          className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm bg-white"
        >
          <option value="earliest">Earliest Available</option>
          <option value="rate">Lowest Indicative Rate</option>
          <option value="capacity">Highest Capacity (MT)</option>
        </select>
      </div>
    </div>
  );

  return (
    <DashboardShell
      title="Find Verified Trucks · Route & GPS Proximity Matcher"
      subtitle="Search with both Source and Destination to predict route-matched trucks from GPS route history & usual corridors within 5–50 km."
      actions={
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-lg border border-[#c4c6cf] bg-white p-0.5">
            <button
              type="button"
              onClick={() => setMode('nearby')}
              className={`px-3 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                mode === 'nearby' ? 'bg-[#001633] text-white' : 'text-[#44474e]'
              }`}
            >
              GPS Route Match (5–50 km)
            </button>
            <button
              type="button"
              onClick={() => setMode('directory')}
              className={`px-3 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                mode === 'directory' ? 'bg-[#001633] text-white' : 'text-[#44474e]'
              }`}
            >
              All Corridor Fleet
            </button>
          </div>
          {mode === 'directory' && (
            <button
              type="button"
              onClick={() => setMobileFiltersOpen(true)}
              className="lg:hidden inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg border border-[#c4c6cf] bg-white text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
            >
              <Filter className="w-3.5 h-3.5 text-[#3e608b]" />
              <span>Filter Fleet{hasFilters ? ' (Active)' : ''}</span>
            </button>
          )}
          {user?.role === 'CONSIGNOR' ? (
            <button
              type="button"
              onClick={() =>
                navigate(
                  `/consignor/post-load?origin=${encodeURIComponent(originHub.trim())}&dest=${encodeURIComponent(
                    destHub.trim()
                  )}`
                )
              }
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs sm:text-sm font-semibold whitespace-nowrap cursor-pointer"
            >
              <span>Post Load ({originHub || 'Source'} → {destHub || 'Dest'})</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => navigate('/transporter/loads')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs sm:text-sm font-semibold whitespace-nowrap cursor-pointer"
            >
              <span>Open Live Load Board</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      }
    >
      {/* 5–50 km GPS Proximity + Route History Search Bar */}
      {mode === 'nearby' && (
        <div className="space-y-4 mb-6">
          <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
                <Compass className="w-4 h-4 text-[#218653]" />
                <span>Source → Destination GPS Route Proximity Search</span>
              </div>
              {nearbyMeta && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums">
                  <span className="font-semibold text-[#218653]">
                    {nearbyMeta.routeMatchedCount ?? nearbyMeta.withinRadiusCount} route-matched truck(s) within{' '}
                    {nearbyMeta.radiusKm} km ({nearbyMeta.originCity} → {nearbyMeta.destCity || 'Any'})
                  </span>
                  {Boolean(nearbyMeta.excludedUnavailableCount) && (
                    <span className="text-[#74777f]">
                      · {nearbyMeta.excludedUnavailableCount} excluded (
                      {nearbyMeta.unloadingCount ?? 0} unloading ·{' '}
                      {nearbyMeta.underRepairCount ?? 0} under repair)
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
              <LocationPicker
                id="find-trucks-nearby-origin"
                label="Source Loading City *"
                required
                value={originHub}
                onChange={(next) => {
                  setOriginHub(next);
                  setCustomCoords(null);
                }}
                placeholder="Search state, district, or city..."
              />

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="find-trucks-nearby-dest"
                    className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]"
                  >
                    Destination City *
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const prev = originHub;
                      setOriginHub(destHub);
                      setDestHub(prev);
                      setCustomCoords(null);
                    }}
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#3e608b] hover:text-[#001633] cursor-pointer"
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                    <span>Swap</span>
                  </button>
                </div>
                <LocationPicker
                  id="find-trucks-nearby-dest"
                  required
                  value={destHub}
                  onChange={setDestHub}
                  placeholder="Search state, district, or city..."
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Search Radius
                </label>
                <select
                  value={radiusKm}
                  onChange={(e) => setRadiusKm(Number(e.target.value))}
                  className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm bg-white"
                >
                  <option value={5}>Up to 5 km (Immediate Yard)</option>
                  <option value={10}>Up to 10 km (Hyperlocal)</option>
                  <option value={20}>Up to 20 km (City Belt)</option>
                  <option value={40}>Up to 40 km (District Corridor)</option>
                  <option value={50}>Up to 50 km (Industrial Corridor)</option>
                </select>
              </div>

              <VehicleCategorySelect
                id="nearby-vehicle-body"
                label="Vehicle Body"
                value={vehicleType}
                onChange={setVehicleType}
                allowAll
                allLabel="All Truck Types"
              />

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Wheels / Axle
                </label>
                <select
                  value={wheels}
                  onChange={(e) => setWheels(e.target.value)}
                  className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm bg-white"
                >
                  {WHEELS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Min Capacity (MT)
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={minCapacity}
                  onChange={(e) => setMinCapacity(e.target.value)}
                  placeholder="Any MT"
                  className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm tabular-nums"
                />
              </div>

              <button
                type="button"
                onClick={detectBrowserGps}
                className="h-11 px-3.5 rounded-lg border border-[#001633] bg-[#f7f9fc] hover:bg-[#d5e3ff]/40 text-xs font-semibold text-[#001633] inline-flex items-center justify-center gap-1.5 cursor-pointer sm:col-span-2 lg:col-span-6"
              >
                <Crosshair className="w-4 h-4 text-[#da7912]" />
                <span>{customCoords ? 'GPS Locked' : 'Use My Live GPS'}</span>
              </button>
            </div>

            {routePairMissing ? (
              <div className="p-3 rounded-lg bg-[#fff3e6] border border-[#ffb77d] text-xs text-[#001633]">
                Enter both <strong>Source Loading City</strong> and <strong>Destination City</strong>{' '}
                (for example, <strong>Maldah → Durgapur</strong>) so the system can read truck GPS
                route history endpoints and filter matching trucks within {radiusKm} km.
              </div>
            ) : nearbyMeta?.fallbackUsed ? (
              <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#afc7f3] text-xs text-[#001633]">
                No trucks with GPS history on{' '}
                <strong>
                  {originHub} → {destHub}
                </strong>{' '}
                were found inside <strong>{radiusKm} km</strong>. Showing closest route-matched or
                nearby corridor trucks below — try expanding the radius to 20 km, 40 km, or 50 km.
              </div>
            ) : null}
          </div>

          {/* Interactive Google Map of Source + Registered Trucks when API Key available */}
          {mapsKey && nearbyMeta && trucks.length > 0 && (
            <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-between text-xs">
                <span className="font-bold uppercase tracking-[0.08em] text-[#001633]">
                  Live GPS Fleet Radar · {nearbyMeta.originCity}
                </span>
                <span className="font-mono text-[#44474e] tabular-nums">
                  Origin: {nearbyMeta.originLat.toFixed(4)}°, {nearbyMeta.originLng.toFixed(4)}°
                </span>
              </div>
              <div className="w-full h-[280px]">
                <APIProvider apiKey={mapsKey} libraries={['marker']} language="en" region="IN">
                  <GoogleMap
                    mapId="DEMO_MAP_ID"
                    defaultCenter={{ lat: nearbyMeta.originLat, lng: nearbyMeta.originLng }}
                    defaultZoom={11}
                    gestureHandling="greedy"
                    className="w-full h-full"
                  >
                    <AdvancedMarker
                      position={{ lat: nearbyMeta.originLat, lng: nearbyMeta.originLng }}
                      title={`Loading Hub: ${nearbyMeta.originCity}`}
                    >
                      <Pin background="#001633" borderColor="#ffffff" glyphColor="#ffffff" />
                    </AdvancedMarker>
                    {trucks
                      .filter((t) => typeof t.currentLat === 'number' && typeof t.currentLng === 'number')
                      .map((t) => (
                        <AdvancedMarker
                          key={`pin-${t.id}`}
                          position={{ lat: t.currentLat!, lng: t.currentLng! }}
                          onClick={() => setSelectedTruck(t)}
                          title={`${t.regNo} (${t.distanceFromSourceKm?.toFixed(1)} km)`}
                        >
                          <div className="px-2 py-1 rounded bg-[#218653] border border-white text-white font-mono text-[10px] font-bold shadow">
                            {t.regNo} · {t.distanceFromSourceKm?.toFixed(1)} km
                          </div>
                        </AdvancedMarker>
                      ))}
                  </GoogleMap>
                </APIProvider>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Desktop Filter Bar for Directory Mode */}
      {mode === 'directory' && (
        <div className="hidden lg:block bg-white border border-[#e0e3e6] rounded-lg p-5 mb-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
              <Filter className="w-3.5 h-3.5 text-[#3e608b]" aria-hidden="true" />
              <span>Filter Available Fleet</span>
            </div>
            {hasFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3e608b] hover:text-[#001633] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Filters</span>
              </button>
            )}
          </div>

          {renderFilterFields()}
        </div>
      )}

      {/* Results */}
      {loading ? (
        <div
          className="bg-white border border-[#e0e3e6] rounded-lg divide-y divide-[#e0e3e6]"
          aria-busy="true"
          aria-label="Loading verified trucks"
        >
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
            >
              <div className="space-y-2.5 flex-1">
                <div className="flex items-center gap-2.5">
                  <SkeletonBlock className="h-4 w-28" />
                  <SkeletonBlock className="h-5 w-20 rounded-md" />
                  <SkeletonBlock className="h-5 w-16 rounded-md" />
                </div>
                <SkeletonBlock className="h-4 w-72 max-w-full" />
                <SkeletonBlock className="h-3.5 w-52" />
              </div>
              <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end gap-2.5 shrink-0">
                <SkeletonBlock className="h-6 w-28" />
                <div className="flex items-center gap-2">
                  <SkeletonBlock className="h-10 w-32 rounded-lg" />
                  <SkeletonBlock className="h-10 w-36 rounded-lg" />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : trucks.length === 0 ? (
        <div className="bg-white border border-[#e0e3e6] rounded-lg p-10 text-center space-y-3">
          <Truck className="w-8 h-8 text-[#74777f] mx-auto" />
          <div className="text-base font-bold text-[#001633]">
            No available trucks match these filters
          </div>
          <p className="text-sm text-[#44474e]">
            Try expanding radius to 25 km, clearing filters, or posting a custom load to invite bids.
          </p>
          <div className="flex justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={resetFilters}
              className="px-4 h-10 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#001633] cursor-pointer"
            >
              Reset Filters
            </button>
            <button
              type="button"
              onClick={() => navigate('/consignor/post-load')}
              className="px-4 h-10 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
            >
              Post a Load Instead
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
          <div className="divide-y divide-[#e0e3e6]">
            {pagedTrucks.map((t) => (
              <div
                key={t.id}
                className="p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 hover:bg-[#f7f9fc] transition-colors"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-sm font-bold text-[#001633]">{t.regNo}</span>
                    {typeof t.distanceFromSourceKm === 'number' && (
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          t.within10Km
                            ? 'bg-[#e6f4ec] text-[#218653] border border-[#a7dec0]'
                            : 'bg-[#f2f4f7] text-[#44474e] border border-[#c4c6cf]'
                        }`}
                      >
                        {t.distanceFromSourceKm.toFixed(1)} km from {originHub}
                      </span>
                    )}
                    {t.routeMatched && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          t.routeMatchType === 'RETURN_ROUTE'
                            ? 'bg-[#fff3e6] text-[#9b5000] border border-[#ffb77d]'
                            : 'bg-[#d5e3ff] text-[#001633] border border-[#afc7f3]'
                        }`}
                      >
                        <Route className="w-3 h-3" />
                        <span>
                          {t.routeMatchType === 'RETURN_ROUTE'
                            ? 'Return Corridor'
                            : 'Route Predicted'}{' '}
                          {t.routeMatchScore ? `· ${t.routeMatchScore}%` : ''}
                        </span>
                      </span>
                    )}
                    <StatusBadge status={t.kyc} />
                    <StatusBadge status={t.requiredDriverClass} />
                    <VerifiedStamp
                      label={
                        t.parivahanSyncStatus === 'SYNCED'
                          ? 'Parivahan & MoRTH Synced'
                          : 'Vahan & Chassis Verified'
                      }
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <span className="font-semibold text-[#191c1e] inline-flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#da7912]" aria-hidden="true" />
                      {t.currentLocationLabel || t.availableCity} → {t.preferredDest}
                    </span>
                    <span className="text-[#44474e] tabular-nums">
                      {t.category}
                      {t.wheelsLabel ? ` · ${t.wheelsLabel}` : ''} ·{' '}
                      <strong>{t.capacityMt} MT</strong> ·{' '}
                      <span className="text-[#218653] font-semibold">
                        {(t.operationalStatus || 'AVAILABLE').replace(/_/g, ' ')}
                      </span>
                    </span>
                    <span className="text-xs text-[#44474e] inline-flex items-center gap-1 tabular-nums">
                      <Calendar className="w-3.5 h-3.5 text-[#3e608b]" aria-hidden="true" />
                      Available {formatDateIN(t.availableFrom)}
                    </span>
                  </div>

                  {t.usualRoutes && t.usualRoutes.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#3e608b]">
                      <span className="font-semibold text-[#001633]">GPS / Usual Routes:</span>
                      {t.usualRoutes.slice(0, 3).map((routeLabel) => (
                        <span
                          key={routeLabel}
                          className="px-2 py-0.5 rounded bg-[#f2f4f7] border border-[#e0e3e6] font-medium text-[#191c1e]"
                        >
                          {routeLabel}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#44474e]">
                    <span className="font-semibold text-[#001633]">{t.ownerName}</span>
                    <RatingStars
                      label="Fleet"
                      rating={t.ownerRating}
                      reviewCount={t.ownerReviewCount}
                      size="xs"
                    />
                    {t.ownerPhone && (
                      <span className="inline-flex items-center gap-1 font-mono text-[#3e608b]">
                        <Phone className="w-3 h-3" />
                        Owner: {t.ownerContactName || 'Desk'} ({t.ownerPhone})
                      </span>
                    )}
                    {t.driverName && (
                      <span className="inline-flex items-center gap-2">
                        <span>
                          Driver: <strong>{t.driverName}</strong> ({t.driverPhone || '—'})
                        </span>
                        {t.driverRating !== undefined && (
                          <RatingStars
                            label="Driver"
                            rating={t.driverRating}
                            reviewCount={t.driverReviewCount}
                            size="xs"
                          />
                        )}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end justify-between gap-3 w-full lg:w-auto shrink-0">
                  <div className="text-left lg:text-right">
                    <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                      Indicative Quote
                    </div>
                    <div className="font-display text-xl font-bold text-[#001633] tabular-nums">
                      {formatINR(t.indicativeRatePaise)}
                    </div>
                  </div>
                  <div className="flex flex-col-reverse sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={() => setSelectedTruck(t)}
                      className="w-full sm:w-auto inline-flex items-center justify-center h-11 sm:h-10 px-4 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
                    >
                      Compliance Details
                    </button>
                    {user?.role === 'TRANSPORTER' ? (
                      t.ownerId === user.companyId ? (
                        <button
                          type="button"
                          onClick={() => navigate(`/transporter/loads?origin=${encodeURIComponent(t.availableCity)}`)}
                          className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 h-11 sm:h-10 px-4 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          <Gavel className="w-3.5 h-3.5 shrink-0" />
                          <span>Bid Loads (Your Fleet)</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPartnerBidTruck(t)}
                          className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 h-11 sm:h-10 px-4 rounded-lg border border-[#3e608b] bg-[#f4f8ff] hover:bg-[#e8f0fe] text-[#001633] text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          <MessageSquare className="w-3.5 h-3.5 shrink-0 text-[#3e608b]" />
                          <span>Bid Partner Truck (2-Way)</span>
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        onClick={() => openQuoteModal(t)}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 h-11 sm:h-10 px-4 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <Send className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {myOpenLoads.length > 0 ? 'Send Bid Quotation' : 'Book / Post Load'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <PaginationBar
            totalItems={trucks.length}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(next) => {
              setPageSize(next);
              setPage(1);
            }}
            itemLabel="verified trucks"
          />
        </div>
      )}

      {/* Send Direct Bid Quotation Modal */}
      {quoteTruck && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#001633]/55 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setQuoteTruck(null);
          }}
        >
          <form
            onSubmit={submitQuotation}
            className="bg-white border border-[#e0e3e6] rounded-xl max-w-md w-full max-h-[90vh] overflow-y-auto p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#e0e3e6] pb-3">
              <div>
                <div className="font-mono text-xs font-bold text-[#3e608b]">
                  {quoteTruck.regNo} · {quoteTruck.ownerName}
                </div>
                <h3 className="font-display text-base font-bold text-[#001633]">
                  Send Bid Quotation to Truck Owner
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setQuoteTruck(null)}
                className="p-1 rounded hover:bg-[#f2f4f7] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-[#44474e] bg-[#f7f9fc] border border-[#e0e3e6] rounded-lg p-3 space-y-1">
              <div>
                Owner: <strong>{quoteTruck.ownerContactName || quoteTruck.ownerName}</strong> ·{' '}
                <span className="font-mono">{quoteTruck.ownerPhone}</span>
              </div>
              {quoteTruck.driverName && (
                <div>
                  Driver: <strong>{quoteTruck.driverName}</strong> ·{' '}
                  <span className="font-mono">{quoteTruck.driverPhone}</span>
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Select Open Factory Load
              </label>
              <select
                value={quoteLoadId}
                onChange={(e) => setQuoteLoadId(e.target.value)}
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-xs font-semibold"
              >
                {myOpenLoads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} · {l.originCity} → {l.destCity} ({l.weightMt} MT)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Offered Freight (INR)
              </label>
              <input
                type="number"
                required
                min={500}
                value={quoteAmountRupees}
                onChange={(e) => setQuoteAmountRupees(e.target.value)}
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm font-bold tabular-nums"
              />
            </div>

            <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#001633]">
                  Escrow Advance % (At Bidding)
                </label>
                <div className="flex items-center gap-1">
                  {[10, 15, 25, 50].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setQuoteAdvancePercent(String(pct))}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold border cursor-pointer ${
                        Number(quoteAdvancePercent) === pct
                          ? 'bg-[#001633] text-white border-[#001633]'
                          : 'bg-white text-[#44474e] border-[#c4c6cf] hover:border-[#001633]'
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  required
                  min={1}
                  max={100}
                  step={1}
                  value={quoteAdvancePercent}
                  onChange={(e) => setQuoteAdvancePercent(e.target.value)}
                  className="w-20 h-9 px-2.5 rounded border border-[#c4c6cf] bg-white text-sm font-bold tabular-nums"
                />
                <span className="text-[11px] text-[#44474e] tabular-nums">
                  % upfront ·{' '}
                  {Math.max(0, 100 - Math.min(100, Math.max(0, Number(quoteAdvancePercent) || 0)))}% on POD
                </span>
              </div>
              {Number(quoteAmountRupees) > 0 &&
                Number(quoteAdvancePercent) >= 1 &&
                Number(quoteAdvancePercent) <= 100 && (
                  <div className="text-[11px] text-[#44474e] flex justify-between pt-1 border-t border-[#e0e3e6] tabular-nums">
                    <span>
                      Advance:{' '}
                      <strong className="text-[#001633]">
                        {formatINR(
                          Math.round((Number(quoteAmountRupees) * 100 * Number(quoteAdvancePercent)) / 100)
                        )}
                      </strong>
                    </span>
                    <span>
                      POD:{' '}
                      <strong className="text-[#001633]">
                        {formatINR(
                          Math.round(Number(quoteAmountRupees) * 100) -
                            Math.round((Number(quoteAmountRupees) * 100 * Number(quoteAdvancePercent)) / 100)
                        )}
                      </strong>
                    </span>
                  </div>
                )}
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Message to Owner / Driver
              </label>
              <input
                type="text"
                value={quoteNote}
                onChange={(e) => setQuoteNote(e.target.value)}
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-xs"
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setQuoteTruck(null)}
                className="w-full sm:w-auto px-4 h-11 sm:h-10 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#191c1e] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={sendingQuote}
                className="w-full sm:w-auto px-4 h-11 sm:h-10 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer"
              >
                {sendingQuote ? 'Sending...' : 'Send Quotation'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mobile Filter Bottom Sheet */}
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
            <div className="flex items-center justify-between pb-2 border-b border-[#e0e3e6]">
              <span className="font-display text-base font-bold text-[#001633]">
                Filter Available Trucks
              </span>
              <div className="flex items-center gap-3">
                {hasFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="text-xs font-semibold text-[#3e608b] cursor-pointer"
                  >
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMobileFiltersOpen(false)}
                  aria-label="Close truck filters"
                  className="p-1.5 text-[#44474e]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            {renderFilterFields()}
            <button
              type="button"
              onClick={() => setMobileFiltersOpen(false)}
              className="w-full h-11 rounded-lg bg-[#001633] text-white text-sm font-semibold"
            >
              Show {trucks.length} Available Truck(s)
            </button>
          </div>
        </div>
      )}

      {/* Compliance & Availability Drawer/Modal */}
      {selectedTruck && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#001633]/50 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedTruck(null);
          }}
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-[#e0e3e6] p-6 shadow-xl space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="sm:hidden flex justify-center -mt-2 pb-1">
              <span className="w-10 h-1 rounded-full bg-[#c4c6cf]" aria-hidden="true" />
            </div>
            <div className="flex items-center justify-between pb-3 border-b border-[#e0e3e6]">
              <div>
                <div className="font-mono text-xs font-bold text-[#3e608b]">
                  {selectedTruck.ownerName}
                </div>
                <h3 className="font-display text-lg font-bold text-[#001633] font-mono">
                  {selectedTruck.regNo}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTruck(null)}
                aria-label="Close compliance drawer"
                className="p-2 text-[#74777f] hover:text-[#191c1e] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 rounded-lg bg-[#e6f4ec] border border-[#a7dec0] flex items-start gap-3 text-xs text-[#191c1e]">
              <ShieldCheck className="w-5 h-5 text-[#218653] shrink-0" />
              <div>
                <div className="font-bold text-[#218653]">Compliance Cleared for Dispatch</div>
                <p className="mt-0.5">{selectedTruck.matchReason}</p>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6]">
                <dt className="text-[#74777f] uppercase font-bold tracking-[0.06em]">
                  Owner & Mobile
                </dt>
                <dd className="mt-1 font-semibold text-[#001633]">
                  {selectedTruck.ownerContactName || selectedTruck.ownerName}
                  <div className="font-mono text-[#3e608b]">{selectedTruck.ownerPhone}</div>
                </dd>
              </div>
              <div className="p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6]">
                <dt className="text-[#74777f] uppercase font-bold tracking-[0.06em]">
                  Driver & Mobile
                </dt>
                <dd className="mt-1 font-semibold text-[#001633]">
                  {selectedTruck.driverName || '—'}
                  <div className="font-mono text-[#3e608b]">{selectedTruck.driverPhone || '—'}</div>
                </dd>
              </div>
              <div className="p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6]">
                <dt className="text-[#74777f] uppercase font-bold tracking-[0.06em]">
                  Parivahan RC Sync
                </dt>
                <dd className="mt-1 font-semibold text-[#218653]">
                  {selectedTruck.parivahanSyncStatus || 'SYNCED'}
                </dd>
              </div>
              <div className="p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6]">
                <dt className="text-[#74777f] uppercase font-bold tracking-[0.06em]">
                  MoRTH Sarathi DL
                </dt>
                <dd className="mt-1 font-semibold text-[#218653]">
                  {selectedTruck.morthDriverSyncStatus || 'SYNCED'}
                </dd>
              </div>
              <div className="p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6]">
                <dt className="text-[#74777f] uppercase font-bold tracking-[0.06em]">
                  Live GPS Coordinates
                </dt>
                <dd className="mt-1 font-mono font-semibold text-[#001633] tabular-nums">
                  {selectedTruck.currentLat !== undefined
                    ? `${selectedTruck.currentLat.toFixed(4)}°, ${selectedTruck.currentLng?.toFixed(4)}°`
                    : selectedTruck.availableCity}
                </dd>
              </div>
              <div className="p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6]">
                <dt className="text-[#74777f] uppercase font-bold tracking-[0.06em]">
                  National Permit
                </dt>
                <dd className="mt-1 font-semibold text-[#001633] tabular-nums">
                  {formatDateIN(selectedTruck.permitUntil)}
                </dd>
              </div>
            </dl>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setSelectedTruck(null)}
                className="w-full sm:w-auto h-11 px-4 rounded-lg border border-[#c4c6cf] text-sm font-semibold text-[#191c1e] cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  const t = selectedTruck;
                  setSelectedTruck(null);
                  if (user?.role === 'TRANSPORTER') {
                    if (t.ownerId === user.companyId) {
                      navigate(`/transporter/vehicles/${t.id}`);
                    } else {
                      setPartnerBidTruck(t);
                    }
                  } else {
                    openQuoteModal(t);
                  }
                }}
                className="w-full sm:w-auto h-11 px-5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold cursor-pointer"
              >
                {user?.role === 'TRANSPORTER'
                  ? selectedTruck.ownerId === user.companyId
                    ? 'Manage Your Fleet Truck'
                    : 'Bid Partner Truck (2-Way)'
                  : myOpenLoads.length > 0
                  ? 'Send Bid Quotation'
                  : `Post Load for ${selectedTruck.availableCity}`}
              </button>
            </div>
          </div>
        </div>
      )}

      <PartnerTruckBidModal
        open={Boolean(partnerBidTruck)}
        truck={partnerBidTruck ? truckToPartnerTarget(partnerBidTruck) : null}
        onClose={() => setPartnerBidTruck(null)}
        onUpdated={() => void loadTrucks()}
      />
    </DashboardShell>
  );
}

