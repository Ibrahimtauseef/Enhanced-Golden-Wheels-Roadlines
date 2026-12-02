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
  Camera,
  Crosshair,
  ExternalLink,
  Layers,
  MapPin,
  Maximize2,
  Navigation,
  Phone,
  ShieldCheck,
  ShieldOff,
  Truck,
  Video,
  Wrench,
} from 'lucide-react';
import { api } from '../lib/api';
import { buildTelHref, buildWhatsAppHref } from '../lib/whatsapp';
import {
  formatDateTimeIN,
  type RepairRequest,
  type ServiceProviderProfile,
} from '../types';

export interface PassingFleetTruck {
  vehicleId: string;
  regNo: string;
  category: string;
  operationalStatus: string;
  lat: number;
  lng: number;
  locationLabel: string;
  distanceKm: number;
  gpsUpdatedAt?: string;
}

const MAPS_ATTRIBUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.max(1, Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))));
}

function WorkshopSelfMarker({
  provider,
  position,
  isLive,
  infoOpen,
  onSelect,
  onClose,
  onCaptureShopMedia,
}: {
  provider: ServiceProviderProfile;
  position: google.maps.LatLngLiteral;
  isLive: boolean;
  infoOpen: boolean;
  onSelect: () => void;
  onClose: () => void;
  onCaptureShopMedia?: (initialMode?: 'PHOTO' | 'VIDEO') => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const telHref = buildTelHref(provider.phone);
  const waHref = buildWhatsAppHref(
    provider.whatsappPhone || provider.phone,
    `Hello ${provider.businessName}, reaching out via GWR Service Connect.`
  );
  const gmapsUrl =
    provider.googleMapsUrl ||
    `https://www.google.com/maps/search/?api=1&query=${position.lat},${position.lng}`;

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={position}
        onClick={onSelect}
        title={`${provider.businessName} (${isLive ? 'Live on Google Maps' : 'Hidden from Maps'})`}
        zIndex={60}
      >
        <Pin
          background={isLive ? '#218653' : '#ba1a1a'}
          borderColor="#ffffff"
          glyphColor="#ffffff"
          scale={1.25}
        >
          <Wrench className="w-3.5 h-3.5" />
        </Pin>
      </AdvancedMarker>
      {infoOpen && marker && (
        <InfoWindow anchor={marker} onCloseClick={onClose} maxWidth={300}>
          <div className="p-0.5 text-xs space-y-1.5">
            {provider.shopPhotoDataUrl && (
              <button
                type="button"
                onClick={() => onCaptureShopMedia?.('PHOTO')}
                className="block w-full rounded overflow-hidden border border-[#e0e3e6] cursor-pointer"
              >
                <img
                  src={provider.shopPhotoDataUrl}
                  alt={provider.businessName}
                  className="w-full h-24 object-cover"
                />
              </button>
            )}
            <div
              className={`text-[10px] font-bold uppercase tracking-[0.06em] flex items-center gap-1 ${
                isLive ? 'text-[#218653]' : 'text-[#ba1a1a]'
              }`}
            >
              {isLive ? <ShieldCheck className="w-3.5 h-3.5" /> : <ShieldOff className="w-3.5 h-3.5" />}
              <span>{isLive ? 'LIVE ON GOOGLE MAPS' : 'HIDDEN (PAYMENT + KYC REQUIRED)'}</span>
            </div>
            <div className="font-bold text-[#001633]">{provider.businessName}</div>
            <div className="text-[#44474e] leading-snug">{provider.address}</div>
            <div className="font-mono text-[11px] text-[#44474e]">
              {position.lat.toFixed(4)}° N, {position.lng.toFixed(4)}° E · Radius {provider.serviceRadiusKm} km
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {telHref && (
                <a
                  href={telHref}
                  className="px-2 py-1 rounded bg-[#001633] text-white text-[11px] font-semibold"
                >
                  {provider.phone}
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
              <a
                href={gmapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2 py-1 rounded border border-[#c4c6cf] bg-white text-[#001633] text-[11px] font-semibold"
              >
                Google Maps
              </a>
              {onCaptureShopMedia && (
                <button
                  type="button"
                  onClick={() => onCaptureShopMedia('PHOTO')}
                  className="px-2 py-1 rounded border border-[#001633] bg-white text-[#001633] text-[11px] font-semibold cursor-pointer"
                >
                  Photo/Video
                </button>
              )}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function RepairJobMarker({
  repair,
  infoOpen,
  onSelect,
  onClose,
}: {
  repair: RepairRequest;
  infoOpen: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  if (repair.breakdownLat == null || repair.breakdownLng == null) return null;

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: repair.breakdownLat, lng: repair.breakdownLng }}
        onClick={onSelect}
        title={`Repair ${repair.code} · ${repair.vehicleRegNo}`}
        zIndex={50}
      >
        <Pin background="#ba1a1a" borderColor="#ffffff" glyphColor="#ffffff" scale={1.05}>
          <Wrench className="w-3 h-3" />
        </Pin>
      </AdvancedMarker>
      {infoOpen && marker && (
        <InfoWindow anchor={marker} onCloseClick={onClose} maxWidth={260}>
          <div className="p-0.5 text-xs space-y-1">
            <div className="text-[10px] font-bold uppercase text-[#ba1a1a]">
              Assigned Repair · {repair.code}
            </div>
            <div className="font-mono font-bold text-[#001633]">{repair.vehicleRegNo}</div>
            <div className="text-[#191c1e]">{repair.issueSummary}</div>
            <div className="text-[11px] text-[#44474e]">
              {repair.breakdownLocationLabel} · Status: {repair.status.replace(/_/g, ' ')}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function PassingTruckMarker({
  truck,
  infoOpen,
  onSelect,
  onClose,
}: {
  truck: PassingFleetTruck;
  infoOpen: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: truck.lat, lng: truck.lng }}
        onClick={onSelect}
        title={`${truck.regNo} (${truck.distanceKm} km away)`}
        zIndex={40}
      >
        <Pin background="#da7912" borderColor="#ffffff" glyphColor="#ffffff" scale={0.95}>
          <Truck className="w-3 h-3" />
        </Pin>
      </AdvancedMarker>
      {infoOpen && marker && (
        <InfoWindow anchor={marker} onCloseClick={onClose} maxWidth={250}>
          <div className="p-0.5 text-xs space-y-1">
            <div className="text-[10px] font-bold uppercase text-[#9e5305]">
              Nearby Fleet Truck · {truck.distanceKm} km away
            </div>
            <div className="font-mono font-bold text-[#001633]">{truck.regNo}</div>
            <div className="text-[#44474e]">
              {truck.category} · {truck.operationalStatus.replace(/_/g, ' ')}
            </div>
            <div className="text-[11px] text-[#191c1e]">{truck.locationLabel}</div>
            {truck.gpsUpdatedAt && (
              <div className="text-[10px] text-[#74777f]">
                Ping: {formatDateTimeIN(truck.gpsUpdatedAt)}
              </div>
            )}
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function WorkshopMapCanvas({
  provider,
  workshopCoords,
  repairs,
  passingTrucks,
  interactivePinPicker,
  onPickCoordinates,
  onCaptureShopMedia,
}: {
  provider: ServiceProviderProfile;
  workshopCoords: google.maps.LatLngLiteral;
  repairs: RepairRequest[];
  passingTrucks: PassingFleetTruck[];
  interactivePinPicker?: boolean;
  onPickCoordinates?: (lat: number, lng: number) => void;
  onCaptureShopMedia?: (initialMode?: 'PHOTO' | 'VIDEO') => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const [mapType, setMapType] = useState<'roadmap' | 'hybrid'>('roadmap');
  const [infoTarget, setInfoTarget] = useState<
    | { kind: 'SELF' }
    | { kind: 'REPAIR'; id: string }
    | { kind: 'TRUCK'; id: string }
    | null
  >({ kind: 'SELF' });

  const routePolylinesRef = useRef<google.maps.Polyline[]>([]);
  const radiusCircleRef = useRef<google.maps.Circle | null>(null);
  const fittedOnceRef = useRef(false);

  const isLive = Boolean(provider.mapListed);

  const activeRepairWithCoords = useMemo(
    () =>
      repairs.find(
        (r) =>
          !['COMPLETED', 'CANCELLED'].includes(r.status) &&
          r.breakdownLat != null &&
          r.breakdownLng != null
      ) ?? null,
    [repairs]
  );

  useEffect(() => {
    if (!map) return;
    map.setMapTypeId(mapType);
  }, [map, mapType]);

  // Draw service coverage circle around workshop
  useEffect(() => {
    if (!map) return;
    if (radiusCircleRef.current) {
      radiusCircleRef.current.setMap(null);
      radiusCircleRef.current = null;
    }
    const circle = new google.maps.Circle({
      center: workshopCoords,
      radius: Math.max(5, provider.serviceRadiusKm || 50) * 1000,
      strokeColor: isLive ? '#218653' : '#ba1a1a',
      strokeOpacity: 0.45,
      strokeWeight: 1.5,
      fillColor: isLive ? '#218653' : '#ba1a1a',
      fillOpacity: 0.06,
      clickable: false,
      map,
    });
    radiusCircleRef.current = circle;
    return () => {
      circle.setMap(null);
    };
  }, [map, workshopCoords, provider.serviceRadiusKm, isLive]);

  // Draw road route from workshop to primary active repair truck via Routes API
  useEffect(() => {
    routePolylinesRef.current.forEach((p) => p.setMap(null));
    routePolylinesRef.current = [];
    if (
      !routesLib ||
      !map ||
      !activeRepairWithCoords ||
      activeRepairWithCoords.breakdownLat == null ||
      activeRepairWithCoords.breakdownLng == null
    ) {
      return;
    }

    let cancelled = false;
    routesLib.Route.computeRoutes({
      origin: workshopCoords,
      destination: {
        lat: activeRepairWithCoords.breakdownLat,
        lng: activeRepairWithCoords.breakdownLng,
      },
      travelMode: 'DRIVING' as google.maps.TravelMode,
      fields: ['path', 'viewport'],
      internalUsageAttributionIds: [MAPS_ATTRIBUTION_ID],
    })
      .then(({ routes }) => {
        if (cancelled || !routes || routes.length === 0) return;
        const polylines = routes[0].createPolylines({
          polylineOptions: {
            strokeColor: '#001633',
            strokeOpacity: 0.8,
            strokeWeight: 4,
            zIndex: 25,
          },
        });
        polylines.forEach((p) => p.setMap(map));
        routePolylinesRef.current = polylines;
      })
      .catch(() => {
        // Fallback geodesic line if Routes API quota unavailable
        if (
          cancelled ||
          !map ||
          activeRepairWithCoords.breakdownLat == null ||
          activeRepairWithCoords.breakdownLng == null
        ) {
          return;
        }
        const fallbackLine = new google.maps.Polyline({
          path: [
            workshopCoords,
            {
              lat: activeRepairWithCoords.breakdownLat,
              lng: activeRepairWithCoords.breakdownLng,
            },
          ],
          geodesic: true,
          strokeColor: '#001633',
          strokeOpacity: 0.7,
          strokeWeight: 3,
          map,
        });
        routePolylinesRef.current = [fallbackLine];
      });

    return () => {
      cancelled = true;
    };
  }, [routesLib, map, workshopCoords, activeRepairWithCoords]);

  const handleFitAll = () => {
    if (!map) return;
    const bounds = new google.maps.LatLngBounds();
    bounds.extend(workshopCoords);
    repairs.forEach((r) => {
      if (r.breakdownLat != null && r.breakdownLng != null) {
        bounds.extend({ lat: r.breakdownLat, lng: r.breakdownLng });
      }
    });
    passingTrucks.forEach((t) => bounds.extend({ lat: t.lat, lng: t.lng }));
    if (repairs.length === 0 && passingTrucks.length === 0) {
      map.panTo(workshopCoords);
      map.setZoom(11);
      return;
    }
    map.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 });
  };

  useEffect(() => {
    if (!map || fittedOnceRef.current) return;
    fittedOnceRef.current = true;
    handleFitAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);

  return (
    <div className="bg-white border border-[#e0e3e6] rounded-xl overflow-hidden">
      <div className="px-4 py-3 bg-[#f7f9fc] border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Navigation className="w-4 h-4 text-[#001633]" />
          <span className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
            Workshop Google Maps Footprint &amp; Nearby Corridor Trucks
          </span>
          <span
            className={`text-[10px] font-bold px-2 py-0.5 rounded ${
              isLive ? 'bg-[#e6f4ec] text-[#17643d]' : 'bg-[#ffdad6] text-[#93000a]'
            }`}
          >
            {isLive ? 'LIVE ON GOOGLE MAPS' : 'HIDDEN UNTIL PAID + KYC APPROVED'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#44474e]">
          <span className="inline-flex items-center gap-1">
            <span
              className={`w-2.5 h-2.5 rounded-full inline-block ${
                isLive ? 'bg-[#218653]' : 'bg-[#ba1a1a]'
              }`}
            />
            Your Workshop ({provider.serviceRadiusKm} km radius)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#ba1a1a] inline-block" />
            Repair Jobs ({repairs.length})
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#da7912] inline-block" />
            Passing Trucks ({passingTrucks.length})
          </span>
        </div>
      </div>

      {interactivePinPicker && (
        <div className="px-4 py-2 bg-[#eef5ff] border-b border-[#c4d8f8] text-xs text-[#001633] flex items-center justify-between gap-2">
          <span>
            <strong>Pin-Picker Active:</strong> Tap anywhere on the Google Map below to reposition your workshop highway pin.
          </span>
          <span className="font-mono text-[11px]">
            {workshopCoords.lat.toFixed(4)}° N, {workshopCoords.lng.toFixed(4)}° E
          </span>
        </div>
      )}

      <div className="relative h-[300px] sm:h-[360px] w-full bg-[#eef2f6]">
        <GoogleMap
          mapId="DEMO_MAP_ID"
          defaultCenter={workshopCoords}
          defaultZoom={10}
          gestureHandling="greedy"
          streetViewControl={false}
          fullscreenControl={false}
          mapTypeControl={false}
          internalUsageAttributionIds={[MAPS_ATTRIBUTION_ID]}
          onClick={(ev) => {
            if (!interactivePinPicker || !onPickCoordinates) return;
            const latLng = ev.detail?.latLng;
            if (latLng) {
              onPickCoordinates(Number(latLng.lat.toFixed(5)), Number(latLng.lng.toFixed(5)));
            }
          }}
          className="w-full h-full"
        >
          <WorkshopSelfMarker
            provider={provider}
            position={workshopCoords}
            isLive={isLive}
            infoOpen={infoTarget?.kind === 'SELF'}
            onSelect={() => setInfoTarget({ kind: 'SELF' })}
            onClose={() => setInfoTarget(null)}
            onCaptureShopMedia={onCaptureShopMedia}
          />

          {repairs.map((r) => (
            <RepairJobMarker
              key={r.id}
              repair={r}
              infoOpen={infoTarget?.kind === 'REPAIR' && infoTarget.id === r.id}
              onSelect={() => setInfoTarget({ kind: 'REPAIR', id: r.id })}
              onClose={() => setInfoTarget(null)}
            />
          ))}

          {passingTrucks.map((t) => (
            <PassingTruckMarker
              key={t.vehicleId}
              truck={t}
              infoOpen={infoTarget?.kind === 'TRUCK' && infoTarget.id === t.vehicleId}
              onSelect={() => setInfoTarget({ kind: 'TRUCK', id: t.vehicleId })}
              onClose={() => setInfoTarget(null)}
            />
          ))}
        </GoogleMap>

        <div className="absolute top-3 left-3 z-10 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleFitAll}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/95 hover:bg-white border border-[#c4c6cf] text-[#001633] text-[11px] font-semibold shadow-sm cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
            <span>Fit View</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (!map) return;
              map.panTo(workshopCoords);
              map.setZoom(12);
              setInfoTarget({ kind: 'SELF' });
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/95 hover:bg-white border border-[#c4c6cf] text-[#001633] text-[11px] font-semibold shadow-sm cursor-pointer"
          >
            <Crosshair className="w-3 h-3 text-[#218653]" />
            <span>Center Workshop</span>
          </button>
          <button
            type="button"
            onClick={() => setMapType((t) => (t === 'roadmap' ? 'hybrid' : 'roadmap'))}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/95 hover:bg-white border border-[#c4c6cf] text-[#001633] text-[11px] font-semibold shadow-sm cursor-pointer"
          >
            <Layers className="w-3 h-3" />
            <span>{mapType === 'roadmap' ? 'Satellite' : 'Map'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function WorkshopLocationMap({
  provider,
  overrideLat,
  overrideLng,
  repairs,
  passingTrucks,
  interactivePinPicker,
  onPickCoordinates,
  onCaptureShopMedia,
  onConnectLiveLocation,
}: {
  provider: ServiceProviderProfile;
  overrideLat?: number;
  overrideLng?: number;
  repairs: RepairRequest[];
  passingTrucks: PassingFleetTruck[];
  interactivePinPicker?: boolean;
  onPickCoordinates?: (lat: number, lng: number) => void;
  onCaptureShopMedia?: (initialMode?: 'PHOTO' | 'VIDEO') => void;
  onConnectLiveLocation?: () => void;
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
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setResolvingKey(false);
      });
    return () => {
      cancelled = true;
    };
  }, [buildKey]);

  const workshopCoords = useMemo<google.maps.LatLngLiteral>(
    () => ({
      lat: Number.isFinite(overrideLat) ? Number(overrideLat) : provider.lat,
      lng: Number.isFinite(overrideLng) ? Number(overrideLng) : provider.lng,
    }),
    [overrideLat, overrideLng, provider.lat, provider.lng]
  );

  const isLive = Boolean(provider.mapListed);
  const gmapsPinUrl =
    provider.googleMapsUrl ||
    `https://www.google.com/maps/search/?api=1&query=${workshopCoords.lat},${workshopCoords.lng}`;

  if (resolvingKey) {
    return (
      <div className="bg-white border border-[#e0e3e6] rounded-xl p-6 text-center text-xs text-[#44474e]">
        Loading Workshop Google Maps view...
      </div>
    );
  }

  if (!apiKey) {
    return (
      <div className="bg-white border border-[#e0e3e6] rounded-xl overflow-hidden">
        <div className="px-4 py-3 bg-[#f7f9fc] border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#001633]" />
            <span className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
              Workshop Google Maps Pin &amp; Passing Trucks Radar
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onConnectLiveLocation && (
              <button
                type="button"
                onClick={onConnectLiveLocation}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#001633] text-white text-[10px] font-semibold cursor-pointer"
              >
                <Crosshair className="w-3 h-3" />
                <span>Connect Live Location</span>
              </button>
            )}
            <a
              href={gmapsPinUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#c4c6cf] bg-white text-[#001633] text-[10px] font-semibold"
            >
              <ExternalLink className="w-3 h-3" />
              <span>Open in Google Maps</span>
            </a>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                isLive ? 'bg-[#e6f4ec] text-[#17643d]' : 'bg-[#ffdad6] text-[#93000a]'
              }`}
            >
              {isLive ? 'LIVE ON GOOGLE MAPS' : 'HIDDEN (PAYMENT + KYC REQUIRED)'}
            </span>
          </div>
        </div>
        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2">
            <div className="flex items-start gap-3">
              {onCaptureShopMedia && (
                <button
                  type="button"
                  onClick={() => onCaptureShopMedia('PHOTO')}
                  title="Click shop photo to capture geo-tagged photos & walkthrough videos"
                  className="w-20 h-20 rounded-lg border border-[#c4c6cf] bg-white overflow-hidden shrink-0 flex flex-col items-center justify-center text-[#001633] hover:border-[#001633] cursor-pointer"
                >
                  {provider.shopPhotoDataUrl ? (
                    <img
                      src={provider.shopPhotoDataUrl}
                      alt={provider.businessName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <>
                      <Camera className="w-5 h-5 text-[#3e608b]" />
                      <span className="text-[10px] font-semibold mt-1 px-1 text-center">
                        Shop Photo
                      </span>
                    </>
                  )}
                </button>
              )}
              <div className="space-y-1 min-w-0 flex-1">
                <div className="font-bold text-[#001633] truncate">{provider.businessName}</div>
                <div className="text-[#44474e] line-clamp-2">{provider.address}</div>
                <div className="font-mono text-[11px] text-[#001633]">
                  {workshopCoords.lat.toFixed(4)}° N, {workshopCoords.lng.toFixed(4)}° E ·{' '}
                  {provider.serviceRadiusKm} km radius
                </div>
                <div className="flex items-center gap-2 text-[#001633]">
                  <Phone className="w-3.5 h-3.5 text-[#218653]" />
                  <span className="font-mono">{provider.phone}</span>
                </div>
              </div>
            </div>
            {onCaptureShopMedia && (
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onCaptureShopMedia('PHOTO')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#001633] bg-white text-[#001633] text-[11px] font-semibold cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Shop Photo (GPS)</span>
                </button>
                <button
                  type="button"
                  onClick={() => onCaptureShopMedia('VIDEO')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#001633] text-white text-[11px] font-semibold cursor-pointer"
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>Shop Video (GPS)</span>
                </button>
              </div>
            )}
          </div>
          <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-1.5">
            <div className="font-bold text-[#001633]">
              Passing Fleet Trucks in {provider.serviceRadiusKm} km Radius ({passingTrucks.length})
            </div>
            {passingTrucks.length > 0 ? (
              <div className="space-y-1 max-h-28 overflow-y-auto">
                {passingTrucks.map((t) => (
                  <div key={t.vehicleId} className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[#001633]">{t.regNo}</span>
                    <span className="text-[#44474e] truncate">{t.locationLabel}</span>
                    <span className="font-mono text-[#218653] shrink-0">
                      {t.distanceKm || haversineKm(workshopCoords.lat, workshopCoords.lng, t.lat, t.lng)} km
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[#74777f]">
                {isLive
                  ? 'No GWR fleet trucks currently detected inside your coverage radius.'
                  : 'Complete subscription payment & Admin KYC approval to appear on fleet maps and see passing trucks.'}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <APIProvider apiKey={apiKey} libraries={['marker', 'routes']} language="en" region="IN">
      <WorkshopMapCanvas
        provider={provider}
        workshopCoords={workshopCoords}
        repairs={repairs}
        passingTrucks={passingTrucks}
        interactivePinPicker={interactivePinPicker}
        onPickCoordinates={onPickCoordinates}
        onCaptureShopMedia={onCaptureShopMedia}
      />
    </APIProvider>
  );
}
