export type Role = 'CONSIGNOR' | 'TRANSPORTER' | 'ADMIN' | 'SERVICE_PROVIDER';
export type KycStatus = 'PENDING' | 'IN_REVIEW' | 'APPROVED' | 'REJECTED';
export type LoadStatus =
  | 'DRAFT'
  | 'OPEN'
  | 'NEGOTIATING'
  | 'BOOKED'
  | 'IN_TRANSIT'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'DISPUTED';
export type BidStatus = 'PENDING' | 'COUNTERED' | 'ACCEPTED' | 'REJECTED' | 'WITHDRAWN' | 'EXPIRED';
export type EwayBillStatus = 'NOT_LINKED' | 'PENDING_VALIDATION' | 'VALIDATED' | 'INVALID' | 'EXPIRED';
export type EscrowType = 'DEPOSIT' | 'FEE' | 'RELEASE' | 'REFUND';
export type DocType =
  | 'RC'
  | 'PERMIT'
  | 'INSURANCE'
  | 'PUC'
  | 'DL'
  | 'GST'
  | 'PAN'
  | 'POD'
  | 'LOADING_CHALLAN'
  | 'CHASSIS_RUB'
  | 'DRIVER_PHOTO'
  | 'TRUCK_PHOTO'
  | 'WORKSHOP_LICENSE'
  | 'SHOP_PHOTO'
  | 'SHOP_VIDEO'
  | 'REPAIR_BEFORE_PHOTO'
  | 'REPAIR_PROGRESS_PHOTO'
  | 'REPAIR_INVOICE'
  | 'REPAIR_RECEIPT';
export type DisputeStatus = 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED';
export type ChassisStatus = 'PENDING' | 'VERIFIED' | 'RERUB_REQUESTED';
export type DriverVerificationStatus =
  | 'NOT_STARTED'
  | 'CONSENT_REQUIRED'
  | 'PENDING'
  | 'VERIFIED'
  | 'MISMATCH'
  | 'EXPIRED'
  | 'MANUAL_REVIEW'
  | 'UNAVAILABLE'
  | 'REJECTED';
export type VehicleClassCode = 'LMV' | 'MGV' | 'HMV' | 'TRANS' | 'TRAILER';
export type VehicleOperationalStatus =
  | 'AVAILABLE'
  | 'UNLOADING'
  | 'UNDER_REPAIR'
  | 'MAINTENANCE'
  | 'IN_TRANSIT';

export interface User {
  id: string;
  phone: string;
  name: string;
  role: Role;
  companyId: string;
  otpVerifiedAt?: string;
  createdAt: string;
}

export interface Company {
  id: string;
  name: string;
  gstin: string;
  pan: string;
  city: string;
  primaryOriginCity?: string;
  primaryDestCity?: string;
  kyc: KycStatus;
  rating: number;
  reviewCount?: number;
  entityMismatchNote?: string;
}

export interface DocumentRecord {
  id: string;
  type: DocType;
  title: string;
  fileKey: string;
  vehicleId?: string;
  driverId?: string;
  tripId?: string;
  companyId?: string;
  mimeType?: string;
  previewDataUrl?: string;
  mediaKind?: 'PHOTO' | 'VIDEO';
  capturedLat?: number;
  capturedLng?: number;
  capturedAddress?: string;
  googlePlaceId?: string;
  googleMapsUrl?: string;
  capturedAt?: string;
  durationSec?: number;
  expiresAt?: string;
  uploadedBy?: string;
  status: KycStatus;
  reviewNote?: string;
  uploadedAt: string;
  vehicle?: Vehicle;
  company?: Company;
  driver?: Driver;
}

export type ExpirySeverity = 'EXPIRED' | 'CRITICAL' | 'WARNING';
export type ExpiryEntityKind = 'VEHICLE' | 'DRIVER' | 'DOCUMENT';

export interface ExpiryAlertItem {
  id: string;
  entityKind: ExpiryEntityKind;
  entityId: string;
  companyId: string;
  companyName: string;
  docType: DocType | 'PERMIT' | 'DL';
  title: string;
  subjectLabel: string;
  expiresAt: string;
  daysRemaining: number;
  severity: ExpirySeverity;
  actionUrl: string;
}

export interface ExpiryAlertsResponse {
  summary: {
    total: number;
    expired: number;
    critical: number;
    warning: number;
  };
  alerts: ExpiryAlertItem[];
}

export interface Driver {
  id: string;
  name: string;
  phone: string;
  dlNumberMasked: string;
  companyId: string;
  companyName: string;
  authorizedClasses: VehicleClassCode[];
  dlValidUntil: string;
  status: DriverVerificationStatus;
  rating?: number;
  reviewCount?: number;
  consentAccepted: boolean;
  consentAt?: string;
  consentVersion?: string;
  consentPurpose?: string;
  checkedAt?: string;
  sourceLabel?: string;
  reviewNote?: string;
  createdAt: string;
}

export interface GpsRouteHistoryEntry {
  originCity: string;
  destCity: string;
  originLat: number;
  originLng: number;
  destLat: number;
  destLng: number;
  tripsCount: number;
  lastSeenAt: string;
  source: 'GPS_PROVIDER_API' | 'GOOGLE_MAPS_HISTORY' | 'REGISTERED_ROUTE';
}

export interface Vehicle {
  id: string;
  regNo: string;
  category: string;
  capacityMt: number;
  ownerId: string;
  ownerName: string;
  ownerContactName?: string;
  ownerPhone?: string;
  kyc: KycStatus;
  vahanStatus: 'MATCHED' | 'NAME_MISMATCH' | 'PENDING_CHECK';
  vahanOwnerName: string;
  vahanConsentAt?: string;
  vahanConsentVersion?: string;
  vahanConsentPurpose?: string;
  vahanCheckedAt?: string;
  vahanSource?: string;
  parivahanSyncStatus?: 'SYNCED' | 'PENDING' | 'MISMATCH';
  parivahanLastSyncedAt?: string;
  parivahanRto?: string;
  parivahanRef?: string;
  parivahanMode?: 'LIVE_API' | 'SANDBOX_GATEWAY';
  morthDriverSyncStatus?: 'SYNCED' | 'PENDING' | 'EXPIRED';
  morthLastSyncedAt?: string;
  requiredDriverClass?: VehicleClassCode;
  chassisNo: string;
  chassisMasked?: string;
  chassisStatus: ChassisStatus;
  chassisNote?: string;
  permitUntil: string;
  batchId?: string;
  driverId?: string;
  driverName?: string;
  driverPhone?: string;
  isAvailable?: boolean;
  operationalStatus?: VehicleOperationalStatus;
  operationalStatusNote?: string;
  availableCity?: string;
  preferredDest?: string;
  availableFrom?: string;
  indicativeRatePaise?: number;
  currentLat?: number;
  currentLng?: number;
  currentLocationLabel?: string;
  gpsUpdatedAt?: string;
  gpsRouteHistory?: GpsRouteHistoryEntry[];
  engagedBookingId?: string;
  engagedBookingCode?: string;
  engagedLoadId?: string;
  engagedLoadCode?: string;
  engagedRoute?: string;
  engagedAt?: string;
  heldBidId?: string;
  heldLoadCode?: string;
  heldUntil?: string;
  primaryGpsBindingId?: string;
  lastTelemetrySource?: GpsProviderType;
  lastTelemetryAt?: string;
  odometerKm?: number;
  activeRepairRequestId?: string;
  createdAt: string;
  documents?: DocumentRecord[];
}

export interface TruckDirectoryItem {
  id: string;
  regNo: string;
  category: string;
  capacityMt: number;
  ownerId: string;
  ownerName: string;
  ownerContactName?: string;
  ownerPhone?: string;
  ownerRating: number;
  ownerReviewCount?: number;
  kyc: KycStatus;
  vahanStatus: 'MATCHED' | 'NAME_MISMATCH' | 'PENDING_CHECK';
  chassisStatus: ChassisStatus;
  chassisMasked: string;
  permitUntil: string;
  requiredDriverClass: VehicleClassCode;
  driverId?: string;
  driverName?: string;
  driverPhone?: string;
  driverRating?: number;
  driverReviewCount?: number;
  driverVerified: boolean;
  parivahanSyncStatus?: 'SYNCED' | 'PENDING' | 'MISMATCH';
  morthDriverSyncStatus?: 'SYNCED' | 'PENDING' | 'EXPIRED';
  availableCity: string;
  preferredDest: string;
  availableFrom: string;
  indicativeRatePaise: number;
  currentLat?: number;
  currentLng?: number;
  currentLocationLabel?: string;
  gpsUpdatedAt?: string;
  distanceFromSourceKm?: number;
  within10Km?: boolean;
  routeMatched?: boolean;
  routeMatchType?: 'EXACT_ROUTE' | 'RETURN_ROUTE' | 'GPS_ENDPOINT' | 'ORIGIN_ONLY';
  routeMatchScore?: number;
  usualRoutes?: string[];
  matchReason: string;
  contactsLocked?: boolean;
  operationalStatus?: VehicleOperationalStatus;
  operationalStatusNote?: string;
  wheelsLabel?: string;
  bodyTypeLabel?: string;
}

