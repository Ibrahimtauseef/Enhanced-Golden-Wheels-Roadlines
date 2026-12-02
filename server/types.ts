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
  createdAt: string;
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
  dlNumberNormalized: string;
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
  primaryGpsBindingId?: string;
  lastTelemetrySource?: GpsProviderType;
  lastTelemetryAt?: string;
  odometerKm?: number;
  activeRepairRequestId?: string;
  createdAt: string;
}

export type FairnessBandStatus =
  | 'BELOW_FLOOR'
  | 'FAIR'
  | 'HIGH_DEMAND_PREMIUM'
  | 'ABOVE_CEILING';

export type CorridorDemandSignal = 'HIGH_DEMAND' | 'BALANCED' | 'SURPLUS_FLEET';

export interface FairnessGuardrail {
  distanceKm: number;
  dieselRefInrPerLitre: number;
  dieselAdjustmentPct: number;
  loadToTruckRatio: number;
  corridorDemandSignal: CorridorDemandSignal;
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
}

export interface Bid {
  id: string;
  loadId: string;
  transporterId: string;
  transporterCompanyId?: string;
  transporterName: string;
  transporterRating: number;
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

export interface ConsignorSearchIntent {
  id: string;
  consignorId: string;
  consignorName: string;
  originCity: string;
  destCity?: string;
  vehicleType?: string;
  minCapacityMt?: number;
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
  createdAt: string;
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

export interface SupportInquiry {
  id: string;
  name: string;
  contact: string;
  roleInterest: string;
  topic: string;
  message: string;
  acknowledgedAt?: string;
  acknowledgedBy?: string;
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

export type GpsProviderType = 'WHEELSEYE' | 'GENERIC_REST' | 'WEBHOOK_PUSH' | 'DRIVER_APP';
export type GpsProviderStatus = 'UNCONFIGURED' | 'ACTIVE' | 'AUTH_ERROR' | 'SYNC_ERROR' | 'DISABLED';

export interface EncryptedGpsSecret {
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  ciphertext: string;
  updatedAt: string;
}

export interface GpsProviderConfig {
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
  tokenHint?: string;
  webhookSecretHint?: string;
  encryptedCredentials?: EncryptedGpsSecret;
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
  googlePlaceId?: string;
  googleMapsUrl?: string;
  locationVerifiedAt?: string;
  shopPhotoDataUrl?: string;
  shopVideoDataUrl?: string;
  createdAt: string;
  updatedAt: string;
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

export interface DatabaseState {
  users: User[];
  companies: Company[];
  vehicles: Vehicle[];
  drivers: Driver[];
  documents: DocumentRecord[];
  loads: Load[];
  bids: Bid[];
  bookings: Booking[];
  escrowEntries: EscrowEntry[];
  trips: Trip[];
  disputes: Dispute[];
  auditLogs: AuditLog[];
  batches: FleetBatch[];
  notifications: NotificationItem[];
  supportInquiries: SupportInquiry[];
  reviews: Review[];
  routePreferences: RoutePreference[];
  negotiationMessages: NegotiationMessage[];
  searchIntents: ConsignorSearchIntent[];
  partnerTruckBids?: PartnerTruckBid[];
  partnerTruckBidMessages?: PartnerTruckBidMessage[];
  payoutAccounts: PayoutAccount[];
  platformSettlementConfig: PlatformSettlementConfig;
  gpsProviders: GpsProviderConfig[];
  vehicleGpsBindings: VehicleGpsBinding[];
  vehicleTelemetryPoints: VehicleTelemetryPoint[];
  serviceProviders: ServiceProviderProfile[];
  providerSubscriptions: ProviderSubscription[];
  componentCatalog: ComponentCatalogItem[];
  providerPartPricing: ProviderPartPrice[];
  repairRequests: RepairRequest[];
  vehicleMaintenanceRecords: VehicleMaintenanceRecord[];
  componentReplacements: ComponentReplacementRecord[];
  serviceDisputes: ServiceDispute[];
  repairWhatsappDispatches: RepairWhatsAppDispatch[];
}
