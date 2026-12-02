import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Clock,
  Crosshair,
  Layers,
  MapPin,
  Maximize2,
  Navigation,
  Phone,
  Route as RouteIcon,
  ShieldCheck,
  Star,
  Truck,
  Wrench,
} from 'lucide-react';
import { api } from '../lib/api';
import { buildTelHref, buildWhatsAppHref } from '../lib/whatsapp';
import {
  formatDateTimeIN,
  type RepairRequest,
  type ServiceProviderProfile,
  type VehicleTelemetryPoint,
} from '../types';

export interface FleetTelemetryItem {
  vehicleId: string;
  regNo: string;
  category: string;
  operationalStatus: string;
  currentLat?: number;
  currentLng?: number;
  currentLocationLabel?: string;
  gpsUpdatedAt?: string;
  lastTelemetrySource?: string;
  odometerKm?: number;
  latestPoint: VehicleTelemetryPoint | null;
  historyCount: number;
  activeRepair: RepairRequest | null;
}

export interface WorkshopRouteEta {
  distanceKm: number;
  durationFormatted: string;
}

const MAPS_ATTRIBUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';
const INDIA_CENTER: google.maps.LatLngLiteral = { lat: 21.1458, lng: 79.0882 };

function formatDurationMs(ms: number): string {
  const totalMinutes = Math.max(1, Math.round(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) return `${mins} min`;
  if (mins === 0) return `${hours} hr`;
  return `${hours} hr ${mins} min`;
}

function getVehicleStatusColors(opStatus: string): {
  bg: string;
  border: string;
  glyph: string;
  badgeClass: string;
} {
  if (opStatus === 'UNDER_REPAIR' || opStatus === 'MAINTENANCE') {
    return {
      bg: '#ba1a1a',
      border: '#ffffff',
      glyph: '#ffffff',
      badgeClass: 'bg-[#ffdad6] text-[#93000a]',
    };
  }
  if (opStatus === 'IN_TRANSIT') {
    return {
      bg: '#da7912',
      border: '#ffffff',
      glyph: '#ffffff',
      badgeClass: 'bg-[#fff3e6] text-[#9e5305]',
    };
  }
  return {
    bg: '#218653',
    border: '#ffffff',
    glyph: '#ffffff',
    badgeClass: 'bg-[#e6f4ec] text-[#17643d]',
  };
}

function haversineFallbackKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.max(1, Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))));
}