export interface ParivahanVehicleVerifyResult {
  verified: boolean;
  mode: 'LIVE_API' | 'SANDBOX_GATEWAY';
  regNo: string;
  compactRegNo: string;
  chassisNo: string;
  chassisMasked: string;
  rcActive: boolean;
  chassisMatched: boolean;
  vahanStatus: 'MATCHED' | 'NAME_MISMATCH' | 'PENDING_CHECK';
  chassisStatus: ChassisStatus;
  parivahanSyncStatus: 'SYNCED' | 'PENDING' | 'MISMATCH';
  rtoCode: string;
  rtoOffice: string;
  registeredOwner: string;
  ownerMatches: boolean;
  makerModel: string;
  vehicleClass: string;
  fuelType: string;
  permitUntil: string;
  fitnessUntil: string;
  insuranceUntil: string;
  parivahanRef: string;
  sourceLabel: string;
  checkedAt: string;
  message: string;
  vehicle?: Vehicle;
}

export interface LoadRecommendedTruck {
  id: string;
  regNo: string;
  category: string;
  capacityMt: number;
  ownerId: string;
  ownerName: string;
  isOwnFleet: boolean;
  availableCity: string;
  preferredDest: string;
  currentLocationLabel?: string;
  distanceFromSourceKm?: number;
  routeMatched: boolean;
  routeMatchType: 'EXACT_ROUTE' | 'RETURN_ROUTE' | 'GPS_ENDPOINT' | 'ORIGIN_ONLY';
  usualRoutes?: string[];
  bodyTypeMatched: boolean;
  capacityFit: boolean;
  materialFit: boolean;
  fitScore: number;
  fitReasons: string[];
  kyc: KycStatus;
  indicativeRatePaise?: number;
  ownerRating?: number;
  ownerPhone?: string;
  driverName?: string;
  driverPhone?: string;
  contactsLocked?: boolean;
  existingBidId?: string;
  existingBidAmountPaise?: number;
  existingBidStatus?: BidStatus;
  existingProposedByRole?: 'CONSIGNOR' | 'TRANSPORTER';
  existingBidExpiresAt?: string;
  existingAdvancePercent?: number;
  existingFreeLoadingHours?: number;
  existingDetentionRatePerDayPaise?: number;
  existingTermsChecklist?: string[];
  operationalStatus?: VehicleOperationalStatus;
  operationalStatusNote?: string;
  wheelsLabel?: string;
  bodyTypeLabel?: string;
  existingPartnerBidId?: string;
  existingPartnerBidAmountPaise?: number;
  existingPartnerBidStatus?: BidStatus;
  existingPartnerProposedByRole?: 'REQUESTER' | 'OWNER';
}

export interface PartnerTruckBid {
  id: string;
  vehicleId: string;
  vehicleRegNo: string;
  vehicleCategory: string;
  vehicleCapacityMt: number;
  loadId?: string;
  loadCode?: string;
  originCity: string;
  destCity: string;
  requesterUserId: string;
  requesterCompanyId: string;
  requesterName: string;
  ownerCompanyId: string;
  ownerName: string;
  proposedByCompanyId: string;
  proposedByRole: 'REQUESTER' | 'OWNER';
  amountPaise: number;
  advancePercent: number;
  freeLoadingHours: number;
  detentionRatePerDayPaise: number;
  validityHours: number;
  expiresAt: string;
  termsChecklist?: string[];
  note?: string;
  status: 'PENDING' | 'COUNTERED' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED';
  parentBidId?: string;
  createdAt: string;
}

export interface PartnerTruckBidMessage {
  id: string;
  threadKey: string;
  vehicleId: string;
  loadId?: string;
  requesterCompanyId: string;
  ownerCompanyId: string;
  senderId: string;
  senderName: string;
  senderCompanyId: string;
  kind: 'CHAT' | 'OFFER_EVENT';
  text: string;
  amountPaise?: number;
  advancePercent?: number;
  freeLoadingHours?: number;
  detentionRatePerDayPaise?: number;
  termsChecklist?: string[];
  createdAt: string;
}

export interface UnassignedLoadMatchItem {
  load: Load;
  fairnessGuardrail: FairnessGuardrail;
  bidCount: number;
  pendingBidCount: number;
  latestPendingBid?: Bid;
  matchedTrucks: LoadRecommendedTruck[];
}

export interface RecommendedLoadFleetMatch {
  matched: boolean;
  regNo?: string;
  category?: string;
  bodyFamily?: string;
  capacityMt?: number;
  utilizationPct?: number;
  summary: string;
}

export interface RecommendedLoadRouteMatch {
  matched: boolean;
  source: 'SAVED_ROUTE' | 'PRIMARY_CORRIDOR' | 'GPS_HISTORY' | 'PAST_TRIPS' | 'PREF_CITY' | 'NONE';
  routeLabel?: string;
  isReturnCorridor?: boolean;
  summary: string;
}

export interface RecommendedLoadLocationMatch {
  matched: boolean;
  vehicleRegNo?: string;
  currentLocationLabel?: string;
  availableCity?: string;
  distanceKm?: number;
  gpsUpdatedAt?: string;
  summary: string;
}

export interface RecommendedLoad {
  load: Load;
  matchScore: number;
  matchReasons: string[];
  matchedVehicleRegNo?: string;
  corridorMatchType?: 'EXACT_PRIMARY' | 'RETURN_CORRIDOR' | 'HISTORY_EXACT' | 'PREFERENCE' | 'CITY_ONLY';
  predictedPrimaryRoute?: string;
  recommendedBodySummary?: string;
  recommendedTrucks?: LoadRecommendedTruck[];
  payloadUtilizationPct?: number;
  signalCount?: number;
  fleetMatch?: RecommendedLoadFleetMatch;
  routePreferenceMatch?: RecommendedLoadRouteMatch;
  locationMatch?: RecommendedLoadLocationMatch;
}

export interface TransporterLoadSearchItem {
  load: Load;
  matchScore: number;
  routeMatchType: 'EXACT_ROUTE' | 'RETURN_CORRIDOR' | 'ORIGIN_NEARBY' | 'DEST_MATCH' | 'CORRIDOR_OPEN';
  matchReasons: string[];
  recommendedBodySummary: string;
  recommendedTrucks: LoadRecommendedTruck[];
  payloadUtilizationPct?: number;
}

export interface TransporterLoadSearchResponse {
  originCity: string;
  destCity: string;
  vehicleType: string;
  material: string;
  netWeightMt?: number;
  functionality?: string;
  truckLength?: string;
  wheels?: string;
  overweightExcludedCount?: number;
  exactRouteCount: number;
  totalCount: number;
  fallbackUsed: boolean;
  items: TransporterLoadSearchItem[];
  matchedTrucksSummary?: {
    ownFleet: LoadRecommendedTruck[];
    partnerFleet: LoadRecommendedTruck[];
    excludedUnavailableCount: number;
    unloadingCount: number;
    underRepairCount: number;
  };
}

export interface HistoricalFreightPoint {
  month: string;
  ratePerMtPaise: number;
  tripRatePaise: number;
  volumeLoads: number;
}

export interface CorridorFixture {
  code: string;
  route: string;
  vehicleType: string;
  weightMt: number;
  agreedPaise: number;
  perMtPaise: number;
  settledAt: string;
  isLiveBooking?: boolean;
}

export interface MarketBenchmark {
  distanceKm: number;
  lowPaise: number;
  midPaise: number;
  highPaise: number;
  perMtMidPaise: number;
  perKmMidPaise?: number;
  industryMedianPaise?: number;
  vehicleMultiplierLabel?: string;
  dieselIndexNote?: string;
  sixMonthChangePct?: number;
  history?: HistoricalFreightPoint[];
  recentFixtures?: CorridorFixture[];
}

export type FairnessBandStatus =
  | 'BELOW_FLOOR'
  | 'FAIR'
  | 'HIGH_DEMAND_PREMIUM'
  | 'ABOVE_CEILING';

export interface FairnessGuardrail {
  distanceKm: number;
  dieselRefInrPerLitre: number;
  dieselAdjustmentPct: number;
  loadToTruckRatio: number;
  corridorDemandSignal: HeatSignal;
  openLoadsInOrigin: number;
  idleTrucksInOrigin: number;
  searchIntentsInOrigin: number;
  floorPaise: number;
  fairLowPaise: number;
  fairMidPaise: number;
  fairHighPaise: number;
  ceilingPaise: number;
  suggestedWinWinLowPaise: number;
  suggestedWinWinHighPaise: number;
  suggestedBidPaise: number;
  consignorTargetStatus: FairnessBandStatus;
  outlierWarning?: string;
  rationale: string;
}

