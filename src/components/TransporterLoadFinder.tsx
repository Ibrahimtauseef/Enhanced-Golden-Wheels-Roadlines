import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Gavel,
  MapPin,
  Package,
  Search,
  Truck,
} from 'lucide-react';
import { api } from '../lib/api';
import { Link, useRouter } from '../lib/router';
import {
  formatDateIN,
  formatINR,
  type LoadRecommendedTruck,
  type TransporterLoadSearchResponse,
} from '../types';
import { LocationPicker } from './LocationPicker';

export const BODY_FAMILY_FILTER_OPTIONS = [
  { value: 'all', label: 'All Truck Body Types' },
  { value: 'open', label: 'Open Body / Dala / Multi-Axle' },
  { value: 'closed', label: 'Closed Body / Container' },
  { value: 'dumper', label: 'Dumper / Hyva / Tipper' },
  { value: 'trailer', label: 'Trailer / Flatbed' },
  { value: 'tanker', label: 'Tanker / Bulker' },
  { value: 'reefer', label: 'Reefer / Cold Chain' },
  { value: 'lcv', label: 'LCV / Mini Truck' },
];

export function RecommendedTrucksInline({
  trucks,
  recommendedBodySummary,
  originCity,
}: {
  trucks?: LoadRecommendedTruck[];
  recommendedBodySummary?: string;
  originCity: string;
}) {
  if (!trucks || trucks.length === 0) {
    return (
      <div className="mt-3 pt-3 border-t border-[#e0e3e6] text-xs text-[#44474e]">
        <span className="font-semibold text-[#001633]">Recommended Truck Spec:</span>{' '}
        {recommendedBodySummary || 'Verify Vahan-approved truck matching weight & body type.'}
      </div>
    );
  }

  return (
    <div className="mt-3 pt-3 border-t border-[#e0e3e6] space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[#001633]">
          <Truck className="w-3.5 h-3.5 text-[#3e608b]" />
          <span>Recommended Trucks for This Load &amp; Route</span>
        </span>
        {recommendedBodySummary && (
          <span className="text-[#44474e]">Required Fit: {recommendedBodySummary}</span>
        )}
      </div>

      <div className="divide-y divide-[#eef0f3] bg-[#f7f9fc] rounded-md px-3">
        {trucks.map((tr) => (
          <div
            key={tr.id}
            className="py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 text-xs"
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
              <span className="font-mono font-bold text-[#001633]">{tr.regNo}</span>
              <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
              <span className="font-medium text-[#191c1e]">{tr.category}</span>
              <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
              <span className="tabular-nums text-[#44474e]">{tr.capacityMt} MT</span>
              <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
              <span className={tr.isOwnFleet ? 'font-semibold text-[#218653]' : 'text-[#3e608b]'}>
                {tr.isOwnFleet ? 'Your Fleet' : tr.ownerName}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#44474e] shrink-0">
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
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TransporterLoadFinder({
  defaultOrigin = '',
  defaultDest = '',
  onSelectLoadForBid,
}: {
  defaultOrigin?: string;
  defaultDest?: string;
  onSelectLoadForBid?: (loadId: string) => void;
}) {
  const { navigate } = useRouter();
  const [originCity, setOriginCity] = useState(defaultOrigin);
  const [destCity, setDestCity] = useState(defaultDest);
  const appliedDefaultOriginRef = useRef(Boolean(defaultOrigin));
  const appliedDefaultDestRef = useRef(Boolean(defaultDest));
  const [vehicleType, setVehicleType] = useState('all');
  const [material, setMaterial] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TransporterLoadSearchResponse | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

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

  const runSearch = useCallback(
    async (o: string, d: string, vType: string, mat: string) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams();
        if (o.trim()) qs.set('originCity', o.trim());
        if (d.trim()) qs.set('destCity', d.trim());
        if (vType && vType !== 'all') qs.set('vehicleType', vType);
        if (mat.trim()) qs.set('material', mat.trim());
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

  // Initial intelligent corridor search once route defaults or mount complete
  useEffect(() => {
    void runSearch(defaultOrigin, defaultDest, 'all', '');
  }, [defaultOrigin, defaultDest, runSearch]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runSearch(originCity, destCity, vehicleType, material);
  };

  const swapRoute = () => {
    const prevO = originCity;
    const prevD = destCity;
    setOriginCity(prevD);
    setDestCity(prevO);
  };

  const fullBoardUrl = (() => {
    const qs = new URLSearchParams();
    if (originCity.trim()) qs.set('origin', originCity.trim());
    if (destCity.trim()) qs.set('dest', destCity.trim());
    if (vehicleType && vehicleType !== 'all') qs.set('vehicleType', vehicleType);
    if (material.trim()) qs.set('material', material.trim());
    const str = qs.toString();
    return str ? `/transporter/loads?${str}` : '/transporter/loads';
  })();

  return (
    <section
      id="transporter-find-loads"
      className="mb-6 bg-white border border-[#e0e3e6] rounded-lg"
    >
      <div className="px-5 py-4 border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-bold text-[#001633]">
            Find Loads by Route, Material &amp; Truck Body
          </h2>
          <p className="text-xs text-[#44474e] mt-0.5">
            Enter source, destination, material, and body type to match consignor loads and see
            recommended trucks for each route.
          </p>
        </div>
        <Link
          to={fullBoardUrl}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3e608b] hover:text-[#001633] whitespace-nowrap shrink-0"
        >
          <span>Open Full Load Board</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      <form onSubmit={handleSubmit} className="p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-3">
            <LocationPicker
              id="finder-origin-city"
              label="Source City / District"
              value={originCity}
              onChange={setOriginCity}
              allowAll
              allLabel="Any Source (Pan-India)"
              placeholder="Search state, district, or city..."
            />
          </div>

          <div className="hidden lg:flex lg:col-span-1 justify-center pb-0.5">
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

          <div className="lg:col-span-3">
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="finder-dest-city"
                className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]"
              >
                Destination City / District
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
              onChange={setDestCity}
              allowAll
              allLabel="Any Destination (Pan-India)"
              placeholder="Search state, district, or city..."
            />
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="finder-body-type"
              className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5"
            >
              Truck Body Type
            </label>
            <select
              id="finder-body-type"
              value={vehicleType}
              onChange={(e) => setVehicleType(e.target.value)}
              className="w-full h-11 px-2.5 rounded border border-[#c4c6cf] bg-white text-sm text-[#191c1e] focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
            >
              {BODY_FAMILY_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="finder-material"
              className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5"
            >
              Material / Cargo
            </label>
            <input
              id="finder-material"
              type="text"
              value={material}
              onChange={(e) => setMaterial(e.target.value)}
              placeholder="Steel, FMCG, Cement..."
              className="w-full h-11 px-3 rounded border border-[#c4c6cf] bg-white text-sm text-[#191c1e] focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
            />
          </div>

          <div className="lg:col-span-1">
            <button
              type="submit"
              disabled={loading}
              className="w-full h-11 px-4 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <Search className="w-4 h-4" />
              <span>Find</span>
            </button>
          </div>
        </div>
      </form>

      {error && (
        <div className="px-5 py-3 border-t border-[#e0e3e6] text-xs text-[#ba1a1a]">
          {error}
        </div>
      )}

      {hasSearched && result && (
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
              {result.fallbackUsed && (
                <span> · Showing closest nearby corridor alternatives</span>
              )}
            </div>
            {(originCity || destCity || vehicleType !== 'all' || material) && (
              <button
                type="button"
                onClick={() => {
                  setOriginCity('');
                  setDestCity('');
                  setVehicleType('all');
                  setMaterial('');
                  void runSearch('', '', 'all', '');
                }}
                className="text-xs font-semibold text-[#3e608b] hover:underline cursor-pointer"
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
                No open consignor loads match this exact route and cargo filter
              </div>
              <p className="text-xs text-[#44474e]">
                Clear the material or body filter, or open the full load board to view all corridors.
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

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              onSelectLoadForBid
                                ? onSelectLoadForBid(load.id)
                                : navigate(`/loads/${load.id}/negotiate`)
                            }
                            className="h-9 px-3.5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <Gavel className="w-3.5 h-3.5" />
                            <span>Place Bid</span>
                          </button>
                        </div>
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
        </div>
      )}
    </section>
  );
}
