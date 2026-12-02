import type {
  DatabaseState,
  GpsProviderConfig,
  NearbyWorkshopSummary,
  RepairRequest,
  Role,
  ServiceProviderCategory,
  ServiceProviderProfile,
  Vehicle,
} from './types';

export interface GpsProviderPublicDto {
  id: string;
  companyId: string;
  companyName: string;
  providerType: GpsProviderConfig['providerType'];
  label: string;
  apiBaseUrl?: string;
  authHeaderName?: string;
  authScheme?: GpsProviderConfig['authScheme'];
  pollIntervalSec: number;
  status: GpsProviderConfig['status'];
  hasToken: boolean;
  tokenHint?: string;
  hasWebhookSecret: boolean;
  webhookSecretHint?: string;
  webhookEndpointPath: string;
  lastSyncAt?: string;
  lastSyncStatus?: string;
  lastSyncError?: string;
  createdAt: string;
  updatedAt: string;
}

export function sanitizeGpsProviderForViewer(cfg: GpsProviderConfig): GpsProviderPublicDto {
  return {
    id: cfg.id,
    companyId: cfg.companyId,
    companyName: cfg.companyName,
    providerType: cfg.providerType,
    label: cfg.label,
    apiBaseUrl: cfg.apiBaseUrl,
    authHeaderName: cfg.authHeaderName,
    authScheme: cfg.authScheme,
    pollIntervalSec: cfg.pollIntervalSec,
    status: cfg.status,
    hasToken: Boolean(cfg.encryptedCredentials || cfg.tokenHint),
    tokenHint: cfg.tokenHint,
    hasWebhookSecret: Boolean(cfg.webhookSecretHint),
    webhookSecretHint: cfg.webhookSecretHint,
    webhookEndpointPath: `/api/service-connect/gps/webhook/${cfg.id}`,
    lastSyncAt: cfg.lastSyncAt,
    lastSyncStatus: cfg.lastSyncStatus,
    lastSyncError: cfg.lastSyncError,
    createdAt: cfg.createdAt,
    updatedAt: cfg.updatedAt,
  };
}

export function haversineDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

/**
 * Strictly requires a PAID / ADMIN-ACTIVATED ('ACTIVE') subscription that has not expired.
 * Unpaid trials ('TRIAL') or pending checkouts ('PENDING_PAYMENT') do NOT unlock Google Maps visibility.
 */
export function isProviderSubscriptionActive(provider: ServiceProviderProfile): boolean {
  if (provider.subscriptionStatus !== 'ACTIVE') {
    return false;
  }
  if (!provider.subscriptionValidUntil) return false;
  return new Date(provider.subscriptionValidUntil).getTime() > Date.now();
}

export function getProviderListingGate(provider: ServiceProviderProfile): {
  paymentCompleted: boolean;
  kycApproved: boolean;
  mapListed: boolean;
} {
  const paymentCompleted = isProviderSubscriptionActive(provider);
  const kycApproved = provider.approvalStatus === 'APPROVED';
  return {
    paymentCompleted,
    kycApproved,
    mapListed: paymentCompleted && kycApproved,
  };
}

export function isProviderListedOnMap(provider: ServiceProviderProfile): boolean {
  return getProviderListingGate(provider).mapListed;
}