export interface SmartBidSuggestion {
  model: string;
  recommendedRatePaise: number;
  winWinRangeLowPaise: number;
  winWinRangeHighPaise: number;
  suggestedAdvancePercent: number;
  suggestedDetentionPerDayPaise: number;
  suggestedFreeLoadingHours: number;
  fairnessVerdict: string;
  negotiationTips: string[];
  recommendedReplyText: string;
}

export interface Load {
  id: string;
  code: string;
  consignorId: string;
  consignorName: string;
  factoryName?: string;
  originCity: string;
  originAddress: string;
  destCity: string;
  destAddress: string;
  consigneeName?: string;
  consigneePhone?: string;
  distanceKm: number;
  material: string;
  hsn: string;
  weightMt: number;
  vehicleType: string;
  handlingNotes?: string;
  budgetPaise: number;
  loadingAt: string;
  status: LoadStatus;
  ewayBillNumber?: string;
  ewayBillStatus?: EwayBillStatus;
  ewayBillValidUntil?: string;
  ewayBillCheckedAt?: string;
  ewayBillSource?: string;
  ewayBillNote?: string;
  createdAt: string;
  bidCount?: number;
  pendingBidCount?: number;
  bookingId?: string;
  bookingCode?: string;
  advancePaid?: boolean;
  advancePercent?: number;
  tripId?: string;
  vehicleId?: string;
  vehicleRegNo?: string;
  latestPendingBid?: Bid;
  myLatestBid?: Bid;
  competingOfferCount?: number;
  recommendedBodySummary?: string;
  recommendedTrucks?: LoadRecommendedTruck[];
  fairnessGuardrail?: FairnessGuardrail;
}

export interface Bid {
  id: string;
  loadId: string;
  transporterId: string;
  transporterCompanyId?: string;
  transporterName: string;
  transporterRating: number;
  transporterReviewCount?: number;
  proposedByRole: 'CONSIGNOR' | 'TRANSPORTER';
  amountPaise: number;
  advancePercent?: number;
  proposedVehicleId?: string;
  proposedVehicleRegNo?: string;
  holdVehicle?: boolean;
  detentionRatePerDayPaise?: number;
  freeLoadingHours?: number;
  termsChecklist?: string[];
  validityHours?: number;
  expiresAt?: string;
  expiredAt?: string;
  fairnessStatus?: FairnessBandStatus;
  fairnessReason?: string;
  status: BidStatus;
  parentBidId?: string;
  note?: string;
  createdAt: string;
}

export interface NegotiationMessage {
  id: string;
  loadId: string;
  transporterCompanyId: string;
  transporterName: string;
  senderId: string;
  senderName: string;
  senderRole: Role;
  kind: 'CHAT' | 'OFFER_EVENT' | 'SYSTEM';
  text: string;
  amountPaise?: number;
  advancePercent?: number;
  detentionRatePerDayPaise?: number;
  freeLoadingHours?: number;
  expiresAt?: string;
  termsChecklist?: string[];
  vehicleRegNo?: string;
  createdAt: string;
}

export type PayoutMethodType = 'UPI' | 'BANK' | 'BOTH';
export type CommissionMode = 'PERCENT' | 'FLAT';
export type CommissionApplyBase = 'AGREED_FREIGHT' | 'ADVANCE_AMOUNT';
export type DispatchRecipientRole = 'CONSIGNOR' | 'TRANSPORTER' | 'TRUCK_OWNER' | 'DRIVER' | 'ADMIN';
export type DispatchEventKind =
  | 'BID_ACCEPTED'
  | 'ADVANCE_PAID_TO_ADMIN'
  | 'CHALLAN_UPLOADED'
  | 'ADVANCE_RELEASED'
  | 'PRE_LOADING_CANCELLED'
  | 'ADVANCE_REFUNDED'
  | 'DRIVER_GATE_PASS';

export interface PayoutAccount {
  id: string;
  companyId: string;
  companyName: string;
  role: Role;
  accountHolderName: string;
  bankName?: string;
  accountNumberMasked?: string;
  accountNumberLast4?: string;
  ifsc?: string;
  upiId?: string;
  preferredMethod: PayoutMethodType;
  whatsappNumber?: string;
  mobileNumber?: string;
  verifiedByAdmin?: boolean;
  verifiedAt?: string;
  updatedAt: string;
}

export interface PlatformSettlementConfig {
  commissionMode: CommissionMode;
  commissionPercent: number;
  commissionFlatPaise: number;
  commissionApplyBase: CommissionApplyBase;
  adminCompanyName: string;
  adminWhatsappPhone: string;
  adminSupportPhone: string;
  adminUpiId: string;
  adminBankName: string;
  adminAccountHolder: string;
  adminAccountMasked: string;
  adminIfsc: string;
  updatedAt: string;
}

export interface WhatsAppDispatchRecord {
  id: string;
  kind: DispatchEventKind;
  recipientRole: DispatchRecipientRole;
  recipientName: string;
  recipientPhone: string;
  summaryTitle: string;
  messagePreview: string;
  createdAt: string;
}

export interface BookingDispatchDossier {
  bookingId: string;
  bookingCode: string;
  loadId: string;
  loadCode: string;
  tripId?: string;
  viewerRole: DispatchRecipientRole;
  statusSummary: string;
  paymentState:
    | 'AWAITING_ADVANCE'
    | 'ADVANCE_HELD_BY_ADMIN'
    | 'CHALLAN_UPLOADED_READY_TO_RELEASE'
    | 'ADVANCE_RELEASED'
    | 'PRE_LOADING_CANCELLED_REFUND_PENDING'
    | 'ADVANCE_REFUNDED';
  route: {
    originCity: string;
    originAddress: string;
    factoryName?: string;
    destCity: string;
    destAddress: string;
    distanceKm: number;
    material: string;
    weightMt: number;
    vehicleType: string;
    loadingAt: string;
  };
  truck: {
    vehicleId?: string;
    regNo?: string;
    category?: string;
    capacityMt?: number;
  };
  parties: {
    consignor: {
      companyId: string;
      name: string;
      mobile?: string;
      whatsapp?: string;
      hasLinkedPayoutAccount: boolean;
      payoutMasked?: string;
    };
    consignee: {
      name?: string;
      mobile?: string;
      whatsapp?: string;
      destinationAddress: string;
    };
    transporter: {
      companyId?: string;
      name?: string;
      mobile?: string;
      whatsapp?: string;
      hasLinkedPayoutAccount: boolean;
      payoutMasked?: string;
    };
    truckOwner: {
      name?: string;
      mobile?: string;
      whatsapp?: string;
    };
    driver: {
      id?: string;
      name?: string;
      mobile?: string;
      whatsapp?: string;
      gatePassPath?: string;
    };
    admin: {
      companyName: string;
      mobile: string;
      whatsapp: string;
      collectionUpiId: string;
      collectionBankSummary: string;
    };
  };
  financials?: {
    agreedPaise: number;
    advancePercent: number;
    advancePaise: number;
    balancePaise: number;
    commissionPaise: number;
    commissionRuleLabel: string;
    netAdvancePayablePaise: number;
    advancePaid: boolean;
    advanceHeldByAdmin: boolean;
    advanceReleased: boolean;
    advanceReleasedAt?: string;
    advanceReleaseRef?: string;
    balanceReleased: boolean;
    refundStatus: 'NONE' | 'REFUND_PENDING' | 'REFUNDED';
    refundAmountPaise?: number;
    refundRef?: string;
    refundedAt?: string;
  };
  challan: {
    uploaded: boolean;
    challanNo?: string;
    factoryName?: string;
    loadedMt?: number;
    fileKey?: string;
    previewDataUrl?: string;
    mimeType?: string;
    uploadedAt?: string;
    uploadedByRole?: string;
    uploadedByName?: string;
  };
  truckReachedLoadingAt?: string;
  cancellation?: {
    cancelledAt: string;
    reason: string;
    note?: string;
  };
  dispatches: WhatsAppDispatchRecord[];
  curtailedMessageText: string;
}

