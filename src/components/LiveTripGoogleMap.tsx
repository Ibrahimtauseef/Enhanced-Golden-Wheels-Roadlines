import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Compass,
  Crosshair,
  Layers,
  MapPin,
  Maximize2,
  Navigation,
  Phone,
  Route as RouteIcon,
  ShieldCheck,
  Truck,
  Wrench,
} from 'lucide-react';
import { api } from '../lib/api';
import { buildTelHref, buildWhatsAppHref } from '../lib/whatsapp';
import {
  formatDateTimeIN,
  type Booking,
  type GpsPing,
  type Load,
  type NearbyWorkshopSummary,
  type RepairRequest,
  type Trip,
  type Vehicle,
} from '../types';
import { IndiaCorridorMap } from './IndiaCorridorMap';

export interface LiveEtaSummary {
  distanceKm: number;
  durationMillis: number;
  staticDurationMillis?: number;
  trafficDelayMinutes?: number;
  durationFormatted: string;
  arrivalTimeFormatted: string;
  trafficAware: boolean;
}

type InfoTarget =
  | { kind: 'ORIGIN' }
  | { kind: 'DEST' }
  | { kind: 'TRUCK' }
  | { kind: 'PING'; pingId: string }
  | { kind: 'WORKSHOP'; providerId: string }
  | null;

const MAPS_ATTRIBUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';
const INDIA_DEFAULT_CENTER: google.maps.LatLngLiteral = { lat: 20.5937, lng: 78.9629 };

