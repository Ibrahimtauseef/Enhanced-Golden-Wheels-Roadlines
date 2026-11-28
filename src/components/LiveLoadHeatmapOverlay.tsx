import { useEffect, useMemo, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  useMap,
} from '@vis.gl/react-google-maps';
import { ArrowRight, Compass, Flame, Layers, MapPin, Navigation, Search, Truck } from 'lucide-react';
import { api } from '../lib/api';
import { Link } from '../lib/router';
import {
  formatINR,
  type CityHeatCell,
  type HeatSignal,
  type IdleFleetPositioningTip,
  type MarketHeatMapData,
} from '../types';

const MAPS_ATTRIBUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';

type OverlayLayer = 'all' | 'demand' | 'supply';

function signalColor(signal: HeatSignal, layer: OverlayLayer): string {
  if (layer === 'supply') return '#218653';
  if (layer === 'demand') return signal === 'SURPLUS_FLEET' ? '#3e608b' : '#da7912';
  if (signal === 'HIGH_DEMAND') return '#da7912';
  if (signal === 'BALANCED') return '#3e608b';
  return '#218653';
}

function signalLabelText(signal: HeatSignal): string {
  if (signal === 'HIGH_DEMAND') return 'High Load Demand';
  if (signal === 'BALANCED') return 'Balanced Corridor';
  return 'Truck Surplus';
}

function projectIndiaCoords(lat: number, lng: number): { x: number; y: number } {
  const x = Math.max(70, Math.min(495, 95 + ((lng - 68) / 29) * 395));
  const y = Math.max(45, Math.min(485, 35 + ((36 - lat) / 28) * 455));
  return { x, y };
}

function HeatCirclesLayer({
  cities,
  layer,
  selectedCityName,
  onSelectCity,
}: {
  cities: CityHeatCell[];
  layer: OverlayLayer;
  selectedCityName: string;
  onSelectCity: (city: CityHeatCell) => void;
}) {
  const map = useMap();

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.Circle) return;
    const circles: google.maps.Circle[] = [];

    for (const c of cities) {
      const demandWeight = c.availableLoads * 2 + c.searchIntentCount;
      const supplyWeight = c.idleTrucks * 2 + c.engagedTrucks;
      const metric =
        layer === 'demand'
          ? demandWeight
          : layer === 'supply'
          ? supplyWeight
          : Math.max(demandWeight, supplyWeight);
      const radiusMeters = Math.min(170000, Math.max(45000, 38000 + metric * 14000));
      const color = signalColor(c.signal, layer);
      const isSelected = c.city === selectedCityName;

      const circle = new google.maps.Circle({
        map,
        center: { lat: c.lat, lng: c.lng },
        radius: radiusMeters,
        strokeColor: color,
        strokeOpacity: isSelected ? 0.95 : 0.65,
        strokeWeight: isSelected ? 2.5 : 1.2,
        fillColor: color,
        fillOpacity: isSelected ? 0.34 : 0.2,
        clickable: true,
      });

      const listener = circle.addListener('click', () => onSelectCity(c));
      circles.push(circle);
      void listener;
    }

    return () => {
      for (const circle of circles) {
        circle.setMap(null);
      }
    };
  }, [map, cities, layer, selectedCityName, onSelectCity]);

  return null;
}