export interface Booking {
  id: string;
  code: string;
  loadId: string;
  transporterCompanyId?: string;
  transporterUserId?: string;
  vehicleId?: string;
  driverId?: string;
  driverName?: string;
  driverPhone?: string;
  agreedPaise: number;
  advancePercent?: number;
  advancePaise: number;
  balancePaise: number;
  razorpayOrderId?: string;
  advancePaid: boolean;
  advanceHeldByAdmin?: boolean;
  advanceReleased?: boolean;
  advanceReleasedAt?: string;
  advanceReleaseRef?: string;
  advanceNetReleasedPaise?: number;
  adminCommissionPaise?: number;
  adminCommissionPercentUsed?: number;
  balanceReleased: boolean;
  ownerAccepted?: boolean;
  ownerAcceptedAt?: string;
  ownerAcceptedBy?: string;
  ownerConditionsNote?: string;
  detentionRatePerDayPaise?: number;
  freeLoadingHours?: number;
  termsChecklist?: string[];
  ownerContactName?: string;
  ownerPhone?: string;
  contactsUnlocked?: boolean;
  contactsLockReason?: string;
  truckReachedLoadingAt?: string;
  challanUploadedAt?: string;
  challanNo?: string;
  challanFactoryName?: string;
  challanLoadedMt?: number;
  challanFileKey?: string;
  challanPreviewDataUrl?: string;
  challanMimeType?: string;
  challanUploadedByRole?: string;
  challanUploadedByName?: string;
  preLoadingCancelledAt?: string;
  preLoadingCancelReason?: string;
  preLoadingCancelNote?: string;
  refundStatus?: 'NONE' | 'REFUND_PENDING' | 'REFUNDED';
  refundAmountPaise?: number;
  refundRef?: string;
  refundedAt?: string;
  whatsappDispatches?: WhatsAppDispatchRecord[];
  driverPassPath?: string;
  consignorName?: string;
  consignorPhone?: string;
  consigneeName?: string;
  consigneePhone?: string;
  factoryName?: string;
  originAddress?: string;
  destAddress?: string;
  createdAt: string;
  load?: Load;
  vehicle?: Vehicle;
  tripId?: string;
}

export function getAdvancePercent(item?: {
  advancePercent?: number;
  agreedPaise?: number;
  advancePaise?: number;
} | null): number {
  if (!item) return 15;
  if (typeof item.advancePercent === 'number' && Number.isFinite(item.advancePercent)) {
    return item.advancePercent;
  }
  if (
    typeof item.agreedPaise === 'number' &&
    item.agreedPaise > 0 &&
    typeof item.advancePaise === 'number'
  ) {
    return Math.round((item.advancePaise * 100) / item.agreedPaise);
  }
  return 15;
}

export interface EscrowEntry {
  id: string;
  bookingId: string;
  bookingCode: string;
  type: EscrowType;
  amountPaise: number;
  paymentRef: string;
  note: string;
  createdAt: string;
}

export interface TripMilestone {
  key: 'LOADED' | 'IN_TRANSIT' | 'BORDER_CROSSED' | 'AT_DESTINATION' | 'DELIVERED';
  label: string;
  location: string;
  completedAt?: string;
}

export interface GpsPing {
  id: string;
  tripId: string;
  lat: number;
  lng: number;
  locationLabel: string;
  speedKmph: number;
  at: string;
}

export interface Trip {
  id: string;
  bookingId: string;
  vehicleId: string;
  startedAt?: string;
  deliveredAt?: string;
  reachedLoadingAt?: string;
  etaText: string;
  receiverName?: string;
  podFileKey?: string;
  podPreviewDataUrl?: string;
  podMimeType?: string;
  challanNo?: string;
  challanFactoryName?: string;
  challanLoadedMt?: number;
  challanFileKey?: string;
  challanPreviewDataUrl?: string;
  challanMimeType?: string;
  challanUploadedAt?: string;
  challanUploadedByRole?: string;
  challanUploadedByName?: string;
  milestones: TripMilestone[];
  pings: GpsPing[];
  booking?: Booking;
  load?: Load;
  vehicle?: Vehicle;
}

export interface TripAnalyticsCorridorItem {
  corridor: string;
  originCity: string;
  destCity: string;
  tripsCount: number;
  completedCount: number;
  totalDistanceKm: number;
  totalFreightPaise: number;
  avgRatePerKmPaise: number;
  avgTransitHours: number | null;
}

export interface TripAnalyticsRecentRow {
  tripId: string;
  bookingCode: string;
  loadCode: string;
  route: string;
  vehicleRegNo: string;
  distanceKm: number;
  weightMt: number;
  agreedPaise: number;
  perKmPaise: number;
  transitHours: number | null;
  avgSpeedKmph: number | null;
  status: 'DELIVERED' | 'IN_TRANSIT' | 'DISPUTED';
  onTime: boolean | null;
  startedAt?: string;
  deliveredAt?: string;
}

export interface TripAnalyticsResponse {
  range: '7d' | '30d' | 'all';
  totalAllTimeTrips: number;
  summary: {
    totalTrips: number;
    completedTrips: number;
    activeTrips: number;
    disputedTrips: number;
    totalDistanceKm: number;
    totalTonnageMt: number;
    totalFreightPaise: number;
    avgFreightPaise: number;
    avgRatePerKmPaise: number;
    avgRatePerMtKmPaise: number;
    avgTransitHours: number | null;
    avgSpeedKmph: number | null;
    onTimeDeliveryRatePct: number | null;
    disputeRatePct: number;
    escrowReleasedPaise: number;
    escrowPendingPaise: number;
    avgRating: number | null;
  };
  corridors: TripAnalyticsCorridorItem[];
  statusBreakdown: Array<{
    key: 'DELIVERED' | 'IN_TRANSIT' | 'DISPUTED';
    label: string;
    count: number;
    freightPaise: number;
  }>;
  recentTrips: TripAnalyticsRecentRow[];
}

export interface BidWorkspaceItem {
  kind: 'LOAD_BID' | 'PARTNER_TRUCK_BID';
  bidId: string;
  status: BidStatus;
  actionRequired: boolean;
  proposedByRole: 'CONSIGNOR' | 'TRANSPORTER' | 'REQUESTER' | 'OWNER';
  proposedByMe: boolean;
  loadId?: string;
  loadCode?: string;
  material?: string;
  weightMt?: number;
  vehicleType?: string;
  targetBudgetPaise?: number;
  route: string;
  originCity: string;
  destCity: string;
  distanceKm?: number;
  vehicleId?: string;
  vehicleRegNo?: string;
  vehicleCategory?: string;
  counterpartyCompanyId: string;
  counterpartyName: string;
  amountPaise: number;
  advancePercent: number;
  freeLoadingHours: number;
  detentionRatePerDayPaise: number;
  validityHours: number;
  expiresAt?: string;
  termsChecklist?: string[];
  note?: string;
  createdAt: string;
}

export interface BidWorkspaceResponse {
  summary: {
    totalCount: number;
    pendingCount: number;
    actionRequiredCount: number;
    expiringSoonCount: number;
    acceptedCount: number;
    rejectedOrExpiredCount: number;
    winRatePct: number | null;
    activePipelinePaise: number;
  };
  items: BidWorkspaceItem[];
}

export interface SmartRouteHistoryCorridor {
  corridor: string;
  originCity: string;
  destCity: string;
  runsCount: number;
  completedTripsCount: number;
  totalDistanceKm: number;
  totalFreightPaise: number;
  avgRatePerKmPaise: number;
  avgTransitHours: number | null;
  lastSeenAt: string;
  vehiclesUsed: string[];
  sources: string[];
  alertSaved: boolean;
  liveForwardLoadsCount: number;
  liveReturnLoadsCount: number;
  topForwardLoad?: {
    id: string;
    code: string;
    material: string;
    weightMt: number;
    budgetPaise: number;
  };
  topReturnLoad?: {
    id: string;
    code: string;
    material: string;
    weightMt: number;
    budgetPaise: number;
  };
}

export interface SmartRouteHistoryRun {
  id: string;
  vehicleId: string;
  vehicleRegNo: string;
  corridor: string;
  originCity: string;
  destCity: string;
  runsCount: number;
  source: string;
  lastSeenAt: string;
  freightPaise?: number;
  tripId?: string;
}

export interface SmartRouteHistoryResponse {
  summary: {
    totalCorridors: number;
    totalLoggedRuns: number;
    topYieldCorridor: string | null;
    topYieldRatePerKmPaise: number;
    avgCorridorRatePerKmPaise: number;
    backhaulOpportunityCount: number;
    savedAlertsCoveredCount: number;
  };
  corridors: SmartRouteHistoryCorridor[];
  recentRuns: SmartRouteHistoryRun[];
}

export type SegmentEtaStatus = 'COMPLETED' | 'ACTIVE' | 'UPCOMING';
export type SegmentCongestionLevel = 'LOW' | 'MODERATE' | 'HEAVY' | 'UNKNOWN';

export interface ClientLiveEtaPayload {
  distanceKm: number;
  durationMillis: number;
  staticDurationMillis?: number;
  trafficDelayMinutes?: number;
  trafficAware: boolean;
}

export interface TripRouteSegmentEta {
  segmentIndex: number;
  label: string;
  fromLabel: string;
  toLabel: string;
  distanceKm: number;
  status: SegmentEtaStatus;
  historicalAvgMinutes: number;
  historicalSpeedKmph: number;
  googleTrafficMinutes: number | null;
  googleBaselineMinutes: number | null;
  trafficDelayMinutes: number | null;
  aiPredictedMinutes: number;
  sampleTripsCount: number;
  congestionLevel: SegmentCongestionLevel;
  notes?: string;
}