function formatDurationMs(ms: number): string {
  const totalMinutes = Math.max(1, Math.round(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

function formatEtaClockIST(durationMillis: number): string {
  const etaDate = new Date(Date.now() + durationMillis);
  return etaDate.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isQuotaExhaustedError(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message || err || '').toUpperCase();
  const status = String((err as { status?: string | number })?.status || '').toUpperCase();
  const code = (err as { code?: string | number })?.code;
  return (
    code === 429 ||
    status === '429' ||
    status === 'RESOURCE_EXHAUSTED' ||
    status === 'OVER_QUERY_LIMIT' ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('OVERQUOTAMAPERROR') ||
    msg.includes('QUOTA')
  );
}

function OriginPinMarker({
  position,
  city,
  address,
  isOpen,
  onSelect,
  onClose,
}: {
  position: google.maps.LatLngLiteral;
  city: string;
  address: string;
  isOpen: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={position}
        onClick={onSelect}
        title={`Origin: ${city}`}
        zIndex={30}
      >
        <Pin background="#001633" borderColor="#ffffff" glyphColor="#ffffff" scale={1.05}>
          <span className="text-[10px] font-bold">A</span>
        </Pin>
      </AdvancedMarker>
      {isOpen && marker && (
        <InfoWindow anchor={marker} onCloseClick={onClose} maxWidth={250}>
          <div className="p-0.5 text-xs space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
              Origin Loading Point
            </div>
            <div className="font-bold text-[#001633]">{city}</div>
            <div className="text-[#44474e] leading-snug">{address}</div>
            <div className="font-mono text-[11px] text-[#74777f] tabular-nums pt-0.5">
              {position.lat.toFixed(4)}° N, {position.lng.toFixed(4)}° E
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function DestinationPinMarker({
  position,
  city,
  address,
  delivered,
  isOpen,
  onSelect,
  onClose,
}: {
  position: google.maps.LatLngLiteral;
  city: string;
  address: string;
  delivered: boolean;
  isOpen: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={position}
        onClick={onSelect}
        title={`Destination: ${city}`}
        zIndex={30}
      >
        <Pin background="#218653" borderColor="#ffffff" glyphColor="#ffffff" scale={1.05}>
          <span className="text-[10px] font-bold">B</span>
        </Pin>
      </AdvancedMarker>
      {isOpen && marker && (
        <InfoWindow anchor={marker} onCloseClick={onClose} maxWidth={250}>
          <div className="p-0.5 text-xs space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#218653]">
              {delivered ? 'Delivered Destination' : 'Unloading Destination'}
            </div>
            <div className="font-bold text-[#001633]">{city}</div>
            <div className="text-[#44474e] leading-snug">{address}</div>
            <div className="font-mono text-[11px] text-[#74777f] tabular-nums pt-0.5">
              {position.lat.toFixed(4)}° N, {position.lng.toFixed(4)}° E
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function HistoricalPingMarker({
  ping,
  sequenceNo,
  isOpen,
  onSelect,
  onClose,
}: {
  ping: GpsPing;
  sequenceNo: number;
  isOpen: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: ping.lat, lng: ping.lng }}
        onClick={onSelect}
        title={`Checkpoint #${sequenceNo}: ${ping.locationLabel}`}
        zIndex={35}
      >
        <div
          className={`w-6 h-6 rounded-full border-2 flex items-center justify-center text-[10px] font-bold tabular-nums shadow-sm transition-transform ${
            isOpen
              ? 'bg-[#001633] border-white text-white scale-110'
              : 'bg-white border-[#3e608b] text-[#001633] hover:scale-110'
          }`}
        >
          {sequenceNo}
        </div>
      </AdvancedMarker>
      {isOpen && marker && (
        <InfoWindow anchor={marker} onCloseClick={onClose} maxWidth={260}>
          <div className="p-0.5 text-xs space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                Checkpoint #{sequenceNo}
              </span>
              <span className="font-mono text-[11px] text-[#44474e] tabular-nums">
                {ping.speedKmph} km/h
              </span>
            </div>
            <div className="font-bold text-[#001633]">{ping.locationLabel}</div>
            <div className="font-mono text-[11px] text-[#44474e] tabular-nums">
              {ping.lat.toFixed(4)}° N, {ping.lng.toFixed(4)}° E
            </div>
            <div className="text-[11px] text-[#74777f] tabular-nums">
              {formatDateTimeIN(ping.at)}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function LiveTruckMarker({
  position,
  regNo,
  driverName,
  latestPing,
  etaSummary,
  delivered,
  isOpen,
  onSelect,
  onClose,
}: {
  position: google.maps.LatLngLiteral;
  regNo: string;
  driverName?: string;
  latestPing?: GpsPing;
  etaSummary: LiveEtaSummary | null;
  delivered: boolean;
  isOpen: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={position}
        onClick={onSelect}
        title={`${regNo} · Live Freight Position`}
        zIndex={60}
      >
        <div className="flex flex-col items-center cursor-pointer select-none">
          <div
            className={`px-2 py-1 rounded-md border-2 border-white shadow-md flex items-center gap-1.5 text-white ${
              delivered ? 'bg-[#218653]' : 'bg-[#da7912]'
            }`}
          >
            <Truck className="w-3.5 h-3.5 shrink-0" />
            <span className="font-mono text-[11px] font-bold tracking-tight whitespace-nowrap">
              {regNo}
            </span>
          </div>
          <div
            className={`w-2.5 h-2.5 rotate-45 -mt-1.5 border-r-2 border-b-2 border-white ${
              delivered ? 'bg-[#218653]' : 'bg-[#da7912]'
            }`}
          />
        </div>
      </AdvancedMarker>
      {isOpen && marker && (
        <InfoWindow anchor={marker} onCloseClick={onClose} maxWidth={280}>
          <div className="p-0.5 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono font-bold text-[#001633]">{regNo}</span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                  delivered
                    ? 'bg-[#e6f4ec] text-[#218653]'
                    : 'bg-[#fff3e6] text-[#9e5305]'
                }`}
              >
                {delivered ? 'Delivered' : 'Live GPS'}
              </span>
            </div>
            {driverName && (
              <div className="text-[#44474e]">
                Driver: <span className="font-semibold text-[#001633]">{driverName}</span>
              </div>
            )}
            {latestPing ? (
              <>
                <div className="font-semibold text-[#001633]">{latestPing.locationLabel}</div>
                <div className="font-mono text-[11px] text-[#44474e] tabular-nums">
                  {latestPing.lat.toFixed(4)}° N, {latestPing.lng.toFixed(4)}° E ·{' '}
                  {latestPing.speedKmph} km/h
                </div>
                <div className="text-[11px] text-[#74777f] tabular-nums">
                  Last ping: {formatDateTimeIN(latestPing.at)}
                </div>
              </>
            ) : (
              <div className="text-[#44474e]">Staged at origin awaiting first highway ping</div>
            )}
            {etaSummary && !delivered && (
              <div className="pt-1 border-t border-[#e0e3e6] text-[11px] text-[#001633] tabular-nums">
                ETA: <span className="font-bold">{etaSummary.durationFormatted}</span> (
                {etaSummary.distanceKm} km left · {etaSummary.arrivalTimeFormatted})
              </div>
            )}
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function NearbyWorkshopMarker({
  workshop,
  isAssigned,
  isOpen,
  onSelect,
  onClose,
}: {
  workshop: NearbyWorkshopSummary;
  isAssigned: boolean;
  isOpen: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const telHref = buildTelHref(workshop.phone);
  const waHref = buildWhatsAppHref(
    workshop.whatsappPhone || workshop.phone,
    `Hello ${workshop.businessName}, inquiring regarding trip truck assistance / tyre or spare part availability.`
  );

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: workshop.lat, lng: workshop.lng }}
        onClick={onSelect}
        title={`${workshop.businessName} (${workshop.distanceKm} km)`}
        zIndex={isAssigned ? 55 : 28}
      >
        <Pin
          background={isAssigned ? '#0f766e' : '#1d4ed8'}
          borderColor="#ffffff"
          glyphColor="#ffffff"
          scale={isAssigned ? 1.15 : 0.92}
        >
          <Wrench className="w-3 h-3" />
        </Pin>
      </AdvancedMarker>
      {isOpen && marker && (
        <InfoWindow anchor={marker} onCloseClick={onClose} maxWidth={280}>
          <div className="p-0.5 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-[0.06em] text-[#218653]">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                {isAssigned ? 'Assigned Active Workshop' : 'GWR Paid & Approved'}
              </span>
              {workshop.is24x7 && (
                <span className="px-1.5 py-0.5 rounded bg-[#e6f4ec] text-[#17643d]">24×7</span>
              )}
            </div>
            <div className="font-bold text-[#001633]">{workshop.businessName}</div>
            <div className="text-[#44474e] leading-snug">{workshop.address}</div>
            <div className="text-[11px] text-[#44474e]">
              {workshop.categories.map((c) => c.replace(/_/g, ' ')).join(', ')} ·{' '}
              <strong className="text-[#001633]">{workshop.distanceKm} km</strong>
            </div>
            {workshop.inStockParts && workshop.inStockParts.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {workshop.inStockParts.slice(0, 3).map((part, idx) => (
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
              {telHref && (
                <a
                  href={telHref}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#001633] text-white text-[11px] font-semibold"
                >
                  <Phone className="w-3 h-3" />
                  <span>{workshop.phone}</span>
                </a>
              )}
              {waHref && (
                <a
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2 py-1 rounded bg-[#218653] text-white text-[11px] font-semibold"
                >
                  WhatsApp
                </a>
              )}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function CorridorMapCanvas({
  load,
  trip,
  vehicle,
  booking,
  nearbyWorkshops = [],
  activeRepair,
  onEtaChange,
}: {
  load: Load;
  trip: Trip;
  vehicle?: Vehicle;
  booking: Booking;
  nearbyWorkshops?: NearbyWorkshopSummary[];
  activeRepair?: RepairRequest | null;
  onEtaChange?: (eta: LiveEtaSummary | null) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');

  const [originPos, setOriginPos] = useState<google.maps.LatLngLiteral | null>(null);
  const [destPos, setDestPos] = useState<google.maps.LatLngLiteral | null>(null);
  const [baselineViewport, setBaselineViewport] = useState<google.maps.LatLngBounds | null>(null);
  const [liveEta, setLiveEta] = useState<LiveEtaSummary | null>(null);
  const [routeNotice, setRouteNotice] = useState<string | null>(null);
  const [computingEta, setComputingEta] = useState(false);

  const [selectedInfo, setSelectedInfo] = useState<InfoTarget>(null);
  const [autoFollow, setAutoFollow] = useState(true);
  const [mapType, setMapType] = useState<'roadmap' | 'hybrid'>('roadmap');

  const plannedPolylinesRef = useRef<google.maps.Polyline[]>([]);
  const historyPolylineRef = useRef<google.maps.Polyline | null>(null);
  const initialBoundsFittedRef = useRef(false);
  const prevPingCountRef = useRef(trip.pings.length);

  const latestPing = trip.pings[trip.pings.length - 1];
  const priorPings = useMemo(
    () => (trip.pings.length > 1 ? trip.pings.slice(0, -1) : []),
    [trip.pings]
  );

  const originQuery = useMemo(
    () =>
      load.originAddress
        ? `${load.originAddress}, ${load.originCity}, India`
        : `${load.originCity}, India`,
    [load.originAddress, load.originCity]
  );

  const destQuery = useMemo(
    () =>
      load.destAddress
        ? `${load.destAddress}, ${load.destCity}, India`
        : `${load.destCity}, India`,
    [load.destAddress, load.destCity]
  );

  const truckPosition = useMemo<google.maps.LatLngLiteral | null>(() => {
    if (latestPing) return { lat: latestPing.lat, lng: latestPing.lng };
    return originPos;
  }, [latestPing, originPos]);

  // Sync map type changes cleanly with the underlying Map instance
  useEffect(() => {
    if (!map) return;
    map.setMapTypeId(mapType);
  }, [map, mapType]);

  // 1. Compute baseline corridor origin & destination coordinates via Routes API
  useEffect(() => {
    if (!routesLib) return;
    let cancelled = false;
    setRouteNotice(null);

    const request: google.maps.routes.ComputeRoutesRequest = {
      origin: originQuery,
      destination: destQuery,
      travelMode: 'DRIVING' as google.maps.TravelMode,
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
      internalUsageAttributionIds: [MAPS_ATTRIBUTION_ID],
    };

    routesLib.Route.computeRoutes(request)
      .then(({ routes }) => {
        if (cancelled || !routes || routes.length === 0) return;
        const baseline = routes[0];
        const path = baseline.path;
        if (path && path.length > 0) {
          setOriginPos({ lat: path[0].lat, lng: path[0].lng });
          const last = path[path.length - 1];
          setDestPos({ lat: last.lat, lng: last.lng });
        }
        if (baseline.viewport) {
          setBaselineViewport(baseline.viewport);
        }
        if (
          !trip.deliveredAt &&
          trip.pings.length === 0 &&
          baseline.distanceMeters != null &&
          baseline.durationMillis != null
        ) {
          const summary: LiveEtaSummary = {
            distanceKm: Math.max(1, Math.round(baseline.distanceMeters / 1000)),
            durationMillis: baseline.durationMillis,
            durationFormatted: formatDurationMs(baseline.durationMillis),
            arrivalTimeFormatted: formatEtaClockIST(baseline.durationMillis),
            trafficAware: false,
          };
          setLiveEta(summary);
          onEtaChange?.(summary);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (isQuotaExhaustedError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        } else {
          setRouteNotice('Live road routing temporarily unavailable; showing GPS telemetry.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [routesLib, originQuery, destQuery, trip.deliveredAt, trip.pings.length, onEtaChange]);

  // 2. Compute live traffic-aware remaining route & ETA from truck position -> destination
  useEffect(() => {
    if (!routesLib || !map) return;

    plannedPolylinesRef.current.forEach((p) => p.setMap(null));
    plannedPolylinesRef.current = [];

    if (trip.deliveredAt) {
      setLiveEta(null);
      onEtaChange?.(null);
      return;
    }

    const activeOrigin: string | google.maps.LatLngLiteral = latestPing
      ? { lat: latestPing.lat, lng: latestPing.lng }
      : originQuery;
    const activeDest: string | google.maps.LatLngLiteral = destPos ?? destQuery;

    let cancelled = false;
    setComputingEta(true);

    const request: google.maps.routes.ComputeRoutesRequest = {
      origin: activeOrigin,
      destination: activeDest,
      travelMode: 'DRIVING' as google.maps.TravelMode,
      routingPreference: 'TRAFFIC_AWARE',
      fields: ['path', 'distanceMeters', 'durationMillis', 'staticDurationMillis', 'viewport'],
      internalUsageAttributionIds: [MAPS_ATTRIBUTION_ID],
    };

    routesLib.Route.computeRoutes(request)
      .then(({ routes }) => {
        if (cancelled) return;
        setComputingEta(false);
        if (!routes || routes.length === 0) return;

        const primaryRoute = routes[0];
        const polylines = primaryRoute.createPolylines({
          polylineOptions: {
            strokeColor: '#3e608b',
            strokeOpacity: 0.72,
            strokeWeight: 4,
            zIndex: 10,
          },
        });
        polylines.forEach((p) => p.setMap(map));
        plannedPolylinesRef.current = polylines;

        if (primaryRoute.distanceMeters != null && primaryRoute.durationMillis != null) {
          const staticMs =
            typeof primaryRoute.staticDurationMillis === 'number' &&
            Number.isFinite(primaryRoute.staticDurationMillis)
              ? primaryRoute.staticDurationMillis
              : undefined;
          const delayMins =
            staticMs != null
              ? Math.round((primaryRoute.durationMillis - staticMs) / 60000)
              : undefined;
          const summary: LiveEtaSummary = {
            distanceKm: Math.max(1, Math.round(primaryRoute.distanceMeters / 1000)),
            durationMillis: primaryRoute.durationMillis,
            staticDurationMillis: staticMs,
            trafficDelayMinutes: delayMins,
            durationFormatted: formatDurationMs(primaryRoute.durationMillis),
            arrivalTimeFormatted: formatEtaClockIST(primaryRoute.durationMillis),
            trafficAware: true,
          };
          setLiveEta(summary);
          onEtaChange?.(summary);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setComputingEta(false);
        if (isQuotaExhaustedError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        } else {
          setRouteNotice('Using latest corridor telemetry ETA.');
        }
      });

    return () => {
      cancelled = true;
      plannedPolylinesRef.current.forEach((p) => p.setMap(null));
      plannedPolylinesRef.current = [];
    };
  }, [routesLib, map, latestPing, originQuery, destPos, destQuery, trip.deliveredAt, onEtaChange]);

  // 3. Draw solid traveled Route History polyline from origin through all recorded GPS pings
  useEffect(() => {
    if (!map) return;
    if (historyPolylineRef.current) {
      historyPolylineRef.current.setMap(null);
      historyPolylineRef.current = null;
    }

    const historyPoints: google.maps.LatLngLiteral[] = [];
    if (originPos) {
      historyPoints.push(originPos);
    }
    for (const p of trip.pings) {
      historyPoints.push({ lat: p.lat, lng: p.lng });
    }

    if (historyPoints.length >= 2) {
      historyPolylineRef.current = new google.maps.Polyline({
        path: historyPoints,
        geodesic: true,
        strokeColor: '#001633',
        strokeOpacity: 0.95,
        strokeWeight: 4.5,
        zIndex: 25,
        map,
      });
    }

    return () => {
      if (historyPolylineRef.current) {
        historyPolylineRef.current.setMap(null);
        historyPolylineRef.current = null;
      }
    };
  }, [map, originPos, trip.pings]);

  const fitFullRoute = useCallback(() => {
    if (!map) return;
    const bounds = new google.maps.LatLngBounds();
    let hasPoint = false;

    if (originPos) {
      bounds.extend(originPos);
      hasPoint = true;
    }
    if (destPos) {
      bounds.extend(destPos);
      hasPoint = true;
    }
    for (const p of trip.pings) {
      bounds.extend({ lat: p.lat, lng: p.lng });
      hasPoint = true;
    }

    if (hasPoint) {
      map.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 });
    } else if (baselineViewport) {
      map.fitBounds(baselineViewport, { top: 48, right: 48, bottom: 48, left: 48 });
    }
  }, [map, originPos, destPos, trip.pings, baselineViewport]);

  // Fit initial viewport once coordinates resolve
  useEffect(() => {
    if (!map || initialBoundsFittedRef.current) return;
    if (originPos || destPos || trip.pings.length > 0 || baselineViewport) {
      initialBoundsFittedRef.current = true;
      fitFullRoute();
    }
  }, [map, originPos, destPos, trip.pings.length, baselineViewport, fitFullRoute]);

  // Auto-follow live vehicle when new GPS pings arrive
  useEffect(() => {
    if (!map) return;
    if (trip.pings.length > prevPingCountRef.current) {
      prevPingCountRef.current = trip.pings.length;
      if (autoFollow && latestPing) {
        map.panTo({ lat: latestPing.lat, lng: latestPing.lng });
      }
    }
  }, [map, trip.pings.length, autoFollow, latestPing]);

  const focusVehicle = () => {
    if (!map || !truckPosition) return;
    map.panTo(truckPosition);
    const currentZoom = map.getZoom() ?? 6;
    if (currentZoom < 10) {
      map.setZoom(10);
    }
    setSelectedInfo({ kind: 'TRUCK' });
  };

  const focusPing = (ping: GpsPing) => {
    if (map) {
      map.panTo({ lat: ping.lat, lng: ping.lng });
      const currentZoom = map.getZoom() ?? 6;
      if (currentZoom < 9) {
        map.setZoom(9);
      }
    }
    const isLatest = latestPing?.id === ping.id;
    setSelectedInfo(isLatest ? { kind: 'TRUCK' } : { kind: 'PING', pingId: ping.id });
  };

  return (
    <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden shadow-[0_2px_10px_rgba(0,22,51,0.04)]">
      {/* Top GPS Telemetry & ETA Header */}
      <div className="px-4 py-3 border-b border-[#e0e3e6] bg-[#f2f4f7] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Compass className="w-4 h-4 text-[#001633]" />
          <span className="text-xs font-bold uppercase tracking-[0.08em] text-[#44474e]">
            Interactive GPS Corridor Map
          </span>
          {!trip.deliveredAt && (
            <span className="px-2 py-0.5 rounded bg-[#e6f4ec] border border-[#a7dec0] text-[#218653] text-[10px] font-bold uppercase tracking-wider">
              Live
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          {latestPing ? (
            <span className="font-mono text-[#001633] tabular-nums">
              {latestPing.lat.toFixed(4)}° N, {latestPing.lng.toFixed(4)}° E · {latestPing.speedKmph}{' '}
              km/h
            </span>
          ) : (
            <span className="text-[#74777f]">Awaiting first GPS ping</span>
          )}

          {!trip.deliveredAt && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white border border-[#c4c6cf] text-[#001633] font-semibold tabular-nums">
              <Clock className="w-3.5 h-3.5 text-[#3e608b]" />
              {computingEta ? (
                <span>Updating ETA...</span>
              ) : liveEta ? (
                <span>
                  ETA {liveEta.durationFormatted} · {liveEta.distanceKm} km left
                </span>
              ) : (
                <span>ETA: {trip.etaText}</span>
              )}
            </span>
          )}
        </div>
      </div>

      {/* Map Viewport (explicit CSS height required by CF2) */}
      <div className="relative w-full h-[380px] sm:h-[440px] bg-[#eceef1]">
        <GoogleMap
          mapId="DEMO_MAP_ID"
          defaultCenter={latestPing ? { lat: latestPing.lat, lng: latestPing.lng } : INDIA_DEFAULT_CENTER}
          defaultZoom={latestPing ? 6 : 5}
          gestureHandling="greedy"
          streetViewControl={false}
          fullscreenControl={false}
          mapTypeControl={false}
          internalUsageAttributionIds={[MAPS_ATTRIBUTION_ID]}
          className="w-full h-full"
        >
          {originPos && (
            <OriginPinMarker
              position={originPos}
              city={load.originCity}
              address={load.originAddress || load.originCity}
              isOpen={selectedInfo?.kind === 'ORIGIN'}
              onSelect={() => setSelectedInfo({ kind: 'ORIGIN' })}
              onClose={() => setSelectedInfo(null)}
            />
          )}

          {destPos && (
            <DestinationPinMarker
              position={destPos}
              city={load.destCity}
              address={load.destAddress || load.destCity}
              delivered={Boolean(trip.deliveredAt)}
              isOpen={selectedInfo?.kind === 'DEST'}
              onSelect={() => setSelectedInfo({ kind: 'DEST' })}
              onClose={() => setSelectedInfo(null)}
            />
          )}

          {priorPings.map((ping, idx) => (
            <HistoricalPingMarker
              key={ping.id}
              ping={ping}
              sequenceNo={idx + 1}
              isOpen={selectedInfo?.kind === 'PING' && selectedInfo.pingId === ping.id}
              onSelect={() => setSelectedInfo({ kind: 'PING', pingId: ping.id })}
              onClose={() => setSelectedInfo(null)}
            />
          ))}

          {truckPosition && (
            <LiveTruckMarker
              position={truckPosition}
              regNo={vehicle?.regNo || 'Fleet Unit'}
              driverName={booking.driverName}
              latestPing={latestPing}
              etaSummary={liveEta}
              delivered={Boolean(trip.deliveredAt)}
              isOpen={selectedInfo?.kind === 'TRUCK'}
              onSelect={() => setSelectedInfo({ kind: 'TRUCK' })}
              onClose={() => setSelectedInfo(null)}
            />
          )}

          {nearbyWorkshops.map((w) => (
            <NearbyWorkshopMarker
              key={w.id}
              workshop={w}
              isAssigned={activeRepair?.providerId === w.id}
              isOpen={selectedInfo?.kind === 'WORKSHOP' && selectedInfo.providerId === w.id}
              onSelect={() => setSelectedInfo({ kind: 'WORKSHOP', providerId: w.id })}
              onClose={() => setSelectedInfo(null)}
            />
          ))}
        </GoogleMap>

        {/* Floating Map Controls */}
        <div className="absolute top-3 left-3 z-10 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={fitFullRoute}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/95 hover:bg-white border border-[#c4c6cf] text-[#001633] text-[11px] font-semibold shadow-sm cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
            <span>Fit Route</span>
          </button>
          {truckPosition && (
            <button
              type="button"
              onClick={focusVehicle}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/95 hover:bg-white border border-[#c4c6cf] text-[#001633] text-[11px] font-semibold shadow-sm cursor-pointer"
            >
              <Crosshair className="w-3 h-3 text-[#da7912]" />
              <span>Focus Vehicle</span>
            </button>
          )}
          {!trip.deliveredAt && (
            <button
              type="button"
              onClick={() => setAutoFollow((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-[11px] font-semibold shadow-sm cursor-pointer ${
                autoFollow
                  ? 'bg-[#001633] border-[#001633] text-white'
                  : 'bg-white/95 border-[#c4c6cf] text-[#44474e]'
              }`}
            >
              <Navigation className="w-3 h-3" />
              <span>{autoFollow ? 'Auto-Follow On' : 'Auto-Follow Off'}</span>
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

        {/* Floating Live ETA Card (Desktop bottom-left) */}
        {liveEta && !trip.deliveredAt && (
          <div className="hidden sm:flex absolute bottom-3 left-3 z-10 items-center gap-3 px-3 py-2 rounded-lg bg-white/95 border border-[#c4c6cf] shadow-sm text-xs">
            <div className="w-8 h-8 rounded bg-[#f2f4f7] flex items-center justify-center text-[#001633]">
              <RouteIcon className="w-4 h-4" />
            </div>
            <div className="tabular-nums">
              <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                {liveEta.trafficAware ? 'Traffic-Aware ETA' : 'Estimated Transit'}
              </div>
              <div className="font-bold text-[#001633]">
                {liveEta.durationFormatted} · {liveEta.distanceKm} km remaining
              </div>
              <div className="text-[11px] text-[#44474e]">
                Expected arrival: {liveEta.arrivalTimeFormatted} IST
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Legend + Route Notice */}
      <div className="px-4 py-2.5 border-t border-[#e0e3e6] bg-[#f7f9fc] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#44474e]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-1 rounded bg-[#001633] inline-block" />
            <span>Traveled Route History</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-1 rounded bg-[#3e608b] inline-block" />
            <span>Planned Corridor Ahead</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#da7912] inline-block" />
            <span>Active Vehicle</span>
          </span>
          {nearbyWorkshops.length > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#1d4ed8] inline-block" />
              <span>Nearby Workshops ({nearbyWorkshops.length})</span>
            </span>
          )}
        </div>
        {routeNotice && <span className="text-[#74777f]">{routeNotice}</span>}
      </div>

      {/* Interactive Route History & Checkpoints Strip */}
      <div className="p-4 border-t border-[#e0e3e6] bg-white space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
            Route History & GPS Checkpoints ({trip.pings.length})
          </div>
          {liveEta && !trip.deliveredAt && (
            <div className="sm:hidden text-[11px] font-semibold text-[#001633] tabular-nums">
              Est. Arrival: {liveEta.arrivalTimeFormatted} IST
            </div>
          )}
        </div>

        {trip.pings.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-0.5">
            {[...trip.pings].reverse().map((ping, revIdx) => {
              const seq = trip.pings.length - revIdx;
              const isLatest = revIdx === 0;
              const isSelected =
                (isLatest && selectedInfo?.kind === 'TRUCK') ||
                (selectedInfo?.kind === 'PING' && selectedInfo.pingId === ping.id);

              return (
                <button
                  key={ping.id}
                  type="button"
                  onClick={() => focusPing(ping)}
                  className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer flex items-start gap-2.5 ${
                    isSelected
                      ? 'bg-[#f2f4f7] border-[#001633]'
                      : 'bg-white border-[#e0e3e6] hover:bg-[#f7f9fc]'
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-full text-[11px] font-bold tabular-nums shrink-0 flex items-center justify-center mt-0.5 ${
                      isLatest
                        ? 'bg-[#da7912] text-white'
                        : 'bg-[#f2f4f7] border border-[#c4c6cf] text-[#001633]'
                    }`}
                  >
                    {seq}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#001633] truncate">
                        {ping.locationLabel}
                      </span>
                      {isLatest && (
                        <span className="text-[10px] font-bold uppercase text-[#9e5305] shrink-0">
                          Latest
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-[#44474e] tabular-nums mt-0.5">
                      {ping.lat.toFixed(4)}° N, {ping.lng.toFixed(4)}° E · {ping.speedKmph} km/h
                    </div>
                    <div className="text-[11px] text-[#74777f] tabular-nums mt-0.5">
                      {formatDateTimeIN(ping.at)}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6] text-xs text-[#44474e] flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#3e608b] shrink-0" />
            <span>
              Dispatch confirmed at {load.originCity}. Route history breadcrumbs will populate as
              GPS pings arrive.
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function LiveTripGoogleMap({
  load,
  trip,
  vehicle,
  booking,
  nearbyWorkshops,
  activeRepair,
  onEtaChange,
}: {
  load: Load;
  trip: Trip;
  vehicle?: Vehicle;
  booking: Booking;
  nearbyWorkshops?: NearbyWorkshopSummary[];
  activeRepair?: RepairRequest | null;
  onEtaChange?: (eta: LiveEtaSummary | null) => void;
}) {
  const rawEnvKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const buildTimeKey =
    rawEnvKey && !rawEnvKey.includes('YOUR_GOOGLE_MAPS_API_KEY') ? rawEnvKey : '';

  const [apiKey, setApiKey] = useState<string>(buildTimeKey);
  const [resolvingKey, setResolvingKey] = useState<boolean>(!buildTimeKey);

  useEffect(() => {
    if (buildTimeKey) {
      setApiKey(buildTimeKey);
      setResolvingKey(false);
      return;
    }

    let cancelled = false;
    api<{ apiKey: string }>('/maps/config')
      .then((res) => {
        if (cancelled) return;
        const serverKey = (res.apiKey || '').trim();
        if (serverKey && !serverKey.includes('YOUR_GOOGLE_MAPS_API_KEY')) {
          setApiKey(serverKey);
        }
      })
      .catch(() => {
        // Gracefully fall back to static vector corridor map when key is unavailable
      })
      .finally(() => {
        if (!cancelled) setResolvingKey(false);
      });

    return () => {
      cancelled = true;
    };
  }, [buildTimeKey]);

  if (resolvingKey) {
    return (
      <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#e0e3e6] bg-[#f2f4f7] text-xs font-bold uppercase tracking-[0.08em] text-[#44474e]">
          Interactive GPS Corridor Map
        </div>
        <div className="h-[380px] sm:h-[440px] flex items-center justify-center bg-[#f7f9fc] text-sm text-[#44474e]">
          Initializing live Google Maps corridor telemetry...
        </div>
      </div>
    );
  }

  if (!apiKey) {
    return (
      <IndiaCorridorMap
        originCity={load.originCity}
        destCity={load.destCity}
        pings={trip.pings}
      />
    );
  }

  return (
    <APIProvider
      apiKey={apiKey}
      libraries={['marker', 'routes']}
      language="en"
      region="IN"
    >
      <CorridorMapCanvas
        load={load}
        trip={trip}
        vehicle={vehicle}
        booking={booking}
        nearbyWorkshops={nearbyWorkshops}
        activeRepair={activeRepair}
        onEtaChange={onEtaChange}
      />
    </APIProvider>
  );
}