export function LiveLoadHeatmapOverlay({
  data,
  selectedRegion,
}: {
  data: MarketHeatMapData;
  selectedRegion: string;
}) {
  const [mapsKey, setMapsKey] = useState('');
  const [mapViewMode, setMapViewMode] = useState<'auto' | 'svg'>('auto');
  const [layer, setLayer] = useState<OverlayLayer>('all');

  const visibleCities = useMemo(() => {
    if (selectedRegion === 'ALL') return data.cities;
    return data.cities.filter((c) => c.regionId === selectedRegion);
  }, [data.cities, selectedRegion]);

  const [selectedCityName, setSelectedCityName] = useState<string>(() => {
    return data.cities[0]?.city || '';
  });

  useEffect(() => {
    if (visibleCities.length > 0 && !visibleCities.some((c) => c.city === selectedCityName)) {
      setSelectedCityName(visibleCities[0].city);
    }
  }, [visibleCities, selectedCityName]);

  useEffect(() => {
    const buildKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
    if (buildKey && !buildKey.includes('YOUR_GOOGLE_MAPS_API_KEY')) {
      setMapsKey(buildKey);
      return;
    }
    api<{ apiKey: string }>('/maps/config')
      .then((res) => {
        if (res.apiKey && !res.apiKey.includes('YOUR_GOOGLE_MAPS_API_KEY')) {
          setMapsKey(res.apiKey);
        }
      })
      .catch(() => {});
  }, []);

  const selectedCity =
    visibleCities.find((c) => c.city === selectedCityName) || visibleCities[0] || null;
  const idleTips: IdleFleetPositioningTip[] = data.transporterIdleFleet ?? [];
  const showGoogleMap = Boolean(mapsKey) && mapViewMode === 'auto';

  return (
    <div className="p-5 space-y-4">
      {/* Overlay Layer Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.07em] text-[#44474e] mr-1">
            <Layers className="w-3.5 h-3.5 text-[#3e608b]" />
            <span>Overlay:</span>
          </span>
          {(
            [
              { id: 'all', label: 'All Heat Signals' },
              { id: 'demand', label: 'Consignor Search & Demand' },
              { id: 'supply', label: 'Idle Truck Density' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setLayer(opt.id)}
              className={`px-3 h-8 rounded text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                layer === opt.id
                  ? 'bg-[#001633] border-[#001633] text-white'
                  : 'bg-[#f7f9fc] border-[#e0e3e6] text-[#44474e] hover:border-[#3e608b]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#44474e] tabular-nums">
          <span className="inline-flex items-center gap-1">
            <Search className="w-3.5 h-3.5 text-[#da7912]" />
            <strong className="text-[#001633]">{data.totals.searchIntentCount}</strong> live consignor searches
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1">
            <Truck className="w-3.5 h-3.5 text-[#218653]" />
            <strong className="text-[#001633]">{data.totals.idleTrucks}</strong> idle /{' '}
            <strong className="text-[#001633]">{data.totals.engagedTrucks}</strong> engaged
          </span>
          {mapsKey && (
            <button
              type="button"
              onClick={() => setMapViewMode((m) => (m === 'auto' ? 'svg' : 'auto'))}
              className="text-[#3e608b] font-semibold hover:underline cursor-pointer"
            >
              {showGoogleMap ? 'Corridor Vector View' : 'Google Maps View'}
            </button>
          )}
        </div>
      </div>

      {/* Main Map + Hub Inspector Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Interactive Map Canvas */}
        <div className="lg:col-span-7 border border-[#e0e3e6] rounded-lg overflow-hidden bg-[#f7f9fc] flex flex-col">
          {showGoogleMap ? (
            <div className="w-full h-[380px] relative">
              <APIProvider apiKey={mapsKey} libraries={['marker']} language="en" region="IN">
                <GoogleMap
                  mapId="DEMO_MAP_ID"
                  internalUsageAttributionIds={[MAPS_ATTRIBUTION_ID]}
                  defaultCenter={{ lat: 21.6, lng: 79.0 }}
                  defaultZoom={5}
                  gestureHandling="greedy"
                  className="w-full h-full"
                >
                  <HeatCirclesLayer
                    cities={visibleCities}
                    layer={layer}
                    selectedCityName={selectedCityName}
                    onSelectCity={(c) => setSelectedCityName(c.city)}
                  />
                  {visibleCities.map((c) => {
                    const color = signalColor(c.signal, layer);
                    const selected = c.city === selectedCityName;
                    return (
                      <AdvancedMarker
                        key={c.city}
                        position={{ lat: c.lat, lng: c.lng }}
                        onClick={() => setSelectedCityName(c.city)}
                        title={`${c.city}: ${c.availableLoads} loads · ${c.searchIntentCount} searches · ${c.idleTrucks} idle trucks`}
                      >
                        <div
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold whitespace-nowrap shadow-sm cursor-pointer ${
                            selected
                              ? 'bg-[#001633] text-white border-white ring-2 ring-[#da7912]'
                              : 'bg-white text-[#001633] border-[#c4c6cf]'
                          }`}
                        >
                          <span
                            className="inline-block w-2 h-2 rounded-xs mr-1 align-middle"
                            style={{ backgroundColor: color }}
                          />
                          {c.city} ({c.availableLoads}L/{c.idleTrucks}T)
                        </div>
                      </AdvancedMarker>
                    );
                  })}

                  {idleTips
                    .filter(
                      (tip) =>
                        typeof tip.currentLat === 'number' && typeof tip.currentLng === 'number'
                    )
                    .map((tip) => (
                      <AdvancedMarker
                        key={`idle-${tip.id}`}
                        position={{ lat: tip.currentLat!, lng: tip.currentLng! }}
                        title={`Idle Fleet: ${tip.regNo} @ ${tip.currentCity} → Move to ${tip.recommendedHub}`}
                      >
                        <div className="px-1.5 py-0.5 rounded bg-[#218653] border border-white text-white font-mono text-[9px] font-bold shadow">
                          {tip.regNo}
                        </div>
                      </AdvancedMarker>
                    ))}
                </GoogleMap>
              </APIProvider>
            </div>
          ) : (
            <div className="p-3 flex-1 flex flex-col justify-between">
              <svg
                viewBox="0 0 560 510"
                className="w-full max-h-[360px] mx-auto"
                role="img"
                aria-label="Interactive India Live Load and Truck Supply Heatmap"
              >
                <defs>
                  <pattern id="gw-heat-grid" width="40" height="40" patternUnits="userSpaceOnUse">
                    <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#e6e8eb" strokeWidth="1" />
                  </pattern>
                </defs>
                <rect width="560" height="510" fill="url(#gw-heat-grid)" rx="8" />

                {/* Stylized India outline */}
                <path
                  d="M245 35 L295 55 L325 95 L385 130 L470 165 L495 215 L455 255 L405 295 L345 360 L308 425 L265 492 L225 468 L188 385 L155 315 L125 250 L95 215 L135 165 L195 110 L215 65 Z"
                  fill="#ffffff"
                  stroke="#c4c6cf"
                  strokeWidth="2"
                />

                {/* Golden Quadrilateral & Freight Spine */}
                <path
                  d="M250 112 L152 218 L160 295 L172 315 L242 405 L308 408 L442 238 L250 112 M160 295 L265 340 L308 408"
                  fill="none"
                  stroke="#eceef1"
                  strokeWidth="2"
                  strokeDasharray="4 4"
                />

                {/* Heat Halos + Clickable Hub Markers */}
                {visibleCities.map((c) => {
                  const pos = projectIndiaCoords(c.lat, c.lng);
                  const demandScore = c.availableLoads * 2 + c.searchIntentCount;
                  const supplyScore = c.idleTrucks * 2 + c.engagedTrucks;
                  const rDemand = Math.min(44, Math.max(16, 13 + demandScore * 3.5));
                  const rSupply = Math.min(42, Math.max(14, 11 + supplyScore * 3.5));
                  const haloR = layer === 'supply' ? rSupply : rDemand;
                  const color = signalColor(c.signal, layer);
                  const isSelected = c.city === selectedCityName;

                  return (
                    <g
                      key={c.city}
                      className="cursor-pointer"
                      onClick={() => setSelectedCityName(c.city)}
                    >
                      {layer === 'all' && (
                        <circle
                          cx={pos.x}
                          cy={pos.y}
                          r={rSupply}
                          fill="#218653"
                          fillOpacity={0.1}
                          stroke="#218653"
                          strokeOpacity={0.28}
                          strokeDasharray="3 2"
                        />
                      )}
                      <circle
                        cx={pos.x}
                        cy={pos.y}
                        r={haloR}
                        fill={color}
                        fillOpacity={isSelected ? 0.34 : 0.2}
                        stroke={color}
                        strokeWidth={isSelected ? 2 : 1}
                      />
                      <circle
                        cx={pos.x}
                        cy={pos.y}
                        r={isSelected ? 7.5 : 5.5}
                        fill={isSelected ? '#001633' : color}
                        stroke="#ffffff"
                        strokeWidth="2"
                      />
                      <text
                        x={pos.x + 10}
                        y={pos.y + 3}
                        fontSize={isSelected ? '11' : '10'}
                        fontWeight={isSelected ? '700' : '600'}
                        fill="#001633"
                      >
                        {c.city} ({c.availableLoads}L/{c.idleTrucks}T)
                      </text>
                    </g>
                  );
                })}

                {/* Idle Transporter Fleet Pins */}
                {idleTips
                  .filter(
                    (tip) =>
                      typeof tip.currentLat === 'number' && typeof tip.currentLng === 'number'
                  )
                  .map((tip) => {
                    const pos = projectIndiaCoords(tip.currentLat!, tip.currentLng!);
                    return (
                      <g key={`svg-idle-${tip.id}`} transform={`translate(${pos.x}, ${pos.y})`}>
                        <rect
                          x="-24"
                          y="-20"
                          width="48"
                          height="13"
                          rx="3"
                          fill="#001633"
                          stroke="#ffffff"
                          strokeWidth="1"
                        />
                        <text
                          x="0"
                          y="-11"
                          textAnchor="middle"
                          fontSize="7.5"
                          fontWeight="700"
                          fill="#ffffff"
                        >
                          {tip.regNo.slice(-4)} IDLE
                        </text>
                      </g>
                    );
                  })}
              </svg>

              <div className="mt-2 pt-2 border-t border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#44474e]">
                <span>Click any freight hub marker to inspect search intent &amp; truck ratio.</span>
                <span className="font-mono">L = Open Loads · T = Idle Trucks</span>
              </div>
            </div>
          )}
        </div>

        {/* Interactive Hub Detail Inspector */}
        <div className="lg:col-span-5 border border-[#e0e3e6] rounded-lg bg-white flex flex-col justify-between">
          {selectedCity ? (
            <div className="p-4 space-y-4">
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#e0e3e6]">
                <div>
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.07em] text-[#44474e]">
                    <MapPin className="w-3.5 h-3.5 text-[#da7912]" />
                    <span>{selectedCity.regionId} Hub Signal</span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-[#001633] mt-0.5">
                    {selectedCity.city}
                  </h3>
                </div>
                <span
                  className={`text-xs font-bold ${
                    selectedCity.signal === 'HIGH_DEMAND'
                      ? 'text-[#b55f06]'
                      : selectedCity.signal === 'BALANCED'
                      ? 'text-[#1c4b8f]'
                      : 'text-[#218653]'
                  }`}
                >
                  {signalLabelText(selectedCity.signal)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs tabular-nums">
                <div className="p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6]">
                  <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-[#44474e]">
                    Open Loads
                  </div>
                  <div className="font-mono text-lg font-bold text-[#001633] mt-0.5">
                    {selectedCity.availableLoads}
                  </div>
                  <div className="text-[11px] text-[#44474e]">
                    {selectedCity.availableTonnageMt} MT · Ratio {selectedCity.loadToTruckRatio}x
                  </div>
                </div>

                <div className="p-3 rounded bg-[#fff6ed] border border-[#f5c799]">
                  <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-[#b55f06]">
                    Consignor Search Intent
                  </div>
                  <div className="font-mono text-lg font-bold text-[#001633] mt-0.5">
                    {selectedCity.searchIntentCount}
                  </div>
                  <div className="text-[11px] text-[#44474e]">
                    {selectedCity.searchIntentTonnageMt} MT requested
                  </div>
                </div>

                <div className="p-3 rounded bg-[#f2faf5] border border-[#b8dfc8]">
                  <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-[#218653]">
                    Idle vs Engaged Fleet
                  </div>
                  <div className="font-mono text-base font-bold text-[#001633] mt-0.5">
                    {selectedCity.idleTrucks} idle · {selectedCity.engagedTrucks} engaged
                  </div>
                  <div className="text-[11px] text-[#44474e]">
                    {selectedCity.activeTransporters} fleet operators
                  </div>
                </div>

                <div className="p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6]">
                  <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-[#44474e]">
                    Avg Spot Budget
                  </div>
                  <div className="font-mono text-base font-bold text-[#001633] mt-0.5">
                    {selectedCity.avgBudgetPaise > 0
                      ? formatINR(selectedCity.avgBudgetPaise)
                      : '—'}
                  </div>
                  <div className="text-[11px] text-[#44474e]">
                    Demand {selectedCity.demandIntensity}% vs Supply {selectedCity.supplyIntensity}%
                  </div>
                </div>
              </div>

              {selectedCity.topRequestedDests.length > 0 && (
                <div className="text-xs">
                  <div className="text-[10px] font-bold uppercase tracking-[0.07em] text-[#44474e] mb-1">
                    Top Consignor Requested Destinations
                  </div>
                  <div className="font-semibold text-[#001633]">
                    {selectedCity.topRequestedDests.join(' · ')}
                  </div>
                </div>
              )}

              <div className="p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6] text-xs space-y-1">
                <div className="font-semibold text-[#001633] inline-flex items-center gap-1.5">
                  <Compass className="w-3.5 h-3.5 text-[#3e608b]" />
                  <span>Strategic Positioning Advice</span>
                </div>
                <p className="text-[#44474e] leading-relaxed">{selectedCity.positioningAdvice}</p>
              </div>
            </div>
          ) : (
            <div className="p-6 text-xs text-[#44474e]">Select a hub marker to inspect demand.</div>
          )}

          {selectedCity && (
            <div className="px-4 py-3 border-t border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-between gap-2 text-xs">
              <span className="text-[#44474e]">
                Position idle trucks for {selectedCity.city} spot loads
              </span>
              <Link
                to={`/transporter/loads?origin=${encodeURIComponent(selectedCity.city)}`}
                className="inline-flex items-center gap-1 font-semibold text-[#001633] hover:text-[#3e608b] whitespace-nowrap"
              >
                <span>Browse {selectedCity.city} Loads</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Idle Fleet Strategic Positioning Bar */}
      {idleTips.length > 0 && (
        <div className="border border-[#e0e3e6] rounded-lg bg-[#fcfdfe] overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#e0e3e6] bg-[#f7f9fc] flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-[#001633] inline-flex items-center gap-1.5">
              <Navigation className="w-3.5 h-3.5 text-[#da7912]" />
              <span>Your Idle Fleet Positioning Recommendations ({idleTips.length})</span>
            </span>
            <span className="text-[#44474e]">
              Matched against live consignor search intent &amp; high load-to-truck hubs
            </span>
          </div>
          <div className="divide-y divide-[#e0e3e6]">
            {idleTips.slice(0, 4).map((tip) => (
              <div
                key={tip.id}
                className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#001633]">{tip.regNo}</span>
                    <span className="text-[#44474e]">
                      ({tip.capacityMt} MT · Currently @ {tip.currentCity})
                    </span>
                    <span className="font-semibold text-[#b55f06] inline-flex items-center gap-1">
                      <Flame className="w-3 h-3" />
                      <span>Reposition → {tip.recommendedHub}</span>
                    </span>
                  </div>
                  <div className="text-[11px] text-[#44474e]">{tip.recommendedReason}</div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  {tip.estimatedRatePaise ? (
                    <span className="font-mono font-bold text-[#001633] tabular-nums">
                      ~{formatINR(tip.estimatedRatePaise)}
                    </span>
                  ) : null}
                  <Link
                    to={`/transporter/loads?origin=${encodeURIComponent(tip.recommendedHub)}`}
                    className="px-3 py-1.5 rounded bg-[#001633] text-white text-[11px] font-semibold whitespace-nowrap hover:bg-[#102b4e]"
                  >
                    Find {tip.recommendedHub} Loads →
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