function VehicleMapPin({
  vehicle,
  selected,
  infoOpen,
  onSelect,
  onCloseInfo,
  onOpenRepairModal,
}: {
  vehicle: FleetTelemetryItem;
  selected: boolean;
  infoOpen: boolean;
  onSelect: () => void;
  onCloseInfo: () => void;
  onOpenRepairModal?: (vehicleId: string) => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  if (vehicle.currentLat == null || vehicle.currentLng == null) return null;
  const colors = getVehicleStatusColors(vehicle.operationalStatus);

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: vehicle.currentLat, lng: vehicle.currentLng }}
        onClick={onSelect}
        title={`${vehicle.regNo} (${vehicle.operationalStatus})`}
        zIndex={selected ? 50 : 35}
      >
        <Pin
          background={colors.bg}
          borderColor={selected ? '#001633' : colors.border}
          glyphColor={colors.glyph}
          scale={selected ? 1.25 : 1.0}
        >
          <Truck className="w-3.5 h-3.5" />
        </Pin>
      </AdvancedMarker>
      {infoOpen && marker && (
        <InfoWindow anchor={marker} onCloseClick={onCloseInfo} maxWidth={270}>
          <div className="p-0.5 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono font-bold text-[#001633]">{vehicle.regNo}</span>
              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${colors.badgeClass}`}>
                {vehicle.operationalStatus.replace(/_/g, ' ')}
              </span>
            </div>
            <div className="text-[#44474e]">{vehicle.category}</div>
            <div className="text-[#191c1e] font-medium">
              {vehicle.currentLocationLabel || 'Location pinned'}
            </div>
            <div className="font-mono text-[11px] text-[#74777f] tabular-nums">
              {vehicle.currentLat.toFixed(4)}° N, {vehicle.currentLng.toFixed(4)}° E ·{' '}
              {vehicle.lastTelemetrySource || 'DRIVER_APP'}
            </div>
            {vehicle.latestPoint && (
              <div className="text-[11px] text-[#44474e] tabular-nums">
                Speed: {vehicle.latestPoint.speedKmph} km/h ·{' '}
                {formatDateTimeIN(vehicle.latestPoint.recordedAt)}
              </div>
            )}
            {onOpenRepairModal && (
              <button
                type="button"
                onClick={() => onOpenRepairModal(vehicle.vehicleId)}
                className="w-full mt-1 px-2.5 py-1.5 rounded bg-[#001633] text-white text-[11px] font-semibold cursor-pointer"
              >
                Request Repair / Assistance
              </button>
            )}
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function WorkshopMapPin({
  provider,
  selected,
  infoOpen,
  onSelect,
  onCloseInfo,
  onPickProvider,
}: {
  provider: ServiceProviderProfile;
  selected: boolean;
  infoOpen: boolean;
  onSelect: () => void;
  onCloseInfo: () => void;
  onPickProvider?: (provider: ServiceProviderProfile) => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: provider.lat, lng: provider.lng }}
        onClick={onSelect}
        title={`${provider.businessName} (${provider.city})`}
        zIndex={selected ? 45 : 25}
      >
        <Pin
          background={selected ? '#001633' : '#1d4ed8'}
          borderColor="#ffffff"
          glyphColor="#ffffff"
          scale={selected ? 1.2 : 0.95}
        >
          <Wrench className="w-3.5 h-3.5" />
        </Pin>
      </AdvancedMarker>
      {infoOpen && marker && (
        <InfoWindow anchor={marker} onCloseClick={onCloseInfo} maxWidth={290}>
          <div className="p-0.5 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-[0.06em] text-[#218653]">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                GWR Paid &amp; Verified
              </span>
              {provider.is24x7 && (
                <span className="px-1.5 py-0.5 rounded bg-[#e6f4ec] text-[#17643d]">24×7</span>
              )}
            </div>
            <div className="font-bold text-[#001633]">{provider.businessName}</div>
            <div className="text-[#44474e] leading-snug">{provider.address}</div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#44474e]">
              <span className="inline-flex items-center gap-0.5 font-semibold text-[#9e5305]">
                <Star className="w-3 h-3 fill-current" />
                {provider.rating.toFixed(1)}
              </span>
              <span>· {provider.categories.map((c) => c.replace(/_/g, ' ')).join(', ')}</span>
              {provider.distanceKm != null && <span>· {provider.distanceKm} km</span>}
            </div>
            {provider.inStockParts && provider.inStockParts.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {provider.inStockParts.slice(0, 3).map((part, idx) => (
                  <span
                    key={idx}
                    className="px-1.5 py-0.5 rounded bg-[#eef2f6] text-[#001633] text-[10px] font-medium"
                  >
                    {part}
                  </span>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {buildTelHref(provider.phone) && (
                <a
                  href={buildTelHref(provider.phone)!}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#001633] text-white text-[11px] font-semibold"
                >
                  <Phone className="w-3 h-3" />
                  <span>{provider.phone}</span>
                </a>
              )}
              {buildWhatsAppHref(
                provider.whatsappPhone || provider.phone,
                `Hello ${provider.businessName}, inquiring from GWR Fleet Hub regarding highway truck assistance / tyre / spares.`
              ) && (
                <a
                  href={
                    buildWhatsAppHref(
                      provider.whatsappPhone || provider.phone,
                      `Hello ${provider.businessName}, inquiring from GWR Fleet Hub regarding highway truck assistance / tyre / spares.`
                    )!
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2 py-1 rounded bg-[#218653] text-white text-[11px] font-semibold"
                >
                  WhatsApp
                </a>
              )}
              {onPickProvider && (
                <button
                  type="button"
                  onClick={() => onPickProvider(provider)}
                  className="px-2.5 py-1 rounded border border-[#218653] text-[#218653] bg-white text-[11px] font-semibold cursor-pointer"
                >
                  Select
                </button>
              )}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function ServiceConnectMapCanvas({
  fleet,
  providers,
  selectedVehicleId,
  selectedProviderId,
  vehicleHistory,
  onSelectVehicle,
  onSelectProvider,
  onOpenRepairModal,
}: {
  fleet: FleetTelemetryItem[];
  providers: ServiceProviderProfile[];
  selectedVehicleId: string;
  selectedProviderId: string;
  vehicleHistory: VehicleTelemetryPoint[];
  onSelectVehicle: (vehicleId: string) => void;
  onSelectProvider: (provider: ServiceProviderProfile) => void;
  onOpenRepairModal?: (vehicleId: string) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');

  const [infoTarget, setInfoTarget] = useState<
    { kind: 'VEHICLE'; id: string } | { kind: 'PROVIDER'; id: string } | null
  >(null);
  const [mapType, setMapType] = useState<'roadmap' | 'hybrid'>('roadmap');
  const [routeEta, setRouteEta] = useState<WorkshopRouteEta | null>(null);
  const [computingRoute, setComputingRoute] = useState(false);

  const historyPolylineRef = useRef<google.maps.Polyline | null>(null);
  const repairRoutePolylinesRef = useRef<google.maps.Polyline[]>([]);
  const fittedOnceRef = useRef(false);

  const selectedVehicle = useMemo(
    () => fleet.find((v) => v.vehicleId === selectedVehicleId) ?? fleet[0] ?? null,
    [fleet, selectedVehicleId]
  );
  const selectedProvider = useMemo(
    () => providers.find((p) => p.id === selectedProviderId) ?? null,
    [providers, selectedProviderId]
  );

  useEffect(() => {
    if (!map) return;
    map.setMapTypeId(mapType);
  }, [map, mapType]);

  // Fit bounds once on initial load across visible fleet & workshops
  useEffect(() => {
    if (!map || fittedOnceRef.current) return;
    const pts: google.maps.LatLngLiteral[] = [];
    fleet.forEach((v) => {
      if (v.currentLat != null && v.currentLng != null) {
        pts.push({ lat: v.currentLat, lng: v.currentLng });
      }
    });
    providers.slice(0, 8).forEach((p) => pts.push({ lat: p.lat, lng: p.lng }));
    if (pts.length === 0) return;

    fittedOnceRef.current = true;
    const bounds = new google.maps.LatLngBounds();
    pts.forEach((pt) => bounds.extend(pt));
    map.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 });
  }, [map, fleet, providers]);

  // Draw telemetry breadcrumb history polyline for selected vehicle
  useEffect(() => {
    if (!map) return;
    if (historyPolylineRef.current) {
      historyPolylineRef.current.setMap(null);
      historyPolylineRef.current = null;
    }
    if (vehicleHistory.length < 2) return;
    const poly = new google.maps.Polyline({
      path: vehicleHistory.map((pt) => ({ lat: pt.lat, lng: pt.lng })),
      strokeColor: '#001633',
      strokeOpacity: 0.85,
      strokeWeight: 4,
      zIndex: 18,
      map,
    });
    historyPolylineRef.current = poly;
    return () => {
      poly.setMap(null);
    };
  }, [map, vehicleHistory]);

  // Compute Routes API road route between selected truck and selected workshop
  useEffect(() => {
    repairRoutePolylinesRef.current.forEach((p) => p.setMap(null));
    repairRoutePolylinesRef.current = [];
    setRouteEta(null);

    if (
      !routesLib ||
      !map ||
      !selectedVehicle ||
      selectedVehicle.currentLat == null ||
      selectedVehicle.currentLng == null ||
      !selectedProvider
    ) {
      return;
    }

    let cancelled = false;
    setComputingRoute(true);

    const request: google.maps.routes.ComputeRoutesRequest = {
      origin: { lat: selectedVehicle.currentLat, lng: selectedVehicle.currentLng },
      destination: { lat: selectedProvider.lat, lng: selectedProvider.lng },
      travelMode: 'DRIVING' as google.maps.TravelMode,
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
      internalUsageAttributionIds: [MAPS_ATTRIBUTION_ID],
    };

    routesLib.Route.computeRoutes(request)
      .then(({ routes }) => {
        if (cancelled) return;
        setComputingRoute(false);
        if (!routes || routes.length === 0) return;
        const primary = routes[0];
        const polylines = primary.createPolylines({
          polylineOptions: {
            strokeColor: '#218653',
            strokeOpacity: 0.85,
            strokeWeight: 5,
            zIndex: 22,
          },
        });
        polylines.forEach((p) => p.setMap(map));
        repairRoutePolylinesRef.current = polylines;

        if (primary.viewport) {
          map.fitBounds(primary.viewport, { top: 64, right: 64, bottom: 64, left: 64 });
        }
        if (primary.distanceMeters != null && primary.durationMillis != null) {
          setRouteEta({
            distanceKm: Math.max(1, Math.round(primary.distanceMeters / 1000)),
            durationFormatted: formatDurationMs(primary.durationMillis),
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setComputingRoute(false);
          setRouteEta({
            distanceKm: haversineFallbackKm(
              selectedVehicle.currentLat!,
              selectedVehicle.currentLng!,
              selectedProvider.lat,
              selectedProvider.lng
            ),
            durationFormatted: 'Approx. highway distance',
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [routesLib, map, selectedVehicle, selectedProvider]);

  const handleFitAll = () => {
    if (!map) return;
    const bounds = new google.maps.LatLngBounds();
    let count = 0;
    fleet.forEach((v) => {
      if (v.currentLat != null && v.currentLng != null) {
        bounds.extend({ lat: v.currentLat, lng: v.currentLng });
        count++;
      }
    });
    providers.forEach((p) => {
      bounds.extend({ lat: p.lat, lng: p.lng });
      count++;
    });
    if (count > 0) map.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 });
  };

  const handleFocusTruck = () => {
    if (!map || !selectedVehicle || selectedVehicle.currentLat == null || selectedVehicle.currentLng == null) {
      return;
    }
    map.panTo({ lat: selectedVehicle.currentLat, lng: selectedVehicle.currentLng });
    map.setZoom(11);
    setInfoTarget({ kind: 'VEHICLE', id: selectedVehicle.vehicleId });
  };

  return (
    <div className="bg-white border border-[#e0e3e6] rounded-xl overflow-hidden">
      <div className="px-4 py-3 bg-[#f7f9fc] border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Navigation className="w-4 h-4 text-[#218653]" />
          <span className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
            Live Fleet &amp; Approved Workshop Map
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#44474e]">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#218653] inline-block" />
            Available
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#da7912] inline-block" />
            In Transit
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#ba1a1a] inline-block" />
            Under Repair
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#1d4ed8] inline-block" />
            Approved Workshop
          </span>
        </div>
      </div>

      <div className="relative h-[380px] sm:h-[440px] w-full bg-[#eef2f6]">
        <GoogleMap
          mapId="DEMO_MAP_ID"
          defaultCenter={INDIA_CENTER}
          defaultZoom={5}
          gestureHandling="greedy"
          disableDefaultUI={false}
          streetViewControl={false}
          fullscreenControl={false}
          mapTypeControl={false}
          internalUsageAttributionIds={[MAPS_ATTRIBUTION_ID]}
          className="w-full h-full"
        >
          {fleet.map((v) => (
            <VehicleMapPin
              key={v.vehicleId}
              vehicle={v}
              selected={selectedVehicle?.vehicleId === v.vehicleId}
              infoOpen={infoTarget?.kind === 'VEHICLE' && infoTarget.id === v.vehicleId}
              onSelect={() => {
                onSelectVehicle(v.vehicleId);
                setInfoTarget({ kind: 'VEHICLE', id: v.vehicleId });
              }}
              onCloseInfo={() => setInfoTarget(null)}
              onOpenRepairModal={onOpenRepairModal}
            />
          ))}

          {providers.map((p) => (
            <WorkshopMapPin
              key={p.id}
              provider={p}
              selected={selectedProvider?.id === p.id}
              infoOpen={infoTarget?.kind === 'PROVIDER' && infoTarget.id === p.id}
              onSelect={() => {
                onSelectProvider(p);
                setInfoTarget({ kind: 'PROVIDER', id: p.id });
              }}
              onCloseInfo={() => setInfoTarget(null)}
              onPickProvider={onSelectProvider}
            />
          ))}
        </GoogleMap>

        {/* Map Toolbar */}
        <div className="absolute top-3 left-3 z-10 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleFitAll}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/95 hover:bg-white border border-[#c4c6cf] text-[#001633] text-[11px] font-semibold shadow-sm cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
            <span>Fit Fleet</span>
          </button>
          {selectedVehicle?.currentLat != null && (
            <button
              type="button"
              onClick={handleFocusTruck}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/95 hover:bg-white border border-[#c4c6cf] text-[#001633] text-[11px] font-semibold shadow-sm cursor-pointer"
            >
              <Crosshair className="w-3 h-3 text-[#da7912]" />
              <span>Focus {selectedVehicle.regNo}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setMapType((t) => (t === 'roadmap' ? 'hybrid' : 'roadmap'))}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/95 hover:bg-white border border-[#c4c6cf] text-[#001633] text-[11px] font-semibold shadow-sm cursor-pointer"
          >
            <Layers className="w-3 h-3" />
            <span>{mapType === 'roadmap' ? 'Satellite' : 'Map'}</span>
          </button>
        </div>

        {/* Route Distance / ETA Floating Pill */}
        {selectedVehicle && selectedProvider && (routeEta || computingRoute) && (
          <div className="absolute bottom-3 left-3 z-10 bg-white/95 border border-[#c4c6cf] rounded-lg px-3 py-2 shadow-sm flex items-center gap-2.5 text-xs">
            <RouteIcon className="w-4 h-4 text-[#218653] shrink-0" />
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-[#44474e]">
                {selectedVehicle.regNo} → {selectedProvider.businessName}
              </div>
              <div className="font-bold text-[#001633] tabular-nums">
                {computingRoute
                  ? 'Computing highway route...'
                  : `${routeEta?.distanceKm} km · ${routeEta?.durationFormatted}`}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Proximity Approved Workshops Strip for Selected Truck */}
      {selectedVehicle && selectedVehicle.currentLat != null && selectedVehicle.currentLng != null && (
        <div className="p-3.5 bg-[#f7f9fc] border-t border-[#e0e3e6] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold uppercase tracking-[0.06em] text-[#001633]">
              Approved Workshops Near {selectedVehicle.regNo} ({selectedVehicle.currentLocationLabel || 'Live GPS'})
            </span>
            <span className="text-[11px] text-[#44474e]">
              Showing paid + KYC-approved workshops only
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {providers
              .map((p) => ({
                provider: p,
                distKm: haversineFallbackKm(
                  selectedVehicle.currentLat!,
                  selectedVehicle.currentLng!,
                  p.lat,
                  p.lng
                ),
              }))
              .sort((a, b) => a.distKm - b.distKm)
              .slice(0, 3)
              .map(({ provider: p, distKm }) => {
                const inRange = distKm <= (p.serviceRadiusKm || 80);
                return (
                  <div
                    key={p.id}
                    className={`p-2.5 rounded-lg border text-xs flex flex-col justify-between gap-2 ${
                      selectedProvider?.id === p.id
                        ? 'border-[#218653] bg-[#e6f4ec]/50'
                        : 'border-[#e0e3e6] bg-white'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-bold text-[#001633] truncate">{p.businessName}</span>
                        <span
                          className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            inRange
                              ? 'bg-[#e6f4ec] text-[#17643d]'
                              : 'bg-[#eef2f6] text-[#44474e]'
                          }`}
                        >
                          {distKm} km
                        </span>
                      </div>
                      <div className="text-[11px] text-[#44474e] truncate">{p.address}</div>
                      {p.inStockParts && p.inStockParts.length > 0 && (
                        <div className="text-[10px] text-[#17643d] font-medium truncate">
                          Stock: {p.inStockParts.slice(0, 2).join(' · ')}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {buildTelHref(p.phone) && (
                        <a
                          href={buildTelHref(p.phone)!}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#001633] text-white text-[11px] font-semibold"
                        >
                          <Phone className="w-3 h-3" />
                          <span>{p.phone}</span>
                        </a>
                      )}
                      {buildWhatsAppHref(
                        p.whatsappPhone || p.phone,
                        `Hello ${p.businessName}, Truck ${selectedVehicle.regNo} is near ${selectedVehicle.currentLocationLabel || p.city} (${distKm} km away) and needs roadside / tyre / spare parts assistance.`
                      ) && (
                        <a
                          href={
                            buildWhatsAppHref(
                              p.whatsappPhone || p.phone,
                              `Hello ${p.businessName}, Truck ${selectedVehicle.regNo} is near ${selectedVehicle.currentLocationLabel || p.city} (${distKm} km away) and needs roadside / tyre / spare parts assistance.`
                            )!
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2 py-1 rounded bg-[#218653] text-white text-[11px] font-semibold"
                        >
                          WhatsApp
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProvider(p);
                          setInfoTarget({ kind: 'PROVIDER', id: p.id });
                        }}
                        className="px-2 py-1 rounded border border-[#c4c6cf] bg-white text-[#001633] text-[11px] font-semibold cursor-pointer"
                      >
                        Route ETA
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
}

export function ServiceConnectMapsHub({
  fleet,
  providers,
  selectedVehicleId,
  selectedProviderId,
  vehicleHistory,
  onSelectVehicle,
  onSelectProvider,
  onOpenRepairModal,
}: {
  fleet: FleetTelemetryItem[];
  providers: ServiceProviderProfile[];
  selectedVehicleId: string;
  selectedProviderId: string;
  vehicleHistory: VehicleTelemetryPoint[];
  onSelectVehicle: (vehicleId: string) => void;
  onSelectProvider: (provider: ServiceProviderProfile) => void;
  onOpenRepairModal?: (vehicleId: string) => void;
}) {
  const rawEnvKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const buildKey = rawEnvKey && !rawEnvKey.includes('YOUR_GOOGLE_MAPS_API_KEY') ? rawEnvKey : '';
  const [apiKey, setApiKey] = useState<string>(buildKey);
  const [resolvingKey, setResolvingKey] = useState<boolean>(!buildKey);

  useEffect(() => {
    if (buildKey) {
      setApiKey(buildKey);
      setResolvingKey(false);
      return;
    }
    let cancelled = false;
    api<{ apiKey: string }>('/maps/config')
      .then((res) => {
        if (cancelled) return;
        const k = (res.apiKey || '').trim();
        if (k && !k.includes('YOUR_GOOGLE_MAPS_API_KEY')) {
          setApiKey(k);
        }
      })
      .catch(() => {
        // Fallback summary UI below remains active
      })
      .finally(() => {
        if (!cancelled) setResolvingKey(false);
      });
    return () => {
      cancelled = true;
    };
  }, [buildKey]);

  const selectedVehicle = fleet.find((v) => v.vehicleId === selectedVehicleId) ?? fleet[0] ?? null;
  const selectedProvider = providers.find((p) => p.id === selectedProviderId) ?? null;

  if (resolvingKey) {
    return (
      <div className="bg-white border border-[#e0e3e6] rounded-xl p-8 text-center text-sm text-[#44474e]">
        Loading Google Maps Service Connect telemetry canvas...
      </div>
    );
  }

  if (!apiKey) {
    // Interactive corridor telemetry summary when live Maps API key is not configured
    return (
      <div className="bg-white border border-[#e0e3e6] rounded-xl overflow-hidden">
        <div className="px-4 py-3 bg-[#f7f9fc] border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#001633]" />
            <span className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
              Fleet Telemetry &amp; Approved Workshop Matrix
            </span>
          </div>
          <span className="text-[11px] text-[#74777f]">
            {fleet.length} Fleet Vehicles · {providers.length} Approved Workshops
          </span>
        </div>

        <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              Live Fleet Positions ({fleet.length})
            </div>
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {fleet.map((v) => {
                const colors = getVehicleStatusColors(v.operationalStatus);
                const isSel = selectedVehicle?.vehicleId === v.vehicleId;
                return (
                  <button
                    key={v.vehicleId}
                    type="button"
                    onClick={() => onSelectVehicle(v.vehicleId)}
                    className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                      isSel
                        ? 'border-[#001633] bg-[#f2f4f7]'
                        : 'border-[#e0e3e6] bg-white hover:bg-[#f7f9fc]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-[#001633]">{v.regNo}</span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded ${colors.badgeClass}`}
                      >
                        {v.operationalStatus.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="text-xs text-[#191c1e] mt-1">
                      {v.currentLocationLabel || 'No GPS coordinate pinned yet'}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#74777f] font-mono mt-1">
                      <span>
                        {v.currentLat != null && v.currentLng != null
                          ? `${v.currentLat.toFixed(4)}° N, ${v.currentLng.toFixed(4)}° E`
                          : 'Awaiting telemetry'}
                      </span>
                      <span>{v.lastTelemetrySource || 'DRIVER_APP'}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              Nearby Approved Workshops ({providers.length})
            </div>
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {providers.map((p) => {
                const isSel = selectedProvider?.id === p.id;
                const distKm =
                  selectedVehicle?.currentLat != null && selectedVehicle?.currentLng != null
                    ? haversineFallbackKm(
                        selectedVehicle.currentLat,
                        selectedVehicle.currentLng,
                        p.lat,
                        p.lng
                      )
                    : p.distanceKm;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelectProvider(p)}
                    className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                      isSel
                        ? 'border-[#218653] bg-[#e6f4ec]/50'
                        : 'border-[#e0e3e6] bg-white hover:bg-[#f7f9fc]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#001633]">{p.businessName}</span>
                      {distKm != null && (
                        <span className="font-mono text-[11px] font-semibold text-[#218653]">
                          ~{distKm} km
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#44474e] mt-0.5">{p.address}</div>
                    <div className="flex items-center gap-2 text-[11px] text-[#74777f] mt-1">
                      <span>{p.categories.join(', ')}</span>
                      {p.is24x7 && (
                        <span className="inline-flex items-center gap-0.5 text-[#218653] font-semibold">
                          <Clock className="w-3 h-3" /> 24x7
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <APIProvider apiKey={apiKey} libraries={['marker', 'routes']} language="en" region="IN">
      <ServiceConnectMapCanvas
        fleet={fleet}
        providers={providers}
        selectedVehicleId={selectedVehicleId}
        selectedProviderId={selectedProviderId}
        vehicleHistory={vehicleHistory}
        onSelectVehicle={onSelectVehicle}
        onSelectProvider={onSelectProvider}
        onOpenRepairModal={onOpenRepairModal}
      />
    </APIProvider>
  );
}