export interface TripAiEtaPrediction {
  tripId: string;
  loadCode: string;
  originCity: string;
  destCity: string;
  generatedAt: string;
  model: string;
  predictedTotalRemainingMinutes: number;
  predictedRemainingLabel: string;
  predictedArrivalIso: string;
  predictedArrivalIst: string;
  confidencePercent: number;
  confidenceLabel: 'HIGH' | 'MEDIUM' | 'LOW';
  historicalBaselineRemainingMinutes: number;
  googleTrafficRemainingMinutes: number | null;
  googleStaticRemainingMinutes: number | null;
  trafficDelayMinutes: number;
  netVarianceVsTrafficMinutes: number | null;
  remainingDistanceKm: number;
  trafficSource: 'GOOGLE_ROUTES_SERVER' | 'GOOGLE_ROUTES_CLIENT' | 'TELEMETRY_ONLY';
  historicalSamplesCount: number;
  aiSummary: string;
  riskFactors: string[];
  recommendations: string[];
  segments: TripRouteSegmentEta[];
}

export interface TripInvoiceData {
  invoiceNumber: string;
  invoiceDateIso: string;
  generatedAtIso: string;
  tripId: string;
  bookingId: string;
  bookingCode: string;
  loadCode: string;
  sacCode: string;
  sacDescription: string;
  taxMechanism: string;
  supplyType: 'INTRA_STATE' | 'INTER_STATE';
  placeOfSupply: string;
  supplier: {
    companyId: string;
    name: string;
    gstin: string;
    pan: string;
    city: string;
    stateName: string;
    stateCode: string;
  };
  recipient: {
    companyId: string;
    name: string;
    gstin: string;
    pan: string;
    city: string;
    address: string;
    stateName: string;
    stateCode: string;
  };
  consignment: {
    originCity: string;
    originAddress: string;
    destCity: string;
    destAddress: string;
    distanceKm: number;
    material: string;
    hsn: string;
    weightMt: number;
    vehicleType: string;
    vehicleRegNo: string;
    driverName: string;
    driverPhone: string;
    startedAt?: string;
    deliveredAt: string;
    receiverName: string;
    podFileKey: string;
  };
  financials: {
    baseFreightPaise: number;
    perMtRatePaise: number;
    perKmRatePaise: number;
    gstRatePercent: number;
    cgstRatePercent: number;
    sgstRatePercent: number;
    igstRatePercent: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    totalTaxPaise: number;
    grandTotalPaise: number;
    advancePercent?: number;
    advancePaise: number;
    advancePaid: boolean;
    advanceRef?: string;
    balancePercent?: number;
    balancePaise: number;
    balanceReleased: boolean;
    balanceRef?: string;
    hasOpenDispute: boolean;
    escrowNetPaidPaise: number;
    amountInWords: string;
  };
  commercialTerms?: {
    detentionRatePerDayPaise: number;
    freeLoadingHours: number;
    termsChecklist: string[];
    ownerConditionsNote?: string;
  };
}

export interface Dispute {
  id: string;
  bookingId: string;
  bookingCode: string;
  raisedById: string;
  raisedByName: string;
  raisedByRole: Role;
  reason: string;
  description: string;
  evidenceKeys: string[];
  status: DisputeStatus;
  resolution?: string;
  decision?: 'RELEASE' | 'REFUND' | 'SPLIT';
  splitTransporterPaise?: number;
  splitConsignorPaise?: number;
  resolvedAt?: string;
  createdAt: string;
  booking?: Booking;
  load?: Load;
  trip?: Trip;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorName: string;
  action: string;
  entity: string;
  entityId: string;
  meta?: Record<string, unknown>;
  createdAt: string;
}

export interface FleetBatch {
  id: string;
  code: string;
  title: string;
  corridor: string;
  totalCount: number;
  approvedCount: number;
  finalizedAt?: string;
  authorizedBy?: string;
}

export interface NotificationItem {
  id: string;
  role: Role;
  companyId?: string;
  title: string;
  body: string;
  category: 'BID' | 'ESCROW' | 'TRIP' | 'KYC' | 'DISPUTE' | 'SUPPORT' | 'MATCH' | 'SERVICE';
  targetUrl: string;
  read: boolean;
  createdAt: string;
}

export interface Review {
  id: string;
  tripId: string;
  bookingId: string;
  loadId: string;
  loadCode: string;
  route: string;
  reviewerId: string;
  reviewerName: string;
  transporterCompanyId: string;
  transporterName: string;
  driverId?: string;
  driverName?: string;
  transporterRating: number;
  driverRating: number;
  comment: string;
  tags: string[];
  createdAt: string;
}

export interface SavedFrequentRoute {
  id: string;
  originCity: string;
  destCity: string;
  label?: string;
  alertsEnabled: boolean;
  pushEnabled: boolean;
  includeReturnRoute?: boolean;
  vehicleTypes?: string[];
  minWeightMt?: number;
  createdAt: string;
}

export interface RoutePreference {
  companyId: string;
  primaryOriginCity?: string;
  primaryDestCity?: string;
  originCities: string[];
  destCities: string[];
  vehicleTypes: string[];
  browserPushEnabled: boolean;
  inAppAlertsEnabled?: boolean;
  fleetAvailabilityAlertsEnabled?: boolean;
  fleetAvailabilityPushEnabled?: boolean;
  savedRoutes?: SavedFrequentRoute[];
  updatedAt: string;
}

export interface MatchedFleetVehicleSummary {
  id: string;
  regNo: string;
  category: string;
  capacityMt: number;
  registeredSourceCity: string;
  preferredDest?: string;
  distanceFromOriginKm: number | null;
  bodyCompatible: boolean;
  destMatch: boolean;
}

export interface FleetAlertCoverageItem {
  vehicleId: string;
  regNo: string;
  category: string;
  capacityMt: number;
  registeredSourceCity: string;
  preferredDest?: string;
  availableFrom?: string;
  operationalStatus: VehicleOperationalStatus;
  isAvailable: boolean;
  kyc: KycStatus;
  engaged: boolean;
  eligibleForAlerts: boolean;
  ineligibleReason?: string;
  matchingOpenLoadsCount: number;
}

export interface FleetAlertCoverageResponse {
  fleetAvailabilityAlertsEnabled: boolean;
  fleetAvailabilityPushEnabled: boolean;
  browserPushEnabled: boolean;
  monitoredSourceCities: string[];
  eligibleVehiclesCount: number;
  totalVehiclesCount: number;
  items: FleetAlertCoverageItem[];
}

export interface FleetLoadMatchedEventPayload {
  load: Load;
  companyId: string;
  reasons: string[];
  matchSource?: 'FLEET_AVAILABILITY' | 'SAVED_ROUTE' | 'BOTH';
  matchedRouteId?: string;
  matchedRouteLabel?: string;
  matchedVehicles?: MatchedFleetVehicleSummary[];
  registeredSourceCity?: string;
  pushEnabled: boolean;
  notificationId?: string;
}

export type HeatSignal = 'HIGH_DEMAND' | 'BALANCED' | 'SURPLUS_FLEET';

export interface RegionHeatCell {
  id: 'WEST' | 'SOUTH' | 'NORTH' | 'EAST' | 'CENTRAL';
  name: string;
  nameHi: string;
  hubsLabel: string;
  availableLoads: number;
  totalLoads: number;
  availableTonnageMt: number;
  activeTransporters: number;
  activeTrucks: number;
  readyTrucks: number;
  idleTrucks: number;
  engagedTrucks: number;
  searchIntentCount: number;
  avgBudgetPaise: number;
  loadToTruckRatio: number;
  demandIntensity: number;
  supplyIntensity: number;
  signal: HeatSignal;
  topCorridors: string[];
}

export interface CityHeatCell {
  city: string;
  regionId: 'WEST' | 'SOUTH' | 'NORTH' | 'EAST' | 'CENTRAL';
  lat: number;
  lng: number;
  availableLoads: number;
  totalLoads: number;
  availableTonnageMt: number;
  activeTransporters: number;
  activeTrucks: number;
  readyTrucks: number;
  idleTrucks: number;
  engagedTrucks: number;
  searchIntentCount: number;
  searchIntentTonnageMt: number;
  demandIntensity: number;
  supplyIntensity: number;
  loadToTruckRatio: number;
  avgBudgetPaise: number;
  signal: HeatSignal;
  topRequestedDests: string[];
  positioningAdvice: string;
}

export interface IdleFleetPositioningTip {
  id: string;
  regNo: string;
  category: string;
  capacityMt: number;
  currentCity: string;
  preferredDest?: string;
  currentLat?: number;
  currentLng?: number;
  recommendedHub: string;
  recommendedReason: string;
  estimatedRatePaise?: number;
}