export function buildNearbyWorkshopList(
  state: DatabaseState,
  lat?: number,
  lng?: number,
  options?: {
    radiusKm?: number;
    category?: ServiceProviderCategory | '';
    includeOutOfRadius?: boolean;
  }
): NearbyWorkshopSummary[] {
  const hasCoords = typeof lat === 'number' && Number.isFinite(lat) && typeof lng === 'number' && Number.isFinite(lng);
  const radiusLimit = options?.radiusKm ?? 180;
  const cat = options?.category || '';

  return state.serviceProviders
    .filter((p) => {
      if (!isProviderListedOnMap(p)) return false;
      if (cat && !p.categories.includes(cat)) return false;
      return true;
    })
    .map((p) => {
      const distanceKm = hasCoords ? haversineDistanceKm(lat!, lng!, p.lat, p.lng) : undefined;
      const inStockEntries = state.providerPartPricing.filter(
        (pp) => pp.providerId === p.id && pp.inStock && pp.stockQty > 0
      );
      return {
        id: p.id,
        businessName: p.businessName,
        ownerName: p.ownerName,
        phone: p.phone,
        whatsappPhone: p.whatsappPhone || p.phone,
        categories: p.categories,
        city: p.city,
        address: p.address,
        lat: p.lat,
        lng: p.lng,
        serviceRadiusKm: p.serviceRadiusKm,
        highwayCorridors: p.highwayCorridors,
        is24x7: p.is24x7,
        rating: p.rating,
        reviewCount: p.reviewCount,
        avgResponseMinutes: p.avgResponseMinutes,
        subscriptionPlan: p.subscriptionPlan,
        distanceKm,
        withinServiceRadius: distanceKm != null ? distanceKm <= p.serviceRadiusKm : false,
        inStockCount: inStockEntries.length,
        inStockParts: inStockEntries.slice(0, 6).map((pp) => `${pp.partName} (${pp.stockQty})`),
        shopPhotoDataUrl: p.shopPhotoDataUrl,
        googleMapsUrl:
          p.googleMapsUrl ||
          `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`,
        locationVerifiedAt: p.locationVerifiedAt,
      };
    })
    .filter((item) => {
      if (!hasCoords || options?.includeOutOfRadius || item.distanceKm == null) return true;
      return item.distanceKm <= radiusLimit;
    })
    .sort((a, b) => {
      if (a.distanceKm != null && b.distanceKm != null) {
        return a.distanceKm - b.distanceKm;
      }
      return b.rating - a.rating;
    });
}

export function isConsignorEngagedOnVehicle(
  state: DatabaseState,
  vehicleId: string,
  consignorCompanyId: string
): boolean {
  return state.bookings.some((bk) => {
    if (bk.vehicleId !== vehicleId) return false;
    if (!bk.advancePaid || bk.preLoadingCancelledAt) return false;
    const load = state.loads.find((l) => l.id === bk.loadId);
    if (!load || load.consignorId !== consignorCompanyId) return false;
    if (load.status === 'CANCELLED') return false;
    const trip = state.trips.find((t) => t.bookingId === bk.id);
    if (trip?.deliveredAt) return false;
    return true;
  });
}

export function canAccessVehicleTelemetry(
  state: DatabaseState,
  vehicle: Vehicle,
  viewerRole: Role,
  viewerCompanyId: string
): boolean {
  if (viewerRole === 'ADMIN') return true;
  if (viewerRole === 'TRANSPORTER') {
    if (vehicle.ownerId === viewerCompanyId) return true;
    return state.bookings.some(
      (bk) =>
        bk.vehicleId === vehicle.id &&
        bk.transporterCompanyId === viewerCompanyId &&
        !bk.preLoadingCancelledAt
    );
  }
  if (viewerRole === 'CONSIGNOR') {
    return isConsignorEngagedOnVehicle(state, vehicle.id, viewerCompanyId);
  }
  if (viewerRole === 'SERVICE_PROVIDER') {
    const prov = state.serviceProviders.find((p) => p.companyId === viewerCompanyId);
    if (!prov) return false;
    return state.repairRequests.some(
      (rr) =>
        rr.vehicleId === vehicle.id &&
        rr.providerId === prov.id &&
        rr.status !== 'CANCELLED'
    );
  }
  return false;
}

export function isRepairOwnerOrTransporter(
  repair: RepairRequest,
  role: Role,
  companyId: string
): boolean {
  if (role === 'ADMIN') return true;
  if (role !== 'TRANSPORTER') return false;
  return repair.ownerCompanyId === companyId || repair.transporterCompanyId === companyId;
}

export function canViewRepairRequest(
  state: DatabaseState,
  repair: RepairRequest,
  role: Role,
  companyId: string
): boolean {
  if (role === 'ADMIN') return true;
  if (role === 'TRANSPORTER') {
    return repair.ownerCompanyId === companyId || repair.transporterCompanyId === companyId;
  }
  if (role === 'SERVICE_PROVIDER') {
    const prov = state.serviceProviders.find((p) => p.companyId === companyId);
    return Boolean(prov && repair.providerId === prov.id);
  }
  if (role === 'CONSIGNOR') {
    if (!repair.bookingId) return false;
    const bk = state.bookings.find((b) => b.id === repair.bookingId);
    if (!bk || bk.preLoadingCancelledAt) return false;
    const load = state.loads.find((l) => l.id === bk.loadId);
    return Boolean(load && load.consignorId === companyId);
  }
  return false;
}

export function sanitizeRepairForViewer(
  repair: RepairRequest,
  viewerRole: Role | 'DRIVER'
): RepairRequest & { pricingHiddenForRole?: boolean } {
  if (viewerRole === 'CONSIGNOR' || viewerRole === 'DRIVER') {
    return {
      id: repair.id,
      code: repair.code,
      vehicleId: repair.vehicleId,
      vehicleRegNo: repair.vehicleRegNo,
      vehicleCategory: repair.vehicleCategory,
      ownerCompanyId: repair.ownerCompanyId,
      ownerName: repair.ownerName,
      ownerPhone: viewerRole === 'DRIVER' ? repair.ownerPhone : undefined,
      bookingId: repair.bookingId,
      bookingCode: repair.bookingCode,
      tripId: repair.tripId,
      driverId: repair.driverId,
      driverName: repair.driverName,
      driverPhone: repair.driverPhone,
      requestedByUserId: repair.requestedByUserId,
      requestedByRole: repair.requestedByRole,
      requestedByName: repair.requestedByName,
      providerId: repair.providerId,
      providerName: repair.providerName,
      providerPhone: repair.providerPhone,
      providerWhatsapp: repair.providerWhatsapp,
      providerAddress: repair.providerAddress,
      providerLat: repair.providerLat,
      providerLng: repair.providerLng,
      categoryNeeded: repair.categoryNeeded,
      urgency: repair.urgency,
      breakdownLat: repair.breakdownLat,
      breakdownLng: repair.breakdownLng,
      breakdownLocationLabel: repair.breakdownLocationLabel,
      issueSummary: repair.issueSummary,
      status: repair.status,
      assignedAt: repair.assignedAt,
      providerAcceptedAt: repair.providerAcceptedAt,
      estimates: [],
      progressUpdates: repair.progressUpdates.map((pu) => ({
        ...pu,
        note: pu.note.replace(/₹\s?[0-9,]+(?:\.[0-9]+)?/g, 'approved amount'),
        photoPreviewDataUrls: viewerRole === 'DRIVER' ? pu.photoPreviewDataUrls : [],
      })),
      pricingHiddenForRole: true,
      createdAt: repair.createdAt,
      updatedAt: repair.updatedAt,
      completedAt: repair.completedAt,
    };
  }
  return repair;
}

/**
 * Sanitized real-time SSE payload for `service:repair-updated` so unauthenticated SSE subscribers
 * receive stage/provider sync updates without leaking workshop rupee amounts or line items.
 */
export function sanitizeRepairForSse(repair: RepairRequest): Partial<RepairRequest> & {
  latestStage?: string;
  latestNote?: string;
} {
  const latestUpdate = repair.progressUpdates[repair.progressUpdates.length - 1];
  return {
    id: repair.id,
    code: repair.code,
    vehicleId: repair.vehicleId,
    vehicleRegNo: repair.vehicleRegNo,
    vehicleCategory: repair.vehicleCategory,
    ownerCompanyId: repair.ownerCompanyId,
    transporterCompanyId: repair.transporterCompanyId,
    bookingId: repair.bookingId,
    bookingCode: repair.bookingCode,
    tripId: repair.tripId,
    providerId: repair.providerId,
    providerName: repair.providerName,
    providerPhone: repair.providerPhone,
    providerWhatsapp: repair.providerWhatsapp,
    providerAddress: repair.providerAddress,
    providerLat: repair.providerLat,
    providerLng: repair.providerLng,
    categoryNeeded: repair.categoryNeeded,
    urgency: repair.urgency,
    breakdownLat: repair.breakdownLat,
    breakdownLng: repair.breakdownLng,
    breakdownLocationLabel: repair.breakdownLocationLabel,
    status: repair.status,
    assignedAt: repair.assignedAt,
    providerAcceptedAt: repair.providerAcceptedAt,
    latestStage: latestUpdate?.stage,
    latestNote: latestUpdate?.note.replace(/₹\s?[0-9,]+(?:\.[0-9]+)?/g, 'approved amount'),
    updatedAt: repair.updatedAt,
    completedAt: repair.completedAt,
  };
}