export interface MarketHeatMapData {
  generatedAt: string;
  totals: {
    availableLoads: number;
    availableTonnageMt: number;
    activeTransporters: number;
    activeTrucks: number;
    idleTrucks: number;
    engagedTrucks: number;
    searchIntentCount: number;
  };
  regions: RegionHeatCell[];
  cities: CityHeatCell[];
  transporterIdleFleet?: IdleFleetPositioningTip[];
}

export function formatINR(paise: number): string {
  const rupees = Math.round(paise / 100);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(rupees);
}

export function formatDateIN(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTimeIN(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function daysUntil(iso: string): number {
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);
}

export function maskIdentifier(val: string, prefix = 4, suffix = 4): string {
  const clean = val.replace(/\s+/g, '');
  if (clean.length <= prefix + suffix) return clean;
  return `${clean.slice(0, prefix)}••••${clean.slice(-suffix)}`;
}

export function requiredClassForVehicle(category: string, capacityMt: number): VehicleClassCode {
  const cat = category.toLowerCase();
  if (
    cat.includes('trailer') ||
    cat.includes('puller') ||
    cat.includes('low-bed') ||
    cat.includes('high-bed') ||
    capacityMt >= 40
  ) {
    return 'TRAILER';
  }
  if (
    capacityMt >= 18 ||
    cat.includes('32ft') ||
    cat.includes('multi-axle') ||
    cat.includes('10-wheeler') ||
    cat.includes('12-wheeler') ||
    cat.includes('14-wheeler') ||
    cat.includes('16-wheeler') ||
    cat.includes('18-wheeler') ||
    cat.includes('dumper') ||
    cat.includes('hyva') ||
    cat.includes('bulker')
  ) {
    return 'HMV';
  }
  return 'TRANS';
}

export interface VehicleEligibilityResult {
  eligible: boolean;
  vahanConsentRecorded: boolean;
  vahanMatched: boolean;
  kycApproved: boolean;
  permitValid: boolean;
  reasons: string[];
  reason: string;
}

export function evaluateVehicleEligibility(
  vehicle: Pick<Vehicle, 'regNo' | 'kyc' | 'vahanStatus' | 'vahanConsentAt' | 'permitUntil'>
): VehicleEligibilityResult {
  const vahanConsentRecorded = Boolean(vehicle.vahanConsentAt);
  const vahanMatched = vehicle.vahanStatus === 'MATCHED';
  const kycApproved = vehicle.kyc === 'APPROVED';
  const permitValid = new Date(vehicle.permitUntil).getTime() > Date.now();

  const reasons: string[] = [];
  if (!vahanConsentRecorded) {
    reasons.push('Fleet owner consent for Vahan RC lookup has not been recorded.');
  }
  if (!vahanMatched) {
    reasons.push(
      vehicle.vahanStatus === 'NAME_MISMATCH'
        ? 'Vahan RC registered owner does not match fleet KYC entity.'
        : 'Vahan RC registry lookup is still pending.'
    );
  }
  if (!kycApproved) {
    reasons.push(`Vehicle KYC status is ${vehicle.kyc.replace(/_/g, ' ')} (requires APPROVED).`);
  }
  if (!permitValid) {
    reasons.push('National Permit validity has expired.');
  }

  return {
    eligible: reasons.length === 0,
    vahanConsentRecorded,
    vahanMatched,
    kycApproved,
    permitValid,
    reasons,
    reason:
      reasons.length === 0
        ? `Eligible (${vehicle.regNo} Vahan RC consented & matched, KYC approved)`
        : reasons[0],
  };
}

export interface DriverEligibilityResult {
  eligible: boolean;
  consentRecorded: boolean;
  sarathiVerified: boolean;
  validDate: boolean;
  classMatched: boolean;
  reason: string;
  requiredClass: VehicleClassCode;
}

export function evaluateDriverEligibility(
  driver: Pick<Driver, 'status' | 'consentAccepted' | 'dlValidUntil' | 'authorizedClasses'>,
  vehicle: Pick<Vehicle, 'category' | 'capacityMt' | 'requiredDriverClass'>
): DriverEligibilityResult {
  const reqClass =
    vehicle.requiredDriverClass ?? requiredClassForVehicle(vehicle.category, vehicle.capacityMt);

  const consentRecorded = Boolean(driver.consentAccepted);
  const sarathiVerified = driver.status === 'VERIFIED';
  const validDate = new Date(driver.dlValidUntil).getTime() > Date.now();
  const classes = driver.authorizedClasses || [];
  const classMatched =
    reqClass === 'TRAILER'
      ? classes.includes('TRAILER') || (classes.includes('HMV') && classes.includes('TRANS'))
      : reqClass === 'HMV'
      ? classes.includes('HMV') || classes.includes('TRAILER')
      : classes.includes('TRANS') || classes.includes('HMV') || classes.includes('TRAILER');

  if (!consentRecorded) {
    return {
      eligible: false,
      consentRecorded,
      sarathiVerified,
      validDate,
      classMatched,
      reason: 'Driver consent must be captured and verified via Sarathi Parivahan before dispatch.',
      requiredClass: reqClass,
    };
  }

  if (!sarathiVerified) {
    return {
      eligible: false,
      consentRecorded,
      sarathiVerified,
      validDate,
      classMatched,
      reason: `Driver licence status is ${driver.status.replace(/_/g, ' ')} (requires VERIFIED).`,
      requiredClass: reqClass,
    };
  }
  if (!validDate) {
    return {
      eligible: false,
      consentRecorded,
      sarathiVerified,
      validDate,
      classMatched,
      reason: 'Driver transport validity has expired.',
      requiredClass: reqClass,
    };
  }

  if (!classMatched) {
    return {
      eligible: false,
      consentRecorded,
      sarathiVerified,
      validDate,
      classMatched,
      reason: `Vehicle requires ${reqClass} class; driver holds [${classes.join(', ') || 'None'}].`,
      requiredClass: reqClass,
    };
  }

  return {
    eligible: true,
    consentRecorded,
    sarathiVerified,
    validDate,
    classMatched,
    reason: `Eligible (${classes.join(', ')} covers ${reqClass})`,
    requiredClass: reqClass,
  };
}

export interface IndianCityGroup {
  label: string;
  cities: string[];
}

export const INDIAN_CITY_GROUPS: IndianCityGroup[] = [
  {
    label: 'Major Metros & National Freight Hubs',
    cities: [
      'Mumbai',
      'Navi Mumbai (JNPT)',
      'Pune',
      'Delhi',
      'Gurugram',
      'Noida',
      'Ahmedabad',
      'Surat',
      'Bengaluru',
      'Chennai',
      'Hyderabad',
      'Kolkata',
    ],
  },
  {
    label: 'West India (Maharashtra · Gujarat · Goa)',
    cities: [
      'Thane',
      'Bhiwandi',
      'Nashik',
      'Aurangabad',
      'Nagpur',
      'Kolhapur',
      'Solapur',
      'Satara',
      'Sangli',
      'Ahmednagar',
      'Jalgaon',
      'Ratnagiri',
      'Vadodara',
      'Bharuch',
      'Ankleshwar',
      'Vapi',
      'Hazira',
      'Rajkot',
      'Jamnagar',
      'Morbi',
      'Bhavnagar',
      'Mundra',
      'Kandla (Gandhidham)',
      'Mehsana',
      'Sanand',
      'Goa (Verna / Vasco)',
    ],
  },
  {
    label: 'North & NCR (HR · PB · RJ · UP · UK · HP · JK)',
    cities: [
      'Faridabad',
      'Ghaziabad',
      'Greater Noida',
      'Manesar',
      'Bhiwadi',
      'Neemrana',
      'Panipat',
      'Sonipat',
      'Ambala',
      'Hisar',
      'Rohtak',
      'Chandigarh',
      'Baddi',
      'Ludhiana',
      'Jalandhar',
      'Amritsar',
      'Bathinda',
      'Haridwar',
      'Rudrapur',
      'Dehradun',
      'Jaipur',
      'Jodhpur',
      'Udaipur',
      'Kota',
      'Ajmer',
      'Alwar',
      'Bikaner',
      'Agra',
      'Kanpur',
      'Lucknow',
      'Varanasi',
      'Prayagraj',
      'Meerut',
      'Moradabad',
      'Bareilly',
      'Gorakhpur',
      'Aligarh',
      'Jammu',
    ],
  },
  {
    label: 'South India (KA · TN · TS · AP · KL)',
    cities: [
      'Hosur',
      'Mysuru',
      'Mangaluru',
      'Hubballi-Dharwad',
      'Belagavi',
      'Ballari',
      'Tumakuru',
      'Sriperumbudur',
      'Coimbatore',
      'Tiruppur',
      'Salem',
      'Madurai',
      'Tiruchirappalli',
      'Erode',
      'Vellore',
      'Thoothukudi (Tuticorin)',
      'Krishnapatnam',
      'Secunderabad',
      'Warangal',
      'Nizamabad',
      'Vijayawada',
      'Visakhapatnam',
      'Guntur',
      'Tirupati',
      'Kakinada',
      'Nellore',
      'Kurnool',
      'Kochi',
      'Thiruvananthapuram',
      'Kozhikode',
      'Thrissur',
      'Palakkad',
    ],
  },
  {
    label: 'Central India (MP · Chhattisgarh)',
    cities: [
      'Indore',
      'Pithampur',
      'Bhopal',
      'Jabalpur',
      'Gwalior',
      'Ujjain',
      'Dewas',
      'Satna',
      'Singrauli',
      'Raipur',
      'Bhilai',
      'Bilaspur',
      'Korba',
      'Raigarh',
    ],
  },
  {
    label: 'East & North-East (WB · JH · OD · BR · AS)',
    cities: [
      'Haldia',
      'Howrah',
      'Durgapur',
      'Asansol',
      'Maldah',
      'Bardhaman',
      'Murshidabad',
      'Rampurhat',
      'Kharagpur',
      'Siliguri',
      'Jamshedpur',
      'Ranchi',
      'Dhanbad',
      'Bokaro',
      'Hazaribagh',
      'Bhubaneswar',
      'Cuttack',
      'Rourkela',
      'Paradip',
      'Angul',
      'Jharsuguda',
      'Sambalpur',
      'Kalinganagar',
      'Patna',
      'Muzaffarpur',
      'Gaya',
      'Guwahati',
      'Silchar',
      'Dibrugarh',
    ],
  },
];

export const INDIAN_CITIES: string[] = Array.from(
  new Set(INDIAN_CITY_GROUPS.flatMap((g) => g.cities))
);

export interface VehicleCategoryOption {
  label: string;
  passingMt: number;
}

export interface VehicleCategoryGroup {
  label: string;
  options: VehicleCategoryOption[];
}

export const VEHICLE_TYPE_GROUPS: VehicleCategoryGroup[] = [
  {
    label: 'Open Body & Dala Body (Tire & Passing Weight)',
    options: [
      { label: '6-Wheeler Open / Dala Body (9 Ton Passing)', passingMt: 9 },
      { label: '6-Wheeler Taurus Open / Dala Body (12 Ton Passing)', passingMt: 12 },
      { label: '10-Wheeler Open / Dala Body (19 Ton Passing)', passingMt: 19 },
      { label: '12-Wheeler Open / Dala Body (25 Ton Passing)', passingMt: 25 },
      { label: '14-Wheeler Open / Dala Body (30 Ton Passing)', passingMt: 30 },
      { label: '16-Wheeler Open / Dala Body (35 Ton Passing)', passingMt: 35 },
      { label: '18-Wheeler Multi-Axle Open / Dala Body (40 Ton Passing)', passingMt: 40 },
    ],
  },
  {
    label: 'Closed Body & Container Trucks',
    options: [
      { label: '14ft–17ft Closed Body Van (5 Ton Passing)', passingMt: 5 },
      { label: '19ft–22ft Closed Body Truck (10 Ton Passing)', passingMt: 10 },
      { label: '20ft SXL Closed Container (9 Ton Passing)', passingMt: 9 },
      { label: '22ft Closed Container (16 Ton Passing)', passingMt: 16 },
      { label: '32ft SXL Single-Axle Container (9 Ton Passing)', passingMt: 9 },
      { label: '32ft MXL Multi-Axle Closed Container (18 Ton Passing)', passingMt: 18 },
      { label: '32ft High-Cube Closed Body (21 Ton Passing)', passingMt: 21 },
    ],
  },
  {
    label: 'Dumper / Tipper / Hyva (Tire-Based Passing)',
    options: [
      { label: '6-Wheeler Dumper / Tipper (12 Ton Passing)', passingMt: 12 },
      { label: '10-Wheeler Dumper / Hyva (19 Ton Passing)', passingMt: 19 },
      { label: '12-Wheeler Dumper / Hyva (25 Ton Passing)', passingMt: 25 },
      { label: '14-Wheeler Dumper / Hyva (30 Ton Passing)', passingMt: 30 },
      { label: '16-Wheeler Dumper / Hyva (35 Ton Passing)', passingMt: 35 },
    ],
  },
  {
    label: 'Trailers, Flatbeds & Bulk Tankers',
    options: [
      { label: '32ft Flatbed Trailer (28 Ton Passing)', passingMt: 28 },
      { label: '40ft High-Bed / Semi-Low-Bed Trailer (35 Ton Passing)', passingMt: 35 },
      { label: '40ft Flatbed Trailer (40 Ton Passing)', passingMt: 40 },
      { label: '18-Wheeler Puller / Horse Trailer (45 Ton Passing)', passingMt: 45 },
      { label: '22-Wheeler Heavy Low-Bed Trailer (50 Ton Passing)', passingMt: 50 },
      { label: 'Bulker / Cement Tanker (12-Wheeler · 25 Ton Passing)', passingMt: 25 },
      { label: 'Bulker / Cement Tanker (14–16 Wheeler · 32 Ton Passing)', passingMt: 32 },
    ],
  },
  {
    label: 'Standard Corridor Fleet Presets',
    options: [
      { label: '32ft Multi-Axle Open', passingMt: 25 },
      { label: '32ft Closed Container', passingMt: 18 },
      { label: '32ft Flatbed Trailer', passingMt: 28 },
      { label: '22ft Container Close', passingMt: 16 },
      { label: '20ft Taurus Open', passingMt: 18 },
      { label: '19ft Eicher Open', passingMt: 9 },
    ],
  },
];

export const VEHICLE_DEFAULT_PASSING_MT: Record<string, number> = Object.fromEntries(
  VEHICLE_TYPE_GROUPS.flatMap((g) => g.options.map((o) => [o.label, o.passingMt]))
);

export const VEHICLE_TYPES: string[] = Array.from(
  new Set(VEHICLE_TYPE_GROUPS.flatMap((g) => g.options.map((o) => o.label)))
);

export type GpsProviderType = 'WHEELSEYE' | 'GENERIC_REST' | 'WEBHOOK_PUSH' | 'DRIVER_APP';
export type GpsProviderStatus = 'UNCONFIGURED' | 'ACTIVE' | 'AUTH_ERROR' | 'SYNC_ERROR' | 'DISABLED';

export interface GpsProviderConfigDto {
  id: string;
  companyId: string;
  companyName: string;
  providerType: GpsProviderType;
  label: string;
  apiBaseUrl?: string;
  authHeaderName?: string;
  authScheme?: 'Bearer' | 'ApiKey' | 'RawHeader';
  pollIntervalSec: number;
  status: GpsProviderStatus;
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

export interface VehicleGpsBinding {
  id: string;
  vehicleId: string;
  vehicleRegNo: string;
  companyId: string;
  providerConfigId: string;
  providerType: GpsProviderType;
  externalDeviceId: string;
  externalVehicleCode?: string;
  imei?: string;
  active: boolean;
  lastSyncedAt?: string;
  lastError?: string;
  createdAt: string;
}

export interface VehicleTelemetryPoint {
  id: string;
  vehicleId: string;
  regNo: string;
  companyId: string;
  providerConfigId?: string;
  providerType: GpsProviderType;
  lat: number;
  lng: number;
  speedKmph: number;
  headingDeg?: number;
  ignitionOn?: boolean;
  odometerKm?: number;
  locationLabel: string;
  recordedAt: string;
  ingestedAt: string;
  rawSourceRef?: string;
}

export type ServiceProviderCategory = 'GARAGE' | 'MECHANIC' | 'TYRE_SHOP' | 'PARTS_SUPPLIER';
export type SubscriptionPlanCode = 'BASIC' | 'PRO' | 'FLEET_PARTNER';
export type SubscriptionStatus = 'TRIAL' | 'ACTIVE' | 'EXPIRED' | 'CANCELLED' | 'PENDING_PAYMENT';

export interface ServiceProviderProfile {
  id: string;
  companyId: string;
  userId: string;
  businessName: string;
  ownerName: string;
  phone: string;
  whatsappPhone: string;
  categories: ServiceProviderCategory[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  serviceRadiusKm: number;
  highwayCorridors: string[];
  is24x7: boolean;
  gstin?: string;
  licenseNo?: string;
  approvalStatus: KycStatus;
  approvedAt?: string;
  approvedBy?: string;
  rejectionReason?: string;
  rating: number;
  reviewCount: number;
  avgResponseMinutes: number;
  subscriptionPlan: SubscriptionPlanCode;
  subscriptionStatus: SubscriptionStatus;
  subscriptionValidUntil?: string;
  createdAt: string;
  updatedAt: string;
  distanceKm?: number;
  withinServiceRadius?: boolean;
  subscriptionActive?: boolean;
  paymentCompleted?: boolean;
  kycApproved?: boolean;
  mapListed?: boolean;
  inStockCount?: number;
  inStockParts?: string[];
  partPricing?: ProviderPartPrice[];
  documents?: DocumentRecord[];
  googlePlaceId?: string;
  googleMapsUrl?: string;
  locationVerifiedAt?: string;
  shopPhotoDataUrl?: string;
  shopVideoDataUrl?: string;
  kycOnboardingSteps?: {
    locationVerified: boolean;
    shopPhotoUploaded: boolean;
    shopVideoUploaded: boolean;
    businessDocUploaded: boolean;
  };
}

export interface NearbyWorkshopSummary {
  id: string;
  businessName: string;
  ownerName: string;
  phone: string;
  whatsappPhone: string;
  categories: ServiceProviderCategory[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  serviceRadiusKm: number;
  highwayCorridors: string[];
  is24x7: boolean;
  rating: number;
  reviewCount: number;
  avgResponseMinutes: number;
  subscriptionPlan: SubscriptionPlanCode;
  distanceKm?: number;
  withinServiceRadius: boolean;
  inStockCount: number;
  inStockParts: string[];
  shopPhotoDataUrl?: string;
  googleMapsUrl?: string;
  locationVerifiedAt?: string;
}

export interface ProviderSubscription {
  id: string;
  providerId: string;
  companyId: string;
  planCode: SubscriptionPlanCode;
  planLabel: string;
  amountPaise: number;
  durationDays: number;
  status: SubscriptionStatus;
  razorpayOrderId?: string;
  paymentRef?: string;
  paidAt?: string;
  startsAt?: string;
  endsAt?: string;
  createdAt: string;
}

export type ComponentCategory =
  | 'ENGINE'
  | 'BRAKES'
  | 'CLUTCH_GEARBOX'
  | 'TYRES_WHEELS'
  | 'SUSPENSION_AXLE'
  | 'ELECTRICAL'
  | 'COOLING_HVAC'
  | 'BODY_HYDRAULIC';

export interface ComponentCatalogItem {
  id: string;
  sku: string;
  name: string;
  category: ComponentCategory;
  compatibleAxles: string;
  unitLabel: string;
  standardRateMinPaise: number;
  standardRateMaxPaise: number;
  standardLabourPaise: number;
  defaultWarrantyDays: number;
  gstRatePercent: number;
  active: boolean;
}

export interface ProviderPartPrice {
  id: string;
  providerId: string;
  catalogItemId: string;
  sku: string;
  partName: string;
  category: ComponentCategory;
  unitPricePaise: number;
  labourChargePaise: number;
  inStock: boolean;
  stockQty: number;
  warrantyDays: number;
  notes?: string;
  updatedAt: string;
}

export type RepairStatus =
  | 'REQUESTED'
  | 'DISPATCHED'
  | 'INSPECTING'
  | 'ESTIMATE_SUBMITTED'
  | 'ESTIMATE_APPROVED'
  | 'IN_REPAIR'
  | 'ADDITIONAL_EXPENSE_PENDING'
  | 'READY'
  | 'COMPLETED'
  | 'CANCELLED';

export type RepairUrgency = 'EMERGENCY_ROADSIDE' | 'HIGH' | 'SCHEDULED';
export type RepairEstimateType = 'INITIAL' | 'ADDITIONAL_EXPENSE';

export interface RepairEstimateItem {
  id: string;
  catalogItemId?: string;
  sku?: string;
  partName: string;
  itemType: 'PART' | 'LABOUR' | 'TOWING' | 'CALLOUT';
  qty: number;
  unitPricePaise: number;
  labourPaise: number;
  gstPercent: number;
  warrantyDays: number;
  lineTotalPaise: number;
}

export interface RepairEstimate {
  id: string;
  repairRequestId: string;
  providerId: string;
  type: RepairEstimateType;
  version: number;
  title: string;
  reasonNote?: string;
  items: RepairEstimateItem[];
  subtotalPartsPaise: number;
  subtotalLabourPaise: number;
  taxPaise: number;
  totalPaise: number;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  submittedByUserId: string;
  submittedByName: string;
  submittedAt: string;
  decidedByUserId?: string;
  decidedByName?: string;
  decidedAt?: string;
  decisionNote?: string;
}

export interface RepairInspection {
  id: string;
  repairRequestId: string;
  providerId: string;
  mechanicName: string;
  findings: string;
  severity: 'MINOR' | 'MODERATE' | 'CRITICAL';
  recommendedActions: string;
  estimatedCompletionHours: number;
  odometerKm?: number;
  photoFileKeys: string[];
  photoPreviewDataUrls: string[];
  submittedAt: string;
}

export interface RepairProgressUpdate {
  id: string;
  repairRequestId: string;
  stage: RepairStatus;
  note: string;
  actorRole: Role | 'DRIVER';
  actorName: string;
  photoFileKeys: string[];
  photoPreviewDataUrls: string[];
  createdAt: string;
}

export interface RepairInvoice {
  id: string;
  invoiceNumber: string;
  receiptNumber?: string;
  repairRequestId: string;
  providerId: string;
  providerName: string;
  providerGstin?: string;
  ownerCompanyId: string;
  ownerCompanyName: string;
  vehicleRegNo: string;
  items: RepairEstimateItem[];
  subtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalTaxPaise: number;
  grandTotalPaise: number;
  paymentStatus: 'UNPAID' | 'PAID';
  paymentMethod?: string;
  paymentRef?: string;
  paidAt?: string;
  issuedAt: string;
}

export interface RepairRequest {
  id: string;
  code: string;
  vehicleId: string;
  vehicleRegNo: string;
  vehicleCategory: string;
  ownerCompanyId: string;
  ownerName: string;
  ownerPhone?: string;
  transporterCompanyId?: string;
  bookingId?: string;
  bookingCode?: string;
  tripId?: string;
  driverId?: string;
  driverName?: string;
  driverPhone?: string;
  requestedByUserId: string;
  requestedByRole: Role | 'DRIVER';
  requestedByName: string;
  providerId?: string;
  providerName?: string;
  providerPhone?: string;
  providerWhatsapp?: string;
  providerAddress?: string;
  providerLat?: number;
  providerLng?: number;
  categoryNeeded: ServiceProviderCategory;
  urgency: RepairUrgency;
  breakdownLat?: number;
  breakdownLng?: number;
  breakdownLocationLabel: string;
  issueSummary: string;
  status: RepairStatus;
  previousVehicleOpStatus?: VehicleOperationalStatus;
  assignedAt?: string;
  providerAcceptedAt?: string;
  providerDeclinedReason?: string;
  beforePhotoDataUrls?: string[];
  inspection?: RepairInspection;
  estimates: RepairEstimate[];
  progressUpdates: RepairProgressUpdate[];
  invoice?: RepairInvoice;
  pricingHiddenForRole?: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface VehicleMaintenanceRecord {
  id: string;
  vehicleId: string;
  vehicleRegNo: string;
  ownerCompanyId: string;
  repairRequestId?: string;
  repairCode?: string;
  providerId?: string;
  providerName?: string;
  serviceType: 'BREAKDOWN_REPAIR' | 'PREVENTIVE_SERVICE' | 'TYRE_REPLACEMENT' | 'INSPECTION';
  summary: string;
  odometerKm?: number;
  totalCostPaise: number;
  invoiceNumber?: string;
  receiptNumber?: string;
  completedAt: string;
  nextServiceDueKm?: number;
  nextServiceDueAt?: string;
}

export interface ComponentReplacementRecord {
  id: string;
  vehicleId: string;
  vehicleRegNo: string;
  ownerCompanyId: string;
  repairRequestId: string;
  providerId: string;
  providerName: string;
  catalogItemId?: string;
  sku?: string;
  partName: string;
  category: ComponentCategory | 'OTHER';
  qty: number;
  warrantyDays: number;
  warrantyExpiresAt: string;
  odometerKm?: number;
  replacedAt: string;
}

export interface ServiceDispute {
  id: string;
  repairRequestId: string;
  repairCode: string;
  vehicleRegNo: string;
  providerId: string;
  providerName: string;
  raisedById: string;
  raisedByName: string;
  raisedByRole: Role;
  reason: string;
  description: string;
  status: DisputeStatus;
  resolution?: string;
  refundAmountPaise?: number;
  resolvedBy?: string;
  resolvedAt?: string;
  createdAt: string;
}

export interface RepairWhatsAppDispatch {
  id: string;
  repairRequestId: string;
  recipientRole: 'OWNER' | 'TRANSPORTER' | 'DRIVER' | 'SERVICE_PROVIDER' | 'ADMIN';
  recipientName: string;
  recipientPhone: string;
  summaryTitle: string;
  messagePreview: string;
  createdAt: string;
}

