import crypto from 'node:crypto';
import { GoogleGenAI, Type } from '@google/genai';
import type { Express, Request, Response } from 'express';
import {
  createOtpForPhone,
  normalizeIndianPhone,
  requireAuth,
  requireRole,
  signToken,
  verifyOtpForPhone,
  type AuthedRequest,
} from './auth';
import { broadcastEvent, registerSseClient } from './events';
import {
  normalizeChassisNumber,
  normalizeIndianRegNo,
  verifyVehicleWithParivahan,
  type ParivahanVehicleVerifyResult,
} from './parivahan';
import { compileTripInvoice, renderTripInvoicePdf } from './pdfInvoice';
import {
  buildNearbyWorkshopList,
  haversineDistanceKm,
  sanitizeRepairForViewer,
} from './serviceConnectAccess';
import { registerServiceConnectRoutes } from './serviceConnectRoutes';
import { db } from './store';
import { INDIA_STATES_DIRECTORY } from '../src/data/indiaLocations';
import type {
  Bid,
  Booking,
  BookingDispatchDossier,
  ClientLiveEtaPayload,
  CommissionApplyBase,
  CommissionMode,
  ConsignorSearchIntent,
  CorridorDemandSignal,
  DatabaseState,
  DispatchEventKind,
  DispatchRecipientRole,
  DocType,
  DocumentRecord,
  Driver,
  DriverVerificationStatus,
  EwayBillStatus,
  ExpiryAlertItem,
  ExpiryAlertsResponse,
  ExpirySeverity,
  FairnessBandStatus,
  FairnessGuardrail,
  FleetAlertCoverageItem,
  FleetAlertCoverageResponse,
  GpsRouteHistoryEntry,
  Load,
  MatchedFleetVehicleSummary,
  NegotiationMessage,
  NotificationItem,
  PartnerTruckBid,
  PartnerTruckBidMessage,
  PayoutAccount,
  PayoutMethodType,
  PlatformSettlementConfig,
  Review,
  Role,
  RoutePreference,
  SavedFrequentRoute,
  SegmentCongestionLevel,
  SmartBidSuggestion,
  Trip,
  TripAiEtaPrediction,
  TripMilestone,
  TripRouteSegmentEta,
  Vehicle,
  VehicleClassCode,
  VehicleOperationalStatus,
  WhatsAppDispatchRecord,
} from './types';

const ALLOWED_UPLOAD_DOC_TYPES: DocType[] = [
  'RC',
  'DL',
  'PERMIT',
  'INSURANCE',
  'PUC',
  'GST',
  'PAN',
  'POD',
  'LOADING_CHALLAN',
  'CHASSIS_RUB',
  'DRIVER_PHOTO',
  'TRUCK_PHOTO',
  'WORKSHOP_LICENSE',
  'SHOP_PHOTO',
  'SHOP_VIDEO',
  'REPAIR_BEFORE_PHOTO',
  'REPAIR_PROGRESS_PHOTO',
  'REPAIR_INVOICE',
  'REPAIR_RECEIPT',
];
const PHOTO_ONLY_DOC_TYPES: DocType[] = ['DRIVER_PHOTO', 'TRUCK_PHOTO', 'SHOP_PHOTO', 'REPAIR_BEFORE_PHOTO', 'REPAIR_PROGRESS_PHOTO'];
const ALLOWED_DOC_MIMES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
const ALLOWED_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'];

const DOC_DEFAULT_TITLES: Record<DocType, string> = {
  RC: 'Vahan Registration Certificate (RC)',
  PERMIT: 'National Permit Certificate',
  INSURANCE: 'Commercial Motor Insurance',
  PUC: 'Emission PUC Certificate',
  DL: 'Sarathi Driving Licence (DL)',
  GST: 'GST Registration Certificate',
  PAN: 'PAN Card',
  POD: 'Signed Proof of Delivery (POD)',
  LOADING_CHALLAN: 'Factory Loading Challan / Gate Pass',
  CHASSIS_RUB: 'Chassis Pencil-Rub Impression',
  DRIVER_PHOTO: 'Driver Live Photo / Portrait',
  TRUCK_PHOTO: 'Truck Photo (Registration & Body)',
  WORKSHOP_LICENSE: 'Workshop / Garage Trade Licence',
  SHOP_PHOTO: 'Geo-Tagged Workshop Storefront Photo',
  SHOP_VIDEO: 'Geo-Tagged Workshop Walkthrough Video',
  REPAIR_BEFORE_PHOTO: 'Breakdown / Pre-Repair Inspection Photo',
  REPAIR_PROGRESS_PHOTO: 'Repair Work-in-Progress Photo',
  REPAIR_INVOICE: 'Workshop Repair Tax Invoice',
  REPAIR_RECEIPT: 'Workshop Payment Receipt',
};

function validateDocUploadPayload(
  raw: Record<string, unknown>,
  options: { requirePayload?: boolean } = {}
):
  | {
      ok: true;
      type: DocType;
      title: string;
      fileName: string;
      mimeType: string;
      previewDataUrl?: string;
      expiresAt?: string;
    }
  | { ok: false; message: string } {
  const type = String(raw?.type || '').toUpperCase() as DocType;
  if (!ALLOWED_UPLOAD_DOC_TYPES.includes(type)) {
    return { ok: false, message: 'Unsupported compliance document type.' };
  }
  const imageOnly = PHOTO_ONLY_DOC_TYPES.includes(type);
  const rawMime = raw?.mimeType
    ? String(raw.mimeType).trim().toLowerCase()
    : imageOnly
    ? 'image/jpeg'
    : 'application/pdf';
  const allowedMimes = imageOnly ? ALLOWED_IMAGE_MIMES : ALLOWED_DOC_MIMES;
  if (!allowedMimes.includes(rawMime)) {
    return {
      ok: false,
      message: imageOnly
        ? `${type === 'DRIVER_PHOTO' ? 'Driver photo' : 'Truck photo'} must be a PNG, JPEG, or WebP image.`
        : 'Only PDF, PNG, JPEG, or WebP files are accepted.',
    };
  }

  const previewDataUrl = raw?.previewDataUrl ? String(raw.previewDataUrl) : undefined;
  if (options.requirePayload && !previewDataUrl) {
    return { ok: false, message: `Missing file payload for ${type}.` };
  }
  if (previewDataUrl) {
    const regex = imageOnly
      ? /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/
      : /^data:(application\/pdf|image\/png|image\/jpeg|image\/webp);base64,[A-Za-z0-9+/=]+$/;
    if (!regex.test(previewDataUrl) || previewDataUrl.length > 7_000_000) {
      return {
        ok: false,
        message: 'Invalid or oversized file payload (max 5 MB per document).',
      };
    }
  }

  let expiresAt: string | undefined;
  if (raw?.expiresAt !== undefined && raw?.expiresAt !== null && String(raw.expiresAt).trim() !== '') {
    const rawExp = String(raw.expiresAt).trim();
    const parsedExp = /^\d{4}-\d{2}-\d{2}$/.test(rawExp)
      ? new Date(`${rawExp}T23:59:59.999Z`)
      : new Date(rawExp);
    if (Number.isNaN(parsedExp.getTime())) {
      return { ok: false, message: `Invalid expiry date format for ${type}.` };
    }
    expiresAt = parsedExp.toISOString();
  }

  const fallbackExt = rawMime === 'application/pdf' ? 'pdf' : rawMime === 'image/png' ? 'png' : 'jpg';
  const rawFileName = String(raw?.fileName || raw?.fileKey || `${type.toLowerCase()}.${fallbackExt}`)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 120);
  const title = String(raw?.title || '').trim().slice(0, 140) || DOC_DEFAULT_TITLES[type];

  return {
    ok: true,
    type,
    title,
    fileName: rawFileName,
    mimeType: rawMime,
    previewDataUrl,
    expiresAt,
  };
}

function classifyExpirySeverity(daysRemaining: number): ExpirySeverity {
  if (daysRemaining < 0) return 'EXPIRED';
  if (daysRemaining <= 7) return 'CRITICAL';
  return 'WARNING';
}

function buildExpiryAlerts(
  state: DatabaseState,
  role: Role,
  companyId: string,
  windowDays = 30
): ExpiryAlertsResponse {
  const nowMs = Date.now();
  const isAdmin = role === 'ADMIN';
  const companyNameMap = new Map(state.companies.map((c) => [c.id, c.name]));
  const vehicleMap = new Map(state.vehicles.map((v) => [v.id, v]));
  const driverMap = new Map(state.drivers.map((d) => [d.id, d]));
  const alerts: ExpiryAlertItem[] = [];

  for (const v of state.vehicles) {
    if (!isAdmin && v.ownerId !== companyId) continue;
    const daysRemaining = Math.ceil((new Date(v.permitUntil).getTime() - nowMs) / 86400000);
    if (Number.isFinite(daysRemaining) && daysRemaining <= windowDays) {
      alerts.push({
        id: `exp-veh-${v.id}`,
        entityKind: 'VEHICLE',
        entityId: v.id,
        companyId: v.ownerId,
        companyName: v.ownerName || companyNameMap.get(v.ownerId) || 'Fleet Partner',
        docType: 'PERMIT',
        title: `National Permit — ${v.regNo}`,
        subjectLabel: `${v.regNo} · ${v.category}`,
        expiresAt: v.permitUntil,
        daysRemaining,
        severity: classifyExpirySeverity(daysRemaining),
        actionUrl: isAdmin ? `/admin/vehicles/${v.id}` : `/transporter/vehicles/${v.id}`,
      });
    }
  }

  for (const d of state.drivers) {
    if (!isAdmin && d.companyId !== companyId) continue;
    const daysRemaining = Math.ceil((new Date(d.dlValidUntil).getTime() - nowMs) / 86400000);
    if ((Number.isFinite(daysRemaining) && daysRemaining <= windowDays) || d.status === 'EXPIRED') {
      const normalizedDays = Number.isFinite(daysRemaining) ? daysRemaining : -1;
      alerts.push({
        id: `exp-drv-${d.id}`,
        entityKind: 'DRIVER',
        entityId: d.id,
        companyId: d.companyId,
        companyName: d.companyName || companyNameMap.get(d.companyId) || 'Fleet Partner',
        docType: 'DL',
        title: `Sarathi DL — ${d.name}`,
        subjectLabel: `${d.name} (${d.dlNumberMasked})`,
        expiresAt: d.dlValidUntil,
        daysRemaining: normalizedDays,
        severity: classifyExpirySeverity(normalizedDays),
        actionUrl: isAdmin ? '/admin/kyc' : '/transporter/drivers',
      });
    }
  }

  for (const doc of state.documents) {
    if (!doc.expiresAt || doc.status === 'REJECTED') continue;
    const linkedVeh = doc.vehicleId ? vehicleMap.get(doc.vehicleId) : undefined;
    const linkedDrv = doc.driverId ? driverMap.get(doc.driverId) : undefined;
    const docCompanyId = doc.companyId ?? linkedVeh?.ownerId ?? linkedDrv?.companyId ?? '';
    if (!isAdmin && docCompanyId !== companyId) continue;

    const daysRemaining = Math.ceil((new Date(doc.expiresAt).getTime() - nowMs) / 86400000);
    if (Number.isFinite(daysRemaining) && daysRemaining <= windowDays) {
      const subjectLabel = linkedVeh
        ? `${linkedVeh.regNo} · ${doc.fileKey}`
        : linkedDrv
        ? `${linkedDrv.name} · ${doc.fileKey}`
        : doc.fileKey;
      const actionUrl = linkedVeh
        ? isAdmin
          ? `/admin/vehicles/${linkedVeh.id}`
          : `/transporter/vehicles/${linkedVeh.id}`
        : linkedDrv
        ? isAdmin
          ? '/admin/kyc'
          : '/transporter/drivers'
        : isAdmin
        ? '/admin/documents'
        : '/transporter/vehicles';

      alerts.push({
        id: `exp-doc-${doc.id}`,
        entityKind: 'DOCUMENT',
        entityId: doc.id,
        companyId: docCompanyId,
        companyName: companyNameMap.get(docCompanyId) || linkedVeh?.ownerName || 'Fleet Partner',
        docType: doc.type,
        title: doc.title,
        subjectLabel,
        expiresAt: doc.expiresAt,
        daysRemaining,
        severity: classifyExpirySeverity(daysRemaining),
        actionUrl,
      });
    }
  }

  alerts.sort((a, b) => a.daysRemaining - b.daysRemaining);
  return {
    summary: {
      total: alerts.length,
      expired: alerts.filter((a) => a.severity === 'EXPIRED').length,
      critical: alerts.filter((a) => a.severity === 'CRITICAL').length,
      warning: alerts.filter((a) => a.severity === 'WARNING').length,
    },
    alerts,
  };
}

function evaluateEwayBill(
  rawNumber: string,
  distanceKm: number,
  validUntilInput?: string,
  validateNow = true
):
  | {
      ok: false;
      message: string;
    }
  | {
      ok: true;
      ewayBillNumber: string;
      ewayBillStatus: EwayBillStatus;
      ewayBillValidUntil?: string;
      ewayBillCheckedAt?: string;
      ewayBillSource: string;
      ewayBillNote: string;
    } {
  const cleaned = rawNumber.replace(/[\s-]+/g, '').toUpperCase().trim();
  if (!cleaned) {
    return { ok: false, message: 'Enter an E-Way Bill number.' };
  }
  if (!/^[A-Z0-9]{6,20}$/.test(cleaned)) {
    return {
      ok: false,
      message: 'E-Way Bill number must be 6–20 alphanumeric characters (standard NIC EBN is 12 digits).',
    };
  }

  let validUntilIso: string | undefined;
  if (validUntilInput && String(validUntilInput).trim() !== '') {
    const rawDate = String(validUntilInput).trim();
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
      ? new Date(`${rawDate}T23:59:59.999Z`)
      : new Date(rawDate);
    if (Number.isNaN(parsed.getTime())) {
      return { ok: false, message: 'Invalid E-Way Bill validity date.' };
    }
    validUntilIso = parsed.toISOString();
  }

  const nowIso = new Date().toISOString();
  if (!validateNow) {
    return {
      ok: true,
      ewayBillNumber: cleaned,
      ewayBillStatus: 'PENDING_VALIDATION',
      ewayBillValidUntil: validUntilIso,
      ewayBillSource: 'NIC GST E-Way Bill Sandbox Validator',
      ewayBillNote: 'E-Way Bill linked by consignor; pending GST NIC portal validation.',
    };
  }

  if (!/^\d{12}$/.test(cleaned)) {
    return {
      ok: true,
      ewayBillNumber: cleaned,
      ewayBillStatus: 'INVALID',
      ewayBillValidUntil: validUntilIso,
      ewayBillCheckedAt: nowIso,
      ewayBillSource: 'NIC GST E-Way Bill Sandbox Validator',
      ewayBillNote: 'Invalid format: Indian GST E-Way Bills must be exactly 12 digits (e.g. 341008472915).',
    };
  }

  if (cleaned.endsWith('0000')) {
    return {
      ok: true,
      ewayBillNumber: cleaned,
      ewayBillStatus: 'INVALID',
      ewayBillValidUntil: validUntilIso,
      ewayBillCheckedAt: nowIso,
      ewayBillSource: 'NIC GST E-Way Bill Sandbox Validator',
      ewayBillNote: 'Sandbox check flagged this E-Way Bill as cancelled or mismatched on GST NIC.',
    };
  }

  const rule138Days = Math.max(1, Math.ceil(Math.max(1, distanceKm) / 200));
  const resolvedValidUntil =
    validUntilIso ?? new Date(Date.now() + rule138Days * 86400000).toISOString();

  if (new Date(resolvedValidUntil).getTime() < Date.now()) {
    return {
      ok: true,
      ewayBillNumber: cleaned,
      ewayBillStatus: 'EXPIRED',
      ewayBillValidUntil: resolvedValidUntil,
      ewayBillCheckedAt: nowIso,
      ewayBillSource: 'NIC GST E-Way Bill Sandbox Validator',
      ewayBillNote: 'E-Way Bill validity window has expired; generate an extension on GST NIC.',
    };
  }

  return {
    ok: true,
    ewayBillNumber: cleaned,
    ewayBillStatus: 'VALIDATED',
    ewayBillValidUntil: resolvedValidUntil,
    ewayBillCheckedAt: nowIso,
    ewayBillSource: 'NIC GST E-Way Bill Sandbox Validator',
    ewayBillNote: `12-digit GST E-Way Bill validated (Rule 138 validity for ${distanceKm} km corridor).`,
  };
}

const EPHEMERAL_WEBHOOK_SECRET = crypto.randomBytes(24).toString('hex');
function getWebhookSecret(): string {
  return process.env.RAZORPAY_WEBHOOK_SECRET && process.env.RAZORPAY_WEBHOOK_SECRET.trim().length > 0
    ? process.env.RAZORPAY_WEBHOOK_SECRET
    : EPHEMERAL_WEBHOOK_SECRET;
}

const CITY_DISTANCES: Record<string, number> = {
  'Mumbai-Pune': 152,
  'Ahmedabad-Delhi': 940,
  'Chennai-Bengaluru': 345,
  'Pune-Bengaluru': 840,
  'Surat-Hyderabad': 990,
  'Jamshedpur-Kolkata': 290,
  'Mumbai-Ahmedabad': 530,
  'Delhi-Jaipur': 280,
  'Mumbai-Bengaluru': 985,
  'Chennai-Hyderabad': 625,
};

const INDIA_HUB_CENTROID: Record<string, [number, number]> = {
  mumbai: [19.076, 72.8777],
  'navi mumbai (jnpt)': [18.95, 72.95],
  pune: [18.5204, 73.8567],
  delhi: [28.6139, 77.209],
  gurugram: [28.4595, 77.0266],
  noida: [28.5355, 77.391],
  ahmedabad: [23.0225, 72.5714],
  surat: [21.1702, 72.8311],
  bengaluru: [12.9716, 77.5946],
  chennai: [13.0827, 80.2707],
  hyderabad: [17.385, 78.4867],
  kolkata: [22.5726, 88.3639],
  thane: [19.2183, 72.9781],
  bhiwandi: [19.2813, 73.0483],
  nashik: [19.9975, 73.7898],
  aurangabad: [19.8762, 75.3433],
  nagpur: [21.1458, 79.0882],
  kolhapur: [16.705, 74.2433],
  solapur: [17.6599, 75.9064],
  satara: [17.6805, 74.0183],
  sangli: [16.8524, 74.5815],
  ahmednagar: [19.0948, 74.748],
  jalgaon: [21.0077, 75.5626],
  ratnagiri: [16.9902, 73.312],
  vadodara: [22.3072, 73.1812],
  bharuch: [21.7051, 72.9959],
  ankleshwar: [21.6264, 73.0152],
  vapi: [20.3893, 72.9106],
  hazira: [21.1, 72.64],
  rajkot: [22.3039, 70.8022],
  jamnagar: [22.4707, 70.0577],
  morbi: [22.8173, 70.8377],
  bhavnagar: [21.7645, 72.1519],
  mundra: [22.8396, 69.7251],
  'kandla (gandhidham)': [23.0753, 70.1337],
  mehsana: [23.588, 72.3693],
  sanand: [22.9922, 72.3818],
  'goa (verna / vasco)': [15.386, 73.844],
  faridabad: [28.4089, 77.3178],
  ghaziabad: [28.6692, 77.4538],
  'greater noida': [28.4744, 77.504],
  manesar: [28.3547, 76.935],
  bhiwadi: [28.2096, 76.849],
  neemrana: [27.9889, 76.3883],
  panipat: [29.3909, 76.9635],
  sonipat: [28.9931, 77.0151],
  ambala: [30.3782, 76.7767],
  hisar: [29.1492, 75.7217],
  rohtak: [28.8955, 76.6066],
  chandigarh: [30.7333, 76.7794],
  baddi: [30.9578, 76.7914],
  ludhiana: [30.901, 75.8573],
  jalandhar: [31.326, 75.5762],
  amritsar: [31.634, 74.8723],
  bathinda: [30.211, 74.9455],
  haridwar: [29.9457, 78.1642],
  rudrapur: [28.9875, 79.4141],
  dehradun: [30.3165, 78.0322],
  jaipur: [26.9124, 75.7873],
  jodhpur: [26.2389, 73.0243],
  udaipur: [24.5854, 73.7125],
  kota: [25.2138, 75.8648],
  ajmer: [26.4499, 74.6399],
  alwar: [27.553, 76.6346],
  bikaner: [28.0229, 73.3119],
  agra: [27.1767, 78.0081],
  kanpur: [26.4499, 80.3319],
  lucknow: [26.8467, 80.9462],
  varanasi: [25.3176, 82.9739],
  prayagraj: [25.4358, 81.8463],
  meerut: [28.9845, 77.7064],
  moradabad: [28.8386, 78.7733],
  bareilly: [28.367, 79.4304],
  gorakhpur: [26.7606, 83.3732],
  aligarh: [27.8974, 78.088],
  jammu: [32.7266, 74.857],
  hosur: [12.7409, 77.8253],
  mysuru: [12.2958, 76.6394],
  mangaluru: [12.9141, 74.856],
  'hubballi-dharwad': [15.3647, 75.124],
  belagavi: [15.8497, 74.4977],
  ballari: [15.1394, 76.9214],
  tumakuru: [13.3379, 77.1173],
  sriperumbudur: [12.9675, 79.9419],
  coimbatore: [11.0168, 76.9558],
  tiruppur: [11.1085, 77.3411],
  salem: [11.6643, 78.146],
  madurai: [9.9252, 78.1198],
  tiruchirappalli: [10.7905, 78.7047],
  erode: [11.341, 77.7172],
  vellore: [12.9165, 79.1325],
  'thoothukudi (tuticorin)': [8.7642, 78.1348],
  krishnapatnam: [14.253, 80.123],
  secunderabad: [17.4399, 78.4983],
  warangal: [17.9689, 79.5941],
  nizamabad: [18.6725, 78.0941],
  vijayawada: [16.5062, 80.648],
  visakhapatnam: [17.6868, 83.2185],
  guntur: [16.3067, 80.4365],
  tirupati: [13.6288, 79.4192],
  kakinada: [16.9891, 82.2475],
  nellore: [14.4426, 79.9865],
  kurnool: [15.8281, 78.0373],
  kochi: [9.9312, 76.2673],
  thiruvananthapuram: [8.5241, 76.9366],
  kozhikode: [11.2588, 75.7804],
  thrissur: [10.5276, 76.2144],
  palakkad: [10.7867, 76.6548],
  indore: [22.7196, 75.8577],
  pithampur: [22.613, 75.678],
  bhopal: [23.2599, 77.4126],
  jabalpur: [23.1815, 79.9864],
  gwalior: [26.2183, 78.1828],
  ujjain: [23.1765, 75.7885],
  dewas: [22.9676, 76.0534],
  satna: [24.6005, 80.8322],
  singrauli: [24.1992, 82.6754],
  raipur: [21.2514, 81.6296],
  bhilai: [21.1938, 81.3509],
  bilaspur: [22.0797, 82.1409],
  korba: [22.3595, 82.7501],
  raigarh: [21.8974, 83.395],
  haldia: [22.0667, 88.0698],
  howrah: [22.5958, 88.2636],
  durgapur: [23.5204, 87.3119],
  asansol: [23.6739, 86.9524],
  maldah: [25.0108, 88.1411],
  malda: [25.0108, 88.1411],
  asaldah: [25.0108, 88.1411],
  bardhaman: [23.2324, 87.8615],
  burdwan: [23.2324, 87.8615],
  murshidabad: [24.1759, 88.2802],
  rampurhat: [24.1714, 87.7798],
  kharagpur: [22.346, 87.232],
  siliguri: [26.7271, 88.3953],
  jamshedpur: [22.8046, 86.2029],
  ranchi: [23.3441, 85.3096],
  dhanbad: [23.7957, 86.4304],
  bokaro: [23.6693, 86.1511],
  hazaribagh: [23.9925, 85.3637],
  bhubaneswar: [20.2961, 85.8245],
  cuttack: [20.4625, 85.883],
  rourkela: [22.2604, 84.8536],
  paradip: [20.3166, 86.6114],
  angul: [20.8409, 85.1016],
  jharsuguda: [21.8554, 84.0062],
  sambalpur: [21.4669, 83.9812],
  kalinganagar: [20.985, 86.026],
  patna: [25.5941, 85.1376],
  muzaffarpur: [26.1197, 85.391],
  gaya: [24.7914, 85.0002],
  guwahati: [26.1445, 91.7362],
  silchar: [24.8333, 92.7789],
  dibrugarh: [27.4728, 94.912],
};

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Number((2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

const INDIA_DISTRICT_FALLBACK_COORDS: Record<string, [number, number]> = (() => {
  const map: Record<string, [number, number]> = {};
  for (const st of INDIA_STATES_DIRECTORY) {
    const stateCoords: [number, number] = [st.centerLat, st.centerLng];
    map[st.state.toLowerCase()] = stateCoords;
    for (const d of st.districts) {
      const candidates = [d.hq, d.district, ...(d.hubs || [])].map((x) => x.toLowerCase());
      const knownCoords =
        candidates.map((k) => INDIA_HUB_CENTROID[k]).find((c) => Boolean(c)) || stateCoords;
      for (const key of candidates) {
        if (!map[key]) {
          map[key] = knownCoords;
        }
      }
    }
  }
  return map;
})();

function resolveHubCoords(city: string, lat?: number, lng?: number): [number, number] | null {
  if (typeof lat === 'number' && Number.isFinite(lat) && typeof lng === 'number' && Number.isFinite(lng)) {
    return [lat, lng];
  }
  const clean = city.trim().toLowerCase();
  if (!clean) return null;
  if (INDIA_HUB_CENTROID[clean]) return INDIA_HUB_CENTROID[clean];
  if (INDIA_DISTRICT_FALLBACK_COORDS[clean]) return INDIA_DISTRICT_FALLBACK_COORDS[clean];
  const partialCentroid = Object.entries(INDIA_HUB_CENTROID).find(
    ([k]) => clean.includes(k) || k.includes(clean)
  );
  if (partialCentroid) return partialCentroid[1];
  const partialDistrict = Object.entries(INDIA_DISTRICT_FALLBACK_COORDS).find(
    ([k]) => clean.includes(k) || k.includes(clean)
  );
  return partialDistrict ? partialDistrict[1] : null;
}

function estimateDistance(origin: string, dest: string): number {
  const o = origin.trim();
  const d = dest.trim();
  if (!o || !d) return 480;
  if (o.toLowerCase() === d.toLowerCase()) return 35;

  const k1 = `${o}-${d}`;
  const k2 = `${d}-${o}`;
  if (CITY_DISTANCES[k1]) return CITY_DISTANCES[k1];
  if (CITY_DISTANCES[k2]) return CITY_DISTANCES[k2];

  const c1 = resolveHubCoords(o);
  const c2 = resolveHubCoords(d);
  if (c1 && c2) {
    const straightKm = haversineKm(c1[0], c1[1], c2[0], c2[1]);
    return Math.max(35, Math.round(straightKm * 1.24));
  }

  return 480;
}

function maskId(val: string, prefix = 4, suffix = 4): string {
  const clean = val.replace(/\s+/g, '');
  if (clean.length <= prefix + suffix) return clean;
  return `${clean.slice(0, prefix)}••••${clean.slice(-suffix)}`;
}

function parseAdvancePercent(
  raw: unknown,
  fallback = 15
): { ok: true; value: number } | { ok: false; message: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: fallback };
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > 100) {
    return {
      ok: false,
      message: 'Escrow advance percentage must be a whole number between 1% and 100%.',
    };
  }
  return { ok: true, value: n };
}

function parseValidityHours(
  raw: unknown,
  fallback = 4
): { ok: true; value: number } | { ok: false; message: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: fallback };
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > 72) {
    return {
      ok: false,
      message: 'Quote validity must be a whole number between 1 and 72 hours.',
    };
  }
  return { ok: true, value: n };
}

function parseDetentionPaise(
  raw: unknown,
  fallback = 250000
): { ok: true; value: number } | { ok: false; message: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: fallback };
  }
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < 0 || n > 2500000) {
    return {
      ok: false,
      message: 'Detention rate must be between ₹0 and ₹25,000 per day.',
    };
  }
  return { ok: true, value: n };
}

function parseFreeLoadingHours(
  raw: unknown,
  fallback = 24
): { ok: true; value: number } | { ok: false; message: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: fallback };
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 2 || n > 168) {
    return {
      ok: false,
      message: 'Free loading/unloading time must be between 2 and 168 hours.',
    };
  }
  return { ok: true, value: n };
}

function normalizeTermsChecklist(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((t) => String(t).trim()).filter(Boolean).slice(0, 12);
}

interface HeldVehicleInfo {
  bidId: string;
  loadId: string;
  loadCode?: string;
  heldUntil: string;
}

function getHeldVehicleMap(state: DatabaseState): Map<string, HeldVehicleInfo> {
  const map = new Map<string, HeldVehicleInfo>();
  const nowMs = Date.now();
  for (const b of state.bids) {
    if (b.status !== 'PENDING' || !b.holdVehicle || !b.proposedVehicleId) continue;
    if (b.expiresAt && Date.parse(b.expiresAt) <= nowMs) continue;
    const ld = state.loads.find((l) => l.id === b.loadId);
    if (!ld || (ld.status !== 'OPEN' && ld.status !== 'NEGOTIATING')) continue;
    map.set(b.proposedVehicleId, {
      bidId: b.id,
      loadId: b.loadId,
      loadCode: ld.code,
      heldUntil: b.expiresAt || new Date(nowMs + 4 * 3600000).toISOString(),
    });
  }
  return map;
}

interface ExpiredSweepResult {
  expiredBids: Bid[];
  messages: NegotiationMessage[];
  notifications: NotificationItem[];
}

function expireStaleBidsForState(state: DatabaseState): ExpiredSweepResult {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiredBids: Bid[] = [];
  const messages: NegotiationMessage[] = [];
  const notifications: NotificationItem[] = [];

  for (const bid of state.bids) {
    if (bid.status !== 'PENDING' || !bid.expiresAt) continue;
    const expMs = Date.parse(bid.expiresAt);
    if (!Number.isFinite(expMs) || expMs > nowMs) continue;

    bid.status = 'EXPIRED';
    bid.expiredAt = nowIso;
    expiredBids.push(bid);

    const load = state.loads.find((l) => l.id === bid.loadId);
    const transporterCompId =
      bid.transporterCompanyId ??
      state.users.find((u) => u.id === bid.transporterId)?.companyId ??
      '';
    const holdNote = bid.holdVehicle && bid.proposedVehicleRegNo
      ? ` Soft hold on ${bid.proposedVehicleRegNo} released.`
      : '';

    if (load && transporterCompId) {
      if (!Array.isArray(state.negotiationMessages)) state.negotiationMessages = [];
      const sysMsg: NegotiationMessage = {
        id: `nmsg-${crypto.randomUUID().slice(0, 8)}`,
        loadId: load.id,
        transporterCompanyId: transporterCompId,
        transporterName: bid.transporterName,
        senderId: 'system',
        senderName: 'Golden Wheels Auto-Expiry',
        senderRole: 'ADMIN',
        kind: 'SYSTEM',
        text: `Quote of ₹${Math.round(bid.amountPaise / 100).toLocaleString('en-IN')} expired after ${
          bid.validityHours ?? 4
        }h validity window.${holdNote} Submit a fresh quote to continue negotiating.`,
        amountPaise: bid.amountPaise,
        advancePercent: bid.advancePercent,
        vehicleRegNo: bid.proposedVehicleRegNo,
        createdAt: nowIso,
      };
      state.negotiationMessages.push(sysMsg);
      messages.push(sysMsg);
    }

    if (load) {
      const targetRole = bid.proposedByRole === 'CONSIGNOR' ? 'TRANSPORTER' : 'CONSIGNOR';
      const targetCompany = bid.proposedByRole === 'CONSIGNOR' ? transporterCompId : load.consignorId;
      if (targetCompany) {
        notifications.push(
          pushNotification(state, {
            role: targetRole,
            companyId: targetCompany,
            title: `Quote expired on ${load.code}`,
            body: `Offer of ₹${Math.round(bid.amountPaise / 100).toLocaleString('en-IN')} (${load.originCity} → ${load.destCity}) expired.${holdNote}`,
            category: 'BID',
            targetUrl: `/loads/${load.id}/negotiate`,
          })
        );
      }
    }
  }

  return { expiredBids, messages, notifications };
}

function broadcastExpiredSweep(sweep: ExpiredSweepResult) {
  for (const b of sweep.expiredBids) {
    broadcastEvent('bid:expired', b);
  }
  for (const m of sweep.messages) {
    broadcastEvent('negotiation:message', m);
  }
  for (const n of sweep.notifications) {
    broadcastEvent('notification:new', n);
  }
}

function sweepExpiredBidsWithEvents(): ExpiredSweepResult {
  const snapshot = db.read();
  const nowMs = Date.now();
  const hasExpired = snapshot.bids.some(
    (b) => b.status === 'PENDING' && b.expiresAt && Date.parse(b.expiresAt) <= nowMs
  );
  if (!hasExpired) {
    return { expiredBids: [], messages: [], notifications: [] };
  }
  const sweep = db.transaction((state) => expireStaleBidsForState(state));
  broadcastExpiredSweep(sweep);
  return sweep;
}

function classifyOfferFairnessBand(
  guardrail: FairnessGuardrail,
  amountPaise: number
): { status: FairnessBandStatus; reason: string } {
  if (amountPaise < guardrail.floorPaise) {
    const pct = Math.round(((guardrail.fairMidPaise - amountPaise) / Math.max(1, guardrail.fairMidPaise)) * 100);
    return {
      status: 'BELOW_FLOOR',
      reason: `${pct}% below diesel & NHAI cost floor (${Math.round(guardrail.floorPaise / 100).toLocaleString('en-IN')} INR). High risk of truck drop-off or poor fulfillment.`,
    };
  }
  if (amountPaise > guardrail.ceilingPaise) {
    const pct = Math.round(((amountPaise - guardrail.fairMidPaise) / Math.max(1, guardrail.fairMidPaise)) * 100);
    return {
      status: 'ABOVE_CEILING',
      reason: `${pct}% above corridor ceiling (${Math.round(guardrail.ceilingPaise / 100).toLocaleString('en-IN')} INR) even after ${guardrail.loadToTruckRatio.toFixed(1)}x demand adjustment.`,
    };
  }
  if (amountPaise > guardrail.fairHighPaise) {
    return {
      status: 'HIGH_DEMAND_PREMIUM',
      reason: `Within ceiling (${guardrail.corridorDemandSignal.replace(/_/g, ' ').toLowerCase()}, ${guardrail.loadToTruckRatio.toFixed(1)}x corridor demand).`,
    };
  }
  return {
    status: 'FAIR',
    reason: `Aligned with corridor fair band (${guardrail.distanceKm} km, HSD ₹${guardrail.dieselRefInrPerLitre}/L, ${guardrail.loadToTruckRatio.toFixed(1)}x demand).`,
  };
}

function computeFairnessGuardrail(state: DatabaseState, load: Load): FairnessGuardrail {
  const benchmark = computeMarketBenchmark(
    load.originCity,
    load.destCity,
    load.weightMt,
    load.vehicleType
  );
  const dieselRefInrPerLitre = 94.2;
  const dieselAdjustmentPct = Number((((dieselRefInrPerLitre - 92.0) / 92.0) * 100 * 0.42).toFixed(1));
  const originLower = load.originCity.trim().toLowerCase();
  const originCoords = resolveHubCoords(load.originCity);

  const cityMatches = (candidate?: string) => {
    if (!candidate) return false;
    const c = candidate.trim().toLowerCase();
    if (c === originLower || c.includes(originLower) || originLower.includes(c)) return true;
    if (!originCoords) return false;
    const coords = resolveHubCoords(candidate);
    return coords ? haversineKm(originCoords[0], originCoords[1], coords[0], coords[1]) <= 60 : false;
  };

  const openLoadsInOrigin = state.loads.filter(
    (l) => (l.status === 'OPEN' || l.status === 'NEGOTIATING') && cityMatches(l.originCity)
  ).length;

  const cutoffMs = Date.now() - 14 * 86400000;
  const searchIntentsInOrigin = (state.searchIntents ?? []).filter(
    (s) => Date.parse(s.createdAt) >= cutoffMs && cityMatches(s.originCity)
  ).length;

  const engagedMap = getEngagedVehicleMap(state);
  const idleTrucksInOrigin = state.vehicles.filter(
    (v) =>
      v.kyc === 'APPROVED' &&
      !engagedMap.has(v.id) &&
      (v.isAvailable !== false) &&
      (cityMatches(v.availableCity) || cityMatches(v.currentLocationLabel))
  ).length;

  const demandUnits = openLoadsInOrigin + searchIntentsInOrigin * 0.35;
  const loadToTruckRatio = Number((demandUnits / Math.max(1, idleTrucksInOrigin)).toFixed(2));

  let corridorDemandSignal: CorridorDemandSignal = 'BALANCED';
  let demandMult = 1.0;
  if (loadToTruckRatio >= 1.45) {
    corridorDemandSignal = 'HIGH_DEMAND';
    demandMult = Math.min(1.12, 1 + (loadToTruckRatio - 1.2) * 0.055);
  } else if (loadToTruckRatio <= 0.75) {
    corridorDemandSignal = 'SURPLUS_FLEET';
    demandMult = Math.max(0.94, 1 - (0.85 - loadToTruckRatio) * 0.07);
  }

  const adjustedMidPaise = Math.round(benchmark.midPaise * demandMult * (1 + dieselAdjustmentPct / 100));
  const floorPaise = Math.round(adjustedMidPaise * 0.86);
  const fairLowPaise = Math.round(adjustedMidPaise * 0.93);
  const fairMidPaise = adjustedMidPaise;
  const fairHighPaise = Math.round(adjustedMidPaise * 1.11);
  const ceilingPaise = Math.round(adjustedMidPaise * 1.24);

  const clampedTarget = Math.max(floorPaise, Math.min(ceilingPaise, load.budgetPaise));
  const winWinCenter = Math.round(fairMidPaise * 0.62 + clampedTarget * 0.38);
  const suggestedWinWinLowPaise = Math.max(fairLowPaise, Math.round(winWinCenter * 0.97));
  const suggestedWinWinHighPaise = Math.min(fairHighPaise, Math.round(winWinCenter * 1.03));
  const suggestedBidPaise = Math.round((suggestedWinWinLowPaise + suggestedWinWinHighPaise) / 2);

  const guardrailBase: FairnessGuardrail = {
    distanceKm: benchmark.distanceKm,
    dieselRefInrPerLitre,
    dieselAdjustmentPct,
    loadToTruckRatio,
    corridorDemandSignal,
    openLoadsInOrigin,
    idleTrucksInOrigin,
    searchIntentsInOrigin,
    floorPaise,
    fairLowPaise,
    fairMidPaise,
    fairHighPaise,
    ceilingPaise,
    suggestedWinWinLowPaise,
    suggestedWinWinHighPaise,
    suggestedBidPaise,
    consignorTargetStatus: 'FAIR',
    rationale: '',
  };

  const targetEval = classifyOfferFairnessBand(guardrailBase, load.budgetPaise);
  guardrailBase.consignorTargetStatus = targetEval.status;
  if (targetEval.status === 'BELOW_FLOOR' || targetEval.status === 'ABOVE_CEILING') {
    guardrailBase.outlierWarning = targetEval.reason;
  }
  const signalText =
    corridorDemandSignal === 'HIGH_DEMAND'
      ? `tight truck supply (${loadToTruckRatio}x demand ratio in ${load.originCity})`
      : corridorDemandSignal === 'SURPLUS_FLEET'
      ? `surplus idle fleet (${loadToTruckRatio}x demand ratio in ${load.originCity})`
      : `balanced corridor supply (${loadToTruckRatio}x ratio in ${load.originCity})`;
  guardrailBase.rationale = `${benchmark.distanceKm} km lane · HSD ₹${dieselRefInrPerLitre}/L (+${dieselAdjustmentPct}%) · ${signalText}. Win-win zone ₹${Math.round(suggestedWinWinLowPaise / 100).toLocaleString('en-IN')}–₹${Math.round(suggestedWinWinHighPaise / 100).toLocaleString('en-IN')}.`;

  return guardrailBase;
}

function bookingAdvancePercent(bk: Booking): number {
  if (typeof bk.advancePercent === 'number' && Number.isFinite(bk.advancePercent)) {
    return Math.round(bk.advancePercent);
  }
  if (bk.agreedPaise > 0) {
    return Math.round((bk.advancePaise * 100) / bk.agreedPaise);
  }
  return 15;
}

function inferRequiredClass(category: string, capacityMt: number): VehicleClassCode {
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

function evaluateServerVehicleEligibility(vehicle: Vehicle): { ok: boolean; message?: string } {
  if (!vehicle.vahanConsentAt) {
    return {
      ok: false,
      message: `Vehicle ${vehicle.regNo} requires explicit fleet owner consent and Vahan RC verification before dispatch.`,
    };
  }
  if (vehicle.vahanStatus !== 'MATCHED') {
    return {
      ok: false,
      message: `Vehicle ${vehicle.regNo} Vahan RC status is ${vehicle.vahanStatus.replace(/_/g, ' ')} (requires MATCHED).`,
    };
  }
  if (vehicle.kyc !== 'APPROVED') {
    return {
      ok: false,
      message: `Only KYC APPROVED vehicles may be dispatched (${vehicle.regNo} is ${vehicle.kyc}).`,
    };
  }
  if (new Date(vehicle.permitUntil).getTime() <= Date.now()) {
    return {
      ok: false,
      message: `Vehicle ${vehicle.regNo} National Permit has expired and must be renewed before dispatch.`,
    };
  }
  return { ok: true };
}

function evaluateServerDriverEligibility(driver: Driver, vehicle: Vehicle): { ok: boolean; message?: string } {
  if (!driver.consentAccepted || !driver.consentAt) {
    return {
      ok: false,
      message: `Driver ${driver.name} requires explicit Sarathi DL consent verification before dispatch.`,
    };
  }
  if (driver.status !== 'VERIFIED') {
    return {
      ok: false,
      message: `Driver licence status is ${driver.status.replace(/_/g, ' ')} and cannot be dispatched until Sarathi DL verification passes.`,
    };
  }
  if (new Date(driver.dlValidUntil).getTime() <= Date.now()) {
    return {
      ok: false,
      message: `Driver ${driver.name} transport validity has expired.`,
    };
  }
  const reqClass = vehicle.requiredDriverClass ?? inferRequiredClass(vehicle.category, vehicle.capacityMt);
  const classes = driver.authorizedClasses || [];
  const hasClass =
    reqClass === 'TRAILER'
      ? classes.includes('TRAILER') || (classes.includes('HMV') && classes.includes('TRANS'))
      : reqClass === 'HMV'
      ? classes.includes('HMV') || classes.includes('TRAILER')
      : classes.includes('TRANS') || classes.includes('HMV') || classes.includes('TRAILER');
  if (!hasClass) {
    return {
      ok: false,
      message: `Vehicle ${vehicle.regNo} requires ${reqClass} class; ${driver.name} only holds [${classes.join(', ') || 'None'}].`,
    };
  }
  return { ok: true };
}

function getVehicleFactor(vehicleType?: string): { factor: number; label: string } {
  const vt = (vehicleType || '').toLowerCase();
  if (
    vt.includes('trailer') ||
    vt.includes('flatbed') ||
    vt.includes('low-bed') ||
    vt.includes('high-bed') ||
    vt.includes('puller')
  ) {
    return { factor: 1.08, label: 'Flatbed / Heavy Trailer Index (1.08×)' };
  }
  if (vt.includes('dumper') || vt.includes('hyva') || vt.includes('tipper') || vt.includes('bulker')) {
    return { factor: 1.06, label: 'Dumper / Bulk Tipper Index (1.06×)' };
  }
  if (vt.includes('container') || vt.includes('closed') || vt.includes('sxl') || vt.includes('mxl')) {
    return { factor: 1.05, label: 'Closed Body / Container Index (1.05×)' };
  }
  if (
    vt.includes('multi-axle') ||
    vt.includes('12-wheeler') ||
    vt.includes('14-wheeler') ||
    vt.includes('16-wheeler') ||
    vt.includes('18-wheeler')
  ) {
    return { factor: 1.02, label: 'Multi-Axle Open / Dala Index (1.02×)' };
  }
  return { factor: 1.0, label: 'Standard Open / Dala Body Index (1.00×)' };
}

function computeMarketBenchmark(
  origin: string,
  dest: string,
  weightMt: number,
  vehicleType?: string
) {
  const safeWeight = Math.max(1, Math.min(100, weightMt || 18));
  const distanceKm = estimateDistance(origin, dest);
  const baseRatePerKmPerMt = distanceKm < 300 ? 1350 : distanceKm < 700 ? 780 : 660;
  const { factor, label } = getVehicleFactor(vehicleType);
  const midPaise = Math.round(distanceKm * safeWeight * baseRatePerKmPerMt * factor);
  const lowPaise = Math.round(midPaise * 0.92);
  const highPaise = Math.round(midPaise * 1.11);
  const perMtMidPaise = Math.round(midPaise / safeWeight);
  const perKmMidPaise = Math.round(midPaise / Math.max(1, distanceKm));

  const seasonalWeights = [
    { month: 'Jun', mult: 0.94, loads: 38 },
    { month: 'Jul', mult: 0.97, loads: 44 },
    { month: 'Aug', mult: 0.99, loads: 51 },
    { month: 'Sep', mult: 1.03, loads: 62 },
    { month: 'Oct', mult: 1.01, loads: 57 },
    { month: 'Nov', mult: 1.0, loads: 49 },
  ];
  const history = seasonalWeights.map((pt) => {
    const ratePerMtPaise = Math.round(perMtMidPaise * pt.mult);
    return {
      month: pt.month,
      ratePerMtPaise,
      tripRatePaise: Math.round(ratePerMtPaise * safeWeight),
      volumeLoads: pt.loads,
    };
  });
  const firstRate = history[0]?.ratePerMtPaise || perMtMidPaise;
  const sixMonthChangePct = Number(
    (((perMtMidPaise - firstRate) / Math.max(1, firstRate)) * 100).toFixed(1)
  );

  return {
    distanceKm,
    lowPaise,
    midPaise,
    highPaise,
    perMtMidPaise,
    perKmMidPaise,
    industryMedianPaise: midPaise,
    vehicleMultiplierLabel: label,
    dieselIndexNote: 'HSD Ref ₹94.2/L · NHAI Toll Indexed',
    sixMonthChangePct,
    history,
  };
}

function pushNotification(
  state: DatabaseState,
  input: Omit<NotificationItem, 'id' | 'read' | 'createdAt'>
): NotificationItem {
  const item: NotificationItem = {
    id: `notif-${crypto.randomUUID().slice(0, 8)}`,
    ...input,
    read: false,
    createdAt: new Date().toISOString(),
  };
  state.notifications.unshift(item);
  if (state.notifications.length > 150) {
    state.notifications.length = 150;
  }
  return item;
}

function recordVehicleGpsRoute(
  vehicle: Vehicle,
  originCity: string,
  destCity: string,
  originCoords: [number, number] | null,
  destCoords: [number, number] | null,
  source: GpsRouteHistoryEntry['source']
) {
  const o = originCity.trim();
  const d = destCity.trim();
  if (!o || !d || d.toLowerCase() === 'any corridor') return;
  const oc = originCoords ?? resolveHubCoords(o);
  const dc = destCoords ?? resolveHubCoords(d);
  if (!oc || !dc) return;
  if (!Array.isArray(vehicle.gpsRouteHistory)) {
    vehicle.gpsRouteHistory = [];
  }
  const now = new Date().toISOString();
  const existing = vehicle.gpsRouteHistory.find(
    (entry) =>
      entry.originCity.toLowerCase() === o.toLowerCase() &&
      entry.destCity.toLowerCase() === d.toLowerCase()
  );
  if (existing) {
    existing.tripsCount += 1;
    existing.lastSeenAt = now;
    existing.originLat = oc[0];
    existing.originLng = oc[1];
    existing.destLat = dc[0];
    existing.destLng = dc[1];
    existing.source = source;
  } else {
    vehicle.gpsRouteHistory.unshift({
      originCity: o,
      destCity: d,
      originLat: oc[0],
      originLng: oc[1],
      destLat: dc[0],
      destLng: dc[1],
      tripsCount: 1,
      lastSeenAt: now,
      source,
    });
    vehicle.gpsRouteHistory = vehicle.gpsRouteHistory.slice(0, 12);
  }
}

interface VehicleRouteProfileEntry {
  originCity: string;
  destCity: string;
  originLat: number;
  originLng: number;
  destLat: number;
  destLng: number;
  weight: number;
  source: 'GPS_PROVIDER_API' | 'GOOGLE_MAPS_HISTORY' | 'REGISTERED_ROUTE';
}

function getVehicleRouteProfiles(state: DatabaseState, vehicle: Vehicle): VehicleRouteProfileEntry[] {
  const map = new Map<string, VehicleRouteProfileEntry>();
  const addProfile = (
    originCity: string,
    destCity: string,
    oLat: number | undefined,
    oLng: number | undefined,
    dLat: number | undefined,
    dLng: number | undefined,
    weight: number,
    source: VehicleRouteProfileEntry['source']
  ) => {
    const o = originCity.trim();
    const d = destCity.trim();
    if (!o || !d || d.toLowerCase() === 'any corridor') return;
    const oc =
      typeof oLat === 'number' && typeof oLng === 'number' ? ([oLat, oLng] as [number, number]) : resolveHubCoords(o);
    const dc =
      typeof dLat === 'number' && typeof dLng === 'number' ? ([dLat, dLng] as [number, number]) : resolveHubCoords(d);
    if (!oc || !dc) return;
    const key = `${o.toLowerCase()}->${d.toLowerCase()}`;
    const prev = map.get(key);
    if (prev) {
      prev.weight += weight;
      if (source === 'GPS_PROVIDER_API') prev.source = 'GPS_PROVIDER_API';
    } else {
      map.set(key, {
        originCity: o,
        destCity: d,
        originLat: oc[0],
        originLng: oc[1],
        destLat: dc[0],
        destLng: dc[1],
        weight,
        source,
      });
    }
  };

  // 1. Stored GPS provider / Google Maps route history on the vehicle
  for (const h of vehicle.gpsRouteHistory ?? []) {
    addProfile(
      h.originCity,
      h.destCity,
      h.originLat,
      h.originLng,
      h.destLat,
      h.destLng,
      Math.max(1, h.tripsCount) * 3,
      h.source
    );
  }

  // 2. Actual trip GPS ping endpoints & load corridors for this vehicle
  for (const trip of state.trips) {
    if (trip.vehicleId !== vehicle.id) continue;
    const booking = state.bookings.find((b) => b.id === trip.bookingId);
    const load = booking ? state.loads.find((l) => l.id === booking.loadId) : undefined;
    if (!load) continue;
    const firstPing = trip.pings[0];
    const lastPing = trip.pings[trip.pings.length - 1];
    addProfile(
      load.originCity,
      load.destCity,
      firstPing?.lat,
      firstPing?.lng,
      trip.deliveredAt && lastPing ? lastPing.lat : undefined,
      trip.deliveredAt && lastPing ? lastPing.lng : undefined,
      3,
      'GPS_PROVIDER_API'
    );
  }

  // 3. Registered primary route on vehicle & owning company/preferences
  if (vehicle.availableCity && vehicle.preferredDest) {
    addProfile(
      vehicle.availableCity,
      vehicle.preferredDest,
      vehicle.currentLat,
      vehicle.currentLng,
      undefined,
      undefined,
      2,
      'REGISTERED_ROUTE'
    );
  }
  const comp = state.companies.find((c) => c.id === vehicle.ownerId);
  const pref = state.routePreferences.find((p) => p.companyId === vehicle.ownerId);
  const compOrigin = pref?.primaryOriginCity || comp?.primaryOriginCity;
  const compDest = pref?.primaryDestCity || comp?.primaryDestCity;
  if (compOrigin && compDest) {
    addProfile(compOrigin, compDest, undefined, undefined, undefined, undefined, 2, 'REGISTERED_ROUTE');
  }

  return Array.from(map.values()).sort((a, b) => b.weight - a.weight);
}

function matchVehicleToCorridor(
  state: DatabaseState,
  vehicle: Vehicle,
  originCity: string,
  originCoords: [number, number] | null,
  destCity: string,
  destCoords: [number, number] | null
): {
  matched: boolean;
  routeMatchType: 'EXACT_ROUTE' | 'RETURN_ROUTE' | 'GPS_ENDPOINT' | 'ORIGIN_ONLY';
  routeMatchScore: number;
  usualRoutes: string[];
  matchDetail: string;
} {
  const profiles = getVehicleRouteProfiles(state, vehicle);
  const usualRoutes = profiles.map((p) => `${p.originCity} → ${p.destCity}`).slice(0, 4);
  const oLower = originCity.trim().toLowerCase();
  const dLower = destCity.trim().toLowerCase();

  if (!dLower) {
    const originMatches =
      (vehicle.availableCity || '').toLowerCase() === oLower ||
      profiles.some((p) => p.originCity.toLowerCase() === oLower);
    return {
      matched: originMatches,
      routeMatchType: 'ORIGIN_ONLY',
      routeMatchScore: originMatches ? 75 : 50,
      usualRoutes,
      matchDetail: usualRoutes[0] ? `Usual route: ${usualRoutes[0]}` : `Hub: ${vehicle.availableCity || originCity}`,
    };
  }

  // 1. Exact city-pair match from GPS history or registered route
  const exact = profiles.find(
    (p) => p.originCity.toLowerCase() === oLower && p.destCity.toLowerCase() === dLower
  );
  if (exact) {
    return {
      matched: true,
      routeMatchType: 'EXACT_ROUTE',
      routeMatchScore: Math.min(99, 90 + Math.min(9, exact.weight)),
      usualRoutes,
      matchDetail:
        exact.source === 'GPS_PROVIDER_API'
          ? `GPS route history verified: ${exact.originCity} → ${exact.destCity}`
          : `Registered usual route: ${exact.originCity} → ${exact.destCity}`,
    };
  }

  // 2. GPS route endpoint proximity check (within 45 km of searched origin & destination endpoints)
  if (originCoords && destCoords) {
    const gpsEndpointExact = profiles.find(
      (p) =>
        haversineKm(p.originLat, p.originLng, originCoords[0], originCoords[1]) <= 45 &&
        haversineKm(p.destLat, p.destLng, destCoords[0], destCoords[1]) <= 45
    );
    if (gpsEndpointExact) {
      return {
        matched: true,
        routeMatchType: 'GPS_ENDPOINT',
        routeMatchScore: 89,
        usualRoutes,
        matchDetail: `GPS corridor endpoint match (${gpsEndpointExact.originCity} → ${gpsEndpointExact.destCity})`,
      };
    }
  }

  // 3. Return corridor match (truck runs Dest -> Origin and is looking for return load)
  const reverse = profiles.find(
    (p) =>
      (p.originCity.toLowerCase() === dLower && p.destCity.toLowerCase() === oLower) ||
      (originCoords &&
        destCoords &&
        haversineKm(p.originLat, p.originLng, destCoords[0], destCoords[1]) <= 45 &&
        haversineKm(p.destLat, p.destLng, originCoords[0], originCoords[1]) <= 45)
  );
  if (reverse) {
    return {
      matched: true,
      routeMatchType: 'RETURN_ROUTE',
      routeMatchScore: 82,
      usualRoutes,
      matchDetail: `Return corridor match (${reverse.originCity} → ${reverse.destCity})`,
    };
  }

  // 4. Origin hub only
  return {
    matched: false,
    routeMatchType: 'ORIGIN_ONLY',
    routeMatchScore: 45,
    usualRoutes,
    matchDetail: usualRoutes[0]
      ? `Usual corridor: ${usualRoutes[0]} (different destination)`
      : `Parked near ${vehicle.availableCity || originCity}`,
  };
}

type TruckBodyFamily =
  | 'OPEN'
  | 'CLOSED_CONTAINER'
  | 'DUMPER'
  | 'TRAILER'
  | 'TANKER'
  | 'REEFER'
  | 'LCV';

function inferTruckBodyFamily(label: string): TruckBodyFamily {
  const s = label.toLowerCase();
  if (s.includes('reefer') || s.includes('refrigerated') || s.includes('cold')) return 'REEFER';
  if (s.includes('dumper') || s.includes('hyva') || s.includes('tipper')) return 'DUMPER';
  if (s.includes('tanker') || s.includes('bulker') || s.includes('silo') || s.includes('bitumen')) return 'TANKER';
  if (
    s.includes('trailer') ||
    s.includes('flatbed') ||
    s.includes('low-bed') ||
    s.includes('high-bed') ||
    s.includes('puller') ||
    s.includes('odc')
  ) {
    return 'TRAILER';
  }
  if (
    s.includes('closed') ||
    s.includes('container') ||
    s.includes('sxl') ||
    s.includes('mxl') ||
    s.includes('high-cube') ||
    s.includes('box') ||
    s.includes('van')
  ) {
    return 'CLOSED_CONTAINER';
  }
  if (
    s.includes('pickup') ||
    s.includes('ace') ||
    s.includes('bolero') ||
    s.includes('dost') ||
    s.includes('407') ||
    s.includes('lcv') ||
    s.includes('mini')
  ) {
    return 'LCV';
  }
  return 'OPEN';
}

function bodyFamilyLabel(family: TruckBodyFamily): string {
  switch (family) {
    case 'CLOSED_CONTAINER':
      return 'Closed Body / Container';
    case 'DUMPER':
      return 'Dumper / Hyva / Tipper';
    case 'TRAILER':
      return 'Trailer / Flatbed';
    case 'TANKER':
      return 'Tanker / Bulker';
    case 'REEFER':
      return 'Reefer / Cold Chain';
    case 'LCV':
      return 'LCV / Mini Truck';
    default:
      return 'Open Body / Multi-Axle Dala';
  }
}

function inferMaterialPreferredFamilies(material: string): TruckBodyFamily[] {
  const m = material.toLowerCase();
  if (
    m.includes('sand') ||
    m.includes('ore') ||
    m.includes('coal') ||
    m.includes('stone') ||
    m.includes('aggregate') ||
    m.includes('gravel') ||
    m.includes('boulder') ||
    m.includes('flyash')
  ) {
    return ['DUMPER', 'OPEN', 'TANKER'];
  }
  if (
    m.includes('liquid') ||
    m.includes('oil') ||
    m.includes('chemical') ||
    m.includes('bitumen') ||
    m.includes('bulk cement') ||
    m.includes('milk')
  ) {
    return ['TANKER', 'CLOSED_CONTAINER'];
  }
  if (
    m.includes('dairy') ||
    m.includes('frozen') ||
    m.includes('cold') ||
    m.includes('ice') ||
    m.includes('perishable') ||
    m.includes('vaccine') ||
    m.includes('mango') ||
    m.includes('fruit')
  ) {
    return ['REEFER', 'CLOSED_CONTAINER'];
  }
  if (
    m.includes('fmcg') ||
    m.includes('electronics') ||
    m.includes('appliance') ||
    m.includes('pharma') ||
    m.includes('garment') ||
    m.includes('textile') ||
    m.includes('carton') ||
    m.includes('crate') ||
    m.includes('food') ||
    m.includes('parcel') ||
    m.includes('auto part')
  ) {
    return ['CLOSED_CONTAINER', 'OPEN', 'LCV'];
  }
  if (
    m.includes('machinery') ||
    m.includes('turbine') ||
    m.includes('transformer') ||
    m.includes('pipe') ||
    m.includes('girder') ||
    m.includes('marble') ||
    m.includes('granite')
  ) {
    return ['TRAILER', 'OPEN'];
  }
  return ['OPEN', 'TRAILER', 'CLOSED_CONTAINER'];
}

function matchesBodyFilter(targetLabel: string, filterQuery: string): boolean {
  const q = filterQuery.toLowerCase().trim();
  if (!q || q === 'all') return true;
  const tLower = targetLabel.toLowerCase();
  if (tLower.includes(q)) return true;
  const targetFamily = inferTruckBodyFamily(targetLabel);
  if (q === 'open' || q === 'open_body') return targetFamily === 'OPEN';
  if (q === 'closed' || q === 'container' || q === 'closed_container') {
    return targetFamily === 'CLOSED_CONTAINER';
  }
  if (q === 'dumper' || q === 'hyva' || q === 'tipper') return targetFamily === 'DUMPER';
  if (q === 'trailer' || q === 'flatbed') return targetFamily === 'TRAILER';
  if (q === 'tanker' || q === 'bulker') return targetFamily === 'TANKER';
  if (q === 'reefer' || q === 'cold') return targetFamily === 'REEFER';
  if (q === 'lcv' || q === 'mini') return targetFamily === 'LCV';
  return targetFamily === inferTruckBodyFamily(q);
}

interface ActiveVehicleEngagement {
  bookingId: string;
  bookingCode: string;
  loadId: string;
  loadCode?: string;
  route: string;
  engagedAt: string;
}

function getEngagedVehicleMap(state: DatabaseState): Map<string, ActiveVehicleEngagement> {
  const map = new Map<string, ActiveVehicleEngagement>();
  for (const bk of state.bookings) {
    if (!bk.advancePaid || !bk.vehicleId || bk.preLoadingCancelledAt) continue;
    const ld = state.loads.find((l) => l.id === bk.loadId);
    const tr = state.trips.find((t) => t.bookingId === bk.id);
    if (ld && (ld.status === 'DELIVERED' || ld.status === 'CANCELLED')) continue;
    if (tr?.deliveredAt) continue;
    map.set(bk.vehicleId, {
      bookingId: bk.id,
      bookingCode: bk.code,
      loadId: bk.loadId,
      loadCode: ld?.code,
      route: ld ? `${ld.originCity} → ${ld.destCity}` : 'Active Booking',
      engagedAt: bk.createdAt,
    });
  }
  for (const v of state.vehicles) {
    if (v.engagedBookingId && !map.has(v.id)) {
      map.set(v.id, {
        bookingId: v.engagedBookingId,
        bookingCode: v.engagedBookingCode || v.engagedBookingId,
        loadId: v.engagedLoadId || '',
        loadCode: v.engagedLoadCode,
        route: v.engagedRoute || 'Engaged Load',
        engagedAt: v.engagedAt || v.createdAt,
      });
    }
  }
  return map;
}

function clearVehicleEngagement(vehicle: Vehicle) {
  vehicle.engagedBookingId = undefined;
  vehicle.engagedBookingCode = undefined;
  vehicle.engagedLoadId = undefined;
  vehicle.engagedLoadCode = undefined;
  vehicle.engagedRoute = undefined;
  vehicle.engagedAt = undefined;
}

function markVehicleEngaged(vehicle: Vehicle, booking: Booking, load?: Load) {
  vehicle.isAvailable = false;
  vehicle.engagedBookingId = booking.id;
  vehicle.engagedBookingCode = booking.code;
  vehicle.engagedLoadId = booking.loadId;
  vehicle.engagedLoadCode = load?.code;
  vehicle.engagedRoute = load ? `${load.originCity} → ${load.destCity}` : vehicle.engagedRoute;
  vehicle.engagedAt = vehicle.engagedAt ?? new Date().toISOString();
}

function recordConsignorSearchIntent(
  consignorId: string,
  originCityRaw: string,
  destCityRaw?: string,
  vehicleTypeRaw?: string,
  minCapacityMt?: number
) {
  const originCity = originCityRaw.trim();
  if (!originCity) return;
  const destCity = destCityRaw?.trim() || undefined;
  const vehicleType =
    vehicleTypeRaw && vehicleTypeRaw !== 'all' ? vehicleTypeRaw.trim() : undefined;
  const cap = minCapacityMt && minCapacityMt > 0 ? minCapacityMt : undefined;

  const snap = db.read();
  const threeMinsAgo = Date.now() - 3 * 60 * 1000;
  const recentDup = (snap.searchIntents ?? []).some(
    (s) =>
      s.consignorId === consignorId &&
      s.originCity.toLowerCase() === originCity.toLowerCase() &&
      (s.destCity || '').toLowerCase() === (destCity || '').toLowerCase() &&
      (s.vehicleType || '').toLowerCase() === (vehicleType || '').toLowerCase() &&
      new Date(s.createdAt).getTime() >= threeMinsAgo
  );
  if (recentDup) return;

  db.transaction((state) => {
    const comp = state.companies.find((c) => c.id === consignorId);
    const intent: ConsignorSearchIntent = {
      id: `si-${crypto.randomUUID().slice(0, 8)}`,
      consignorId,
      consignorName: comp?.name || 'Verified Consignor',
      originCity,
      destCity,
      vehicleType,
      minCapacityMt: cap,
      createdAt: new Date().toISOString(),
    };
    if (!Array.isArray(state.searchIntents)) state.searchIntents = [];
    state.searchIntents.unshift(intent);
    if (state.searchIntents.length > 120) {
      state.searchIntents.length = 120;
    }
  });
}

const VALID_OPERATIONAL_STATUSES: VehicleOperationalStatus[] = [
  'AVAILABLE',
  'UNLOADING',
  'UNDER_REPAIR',
  'MAINTENANCE',
  'IN_TRANSIT',
];

function extractWheelsLabel(category: string, capacityMt: number): string {
  const match = category.match(/\b(6|10|12|14|16|18|22)[-\s]*wheeler\b/i);
  if (match) return `${match[1]}-Wheeler`;
  const low = category.toLowerCase();
  if (low.includes('low-bed') || capacityMt >= 48) return '22-Wheeler';
  if (low.includes('trailer') || low.includes('puller') || capacityMt >= 38) return '18-Wheeler';
  if (capacityMt >= 33) return '16-Wheeler';
  if (capacityMt >= 28) return '14-Wheeler';
  if (capacityMt >= 22 || low.includes('multi-axle')) return '12-Wheeler';
  if (capacityMt >= 16 || low.includes('taurus') || low.includes('mxl')) return '10-Wheeler';
  return '6-Wheeler';
}

function effectiveOperationalStatus(
  v: Vehicle,
  engagedMap?: Map<string, { bookingId: string; bookingCode: string; loadId: string; loadCode?: string; route?: string }>
): VehicleOperationalStatus {
  if (v.engagedBookingId || engagedMap?.has(v.id)) return 'IN_TRANSIT';
  if (v.operationalStatus && VALID_OPERATIONAL_STATUSES.includes(v.operationalStatus)) {
    return v.operationalStatus;
  }
  return v.isAvailable === false ? 'MAINTENANCE' : 'AVAILABLE';
}

function partnerBidThreadKey(vehicleId: string, requesterCompanyId: string, loadId?: string): string {
  return `${vehicleId}::${requesterCompanyId}::${loadId || 'DIRECT'}`;
}

function recommendTrucksForLoad(
  state: DatabaseState,
  load: Load,
  viewerCompanyId: string,
  viewerRole: string,
  limit = 4
) {
  const originCoords = resolveHubCoords(load.originCity);
  const destCoords = resolveHubCoords(load.destCity);
  const requiredFamily = inferTruckBodyFamily(load.vehicleType);
  const requiredWheels = extractWheelsLabel(load.vehicleType, load.weightMt);
  const materialFamilies = inferMaterialPreferredFamilies(load.material);
  const engagedMap = getEngagedVehicleMap(state);
  const heldMap = getHeldVehicleMap(state);

  const approvedVehicles = state.vehicles.filter((v) => {
    if (v.kyc !== 'APPROVED' || v.isAvailable === false || engagedMap.has(v.id)) return false;
    if (effectiveOperationalStatus(v, engagedMap) !== 'AVAILABLE') return false;
    const held = heldMap.get(v.id);
    if (held && held.loadId !== load.id) return false;
    return true;
  });

  const partnerBids = state.partnerTruckBids ?? [];

  const scored = approvedVehicles.map((v) => {
    const company = state.companies.find((c) => c.id === v.ownerId);
    const vFamily = inferTruckBodyFamily(v.category);
    const wheelsLabel = extractWheelsLabel(v.category, v.capacityMt);
    const bodyTypeLabel = bodyFamilyLabel(vFamily);
    const bodyTypeMatched =
      vFamily === requiredFamily ||
      v.category.toLowerCase() === load.vehicleType.toLowerCase() ||
      load.vehicleType.toLowerCase().includes(v.category.toLowerCase().split(' ')[0]);
    const capacityFit = v.capacityMt >= load.weightMt;
    const materialFit = materialFamilies.includes(vFamily);
    const wheelsMatched = wheelsLabel === requiredWheels;
    const isOwnFleet = v.ownerId === viewerCompanyId;

    const corridorMatch = matchVehicleToCorridor(
      state,
      v,
      load.originCity,
      originCoords,
      load.destCity,
      destCoords
    );
    const distKm =
      originCoords && typeof v.currentLat === 'number' && typeof v.currentLng === 'number'
        ? haversineKm(originCoords[0], originCoords[1], v.currentLat, v.currentLng)
        : undefined;

    let fitScore = 25;
    const fitReasons: string[] = [];

    if (bodyTypeMatched) {
      fitScore += 28;
      fitReasons.push(`${bodyTypeLabel} matches ${load.vehicleType}`);
    } else {
      fitScore -= 12;
    }

    if (wheelsMatched) {
      fitScore += 8;
      fitReasons.push(`${wheelsLabel} axle spec`);
    }

    if (capacityFit) {
      fitScore += v.capacityMt <= load.weightMt * 1.6 ? 18 : 12;
      fitReasons.push(`${v.capacityMt} MT passing ≥ ${load.weightMt} MT load`);
    } else {
      fitScore -= 20;
    }

    if (materialFit) {
      fitScore += 8;
      fitReasons.push(`Suited for ${load.material}`);
    }

    if (corridorMatch.matched) {
      fitScore += corridorMatch.routeMatchType === 'RETURN_ROUTE' ? 18 : 30;
      fitReasons.push(corridorMatch.matchDetail);
    }

    if (typeof distKm === 'number') {
      if (distKm <= 15) {
        fitScore += 12;
        fitReasons.push(`${distKm.toFixed(1)} km from ${load.originCity}`);
      } else if (distKm <= 50) {
        fitScore += 8;
        fitReasons.push(`${distKm.toFixed(1)} km from ${load.originCity}`);
      }
    }

    if (isOwnFleet) {
      fitScore += 10;
      fitReasons.unshift('Your verified fleet');
    }

    const canSeeContacts = viewerRole === 'ADMIN' || isOwnFleet;
    const driver = v.driverId ? state.drivers.find((d) => d.id === v.driverId) : undefined;

    const relevantPartnerBids =
      viewerRole === 'TRANSPORTER' && !isOwnFleet
        ? partnerBids
            .filter(
              (pb) =>
                pb.vehicleId === v.id &&
                (pb.requesterCompanyId === viewerCompanyId || pb.ownerCompanyId === viewerCompanyId) &&
                (!pb.loadId || pb.loadId === load.id)
            )
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        : [];
    const latestPartnerBid =
      relevantPartnerBids.find((pb) => pb.status === 'PENDING' || pb.status === 'COUNTERED') ??
      relevantPartnerBids[0];

    return {
      id: v.id,
      regNo: v.regNo,
      category: v.category,
      capacityMt: v.capacityMt,
      ownerId: v.ownerId,
      ownerName: v.ownerName,
      isOwnFleet,
      availableCity: v.availableCity ?? 'Origin Hub',
      preferredDest: v.preferredDest ?? 'Any Corridor',
      currentLocationLabel: v.currentLocationLabel ?? (v.availableCity ? `${v.availableCity} Hub` : undefined),
      distanceFromSourceKm: distKm,
      routeMatched: corridorMatch.matched,
      routeMatchType: corridorMatch.routeMatchType,
      usualRoutes: corridorMatch.usualRoutes,
      bodyTypeMatched,
      capacityFit,
      materialFit,
      fitScore: Math.min(99, Math.max(10, fitScore)),
      fitReasons: fitReasons.slice(0, 3),
      kyc: v.kyc,
      indicativeRatePaise: v.indicativeRatePaise ?? 5000000,
      ownerRating: company?.rating ?? 4.7,
      ownerPhone: canSeeContacts ? v.ownerPhone : undefined,
      driverName: driver?.name ?? v.driverName,
      driverPhone: canSeeContacts ? (driver?.phone ?? v.driverPhone) : undefined,
      contactsLocked: !canSeeContacts,
      operationalStatus: effectiveOperationalStatus(v, engagedMap),
      operationalStatusNote: v.operationalStatusNote,
      wheelsLabel,
      bodyTypeLabel,
      existingPartnerBidId: latestPartnerBid?.id,
      existingPartnerBidAmountPaise: latestPartnerBid?.amountPaise,
      existingPartnerBidStatus: latestPartnerBid?.status,
      existingPartnerProposedByRole: latestPartnerBid?.proposedByRole,
    };
  });

  const qualifying = scored
    .filter((t) => t.bodyTypeMatched || t.capacityFit || t.routeMatched || t.isOwnFleet)
    .sort((a, b) => {
      if (a.bodyTypeMatched !== b.bodyTypeMatched) return a.bodyTypeMatched ? -1 : 1;
      if (a.capacityFit !== b.capacityFit) return a.capacityFit ? -1 : 1;
      if (a.routeMatched !== b.routeMatched) return a.routeMatched ? -1 : 1;
      if (b.fitScore !== a.fitScore) return b.fitScore - a.fitScore;
      return (a.distanceFromSourceKm ?? 9999) - (b.distanceFromSourceKm ?? 9999);
    });

  if (viewerRole === 'TRANSPORTER') {
    const ownSlice = qualifying.filter((t) => t.isOwnFleet).slice(0, limit);
    const partnerSlice = qualifying.filter((t) => !t.isOwnFleet).slice(0, limit);
    const merged = [...ownSlice, ...partnerSlice];
    merged.sort((a, b) => {
      if (a.bodyTypeMatched !== b.bodyTypeMatched) return a.bodyTypeMatched ? -1 : 1;
      if (a.capacityFit !== b.capacityFit) return a.capacityFit ? -1 : 1;
      if (a.routeMatched !== b.routeMatched) return a.routeMatched ? -1 : 1;
      if (b.fitScore !== a.fitScore) return b.fitScore - a.fitScore;
      return (a.distanceFromSourceKm ?? 9999) - (b.distanceFromSourceKm ?? 9999);
    });
    return merged;
  }

  return qualifying.slice(0, limit);
}


function citiesMatchForAlert(cityA: string, cityB: string): boolean {
  const a = cityA.trim().toLowerCase();
  const b = cityB.trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  const coordsA = resolveHubCoords(a);
  const coordsB = resolveHubCoords(b);
  if (coordsA && coordsB) {
    return haversineKm(coordsA[0], coordsA[1], coordsB[0], coordsB[1]) <= 35;
  }
  return false;
}

function buildDefaultRoutePref(state: DatabaseState, companyId: string): RoutePreference {
  const comp = state.companies.find((c) => c.id === companyId);
  const defaultOrigin = comp?.primaryOriginCity || comp?.city || '';
  const defaultDest = comp?.primaryDestCity || '';
  const savedRoutes: SavedFrequentRoute[] =
    defaultOrigin && defaultDest
      ? [
          {
            id: `sroute-${companyId}-primary`,
            originCity: defaultOrigin,
            destCity: defaultDest,
            alertsEnabled: true,
            pushEnabled: false,
            includeReturnRoute: true,
            vehicleTypes: [],
            createdAt: new Date().toISOString(),
          },
        ]
      : [];
  return {
    companyId,
    primaryOriginCity: defaultOrigin || undefined,
    primaryDestCity: defaultDest || undefined,
    originCities: defaultOrigin ? [defaultOrigin] : [],
    destCities: defaultDest ? [defaultDest] : [],
    vehicleTypes: [],
    browserPushEnabled: false,
    inAppAlertsEnabled: true,
    fleetAvailabilityAlertsEnabled: true,
    fleetAvailabilityPushEnabled: true,
    savedRoutes,
    updatedAt: new Date().toISOString(),
  };
}

function ensureRoutePrefForCompany(state: DatabaseState, companyId: string): RoutePreference {
  let pref = state.routePreferences.find((p) => p.companyId === companyId);
  if (!pref) {
    pref = buildDefaultRoutePref(state, companyId);
    state.routePreferences.push(pref);
    return pref;
  }
  if (!Array.isArray(pref.savedRoutes)) {
    const comp = state.companies.find((c) => c.id === companyId);
    const fallbackO = pref.primaryOriginCity || comp?.primaryOriginCity || pref.originCities[0];
    const fallbackD = pref.primaryDestCity || comp?.primaryDestCity || pref.destCities[0];
    pref.savedRoutes =
      fallbackO && fallbackD
        ? [
            {
              id: `sroute-${companyId}-primary`,
              originCity: fallbackO,
              destCity: fallbackD,
              alertsEnabled: true,
              pushEnabled: Boolean(pref.browserPushEnabled),
              includeReturnRoute: true,
              vehicleTypes: [],
              createdAt: pref.updatedAt || new Date().toISOString(),
            },
          ]
        : [];
  }
  if (typeof pref.inAppAlertsEnabled !== 'boolean') {
    pref.inAppAlertsEnabled = true;
  }
  if (typeof pref.fleetAvailabilityAlertsEnabled !== 'boolean') {
    pref.fleetAvailabilityAlertsEnabled = true;
  }
  if (typeof pref.fleetAvailabilityPushEnabled !== 'boolean') {
    pref.fleetAvailabilityPushEnabled = true;
  }
  return pref;
}

function evaluateVehicleAvailabilityMatchForLoad(
  vehicle: Vehicle,
  load: Load,
  engagedMap: Map<string, ActiveVehicleEngagement>,
  heldMap: Map<string, HeldVehicleInfo>,
  loadOriginCoords: [number, number] | null
): MatchedFleetVehicleSummary | null {
  if (vehicle.kyc !== 'APPROVED') return null;
  if (!vehicle.isAvailable) return null;
  if (effectiveOperationalStatus(vehicle, engagedMap) !== 'AVAILABLE') return null;
  if (engagedMap.has(vehicle.id)) return null;

  const held = heldMap.get(vehicle.id);
  if (held && held.loadId !== load.id) return null;

  if (vehicle.availableFrom && load.loadingAt) {
    const availMs = new Date(vehicle.availableFrom).getTime();
    const loadMs = new Date(load.loadingAt).getTime();
    if (Number.isFinite(availMs) && Number.isFinite(loadMs) && availMs > loadMs + 12 * 3600_000) {
      return null;
    }
  }

  if (vehicle.capacityMt < load.weightMt) return null;

  const requiredFamily = inferTruckBodyFamily(load.vehicleType);
  const vehicleFamily = inferTruckBodyFamily(vehicle.category);
  const bodyCompatible =
    vehicleFamily === requiredFamily ||
    matchesBodyFilter(vehicle.category, load.vehicleType) ||
    matchesBodyFilter(load.vehicleType, vehicle.category) ||
    vehicle.category.toLowerCase() === load.vehicleType.toLowerCase();
  if (!bodyCompatible) return null;

  const regSource = (vehicle.availableCity || '').trim();
  const hasGps = typeof vehicle.currentLat === 'number' && typeof vehicle.currentLng === 'number';
  const gpsDistKm =
    loadOriginCoords && hasGps
      ? haversineKm(loadOriginCoords[0], loadOriginCoords[1], vehicle.currentLat!, vehicle.currentLng!)
      : null;

  let sourceMatched = false;
  let distanceFromOriginKm: number | null = null;

  if (regSource) {
    if (citiesMatchForAlert(regSource, load.originCity)) {
      sourceMatched = true;
      const sourceCoords = resolveHubCoords(regSource);
      if (loadOriginCoords && sourceCoords) {
        distanceFromOriginKm = Number(
          haversineKm(loadOriginCoords[0], loadOriginCoords[1], sourceCoords[0], sourceCoords[1]).toFixed(1)
        );
      } else {
        distanceFromOriginKm = 0;
      }
    } else if (!resolveHubCoords(regSource) && gpsDistKm !== null && gpsDistKm <= 50) {
      sourceMatched = true;
      distanceFromOriginKm = Number(gpsDistKm.toFixed(1));
    }
  } else {
    const fallbackLabel = (vehicle.currentLocationLabel || '').trim();
    if (fallbackLabel && citiesMatchForAlert(fallbackLabel, load.originCity)) {
      sourceMatched = true;
      distanceFromOriginKm = gpsDistKm !== null ? Number(gpsDistKm.toFixed(1)) : 0;
    } else if (gpsDistKm !== null && gpsDistKm <= 50) {
      sourceMatched = true;
      distanceFromOriginKm = Number(gpsDistKm.toFixed(1));
    }
  }

  if (!sourceMatched) return null;

  const prefDest = (vehicle.preferredDest || '').trim();
  const hasExplicitDest =
    Boolean(prefDest) && !['any', 'any corridor', 'all'].includes(prefDest.toLowerCase());
  const destMatch = hasExplicitDest ? citiesMatchForAlert(prefDest, load.destCity) : false;

  if (hasExplicitDest && !destMatch) return null;

  return {
    id: vehicle.id,
    regNo: vehicle.regNo,
    category: vehicle.category,
    capacityMt: vehicle.capacityMt,
    registeredSourceCity: regSource || vehicle.currentLocationLabel || load.originCity,
    preferredDest: hasExplicitDest ? prefDest : undefined,
    distanceFromOriginKm,
    bodyCompatible,
    destMatch,
  };
}

function findAvailableFleetMatchesForLoad(
  state: DatabaseState,
  load: Load,
  companyId: string
): MatchedFleetVehicleSummary[] {
  const engagedMap = getEngagedVehicleMap(state);
  const heldMap = getHeldVehicleMap(state);
  const loadOriginCoords = resolveHubCoords(load.originCity);

  const matched: MatchedFleetVehicleSummary[] = [];
  for (const v of state.vehicles) {
    if (v.ownerId !== companyId) continue;
    const m = evaluateVehicleAvailabilityMatchForLoad(v, load, engagedMap, heldMap, loadOriginCoords);
    if (m) matched.push(m);
  }

  matched.sort((a, b) => {
    if (a.destMatch !== b.destMatch) return a.destMatch ? -1 : 1;
    const distA = a.distanceFromOriginKm ?? 9999;
    const distB = b.distanceFromOriginKm ?? 9999;
    if (distA !== distB) return distA - distB;
    return (a.capacityMt - load.weightMt) - (b.capacityMt - load.weightMt);
  });

  return matched;
}

function notifyMatchingTransporters(
  state: DatabaseState,
  load: Load
): Array<{
  notification: NotificationItem;
  companyId: string;
  reasons: string[];
  matchSource: 'FLEET_AVAILABILITY' | 'SAVED_ROUTE' | 'BOTH';
  matchedRouteId?: string;
  matchedRouteLabel?: string;
  matchedVehicles: MatchedFleetVehicleSummary[];
  registeredSourceCity?: string;
  pushEnabled: boolean;
}> {
  const transporterCompanyIds = Array.from(
    new Set(state.users.filter((u) => u.role === 'TRANSPORTER').map((u) => u.companyId))
  );
  const matches: Array<{
    notification: NotificationItem;
    companyId: string;
    reasons: string[];
    matchSource: 'FLEET_AVAILABILITY' | 'SAVED_ROUTE' | 'BOTH';
    matchedRouteId?: string;
    matchedRouteLabel?: string;
    matchedVehicles: MatchedFleetVehicleSummary[];
    registeredSourceCity?: string;
    pushEnabled: boolean;
  }> = [];
  const loadOriginCoords = resolveHubCoords(load.originCity);
  const loadDestCoords = resolveHubCoords(load.destCity);

  for (const companyId of transporterCompanyIds) {
    const comp = state.companies.find((c) => c.id === companyId);
    const pref = state.routePreferences.find((p) => p.companyId === companyId);
    const fleet = state.vehicles.filter((v) => v.ownerId === companyId && v.kyc === 'APPROVED');
    const routeReasons: string[] = [];
    let matchedRouteId: string | undefined;
    let matchedRouteLabel: string | undefined;
    let routePushEnabled = Boolean(pref?.browserPushEnabled);
    let corridorHandledBySavedRoute = false;

    const savedRoutes = pref?.savedRoutes ?? [];
    for (const sr of savedRoutes) {
      const forwardMatch =
        citiesMatchForAlert(load.originCity, sr.originCity) &&
        citiesMatchForAlert(load.destCity, sr.destCity);
      const returnMatch =
        Boolean(sr.includeReturnRoute) &&
        citiesMatchForAlert(load.originCity, sr.destCity) &&
        citiesMatchForAlert(load.destCity, sr.originCity);

      if (!forwardMatch && !returnMatch) continue;

      corridorHandledBySavedRoute = true;

      if (!sr.alertsEnabled) {
        continue;
      }

      if (sr.vehicleTypes && sr.vehicleTypes.length > 0) {
        const bodyOk = sr.vehicleTypes.some((vt) => matchesBodyFilter(load.vehicleType, vt));
        if (!bodyOk) continue;
      }
      if (typeof sr.minWeightMt === 'number' && sr.minWeightMt > 0 && load.weightMt < sr.minWeightMt) {
        continue;
      }

      matchedRouteId = sr.id;
      matchedRouteLabel = sr.label || `${sr.originCity} → ${sr.destCity}`;
      routePushEnabled = Boolean(sr.pushEnabled);
      routeReasons.push(
        forwardMatch
          ? `Saved frequent route alert (${sr.originCity} → ${sr.destCity})`
          : `Return load on saved frequent route (${sr.originCity} → ${sr.destCity})`
      );
      break;
    }

    const primaryOrigin = (pref?.primaryOriginCity || comp?.primaryOriginCity || pref?.originCities[0] || '').trim();
    const primaryDest = (pref?.primaryDestCity || comp?.primaryDestCity || pref?.destCities[0] || '').trim();

    if (routeReasons.length === 0 && !corridorHandledBySavedRoute && primaryOrigin && primaryDest) {
      if (
        citiesMatchForAlert(load.originCity, primaryOrigin) &&
        citiesMatchForAlert(load.destCity, primaryDest)
      ) {
        routeReasons.push(`Exact main route match (${primaryOrigin} → ${primaryDest})`);
      } else if (
        citiesMatchForAlert(load.originCity, primaryDest) &&
        citiesMatchForAlert(load.destCity, primaryOrigin)
      ) {
        routeReasons.push(`Return load for main route (${primaryOrigin} → ${primaryDest})`);
      }
    }

    // Check vehicle-level GPS route history & proximity (<= 50 km from loading point)
    if (routeReasons.length === 0 && !corridorHandledBySavedRoute && fleet.length > 0) {
      for (const v of fleet) {
        const corridorMatch = matchVehicleToCorridor(
          state,
          v,
          load.originCity,
          loadOriginCoords,
          load.destCity,
          loadDestCoords
        );
        if (!corridorMatch.matched) continue;
        const distKm =
          loadOriginCoords && typeof v.currentLat === 'number' && typeof v.currentLng === 'number'
            ? haversineKm(loadOriginCoords[0], loadOriginCoords[1], v.currentLat, v.currentLng)
            : null;
        if (distKm === null || distKm <= 50) {
          routeReasons.push(
            distKm !== null
              ? `${v.regNo} (${distKm.toFixed(1)} km away) · ${corridorMatch.matchDetail}`
              : `${v.regNo} · ${corridorMatch.matchDetail}`
          );
          break;
        }
      }
    }

    if (routeReasons.length === 0 && !corridorHandledBySavedRoute && pref) {
      const originHit = pref.originCities.some((c) => citiesMatchForAlert(c, load.originCity));
      const destHit = pref.destCities.some((c) => citiesMatchForAlert(c, load.destCity));
      if (originHit && destHit) {
        routeReasons.push(`Matches saved route preference (${load.originCity} → ${load.destCity})`);
      }
    }

    const fleetAlertsEnabled = pref?.fleetAvailabilityAlertsEnabled !== false;
    const matchedVehicles = fleetAlertsEnabled
      ? findAvailableFleetMatchesForLoad(state, load, companyId)
      : [];

    const reasons: string[] = [];
    if (matchedVehicles.length > 0) {
      const topTruck = matchedVehicles[0];
      const extraText = matchedVehicles.length > 1 ? ` (+${matchedVehicles.length - 1} more available)` : '';
      const destText = topTruck.destMatch ? ` · prefers ${load.destCity}` : '';
      reasons.push(
        `Fleet available at ${topTruck.registeredSourceCity}: ${topTruck.regNo} (${topTruck.capacityMt} MT ${topTruck.category})${extraText}${destText}`
      );
    }
    reasons.push(...routeReasons);

    if (reasons.length > 0) {
      const matchSource: 'FLEET_AVAILABILITY' | 'SAVED_ROUTE' | 'BOTH' =
        matchedVehicles.length > 0 && routeReasons.length > 0
          ? 'BOTH'
          : matchedVehicles.length > 0
          ? 'FLEET_AVAILABILITY'
          : 'SAVED_ROUTE';

      const fleetPushEnabled =
        matchedVehicles.length > 0 && (pref ? pref.fleetAvailabilityPushEnabled !== false : true);
      const pushEnabled = fleetPushEnabled || routePushEnabled;
      const topTruck = matchedVehicles[0];

      const notification = pushNotification(state, {
        role: 'TRANSPORTER',
        companyId,
        title:
          topTruck
            ? `Fleet Match ${load.code}: ${load.originCity} → ${load.destCity}`
            : `Matched Load ${load.code}: ${load.originCity} → ${load.destCity}`,
        body: topTruck
          ? `${topTruck.regNo} available at ${topTruck.registeredSourceCity} · ${load.material} (${load.weightMt} MT · ₹${Math.round(load.budgetPaise / 100).toLocaleString('en-IN')})`
          : `${load.material} (${load.weightMt} MT · ₹${Math.round(load.budgetPaise / 100).toLocaleString('en-IN')}) — ${reasons[0]}`,
        category: 'MATCH',
        targetUrl: `/loads/${load.id}/negotiate`,
      });
      matches.push({
        notification,
        companyId,
        reasons,
        matchSource,
        matchedRouteId,
        matchedRouteLabel,
        matchedVehicles,
        registeredSourceCity: topTruck?.registeredSourceCity,
        pushEnabled,
      });
    }
  }

  return matches;
}

function sanitizeDriver(d: Driver) {
  const { dlNumberNormalized: _omit, ...rest } = d;
  return rest;
}

function getBookingLockState(booking: Booking): { unlocked: boolean; reason?: string } {
  const paidOk = Boolean(booking.advancePaid);
  const advPct = bookingAdvancePercent(booking);
  if (paidOk) {
    return { unlocked: true };
  }
  return {
    unlocked: false,
    reason: `Driver & Fleet Owner mobile numbers remain protected until the ${advPct}% escrow advance payment is completed.`,
  };
}

function resolveBookingOwnerContact(state: DatabaseState, booking: Booking, vehicle?: Vehicle) {
  const compId = booking.transporterCompanyId ?? vehicle?.ownerId;
  const ownerUser =
    (booking.transporterUserId
      ? state.users.find((u) => u.id === booking.transporterUserId)
      : undefined) ??
    (compId ? state.users.find((u) => u.companyId === compId && u.role === 'TRANSPORTER') : undefined);
  const compVeh =
    vehicle ?? (compId ? state.vehicles.find((v) => v.ownerId === compId) : undefined);

  return {
    ownerContactName:
      booking.ownerContactName ??
      vehicle?.ownerContactName ??
      compVeh?.ownerContactName ??
      ownerUser?.name ??
      'Fleet Owner',
    ownerPhone:
      booking.ownerPhone ??
      vehicle?.ownerPhone ??
      compVeh?.ownerPhone ??
      ownerUser?.phone ??
      '+919821144556',
  };
}

function sanitizeVehicleForViewer(
  vehicle: Vehicle | undefined,
  viewerRole: Role,
  viewerCompanyId: string,
  contactsUnlocked: boolean
): Vehicle | undefined {
  if (!vehicle) return undefined;
  const canViewPhones =
    viewerRole === 'ADMIN' ||
    (viewerRole === 'TRANSPORTER' && vehicle.ownerId === viewerCompanyId) ||
    contactsUnlocked;

  if (canViewPhones) {
    return vehicle;
  }
  return {
    ...vehicle,
    ownerPhone: undefined,
    driverPhone: undefined,
  };
}

function sanitizeBookingForViewer(
  state: DatabaseState,
  booking: Booking,
  vehicle: Vehicle | undefined,
  viewerRole: Role,
  viewerCompanyId: string
): Booking & {
  consignorName?: string;
  consignorPhone?: string;
  consigneeName?: string;
  consigneePhone?: string;
  factoryName?: string;
  originAddress?: string;
  destAddress?: string;
} {
  const lockState = getBookingLockState(booking);
  const { ownerContactName, ownerPhone } = resolveBookingOwnerContact(state, booking, vehicle);
  const driverRecord = booking.driverId
    ? state.drivers.find((d) => d.id === booking.driverId)
    : undefined;
  const resolvedDriverPhone = booking.driverPhone ?? driverRecord?.phone ?? vehicle?.driverPhone;
  const resolvedDriverName = booking.driverName ?? driverRecord?.name ?? vehicle?.driverName;

  const load = state.loads.find((l) => l.id === booking.loadId);
  const consignorUser = load
    ? state.users.find((u) => u.companyId === load.consignorId && u.role === 'CONSIGNOR')
    : undefined;
  const consignorPayout = load
    ? state.payoutAccounts.find((pa) => pa.companyId === load.consignorId)
    : undefined;
  const resolvedConsignorPhone = consignorPayout?.mobileNumber ?? consignorUser?.phone;

  const isOwningTransporter =
    viewerRole === 'TRANSPORTER' &&
    (booking.transporterCompanyId
      ? booking.transporterCompanyId === viewerCompanyId
      : vehicle?.ownerId === viewerCompanyId);

  const canRevealNumbers = lockState.unlocked || viewerRole === 'ADMIN' || isOwningTransporter;
  const canManageDriverPass = viewerRole === 'ADMIN' || isOwningTransporter;

  if (canRevealNumbers) {
    return {
      ...booking,
      driverName: resolvedDriverName,
      driverPhone: resolvedDriverPhone,
      ownerContactName,
      ownerPhone,
      driverPassPath: canManageDriverPass ? booking.driverPassPath : undefined,
      contactsUnlocked: lockState.unlocked,
      contactsLockReason: lockState.reason,
      consignorName: load?.consignorName,
      consignorPhone: resolvedConsignorPhone,
      consigneeName: load?.consigneeName,
      consigneePhone: load?.consigneePhone,
      factoryName: load?.factoryName,
      originAddress: load?.originAddress,
      destAddress: load?.destAddress,
    };
  }

  return {
    ...booking,
    driverName: resolvedDriverName,
    driverPhone: undefined,
    ownerContactName,
    ownerPhone: undefined,
    driverPassPath: undefined,
    contactsUnlocked: false,
    contactsLockReason: lockState.reason,
    consignorName: load?.consignorName,
    consignorPhone: resolvedConsignorPhone,
    consigneeName: load?.consigneeName,
    consigneePhone: undefined,
    factoryName: load?.factoryName,
    originAddress: load?.originAddress,
    destAddress: load?.destAddress,
  };
}

function formatRupeesShort(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
}

function computeCommissionBreakdown(
  config: PlatformSettlementConfig,
  booking: Booking
): { commissionPaise: number; netAdvancePayablePaise: number; ruleLabel: string } {
  const rawCommission =
    config.commissionMode === 'FLAT'
      ? Math.max(0, Math.round(config.commissionFlatPaise))
      : Math.round(
          ((config.commissionApplyBase === 'ADVANCE_AMOUNT'
            ? booking.advancePaise
            : booking.agreedPaise) *
            Math.max(0, config.commissionPercent)) /
            100
        );
  const commissionPaise = Math.min(rawCommission, Math.max(0, booking.advancePaise));
  const netAdvancePayablePaise = Math.max(0, booking.advancePaise - commissionPaise);
  const ruleLabel =
    config.commissionMode === 'FLAT'
      ? `Flat ${formatRupeesShort(config.commissionFlatPaise)}`
      : `${config.commissionPercent}% of ${
          config.commissionApplyBase === 'ADVANCE_AMOUNT' ? 'Advance' : 'Agreed Freight'
        }`;
  return { commissionPaise, netAdvancePayablePaise, ruleLabel };
}

function createDriverPassToken(bookingId: string, tripId: string, driverPhone?: string): string {
  const payload = Buffer.from(
    JSON.stringify({ b: bookingId, t: tripId, p: driverPhone || '' }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getWebhookSecret()).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function verifyDriverPassToken(
  token: string,
  state: DatabaseState
): { booking: Booking; trip: Trip; load?: Load; vehicle?: Vehicle } | null {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigHex] = parts;
  if (!payloadB64 || !sigHex || !/^[a-f0-9]{64}$/i.test(sigHex)) return null;
  const expectedSig = crypto
    .createHmac('sha256', getWebhookSecret())
    .update(payloadB64)
    .digest('hex');
  const a = Buffer.from(expectedSig, 'hex');
  const b = Buffer.from(sigHex, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      b?: string;
      t?: string;
    };
    if (!parsed.b || !parsed.t) return null;
    const booking = state.bookings.find((bk) => bk.id === parsed.b);
    const trip = state.trips.find((tr) => tr.id === parsed.t && tr.bookingId === parsed.b);
    if (!booking || !trip) return null;
    if (booking.preLoadingCancelledAt) return null;
    const load = state.loads.find((l) => l.id === booking.loadId);
    const vehicle = booking.vehicleId
      ? state.vehicles.find((v) => v.id === booking.vehicleId)
      : state.vehicles.find((v) => v.id === trip.vehicleId);
    return { booking, trip, load, vehicle };
  } catch {
    return null;
  }
}

function validatePayoutAccountInput(
  raw: Record<string, unknown>,
  existing?: PayoutAccount
):
  | {
      ok: true;
      accountHolderName: string;
      bankName?: string;
      accountNumberMasked?: string;
      accountNumberLast4?: string;
      ifsc?: string;
      upiId?: string;
      preferredMethod: PayoutMethodType;
      whatsappNumber?: string;
      mobileNumber?: string;
    }
  | { ok: false; message: string } {
  const accountHolderName = String(raw?.accountHolderName || existing?.accountHolderName || '')
    .trim()
    .slice(0, 120);
  if (accountHolderName.length < 2) {
    return { ok: false, message: 'Account holder / company beneficiary name is required.' };
  }

  const rawMethod = String(raw?.preferredMethod || existing?.preferredMethod || 'UPI').toUpperCase();
  const preferredMethod: PayoutMethodType =
    rawMethod === 'BANK' || rawMethod === 'BOTH' ? rawMethod : 'UPI';

  const rawUpi = raw?.upiId !== undefined ? String(raw.upiId).trim() : existing?.upiId || '';
  if (rawUpi && !/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,32}$/.test(rawUpi)) {
    return { ok: false, message: 'Enter a valid UPI ID (for example: company@okaxis).' };
  }

  const rawBankName =
    raw?.bankName !== undefined ? String(raw.bankName).trim().slice(0, 80) : existing?.bankName;
  const rawAccountInput = raw?.accountNumber !== undefined ? String(raw.accountNumber).replace(/\s+/g, '') : '';
  const rawIfsc =
    raw?.ifsc !== undefined ? String(raw.ifsc).trim().toUpperCase() : existing?.ifsc || '';

  let accountNumberMasked = existing?.accountNumberMasked;
  let accountNumberLast4 = existing?.accountNumberLast4;
  if (rawAccountInput) {
    const digits = rawAccountInput.replace(/[^\d]/g, '');
    if (digits.length < 6 || digits.length > 20) {
      return { ok: false, message: 'Bank account number must be 6 to 20 digits.' };
    }
    accountNumberLast4 = digits.slice(-4);
    accountNumberMasked = `••••${accountNumberLast4}`;
  }

  if (rawIfsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(rawIfsc)) {
    return { ok: false, message: 'Enter a valid 11-character IFSC code (e.g., HDFC0000240).' };
  }

  if ((preferredMethod === 'UPI' || preferredMethod === 'BOTH') && !rawUpi) {
    return { ok: false, message: 'UPI ID is required for UPI payout preference.' };
  }
  if (
    (preferredMethod === 'BANK' || preferredMethod === 'BOTH') &&
    (!accountNumberMasked || !rawIfsc || !rawBankName)
  ) {
    return {
      ok: false,
      message: 'Bank name, account number, and valid IFSC code are required for bank transfers.',
    };
  }
  if (!rawUpi && !accountNumberMasked) {
    return { ok: false, message: 'Link at least a UPI ID or a Bank Account.' };
  }

  const rawWa =
    raw?.whatsappNumber !== undefined
      ? String(raw.whatsappNumber).trim()
      : existing?.whatsappNumber || '';
  const rawMob =
    raw?.mobileNumber !== undefined
      ? String(raw.mobileNumber).trim()
      : existing?.mobileNumber || '';

  let whatsappNumber: string | undefined;
  if (rawWa) {
    const norm = normalizeIndianPhone(rawWa);
    if (!norm) return { ok: false, message: 'Enter a valid 10-digit WhatsApp mobile number.' };
    whatsappNumber = norm;
  }

  let mobileNumber: string | undefined;
  if (rawMob) {
    const norm = normalizeIndianPhone(rawMob);
    if (!norm) return { ok: false, message: 'Enter a valid 10-digit calling mobile number.' };
    mobileNumber = norm;
  }

  return {
    ok: true,
    accountHolderName,
    bankName: rawBankName || undefined,
    accountNumberMasked,
    accountNumberLast4,
    ifsc: rawIfsc || undefined,
    upiId: rawUpi || undefined,
    preferredMethod,
    whatsappNumber,
    mobileNumber,
  };
}

function resolvePayoutMaskedSummary(pa?: PayoutAccount): string | undefined {
  if (!pa) return undefined;
  const parts: string[] = [];
  if (pa.upiId) parts.push(`UPI ${pa.upiId}`);
  if (pa.accountNumberMasked) {
    parts.push(`${pa.bankName || 'Bank'} ${pa.accountNumberMasked}`);
  }
  return parts.join(' · ') || undefined;
}

function buildRoleCurtailedDossier(
  state: DatabaseState,
  booking: Booking,
  viewerRole: DispatchRecipientRole,
  _viewerCompanyId: string
): BookingDispatchDossier {
  const load = state.loads.find((l) => l.id === booking.loadId);
  const vehicle = booking.vehicleId
    ? state.vehicles.find((v) => v.id === booking.vehicleId)
    : undefined;
  const trip = state.trips.find((t) => t.bookingId === booking.id);
  const config = state.platformSettlementConfig;

  const transporterCompId = booking.transporterCompanyId ?? vehicle?.ownerId;
  const transporterComp = transporterCompId
    ? state.companies.find((c) => c.id === transporterCompId)
    : undefined;
  const transporterUser =
    (booking.transporterUserId
      ? state.users.find((u) => u.id === booking.transporterUserId)
      : undefined) ??
    (transporterCompId
      ? state.users.find((u) => u.companyId === transporterCompId && u.role === 'TRANSPORTER')
      : undefined);
  const transporterPayout = transporterCompId
    ? state.payoutAccounts.find((p) => p.companyId === transporterCompId)
    : undefined;

  const consignorComp = load ? state.companies.find((c) => c.id === load.consignorId) : undefined;
  const consignorUser = load
    ? state.users.find((u) => u.companyId === load.consignorId && u.role === 'CONSIGNOR')
    : undefined;
  const consignorPayout = load
    ? state.payoutAccounts.find((p) => p.companyId === load.consignorId)
    : undefined;

  const { ownerContactName, ownerPhone } = resolveBookingOwnerContact(state, booking, vehicle);
  const driverRecord = booking.driverId
    ? state.drivers.find((d) => d.id === booking.driverId)
    : undefined;
  const driverName = booking.driverName ?? driverRecord?.name ?? vehicle?.driverName;
  const driverPhone = booking.driverPhone ?? driverRecord?.phone ?? vehicle?.driverPhone;

  const canRevealOtherPartyPhones =
    Boolean(booking.advancePaid) ||
    viewerRole === 'ADMIN' ||
    viewerRole === 'TRANSPORTER' ||
    viewerRole === 'TRUCK_OWNER' ||
    viewerRole === 'DRIVER';

  const consignorPhone = consignorPayout?.mobileNumber ?? consignorUser?.phone;
  const consignorWhatsapp = consignorPayout?.whatsappNumber ?? consignorPhone;
  const transporterPhone = transporterPayout?.mobileNumber ?? transporterUser?.phone ?? ownerPhone;
  const transporterWhatsapp = transporterPayout?.whatsappNumber ?? transporterPhone;

  const challanUploaded = Boolean(booking.challanUploadedAt || trip?.challanUploadedAt);
  const paymentState: BookingDispatchDossier['paymentState'] = booking.preLoadingCancelledAt
    ? booking.refundStatus === 'REFUNDED'
      ? 'ADVANCE_REFUNDED'
      : 'PRE_LOADING_CANCELLED_REFUND_PENDING'
    : booking.advanceReleased
    ? 'ADVANCE_RELEASED'
    : booking.advancePaid && challanUploaded
    ? 'CHALLAN_UPLOADED_READY_TO_RELEASE'
    : booking.advancePaid
    ? 'ADVANCE_HELD_BY_ADMIN'
    : 'AWAITING_ADVANCE';

  const statusSummaryMap: Record<BookingDispatchDossier['paymentState'], string> = {
    AWAITING_ADVANCE: 'Bid accepted — awaiting Consignor advance payment to Admin Escrow.',
    ADVANCE_HELD_BY_ADMIN:
      'Advance paid & held by Golden Wheels Admin. Released after truck loads at factory & Challan is uploaded.',
    CHALLAN_UPLOADED_READY_TO_RELEASE:
      'Factory Loading Challan uploaded. Ready for Admin verification & net advance release.',
    ADVANCE_RELEASED: 'Factory Loading Challan verified & Net Advance released by Admin.',
    PRE_LOADING_CANCELLED_REFUND_PENDING:
      'Pre-loading truck assignment cancelled. Load reopened for bidding; Admin advance refund pending.',
    ADVANCE_REFUNDED:
      'Pre-loading cancellation settled — 100% advance refunded by Admin to Consignor.',
  };

  const { commissionPaise, netAdvancePayablePaise, ruleLabel } = computeCommissionBreakdown(
    config,
    booking
  );
  const advPct = bookingAdvancePercent(booking);
  const depositEntry = state.escrowEntries.find(
    (e) => e.bookingId === booking.id && e.type === 'DEPOSIT'
  );

  const factoryLabel =
    load?.factoryName ||
    booking.challanFactoryName ||
    trip?.challanFactoryName ||
    `${load?.consignorName || 'Consignor'} Loading Gate`;
  const routeLine = load ? `${load.originCity} → ${load.destCity}` : 'Freight Route';
  const truckLine = vehicle ? `${vehicle.regNo} (${vehicle.category})` : 'Pending Truck Assignment';

  const curtailedLines: string[] = [];
  if (viewerRole === 'DRIVER') {
    curtailedLines.push(
      `*GOLDEN WHEELS DRIVER TRIP PASS* (${booking.code})`,
      `Truck: ${truckLine}`,
      `Cargo: ${load?.material || 'Cargo'} · ${load?.weightMt ?? 0} MT`,
      `Factory Loading Point: ${factoryLabel} — ${load?.originAddress || load?.originCity || ''}`,
      `Destination: ${load?.destAddress || load?.destCity || ''}`,
      `Consignor: ${load?.consignorName || 'Shipper'}${consignorPhone ? ` (${consignorPhone})` : ''}`,
      `Consignee: ${load?.consigneeName || 'Receiver'}${load?.consigneePhone ? ` (${load.consigneePhone})` : ''}`,
      `Fleet Owner: ${ownerContactName} (${ownerPhone})`,
      `Admin Support: ${config.adminSupportPhone}`,
      `Action: Tap "Reached Loading Point" & scan Factory Loading Challan upon loading.`
    );
  } else if (viewerRole === 'CONSIGNOR') {
    curtailedLines.push(
      `*GOLDEN WHEELS DISPATCH BRIEF & ESCROW RECEIPT*`,
      `Booking: ${booking.code} (${load?.code || ''})`,
      `Status: ${statusSummaryMap[paymentState]}`,
      `Advance Held by Admin: ${formatRupeesShort(booking.advancePaise)} (${advPct}% of ${formatRupeesShort(booking.agreedPaise)})${depositEntry ? ` · Receipt: ${depositEntry.paymentRef}` : ''}`,
      `Truck: ${truckLine}`,
      `Factory Loading: ${factoryLabel}, ${load?.originAddress || load?.originCity || ''}`,
      `Destination: ${load?.destCity || ''} — ${load?.destAddress || ''}`,
      `Consignor: ${load?.consignorName || ''} | Consignee: ${load?.consigneeName || 'Consignee'}${load?.consigneePhone ? ` (${load.consigneePhone})` : ''}`,
      `Transporter/Owner: ${transporterComp?.name || ownerContactName}${canRevealOtherPartyPhones ? ` (${ownerPhone})` : ' (unlocks on payment)'}`,
      `Driver: ${driverName || 'Assigned at dispatch'}${canRevealOtherPartyPhones && driverPhone ? ` (${driverPhone})` : ''}`,
      `Admin Desk: ${config.adminWhatsappPhone}`
    );
  } else if (viewerRole === 'TRANSPORTER' || viewerRole === 'TRUCK_OWNER') {
    curtailedLines.push(
      `*GOLDEN WHEELS WORK ORDER & ESCROW ADVICE*`,
      `Booking: ${booking.code} (${load?.code || ''})`,
      `Route: ${routeLine} (${load?.distanceKm ?? 0} km)`,
      `Factory Loading Point: ${factoryLabel}, ${load?.originAddress || load?.originCity || ''}`,
      `Destination: ${load?.destAddress || load?.destCity || ''}`,
      `Consignor: ${load?.consignorName || ''} (${consignorPhone || 'N/A'})`,
      `Consignee: ${load?.consigneeName || 'Receiver'} (${load?.consigneePhone || consignorPhone || 'N/A'})`,
      `Agreed Freight: ${formatRupeesShort(booking.agreedPaise)} · Admin-Held Advance: ${formatRupeesShort(booking.advancePaise)}`,
      `Golden Wheels Commission (${ruleLabel}): ${formatRupeesShort(commissionPaise)} · Net Advance After Factory Challan: ${formatRupeesShort(netAdvancePayablePaise)}`,
      `Admin Desk: ${config.adminWhatsappPhone}`
    );
  } else {
    curtailedLines.push(
      `*GOLDEN WHEELS ADMIN ESCROW & DISPATCH RECORD*`,
      `Booking: ${booking.code} (${load?.code || ''}) · ${routeLine}`,
      `Receipt: ${depositEntry?.paymentRef || 'Pending'} · Advance Held: ${formatRupeesShort(booking.advancePaise)} · Commission (${ruleLabel}): ${formatRupeesShort(commissionPaise)} · Net Release: ${formatRupeesShort(netAdvancePayablePaise)}`,
      `Truck: ${truckLine} · Driver: ${driverName || 'Pending'} (${driverPhone || 'N/A'})`,
      `Consignor: ${load?.consignorName || ''} (${consignorPhone || 'N/A'}) · Payout: ${resolvePayoutMaskedSummary(consignorPayout) || 'Not linked'}`,
      `Transporter: ${transporterComp?.name || ownerContactName} (${transporterPhone || 'N/A'}) · Payout: ${resolvePayoutMaskedSummary(transporterPayout) || 'Not linked'}`,
      `Challan: ${challanUploaded ? `Uploaded (${booking.challanNo || trip?.challanNo || 'Scanned'})` : 'Pending Factory Challan'}`
    );
  }

  return {
    bookingId: booking.id,
    bookingCode: booking.code,
    loadId: booking.loadId,
    loadCode: load?.code || '',
    tripId: trip?.id,
    viewerRole,
    statusSummary: statusSummaryMap[paymentState],
    paymentState,
    route: {
      originCity: load?.originCity || '',
      originAddress: load?.originAddress || '',
      factoryName: load?.factoryName,
      destCity: load?.destCity || '',
      destAddress: load?.destAddress || '',
      distanceKm: load?.distanceKm ?? 0,
      material: load?.material || '',
      weightMt: load?.weightMt ?? 0,
      vehicleType: load?.vehicleType || '',
      loadingAt: load?.loadingAt || booking.createdAt,
    },
    truck: {
      vehicleId: vehicle?.id,
      regNo: vehicle?.regNo,
      category: vehicle?.category,
      capacityMt: vehicle?.capacityMt,
    },
    parties: {
      consignor: {
        companyId: load?.consignorId || '',
        name: consignorComp?.name || load?.consignorName || 'Consignor',
        mobile: canRevealOtherPartyPhones || viewerRole === 'CONSIGNOR' ? consignorPhone : undefined,
        whatsapp:
          canRevealOtherPartyPhones || viewerRole === 'CONSIGNOR' ? consignorWhatsapp : undefined,
        hasLinkedPayoutAccount: Boolean(consignorPayout),
        payoutMasked: resolvePayoutMaskedSummary(consignorPayout),
      },
      consignee: {
        name: load?.consigneeName,
        mobile: canRevealOtherPartyPhones || viewerRole === 'CONSIGNOR' ? load?.consigneePhone : undefined,
        whatsapp:
          canRevealOtherPartyPhones || viewerRole === 'CONSIGNOR' ? load?.consigneePhone : undefined,
        destinationAddress: load?.destAddress || load?.destCity || '',
      },
      transporter: {
        companyId: transporterCompId,
        name: transporterComp?.name || ownerContactName,
        mobile: canRevealOtherPartyPhones ? transporterPhone : undefined,
        whatsapp: canRevealOtherPartyPhones ? transporterWhatsapp : undefined,
        hasLinkedPayoutAccount: Boolean(transporterPayout),
        payoutMasked: resolvePayoutMaskedSummary(transporterPayout),
      },
      truckOwner: {
        name: ownerContactName,
        mobile: canRevealOtherPartyPhones ? ownerPhone : undefined,
        whatsapp: canRevealOtherPartyPhones ? ownerPhone : undefined,
      },
      driver: {
        id: booking.driverId ?? driverRecord?.id,
        name: driverName,
        mobile: canRevealOtherPartyPhones ? driverPhone : undefined,
        whatsapp: canRevealOtherPartyPhones ? driverPhone : undefined,
        gatePassPath:
          viewerRole === 'ADMIN' ||
          viewerRole === 'TRANSPORTER' ||
          viewerRole === 'TRUCK_OWNER' ||
          viewerRole === 'DRIVER'
            ? booking.driverPassPath
            : undefined,
      },
      admin: {
        companyName: config.adminCompanyName,
        mobile: config.adminSupportPhone,
        whatsapp: config.adminWhatsappPhone,
        collectionUpiId: config.adminUpiId,
        collectionBankSummary: `${config.adminBankName} (${config.adminAccountMasked} · IFSC ${config.adminIfsc})`,
      },
    },
    financials:
      viewerRole === 'DRIVER'
        ? undefined
        : {
            agreedPaise: booking.agreedPaise,
            advancePercent: advPct,
            advancePaise: booking.advancePaise,
            balancePaise: booking.balancePaise,
            commissionPaise: booking.adminCommissionPaise ?? commissionPaise,
            commissionRuleLabel: ruleLabel,
            netAdvancePayablePaise: booking.advanceNetReleasedPaise ?? netAdvancePayablePaise,
            advancePaid: booking.advancePaid,
            advanceHeldByAdmin: Boolean(booking.advanceHeldByAdmin ?? (booking.advancePaid && !booking.advanceReleased && !booking.preLoadingCancelledAt)),
            advanceReleased: Boolean(booking.advanceReleased),
            advanceReleasedAt: booking.advanceReleasedAt,
            advanceReleaseRef: booking.advanceReleaseRef,
            balanceReleased: booking.balanceReleased,
            refundStatus: booking.refundStatus ?? 'NONE',
            refundAmountPaise: booking.refundAmountPaise,
            refundRef: booking.refundRef,
            refundedAt: booking.refundedAt,
          },
    challan: {
      uploaded: challanUploaded,
      challanNo: booking.challanNo ?? trip?.challanNo,
      factoryName: booking.challanFactoryName ?? trip?.challanFactoryName ?? load?.factoryName,
      loadedMt: booking.challanLoadedMt ?? trip?.challanLoadedMt,
      fileKey: booking.challanFileKey ?? trip?.challanFileKey,
      previewDataUrl: booking.challanPreviewDataUrl ?? trip?.challanPreviewDataUrl,
      mimeType: booking.challanMimeType ?? trip?.challanMimeType,
      uploadedAt: booking.challanUploadedAt ?? trip?.challanUploadedAt,
      uploadedByRole: booking.challanUploadedByRole ?? trip?.challanUploadedByRole,
      uploadedByName: booking.challanUploadedByName ?? trip?.challanUploadedByName,
    },
    truckReachedLoadingAt: booking.truckReachedLoadingAt ?? trip?.reachedLoadingAt,
    cancellation: booking.preLoadingCancelledAt
      ? {
          cancelledAt: booking.preLoadingCancelledAt,
          reason: booking.preLoadingCancelReason || 'Pre-loading cancellation',
          note: booking.preLoadingCancelNote,
        }
      : undefined,
    dispatches: booking.whatsappDispatches ?? [],
    curtailedMessageText: curtailedLines.join('\n'),
  };
}

function appendWhatsAppDispatchRecord(
  booking: Booking,
  entry: Omit<WhatsAppDispatchRecord, 'id' | 'createdAt'>
): WhatsAppDispatchRecord {
  if (!Array.isArray(booking.whatsappDispatches)) {
    booking.whatsappDispatches = [];
  }
  const rec: WhatsAppDispatchRecord = {
    id: `wad-${crypto.randomUUID().slice(0, 8)}`,
    ...entry,
    createdAt: new Date().toISOString(),
  };
  booking.whatsappDispatches.unshift(rec);
  return rec;
}

function appendDispatchRecordsForCapture(
  state: DatabaseState,
  booking: Booking,
  load: Load | undefined,
  vehicle: Vehicle | undefined,
  paymentId: string
) {
  const config = state.platformSettlementConfig;
  const advPct = bookingAdvancePercent(booking);
  const { commissionPaise, netAdvancePayablePaise } = computeCommissionBreakdown(config, booking);
  const { ownerContactName, ownerPhone } = resolveBookingOwnerContact(state, booking, vehicle);
  const transporterCompId = booking.transporterCompanyId ?? vehicle?.ownerId;
  const transporterComp = transporterCompId
    ? state.companies.find((c) => c.id === transporterCompId)
    : undefined;
  const transporterUser = transporterCompId
    ? state.users.find((u) => u.companyId === transporterCompId && u.role === 'TRANSPORTER')
    : undefined;
  const consignorUser = load
    ? state.users.find((u) => u.companyId === load.consignorId && u.role === 'CONSIGNOR')
    : undefined;
  const consignorPayout = load
    ? state.payoutAccounts.find((p) => p.companyId === load.consignorId)
    : undefined;
  const transporterPayout = transporterCompId
    ? state.payoutAccounts.find((p) => p.companyId === transporterCompId)
    : undefined;

  const routeStr = load ? `${load.originCity} → ${load.destCity}` : 'Corridor';
  const factoryStr = load?.factoryName || load?.originAddress || load?.originCity || 'Factory Gate';
  const truckStr = vehicle ? `${vehicle.regNo} (${vehicle.category})` : 'Pending assignment';

  appendWhatsAppDispatchRecord(booking, {
    kind: 'ADVANCE_PAID_TO_ADMIN',
    recipientRole: 'ADMIN',
    recipientName: config.adminCompanyName,
    recipientPhone: config.adminWhatsappPhone,
    summaryTitle: `Payment Receipt ${paymentId} · ${booking.code}`,
    messagePreview: `Consignor ${load?.consignorName || ''} paid ${formatRupeesShort(booking.advancePaise)} (${advPct}%) to Admin Escrow (${config.adminUpiId}). Route: ${routeStr}. Truck: ${truckStr}. Hold until Factory Challan uploaded.`,
  });

  appendWhatsAppDispatchRecord(booking, {
    kind: 'ADVANCE_PAID_TO_ADMIN',
    recipientRole: 'TRANSPORTER',
    recipientName: transporterComp?.name || ownerContactName,
    recipientPhone: transporterPayout?.whatsappNumber || transporterUser?.phone || ownerPhone,
    summaryTitle: `Consignor Payment Receipt (${booking.code})`,
    messagePreview: `Bid accepted & ${formatRupeesShort(booking.advancePaise)} held by Admin (${paymentId}). Factory: ${factoryStr} → ${load?.destAddress || load?.destCity || ''}. Net release after commission (${formatRupeesShort(commissionPaise)}): ${formatRupeesShort(netAdvancePayablePaise)} upon Factory Challan upload.`,
  });

  appendWhatsAppDispatchRecord(booking, {
    kind: 'ADVANCE_PAID_TO_ADMIN',
    recipientRole: 'TRUCK_OWNER',
    recipientName: ownerContactName,
    recipientPhone: ownerPhone,
    summaryTitle: `Escrow Advance Confirmed · ${truckStr}`,
    messagePreview: `Admin holds ${formatRupeesShort(booking.advancePaise)} (${paymentId}) for ${routeStr}. Reach Factory: ${factoryStr} and ensure Driver/Transporter uploads Loading Challan for release.`,
  });

  if (load) {
    appendWhatsAppDispatchRecord(booking, {
      kind: 'ADVANCE_PAID_TO_ADMIN',
      recipientRole: 'CONSIGNOR',
      recipientName: load.consignorName,
      recipientPhone: consignorPayout?.whatsappNumber || consignorUser?.phone || '',
      summaryTitle: `Booking Confirmed & Contacts Unlocked (${booking.code})`,
      messagePreview: `Payment ${paymentId} (${formatRupeesShort(booking.advancePaise)}) safely held by Admin. Truck ${truckStr}. Factory: ${factoryStr} → ${load.destAddress}. Owner: ${ownerContactName} (${ownerPhone}).`,
    });
  }

  if (booking.driverPhone || booking.driverName) {
    appendWhatsAppDispatchRecord(booking, {
      kind: 'DRIVER_GATE_PASS',
      recipientRole: 'DRIVER',
      recipientName: booking.driverName || 'Assigned Driver',
      recipientPhone: booking.driverPhone || '',
      summaryTitle: `Driver Trip Pass · ${truckStr}`,
      messagePreview: `Load ${load?.code || ''}: ${load?.material || ''} (${load?.weightMt ?? 0} MT). Factory: ${factoryStr} → Destination: ${load?.destAddress || load?.destCity || ''}. Upload Factory Loading Challan at loading gate.`,
    });
  }
}

function buildSimpleZip(files: Array<{ name: string; content: string }>): Buffer {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const dataBuf = Buffer.from(file.content, 'utf8');
    const crc = crc32(dataBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function processRazorpayCapture(
  rawBody: Buffer,
  signature: string
): {
  ok: boolean;
  duplicate?: boolean;
  bookingId?: string;
  loadId?: string;
  vehicleId?: string;
  message?: string;
  notif?: NotificationItem;
  adminNotif?: NotificationItem;
  consignorNotif?: NotificationItem;
} {
  const expected = crypto.createHmac('sha256', getWebhookSecret()).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, message: 'Invalid webhook signature.' };
  }

  const event = JSON.parse(rawBody.toString('utf8')) as {
    event: string;
    payload: { payment: { entity: { id: string; order_id: string; amount: number } } };
  };

  if (event.event !== 'payment.captured') {
    return { ok: true };
  }

  const payment = event.payload.payment.entity;
  const out = db.transaction((state) => {
    const existing = state.escrowEntries.find((e) => e.paymentRef === payment.id);
    if (existing) {
      return { ok: true, duplicate: true, bookingId: existing.bookingId };
    }

    const booking = state.bookings.find((bk) => bk.razorpayOrderId === payment.order_id);
    if (!booking) {
      return { ok: false, message: 'Booking order not found.' };
    }

    const advPct = bookingAdvancePercent(booking);
    booking.advancePaid = true;
    booking.advanceHeldByAdmin = true;
    booking.advanceReleased = false;
    booking.refundStatus = 'NONE';

    state.escrowEntries.unshift({
      id: `esc-${crypto.randomUUID().slice(0, 8)}`,
      bookingId: booking.id,
      bookingCode: booking.code,
      type: 'DEPOSIT',
      amountPaise: booking.advancePaise,
      paymentRef: payment.id,
      note: `${advPct}% advance deposit held by Golden Wheels Admin (verified via Razorpay HMAC webhook; releases after Factory Loading Challan)`,
      createdAt: new Date().toISOString(),
    });

    const load = state.loads.find((l) => l.id === booking.loadId);
    if (load && (load.status === 'OPEN' || load.status === 'NEGOTIATING')) {
      load.status = 'BOOKED';
    }

    const vehicle = booking.vehicleId
      ? state.vehicles.find((v) => v.id === booking.vehicleId)
      : undefined;
    if (vehicle) {
      markVehicleEngaged(vehicle, booking, load);
    }

    let trip = state.trips.find((t) => t.bookingId === booking.id);
    if (!trip && booking.vehicleId) {
      trip = {
        id: `trip-${crypto.randomUUID().slice(0, 8)}`,
        bookingId: booking.id,
        vehicleId: booking.vehicleId,
        etaText: 'Awaiting factory loading & challan upload',
        milestones: [
          {
            key: 'LOADED',
            label: 'Loaded at Factory',
            location: load?.factoryName || load?.originCity || 'Origin',
          },
          { key: 'IN_TRANSIT', label: 'In Transit', location: 'National Highway Corridor' },
          { key: 'BORDER_CROSSED', label: 'Crossed State Border', location: 'Interstate Checkpost' },
          {
            key: 'AT_DESTINATION',
            label: 'Reached Destination City',
            location: load?.destCity ?? 'Destination',
          },
          {
            key: 'DELIVERED',
            label: 'Delivered & POD Signed',
            location: load?.destAddress ?? 'Consignee Gate',
          },
        ],
        pings: [],
      };
      state.trips.unshift(trip);
    }

    if (trip && !booking.driverPassPath) {
      booking.driverPassPath = `/driver-pass/${createDriverPassToken(
        booking.id,
        trip.id,
        booking.driverPhone
      )}`;
    }

    appendDispatchRecordsForCapture(state, booking, load, vehicle, payment.id);

    const transporterCompId = booking.transporterCompanyId ?? vehicle?.ownerId;
    if (load && transporterCompId) {
      const compObj = state.companies.find((c) => c.id === transporterCompId);
      if (!Array.isArray(state.negotiationMessages)) state.negotiationMessages = [];
      state.negotiationMessages.push({
        id: `nmsg-${crypto.randomUUID().slice(0, 8)}`,
        loadId: load.id,
        transporterCompanyId: transporterCompId,
        transporterName: compObj?.name || 'Transporter',
        senderId: 'system',
        senderName: 'Golden Wheels Escrow',
        senderRole: 'ADMIN',
        kind: 'SYSTEM',
        text: `${advPct}% Escrow advance paid to Admin (${booking.code}, Receipt ${payment.id}). Held by Admin until truck loads at factory & Loading Challan is uploaded.`,
        amountPaise: booking.agreedPaise,
        advancePercent: advPct,
        vehicleRegNo: vehicle?.regNo,
        createdAt: new Date().toISOString(),
      });
    }

    const notif = pushNotification(state, {
      role: 'TRANSPORTER',
      companyId: transporterCompId,
      title: `Payment Receipt ${payment.id} · ${booking.code}`,
      body: `Consignor paid ${formatRupeesShort(booking.advancePaise)} (${advPct}%) to Admin Escrow. Reach loading point & upload Factory Loading Challan to release net advance.`,
      category: 'ESCROW',
      targetUrl: '/transporter/dispatch',
    });

    const adminNotif = pushNotification(state, {
      role: 'ADMIN',
      title: `Escrow Advance Held · ${booking.code} (${payment.id})`,
      body: `Received ${formatRupeesShort(booking.advancePaise)} from ${load?.consignorName || 'Consignor'} for ${load ? `${load.originCity} → ${load.destCity}` : booking.code}. Awaiting Factory Loading Challan before release.`,
      category: 'ESCROW',
      targetUrl: '/admin/escrow',
    });

    let consignorNotif: NotificationItem | undefined;
    if (load) {
      consignorNotif = pushNotification(state, {
        role: 'CONSIGNOR',
        companyId: load.consignorId,
        title: `Payment Receipt ${payment.id} · Truck & Owner Connected (${booking.code})`,
        body: `${advPct}% advance safely held by Golden Wheels Admin. Fleet Owner, Driver & Admin WhatsApp details unlocked.`,
        category: 'ESCROW',
        targetUrl: `/bookings/${booking.id}/checkout`,
      });
    }

    return {
      ok: true,
      duplicate: false,
      bookingId: booking.id,
      loadId: booking.loadId,
      vehicleId: booking.vehicleId,
      notif,
      adminNotif,
      consignorNotif,
    };
  });
  return out;
}

export function registerRoutes(app: Express) {
  // Periodic background quote-expiry & hold-release sweep (.unref so test runner exits cleanly)
  const expiryTimer = setInterval(() => {
    try {
      sweepExpiredBidsWithEvents();
    } catch {
      // Ignore transient read errors during sweep
    }
  }, 60000);
  if (typeof expiryTimer.unref === 'function') {
    expiryTimer.unref();
  }

  // Real-time SSE stream
  app.get('/api/events', (req: Request, res: Response) => {
    const id = crypto.randomUUID();
    registerSseClient(id, res);
  });

  // Health
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Public Support Inquiry Submission (Contact form on Landing Page)
  app.post('/api/support/inquiries', (req: Request, res: Response) => {
    const name = String(req.body?.name || '').trim().slice(0, 120);
    const contact = String(req.body?.contact || '').trim().slice(0, 120);
    const roleInterest = String(req.body?.roleInterest || 'Consignor / Shipper').trim().slice(0, 60);
    const topic = String(req.body?.topic || 'General Freight Inquiry').trim().slice(0, 80);
    const message = String(req.body?.message || '').trim().slice(0, 1500);

    if (name.length < 2 || contact.length < 5 || message.length < 10) {
      res.status(400).json({ message: 'Please provide your name, valid phone/email, and message (at least 10 characters).' });
      return;
    }

    const result = db.transaction((state) => {
      const inquiry = {
        id: `inq-${crypto.randomUUID().slice(0, 8)}`,
        name,
        contact,
        roleInterest,
        topic,
        message,
        createdAt: new Date().toISOString(),
      };
      state.supportInquiries.unshift(inquiry);
      const notif = pushNotification(state, {
        role: 'ADMIN',
        title: `New support inquiry: ${topic}`,
        body: `${name} (${roleInterest}) — ${contact}`,
        category: 'SUPPORT',
        targetUrl: '/admin',
      });
      return { inquiry, notif };
    });

    broadcastEvent('notification:new', result.notif);
    res.status(201).json({ ok: true, id: result.inquiry.id });
  });

  // Notifications Center
  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const visible = state.notifications.filter(
      (n) =>
        n.role === req.auth!.role &&
        (!n.companyId || n.companyId === req.auth!.companyId)
    );
    res.json({
      items: visible.slice(0, 100),
      unreadCount: visible.filter((n) => !n.read).length,
    });
  });

  app.post('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res: Response) => {
    const out = db.transaction((state) => {
      const item = state.notifications.find((n) => n.id === req.params.id);
      if (!item) return { status: 404, message: 'Notification not found.' };
      if (
        item.role !== req.auth!.role ||
        (item.companyId && item.companyId !== req.auth!.companyId)
      ) {
        return { status: 403, message: 'Forbidden.' };
      }
      item.read = true;
      return { status: 200, item };
    });
    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    res.json(out.item);
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res: Response) => {
    db.transaction((state) => {
      for (const n of state.notifications) {
        if (
          n.role === req.auth!.role &&
          (!n.companyId || n.companyId === req.auth!.companyId)
        ) {
          n.read = true;
        }
      }
    });
    res.json({ ok: true });
  });

  // Public market rate estimator
  app.get('/api/market-rate', (req: Request, res: Response) => {
    const origin = String(req.query.origin || 'Mumbai');
    const dest = String(req.query.dest || 'Pune');
    const weightMt = Math.max(1, Math.min(100, Number(req.query.weightMt || 18)));
    const bench = computeMarketBenchmark(origin, dest, weightMt);

    const state = db.read();
    res.json({
      origin,
      dest,
      weightMt,
      ...bench,
      trend: [
        { month: 'Jun', ratePerMt: Math.round(bench.perMtMidPaise * 0.94) },
        { month: 'Jul', ratePerMt: Math.round(bench.perMtMidPaise * 0.97) },
        { month: 'Aug', ratePerMt: Math.round(bench.perMtMidPaise * 0.99) },
        { month: 'Sep', ratePerMt: Math.round(bench.perMtMidPaise * 1.03) },
        { month: 'Oct', ratePerMt: Math.round(bench.perMtMidPaise * 1.01) },
        { month: 'Nov', ratePerMt: bench.perMtMidPaise },
      ],
      marketplaceStats: {
        activeLoads: state.loads.filter((l) => l.status === 'OPEN' || l.status === 'NEGOTIATING').length,
        verifiedVehicles: state.vehicles.filter((v) => v.kyc === 'APPROVED').length,
        escrowProtectedTrips: state.bookings.filter((b) => b.advancePaid).length,
      },
    });
  });

  // Auth: OTP Request & Verify + Demo Sandbox Quick Sign-In
  app.post('/api/auth/otp/request', (req: Request, res: Response) => {
    const rawPhone = String(req.body?.phone || '');
    const mode =
      req.body?.mode === 'register'
        ? 'register'
        : req.body?.mode === 'login'
        ? 'login'
        : undefined;
    const requestedRole = req.body?.role as Role | undefined;
    const phone = normalizeIndianPhone(rawPhone);
    if (!phone) {
      res.status(400).json({ message: 'Enter a valid 10-digit Indian mobile number.' });
      return;
    }

    const state = db.read();
    const existingUser = state.users.find((u) => u.phone === phone);

    if (mode === 'login') {
      if (!existingUser) {
        res.status(404).json({
          code: 'USER_NOT_REGISTERED',
          message:
            'This mobile number is not registered yet. Please switch to Register (New User) to create your account.',
        });
        return;
      }
      if (requestedRole && existingUser.role !== requestedRole) {
        res.status(409).json({
          code: 'ROLE_MISMATCH',
          registeredRole: existingUser.role,
          message: `This mobile number is registered as ${existingUser.role}. Select ${existingUser.role} to sign in.`,
        });
        return;
      }
    }

    if (mode === 'register' && existingUser) {
      res.status(409).json({
        code: 'USER_ALREADY_EXISTS',
        registeredRole: existingUser.role,
        message: `This mobile number is already registered as ${existingUser.role}. Please use Sign In (Mobile OTP).`,
      });
      return;
    }

    const result = createOtpForPhone(phone);
    if (result.retryAfterSec) {
      res.status(429).json({ message: `Please wait ${result.retryAfterSec}s before requesting another OTP.` });
      return;
    }
    console.info(`[OTP Sandbox] Phone ${phone} -> Code ${result.code}`);
    res.json({
      sent: true,
      phone,
      expiresInSec: 300,
      registered: Boolean(existingUser),
      registeredRole: existingUser?.role,
      sandboxHint: process.env.NODE_ENV !== 'production' ? result.code : undefined,
    });
  });

  app.post('/api/auth/otp/verify', (req: Request, res: Response) => {
    const rawPhone = String(req.body?.phone || '');
    const code = String(req.body?.code || '').trim();
    const mode =
      req.body?.mode === 'register'
        ? 'register'
        : req.body?.mode === 'login'
        ? 'login'
        : undefined;
    const role = (req.body?.role as Role | undefined) ?? 'CONSIGNOR';
    const name = String(req.body?.name || '').trim();
    const companyName = String(req.body?.companyName || '').trim();
    const rawOrigin = String(req.body?.primaryOriginCity || req.body?.city || 'Mumbai').trim();
    const city = rawOrigin || 'Mumbai';
    const primaryDestCity = String(req.body?.primaryDestCity || req.body?.destCity || '').trim();
    const gstin = String(req.body?.gstin || '').trim().toUpperCase();

    const phone = normalizeIndianPhone(rawPhone);
    if (!phone) {
      res.status(400).json({ message: 'Valid Indian mobile number is required.' });
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      res.status(400).json({ message: 'Enter a 6-digit OTP code.' });
      return;
    }

    const check = verifyOtpForPhone(phone, code);
    if (!check.ok) {
      res.status(401).json({ message: check.error });
      return;
    }

    const out = db.transaction((state) => {
      let user = state.users.find((u) => u.phone === phone);
      let isNewUser = false;

      if (mode === 'login' && !user) {
        return { status: 404, error: 'Account not found. Please register as a new user first.' };
      }
      if (mode === 'register' && user) {
        return {
          status: 409,
          error: `Mobile number already registered as ${user.role}. Please sign in instead.`,
        };
      }

      if (!user) {
        if (!['CONSIGNOR', 'TRANSPORTER', 'SERVICE_PROVIDER'].includes(role)) {
          return {
            status: 400,
            error: 'New accounts can register as CONSIGNOR, TRANSPORTER, or SERVICE_PROVIDER.',
          };
        }
        isNewUser = true;
        const now = new Date().toISOString();
        const compId = `comp-${crypto.randomUUID().slice(0, 8)}`;
        const resolvedDest =
          role === 'TRANSPORTER' ? primaryDestCity || undefined : primaryDestCity || undefined;
        const resolvedCompanyName =
          companyName ||
          (role === 'CONSIGNOR'
            ? 'New Consignor Enterprise'
            : role === 'SERVICE_PROVIDER'
            ? 'New Highway Garage & Spares'
            : 'New Fleet Partner');
        state.companies.push({
          id: compId,
          name: resolvedCompanyName,
          gstin,
          pan: gstin.length >= 12 ? gstin.slice(2, 12) : '',
          city,
          primaryOriginCity: city,
          primaryDestCity: resolvedDest,
          kyc: role === 'SERVICE_PROVIDER' ? 'PENDING' : 'APPROVED',
          rating: 4.5,
          createdAt: now,
        });
        if (role === 'TRANSPORTER') {
          state.routePreferences.push({
            companyId: compId,
            primaryOriginCity: city,
            primaryDestCity: resolvedDest,
            originCities: [city],
            destCities: resolvedDest ? [resolvedDest] : [],
            vehicleTypes: [],
            browserPushEnabled: false,
            inAppAlertsEnabled: true,
            fleetAvailabilityAlertsEnabled: true,
            fleetAvailabilityPushEnabled: true,
            updatedAt: now,
          });
        }
        user = {
          id: `user-${crypto.randomUUID().slice(0, 8)}`,
          phone,
          name:
            name ||
            (role === 'TRANSPORTER'
              ? 'Fleet Partner'
              : role === 'SERVICE_PROVIDER'
              ? 'Workshop Partner'
              : 'Marketplace Partner'),
          role,
          companyId: compId,
          otpVerifiedAt: now,
          createdAt: now,
        };
        state.users.push(user);

        if (role === 'SERVICE_PROVIDER') {
          const hubCoords = resolveHubCoords(city);
          state.serviceProviders.push({
            id: `sp-${crypto.randomUUID().slice(0, 8)}`,
            companyId: compId,
            userId: user.id,
            businessName: resolvedCompanyName,
            ownerName: user.name,
            phone,
            whatsappPhone: phone,
            categories: ['GARAGE', 'MECHANIC'],
            city,
            address: `${city} Highway Transport Nagar`,
            lat: hubCoords ? hubCoords[0] : 19.076,
            lng: hubCoords ? hubCoords[1] : 72.8777,
            serviceRadiusKm: 100,
            highwayCorridors: [],
            is24x7: true,
            gstin,
            approvalStatus: 'PENDING',
            rating: 4.5,
            reviewCount: 0,
            avgResponseMinutes: 30,
            subscriptionPlan: 'BASIC',
            subscriptionStatus: 'PENDING_PAYMENT',
            createdAt: now,
            updatedAt: now,
          });
        }
      } else {
        user.otpVerifiedAt = new Date().toISOString();
      }
      const company = state.companies.find((c) => c.id === user!.companyId);
      const token = signToken(user);
      return { token, user, company, isNewUser };
    });

    if ('error' in out) {
      res.status((out as { status?: number }).status ?? 400).json({ message: out.error });
      return;
    }
    res.json(out);
  });

  app.post('/api/auth/otp/session-request', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const user = state.users.find((u) => u.id === req.auth!.sub);
    if (!user) {
      res.status(404).json({ message: 'User session not found.' });
      return;
    }
    const result = createOtpForPhone(user.phone);
    if (result.retryAfterSec) {
      res.status(429).json({ message: `Please wait ${result.retryAfterSec}s before requesting another OTP.` });
      return;
    }
    console.info(`[Session OTP Sandbox] User ${user.id} (${user.phone}) -> Code ${result.code}`);
    res.json({
      sent: true,
      phone: user.phone,
      expiresInSec: 300,
      sandboxHint: process.env.NODE_ENV !== 'production' ? result.code : undefined,
    });
  });

  app.post('/api/auth/otp/session-verify', requireAuth, (req: AuthedRequest, res: Response) => {
    const code = String(req.body?.code || '').trim();
    const purpose = String(req.body?.purpose || 'Session & Governance Verification').trim();
    if (!/^\d{6}$/.test(code)) {
      res.status(400).json({ message: 'Enter a valid 6-digit OTP code.' });
      return;
    }
    const preState = db.read();
    const targetUser = preState.users.find((u) => u.id === req.auth!.sub);
    if (!targetUser) {
      res.status(404).json({ message: 'User session not found.' });
      return;
    }
    const check = verifyOtpForPhone(targetUser.phone, code);
    if (!check.ok) {
      res.status(401).json({ message: check.error });
      return;
    }

    const verifiedAt = new Date().toISOString();
    const out = db.transaction((state) => {
      const user = state.users.find((u) => u.id === req.auth!.sub);
      if (!user) return null;
      user.otpVerifiedAt = verifiedAt;
      state.auditLogs.unshift({
        id: `log-${crypto.randomUUID().slice(0, 8)}`,
        actorId: user.id,
        actorName: user.name,
        action: 'SESSION_OTP_VERIFIED',
        entity: 'User',
        entityId: user.id,
        meta: { phone: user.phone, role: user.role, purpose },
        createdAt: verifiedAt,
      });
      return user;
    });

    if (!out) {
      res.status(404).json({ message: 'User session not found.' });
      return;
    }
    res.json({ verified: true, verifiedAt, phone: out.phone, user: out });
  });

  app.post('/api/auth/demo-signin', (req: Request, res: Response) => {
    const role = String(req.body?.role || 'CONSIGNOR') as Role;
    const state = db.read();
    const user = state.users.find((u) => u.role === role);
    if (!user) {
      res.status(404).json({ message: 'Demo account not found.' });
      return;
    }
    const company = state.companies.find((c) => c.id === user.companyId);
    const token = signToken(user);
    res.json({ token, user, company });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const user = state.users.find((u) => u.id === req.auth!.sub);
    if (!user) {
      res.status(404).json({ message: 'User not found.' });
      return;
    }
    const company = state.companies.find((c) => c.id === user.companyId);
    res.json({ user, company });
  });

  // LOADS
  app.get('/api/loads', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const origin = String(req.query.origin || '').toLowerCase().trim();
    const dest = String(req.query.dest || '').toLowerCase().trim();
    const vehicleType = String(req.query.vehicleType || '').toLowerCase().trim();
    const material = String(req.query.material || '').toLowerCase().trim();
    const minWeight = Number(req.query.minWeight || 0);
    const maxWeight = Number(req.query.maxWeight || 1000);
    const dateFromRaw = String(req.query.dateFrom || '').trim();
    const dateToRaw = String(req.query.dateTo || '').trim();
    const sort = String(req.query.sort || 'newest');

    let fromMs: number | null = null;
    let toMs: number | null = null;

    if (dateFromRaw) {
      const parsedFrom = new Date(`${dateFromRaw}T00:00:00.000Z`);
      if (Number.isNaN(parsedFrom.getTime())) {
        res.status(400).json({ message: 'Invalid dateFrom format. Expected YYYY-MM-DD.' });
        return;
      }
      fromMs = parsedFrom.getTime();
    }

    if (dateToRaw) {
      const parsedTo = new Date(`${dateToRaw}T23:59:59.999Z`);
      if (Number.isNaN(parsedTo.getTime())) {
        res.status(400).json({ message: 'Invalid dateTo format. Expected YYYY-MM-DD.' });
        return;
      }
      toMs = parsedTo.getTime();
    }

    if (fromMs !== null && toMs !== null && fromMs > toMs) {
      res.status(400).json({ message: 'Start date cannot be later than end date.' });
      return;
    }

    const originQueryCoords = origin ? resolveHubCoords(origin) : null;
    const destQueryCoords = dest ? resolveHubCoords(dest) : null;

    let items = state.loads.filter((l) => l.status === 'OPEN' || l.status === 'NEGOTIATING');
    if (origin) {
      items = items.filter((l) => {
        if (l.originCity.toLowerCase().includes(origin)) return true;
        if (!originQueryCoords) return false;
        const lc = resolveHubCoords(l.originCity);
        return lc ? haversineKm(originQueryCoords[0], originQueryCoords[1], lc[0], lc[1]) <= 45 : false;
      });
    }
    if (dest) {
      items = items.filter((l) => {
        if (l.destCity.toLowerCase().includes(dest)) return true;
        if (!destQueryCoords) return false;
        const dc = resolveHubCoords(l.destCity);
        return dc ? haversineKm(destQueryCoords[0], destQueryCoords[1], dc[0], dc[1]) <= 45 : false;
      });
    }
    if (vehicleType && vehicleType !== 'all') {
      items = items.filter((l) => matchesBodyFilter(l.vehicleType, vehicleType));
    }
    if (material) {
      items = items.filter(
        (l) =>
          l.material.toLowerCase().includes(material) ||
          l.hsn.toLowerCase().includes(material) ||
          (l.handlingNotes || '').toLowerCase().includes(material)
      );
    }
    if (minWeight > 0) items = items.filter((l) => l.weightMt >= minWeight);
    if (maxWeight < 1000) items = items.filter((l) => l.weightMt <= maxWeight);
    if (fromMs !== null) {
      items = items.filter((l) => new Date(l.loadingAt).getTime() >= fromMs!);
    }
    if (toMs !== null) {
      items = items.filter((l) => new Date(l.loadingAt).getTime() <= toMs!);
    }

    if (sort === 'highest') {
      items = [...items].sort((a, b) => b.budgetPaise - a.budgetPaise);
    } else if (sort === 'closest') {
      items = [...items].sort((a, b) => a.distanceKm - b.distanceKm);
    } else {
      items = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    const enriched = items.map((l) => {
      const consignor = state.companies.find((c) => c.id === l.consignorId);
      const reqFamily = inferTruckBodyFamily(l.vehicleType);
      const loadBids = state.bids.filter((b) => b.loadId === l.id);
      const myBids = loadBids
        .filter((b) => {
          const bComp =
            b.transporterCompanyId ??
            state.users.find((u) => u.id === b.transporterId)?.companyId;
          return b.transporterId === req.auth!.sub || bComp === req.auth!.companyId;
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const competingCompanies = new Set(
        loadBids
          .map(
            (b) =>
              b.transporterCompanyId ??
              state.users.find((u) => u.id === b.transporterId)?.companyId
          )
          .filter((cid) => cid && cid !== req.auth!.companyId)
      );
      return {
        ...l,
        consignorRating: consignor?.rating ?? 4.8,
        bidCount: loadBids.length,
        myLatestBid: myBids[0],
        competingOfferCount: competingCompanies.size,
        recommendedBodySummary: `${bodyFamilyLabel(reqFamily)} (${l.weightMt} MT min)`,
        fairnessGuardrail: computeFairnessGuardrail(state, l),
        recommendedTrucks: recommendTrucksForLoad(
          state,
          l,
          req.auth!.companyId,
          req.auth!.role,
          3
        ),
      };
    });
    res.json(enriched);
  });

  // INTELLIGENT TRANSPORTER LOAD SEARCH (Source -> Destination + Truck Type + Net Weight + Functionality + Optional Truck Length)
  app.get('/api/transporter/find-loads', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const originCity = String(req.query.originCity || req.query.origin || '').trim();
    const destCity = String(req.query.destCity || req.query.dest || '').trim();
    const vehicleType = String(req.query.vehicleType || 'all').trim();
    const material = String(req.query.material || '').trim();
    const minWeight = Number(req.query.minWeight || 0);
    const netWeightMt = Number(req.query.netWeightMt || req.query.netWeight || 0);
    const functionality = String(req.query.functionality || 'any').trim().toUpperCase();
    const truckLength = String(req.query.truckLength || '').trim().toLowerCase();
    const wheels = String(req.query.wheels || '').trim();
    const includeReturn = String(req.query.includeReturn ?? 'true').toLowerCase() !== 'false';
    const dateFromRaw = String(req.query.dateFrom || '').trim();
    const dateToRaw = String(req.query.dateTo || '').trim();
    const minBudgetPaise = Number(req.query.minBudgetPaise || 0);
    const maxBudgetPaise = Number(req.query.maxBudgetPaise || 0);
    const minDistanceKm = Number(req.query.minDistanceKm || 0);
    const maxDistanceKm = Number(req.query.maxDistanceKm || 0);
    const maxWeightMt = Number(req.query.maxWeightMt || 0);
    const bidFilter = String(req.query.bidFilter || 'all').trim().toLowerCase();
    const sort = String(req.query.sort || 'best_match');

    let fromMs: number | null = null;
    let toMs: number | null = null;
    if (dateFromRaw) {
      const parsedFrom = new Date(`${dateFromRaw}T00:00:00.000Z`);
      if (Number.isNaN(parsedFrom.getTime())) {
        res.status(400).json({ message: 'Invalid dateFrom format. Expected YYYY-MM-DD.' });
        return;
      }
      fromMs = parsedFrom.getTime();
    }
    if (dateToRaw) {
      const parsedTo = new Date(`${dateToRaw}T23:59:59.999Z`);
      if (Number.isNaN(parsedTo.getTime())) {
        res.status(400).json({ message: 'Invalid dateTo format. Expected YYYY-MM-DD.' });
        return;
      }
      toMs = parsedTo.getTime();
    }

    const extractLengthFt = (label: string): number | null => {
      const match = label.match(/(\d{2})\s*ft/i);
      if (match) return Number(match[1]);
      const low = label.toLowerCase();
      if (low.includes('18-wheeler') || low.includes('22-wheeler') || low.includes('trailer')) return 40;
      if (low.includes('14-wheeler') || low.includes('16-wheeler')) return 28;
      if (low.includes('12-wheeler')) return 24;
      if (low.includes('10-wheeler')) return 22;
      if (low.includes('6-wheeler')) return 19;
      if (low.includes('lcv') || low.includes('mini')) return 14;
      return null;
    };

    const FUNCTIONALITY_SPECS: Record<
      string,
      { label: string; families: TruckBodyFamily[]; keywords: string[] }
    > = {
      WEATHERPROOF_FMCG: {
        label: 'Weatherproof / Sealed Box (FMCG, Pharma, Electronics)',
        families: ['CLOSED_CONTAINER', 'REEFER', 'LCV'],
        keywords: ['fmcg', 'pharma', 'carton', 'electronics', 'food', 'parcel', 'textile', 'garment', 'appliance'],
      },
      HEAVY_STEEL_INDUSTRIAL: {
        label: 'Heavy Industrial / Steel, Coils & Cement',
        families: ['OPEN', 'TRAILER'],
        keywords: ['steel', 'coil', 'pipe', 'cement', 'iron', 'bar', 'sheet', 'industrial', 'machinery'],
      },
      BULK_TIPPER_MINING: {
        label: 'Bulk Tipper / Mining, Sand & Aggregates',
        families: ['DUMPER', 'OPEN'],
        keywords: ['sand', 'coal', 'ore', 'aggregate', 'stone', 'gravel', 'flyash', 'boulder', 'mineral'],
      },
      ODC_PROJECT_FLATBED: {
        label: 'ODC / Heavy Machinery & Flatbed Project Cargo',
        families: ['TRAILER', 'OPEN'],
        keywords: ['machinery', 'turbine', 'transformer', 'girder', 'marble', 'granite', 'pipe', 'odc'],
      },
      LIQUID_CHEMICAL_BULK: {
        label: 'Liquid / Chemical / Bulk Tanker',
        families: ['TANKER'],
        keywords: ['liquid', 'oil', 'chemical', 'bitumen', 'milk', 'bulk cement', 'fuel'],
      },
      COLD_CHAIN_REEFER: {
        label: 'Cold Chain / Temperature-Controlled Perishables',
        families: ['REEFER', 'CLOSED_CONTAINER'],
        keywords: ['cold', 'frozen', 'dairy', 'fruit', 'mango', 'vaccine', 'ice', 'perishable'],
      },
      EXIM_CONTAINER_PORT: {
        label: 'Port / EXIM Container Movement',
        families: ['CLOSED_CONTAINER', 'TRAILER'],
        keywords: ['container', 'port', 'export', 'import', 'exim', 'crate', 'pallet'],
      },
      PARCEL_EXPRESS_LCL: {
        label: 'Express Parcel / LCV City Distribution',
        families: ['LCV', 'CLOSED_CONTAINER'],
        keywords: ['parcel', 'express', 'courier', 'box', 'crate', 'retail'],
      },
    };

    const requestedLengthFt = truckLength ? extractLengthFt(truckLength) : null;
    const funcSpec = functionality && functionality !== 'ANY' ? FUNCTIONALITY_SPECS[functionality] : undefined;

    const originQueryCoords = originCity ? resolveHubCoords(originCity) : null;
    const destQueryCoords = destCity ? resolveHubCoords(destCity) : null;
    const oLower = originCity.toLowerCase();
    const dLower = destCity.toLowerCase();
    const mLower = material.toLowerCase();

    let baseLoads = state.loads.filter((l) => l.status === 'OPEN' || l.status === 'NEGOTIATING');
    if (vehicleType && vehicleType.toLowerCase() !== 'all') {
      baseLoads = baseLoads.filter((l) => matchesBodyFilter(l.vehicleType, vehicleType));
    }
    if (mLower) {
      baseLoads = baseLoads.filter(
        (l) =>
          l.material.toLowerCase().includes(mLower) ||
          l.hsn.toLowerCase().includes(mLower) ||
          (l.handlingNotes || '').toLowerCase().includes(mLower)
      );
    }
    if (minWeight > 0) {
      baseLoads = baseLoads.filter((l) => l.weightMt >= minWeight);
    }
    if (maxWeightMt > 0 && Number.isFinite(maxWeightMt)) {
      baseLoads = baseLoads.filter((l) => l.weightMt <= maxWeightMt);
    }
    if (minBudgetPaise > 0 && Number.isFinite(minBudgetPaise)) {
      baseLoads = baseLoads.filter((l) => l.budgetPaise >= minBudgetPaise);
    }
    if (maxBudgetPaise > 0 && Number.isFinite(maxBudgetPaise)) {
      baseLoads = baseLoads.filter((l) => l.budgetPaise <= maxBudgetPaise);
    }
    if (minDistanceKm > 0 && Number.isFinite(minDistanceKm)) {
      baseLoads = baseLoads.filter((l) => l.distanceKm >= minDistanceKm);
    }
    if (maxDistanceKm > 0 && Number.isFinite(maxDistanceKm)) {
      baseLoads = baseLoads.filter((l) => l.distanceKm <= maxDistanceKm);
    }
    if (bidFilter === 'unbid' || bidFilter === 'bidded') {
      baseLoads = baseLoads.filter((l) => {
        const hasMyBid = state.bids.some((b) => {
          if (b.loadId !== l.id) return false;
          const bComp =
            b.transporterCompanyId ??
            state.users.find((u) => u.id === b.transporterId)?.companyId;
          return b.transporterId === req.auth!.sub || bComp === req.auth!.companyId;
        });
        return bidFilter === 'bidded' ? hasMyBid : !hasMyBid;
      });
    }

    let overweightExcludedCount = 0;
    if (netWeightMt > 0 && Number.isFinite(netWeightMt)) {
      const withinCap: Load[] = [];
      for (const l of baseLoads) {
        if (l.weightMt <= netWeightMt) {
          withinCap.push(l);
        } else {
          overweightExcludedCount += 1;
        }
      }
      baseLoads = withinCap;
    }

    if (requestedLengthFt !== null) {
      baseLoads = baseLoads.filter((l) => {
        const loadFt = extractLengthFt(l.vehicleType);
        if (loadFt === null) return true;
        return loadFt <= requestedLengthFt;
      });
    }

    if (funcSpec) {
      baseLoads = baseLoads.filter((l) => {
        const lFam = inferTruckBodyFamily(l.vehicleType);
        const famOk = funcSpec.families.includes(lFam);
        const text = `${l.material} ${l.handlingNotes || ''} ${l.vehicleType}`.toLowerCase();
        const kwOk = funcSpec.keywords.some((kw) => text.includes(kw));
        return famOk || kwOk;
      });
    }

    if (fromMs !== null) {
      baseLoads = baseLoads.filter((l) => new Date(l.loadingAt).getTime() >= fromMs!);
    }
    if (toMs !== null) {
      baseLoads = baseLoads.filter((l) => new Date(l.loadingAt).getTime() <= toMs!);
    }

    const scoredItems = baseLoads.map((load) => {
      const consignor = state.companies.find((c) => c.id === load.consignorId);
      const lOriginCoords = resolveHubCoords(load.originCity);
      const lDestCoords = resolveHubCoords(load.destCity);
      const loLower = load.originCity.toLowerCase();
      const ldLower = load.destCity.toLowerCase();

      const originMatches =
        !oLower ||
        loLower === oLower ||
        loLower.includes(oLower) ||
        (originQueryCoords && lOriginCoords
          ? haversineKm(originQueryCoords[0], originQueryCoords[1], lOriginCoords[0], lOriginCoords[1]) <= 45
          : false);

      const destMatches =
        !dLower ||
        ldLower === dLower ||
        ldLower.includes(dLower) ||
        (destQueryCoords && lDestCoords
          ? haversineKm(destQueryCoords[0], destQueryCoords[1], lDestCoords[0], lDestCoords[1]) <= 45
          : false);

      const reverseMatches =
        includeReturn &&
        Boolean(oLower && dLower) &&
        (loLower === dLower ||
          (destQueryCoords && lOriginCoords
            ? haversineKm(destQueryCoords[0], destQueryCoords[1], lOriginCoords[0], lOriginCoords[1]) <= 45
            : false)) &&
        (ldLower === oLower ||
          (originQueryCoords && lDestCoords
            ? haversineKm(originQueryCoords[0], originQueryCoords[1], lDestCoords[0], lDestCoords[1]) <= 45
            : false));

      let routeMatchType:
        | 'EXACT_ROUTE'
        | 'RETURN_CORRIDOR'
        | 'ORIGIN_NEARBY'
        | 'DEST_MATCH'
        | 'CORRIDOR_OPEN' = 'CORRIDOR_OPEN';
      let score = 28;
      const matchReasons: string[] = [];

      if (oLower && dLower) {
        if (originMatches && destMatches) {
          routeMatchType = 'EXACT_ROUTE';
          score += 46;
          matchReasons.push(`Direct route match: ${load.originCity} → ${load.destCity}`);
        } else if (reverseMatches) {
          routeMatchType = 'RETURN_CORRIDOR';
          score += 30;
          matchReasons.push(`Return-trip load: ${load.originCity} → ${load.destCity}`);
        } else if (originMatches) {
          routeMatchType = 'ORIGIN_NEARBY';
          score += 16;
          matchReasons.push(`Origin match near ${originCity} (dest: ${load.destCity})`);
        } else if (destMatches) {
          routeMatchType = 'DEST_MATCH';
          score += 12;
          matchReasons.push(`Drops at ${load.destCity}`);
        }
      } else if (oLower && originMatches) {
        routeMatchType = 'ORIGIN_NEARBY';
        score += 36;
        matchReasons.push(`Pickup from ${load.originCity}`);
      } else if (dLower && destMatches) {
        routeMatchType = 'DEST_MATCH';
        score += 32;
        matchReasons.push(`Unloading at ${load.destCity}`);
      } else {
        matchReasons.push(`Active corridor: ${load.originCity} → ${load.destCity}`);
      }

      let payloadUtilizationPct: number | undefined;
      if (netWeightMt > 0 && Number.isFinite(netWeightMt)) {
        payloadUtilizationPct = Math.min(100, Math.round((load.weightMt / netWeightMt) * 100));
        if (payloadUtilizationPct >= 75) {
          score += 14;
          matchReasons.push(`Optimal payload fit: ${load.weightMt}/${netWeightMt} MT (${payloadUtilizationPct}%)`);
        } else if (payloadUtilizationPct >= 45) {
          score += 9;
          matchReasons.push(`Good payload fit: ${load.weightMt}/${netWeightMt} MT (${payloadUtilizationPct}%)`);
        } else {
          score += 4;
          matchReasons.push(`Part-load fit: ${load.weightMt}/${netWeightMt} MT (${payloadUtilizationPct}%)`);
        }
      }

      if (funcSpec) {
        score += 10;
        matchReasons.push(`Matches ${funcSpec.label.split('(')[0].trim()} requirement`);
      }

      if (requestedLengthFt !== null) {
        const loadFt = extractLengthFt(load.vehicleType);
        if (loadFt === requestedLengthFt) {
          score += 8;
          matchReasons.push(`Exact ${requestedLengthFt} ft truck length match`);
        } else if (loadFt !== null && loadFt < requestedLengthFt) {
          score += 4;
          matchReasons.push(`Fits within ${requestedLengthFt} ft body (${loadFt} ft req)`);
        }
      }

      if (mLower && load.material.toLowerCase().includes(mLower)) {
        score += 10;
        matchReasons.push(`Cargo match: ${load.material}`);
      }
      if (vehicleType && vehicleType.toLowerCase() !== 'all') {
        score += 8;
        matchReasons.push(`Body requirement: ${load.vehicleType}`);
      }
      if (wheels && wheels.toLowerCase() !== 'all') {
        const loadWheels = extractWheelsLabel(load.vehicleType, load.weightMt);
        if (loadWheels.toLowerCase() === wheels.toLowerCase()) {
          score += 8;
          matchReasons.push(`${loadWheels} axle fit`);
        }
      }

      const recommendedTrucks = recommendTrucksForLoad(
        state,
        load,
        req.auth!.companyId,
        req.auth!.role,
        4
      );
      if (recommendedTrucks.some((tr) => tr.isOwnFleet && tr.bodyTypeMatched && tr.capacityFit)) {
        score += 8;
        matchReasons.push('Compatible truck ready in your fleet');
      }

      const reqFamily = inferTruckBodyFamily(load.vehicleType);
      const loadBids = state.bids.filter((b) => b.loadId === load.id);
      const myBids = loadBids
        .filter((b) => {
          const bComp =
            b.transporterCompanyId ??
            state.users.find((u) => u.id === b.transporterId)?.companyId;
          return b.transporterId === req.auth!.sub || bComp === req.auth!.companyId;
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const competingCompanies = new Set(
        loadBids
          .map(
            (b) =>
              b.transporterCompanyId ??
              state.users.find((u) => u.id === b.transporterId)?.companyId
          )
          .filter((cid) => cid && cid !== req.auth!.companyId)
      );
      return {
        load: {
          ...load,
          consignorRating: consignor?.rating ?? 4.8,
          bidCount: loadBids.length,
          myLatestBid: myBids[0],
          competingOfferCount: competingCompanies.size,
          fairnessGuardrail: computeFairnessGuardrail(state, load),
        },
        matchScore: Math.min(99, score),
        routeMatchType,
        matchReasons,
        recommendedBodySummary: `${bodyFamilyLabel(reqFamily)} · ${load.weightMt} MT min`,
        recommendedTrucks,
        payloadUtilizationPct,
      };
    });

    const exactOrReturn =
      oLower && dLower
        ? scoredItems.filter(
            (i) => i.routeMatchType === 'EXACT_ROUTE' || i.routeMatchType === 'RETURN_CORRIDOR'
          )
        : oLower
        ? scoredItems.filter((i) => i.routeMatchType === 'ORIGIN_NEARBY')
        : dLower
        ? scoredItems.filter((i) => i.routeMatchType === 'DEST_MATCH')
        : scoredItems;

    const nearbyFallback =
      oLower && dLower
        ? scoredItems.filter(
            (i) => i.routeMatchType === 'ORIGIN_NEARBY' || i.routeMatchType === 'DEST_MATCH'
          )
        : [];

    let finalItems = exactOrReturn;
    let fallbackUsed = false;
    if ((oLower || dLower) && exactOrReturn.length === 0 && nearbyFallback.length > 0) {
      finalItems = nearbyFallback;
      fallbackUsed = true;
    }

    finalItems = [...finalItems].sort((a, b) => {
      if (sort === 'highest') return b.load.budgetPaise - a.load.budgetPaise;
      if (sort === 'lowest') return a.load.budgetPaise - b.load.budgetPaise;
      if (sort === 'highest_per_km') {
        const aRate = a.load.distanceKm > 0 ? a.load.budgetPaise / a.load.distanceKm : 0;
        const bRate = b.load.distanceKm > 0 ? b.load.budgetPaise / b.load.distanceKm : 0;
        return bRate - aRate;
      }
      if (sort === 'soonest_loading') return a.load.loadingAt.localeCompare(b.load.loadingAt);
      if (sort === 'closest') return a.load.distanceKm - b.load.distanceKm;
      if (sort === 'newest') return b.load.createdAt.localeCompare(a.load.createdAt);
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
      return b.load.budgetPaise - a.load.budgetPaise;
    });

    // Build source-available trucks summary (Own Fleet vs Platform Partner Trucks) with operational condition filtering
    const engagedMap = getEngagedVehicleMap(state);
    const heldMap = getHeldVehicleMap(state);
    const partnerBids = state.partnerTruckBids ?? [];
    const reqBodyFamily =
      vehicleType && vehicleType.toLowerCase() !== 'all' ? inferTruckBodyFamily(vehicleType) : null;
    const originMatchesVehicle = (v: Vehicle) => {
      if (!oLower) return true;
      if ((v.availableCity || '').toLowerCase().includes(oLower)) return true;
      if (
        originQueryCoords &&
        typeof v.currentLat === 'number' &&
        typeof v.currentLng === 'number' &&
        haversineKm(originQueryCoords[0], originQueryCoords[1], v.currentLat, v.currentLng) <= 45
      ) {
        return true;
      }
      const profiles = getVehicleRouteProfiles(state, v);
      return profiles.some((p) => p.originCity.toLowerCase().includes(oLower));
    };

    let unloadingCount = 0;
    let underRepairCount = 0;
    let excludedUnavailableCount = 0;

    const availableTruckCandidates: Array<Record<string, unknown> & { isOwnFleet: boolean; fitScore: number; distanceFromSourceKm?: number }> = [];

    for (const v of state.vehicles) {
      if (v.kyc !== 'APPROVED' || engagedMap.has(v.id)) continue;
      const held = heldMap.get(v.id);
      if (held) continue;
      if (!originMatchesVehicle(v)) continue;

      const opStatus = effectiveOperationalStatus(v, engagedMap);
      if (opStatus !== 'AVAILABLE' || v.isAvailable === false) {
        excludedUnavailableCount += 1;
        if (opStatus === 'UNLOADING') unloadingCount += 1;
        if (opStatus === 'UNDER_REPAIR' || opStatus === 'MAINTENANCE') underRepairCount += 1;
        continue;
      }

      const vFamily = inferTruckBodyFamily(v.category);
      const wheelsLabel = extractWheelsLabel(v.category, v.capacityMt);
      const bodyTypeLabel = bodyFamilyLabel(vFamily);
      const bodyTypeMatched =
        !reqBodyFamily ||
        vFamily === reqBodyFamily ||
        v.category.toLowerCase() === vehicleType.toLowerCase();
      const capacityFit = netWeightMt > 0 ? v.capacityMt >= netWeightMt : true;
      if (wheels && wheels.toLowerCase() !== 'all' && wheelsLabel.toLowerCase() !== wheels.toLowerCase()) {
        continue;
      }

      const corridorMatch = originCity
        ? matchVehicleToCorridor(state, v, originCity, originQueryCoords, destCity, destQueryCoords)
        : {
            matched: Boolean(v.preferredDest),
            routeMatchType: 'ORIGIN_ONLY' as const,
            routeMatchScore: 20,
            matchDetail: `${v.availableCity ?? 'Origin'} → ${v.preferredDest ?? 'Open'}`,
            usualRoutes: [`${v.availableCity ?? 'Origin'} → ${v.preferredDest ?? 'Open'}`],
          };

      const distKm =
        originQueryCoords && typeof v.currentLat === 'number' && typeof v.currentLng === 'number'
          ? haversineKm(originQueryCoords[0], originQueryCoords[1], v.currentLat, v.currentLng)
          : undefined;

      const isOwnFleet = v.ownerId === req.auth!.companyId;
      const company = state.companies.find((c) => c.id === v.ownerId);
      const driver = v.driverId ? state.drivers.find((d) => d.id === v.driverId) : undefined;
      const canSeeContacts = req.auth!.role === 'ADMIN' || isOwnFleet;

      let fitScore = 36;
      const fitReasons: string[] = [];
      if (isOwnFleet) fitReasons.push('Your verified fleet');
      if (bodyTypeMatched) {
        fitScore += 24;
        fitReasons.push(`${bodyTypeLabel} · ${wheelsLabel}`);
      }
      if (capacityFit) {
        fitScore += 18;
        fitReasons.push(`${v.capacityMt} MT passing`);
      }
      if (corridorMatch.matched) {
        fitScore += 18;
        fitReasons.push(corridorMatch.matchDetail);
      }
      if (typeof distKm === 'number' && distKm <= 20) {
        fitScore += 6;
        fitReasons.push(`${distKm.toFixed(1)} km from ${originCity}`);
      }

      const relevantPartnerBids = !isOwnFleet
        ? partnerBids
            .filter(
              (pb) =>
                pb.vehicleId === v.id &&
                (pb.requesterCompanyId === req.auth!.companyId || pb.ownerCompanyId === req.auth!.companyId)
            )
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        : [];
      const latestPartnerBid =
        relevantPartnerBids.find((pb) => pb.status === 'PENDING' || pb.status === 'COUNTERED') ??
        relevantPartnerBids[0];

      availableTruckCandidates.push({
        id: v.id,
        regNo: v.regNo,
        category: v.category,
        capacityMt: v.capacityMt,
        ownerId: v.ownerId,
        ownerName: v.ownerName,
        isOwnFleet,
        availableCity: v.availableCity ?? 'Origin Hub',
        preferredDest: v.preferredDest ?? 'Any Corridor',
        currentLocationLabel: v.currentLocationLabel ?? (v.availableCity ? `${v.availableCity} Hub` : undefined),
        distanceFromSourceKm: distKm,
        routeMatched: corridorMatch.matched,
        routeMatchType: corridorMatch.routeMatchType,
        usualRoutes: corridorMatch.usualRoutes,
        bodyTypeMatched,
        capacityFit,
        materialFit: true,
        fitScore: Math.min(99, fitScore),
        fitReasons: fitReasons.slice(0, 3),
        kyc: v.kyc,
        indicativeRatePaise: v.indicativeRatePaise ?? 5000000,
        ownerRating: company?.rating ?? 4.7,
        ownerPhone: canSeeContacts ? v.ownerPhone : undefined,
        driverName: driver?.name ?? v.driverName,
        driverPhone: canSeeContacts ? (driver?.phone ?? v.driverPhone) : undefined,
        contactsLocked: !canSeeContacts,
        operationalStatus: opStatus,
        operationalStatusNote: v.operationalStatusNote,
        wheelsLabel,
        bodyTypeLabel,
        existingPartnerBidId: latestPartnerBid?.id,
        existingPartnerBidAmountPaise: latestPartnerBid?.amountPaise,
        existingPartnerBidStatus: latestPartnerBid?.status,
        existingPartnerProposedByRole: latestPartnerBid?.proposedByRole,
      });
    }

    availableTruckCandidates.sort((a, b) => {
      if (b.fitScore !== a.fitScore) return b.fitScore - a.fitScore;
      return (a.distanceFromSourceKm ?? 9999) - (b.distanceFromSourceKm ?? 9999);
    });

    const matchedOwnFleet = availableTruckCandidates.filter((t) => t.isOwnFleet).slice(0, 6);
    const matchedPartnerFleet = availableTruckCandidates.filter((t) => !t.isOwnFleet).slice(0, 6);

    const exactRouteCount = finalItems.filter((i) => i.routeMatchType === 'EXACT_ROUTE').length;
    res.json({
      originCity,
      destCity,
      vehicleType,
      material,
      netWeightMt: netWeightMt > 0 ? netWeightMt : undefined,
      functionality: functionality !== 'ANY' ? functionality : undefined,
      truckLength: truckLength || undefined,
      wheels: wheels && wheels.toLowerCase() !== 'all' ? wheels : undefined,
      overweightExcludedCount,
      exactRouteCount,
      totalCount: finalItems.length,
      fallbackUsed,
      items: finalItems,
      matchedTrucksSummary: {
        ownFleet: matchedOwnFleet,
        partnerFleet: matchedPartnerFleet,
        excludedUnavailableCount,
        unloadingCount,
        underRepairCount,
      },
    });
  });

  app.get('/api/loads/mine', requireAuth, requireRole('CONSIGNOR', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    sweepExpiredBidsWithEvents();
    const state = db.read();
    const items =
      req.auth!.role === 'ADMIN'
        ? state.loads
        : state.loads.filter((l) => l.consignorId === req.auth!.companyId);

    const enriched = items.map((l) => {
      const loadBids = state.bids
        .filter((b) => b.loadId === l.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const pendingBids = loadBids.filter((b) => b.status === 'PENDING');
      const latestPendingBid = pendingBids[pendingBids.length - 1];
      const booking = state.bookings.find((bk) => bk.loadId === l.id);
      const vehicle = booking?.vehicleId
        ? state.vehicles.find((v) => v.id === booking.vehicleId)
        : undefined;
      const trip = booking ? state.trips.find((t) => t.bookingId === booking.id) : undefined;
      return {
        ...l,
        bidCount: loadBids.length,
        pendingBidCount: pendingBids.length,
        latestPendingBid,
        bookingId: booking?.id,
        bookingCode: booking?.code,
        advancePaid: booking?.advancePaid ?? false,
        advancePercent: booking ? bookingAdvancePercent(booking) : undefined,
        vehicleId: booking?.vehicleId,
        vehicleRegNo: vehicle?.regNo,
        tripId: trip?.id,
        fairnessGuardrail: computeFairnessGuardrail(state, l),
      };
    });
    res.json(enriched);
  });

  app.get('/api/consignor/unassigned-load-matches', requireAuth, requireRole('CONSIGNOR', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    sweepExpiredBidsWithEvents();
    const state = db.read();
    const myLoads =
      req.auth!.role === 'ADMIN'
        ? state.loads
        : state.loads.filter((l) => l.consignorId === req.auth!.companyId);

    const unassignedLoads = myLoads.filter((l) => {
      if (l.status === 'DELIVERED' || l.status === 'CANCELLED' || l.status === 'IN_TRANSIT') {
        return false;
      }
      const booking = state.bookings.find((bk) => bk.loadId === l.id);
      if (l.status === 'BOOKED' && booking?.vehicleId) {
        return false;
      }
      return true;
    });

    const matches = unassignedLoads.map((l) => {
      const loadBids = state.bids
        .filter((b) => b.loadId === l.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const pendingBids = loadBids.filter((b) => b.status === 'PENDING');
      const latestPendingBid = pendingBids[pendingBids.length - 1];
      const fairnessGuardrail = computeFairnessGuardrail(state, l);
      const rawTrucks = recommendTrucksForLoad(
        state,
        l,
        req.auth!.companyId || '',
        req.auth!.role,
        5
      );
      const matchedTrucks = rawTrucks.map((trk) => {
        const companyBids = loadBids.filter((b) => {
          const u = state.users.find((usr) => usr.id === b.transporterId);
          const compId = b.transporterCompanyId ?? u?.companyId;
          return compId === trk.ownerId;
        });
        const pendingForTruck =
          [...companyBids].reverse().find((b) => b.status === 'PENDING') ||
          companyBids[companyBids.length - 1];
        return {
          ...trk,
          existingBidId: pendingForTruck?.id,
          existingBidAmountPaise: pendingForTruck?.amountPaise,
          existingBidStatus: pendingForTruck?.status,
          existingProposedByRole: pendingForTruck?.proposedByRole,
          existingBidExpiresAt: pendingForTruck?.expiresAt,
          existingAdvancePercent: pendingForTruck?.advancePercent,
          existingFreeLoadingHours: pendingForTruck?.freeLoadingHours,
          existingDetentionRatePerDayPaise: pendingForTruck?.detentionRatePerDayPaise,
          existingTermsChecklist: pendingForTruck?.termsChecklist,
        };
      });

      const booking = state.bookings.find((bk) => bk.loadId === l.id);
      return {
        load: {
          ...l,
          bidCount: loadBids.length,
          pendingBidCount: pendingBids.length,
          latestPendingBid,
          bookingId: booking?.id,
          bookingCode: booking?.code,
          advancePaid: booking?.advancePaid ?? false,
          advancePercent: booking ? bookingAdvancePercent(booking) : undefined,
          fairnessGuardrail,
        },
        fairnessGuardrail,
        bidCount: loadBids.length,
        pendingBidCount: pendingBids.length,
        latestPendingBid,
        matchedTrucks,
      };
    });

    res.json(matches);
  });

  app.get('/api/loads/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    sweepExpiredBidsWithEvents();
    const state = db.read();
    const load = state.loads.find((l) => l.id === req.params.id);
    if (!load) {
      res.status(404).json({ message: 'Load not found.' });
      return;
    }
    if (
      req.auth!.role === 'CONSIGNOR' &&
      load.consignorId !== req.auth!.companyId
    ) {
      res.status(403).json({ message: 'Cannot access another consignor load.' });
      return;
    }
    const fairnessGuardrail = computeFairnessGuardrail(state, load);
    const bids = state.bids
      .filter((b) => b.loadId === load.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((b) => {
        const u = state.users.find((usr) => usr.id === b.transporterId);
        const compId = b.transporterCompanyId ?? u?.companyId;
        const comp = compId ? state.companies.find((c) => c.id === compId) : undefined;
        return {
          ...b,
          transporterCompanyId: compId,
          transporterRating: comp?.rating ?? b.transporterRating,
          transporterReviewCount: comp?.reviewCount ?? 0,
        };
      });
    const negotiationMessages = (state.negotiationMessages ?? [])
      .filter((m) => {
        if (m.loadId !== load.id) return false;
        if (req.auth!.role === 'TRANSPORTER') {
          return m.transporterCompanyId === req.auth!.companyId;
        }
        return true;
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const competingOfferCount = new Set(
      bids.map((b) => b.transporterCompanyId).filter((cid) => cid && cid !== req.auth!.companyId)
    ).size;

    const rawBooking = state.bookings.find((bk) => bk.loadId === load.id);
    const rawVehicle = rawBooking?.vehicleId
      ? state.vehicles.find((v) => v.id === rawBooking.vehicleId)
      : undefined;
    const booking = rawBooking
      ? sanitizeBookingForViewer(
          state,
          rawBooking,
          rawVehicle,
          req.auth!.role,
          req.auth!.companyId
        )
      : undefined;
    const trip = rawBooking ? state.trips.find((t) => t.bookingId === rawBooking.id) : undefined;
    const baseBenchmark = computeMarketBenchmark(
      load.originCity,
      load.destCity,
      load.weightMt,
      load.vehicleType
    );

    const liveFixtures = state.bookings
      .map((bk) => {
        const bkLoad = state.loads.find((l) => l.id === bk.loadId);
        if (!bkLoad || bkLoad.id === load.id) return null;
        return {
          code: bk.code,
          route: `${bkLoad.originCity} → ${bkLoad.destCity}`,
          vehicleType: bkLoad.vehicleType,
          weightMt: bkLoad.weightMt,
          agreedPaise: bk.agreedPaise,
          perMtPaise: Math.round(bk.agreedPaise / Math.max(1, bkLoad.weightMt)),
          settledAt: bk.createdAt,
          isLiveBooking: true,
          sameLane:
            bkLoad.originCity.toLowerCase() === load.originCity.toLowerCase() ||
            bkLoad.destCity.toLowerCase() === load.destCity.toLowerCase(),
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .sort((a, b) => Number(b.sameLane) - Number(a.sameLane))
      .slice(0, 2)
      .map(({ sameLane: _omit, ...rest }) => rest);

    const historicalBaselineFixtures = [
      {
        code: 'IDX-2026-1041',
        route: `${load.originCity} → ${load.destCity}`,
        vehicleType: load.vehicleType,
        weightMt: load.weightMt,
        agreedPaise: Math.round(baseBenchmark.midPaise * 0.98),
        perMtPaise: Math.round((baseBenchmark.midPaise * 0.98) / Math.max(1, load.weightMt)),
        settledAt: new Date(Date.now() - 11 * 86400000).toISOString(),
        isLiveBooking: false,
      },
      {
        code: 'IDX-2026-0987',
        route: `${load.originCity} → ${load.destCity}`,
        vehicleType: load.vehicleType,
        weightMt: Math.max(10, Math.round(load.weightMt - 2)),
        agreedPaise: Math.round(
          baseBenchmark.perMtMidPaise * 1.03 * Math.max(10, Math.round(load.weightMt - 2))
        ),
        perMtPaise: Math.round(baseBenchmark.perMtMidPaise * 1.03),
        settledAt: new Date(Date.now() - 24 * 86400000).toISOString(),
        isLiveBooking: false,
      },
    ];

    const marketBenchmark = {
      ...baseBenchmark,
      recentFixtures: [...liveFixtures, ...historicalBaselineFixtures].slice(0, 4),
    };
    const visibleBids =
      req.auth!.role === 'TRANSPORTER'
        ? bids.filter(
            (b) =>
              b.transporterId === req.auth!.sub ||
              (req.auth!.companyId && b.transporterCompanyId === req.auth!.companyId)
          )
        : bids;

    res.json({
      load: { ...load, competingOfferCount, bidCount: bids.length, fairnessGuardrail },
      bids: visibleBids,
      booking,
      tripId: trip?.id,
      marketBenchmark,
      fairnessGuardrail,
      negotiationMessages,
    });
  });

  app.post('/api/loads/:id/smart-bid-suggestion', requireAuth, requireRole('CONSIGNOR', 'TRANSPORTER', 'ADMIN'), async (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const load = state.loads.find((l) => l.id === req.params.id);
    if (!load) {
      res.status(404).json({ message: 'Load not found.' });
      return;
    }
    if (req.auth!.role === 'CONSIGNOR' && load.consignorId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Cannot request AI negotiation coaching for another consignor load.' });
      return;
    }

    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey || geminiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({
        message: 'GEMINI_API_KEY is not configured in server secrets. Configure GEMINI_API_KEY in Settings > Secrets for live AI Bid Suggestions.',
      });
      return;
    }

    const guardrail = computeFairnessGuardrail(state, load);
    const activeThreadCompanyId =
      req.auth!.role === 'TRANSPORTER'
        ? req.auth!.companyId
        : req.body?.transporterCompanyId
        ? String(req.body.transporterCompanyId).trim()
        : undefined;

    const threadBids = state.bids
      .filter((b) => {
        if (b.loadId !== load.id) return false;
        if (!activeThreadCompanyId) return true;
        return (
          b.transporterCompanyId === activeThreadCompanyId ||
          state.users.find((u) => u.id === b.transporterId)?.companyId === activeThreadCompanyId
        );
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const latestBid = threadBids[0];

    try {
      const ai = new GoogleGenAI({
        apiKey: geminiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const promptContext = {
        viewerRole: req.auth!.role,
        corridor: `${load.originCity} -> ${load.destCity}`,
        distanceKm: guardrail.distanceKm,
        material: load.material,
        weightMt: load.weightMt,
        vehicleType: load.vehicleType,
        consignorTargetBudgetInr: Math.round(load.budgetPaise / 100),
        fairnessGuardrail: {
          floorInr: Math.round(guardrail.floorPaise / 100),
          fairLowInr: Math.round(guardrail.fairLowPaise / 100),
          fairMidInr: Math.round(guardrail.fairMidPaise / 100),
          fairHighInr: Math.round(guardrail.fairHighPaise / 100),
          ceilingInr: Math.round(guardrail.ceilingPaise / 100),
          winWinLowInr: Math.round(guardrail.suggestedWinWinLowPaise / 100),
          winWinHighInr: Math.round(guardrail.suggestedWinWinHighPaise / 100),
          dieselRefInrPerLitre: guardrail.dieselRefInrPerLitre,
          loadToTruckRatio: guardrail.loadToTruckRatio,
          corridorDemandSignal: guardrail.corridorDemandSignal,
        },
        latestOffer: latestBid
          ? {
              proposedByRole: latestBid.proposedByRole,
              amountInr: Math.round(latestBid.amountPaise / 100),
              advancePercent: latestBid.advancePercent ?? 15,
              detentionRatePerDayInr: Math.round((latestBid.detentionRatePerDayPaise ?? 250000) / 100),
              freeLoadingHours: latestBid.freeLoadingHours ?? 24,
              status: latestBid.status,
            }
          : null,
      };

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Generate an actionable win-win freight rate, stand/detention clause recommendation, and concise negotiation reply for this Indian B2B freight deal:\n${JSON.stringify(promptContext, null, 2)}`,
        config: {
          systemInstruction: `You are an Indian B2B road freight pricing & negotiation advisor for Golden Wheels Roadlines.
Rules:
1. Return strictly valid JSON matching the schema. All monetary fields in this response are whole INR amounts (NOT paise) inside recommendedRateInr, winWinRangeLowInr, winWinRangeHighInr, and suggestedDetentionPerDayInr.
2. Keep recommendedRateInr strictly within floorInr..ceilingInr and prefer the win-win convergence band.
3. Recommend realistic Indian commercial stand terms: freeLoadingHours between 12 and 48 (typical 24), suggestedDetentionPerDayInr between 1500 and 5000, suggestedAdvancePercent between 10 and 30.
4. Write 2-3 crisp negotiationTips tailored to the viewerRole (${req.auth!.role}) and a polite, concrete 1-2 sentence recommendedReplyText ready to send in live chat.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              recommendedRateInr: { type: Type.INTEGER },
              winWinRangeLowInr: { type: Type.INTEGER },
              winWinRangeHighInr: { type: Type.INTEGER },
              suggestedAdvancePercent: { type: Type.INTEGER },
              suggestedDetentionPerDayInr: { type: Type.INTEGER },
              suggestedFreeLoadingHours: { type: Type.INTEGER },
              fairnessVerdict: { type: Type.STRING },
              negotiationTips: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              recommendedReplyText: { type: Type.STRING },
            },
            required: [
              'recommendedRateInr',
              'winWinRangeLowInr',
              'winWinRangeHighInr',
              'suggestedAdvancePercent',
              'suggestedDetentionPerDayInr',
              'suggestedFreeLoadingHours',
              'fairnessVerdict',
              'negotiationTips',
              'recommendedReplyText',
            ],
          },
        },
      });

      const parsed = JSON.parse(response.text?.trim() || '{}') as Record<string, unknown>;
      const toSafePaise = (inrRaw: unknown, fallbackPaise: number) => {
        const n = Number(inrRaw);
        return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : fallbackPaise;
      };
      const recommendedRatePaise = Math.max(
        guardrail.floorPaise,
        Math.min(guardrail.ceilingPaise, toSafePaise(parsed.recommendedRateInr, guardrail.suggestedBidPaise))
      );
      const winWinRangeLowPaise = Math.max(
        guardrail.floorPaise,
        toSafePaise(parsed.winWinRangeLowInr, guardrail.suggestedWinWinLowPaise)
      );
      const winWinRangeHighPaise = Math.min(
        guardrail.ceilingPaise,
        Math.max(winWinRangeLowPaise, toSafePaise(parsed.winWinRangeHighInr, guardrail.suggestedWinWinHighPaise))
      );
      const suggestedAdvancePercent = Math.max(
        1,
        Math.min(100, Math.round(Number(parsed.suggestedAdvancePercent) || 15))
      );
      const suggestedDetentionPerDayPaise = Math.max(
        0,
        Math.min(2500000, toSafePaise(parsed.suggestedDetentionPerDayInr, 250000))
      );
      const suggestedFreeLoadingHours = Math.max(
        2,
        Math.min(168, Math.round(Number(parsed.suggestedFreeLoadingHours) || 24))
      );

      const suggestion: SmartBidSuggestion = {
        model: 'gemini-4-hydrogen',
        recommendedRatePaise,
        winWinRangeLowPaise,
        winWinRangeHighPaise,
        suggestedAdvancePercent,
        suggestedDetentionPerDayPaise,
        suggestedFreeLoadingHours,
        fairnessVerdict: String(parsed.fairnessVerdict || guardrail.rationale).trim(),
        negotiationTips: Array.isArray(parsed.negotiationTips)
          ? parsed.negotiationTips.map((t) => String(t).trim()).filter(Boolean).slice(0, 4)
          : [guardrail.rationale],
        recommendedReplyText: String(
          parsed.recommendedReplyText ||
            `We propose settling at ₹${Math.round(recommendedRatePaise / 100).toLocaleString('en-IN')} with ${suggestedAdvancePercent}% advance, ${suggestedFreeLoadingHours}h free loading/unloading, and ₹${Math.round(suggestedDetentionPerDayPaise / 100).toLocaleString('en-IN')}/day detention.`
        ).trim(),
      };

      res.json({ suggestion, guardrail });
    } catch (err) {
      console.error('Smart bid suggestion Gemini error:', err);
      res.status(502).json({
        message: 'Unable to generate Gemini Smart Bid Suggestion right now. Please verify GEMINI_API_KEY or retry.',
      });
    }
  });

  // 2-WAY LIVE NEGOTIATION CHAT ROOM MESSAGES
  app.get('/api/loads/:id/messages', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const load = state.loads.find((l) => l.id === req.params.id);
    if (!load) {
      res.status(404).json({ message: 'Load not found.' });
      return;
    }
    if (req.auth!.role === 'CONSIGNOR' && load.consignorId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden.' });
      return;
    }
    const filterComp = String(req.query.transporterCompanyId || '').trim();
    const messages = (state.negotiationMessages ?? [])
      .filter((m) => {
        if (m.loadId !== load.id) return false;
        if (req.auth!.role === 'TRANSPORTER') {
          return m.transporterCompanyId === req.auth!.companyId;
        }
        if (filterComp) return m.transporterCompanyId === filterComp;
        return true;
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    res.json(messages);
  });

  app.post('/api/loads/:id/messages', requireAuth, requireRole('CONSIGNOR', 'TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const text = String(req.body?.text || '').trim().slice(0, 1000);
    const requestedCompId = req.body?.transporterCompanyId
      ? String(req.body.transporterCompanyId).trim()
      : undefined;
    const termsChecklist = Array.isArray(req.body?.termsChecklist)
      ? req.body.termsChecklist.map((t: unknown) => String(t).trim()).filter(Boolean).slice(0, 12)
      : undefined;
    const vehicleRegNo = req.body?.vehicleRegNo
      ? String(req.body.vehicleRegNo).trim().slice(0, 32)
      : undefined;

    if (!text) {
      res.status(400).json({ message: 'Message text is required.' });
      return;
    }

    const out = db.transaction((state) => {
      const load = state.loads.find((l) => l.id === req.params.id);
      if (!load) return { status: 404, message: 'Load not found.' };
      if (req.auth!.role === 'CONSIGNOR' && load.consignorId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.' };
      }

      const actor = state.users.find((u) => u.id === req.auth!.sub);
      const actorCompany = state.companies.find((c) => c.id === req.auth!.companyId);

      let targetTransporterCompanyId = req.auth!.companyId;
      if (req.auth!.role !== 'TRANSPORTER') {
        if (requestedCompId) {
          targetTransporterCompanyId = requestedCompId;
        } else {
          const latestBid = [...state.bids]
            .reverse()
            .find((b) => b.loadId === load.id);
          const u = latestBid
            ? state.users.find((usr) => usr.id === latestBid.transporterId)
            : undefined;
          targetTransporterCompanyId =
            latestBid?.transporterCompanyId ?? u?.companyId ?? '';
        }
        if (!targetTransporterCompanyId) {
          return {
            status: 400,
            message: 'Select a transporter bid thread before sending a negotiation chat message.',
          };
        }
      }

      const targetCompany = state.companies.find((c) => c.id === targetTransporterCompanyId);
      const msg: NegotiationMessage = {
        id: `nmsg-${crypto.randomUUID().slice(0, 8)}`,
        loadId: load.id,
        transporterCompanyId: targetTransporterCompanyId,
        transporterName: targetCompany?.name || actorCompany?.name || 'Transporter',
        senderId: req.auth!.sub,
        senderName: actor?.name || actorCompany?.name || 'Member',
        senderRole: req.auth!.role,
        kind: 'CHAT',
        text,
        termsChecklist,
        vehicleRegNo,
        createdAt: new Date().toISOString(),
      };
      if (!Array.isArray(state.negotiationMessages)) state.negotiationMessages = [];
      state.negotiationMessages.push(msg);

      const notif = pushNotification(state, {
        role: req.auth!.role === 'CONSIGNOR' ? 'TRANSPORTER' : 'CONSIGNOR',
        companyId:
          req.auth!.role === 'CONSIGNOR' ? targetTransporterCompanyId : load.consignorId,
        title: `Live negotiation message on ${load.code}`,
        body: `${actor?.name || actorCompany?.name}: "${text.slice(0, 120)}"`,
        category: 'BID',
        targetUrl: `/loads/${load.id}/negotiate`,
      });
      return { status: 201, msg, notif };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('negotiation:message', out.msg);
    broadcastEvent('notification:new', out.notif);
    res.status(201).json(out.msg);
  });

  app.post('/api/loads', requireAuth, requireRole('CONSIGNOR', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const {
      factoryName,
      originCity,
      originAddress,
      destCity,
      destAddress,
      consigneeName,
      consigneePhone,
      material,
      hsn,
      weightMt,
      vehicleType,
      handlingNotes,
      budgetPaise,
      loadingAt,
      publishNow,
      onBehalfOfCompanyId,
      onBehalfOfName,
      onBehalfOfPhone,
      onBehalfOfRole,
      ewayBillNumber,
      ewayBillValidUntil,
    } = req.body ?? {};

    if (!originCity || !destCity || !material || !vehicleType) {
      res.status(400).json({ message: 'Origin, destination, material, and vehicle type are required.' });
      return;
    }
    const weight = Number(weightMt);
    const budget = Math.round(Number(budgetPaise));
    if (!Number.isFinite(weight) || weight <= 0 || !Number.isInteger(budget) || budget <= 0) {
      res.status(400).json({ message: 'Valid positive weight and integer paise budget required.' });
      return;
    }

    const normalizedBehalfPhone = onBehalfOfPhone ? normalizeIndianPhone(String(onBehalfOfPhone)) : undefined;
    if (onBehalfOfPhone && !normalizedBehalfPhone) {
      res.status(400).json({ message: 'Enter a valid 10-digit Indian mobile number for the partner.' });
      return;
    }
    const normalizedConsigneePhone = consigneePhone ? normalizeIndianPhone(String(consigneePhone)) : undefined;
    if (consigneePhone && String(consigneePhone).trim() !== '' && !normalizedConsigneePhone) {
      res.status(400).json({ message: 'Enter a valid 10-digit Indian mobile number for the consignee.' });
      return;
    }

    const estDist = estimateDistance(String(originCity), String(destCity));
    let initialEwbFields: Partial<Load> = {};
    if (ewayBillNumber && String(ewayBillNumber).trim() !== '') {
      const ewbEval = evaluateEwayBill(
        String(ewayBillNumber),
        estDist,
        ewayBillValidUntil ? String(ewayBillValidUntil) : undefined,
        true
      );
      if (!ewbEval.ok) {
        res.status(400).json({ message: ewbEval.message });
        return;
      }
      initialEwbFields = {
        ewayBillNumber: ewbEval.ewayBillNumber,
        ewayBillStatus: ewbEval.ewayBillStatus,
        ewayBillValidUntil: ewbEval.ewayBillValidUntil,
        ewayBillCheckedAt: ewbEval.ewayBillCheckedAt,
        ewayBillSource: ewbEval.ewayBillSource,
        ewayBillNote: ewbEval.ewayBillNote,
      };
    }

    const result = db.transaction((state) => {
      const now = new Date().toISOString();
      let targetCompany = state.companies.find((c) => c.id === req.auth!.companyId);

      if (req.auth!.role === 'ADMIN') {
        if (onBehalfOfCompanyId && onBehalfOfCompanyId !== '__NEW__') {
          const picked = state.companies.find((c) => c.id === String(onBehalfOfCompanyId));
          if (picked) targetCompany = picked;
        } else if (onBehalfOfName || normalizedBehalfPhone) {
          const existingUser = normalizedBehalfPhone
            ? state.users.find((u) => u.phone === normalizedBehalfPhone)
            : undefined;
          if (existingUser) {
            targetCompany = state.companies.find((c) => c.id === existingUser.companyId) ?? targetCompany;
          } else {
            const partnerRole: Role = onBehalfOfRole === 'CONSIGNOR' ? 'CONSIGNOR' : 'TRANSPORTER';
            const compId = `comp-${crypto.randomUUID().slice(0, 8)}`;
            const compName = String(onBehalfOfName || 'Partner Fleet & Cargo').trim();
            targetCompany = {
              id: compId,
              name: compName,
              gstin: '',
              pan: '',
              city: String(originCity).trim(),
              kyc: 'APPROVED',
              rating: 4.6,
              createdAt: now,
            };
            state.companies.push(targetCompany);
            if (normalizedBehalfPhone) {
              state.users.push({
                id: `user-${crypto.randomUUID().slice(0, 8)}`,
                phone: normalizedBehalfPhone,
                name: compName,
                role: partnerRole,
                companyId: compId,
                createdAt: now,
              });
            }
          }
        }
      }

      const seq = String(425 + state.loads.length).padStart(5, '0');
      const load: Load = {
        id: `load-${crypto.randomUUID().slice(0, 8)}`,
        code: `GW-2026-${seq}`,
        consignorId: targetCompany?.id ?? req.auth!.companyId,
        consignorName: targetCompany?.name ?? 'Consignor',
        factoryName: factoryName ? String(factoryName).trim().slice(0, 120) : undefined,
        originCity: String(originCity).trim(),
        originAddress: String(originAddress || originCity).trim(),
        destCity: String(destCity).trim(),
        destAddress: String(destAddress || destCity).trim(),
        consigneeName: consigneeName ? String(consigneeName).trim().slice(0, 120) : undefined,
        consigneePhone: normalizedConsigneePhone ?? undefined,
        distanceKm: estDist,
        material: String(material).trim(),
        hsn: String(hsn || '7208').trim(),
        weightMt: weight,
        vehicleType: String(vehicleType).trim(),
        handlingNotes: handlingNotes ? String(handlingNotes).trim() : undefined,
        budgetPaise: budget,
        loadingAt: loadingAt ? new Date(loadingAt).toISOString() : new Date(Date.now() + 86400000).toISOString(),
        status: publishNow ? 'OPEN' : 'DRAFT',
        ...initialEwbFields,
        createdAt: now,
      };
      state.loads.unshift(load);

      if (req.auth!.role === 'ADMIN') {
        const actor = state.users.find((u) => u.id === req.auth!.sub);
        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: actor?.name ?? 'Admin',
          action: 'ADMIN_ADDED_LOAD_ON_BEHALF',
          entity: 'Load',
          entityId: load.id,
          meta: {
            code: load.code,
            onBehalfOfCompanyId: load.consignorId,
            onBehalfOfName: load.consignorName,
            status: load.status,
          },
          createdAt: now,
        });
      }

      const routeMatches = load.status === 'OPEN' ? notifyMatchingTransporters(state, load) : [];
      return { load, routeMatches };
    });

    if (result.load.status === 'OPEN') {
      broadcastEvent('load:new', result.load);
      for (const m of result.routeMatches) {
        broadcastEvent('notification:new', m.notification);
        const matchPayload = {
          load: result.load,
          companyId: m.companyId,
          reasons: m.reasons,
          matchSource: m.matchSource,
          matchedRouteId: m.matchedRouteId,
          matchedRouteLabel: m.matchedRouteLabel,
          matchedVehicles: m.matchedVehicles,
          registeredSourceCity: m.registeredSourceCity,
          pushEnabled: m.pushEnabled,
          notificationId: m.notification.id,
        };
        broadcastEvent('load:matched', matchPayload);
        if (m.matchedVehicles.length > 0) {
          broadcastEvent('fleet:load-matched', matchPayload);
        }
      }
    }
    res.status(201).json(result.load);
  });

  app.post('/api/loads/:id/publish', requireAuth, requireRole('CONSIGNOR', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const out = db.transaction((state) => {
      const load = state.loads.find((l) => l.id === req.params.id);
      if (!load) return { status: 404, message: 'Load not found.' };
      if (req.auth!.role !== 'ADMIN' && load.consignorId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.' };
      }
      if (load.status !== 'DRAFT') return { status: 409, message: 'Only drafts can be published.' };
      load.status = 'OPEN';
      const routeMatches = notifyMatchingTransporters(state, load);
      return { status: 200, load, routeMatches };
    });
    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('load:new', out.load);
    for (const m of out.routeMatches) {
      broadcastEvent('notification:new', m.notification);
      const matchPayload = {
        load: out.load,
        companyId: m.companyId,
        reasons: m.reasons,
        matchSource: m.matchSource,
        matchedRouteId: m.matchedRouteId,
        matchedRouteLabel: m.matchedRouteLabel,
        matchedVehicles: m.matchedVehicles,
        registeredSourceCity: m.registeredSourceCity,
        pushEnabled: m.pushEnabled,
        notificationId: m.notification.id,
      };
      broadcastEvent('load:matched', matchPayload);
      if (m.matchedVehicles.length > 0) {
        broadcastEvent('fleet:load-matched', matchPayload);
      }
    }
    res.json(out.load);
  });

  app.patch('/api/loads/:id/eway-bill', requireAuth, requireRole('CONSIGNOR', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const stateCheck = db.read();
    const existingLoad = stateCheck.loads.find((l) => l.id === req.params.id);
    if (!existingLoad) {
      res.status(404).json({ message: 'Load not found.' });
      return;
    }
    if (req.auth!.role === 'CONSIGNOR' && existingLoad.consignorId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden: cannot modify E-Way Bill on another consignor load.' });
      return;
    }

    const unlink = Boolean(req.body?.unlink);
    if (unlink) {
      const updated = db.transaction((state) => {
        const load = state.loads.find((l) => l.id === req.params.id)!;
        const actor = state.users.find((u) => u.id === req.auth!.sub);
        const now = new Date().toISOString();
        load.ewayBillNumber = undefined;
        load.ewayBillStatus = 'NOT_LINKED';
        load.ewayBillValidUntil = undefined;
        load.ewayBillCheckedAt = undefined;
        load.ewayBillSource = undefined;
        load.ewayBillNote = 'E-Way Bill unlinked by consignor.';
        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: actor?.name ?? 'Consignor',
          action: 'EWAY_BILL_UNLINKED',
          entity: 'Load',
          entityId: load.id,
          meta: { loadCode: load.code },
          createdAt: now,
        });
        return load;
      });
      broadcastEvent('booking:updated', { loadId: updated.id });
      res.json({ load: updated });
      return;
    }

    const rawNumber = String(req.body?.ewayBillNumber ?? '');
    const validUntil = req.body?.validUntil ? String(req.body.validUntil) : undefined;
    const validateNow = req.body?.validateNow !== false;
    const evaluation = evaluateEwayBill(rawNumber, existingLoad.distanceKm, validUntil, validateNow);
    if (!evaluation.ok) {
      res.status(400).json({ message: evaluation.message });
      return;
    }

    const updated = db.transaction((state) => {
      const load = state.loads.find((l) => l.id === req.params.id)!;
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      const now = new Date().toISOString();
      load.ewayBillNumber = evaluation.ewayBillNumber;
      load.ewayBillStatus = evaluation.ewayBillStatus;
      load.ewayBillValidUntil = evaluation.ewayBillValidUntil;
      load.ewayBillCheckedAt = evaluation.ewayBillCheckedAt;
      load.ewayBillSource = evaluation.ewayBillSource;
      load.ewayBillNote = evaluation.ewayBillNote;
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Consignor',
        action:
          evaluation.ewayBillStatus === 'VALIDATED'
            ? 'EWAY_BILL_VALIDATED'
            : 'EWAY_BILL_LINKED',
        entity: 'Load',
        entityId: load.id,
        meta: {
          loadCode: load.code,
          ewayBillNumber: load.ewayBillNumber,
          ewayBillStatus: load.ewayBillStatus,
        },
        createdAt: now,
      });
      return load;
    });

    broadcastEvent('booking:updated', { loadId: updated.id });
    res.json({ load: updated });
  });

  app.post('/api/loads/:id/eway-bill/validate', requireAuth, requireRole('CONSIGNOR', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const stateCheck = db.read();
    const existingLoad = stateCheck.loads.find((l) => l.id === req.params.id);
    if (!existingLoad) {
      res.status(404).json({ message: 'Load not found.' });
      return;
    }
    if (req.auth!.role === 'CONSIGNOR' && existingLoad.consignorId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden: cannot validate E-Way Bill on another consignor load.' });
      return;
    }
    if (!existingLoad.ewayBillNumber) {
      res.status(400).json({ message: 'No E-Way Bill number linked to this load yet.' });
      return;
    }

    const evaluation = evaluateEwayBill(
      existingLoad.ewayBillNumber,
      existingLoad.distanceKm,
      existingLoad.ewayBillValidUntil,
      true
    );
    if (!evaluation.ok) {
      res.status(400).json({ message: evaluation.message });
      return;
    }

    const updated = db.transaction((state) => {
      const load = state.loads.find((l) => l.id === req.params.id)!;
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      const now = new Date().toISOString();
      load.ewayBillStatus = evaluation.ewayBillStatus;
      load.ewayBillValidUntil = evaluation.ewayBillValidUntil;
      load.ewayBillCheckedAt = evaluation.ewayBillCheckedAt;
      load.ewayBillSource = evaluation.ewayBillSource;
      load.ewayBillNote = evaluation.ewayBillNote;
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Consignor',
        action: 'EWAY_BILL_REVALIDATED',
        entity: 'Load',
        entityId: load.id,
        meta: {
          loadCode: load.code,
          ewayBillNumber: load.ewayBillNumber,
          ewayBillStatus: load.ewayBillStatus,
        },
        createdAt: now,
      });
      return load;
    });

    broadcastEvent('booking:updated', { loadId: updated.id });
    res.json({ load: updated });
  });

  // BIDS & NEGOTIATION
  app.post('/api/loads/:id/bids', requireAuth, requireRole('TRANSPORTER'), (req: AuthedRequest, res: Response) => {
    const amountPaise = Math.round(Number(req.body?.amountPaise));
    const advParsed = parseAdvancePercent(req.body?.advancePercent, 15);
    const valParsed = parseValidityHours(req.body?.validityHours, 4);
    const detParsed = parseDetentionPaise(req.body?.detentionRatePerDayPaise, 250000);
    const freeParsed = parseFreeLoadingHours(req.body?.freeLoadingHours, 24);
    const holdVehicleReq = Boolean(req.body?.holdVehicle);
    const note = req.body?.note ? String(req.body.note).trim() : undefined;
    const requestedVehicleId = req.body?.vehicleId ? String(req.body.vehicleId).trim() : undefined;
    const termsChecklist = Array.isArray(req.body?.termsChecklist)
      ? req.body.termsChecklist.map((t: unknown) => String(t).trim()).filter(Boolean).slice(0, 12)
      : undefined;

    if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
      res.status(400).json({ message: 'Positive integer paise bid amount required.' });
      return;
    }
    if (!advParsed.ok) {
      res.status(400).json({ message: advParsed.message });
      return;
    }
    if (!valParsed.ok) {
      res.status(400).json({ message: valParsed.message });
      return;
    }
    if (!detParsed.ok) {
      res.status(400).json({ message: detParsed.message });
      return;
    }
    if (!freeParsed.ok) {
      res.status(400).json({ message: freeParsed.message });
      return;
    }

    const out = db.transaction((state) => {
      const expiredSweep = expireStaleBidsForState(state);
      const company = state.companies.find((c) => c.id === req.auth!.companyId);
      if (!company || company.kyc !== 'APPROVED') {
        return { status: 403, message: 'Company KYC must be APPROVED before placing bids.', expiredSweep };
      }
      const load = state.loads.find((l) => l.id === req.params.id);
      if (!load) return { status: 404, message: 'Load not found.', expiredSweep };
      if (load.status !== 'OPEN' && load.status !== 'NEGOTIATING') {
        return { status: 409, message: 'Load is no longer accepting bids.', expiredSweep };
      }

      let proposedVehicleId: string | undefined;
      let proposedVehicleRegNo: string | undefined;
      if (requestedVehicleId) {
        const veh = state.vehicles.find((v) => v.id === requestedVehicleId);
        if (!veh) return { status: 404, message: 'Selected vehicle not found.', expiredSweep };
        if (veh.ownerId !== req.auth!.companyId) {
          return { status: 403, message: 'Selected vehicle belongs to another company.', expiredSweep };
        }
        const engagedMap = getEngagedVehicleMap(state);
        const engaged = engagedMap.get(veh.id);
        if (engaged) {
          return {
            status: 409,
            message: `Vehicle ${veh.regNo} is currently engaged on ${engaged.bookingCode} (${engaged.route}).`,
            expiredSweep,
          };
        }
        if (holdVehicleReq) {
          const heldMap = getHeldVehicleMap(state);
          const held = heldMap.get(veh.id);
          if (held && held.loadId !== load.id) {
            return {
              status: 409,
              message: `Vehicle ${veh.regNo} is currently soft-held on active quote ${held.loadCode || held.loadId} until ${new Date(held.heldUntil).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}.`,
              expiredSweep,
            };
          }
        }
        proposedVehicleId = veh.id;
        proposedVehicleRegNo = veh.regNo;
      }

      const holdVehicle = Boolean(holdVehicleReq && proposedVehicleId);
      const guardrail = computeFairnessGuardrail(state, load);
      const fairness = classifyOfferFairnessBand(guardrail, amountPaise);
      load.status = 'NEGOTIATING';
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
      const expiresAt = new Date(nowMs + valParsed.value * 3600000).toISOString();

      const bid: Bid = {
        id: `bid-${crypto.randomUUID().slice(0, 8)}`,
        loadId: load.id,
        transporterId: req.auth!.sub,
        transporterCompanyId: req.auth!.companyId,
        transporterName: company.name,
        transporterRating: company.rating,
        proposedByRole: 'TRANSPORTER',
        amountPaise,
        advancePercent: advParsed.value,
        detentionRatePerDayPaise: detParsed.value,
        freeLoadingHours: freeParsed.value,
        validityHours: valParsed.value,
        expiresAt,
        holdVehicle,
        fairnessStatus: fairness.status,
        fairnessReason: fairness.reason,
        proposedVehicleId,
        proposedVehicleRegNo,
        termsChecklist,
        status: 'PENDING',
        note,
        createdAt: now,
      };
      state.bids.push(bid);

      const actor = state.users.find((u) => u.id === req.auth!.sub);
      if (!Array.isArray(state.negotiationMessages)) state.negotiationMessages = [];
      const offerMsg: NegotiationMessage = {
        id: `nmsg-${crypto.randomUUID().slice(0, 8)}`,
        loadId: load.id,
        transporterCompanyId: req.auth!.companyId,
        transporterName: company.name,
        senderId: req.auth!.sub,
        senderName: actor?.name || company.name,
        senderRole: 'TRANSPORTER',
        kind: 'OFFER_EVENT',
        text:
          note ||
          `Quoted ₹${Math.round(amountPaise / 100).toLocaleString('en-IN')} (${advParsed.value}% advance · ${freeParsed.value}h free loading · ₹${Math.round(detParsed.value / 100).toLocaleString('en-IN')}/day detention · ${valParsed.value}h validity)`,
        amountPaise,
        advancePercent: advParsed.value,
        detentionRatePerDayPaise: detParsed.value,
        freeLoadingHours: freeParsed.value,
        expiresAt,
        termsChecklist,
        vehicleRegNo: proposedVehicleRegNo,
        createdAt: now,
      };
      state.negotiationMessages.push(offerMsg);

      const notif = pushNotification(state, {
        role: 'CONSIGNOR',
        companyId: load.consignorId,
        title: `New bid on ${load.code}`,
        body: `${company.name} quoted ₹${Math.round(amountPaise / 100).toLocaleString('en-IN')} (${advParsed.value}% adv · ${freeParsed.value}h free · ${valParsed.value}h valid) on ${load.originCity} → ${load.destCity}.`,
        category: 'BID',
        targetUrl: `/loads/${load.id}/negotiate`,
      });
      return { status: 201, bid, offerMsg, notif, expiredSweep };
    });

    if ('expiredSweep' in out && out.expiredSweep) {
      broadcastExpiredSweep(out.expiredSweep);
    }
    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('bid:new', out.bid);
    broadcastEvent('negotiation:message', out.offerMsg);
    broadcastEvent('notification:new', out.notif);
    res.status(201).json(out.bid);
  });

  app.post('/api/bids/:id/counter', requireAuth, requireRole('CONSIGNOR', 'TRANSPORTER'), (req: AuthedRequest, res: Response) => {
    const amountPaise = Math.round(Number(req.body?.amountPaise));
    const hasCustomAdv =
      req.body?.advancePercent !== undefined &&
      req.body?.advancePercent !== null &&
      req.body?.advancePercent !== '';
    const advParsed = hasCustomAdv ? parseAdvancePercent(req.body?.advancePercent, 15) : null;
    const hasValidity =
      req.body?.validityHours !== undefined &&
      req.body?.validityHours !== null &&
      req.body?.validityHours !== '';
    const valParsed = hasValidity ? parseValidityHours(req.body?.validityHours, 4) : null;
    const hasDetention =
      req.body?.detentionRatePerDayPaise !== undefined &&
      req.body?.detentionRatePerDayPaise !== null &&
      req.body?.detentionRatePerDayPaise !== '';
    const detParsed = hasDetention ? parseDetentionPaise(req.body?.detentionRatePerDayPaise, 250000) : null;
    const hasFreeHours =
      req.body?.freeLoadingHours !== undefined &&
      req.body?.freeLoadingHours !== null &&
      req.body?.freeLoadingHours !== '';
    const freeParsed = hasFreeHours ? parseFreeLoadingHours(req.body?.freeLoadingHours, 24) : null;
    const holdVehicleReq = req.body?.holdVehicle !== undefined ? Boolean(req.body.holdVehicle) : undefined;
    const note = req.body?.note ? String(req.body.note).trim() : undefined;
    const requestedVehicleId = req.body?.vehicleId ? String(req.body.vehicleId).trim() : undefined;
    const termsChecklist = Array.isArray(req.body?.termsChecklist)
      ? req.body.termsChecklist.map((t: unknown) => String(t).trim()).filter(Boolean).slice(0, 12)
      : undefined;

    if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
      res.status(400).json({ message: 'Valid counteroffer amount required.' });
      return;
    }
    if (advParsed && !advParsed.ok) {
      res.status(400).json({ message: advParsed.message });
      return;
    }
    if (valParsed && !valParsed.ok) {
      res.status(400).json({ message: valParsed.message });
      return;
    }
    if (detParsed && !detParsed.ok) {
      res.status(400).json({ message: detParsed.message });
      return;
    }
    if (freeParsed && !freeParsed.ok) {
      res.status(400).json({ message: freeParsed.message });
      return;
    }

    const out = db.transaction((state) => {
      const expiredSweep = expireStaleBidsForState(state);
      const parent = state.bids.find((b) => b.id === req.params.id);
      if (!parent) return { status: 404, message: 'Bid not found.', expiredSweep };
      const load = state.loads.find((l) => l.id === parent.loadId);
      if (!load) return { status: 404, message: 'Load not found.', expiredSweep };
      if (load.status !== 'OPEN' && load.status !== 'NEGOTIATING') {
        return { status: 409, message: 'Load negotiation is closed.', expiredSweep };
      }

      const parentUser = state.users.find((u) => u.id === parent.transporterId);
      const parentCompanyId = parent.transporterCompanyId ?? parentUser?.companyId ?? '';

      if (req.auth!.role === 'CONSIGNOR' && load.consignorId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.', expiredSweep };
      }
      if (
        req.auth!.role === 'TRANSPORTER' &&
        parent.transporterId !== req.auth!.sub &&
        parentCompanyId !== req.auth!.companyId
      ) {
        return { status: 403, message: 'Forbidden: you can only counter within your own negotiation thread.', expiredSweep };
      }

      let proposedVehicleId = parent.proposedVehicleId;
      let proposedVehicleRegNo = parent.proposedVehicleRegNo;
      if (requestedVehicleId && req.auth!.role === 'TRANSPORTER') {
        const veh = state.vehicles.find((v) => v.id === requestedVehicleId);
        if (!veh) return { status: 404, message: 'Selected vehicle not found.', expiredSweep };
        if (veh.ownerId !== req.auth!.companyId) {
          return { status: 403, message: 'Selected vehicle belongs to another company.', expiredSweep };
        }
        const engagedMap = getEngagedVehicleMap(state);
        if (engagedMap.has(veh.id)) {
          return { status: 409, message: `Vehicle ${veh.regNo} is currently engaged on another active booking.`, expiredSweep };
        }
        proposedVehicleId = veh.id;
        proposedVehicleRegNo = veh.regNo;
      }

      const counterValidityHours = valParsed && valParsed.ok ? valParsed.value : (parent.validityHours ?? 4);
      const counterDetentionPaise =
        detParsed && detParsed.ok ? detParsed.value : (parent.detentionRatePerDayPaise ?? 250000);
      const counterFreeLoadingHours =
        freeParsed && freeParsed.ok ? freeParsed.value : (parent.freeLoadingHours ?? 24);
      const counterHoldVehicle =
        req.auth!.role === 'TRANSPORTER'
          ? Boolean((holdVehicleReq ?? parent.holdVehicle) && proposedVehicleId)
          : Boolean(parent.holdVehicle && proposedVehicleId);

      if (counterHoldVehicle && proposedVehicleId) {
        const heldMap = getHeldVehicleMap(state);
        const held = heldMap.get(proposedVehicleId);
        if (held && held.loadId !== load.id) {
          return {
            status: 409,
            message: `Vehicle ${proposedVehicleRegNo} is already soft-held on active quote ${held.loadCode || held.loadId}.`,
            expiredSweep,
          };
        }
      }

      const counterAdvancePercent = advParsed && advParsed.ok ? advParsed.value : (parent.advancePercent ?? 15);
      const mergedTerms = termsChecklist ?? parent.termsChecklist;
      if (parent.status === 'PENDING') {
        parent.status = 'COUNTERED';
      }
      load.status = 'NEGOTIATING';
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
      const expiresAt = new Date(nowMs + counterValidityHours * 3600000).toISOString();
      const guardrail = computeFairnessGuardrail(state, load);
      const fairness = classifyOfferFairnessBand(guardrail, amountPaise);

      const counter: Bid = {
        id: `bid-${crypto.randomUUID().slice(0, 8)}`,
        loadId: load.id,
        transporterId: parent.transporterId,
        transporterCompanyId: parentCompanyId || undefined,
        transporterName: parent.transporterName,
        transporterRating: parent.transporterRating,
        proposedByRole: req.auth!.role === 'CONSIGNOR' ? 'CONSIGNOR' : 'TRANSPORTER',
        amountPaise,
        advancePercent: counterAdvancePercent,
        detentionRatePerDayPaise: counterDetentionPaise,
        freeLoadingHours: counterFreeLoadingHours,
        validityHours: counterValidityHours,
        expiresAt,
        holdVehicle: counterHoldVehicle,
        fairnessStatus: fairness.status,
        fairnessReason: fairness.reason,
        proposedVehicleId,
        proposedVehicleRegNo,
        termsChecklist: mergedTerms,
        status: 'PENDING',
        parentBidId: parent.id,
        note,
        createdAt: now,
      };
      state.bids.push(counter);

      const actor = state.users.find((u) => u.id === req.auth!.sub);
      if (!Array.isArray(state.negotiationMessages)) state.negotiationMessages = [];
      const offerMsg: NegotiationMessage = {
        id: `nmsg-${crypto.randomUUID().slice(0, 8)}`,
        loadId: load.id,
        transporterCompanyId: parentCompanyId,
        transporterName: parent.transporterName,
        senderId: req.auth!.sub,
        senderName: actor?.name || (req.auth!.role === 'CONSIGNOR' ? load.consignorName : parent.transporterName),
        senderRole: req.auth!.role,
        kind: 'OFFER_EVENT',
        text:
          note ||
          `Counteroffer ₹${Math.round(amountPaise / 100).toLocaleString('en-IN')} (${counterAdvancePercent}% advance · ${counterFreeLoadingHours}h free · ₹${Math.round(counterDetentionPaise / 100).toLocaleString('en-IN')}/day detention · ${counterValidityHours}h valid)`,
        amountPaise,
        advancePercent: counterAdvancePercent,
        detentionRatePerDayPaise: counterDetentionPaise,
        freeLoadingHours: counterFreeLoadingHours,
        expiresAt,
        termsChecklist: mergedTerms,
        vehicleRegNo: proposedVehicleRegNo,
        createdAt: now,
      };
      state.negotiationMessages.push(offerMsg);

      const notif = pushNotification(state, {
        role: req.auth!.role === 'CONSIGNOR' ? 'TRANSPORTER' : 'CONSIGNOR',
        companyId: req.auth!.role === 'CONSIGNOR' ? parentCompanyId : load.consignorId,
        title: `Counteroffer on ${load.code}`,
        body: `Counter ₹${Math.round(amountPaise / 100).toLocaleString('en-IN')} (${counterAdvancePercent}% adv · ${counterFreeLoadingHours}h free · ${counterValidityHours}h valid) on ${load.originCity} → ${load.destCity}.`,
        category: 'BID',
        targetUrl: `/loads/${load.id}/negotiate`,
      });
      return { status: 201, bid: counter, offerMsg, notif, expiredSweep };
    });

    if ('expiredSweep' in out && out.expiredSweep) {
      broadcastExpiredSweep(out.expiredSweep);
    }
    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('bid:new', out.bid);
    broadcastEvent('negotiation:message', out.offerMsg);
    broadcastEvent('notification:new', out.notif);
    res.status(201).json(out.bid);
  });

  app.post('/api/bids/:id/accept', requireAuth, requireRole('CONSIGNOR', 'TRANSPORTER'), (req: AuthedRequest, res: Response) => {
    const conditionsNote = req.body?.conditionsNote
      ? String(req.body.conditionsNote).trim().slice(0, 300)
      : undefined;

    const out = db.transaction((state) => {
      const expiredSweep = expireStaleBidsForState(state);
      const bid = state.bids.find((b) => b.id === req.params.id);
      if (!bid) return { status: 404, message: 'Bid not found.', expiredSweep };
      if (bid.status === 'EXPIRED') {
        return {
          status: 409,
          message: 'Quote has expired and any vehicle hold was released. Submit or request a fresh quote.',
          expiredSweep,
        };
      }
      if (bid.status !== 'PENDING') {
        return { status: 409, message: 'Only pending offers can be accepted.', expiredSweep };
      }
      const load = state.loads.find((l) => l.id === bid.loadId);
      if (!load) return { status: 404, message: 'Load not found.', expiredSweep };
      if (load.status !== 'OPEN' && load.status !== 'NEGOTIATING') {
        return { status: 409, message: 'Load is already booked or closed.', expiredSweep };
      }

      const transporterUser = state.users.find((u) => u.id === bid.transporterId);
      const transporterCompanyId = bid.transporterCompanyId ?? transporterUser?.companyId;

      if (req.auth!.role === 'CONSIGNOR') {
        if (load.consignorId !== req.auth!.companyId) {
          return { status: 403, message: 'Forbidden.', expiredSweep };
        }
        if (bid.proposedByRole === 'CONSIGNOR') {
          return {
            status: 400,
            message: 'Wait for the Fleet Owner to accept your counteroffer or direct quote.',
            expiredSweep,
          };
        }
      } else {
        // TRANSPORTER accepting a Consignor offer/counteroffer
        const matchesUser =
          bid.transporterId === req.auth!.sub ||
          (transporterCompanyId && transporterCompanyId === req.auth!.companyId);
        if (!matchesUser) {
          return { status: 403, message: 'Forbidden: bid belongs to another transporter.', expiredSweep };
        }
        if (bid.proposedByRole !== 'CONSIGNOR') {
          return {
            status: 400,
            message: 'Wait for the Consignor to accept your bid, or counteroffer.',
            expiredSweep,
          };
        }
      }

      for (const b of state.bids) {
        if (b.loadId === load.id) {
          b.status = b.id === bid.id ? 'ACCEPTED' : 'REJECTED';
        }
      }
      load.status = 'BOOKED';

      const now = new Date().toISOString();
      const ownerAcceptedImmediately = req.auth!.role === 'TRANSPORTER';
      const agreedPaise = bid.amountPaise;
      const advancePercent =
        typeof bid.advancePercent === 'number' && Number.isFinite(bid.advancePercent)
          ? Math.round(bid.advancePercent)
          : 15;
      const advancePaise = Math.round((agreedPaise * advancePercent) / 100);
      const balancePaise = agreedPaise - advancePaise;
      const seq = String(193 + state.bookings.length).padStart(4, '0');

      const engagedMap = getEngagedVehicleMap(state);
      const proposedVehicle =
        bid.proposedVehicleId && !engagedMap.has(bid.proposedVehicleId)
          ? state.vehicles.find(
              (v) => v.id === bid.proposedVehicleId && v.kyc === 'APPROVED'
            )
          : undefined;
      const proposedDriver = proposedVehicle?.driverId
        ? state.drivers.find((d) => d.id === proposedVehicle.driverId && d.status === 'VERIFIED')
        : undefined;

      const detentionRatePerDayPaise = bid.detentionRatePerDayPaise ?? 250000;
      const freeLoadingHours = bid.freeLoadingHours ?? 24;
      const checklistNote = bid.termsChecklist?.length
        ? `Agreed terms: ${bid.termsChecklist.join(', ')}.`
        : '';
      const booking: Booking = {
        id: `bk-${crypto.randomUUID().slice(0, 8)}`,
        code: `BK-2026-${seq}`,
        loadId: load.id,
        transporterCompanyId,
        transporterUserId: bid.transporterId,
        vehicleId: proposedVehicle?.id,
        driverId: proposedDriver?.id,
        driverName: proposedDriver?.name,
        driverPhone: proposedDriver?.phone,
        agreedPaise,
        advancePercent,
        advancePaise,
        balancePaise,
        detentionRatePerDayPaise,
        freeLoadingHours,
        termsChecklist: bid.termsChecklist,
        advancePaid: false,
        balanceReleased: false,
        ownerAccepted: ownerAcceptedImmediately,
        ownerAcceptedAt: ownerAcceptedImmediately ? now : undefined,
        ownerAcceptedBy: ownerAcceptedImmediately ? req.auth!.sub : undefined,
        ownerConditionsNote: ownerAcceptedImmediately
          ? conditionsNote ||
            checklistNote ||
            'Accepted Consignor bidding price & corridor booking conditions.'
          : checklistNote || undefined,
        whatsappDispatches: [
          {
            id: `wad-${crypto.randomUUID().slice(0, 8)}`,
            kind: 'BID_ACCEPTED',
            recipientRole: 'CONSIGNOR',
            recipientName: load.consignorName,
            recipientPhone: '',
            summaryTitle: `Bid Accepted (${load.code}) — Pay ${advancePercent}% Advance to Admin`,
            messagePreview: `Accepted ${bid.transporterName} at ${formatRupeesShort(agreedPaise)}. Pay ${formatRupeesShort(advancePaise)} advance to Golden Wheels Admin Escrow to connect WhatsApp & unlock contacts.`,
            createdAt: now,
          },
          {
            id: `wad-${crypto.randomUUID().slice(0, 8)}`,
            kind: 'BID_ACCEPTED',
            recipientRole: 'TRANSPORTER',
            recipientName: bid.transporterName,
            recipientPhone: proposedVehicle?.ownerPhone || '',
            summaryTitle: `Quote Accepted (${load.code})`,
            messagePreview: `Quote ${formatRupeesShort(agreedPaise)} accepted for ${load.originCity} → ${load.destCity}. Advance ${formatRupeesShort(advancePaise)} will be held by Admin & released after Factory Loading Challan upload.`,
            createdAt: now,
          },
        ],
        createdAt: now,
      };
      state.bookings.unshift(booking);

      let acceptMsg: NegotiationMessage | undefined;
      if (transporterCompanyId) {
        const actor = state.users.find((u) => u.id === req.auth!.sub);
        if (!Array.isArray(state.negotiationMessages)) state.negotiationMessages = [];
        acceptMsg = {
          id: `nmsg-${crypto.randomUUID().slice(0, 8)}`,
          loadId: load.id,
          transporterCompanyId,
          transporterName: bid.transporterName,
          senderId: req.auth!.sub,
          senderName: actor?.name || (req.auth!.role === 'CONSIGNOR' ? load.consignorName : bid.transporterName),
          senderRole: req.auth!.role,
          kind: 'OFFER_EVENT',
          text: `Offer accepted at ₹${Math.round(agreedPaise / 100).toLocaleString('en-IN')} (${advancePercent}% advance · ${freeLoadingHours}h free · ₹${Math.round(detentionRatePerDayPaise / 100).toLocaleString('en-IN')}/day detention). Booking ${booking.code} created — awaiting escrow payment.`,
          amountPaise: agreedPaise,
          advancePercent,
          detentionRatePerDayPaise,
          freeLoadingHours,
          termsChecklist: bid.termsChecklist,
          vehicleRegNo: proposedVehicle?.regNo ?? bid.proposedVehicleRegNo,
          createdAt: now,
        };
        state.negotiationMessages.push(acceptMsg);
      }

      const notif = ownerAcceptedImmediately
        ? pushNotification(state, {
            role: 'CONSIGNOR',
            companyId: load.consignorId,
            title: `Fleet Owner accepted ${booking.code} — Pay ${advancePercent}% Advance`,
            body: `${bid.transporterName} accepted ₹${Math.round(agreedPaise / 100).toLocaleString('en-IN')} (${freeLoadingHours}h free · ₹${Math.round(detentionRatePerDayPaise / 100).toLocaleString('en-IN')}/day detention). Complete ${advancePercent}% escrow advance to unlock Owner & Driver numbers.`,
            category: 'BID',
            targetUrl: `/bookings/${booking.id}/checkout`,
          })
        : pushNotification(state, {
            role: 'TRANSPORTER',
            companyId: transporterCompanyId,
            title: `Quote accepted for ${booking.code} (${advancePercent}% Advance) — Owner confirmation needed`,
            body: `Consignor accepted ₹${Math.round(agreedPaise / 100).toLocaleString('en-IN')} (${freeLoadingHours}h free · ₹${Math.round(detentionRatePerDayPaise / 100).toLocaleString('en-IN')}/day detention) for ${load.originCity} → ${load.destCity}. Confirm price & conditions in Dispatch.`,
            category: 'BID',
            targetUrl: '/transporter/dispatch',
          });

      const safeBooking = sanitizeBookingForViewer(
        state,
        booking,
        proposedVehicle,
        req.auth!.role,
        req.auth!.companyId
      );
      return { status: 201, booking: safeBooking, bid, notif, acceptMsg, expiredSweep };
    });

    if ('expiredSweep' in out && out.expiredSweep) {
      broadcastExpiredSweep(out.expiredSweep);
    }
    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('bid:accepted', { bookingId: out.booking.id, loadId: out.bid.loadId, bidId: out.bid.id });
    broadcastEvent('booking:updated', { bookingId: out.booking.id, loadId: out.bid.loadId });
    if (out.acceptMsg) broadcastEvent('negotiation:message', out.acceptMsg);
    broadcastEvent('notification:new', out.notif);
    res.status(201).json({ booking: out.booking, bid: out.bid });
  });

  app.post('/api/bids/:id/reject', requireAuth, requireRole('CONSIGNOR', 'TRANSPORTER'), (req: AuthedRequest, res: Response) => {
    const out = db.transaction((state) => {
      const expiredSweep = expireStaleBidsForState(state);
      const bid = state.bids.find((b) => b.id === req.params.id);
      if (!bid) return { status: 404, message: 'Bid not found.', expiredSweep };
      const load = state.loads.find((l) => l.id === bid.loadId);
      if (!load) return { status: 404, message: 'Load not found.', expiredSweep };
      if (req.auth!.role === 'CONSIGNOR' && load.consignorId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.', expiredSweep };
      }
      const transporterCompId =
        bid.transporterCompanyId ?? state.users.find((usr) => usr.id === bid.transporterId)?.companyId;
      if (req.auth!.role === 'TRANSPORTER') {
        if (bid.transporterId !== req.auth!.sub && transporterCompId !== req.auth!.companyId) {
          return { status: 403, message: 'Forbidden.', expiredSweep };
        }
      }
      if (bid.status === 'EXPIRED') {
        return { status: 409, message: 'Quote already expired.', expiredSweep };
      }
      if (bid.status !== 'PENDING') {
        return { status: 409, message: 'Only pending offers can be rejected.', expiredSweep };
      }

      bid.status = 'REJECTED';
      const now = new Date().toISOString();
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      let sysMsg: NegotiationMessage | undefined;
      if (transporterCompId) {
        if (!Array.isArray(state.negotiationMessages)) state.negotiationMessages = [];
        sysMsg = {
          id: `nmsg-${crypto.randomUUID().slice(0, 8)}`,
          loadId: load.id,
          transporterCompanyId: transporterCompId,
          transporterName: bid.transporterName,
          senderId: req.auth!.sub,
          senderName: actor?.name || (req.auth!.role === 'CONSIGNOR' ? load.consignorName : bid.transporterName),
          senderRole: req.auth!.role,
          kind: 'SYSTEM',
          text: `${req.auth!.role === 'CONSIGNOR' ? load.consignorName : bid.transporterName} declined the offer of ₹${Math.round(bid.amountPaise / 100).toLocaleString('en-IN')}. Send a new counteroffer to keep negotiating.`,
          amountPaise: bid.amountPaise,
          createdAt: now,
        };
        state.negotiationMessages.push(sysMsg);
      }

      const targetRole = req.auth!.role === 'CONSIGNOR' ? 'TRANSPORTER' : 'CONSIGNOR';
      const targetCompany = req.auth!.role === 'CONSIGNOR' ? transporterCompId : load.consignorId;
      const notif = targetCompany
        ? pushNotification(state, {
            role: targetRole,
            companyId: targetCompany,
            title: `Offer declined on ${load.code}`,
            body: `Offer of ₹${Math.round(bid.amountPaise / 100).toLocaleString('en-IN')} (${load.originCity} → ${load.destCity}) was declined.`,
            category: 'BID',
            targetUrl: `/loads/${load.id}/negotiate`,
          })
        : undefined;

      return { status: 200, bid, sysMsg, notif, expiredSweep };
    });

    if ('expiredSweep' in out && out.expiredSweep) {
      broadcastExpiredSweep(out.expiredSweep);
    }
    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('bid:rejected', out.bid);
    if (out.sysMsg) broadcastEvent('negotiation:message', out.sysMsg);
    if (out.notif) broadcastEvent('notification:new', out.notif);
    res.json(out.bid);
  });

  app.get('/api/bids/workspace', requireAuth, (req: AuthedRequest, res: Response) => {
    sweepExpiredBidsWithEvents();
    const state = db.read();
    const role = req.auth!.role;
    const companyId = req.auth!.companyId;
    const userId = req.auth!.sub;
    const nowMs = Date.now();
    const twoHoursMs = 2 * 3_600_000;

    type WorkspaceRow = {
      kind: 'LOAD_BID' | 'PARTNER_TRUCK_BID';
      bidId: string;
      status: Bid['status'];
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
    };

    const items: WorkspaceRow[] = [];

    // 1. Load Bids (Load <-> Transporter)
    for (const bid of state.bids) {
      const load = state.loads.find((l) => l.id === bid.loadId);
      if (!load) continue;
      const bTransCompId =
        bid.transporterCompanyId ??
        state.users.find((u) => u.id === bid.transporterId)?.companyId ??
        '';

      const belongsToViewer =
        role === 'ADMIN' ||
        (role === 'CONSIGNOR' && load.consignorId === companyId) ||
        (role === 'TRANSPORTER' && (bid.transporterId === userId || bTransCompId === companyId));
      if (!belongsToViewer) continue;

      const proposedByRole: 'CONSIGNOR' | 'TRANSPORTER' =
        bid.proposedByRole === 'CONSIGNOR' ? 'CONSIGNOR' : 'TRANSPORTER';
      const proposedByMe =
        role === 'ADMIN'
          ? false
          : role === 'CONSIGNOR'
          ? proposedByRole === 'CONSIGNOR'
          : proposedByRole === 'TRANSPORTER';

      const actionRequired =
        bid.status === 'PENDING' &&
        ((role === 'CONSIGNOR' && proposedByRole === 'TRANSPORTER') ||
          (role === 'TRANSPORTER' && proposedByRole === 'CONSIGNOR'));

      const vehicle = bid.proposedVehicleId
        ? state.vehicles.find((v) => v.id === bid.proposedVehicleId)
        : undefined;

      const counterpartyCompanyId = role === 'CONSIGNOR' ? bTransCompId : load.consignorId;
      const counterpartyName =
        role === 'CONSIGNOR' ? bid.transporterName : load.consignorName;

      items.push({
        kind: 'LOAD_BID',
        bidId: bid.id,
        status: bid.status,
        actionRequired,
        proposedByRole,
        proposedByMe,
        loadId: load.id,
        loadCode: load.code,
        material: load.material,
        weightMt: load.weightMt,
        vehicleType: load.vehicleType,
        targetBudgetPaise: load.budgetPaise,
        route: `${load.originCity} → ${load.destCity}`,
        originCity: load.originCity,
        destCity: load.destCity,
        distanceKm: load.distanceKm,
        vehicleId: vehicle?.id ?? bid.proposedVehicleId,
        vehicleRegNo: vehicle?.regNo ?? bid.proposedVehicleRegNo,
        vehicleCategory: vehicle?.category,
        counterpartyCompanyId,
        counterpartyName,
        amountPaise: bid.amountPaise,
        advancePercent: bid.advancePercent ?? 15,
        freeLoadingHours: bid.freeLoadingHours ?? 24,
        detentionRatePerDayPaise: bid.detentionRatePerDayPaise ?? 250000,
        validityHours: bid.validityHours ?? 4,
        expiresAt: bid.expiresAt,
        termsChecklist: bid.termsChecklist,
        note: bid.note,
        createdAt: bid.createdAt,
      });
    }

    // 2. Partner Truck Bids (Transporter <-> Partner Fleet Owner)
    if (role === 'TRANSPORTER' || role === 'ADMIN') {
      for (const pb of state.partnerTruckBids ?? []) {
        const belongs =
          role === 'ADMIN' ||
          pb.requesterCompanyId === companyId ||
          pb.ownerCompanyId === companyId;
        if (!belongs) continue;

        const isOwner = pb.ownerCompanyId === companyId;
        const proposedByMe = role === 'ADMIN' ? false : pb.proposedByCompanyId === companyId;
        const actionRequired =
          pb.status === 'PENDING' &&
          role === 'TRANSPORTER' &&
          pb.proposedByCompanyId !== companyId;
        const load = pb.loadId ? state.loads.find((l) => l.id === pb.loadId) : undefined;

        items.push({
          kind: 'PARTNER_TRUCK_BID',
          bidId: pb.id,
          status: pb.status,
          actionRequired,
          proposedByRole: pb.proposedByRole,
          proposedByMe,
          loadId: pb.loadId,
          loadCode: pb.loadCode ?? load?.code,
          material: load?.material,
          weightMt: load?.weightMt ?? pb.vehicleCapacityMt,
          vehicleType: pb.vehicleCategory,
          targetBudgetPaise: load?.budgetPaise,
          route: `${pb.originCity} → ${pb.destCity}`,
          originCity: pb.originCity,
          destCity: pb.destCity,
          distanceKm: load?.distanceKm ?? estimateDistance(pb.originCity, pb.destCity),
          vehicleId: pb.vehicleId,
          vehicleRegNo: pb.vehicleRegNo,
          vehicleCategory: pb.vehicleCategory,
          counterpartyCompanyId: isOwner ? pb.requesterCompanyId : pb.ownerCompanyId,
          counterpartyName: isOwner ? pb.requesterName : pb.ownerName,
          amountPaise: pb.amountPaise,
          advancePercent: pb.advancePercent ?? 15,
          freeLoadingHours: pb.freeLoadingHours ?? 24,
          detentionRatePerDayPaise: pb.detentionRatePerDayPaise ?? 250000,
          validityHours: pb.validityHours ?? 6,
          expiresAt: pb.expiresAt,
          termsChecklist: pb.termsChecklist,
          note: pb.note,
          createdAt: pb.createdAt,
        });
      }
    }

    items.sort((a, b) => {
      if (a.actionRequired !== b.actionRequired) return a.actionRequired ? -1 : 1;
      return b.createdAt.localeCompare(a.createdAt);
    });

    const pendingItems = items.filter((i) => i.status === 'PENDING');
    const actionRequiredCount = pendingItems.filter((i) => i.actionRequired).length;
    const expiringSoonCount = pendingItems.filter((i) => {
      if (!i.expiresAt) return false;
      const ms = Date.parse(i.expiresAt) - nowMs;
      return Number.isFinite(ms) && ms > 0 && ms <= twoHoursMs;
    }).length;
    const acceptedCount = items.filter((i) => i.status === 'ACCEPTED').length;
    const rejectedOrExpiredCount = items.filter(
      (i) => i.status === 'REJECTED' || i.status === 'EXPIRED'
    ).length;
    const settledTotal = acceptedCount + rejectedOrExpiredCount;
    const winRatePct = settledTotal > 0 ? Math.round((acceptedCount / settledTotal) * 100) : null;
    const activePipelinePaise = pendingItems.reduce((sum, i) => sum + i.amountPaise, 0);

    res.json({
      summary: {
        totalCount: items.length,
        pendingCount: pendingItems.length,
        actionRequiredCount,
        expiringSoonCount,
        acceptedCount,
        rejectedOrExpiredCount,
        winRatePct,
        activePipelinePaise,
      },
      items,
    });
  });

  // BOOKINGS, ASSIGNMENTS, OWNER CONDITION ACCEPTANCE, RAZORPAY CHECKOUT & WEBHOOK
  app.get('/api/bookings', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const filtered = state.bookings
      .map((bk) => {
        const load = state.loads.find((l) => l.id === bk.loadId);
        const rawVehicle = bk.vehicleId
          ? state.vehicles.find((v) => v.id === bk.vehicleId)
          : undefined;
        const trip = state.trips.find((t) => t.bookingId === bk.id);
        return { bk, load, rawVehicle, trip };
      })
      .filter((item) => {
        if (req.auth!.role === 'ADMIN') return true;
        if (req.auth!.role === 'CONSIGNOR') return item.load?.consignorId === req.auth!.companyId;
        if (req.auth!.role === 'TRANSPORTER') {
          return (
            item.bk.transporterCompanyId === req.auth!.companyId ||
            item.rawVehicle?.ownerId === req.auth!.companyId
          );
        }
        return false;
      })
      .map(({ bk, load, rawVehicle, trip }) => {
        const safeBk = sanitizeBookingForViewer(
          state,
          bk,
          rawVehicle,
          req.auth!.role,
          req.auth!.companyId
        );
        const safeVeh = sanitizeVehicleForViewer(
          rawVehicle,
          req.auth!.role,
          req.auth!.companyId,
          Boolean(safeBk.contactsUnlocked)
        );
        return { ...safeBk, load, vehicle: safeVeh, tripId: trip?.id };
      });
    res.json(filtered);
  });

  app.get('/api/bookings/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const rawBooking = state.bookings.find((bk) => bk.id === req.params.id);
    if (!rawBooking) {
      res.status(404).json({ message: 'Booking not found.' });
      return;
    }
    const load = state.loads.find((l) => l.id === rawBooking.loadId);
    const rawVehicle = rawBooking.vehicleId
      ? state.vehicles.find((v) => v.id === rawBooking.vehicleId)
      : undefined;

    if (req.auth!.role === 'CONSIGNOR' && load?.consignorId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden: booking belongs to another consignor.' });
      return;
    }
    if (
      req.auth!.role === 'TRANSPORTER' &&
      rawBooking.transporterCompanyId !== req.auth!.companyId &&
      rawVehicle?.ownerId !== req.auth!.companyId
    ) {
      res.status(403).json({ message: 'Forbidden: booking belongs to another transporter.' });
      return;
    }

    const booking = sanitizeBookingForViewer(
      state,
      rawBooking,
      rawVehicle,
      req.auth!.role,
      req.auth!.companyId
    );
    const vehicle = sanitizeVehicleForViewer(
      rawVehicle,
      req.auth!.role,
      req.auth!.companyId,
      Boolean(booking.contactsUnlocked)
    );
    const trip = state.trips.find((t) => t.bookingId === rawBooking.id);
    const ledger = state.escrowEntries.filter((e) => e.bookingId === rawBooking.id);
    res.json({ booking, load, vehicle, trip, ledger });
  });

  app.post('/api/bookings/:id/owner-accept', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const conditionsNote = String(
      req.body?.conditionsNote ||
        'Fleet Owner accepted final bidding price, loading SLA, and Golden Wheels escrow terms.'
    )
      .trim()
      .slice(0, 300);

    const out = db.transaction((state) => {
      const booking = state.bookings.find((bk) => bk.id === req.params.id);
      if (!booking) return { status: 404, message: 'Booking not found.' };
      const vehicle = booking.vehicleId
        ? state.vehicles.find((v) => v.id === booking.vehicleId)
        : undefined;
      if (
        req.auth!.role === 'TRANSPORTER' &&
        booking.transporterCompanyId &&
        booking.transporterCompanyId !== req.auth!.companyId &&
        vehicle?.ownerId !== req.auth!.companyId
      ) {
        return { status: 403, message: 'Forbidden: booking belongs to another company.' };
      }

      const now = new Date().toISOString();
      booking.ownerAccepted = true;
      booking.ownerAcceptedAt = now;
      booking.ownerAcceptedBy = req.auth!.sub;
      booking.ownerConditionsNote = conditionsNote;
      if (!booking.transporterCompanyId && req.auth!.role === 'TRANSPORTER') {
        booking.transporterCompanyId = req.auth!.companyId;
      }

      const actor = state.users.find((u) => u.id === req.auth!.sub);
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Fleet Owner',
        action: 'OWNER_ACCEPTED_PRICE_AND_CONDITIONS',
        entity: 'Booking',
        entityId: booking.id,
        meta: {
          bookingCode: booking.code,
          agreedPaise: booking.agreedPaise,
          conditionsNote,
        },
        createdAt: now,
      });

      const load = state.loads.find((l) => l.id === booking.loadId);
      const advPct = bookingAdvancePercent(booking);
      let notif: NotificationItem | undefined;
      if (load) {
        notif = pushNotification(state, {
          role: 'CONSIGNOR',
          companyId: load.consignorId,
          title: booking.advancePaid
            ? `Owner confirmed dispatch terms for ${booking.code}`
            : `Owner confirmed price & conditions for ${booking.code}`,
          body: booking.advancePaid
            ? `Fleet Owner confirmed dispatch terms. Owner & Driver mobile numbers are unlocked.`
            : `Fleet Owner confirmed ₹${Math.round(booking.agreedPaise / 100).toLocaleString('en-IN')} & terms. Complete ${advPct}% advance payment to unlock Fleet Owner & Driver mobile numbers.`,
          category: 'BID',
          targetUrl: `/bookings/${booking.id}/checkout`,
        });
      }

      return {
        status: 200,
        booking: sanitizeBookingForViewer(
          state,
          booking,
          vehicle,
          req.auth!.role,
          req.auth!.companyId
        ),
        notif,
      };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('booking:updated', { bookingId: out.booking.id });
    if (out.notif) broadcastEvent('notification:new', out.notif);
    res.json(out.booking);
  });

  app.patch('/api/bookings/:id/assign', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const vehicleId = String(req.body?.vehicleId || '');
    const driverId = req.body?.driverId ? String(req.body.driverId) : '';
    const acceptConditions = req.body?.acceptConditions === true;
    const conditionsNote = req.body?.conditionsNote
      ? String(req.body.conditionsNote).trim().slice(0, 300)
      : undefined;

    if (!vehicleId || !driverId) {
      res.status(400).json({ message: 'Both a Vahan-verified vehicle and a Sarathi-verified driver are required.' });
      return;
    }

    const out = db.transaction((state) => {
      const booking = state.bookings.find((bk) => bk.id === req.params.id);
      if (!booking) return { status: 404, message: 'Booking not found.' };
      const vehicle = state.vehicles.find((v) => v.id === vehicleId);
      if (!vehicle) return { status: 404, message: 'Vehicle not found.' };
      if (req.auth!.role === 'TRANSPORTER' && vehicle.ownerId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden: vehicle belongs to another company.' };
      }
      const vehCheck = evaluateServerVehicleEligibility(vehicle);
      if (!vehCheck.ok) {
        return { status: 400, message: vehCheck.message! };
      }

      const driver = state.drivers.find((d) => d.id === driverId);
      if (!driver) return { status: 404, message: 'Selected driver not found.' };
      if (req.auth!.role === 'TRANSPORTER' && driver.companyId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden: driver belongs to another company.' };
      }
      const engagedMap = getEngagedVehicleMap(state);
      const engagedElsewhere = engagedMap.get(vehicle.id);
      if (engagedElsewhere && engagedElsewhere.bookingId !== booking.id) {
        return {
          status: 409,
          message: `Truck ${vehicle.regNo} is currently engaged on ${engagedElsewhere.bookingCode} (${engagedElsewhere.route}). Complete delivery before re-assigning.`,
        };
      }

      const drvCheck = evaluateServerDriverEligibility(driver, vehicle);
      if (!drvCheck.ok) {
        return { status: 400, message: drvCheck.message! };
      }

      const prevVehicleId = booking.vehicleId;
      if (booking.advancePaid && prevVehicleId && prevVehicleId !== vehicle.id) {
        const prevVeh = state.vehicles.find((v) => v.id === prevVehicleId);
        if (prevVeh) clearVehicleEngagement(prevVeh);
      }

      booking.transporterCompanyId = vehicle.ownerId;
      booking.ownerContactName = vehicle.ownerContactName;
      booking.ownerPhone = vehicle.ownerPhone;
      booking.driverId = driver.id;
      booking.vehicleId = vehicle.id;
      booking.driverName = driver.name;
      booking.driverPhone = driver.phone;

      const load = state.loads.find((l) => l.id === booking.loadId);
      if (booking.advancePaid) {
        markVehicleEngaged(vehicle, booking, load);
      }

      if (acceptConditions && !booking.ownerAccepted) {
        const now = new Date().toISOString();
        booking.ownerAccepted = true;
        booking.ownerAcceptedAt = now;
        booking.ownerAcceptedBy = req.auth!.sub;
        booking.ownerConditionsNote =
          conditionsNote ||
          'Fleet Owner accepted final bidding price & dispatch conditions during vehicle assignment.';
      }

      let assignedTrip = state.trips.find((t) => t.bookingId === booking.id);
      if (assignedTrip) {
        assignedTrip.vehicleId = vehicle.id;
      } else {
        assignedTrip = {
          id: `trip-${crypto.randomUUID().slice(0, 8)}`,
          bookingId: booking.id,
          vehicleId: vehicle.id,
          etaText: 'Awaiting advance payment & dispatch start',
          milestones: [
            { key: 'LOADED', label: 'Loaded at Factory', location: load?.factoryName || load?.originCity || 'Origin' },
            { key: 'IN_TRANSIT', label: 'In Transit', location: 'National Highway Corridor' },
            { key: 'BORDER_CROSSED', label: 'Crossed State Border', location: 'Interstate Checkpost' },
            { key: 'AT_DESTINATION', label: 'Reached Destination City', location: load?.destCity ?? 'Destination' },
            { key: 'DELIVERED', label: 'Delivered & POD Signed', location: load?.destAddress ?? 'Consignee Gate' },
          ],
          pings: [],
        };
        state.trips.unshift(assignedTrip);
      }
      booking.driverPassPath = `/driver-pass/${createDriverPassToken(
        booking.id,
        assignedTrip.id,
        driver.phone
      )}`;
      return {
        status: 200,
        booking: sanitizeBookingForViewer(
          state,
          booking,
          vehicle,
          req.auth!.role,
          req.auth!.companyId
        ),
        advancePaid: booking.advancePaid,
        loadId: booking.loadId,
        vehicleId: vehicle.id,
      };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('booking:updated', { bookingId: out.booking.id });
    if (out.advancePaid) {
      broadcastEvent('load:engaged', {
        bookingId: out.booking.id,
        loadId: out.loadId,
        vehicleId: out.vehicleId,
      });
    }
    res.json(out.booking);
  });

  app.post('/api/bookings/:id/pay', requireAuth, requireRole('CONSIGNOR'), (req: AuthedRequest, res: Response) => {
    const out = db.transaction((state) => {
      const booking = state.bookings.find((bk) => bk.id === req.params.id);
      if (!booking) return { status: 404, message: 'Booking not found.' };
      const load = state.loads.find((l) => l.id === booking.loadId);
      if (!load || load.consignorId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.' };
      }
      if (booking.advancePaid) {
        return { status: 409, message: `${bookingAdvancePercent(booking)}% escrow advance is already paid.` };
      }
      const orderId = booking.razorpayOrderId || `order_GW_${crypto.randomUUID().slice(0, 10)}`;
      booking.razorpayOrderId = orderId;
      return {
        status: 200,
        orderId,
        amountPaise: booking.advancePaise,
        currency: 'INR',
        mode: 'TEST_MODE',
      };
    });
    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    res.json(out);
  });

  app.post('/api/webhooks/razorpay', (req: Request & { rawBody?: Buffer }, res: Response) => {
    const sig = String(req.headers['x-razorpay-signature'] || '');
    const raw = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const result = processRazorpayCapture(raw, sig);
    if (!result.ok) {
      res.status(400).json({ message: result.message });
      return;
    }
    broadcastEvent('booking:updated', { bookingId: result.bookingId });
    if (result.loadId || result.vehicleId) {
      broadcastEvent('load:engaged', {
        bookingId: result.bookingId,
        loadId: result.loadId,
        vehicleId: result.vehicleId,
      });
    }
    if (result.notif) broadcastEvent('notification:new', result.notif);
    if (result.adminNotif) broadcastEvent('notification:new', result.adminNotif);
    if (result.consignorNotif) broadcastEvent('notification:new', result.consignorNotif);
    res.json({ received: true, duplicate: result.duplicate ?? false });
  });

  // Test-mode checkout capture helper: generates a real HMAC-SHA256 webhook event and runs the verified pipeline
  app.post('/api/bookings/:id/test-capture', requireAuth, requireRole('CONSIGNOR'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const booking = state.bookings.find((bk) => bk.id === req.params.id);
    if (!booking) {
      res.status(404).json({ message: 'Booking not found.' });
      return;
    }
    const load = state.loads.find((l) => l.id === booking.loadId);
    if (!load || load.consignorId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden.' });
      return;
    }
    if (!booking.razorpayOrderId) {
      res.status(400).json({ message: 'Initiate payment order first.' });
      return;
    }

    const paymentId = `pay_RZP_${booking.code.replace(/[^A-Z0-9]/g, '')}`;
    const payloadBuf = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: paymentId,
              order_id: booking.razorpayOrderId,
              amount: booking.advancePaise,
              method: String(req.body?.method || 'upi'),
            },
          },
        },
      })
    );
    const signature = crypto.createHmac('sha256', getWebhookSecret()).update(payloadBuf).digest('hex');
    const result = processRazorpayCapture(payloadBuf, signature);
    if (!result.ok) {
      res.status(400).json({ message: result.message });
      return;
    }
    broadcastEvent('booking:updated', { bookingId: booking.id });
    if (result.loadId || result.vehicleId) {
      broadcastEvent('load:engaged', {
        bookingId: booking.id,
        loadId: result.loadId,
        vehicleId: result.vehicleId,
      });
    }
    if (result.notif) broadcastEvent('notification:new', result.notif);
    if (result.adminNotif) broadcastEvent('notification:new', result.adminNotif);
    if (result.consignorNotif) broadcastEvent('notification:new', result.consignorNotif);
    res.json({ captured: true, duplicate: result.duplicate ?? false, paymentId });
  });

  // FIND TRUCKS DIRECTORY (Consignor, Transporter & Admin)
  app.get('/api/trucks', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const city = String(req.query.city || '').toLowerCase().trim();
    const dest = String(req.query.dest || '').toLowerCase().trim();
    const vehicleType = String(req.query.vehicleType || '').toLowerCase().trim();
    const wheels = String(req.query.wheels || '').toLowerCase().trim();
    const minCapacity = Number(req.query.minCapacity || 0);
    const dateFromRaw = String(req.query.dateFrom || '').trim();
    const dateToRaw = String(req.query.dateTo || '').trim();
    const sort = String(req.query.sort || 'earliest');

    let fromMs: number | null = null;
    let toMs: number | null = null;
    if (dateFromRaw) {
      const d = new Date(`${dateFromRaw}T00:00:00.000Z`);
      if (Number.isNaN(d.getTime())) {
        res.status(400).json({ message: 'Invalid dateFrom format.' });
        return;
      }
      fromMs = d.getTime();
    }
    if (dateToRaw) {
      const d = new Date(`${dateToRaw}T23:59:59.999Z`);
      if (Number.isNaN(d.getTime())) {
        res.status(400).json({ message: 'Invalid dateTo format.' });
        return;
      }
      toMs = d.getTime();
    }

    if (req.auth!.role === 'CONSIGNOR' && city) {
      recordConsignorSearchIntent(
        req.auth!.companyId,
        String(req.query.city || ''),
        String(req.query.dest || ''),
        String(req.query.vehicleType || ''),
        minCapacity
      );
    }

    const engagedMap = getEngagedVehicleMap(state);
    let items = state.vehicles.filter(
      (v) =>
        v.kyc === 'APPROVED' &&
        v.isAvailable === true &&
        !v.engagedBookingId &&
        !engagedMap.has(v.id) &&
        effectiveOperationalStatus(v, engagedMap) === 'AVAILABLE'
    );
    const cityCoords = city ? resolveHubCoords(city) : null;
    const destCoords = dest ? resolveHubCoords(dest) : null;

    if (city && dest) {
      items = items.filter((v) => {
        const directMatch =
          (v.availableCity || '').toLowerCase().includes(city) &&
          (v.preferredDest || '').toLowerCase().includes(dest);
        if (directMatch) return true;
        const routeCheck = matchVehicleToCorridor(state, v, city, cityCoords, dest, destCoords);
        return routeCheck.matched;
      });
    } else {
      if (city) {
        items = items.filter((v) => {
          if ((v.availableCity || '').toLowerCase().includes(city)) return true;
          const profiles = getVehicleRouteProfiles(state, v);
          return profiles.some((p) => p.originCity.toLowerCase().includes(city));
        });
      }
      if (dest) {
        items = items.filter((v) => {
          if ((v.preferredDest || '').toLowerCase().includes(dest)) return true;
          const profiles = getVehicleRouteProfiles(state, v);
          return profiles.some((p) => p.destCity.toLowerCase().includes(dest));
        });
      }
    }
    if (vehicleType && vehicleType !== 'all') {
      items = items.filter((v) => matchesBodyFilter(v.category, vehicleType));
    }
    if (wheels && wheels !== 'all') {
      items = items.filter((v) => extractWheelsLabel(v.category, v.capacityMt).toLowerCase() === wheels);
    }
    if (minCapacity > 0) {
      items = items.filter((v) => v.capacityMt >= minCapacity);
    }
    if (fromMs !== null) {
      items = items.filter((v) => !v.availableFrom || new Date(v.availableFrom).getTime() >= fromMs!);
    }
    if (toMs !== null) {
      items = items.filter((v) => !v.availableFrom || new Date(v.availableFrom).getTime() <= toMs!);
    }

    if (sort === 'capacity') {
      items = [...items].sort((a, b) => b.capacityMt - a.capacityMt);
    } else if (sort === 'rate') {
      items = [...items].sort((a, b) => (a.indicativeRatePaise ?? 0) - (b.indicativeRatePaise ?? 0));
    } else {
      items = [...items].sort((a, b) => (a.availableFrom ?? '').localeCompare(b.availableFrom ?? ''));
    }

    const directory = items.map((v) => {
      const company = state.companies.find((c) => c.id === v.ownerId);
      const driver = v.driverId ? state.drivers.find((d) => d.id === v.driverId) : undefined;
      const reqClass = v.requiredDriverClass ?? inferRequiredClass(v.category, v.capacityMt);
      const canSeeContacts =
        req.auth!.role === 'ADMIN' ||
        (req.auth!.role === 'TRANSPORTER' && v.ownerId === req.auth!.companyId);
      const routeCheck = matchVehicleToCorridor(
        state,
        v,
        city || v.availableCity || company?.city || 'Mumbai',
        cityCoords,
        dest || v.preferredDest || '',
        destCoords
      );
      const wheelsLabel = extractWheelsLabel(v.category, v.capacityMt);
      const bodyTypeLabel = bodyFamilyLabel(inferTruckBodyFamily(v.category));
      return {
        id: v.id,
        regNo: v.regNo,
        category: v.category,
        capacityMt: v.capacityMt,
        ownerId: v.ownerId,
        ownerName: v.ownerName,
        ownerContactName: v.ownerContactName ?? 'Fleet Owner',
        ownerPhone: canSeeContacts ? (v.ownerPhone ?? '+919821144556') : undefined,
        contactsLocked: !canSeeContacts,
        ownerRating: company?.rating ?? 4.7,
        ownerReviewCount: company?.reviewCount ?? 0,
        kyc: v.kyc,
        vahanStatus: v.vahanStatus,
        chassisStatus: v.chassisStatus,
        chassisMasked: maskId(v.chassisNo, 4, 4),
        permitUntil: v.permitUntil,
        requiredDriverClass: reqClass,
        driverId: driver?.id ?? v.driverId,
        driverName: driver?.name ?? v.driverName,
        driverPhone: canSeeContacts ? (driver?.phone ?? v.driverPhone) : undefined,
        driverRating: driver?.rating ?? 4.8,
        driverReviewCount: driver?.reviewCount ?? 0,
        driverVerified: driver?.status === 'VERIFIED',
        parivahanSyncStatus: v.parivahanSyncStatus ?? (v.vahanStatus === 'MATCHED' ? 'SYNCED' : 'PENDING'),
        morthDriverSyncStatus: v.morthDriverSyncStatus ?? (driver?.status === 'VERIFIED' ? 'SYNCED' : 'PENDING'),
        availableCity: v.availableCity ?? company?.city ?? 'Mumbai',
        preferredDest: v.preferredDest ?? company?.primaryDestCity ?? 'Any Corridor',
        availableFrom: v.availableFrom ?? new Date().toISOString(),
        indicativeRatePaise: v.indicativeRatePaise ?? 5000000,
        currentLat: v.currentLat,
        currentLng: v.currentLng,
        currentLocationLabel: v.currentLocationLabel,
        gpsUpdatedAt: v.gpsUpdatedAt,
        gpsRouteHistory: v.gpsRouteHistory,
        routeMatched: routeCheck.matched,
        routeMatchType: routeCheck.routeMatchType,
        routeMatchScore: routeCheck.routeMatchScore,
        usualRoutes: routeCheck.usualRoutes,
        operationalStatus: effectiveOperationalStatus(v, engagedMap),
        operationalStatusNote: v.operationalStatusNote,
        wheelsLabel,
        bodyTypeLabel,
        matchReason: dest
          ? `${routeCheck.matchDetail} · ${v.capacityMt} MT ${v.category}`
          : `Vahan & Chassis Verified · ${v.capacityMt} MT ${v.category} ready in ${v.availableCity ?? 'Origin'}`,
      };
    });

    res.json(directory);
  });

  // 5–50 KM GPS PROXIMITY + ROUTE HISTORY TRUCK MATCHING & DIRECT QUOTATION
  app.get('/api/trucks/nearby', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const originCity = String(req.query.originCity || 'Mumbai').trim();
    const destCity = String(req.query.destCity || '').trim();
    const strictRoute = req.query.strictRoute === 'true' || req.query.strictRoute === '1';
    const radiusKm = Math.max(1, Math.min(200, Number(req.query.radiusKm || 10)));
    const qLat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
    const qLng = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
    const vehicleType = String(req.query.vehicleType || '').toLowerCase().trim();
    const wheels = String(req.query.wheels || '').toLowerCase().trim();
    const minCapacity = Number(req.query.minCapacity || 0);

    const originCoords = resolveHubCoords(originCity, qLat, qLng);
    if (!originCoords) {
      res.status(400).json({ message: `Unable to resolve GPS coordinates for "${originCity}".` });
      return;
    }
    const destCoords = destCity ? resolveHubCoords(destCity) : null;

    if (req.auth!.role === 'CONSIGNOR' && originCity) {
      recordConsignorSearchIntent(
        req.auth!.companyId,
        originCity,
        destCity,
        String(req.query.vehicleType || ''),
        minCapacity
      );
    }

    const engagedMap = getEngagedVehicleMap(state);
    let excludedUnavailableCount = 0;
    let unloadingCount = 0;
    let underRepairCount = 0;

    for (const v of state.vehicles) {
      if (v.kyc !== 'APPROVED' || engagedMap.has(v.id)) continue;
      const nearOrigin =
        (v.availableCity || '').toLowerCase().includes(originCity.toLowerCase()) ||
        (typeof v.currentLat === 'number' &&
          typeof v.currentLng === 'number' &&
          haversineKm(originCoords[0], originCoords[1], v.currentLat, v.currentLng) <= Math.max(radiusKm, 35));
      if (!nearOrigin) continue;
      const op = effectiveOperationalStatus(v, engagedMap);
      if (op !== 'AVAILABLE' || v.isAvailable === false) {
        excludedUnavailableCount += 1;
        if (op === 'UNLOADING') unloadingCount += 1;
        if (op === 'UNDER_REPAIR' || op === 'MAINTENANCE') underRepairCount += 1;
      }
    }

    const candidates = state.vehicles
      .filter(
        (v) =>
          v.kyc === 'APPROVED' &&
          v.isAvailable !== false &&
          !v.engagedBookingId &&
          !engagedMap.has(v.id) &&
          effectiveOperationalStatus(v, engagedMap) === 'AVAILABLE' &&
          typeof v.currentLat === 'number' &&
          typeof v.currentLng === 'number'
      )
      .filter((v) => (minCapacity > 0 ? v.capacityMt >= minCapacity : true))
      .filter((v) =>
        wheels && wheels !== 'all' ? extractWheelsLabel(v.category, v.capacityMt).toLowerCase() === wheels : true
      )
      .map((v) => {
        const company = state.companies.find((c) => c.id === v.ownerId);
        const driver = v.driverId ? state.drivers.find((d) => d.id === v.driverId) : undefined;
        const reqClass = v.requiredDriverClass ?? inferRequiredClass(v.category, v.capacityMt);
        const distKm = haversineKm(originCoords[0], originCoords[1], v.currentLat!, v.currentLng!);
        const bodyMatches =
          !vehicleType ||
          vehicleType === 'all' ||
          matchesBodyFilter(v.category, vehicleType);
        const routeCheck = matchVehicleToCorridor(
          state,
          v,
          originCity,
          originCoords,
          destCity,
          destCoords
        );
        const canSeeContacts =
          req.auth!.role === 'ADMIN' ||
          (req.auth!.role === 'TRANSPORTER' && v.ownerId === req.auth!.companyId);
        const wheelsLabel = extractWheelsLabel(v.category, v.capacityMt);
        const bodyTypeLabel = bodyFamilyLabel(inferTruckBodyFamily(v.category));
        return {
          id: v.id,
          regNo: v.regNo,
          category: v.category,
          capacityMt: v.capacityMt,
          ownerId: v.ownerId,
          ownerName: v.ownerName,
          ownerContactName: v.ownerContactName ?? 'Vikram Singh Rathore',
          ownerPhone: canSeeContacts ? (v.ownerPhone ?? '+919821144556') : undefined,
          contactsLocked: !canSeeContacts,
          ownerRating: company?.rating ?? 4.7,
          ownerReviewCount: company?.reviewCount ?? 0,
          kyc: v.kyc,
          vahanStatus: v.vahanStatus,
          chassisStatus: v.chassisStatus,
          chassisMasked: maskId(v.chassisNo, 4, 4),
          permitUntil: v.permitUntil,
          requiredDriverClass: reqClass,
          driverId: driver?.id ?? v.driverId,
          driverName: driver?.name ?? v.driverName,
          driverPhone: canSeeContacts ? (driver?.phone ?? v.driverPhone) : undefined,
          driverRating: driver?.rating ?? 4.8,
          driverReviewCount: driver?.reviewCount ?? 0,
          driverVerified: driver?.status === 'VERIFIED',
          parivahanSyncStatus: v.parivahanSyncStatus ?? 'SYNCED',
          morthDriverSyncStatus: v.morthDriverSyncStatus ?? 'SYNCED',
          availableCity: v.availableCity ?? company?.city ?? originCity,
          preferredDest: v.preferredDest ?? company?.primaryDestCity ?? 'Any Corridor',
          availableFrom: v.availableFrom ?? new Date().toISOString(),
          indicativeRatePaise: v.indicativeRatePaise ?? 5000000,
          currentLat: v.currentLat,
          currentLng: v.currentLng,
          currentLocationLabel: v.currentLocationLabel ?? `${v.availableCity} Freight Yard`,
          gpsUpdatedAt: v.gpsUpdatedAt ?? new Date().toISOString(),
          gpsRouteHistory: v.gpsRouteHistory,
          distanceFromSourceKm: distKm,
          within10Km: distKm <= radiusKm,
          bodyMatches,
          routeMatched: routeCheck.matched,
          routeMatchType: routeCheck.routeMatchType,
          routeMatchScore: routeCheck.routeMatchScore,
          usualRoutes: routeCheck.usualRoutes,
          operationalStatus: effectiveOperationalStatus(v, engagedMap),
          operationalStatusNote: v.operationalStatusNote,
          wheelsLabel,
          bodyTypeLabel,
          matchReason: destCity
            ? `${routeCheck.matchDetail} · ${distKm.toFixed(1)} km from ${originCity}`
            : distKm <= radiusKm
            ? `Live GPS ${distKm.toFixed(1)} km from ${originCity} (≤ ${radiusKm} km radius)`
            : `Corridor backup (${distKm.toFixed(1)} km from ${originCity})`,
        };
      })
      .sort((a, b) => {
        if (destCity && a.routeMatched !== b.routeMatched) return a.routeMatched ? -1 : 1;
        if (a.within10Km !== b.within10Km) return a.within10Km ? -1 : 1;
        if (destCity && a.routeMatchScore !== b.routeMatchScore) {
          return (b.routeMatchScore ?? 0) - (a.routeMatchScore ?? 0);
        }
        if (a.bodyMatches !== b.bodyMatches) return a.bodyMatches ? -1 : 1;
        return a.distanceFromSourceKm - b.distanceFromSourceKm;
      });

    const withinRadius = candidates.filter((c) => c.within10Km);
    const routeMatchedWithinRadius = destCity
      ? withinRadius.filter((c) => c.routeMatched)
      : withinRadius;
    const routeMatchedAnyRadius = destCity
      ? candidates.filter((c) => c.routeMatched)
      : candidates;

    let resultTrucks = withinRadius;
    let fallbackUsed = withinRadius.length === 0;
    if (destCity) {
      if (routeMatchedWithinRadius.length > 0) {
        resultTrucks = routeMatchedWithinRadius;
        fallbackUsed = false;
      } else if (strictRoute) {
        resultTrucks = routeMatchedAnyRadius;
        fallbackUsed = routeMatchedAnyRadius.length === 0;
      } else if (routeMatchedAnyRadius.length > 0) {
        resultTrucks = routeMatchedAnyRadius.slice(0, 8);
        fallbackUsed = true;
      } else {
        resultTrucks = withinRadius.length > 0 ? withinRadius : candidates.slice(0, 8);
        fallbackUsed = true;
      }
    } else if (withinRadius.length === 0) {
      resultTrucks = candidates.slice(0, 8);
      fallbackUsed = true;
    }

    res.json({
      originCity,
      destCity: destCity || undefined,
      originLat: originCoords[0],
      originLng: originCoords[1],
      radiusKm,
      withinRadiusCount: withinRadius.length,
      routeMatchedCount: routeMatchedWithinRadius.length,
      excludedUnavailableCount,
      unloadingCount,
      underRepairCount,
      trucks: resultTrucks,
      fallbackUsed,
    });
  });

  app.post('/api/loads/:id/quote-truck', requireAuth, requireRole('CONSIGNOR', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const vehicleId = String(req.body?.vehicleId || '');
    const amountPaise = Math.round(Number(req.body?.amountPaise));
    const advParsed = parseAdvancePercent(req.body?.advancePercent, 15);
    const valParsed = parseValidityHours(req.body?.validityHours, 6);
    const detParsed = parseDetentionPaise(req.body?.detentionRatePerDayPaise, 250000);
    const freeParsed = parseFreeLoadingHours(req.body?.freeLoadingHours, 24);
    const termsChecklist = normalizeTermsChecklist(req.body?.termsChecklist);
    const note = String(req.body?.note || '').trim();
    if (!vehicleId || !Number.isInteger(amountPaise) || amountPaise <= 0) {
      res.status(400).json({ message: 'Vehicle ID and positive integer paise quotation amount required.' });
      return;
    }
    if (!advParsed.ok) {
      res.status(400).json({ message: advParsed.message });
      return;
    }
    if (!valParsed.ok) {
      res.status(400).json({ message: valParsed.message });
      return;
    }
    if (!detParsed.ok) {
      res.status(400).json({ message: detParsed.message });
      return;
    }
    if (!freeParsed.ok) {
      res.status(400).json({ message: freeParsed.message });
      return;
    }

    const out = db.transaction((state) => {
      const expiredSweep = expireStaleBidsForState(state);
      const load = state.loads.find((l) => l.id === req.params.id);
      if (!load) return { status: 404, message: 'Load not found.', expiredSweep };
      if (req.auth!.role === 'CONSIGNOR' && load.consignorId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.', expiredSweep };
      }
      if (load.status !== 'DRAFT' && load.status !== 'OPEN' && load.status !== 'NEGOTIATING') {
        return { status: 409, message: 'Load is already booked or closed.', expiredSweep };
      }
      const vehicle = state.vehicles.find((v) => v.id === vehicleId);
      if (!vehicle) return { status: 404, message: 'Vehicle not found.', expiredSweep };
      const engagedMap = getEngagedVehicleMap(state);
      if (engagedMap.has(vehicle.id)) {
        return { status: 409, message: `Truck ${vehicle.regNo} is currently engaged on another active load.`, expiredSweep };
      }

      const ownerUser = state.users.find((u) => u.companyId === vehicle.ownerId && u.role === 'TRANSPORTER');
      const ownerCompany = state.companies.find((c) => c.id === vehicle.ownerId);
      load.status = 'NEGOTIATING';
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
      const expiresAt = new Date(nowMs + valParsed.value * 3600000).toISOString();
      const guardrail = computeFairnessGuardrail(state, load);
      const fairness = classifyOfferFairnessBand(guardrail, amountPaise);

      const bid: Bid = {
        id: `bid-${crypto.randomUUID().slice(0, 8)}`,
        loadId: load.id,
        transporterId: ownerUser?.id ?? 'user-transporter-1',
        transporterCompanyId: vehicle.ownerId,
        transporterName: ownerCompany?.name ?? vehicle.ownerName,
        transporterRating: ownerCompany?.rating ?? 4.8,
        proposedByRole: 'CONSIGNOR',
        amountPaise,
        advancePercent: advParsed.value,
        detentionRatePerDayPaise: detParsed.value,
        freeLoadingHours: freeParsed.value,
        validityHours: valParsed.value,
        expiresAt,
        fairnessStatus: fairness.status,
        fairnessReason: fairness.reason,
        proposedVehicleId: vehicle.id,
        proposedVehicleRegNo: vehicle.regNo,
        termsChecklist,
        status: 'PENDING',
        note:
          note ||
          `Direct consignor quotation to matched truck ${vehicle.regNo} (Owner: ${
            vehicle.ownerContactName || vehicle.ownerName
          })`,
        createdAt: now,
      };
      state.bids.push(bid);

      if (!Array.isArray(state.negotiationMessages)) state.negotiationMessages = [];
      const offerMsg: NegotiationMessage = {
        id: `nmsg-${crypto.randomUUID().slice(0, 8)}`,
        loadId: load.id,
        transporterCompanyId: vehicle.ownerId,
        transporterName: ownerCompany?.name ?? vehicle.ownerName,
        senderId: req.auth!.sub,
        senderName: load.consignorName,
        senderRole: 'CONSIGNOR',
        kind: 'OFFER_EVENT',
        text:
          bid.note ||
          `Direct quote ₹${Math.round(amountPaise / 100).toLocaleString('en-IN')} for ${vehicle.regNo} (${advParsed.value}% adv · ${freeParsed.value}h free)`,
        amountPaise,
        advancePercent: advParsed.value,
        detentionRatePerDayPaise: detParsed.value,
        freeLoadingHours: freeParsed.value,
        expiresAt,
        termsChecklist,
        vehicleRegNo: vehicle.regNo,
        createdAt: now,
      };
      state.negotiationMessages.push(offerMsg);

      const notif = pushNotification(state, {
        role: 'TRANSPORTER',
        companyId: vehicle.ownerId,
        title: `Direct truck quotation for ${vehicle.regNo}`,
        body: `${load.consignorName} offered ₹${Math.round(amountPaise / 100).toLocaleString('en-IN')} (${advParsed.value}% adv · ${freeParsed.value}h free) on ${load.originCity} → ${load.destCity} (${load.code}).`,
        category: 'BID',
        targetUrl: `/loads/${load.id}/negotiate`,
      });

      const actor = state.users.find((u) => u.id === req.auth!.sub);
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Consignor',
        action: 'CONSIGNOR_TRUCK_QUOTATION_SENT',
        entity: 'Load',
        entityId: load.id,
        meta: { vehicleId: vehicle.id, regNo: vehicle.regNo, amountPaise },
        createdAt: now,
      });

      return { status: 201, bid, offerMsg, notif, vehicle, expiredSweep };
    });

    if ('expiredSweep' in out && out.expiredSweep) {
      broadcastExpiredSweep(out.expiredSweep);
    }
    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('bid:new', out.bid);
    broadcastEvent('negotiation:message', out.offerMsg);
    broadcastEvent('notification:new', out.notif);
    res.status(201).json({ bid: out.bid, vehicle: out.vehicle });
  });

  // VEHICLES & DOCUMENTS (Transporter)
  app.get('/api/vehicles', requireAuth, (req: AuthedRequest, res: Response) => {
    sweepExpiredBidsWithEvents();
    const state = db.read();
    const engagedMap = getEngagedVehicleMap(state);
    const heldMap = getHeldVehicleMap(state);
    const items =
      req.auth!.role === 'ADMIN'
        ? state.vehicles
        : state.vehicles.filter((v) => v.ownerId === req.auth!.companyId);

    const enriched = items.map((v) => {
      const engaged = engagedMap.get(v.id);
      const held = heldMap.get(v.id);
      return {
        ...v,
        isAvailable: engaged ? false : v.isAvailable,
        engagedBookingId: engaged?.bookingId ?? v.engagedBookingId,
        engagedBookingCode: engaged?.bookingCode ?? v.engagedBookingCode,
        engagedLoadId: engaged?.loadId ?? v.engagedLoadId,
        engagedLoadCode: engaged?.loadCode ?? v.engagedLoadCode,
        engagedRoute: engaged?.route ?? v.engagedRoute,
        engagedAt: engaged?.engagedAt ?? v.engagedAt,
        heldBidId: held?.bidId,
        heldLoadCode: held?.loadCode,
        heldUntil: held?.heldUntil,
        chassisMasked: maskId(v.chassisNo, 4, 4),
        documents: state.documents.filter((d) => d.vehicleId === v.id),
      };
    });
    res.json(enriched);
  });

  app.get('/api/vehicles/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    sweepExpiredBidsWithEvents();
    const state = db.read();
    const vehicle = state.vehicles.find((v) => v.id === req.params.id);
    if (!vehicle) {
      res.status(404).json({ message: 'Vehicle not found.' });
      return;
    }
    if (req.auth!.role === 'TRANSPORTER' && vehicle.ownerId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden.' });
      return;
    }
    const engagedMap = getEngagedVehicleMap(state);
    const heldMap = getHeldVehicleMap(state);
    const engaged = engagedMap.get(vehicle.id);
    const held = heldMap.get(vehicle.id);
    const documents = state.documents.filter((d) => d.vehicleId === vehicle.id);
    res.json({
      vehicle: {
        ...vehicle,
        isAvailable: engaged ? false : vehicle.isAvailable,
        engagedBookingId: engaged?.bookingId ?? vehicle.engagedBookingId,
        engagedBookingCode: engaged?.bookingCode ?? vehicle.engagedBookingCode,
        engagedLoadId: engaged?.loadId ?? vehicle.engagedLoadId,
        engagedLoadCode: engaged?.loadCode ?? vehicle.engagedLoadCode,
        engagedRoute: engaged?.route ?? vehicle.engagedRoute,
        engagedAt: engaged?.engagedAt ?? vehicle.engagedAt,
        heldBidId: held?.bidId,
        heldLoadCode: held?.loadCode,
        heldUntil: held?.heldUntil,
        chassisMasked: maskId(vehicle.chassisNo, 4, 4),
      },
      documents,
    });
  });

  app.post('/api/parivahan/verify-vehicle', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), async (req: AuthedRequest, res: Response) => {
    const regNoRaw = String(req.body?.regNo || '').trim();
    const chassisRaw = String(req.body?.chassisNo || '').trim();
    const expectedOwnerName = req.body?.ownerName ? String(req.body.ownerName).trim() : undefined;
    const vehicleId = req.body?.vehicleId ? String(req.body.vehicleId).trim() : undefined;

    if (!regNoRaw || !chassisRaw) {
      res.status(400).json({ message: 'Both Vehicle Registration Number and Chassis Number are required for Parivahan verification.' });
      return;
    }

    const regCheck = normalizeIndianRegNo(regNoRaw);
    if (!regCheck.valid) {
      res.status(400).json({ message: regCheck.message });
      return;
    }
    const chassisCheck = normalizeChassisNumber(chassisRaw);
    if (!chassisCheck.valid) {
      res.status(400).json({ message: chassisCheck.message });
      return;
    }

    const snapshot = db.read();
    const targetVeh = vehicleId
      ? snapshot.vehicles.find((v) => v.id === vehicleId)
      : undefined;
    if (vehicleId && !targetVeh) {
      res.status(404).json({ message: 'Vehicle not found.' });
      return;
    }
    if (targetVeh && req.auth!.role === 'TRANSPORTER' && targetVeh.ownerId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden.' });
      return;
    }

    const activeCompany = snapshot.companies.find((c) => c.id === req.auth!.companyId);
    const ownerHint = expectedOwnerName || targetVeh?.ownerName || (req.auth!.role === 'TRANSPORTER' ? activeCompany?.name : undefined);

    let result: ParivahanVehicleVerifyResult;
    try {
      result = await verifyVehicleWithParivahan({
        regNo: regCheck.formatted,
        chassisNo: chassisCheck.normalized,
        expectedOwnerName: ownerHint,
        existingVehicles: vehicleId
          ? snapshot.vehicles.filter((v) => v.id !== vehicleId)
          : snapshot.vehicles,
      });
    } catch (err) {
      res.status(502).json({ message: (err as Error).message || 'Parivahan API lookup failed.' });
      return;
    }

    const updatedVehicle = db.transaction((state) => {
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      let updated: Vehicle | undefined;
      if (vehicleId) {
        const veh = state.vehicles.find((v) => v.id === vehicleId);
        if (veh) {
          veh.regNo = result.regNo;
          veh.chassisNo = result.chassisNo;
          veh.vahanStatus = result.vahanStatus;
          veh.vahanOwnerName = result.registeredOwner;
          veh.vahanCheckedAt = result.checkedAt;
          veh.vahanSource = result.sourceLabel;
          veh.parivahanSyncStatus = result.parivahanSyncStatus;
          veh.parivahanLastSyncedAt = result.checkedAt;
          veh.parivahanRto = result.rtoOffice;
          veh.parivahanRef = result.parivahanRef;
          veh.parivahanMode = result.mode;
          veh.chassisStatus = result.chassisStatus;
          if (!veh.vahanConsentAt) {
            veh.vahanConsentAt = result.checkedAt;
            veh.vahanConsentVersion = 'VAHAN-RC-CONSENT-v1.0';
          }
          if (result.verified && result.vahanStatus === 'MATCHED' && veh.kyc === 'PENDING') {
            veh.kyc = 'IN_REVIEW';
          }
          updated = veh;
        }
      }

      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'User',
        action: 'PARIVAHAN_VEHICLE_API_VERIFY',
        entity: 'Vehicle',
        entityId: vehicleId || result.compactRegNo,
        meta: {
          regNo: result.regNo,
          chassisMasked: result.chassisMasked,
          verified: result.verified,
          chassisMatched: result.chassisMatched,
          vahanStatus: result.vahanStatus,
          rtoOffice: result.rtoOffice,
          parivahanRef: result.parivahanRef,
          mode: result.mode,
        },
        createdAt: result.checkedAt,
      });
      return updated;
    });

    if (updatedVehicle) {
      broadcastEvent('kyc:updated', updatedVehicle);
    }

    res.json({
      ...result,
      vehicle: updatedVehicle
        ? { ...updatedVehicle, chassisMasked: maskId(updatedVehicle.chassisNo, 4, 4) }
        : undefined,
    });
  });

  app.post('/api/vehicles', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), async (req: AuthedRequest, res: Response) => {
    const {
      regNo,
      category,
      capacityMt,
      chassisNo,
      permitUntil,
      ownerContactName,
      ownerPhone,
      ownerCompanyId,
      ownerCompanyName,
      driverName,
      driverPhone,
      availableCity,
      preferredDest,
      currentLat,
      currentLng,
      currentLocationLabel,
      approveNow,
      listAvailable,
      verifyWithParivahan = true,
      initialDocuments,
    } = req.body ?? {};
    if (!regNo || !category || !capacityMt) {
      res.status(400).json({ message: 'Registration number, category, and capacity are required.' });
      return;
    }

    const validatedInitialDocs: Array<{
      type: DocType;
      title: string;
      fileName: string;
      mimeType: string;
      previewDataUrl?: string;
      expiresAt?: string;
    }> = [];
    if (initialDocuments !== undefined) {
      if (!Array.isArray(initialDocuments) || initialDocuments.length > 8) {
        res.status(400).json({ message: 'Up to 8 initial compliance documents/photos may be uploaded per vehicle.' });
        return;
      }
      for (const item of initialDocuments) {
        if (!item || typeof item !== 'object') {
          res.status(400).json({ message: 'Invalid document entry in initialDocuments.' });
          return;
        }
        const checked = validateDocUploadPayload(item as Record<string, unknown>, {
          requirePayload: true,
        });
        if (!checked.ok) {
          res.status(400).json({ message: checked.message });
          return;
        }
        validatedInitialDocs.push({
          type: checked.type,
          title: checked.title,
          fileName: checked.fileName,
          mimeType: checked.mimeType,
          previewDataUrl: checked.previewDataUrl,
          expiresAt: checked.expiresAt,
        });
      }
    }

    const normalizedOwnerPhone = ownerPhone ? normalizeIndianPhone(String(ownerPhone)) : undefined;
    const normalizedDriverPhone = driverPhone ? normalizeIndianPhone(String(driverPhone)) : undefined;
    if (ownerPhone && !normalizedOwnerPhone) {
      res.status(400).json({ message: 'Enter a valid 10-digit Indian mobile number for the truck owner.' });
      return;
    }
    if (driverPhone && !normalizedDriverPhone) {
      res.status(400).json({ message: 'Enter a valid 10-digit Indian mobile number for the driver.' });
      return;
    }

    const regCheck = normalizeIndianRegNo(String(regNo));
    if (!regCheck.valid) {
      res.status(400).json({ message: regCheck.message });
      return;
    }
    const normalizedReg = regCheck.formatted;
    const rawChassis = String(chassisNo || '').trim();
    const chassisCheck = rawChassis ? normalizeChassisNumber(rawChassis) : null;
    if (chassisCheck && !chassisCheck.valid) {
      res.status(400).json({ message: chassisCheck.message });
      return;
    }
    const capNum = Number(capacityMt);

    const preState = db.read();
    if (
      preState.vehicles.some(
        (v) => v.regNo.replace(/\s+/g, '').toUpperCase() === regCheck.compact
      )
    ) {
      res.status(409).json({ message: 'Vehicle registration number already exists.' });
      return;
    }

    let parivahanResult: ParivahanVehicleVerifyResult | null = null;
    if (verifyWithParivahan && chassisCheck?.valid) {
      const targetComp =
        req.auth!.role === 'ADMIN' && ownerCompanyId && ownerCompanyId !== '__NEW__'
          ? preState.companies.find((c) => c.id === String(ownerCompanyId))
          : preState.companies.find((c) => c.id === req.auth!.companyId);
      const ownerHint =
        String(ownerCompanyName || targetComp?.name || ownerContactName || '').trim() || undefined;
      try {
        parivahanResult = await verifyVehicleWithParivahan({
          regNo: normalizedReg,
          chassisNo: chassisCheck.normalized,
          expectedOwnerName: ownerHint,
          existingVehicles: preState.vehicles,
        });
      } catch (err) {
        res.status(502).json({
          message: `Parivahan verification failed: ${(err as Error).message}`,
        });
        return;
      }

      if (!parivahanResult.verified || !parivahanResult.chassisMatched) {
        res.status(422).json({
          message: parivahanResult.message,
          parivahan: parivahanResult,
        });
        return;
      }
    }

    const out = db.transaction((state) => {
      if (
        state.vehicles.some(
          (v) => v.regNo.replace(/\s+/g, '').toUpperCase() === regCheck.compact
        )
      ) {
        return { status: 409, message: 'Vehicle registration number already exists.' };
      }
      const now = new Date().toISOString();
      let comp = state.companies.find((c) => c.id === req.auth!.companyId);

      if (req.auth!.role === 'ADMIN') {
        if (ownerCompanyId && ownerCompanyId !== '__NEW__') {
          const picked = state.companies.find((c) => c.id === String(ownerCompanyId));
          if (picked) comp = picked;
        } else {
          const existingOwnerUser = normalizedOwnerPhone
            ? state.users.find((u) => u.phone === normalizedOwnerPhone)
            : undefined;
          if (existingOwnerUser) {
            comp = state.companies.find((c) => c.id === existingOwnerUser.companyId) ?? comp;
          } else {
            const newCompId = `comp-${crypto.randomUUID().slice(0, 8)}`;
            const resolvedOwnerCompName =
              String(ownerCompanyName || ownerContactName || 'Fleet Owner Partner').trim();
            comp = {
              id: newCompId,
              name: resolvedOwnerCompName,
              gstin: '',
              pan: '',
              city: String(availableCity || 'Mumbai').trim(),
              kyc: 'APPROVED',
              rating: 4.5,
              createdAt: now,
            };
            state.companies.push(comp);
            if (normalizedOwnerPhone) {
              state.users.push({
                id: `user-${crypto.randomUUID().slice(0, 8)}`,
                phone: normalizedOwnerPhone,
                name: String(ownerContactName || resolvedOwnerCompName).trim(),
                role: 'TRANSPORTER',
                companyId: newCompId,
                createdAt: now,
              });
            }
          }
        }
      }

      const city = String(availableCity || comp?.primaryOriginCity || comp?.city || 'Mumbai').trim();
      const resolvedPreferredDest = String(preferredDest || comp?.primaryDestCity || 'Pune').trim();
      const coords = resolveHubCoords(
        city,
        typeof currentLat === 'number' ? currentLat : undefined,
        typeof currentLng === 'number' ? currentLng : undefined
      ) ?? [19.076, 72.8777];

      const adminApproved = req.auth!.role === 'ADMIN' && Boolean(approveNow);

      const resolvedChassisNo =
        chassisCheck?.normalized || `MAT${crypto.randomInt(100000, 999999)}P1Z`;
      const resolvedVahanStatus = adminApproved
        ? 'MATCHED'
        : parivahanResult
        ? parivahanResult.vahanStatus
        : 'PENDING_CHECK';
      const resolvedChassisStatus = adminApproved
        ? 'VERIFIED'
        : parivahanResult
        ? parivahanResult.chassisStatus
        : 'PENDING';
      const resolvedSyncStatus = adminApproved
        ? 'SYNCED'
        : parivahanResult
        ? parivahanResult.parivahanSyncStatus
        : 'PENDING';

      const vehicle: Vehicle = {
        id: `veh-${crypto.randomUUID().slice(0, 8)}`,
        regNo: normalizedReg,
        category: String(category).trim(),
        capacityMt: capNum,
        ownerId: comp?.id ?? req.auth!.companyId,
        ownerName: comp?.name ?? 'Fleet Partner',
        ownerContactName: ownerContactName ? String(ownerContactName).trim() : comp?.name ?? 'Fleet Owner',
        ownerPhone: normalizedOwnerPhone ?? '+919821144556',
        kyc: adminApproved
          ? 'APPROVED'
          : validatedInitialDocs.length > 0
          ? 'IN_REVIEW'
          : 'PENDING',
        vahanStatus: resolvedVahanStatus,
        vahanOwnerName: parivahanResult?.registeredOwner || comp?.name || 'Fleet Partner',
        vahanCheckedAt: parivahanResult?.checkedAt,
        vahanSource: parivahanResult?.sourceLabel,
        parivahanSyncStatus: resolvedSyncStatus,
        parivahanLastSyncedAt: parivahanResult?.checkedAt,
        parivahanRto: parivahanResult?.rtoOffice,
        parivahanRef: parivahanResult?.parivahanRef,
        parivahanMode: parivahanResult?.mode,
        morthDriverSyncStatus: adminApproved ? 'SYNCED' : 'PENDING',
        requiredDriverClass: inferRequiredClass(String(category), capNum),
        chassisNo: resolvedChassisNo,
        chassisStatus: resolvedChassisStatus,
        permitUntil: permitUntil
          ? new Date(permitUntil).toISOString()
          : parivahanResult?.permitUntil || new Date(Date.now() + 90 * 86400000).toISOString(),
        driverName: driverName ? String(driverName).trim() : undefined,
        driverPhone: normalizedDriverPhone ?? undefined,
        isAvailable:
          adminApproved &&
          Boolean(listAvailable) &&
          (!req.body?.operationalStatus || req.body?.operationalStatus === 'AVAILABLE'),
        operationalStatus: VALID_OPERATIONAL_STATUSES.includes(
          String(req.body?.operationalStatus || '').toUpperCase() as VehicleOperationalStatus
        )
          ? (String(req.body.operationalStatus).toUpperCase() as VehicleOperationalStatus)
          : adminApproved && Boolean(listAvailable)
          ? 'AVAILABLE'
          : 'MAINTENANCE',
        operationalStatusNote: req.body?.operationalStatusNote
          ? String(req.body.operationalStatusNote).trim().slice(0, 200)
          : undefined,
        availableCity: city,
        preferredDest: resolvedPreferredDest,
        availableFrom: now,
        indicativeRatePaise: 5000000,
        currentLat: coords[0],
        currentLng: coords[1],
        currentLocationLabel: currentLocationLabel
          ? String(currentLocationLabel).trim()
          : `${city} Freight Terminal`,
        gpsUpdatedAt: now,
        createdAt: now,
      };
      recordVehicleGpsRoute(
        vehicle,
        city,
        resolvedPreferredDest,
        coords,
        resolveHubCoords(resolvedPreferredDest),
        'REGISTERED_ROUTE'
      );
      state.vehicles.unshift(vehicle);
      const actor = state.users.find((u) => u.id === req.auth!.sub);

      if (validatedInitialDocs.length > 0) {
        for (const docInput of validatedInitialDocs) {
          const docRecord: DocumentRecord = {
            id: `doc-${crypto.randomUUID().slice(0, 8)}`,
            type: docInput.type,
            title: `${docInput.title} · ${vehicle.regNo}`,
            fileKey: `${vehicle.regNo.replace(/\s+/g, '').toLowerCase()}-${docInput.type.toLowerCase()}-${Date.now()}-${docInput.fileName}`,
            vehicleId: vehicle.id,
            companyId: vehicle.ownerId,
            mimeType: docInput.mimeType,
            previewDataUrl: docInput.previewDataUrl,
            expiresAt: docInput.expiresAt,
            uploadedBy: actor?.name ?? vehicle.ownerContactName ?? 'Fleet Partner',
            status: adminApproved ? 'APPROVED' : 'IN_REVIEW',
            reviewNote: adminApproved
              ? 'Verified during Admin on-behalf vehicle registration.'
              : 'Uploaded during fleet truck registration for KYC review.',
            uploadedAt: now,
          };
          state.documents.unshift(docRecord);
        }

        if (!adminApproved) {
          state.notifications.unshift({
            id: `notif-${crypto.randomUUID().slice(0, 8)}`,
            role: 'ADMIN',
            title: `New Truck KYC Upload · ${vehicle.regNo}`,
            body: `${validatedInitialDocs.length} document/photo file(s) submitted by ${vehicle.ownerName} for review.`,
            category: 'KYC',
            targetUrl: `/admin/vehicles/${vehicle.id}`,
            read: false,
            createdAt: now,
          });
        }
      }

      if (parivahanResult) {
        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: actor?.name ?? 'User',
          action: 'PARIVAHAN_VEHICLE_API_VERIFY',
          entity: 'Vehicle',
          entityId: vehicle.id,
          meta: {
            regNo: vehicle.regNo,
            chassisMasked: parivahanResult.chassisMasked,
            rtoOffice: parivahanResult.rtoOffice,
            parivahanRef: parivahanResult.parivahanRef,
            mode: parivahanResult.mode,
          },
          createdAt: now,
        });
      }

      if (req.auth!.role === 'ADMIN') {
        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: actor?.name ?? 'Admin',
          action: 'ADMIN_ADDED_VEHICLE_ON_BEHALF',
          entity: 'Vehicle',
          entityId: vehicle.id,
          meta: {
            regNo: vehicle.regNo,
            ownerId: vehicle.ownerId,
            ownerName: vehicle.ownerName,
            approvedOnCreate: adminApproved,
            uploadedDocsCount: validatedInitialDocs.length,
          },
          createdAt: now,
        });
      }

      return { status: 201, vehicle, uploadedDocsCount: validatedInitialDocs.length };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('kyc:updated', out.vehicle);
    res.status(201).json({
      ...out.vehicle,
      chassisMasked: maskId(out.vehicle.chassisNo, 4, 4),
      uploadedDocsCount: out.uploadedDocsCount,
    });
  });

  app.post('/api/vehicles/:id/sync-registries', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), async (req: AuthedRequest, res: Response) => {
    const {
      ownerContactName,
      ownerPhone,
      driverName,
      driverPhone,
      syncTarget = 'BOTH',
    } = req.body ?? {};

    const normalizedOwnerPhone = ownerPhone ? normalizeIndianPhone(String(ownerPhone)) : undefined;
    const normalizedDriverPhone = driverPhone ? normalizeIndianPhone(String(driverPhone)) : undefined;
    if (ownerPhone && !normalizedOwnerPhone) {
      res.status(400).json({ message: 'Invalid truck owner 10-digit Indian mobile number.' });
      return;
    }
    if (driverPhone && !normalizedDriverPhone) {
      res.status(400).json({ message: 'Invalid driver 10-digit Indian mobile number.' });
      return;
    }

    const snapshot = db.read();
    const existingVeh = snapshot.vehicles.find((v) => v.id === req.params.id);
    if (!existingVeh) {
      res.status(404).json({ message: 'Vehicle not found.' });
      return;
    }
    if (req.auth!.role === 'TRANSPORTER' && existingVeh.ownerId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden.' });
      return;
    }

    let parivahanResult: ParivahanVehicleVerifyResult | null = null;
    if (syncTarget === 'PARIVAHAN' || syncTarget === 'BOTH') {
      try {
        parivahanResult = await verifyVehicleWithParivahan({
          regNo: existingVeh.regNo,
          chassisNo: existingVeh.chassisNo,
          expectedOwnerName: existingVeh.ownerName,
          existingVehicles: snapshot.vehicles.filter((v) => v.id !== existingVeh.id),
        });
      } catch (err) {
        res.status(502).json({ message: (err as Error).message });
        return;
      }
    }

    const out = db.transaction((state) => {
      const vehicle = state.vehicles.find((v) => v.id === req.params.id);
      if (!vehicle) return { status: 404, message: 'Vehicle not found.' };
      if (req.auth!.role === 'TRANSPORTER' && vehicle.ownerId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.' };
      }
      const now = new Date().toISOString();

      if (ownerContactName) vehicle.ownerContactName = String(ownerContactName).trim();
      if (normalizedOwnerPhone) vehicle.ownerPhone = normalizedOwnerPhone;
      if (driverName) vehicle.driverName = String(driverName).trim();
      if (normalizedDriverPhone) vehicle.driverPhone = normalizedDriverPhone;

      if ((syncTarget === 'PARIVAHAN' || syncTarget === 'BOTH') && parivahanResult) {
        vehicle.vahanStatus = parivahanResult.vahanStatus;
        vehicle.chassisStatus = parivahanResult.chassisStatus;
        vehicle.vahanOwnerName = parivahanResult.registeredOwner;
        vehicle.parivahanSyncStatus = parivahanResult.parivahanSyncStatus;
        vehicle.parivahanLastSyncedAt = parivahanResult.checkedAt;
        vehicle.parivahanRto = parivahanResult.rtoOffice;
        vehicle.parivahanRef = parivahanResult.parivahanRef;
        vehicle.parivahanMode = parivahanResult.mode;
        vehicle.vahanSource = parivahanResult.sourceLabel;
        if (!vehicle.vahanConsentAt) vehicle.vahanConsentAt = parivahanResult.checkedAt;
        vehicle.vahanCheckedAt = parivahanResult.checkedAt;
      }

      if (syncTarget === 'MORTH' || syncTarget === 'BOTH') {
        const linkedDriver = vehicle.driverId
          ? state.drivers.find((d) => d.id === vehicle.driverId)
          : undefined;
        if (linkedDriver) {
          if (driverName) linkedDriver.name = String(driverName).trim();
          if (normalizedDriverPhone) linkedDriver.phone = normalizedDriverPhone;
          linkedDriver.checkedAt = now;
          linkedDriver.sourceLabel = 'MoRTH Sarathi Parivahan (sarathi.parivahan.gov.in)';
          vehicle.morthDriverSyncStatus =
            linkedDriver.status === 'EXPIRED' ? 'EXPIRED' : 'SYNCED';
        } else {
          vehicle.morthDriverSyncStatus = vehicle.driverName && vehicle.driverPhone ? 'SYNCED' : 'PENDING';
        }
        vehicle.morthLastSyncedAt = now;
      }

      const actor = state.users.find((u) => u.id === req.auth!.sub);
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'User',
        action: `REGISTRY_SYNC_${String(syncTarget).toUpperCase()}`,
        entity: 'Vehicle',
        entityId: vehicle.id,
        meta: {
          regNo: vehicle.regNo,
          parivahanSyncStatus: vehicle.parivahanSyncStatus,
          parivahanRef: vehicle.parivahanRef,
          morthDriverSyncStatus: vehicle.morthDriverSyncStatus,
        },
        createdAt: now,
      });

      return { status: 200, vehicle };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('kyc:updated', out.vehicle);
    res.json({ ...out.vehicle, chassisMasked: maskId(out.vehicle.chassisNo, 4, 4) });
  });

  app.post('/api/vehicles/:id/gps', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    const locationLabel = String(req.body?.locationLabel || '').trim();
    const availableCity = req.body?.availableCity ? String(req.body.availableCity).trim() : undefined;

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ message: 'Valid GPS latitude and longitude are required.' });
      return;
    }

    const out = db.transaction((state) => {
      const vehicle = state.vehicles.find((v) => v.id === req.params.id);
      if (!vehicle) return { status: 404, message: 'Vehicle not found.' };
      if (req.auth!.role === 'TRANSPORTER' && vehicle.ownerId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.' };
      }
      vehicle.currentLat = Number(lat.toFixed(5));
      vehicle.currentLng = Number(lng.toFixed(5));
      if (locationLabel) vehicle.currentLocationLabel = locationLabel;
      if (availableCity) vehicle.availableCity = availableCity;
      vehicle.gpsUpdatedAt = new Date().toISOString();
      return { status: 200, vehicle };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    res.json(out.vehicle);
  });

  app.patch('/api/vehicles/:id/availability', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const out = db.transaction((state) => {
      const vehicle = state.vehicles.find((v) => v.id === req.params.id);
      if (!vehicle) return { status: 404, message: 'Vehicle not found.' };
      if (req.auth!.role === 'TRANSPORTER' && vehicle.ownerId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.' };
      }

      const rawOpStatus = req.body?.operationalStatus
        ? String(req.body.operationalStatus).toUpperCase().trim()
        : undefined;
      if (rawOpStatus && !VALID_OPERATIONAL_STATUSES.includes(rawOpStatus as VehicleOperationalStatus)) {
        return { status: 400, message: 'Invalid operationalStatus value.' };
      }
      const nextOpStatus = rawOpStatus as VehicleOperationalStatus | undefined;

      const requestedAvailable =
        req.body?.isAvailable !== undefined
          ? Boolean(req.body.isAvailable)
          : nextOpStatus
          ? nextOpStatus === 'AVAILABLE'
          : Boolean(vehicle.isAvailable);

      const finalAvailable = nextOpStatus && nextOpStatus !== 'AVAILABLE' ? false : requestedAvailable;

      if (finalAvailable && vehicle.kyc !== 'APPROVED') {
        return { status: 400, message: 'Only KYC APPROVED vehicles can be listed as Available for matching.' };
      }
      const engagedMap = getEngagedVehicleMap(state);
      const engaged = engagedMap.get(vehicle.id);
      if (finalAvailable && engaged) {
        return {
          status: 409,
          message: `Vehicle ${vehicle.regNo} is engaged on active booking ${engaged.bookingCode} (${engaged.route}). Complete delivery before re-listing.`,
        };
      }

      vehicle.isAvailable = finalAvailable;
      vehicle.operationalStatus =
        nextOpStatus ?? (finalAvailable ? 'AVAILABLE' : vehicle.operationalStatus === 'AVAILABLE' || !vehicle.operationalStatus ? 'MAINTENANCE' : vehicle.operationalStatus);
      if (req.body?.operationalStatusNote !== undefined) {
        const note = String(req.body.operationalStatusNote).trim().slice(0, 200);
        vehicle.operationalStatusNote = note || undefined;
      } else if (vehicle.operationalStatus === 'AVAILABLE') {
        vehicle.operationalStatusNote = undefined;
      }

      if (req.body?.availableCity) {
        vehicle.availableCity = String(req.body.availableCity).trim();
        const c = resolveHubCoords(vehicle.availableCity);
        if (c && (typeof vehicle.currentLat !== 'number' || req.body?.syncGpsToCity)) {
          vehicle.currentLat = c[0];
          vehicle.currentLng = c[1];
          vehicle.currentLocationLabel = `${vehicle.availableCity} Hub`;
          vehicle.gpsUpdatedAt = new Date().toISOString();
        }
      }
      if (req.body?.preferredDest !== undefined) {
        const cleanDest = String(req.body.preferredDest).trim();
        vehicle.preferredDest =
          !cleanDest || ['any', 'any corridor', 'all'].includes(cleanDest.toLowerCase())
            ? undefined
            : cleanDest;
      }
      if (req.body?.availableFrom) {
        const dt = new Date(String(req.body.availableFrom));
        if (!Number.isNaN(dt.getTime())) vehicle.availableFrom = dt.toISOString();
      }
      if (req.body?.indicativeRatePaise !== undefined) {
        const r = Math.round(Number(req.body.indicativeRatePaise));
        if (Number.isInteger(r) && r > 0) vehicle.indicativeRatePaise = r;
      }
      return { status: 200, vehicle };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    res.json(out.vehicle);
  });

  app.post('/api/vehicles/:id/vahan-verify', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), async (req: AuthedRequest, res: Response) => {
    const consentAccepted = req.body?.consentAccepted === true;
    const sandboxScenario = String(req.body?.sandboxScenario || 'AUTO').toUpperCase();
    const consentPurpose = String(
      req.body?.consentPurpose ||
        'MoRTH Parivahan Vahan 4.0 RC ownership parity, chassis match, permit validity, and dispatch compliance check'
    )
      .trim()
      .slice(0, 240);

    if (!consentAccepted) {
      res.status(400).json({ message: 'Explicit fleet owner consent is required before running a Vahan RC registry lookup.' });
      return;
    }
    if (!['AUTO', 'MATCHED', 'NAME_MISMATCH'].includes(sandboxScenario)) {
      res.status(400).json({ message: 'Invalid Vahan verification scenario.' });
      return;
    }

    const snapshot = db.read();
    const targetVeh = snapshot.vehicles.find((v) => v.id === req.params.id);
    if (!targetVeh) {
      res.status(404).json({ message: 'Vehicle not found.' });
      return;
    }
    if (req.auth!.role === 'TRANSPORTER' && targetVeh.ownerId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden.' });
      return;
    }

    const targetCompany = snapshot.companies.find((c) => c.id === targetVeh.ownerId);
    let parivahanResult: ParivahanVehicleVerifyResult | null = null;
    try {
      parivahanResult = await verifyVehicleWithParivahan({
        regNo: targetVeh.regNo,
        chassisNo: targetVeh.chassisNo,
        expectedOwnerName: targetCompany?.name || targetVeh.ownerName,
        existingVehicles: snapshot.vehicles.filter((v) => v.id !== targetVeh.id),
      });
    } catch (err) {
      res.status(502).json({ message: (err as Error).message });
      return;
    }

    const out = db.transaction((state) => {
      const vehicle = state.vehicles.find((v) => v.id === req.params.id);
      if (!vehicle) return { status: 404, message: 'Vehicle not found.' };
      if (req.auth!.role === 'TRANSPORTER' && vehicle.ownerId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.' };
      }
      const company = state.companies.find((c) => c.id === vehicle.ownerId);
      const now = parivahanResult?.checkedAt || new Date().toISOString();
      vehicle.vahanConsentAt = now;
      vehicle.vahanConsentVersion = 'VAHAN-RC-CONSENT-v1.0';
      vehicle.vahanConsentPurpose = consentPurpose;
      vehicle.vahanCheckedAt = now;
      vehicle.vahanSource = parivahanResult?.sourceLabel || 'Parivahan Vahan 4.0 API Gateway';
      vehicle.parivahanRto = parivahanResult?.rtoOffice;
      vehicle.parivahanRef = parivahanResult?.parivahanRef;
      vehicle.parivahanMode = parivahanResult?.mode;
      vehicle.parivahanLastSyncedAt = now;

      if (sandboxScenario === 'MATCHED') {
        vehicle.vahanOwnerName = company?.name || vehicle.ownerName;
        vehicle.vahanStatus = 'MATCHED';
        vehicle.chassisStatus = parivahanResult?.chassisMatched ? 'VERIFIED' : 'RERUB_REQUESTED';
        vehicle.parivahanSyncStatus = parivahanResult?.chassisMatched ? 'SYNCED' : 'MISMATCH';
      } else if (sandboxScenario === 'NAME_MISMATCH') {
        vehicle.vahanStatus = 'NAME_MISMATCH';
        vehicle.parivahanSyncStatus = 'MISMATCH';
        if (vehicle.vahanOwnerName.toLowerCase().trim() === (company?.name || vehicle.ownerName).toLowerCase().trim()) {
          vehicle.vahanOwnerName = `${vehicle.ownerName} (HUF Variance)`;
        }
      } else if (parivahanResult) {
        vehicle.vahanOwnerName = parivahanResult.registeredOwner;
        vehicle.vahanStatus = parivahanResult.vahanStatus;
        vehicle.chassisStatus = parivahanResult.chassisStatus;
        vehicle.parivahanSyncStatus = parivahanResult.parivahanSyncStatus;
      }

      if (vehicle.vahanStatus === 'MATCHED' && vehicle.chassisStatus === 'VERIFIED') {
        vehicle.kyc = 'APPROVED';
      } else if (vehicle.vahanStatus === 'NAME_MISMATCH' && vehicle.kyc === 'APPROVED') {
        vehicle.kyc = 'IN_REVIEW';
      }

      const actor = state.users.find((u) => u.id === req.auth!.sub);
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'User',
        action: 'VAHAN_RC_CONSENT_CHECK',
        entity: 'Vehicle',
        entityId: vehicle.id,
        meta: {
          regNo: vehicle.regNo,
          chassisMasked: maskId(vehicle.chassisNo, 4, 4),
          status: vehicle.vahanStatus,
          chassisStatus: vehicle.chassisStatus,
          rtoOffice: vehicle.parivahanRto,
          parivahanRef: vehicle.parivahanRef,
          consentVersion: vehicle.vahanConsentVersion,
        },
        createdAt: now,
      });

      let notif: NotificationItem | undefined;
      if (vehicle.vahanStatus === 'NAME_MISMATCH') {
        notif = pushNotification(state, {
          role: 'ADMIN',
          title: `Vahan RC mismatch flagged: ${vehicle.regNo}`,
          body: `Registered RC owner "${vehicle.vahanOwnerName}" differs from "${vehicle.ownerName}".`,
          category: 'KYC',
          targetUrl: '/admin/kyc',
        });
      }

      return { status: 200, vehicle, notif };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('kyc:updated', out.vehicle);
    if (out.notif) broadcastEvent('notification:new', out.notif);
    res.json({ ...out.vehicle, chassisMasked: maskId(out.vehicle.chassisNo, 4, 4) });
  });

  app.post('/api/vehicles/:id/documents', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const { type, title, fileKey, fileName, mimeType, previewDataUrl, expiresAt } = req.body ?? {};
    if (!type || (!fileKey && !previewDataUrl && !fileName)) {
      res.status(400).json({ message: 'Document type and file or photo upload are required.' });
      return;
    }

    const validated = validateDocUploadPayload(
      {
        type,
        title,
        fileName: fileName || fileKey,
        mimeType: mimeType || (previewDataUrl ? undefined : 'image/jpeg'),
        previewDataUrl,
        expiresAt,
      },
      { requirePayload: false }
    );
    if (!validated.ok) {
      res.status(400).json({ message: validated.message });
      return;
    }

    const out = db.transaction((state) => {
      const vehicle = state.vehicles.find((v) => v.id === req.params.id);
      if (!vehicle) return { status: 404, message: 'Vehicle not found.' };
      if (req.auth!.role === 'TRANSPORTER' && vehicle.ownerId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.' };
      }
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      const now = new Date().toISOString();

      const doc: DocumentRecord = {
        id: `doc-${crypto.randomUUID().slice(0, 8)}`,
        type: validated.type,
        title: validated.title,
        fileKey: fileKey
          ? String(fileKey).slice(0, 140)
          : `${vehicle.regNo.replace(/\s+/g, '').toLowerCase()}-${validated.type.toLowerCase()}-${Date.now()}-${validated.fileName}`,
        vehicleId: vehicle.id,
        companyId: vehicle.ownerId,
        mimeType: validated.previewDataUrl ? validated.mimeType : mimeType ? validated.mimeType : undefined,
        previewDataUrl: validated.previewDataUrl,
        expiresAt: validated.expiresAt,
        uploadedBy: actor?.name ?? vehicle.ownerContactName ?? 'Fleet Partner',
        status: 'IN_REVIEW',
        uploadedAt: now,
      };
      state.documents.unshift(doc);
      if (validated.type === 'CHASSIS_RUB') {
        vehicle.chassisStatus = 'PENDING';
        vehicle.chassisNote = undefined;
      }
      if (vehicle.kyc === 'REJECTED' || vehicle.kyc === 'PENDING') {
        vehicle.kyc = 'IN_REVIEW';
      }
      state.notifications.unshift({
        id: `notif-${crypto.randomUUID().slice(0, 8)}`,
        role: 'ADMIN',
        title: `${validated.type} Uploaded · ${vehicle.regNo}`,
        body: `${doc.title} submitted by ${actor?.name ?? vehicle.ownerName} for Admin KYC review.`,
        category: 'KYC',
        targetUrl: `/admin/vehicles/${vehicle.id}`,
        read: false,
        createdAt: now,
      });
      return { status: 201, doc };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('kyc:updated', out.doc);
    res.status(201).json(out.doc);
  });

  // DOCUMENT EXPIRY ALERTS (PERMITS, DRIVER DLs, INSURANCE, PUC)
  app.get('/api/compliance/expiry-alerts', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const windowRaw = Number(req.query.windowDays);
    const windowDays = Number.isFinite(windowRaw) ? Math.max(1, Math.min(365, windowRaw)) : 30;
    const state = db.read();
    res.json(buildExpiryAlerts(state, req.auth!.role, req.auth!.companyId, windowDays));
  });

  app.post('/api/compliance/expiry-alerts/notify', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const windowRaw = Number(req.body?.windowDays ?? 30);
    const windowDays = Number.isFinite(windowRaw) ? Math.max(1, Math.min(365, windowRaw)) : 30;

    const out = db.transaction((state) => {
      const feed = buildExpiryAlerts(state, req.auth!.role, req.auth!.companyId, windowDays);
      const recentCutoff = Date.now() - 24 * 3600 * 1000;
      const created: NotificationItem[] = [];

      for (const alert of feed.alerts) {
        const prefix = alert.severity === 'EXPIRED' ? 'Expired Compliance' : 'Expiring Soon';
        const title = `${prefix}: ${alert.title}`;
        const alreadySent = state.notifications.some(
          (n) =>
            n.category === 'KYC' &&
            n.role === req.auth!.role &&
            (req.auth!.role === 'ADMIN' || n.companyId === alert.companyId) &&
            n.title === title &&
            new Date(n.createdAt).getTime() >= recentCutoff
        );
        if (alreadySent) continue;

        const daysText =
          alert.daysRemaining < 0
            ? `expired ${Math.abs(alert.daysRemaining)} day(s) ago`
            : alert.daysRemaining === 0
            ? 'expires today'
            : `expires in ${alert.daysRemaining} day(s)`;

        const notif = pushNotification(state, {
          role: req.auth!.role,
          companyId: req.auth!.role === 'ADMIN' ? undefined : alert.companyId,
          title,
          body: `${alert.subjectLabel} (${alert.docType}) ${daysText}. Upload renewal to prevent dispatch holds.`,
          category: 'KYC',
          targetUrl: alert.actionUrl,
        });
        created.push(notif);
      }

      return { created, totalAlerts: feed.summary.total };
    });

    for (const notif of out.created) {
      broadcastEvent('notification:new', notif);
    }
    res.json({ createdCount: out.created.length, totalAlerts: out.totalAlerts });
  });

  // DRIVERS & SARATHI DL VERIFICATION
  app.get('/api/drivers', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const items =
      req.auth!.role === 'ADMIN'
        ? state.drivers
        : state.drivers.filter((d) => d.companyId === req.auth!.companyId);
    res.json(items.map(sanitizeDriver));
  });

  app.get('/api/drivers/:id/reviews', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const driver = state.drivers.find((d) => d.id === req.params.id);
    if (!driver) {
      res.status(404).json({ message: 'Driver not found.' });
      return;
    }
    if (req.auth!.role === 'TRANSPORTER' && driver.companyId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden: driver belongs to another transporter.' });
      return;
    }
    const reviews = state.reviews.filter((r) => r.driverId === driver.id);
    const tagCounts: Record<string, number> = {};
    for (const r of reviews) {
      for (const t of r.tags) {
        tagCounts[t] = (tagCounts[t] || 0) + 1;
      }
    }
    const tagSummary = Object.entries(tagCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([tag, count]) => ({ tag, count }));

    res.json({
      driver: sanitizeDriver(driver),
      reviews,
      tagSummary,
    });
  });

  app.post('/api/drivers', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const name = String(req.body?.name || '').trim();
    const phone = normalizeIndianPhone(String(req.body?.phone || ''));
    const rawDl = String(req.body?.dlNumber || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const consentAccepted = Boolean(req.body?.consentAccepted);
    const dlValidUntilRaw = String(req.body?.dlValidUntil || '');
    const requestedClasses = Array.isArray(req.body?.authorizedClasses)
      ? (req.body.authorizedClasses.filter((c: unknown) =>
          ['LMV', 'MGV', 'HMV', 'TRANS', 'TRAILER'].includes(String(c))
        ) as VehicleClassCode[])
      : (['TRANS', 'HMV'] as VehicleClassCode[]);

    if (name.length < 2 || !phone || rawDl.length < 10) {
      res.status(400).json({
        message: 'Driver name, valid 10-digit Indian phone, and driving licence number (min 10 chars) are required.',
      });
      return;
    }

    const rawDlDoc = req.body?.dlDocument as Record<string, unknown> | undefined;
    let validatedDlDoc:
      | {
          type: DocType;
          title: string;
          fileName: string;
          mimeType: string;
          previewDataUrl?: string;
          expiresAt?: string;
        }
      | undefined;
    if (rawDlDoc && (rawDlDoc.previewDataUrl || rawDlDoc.fileName)) {
      const checked = validateDocUploadPayload(
        {
          type: 'DL',
          title: rawDlDoc.title || `Sarathi DL · ${name}`,
          fileName: rawDlDoc.fileName || `dl-${Date.now()}.jpg`,
          mimeType: rawDlDoc.mimeType || 'image/jpeg',
          previewDataUrl: rawDlDoc.previewDataUrl,
          expiresAt: rawDlDoc.expiresAt || dlValidUntilRaw || undefined,
        },
        { requirePayload: true }
      );
      if (!checked.ok) {
        res.status(400).json({ message: checked.message });
        return;
      }
      validatedDlDoc = checked;
    }

    const rawPhotoDoc = req.body?.driverPhotoDocument as Record<string, unknown> | undefined;
    let validatedPhotoDoc:
      | {
          type: DocType;
          title: string;
          fileName: string;
          mimeType: string;
          previewDataUrl?: string;
          expiresAt?: string;
        }
      | undefined;
    if (rawPhotoDoc && (rawPhotoDoc.previewDataUrl || rawPhotoDoc.fileName)) {
      const checked = validateDocUploadPayload(
        {
          type: 'DRIVER_PHOTO',
          title: rawPhotoDoc.title || `Driver Photo · ${name}`,
          fileName: rawPhotoDoc.fileName || `driver-photo-${Date.now()}.jpg`,
          mimeType: rawPhotoDoc.mimeType || 'image/jpeg',
          previewDataUrl: rawPhotoDoc.previewDataUrl,
        },
        { requirePayload: true }
      );
      if (!checked.ok) {
        res.status(400).json({ message: checked.message });
        return;
      }
      validatedPhotoDoc = checked;
    }

    const out = db.transaction((state) => {
      if (state.drivers.some((d) => d.dlNumberNormalized === rawDl)) {
        return { status: 409, message: 'A driver with this DL number is already registered.' };
      }
      const company = state.companies.find((c) => c.id === req.auth!.companyId);
      const now = new Date().toISOString();
      const validDt = dlValidUntilRaw ? new Date(dlValidUntilRaw) : new Date(Date.now() + 365 * 86400000);
      const validIso = Number.isNaN(validDt.getTime())
        ? new Date(Date.now() + 365 * 86400000).toISOString()
        : validDt.toISOString();

      let status: DriverVerificationStatus = consentAccepted ? 'VERIFIED' : 'CONSENT_REQUIRED';
      let reviewNote: string | undefined;
      if (consentAccepted && new Date(validIso).getTime() <= Date.now()) {
        status = 'EXPIRED';
        reviewNote = 'Transport validity date is in the past.';
      }

      const driver: Driver = {
        id: `drv-${crypto.randomUUID().slice(0, 8)}`,
        name,
        phone,
        dlNumberNormalized: rawDl,
        dlNumberMasked: maskId(rawDl, 4, 4),
        companyId: req.auth!.companyId,
        companyName: company?.name ?? 'Fleet Partner',
        authorizedClasses: requestedClasses.length > 0 ? requestedClasses : ['TRANS'],
        dlValidUntil: validIso,
        status,
        consentAccepted,
        consentAt: consentAccepted ? now : undefined,
        consentVersion: consentAccepted ? 'SARATHI-DL-CONSENT-v1.0' : undefined,
        consentPurpose: consentAccepted
          ? 'Sarathi Parivahan DL holder match, transport validity expiry, and authorized vehicle class verification'
          : undefined,
        checkedAt: consentAccepted ? now : undefined,
        sourceLabel: consentAccepted ? 'Sarathi Parivahan DL Registry (Sandbox)' : undefined,
        reviewNote,
        createdAt: now,
      };
      state.drivers.unshift(driver);
      const actor = state.users.find((u) => u.id === req.auth!.sub);

      if (validatedDlDoc) {
        const dlDoc: DocumentRecord = {
          id: `doc-${crypto.randomUUID().slice(0, 8)}`,
          type: 'DL',
          title: validatedDlDoc.title || `Sarathi DL · ${driver.name}`,
          fileKey: `driver-${driver.id}-dl-${Date.now()}-${validatedDlDoc.fileName}`,
          driverId: driver.id,
          companyId: driver.companyId,
          mimeType: validatedDlDoc.mimeType,
          previewDataUrl: validatedDlDoc.previewDataUrl,
          expiresAt: validatedDlDoc.expiresAt ?? driver.dlValidUntil,
          uploadedBy: actor?.name ?? driver.companyName,
          status: 'IN_REVIEW',
          uploadedAt: now,
        };
        state.documents.unshift(dlDoc);
        state.notifications.unshift({
          id: `notif-${crypto.randomUUID().slice(0, 8)}`,
          role: 'ADMIN',
          title: `DL Scan Uploaded · ${driver.name}`,
          body: `${dlDoc.title} submitted by ${actor?.name ?? driver.companyName} for Admin KYC review.`,
          category: 'KYC',
          targetUrl: '/admin/documents',
          read: false,
          createdAt: now,
        });
      }

      if (validatedPhotoDoc) {
        const photoDoc: DocumentRecord = {
          id: `doc-${crypto.randomUUID().slice(0, 8)}`,
          type: 'DRIVER_PHOTO',
          title: validatedPhotoDoc.title || `Driver Photo · ${driver.name}`,
          fileKey: `driver-${driver.id}-photo-${Date.now()}-${validatedPhotoDoc.fileName}`,
          driverId: driver.id,
          companyId: driver.companyId,
          mimeType: validatedPhotoDoc.mimeType,
          previewDataUrl: validatedPhotoDoc.previewDataUrl,
          uploadedBy: actor?.name ?? driver.companyName,
          status: 'IN_REVIEW',
          uploadedAt: now,
        };
        state.documents.unshift(photoDoc);
      }

      if (consentAccepted) {
        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: actor?.name ?? 'User',
          action: 'SARATHI_DL_CONSENT_CHECK',
          entity: 'Driver',
          entityId: driver.id,
          meta: {
            dlMasked: driver.dlNumberMasked,
            status: driver.status,
            consentVersion: driver.consentVersion,
          },
          createdAt: now,
        });
      }
      return { status: 201, driver };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('kyc:updated', sanitizeDriver(out.driver));
    res.status(201).json(sanitizeDriver(out.driver));
  });

  app.post('/api/drivers/:id/documents', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const { type, title, fileKey, fileName, mimeType, previewDataUrl, expiresAt } = req.body ?? {};
    const requestedType = String(type || 'DL').toUpperCase();
    if (!['DL', 'DRIVER_PHOTO'].includes(requestedType)) {
      res.status(400).json({ message: 'Driver document type must be DL or DRIVER_PHOTO.' });
      return;
    }

    const validated = validateDocUploadPayload(
      {
        type: requestedType,
        title,
        fileName: fileName || fileKey || `${requestedType.toLowerCase()}-${Date.now()}.jpg`,
        mimeType: mimeType || 'image/jpeg',
        previewDataUrl,
        expiresAt,
      },
      { requirePayload: true }
    );
    if (!validated.ok) {
      res.status(400).json({ message: validated.message });
      return;
    }

    const out = db.transaction((state) => {
      const driver = state.drivers.find((d) => d.id === req.params.id);
      if (!driver) return { status: 404, message: 'Driver not found.' };
      if (req.auth!.role === 'TRANSPORTER' && driver.companyId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.' };
      }
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      const now = new Date().toISOString();

      const doc: DocumentRecord = {
        id: `doc-${crypto.randomUUID().slice(0, 8)}`,
        type: validated.type,
        title:
          validated.title && validated.title !== DOC_DEFAULT_TITLES[validated.type]
            ? validated.title
            : `${validated.type === 'DL' ? 'Sarathi Driving Licence (DL)' : 'Driver Photo'} · ${driver.name}`,
        fileKey: `driver-${driver.id}-${validated.type.toLowerCase()}-${Date.now()}-${validated.fileName}`,
        driverId: driver.id,
        companyId: driver.companyId,
        mimeType: validated.mimeType,
        previewDataUrl: validated.previewDataUrl,
        expiresAt: validated.expiresAt ?? (validated.type === 'DL' ? driver.dlValidUntil : undefined),
        uploadedBy: actor?.name ?? driver.companyName,
        status: 'IN_REVIEW',
        uploadedAt: now,
      };
      state.documents.unshift(doc);
      state.notifications.unshift({
        id: `notif-${crypto.randomUUID().slice(0, 8)}`,
        role: 'ADMIN',
        title: `${validated.type} Scan Uploaded · ${driver.name}`,
        body: `${doc.title} submitted by ${actor?.name ?? driver.companyName} for Admin KYC review.`,
        category: 'KYC',
        targetUrl: '/admin/documents',
        read: false,
        createdAt: now,
      });
      return { status: 201, doc };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('kyc:updated', out.doc);
    res.status(201).json(out.doc);
  });

  app.post('/api/drivers/:id/dl-verify', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const consentAccepted = req.body?.consentAccepted === true;
    const sandboxScenario = String(req.body?.sandboxScenario || '').toUpperCase();
    const dob = String(req.body?.dob || '').trim();
    const consentPurpose = String(
      req.body?.consentPurpose ||
        'Sarathi Parivahan DL holder match, transport validity expiry, and authorized vehicle class verification'
    )
      .trim()
      .slice(0, 240);

    if (!consentAccepted) {
      res.status(400).json({ message: 'Explicit driver consent must be recorded before checking Sarathi Parivahan.' });
      return;
    }
    if (dob && !/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
      res.status(400).json({ message: 'Date of birth must use YYYY-MM-DD format.' });
      return;
    }

    const out = db.transaction((state) => {
      const driver = state.drivers.find((d) => d.id === req.params.id);
      if (!driver) return { status: 404, message: 'Driver not found.' };
      if (req.auth!.role === 'TRANSPORTER' && driver.companyId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.' };
      }

      const now = new Date().toISOString();
      driver.consentAccepted = true;
      driver.consentAt = now;
      driver.consentVersion = 'SARATHI-DL-CONSENT-v1.0';
      driver.consentPurpose = consentPurpose;
      driver.checkedAt = now;
      driver.sourceLabel = 'Sarathi Parivahan DL Registry (Sandbox)';

      let nextStatus: DriverVerificationStatus = 'VERIFIED';
      if (['VERIFIED', 'EXPIRED', 'MISMATCH', 'MANUAL_REVIEW', 'UNAVAILABLE'].includes(sandboxScenario)) {
        nextStatus = sandboxScenario as DriverVerificationStatus;
      } else if (new Date(driver.dlValidUntil).getTime() <= Date.now()) {
        nextStatus = 'EXPIRED';
      }

      driver.status = nextStatus;
      if (nextStatus === 'VERIFIED') {
        if (driver.authorizedClasses.length === 0) {
          driver.authorizedClasses = ['TRANS', 'HMV'];
        }
        if (new Date(driver.dlValidUntil).getTime() <= Date.now()) {
          driver.dlValidUntil = new Date(Date.now() + 365 * 86400000).toISOString();
        }
        driver.reviewNote = dob
          ? `Sarathi DL & DOB (${dob}) matched against authorized transport classes.`
          : 'Sarathi DL record verified & active.';
      } else if (nextStatus === 'EXPIRED') {
        driver.reviewNote = 'Transport endorsement validity has expired in Sarathi.';
      } else if (nextStatus === 'MISMATCH') {
        driver.reviewNote = 'Holder name on Sarathi record does not match fleet roster profile.';
      } else if (nextStatus === 'MANUAL_REVIEW') {
        driver.reviewNote = 'Queued for Golden Wheels KYC officer verification.';
      } else if (nextStatus === 'UNAVAILABLE') {
        driver.reviewNote = 'State Sarathi RTO gateway temporarily unavailable; retry or escalate.';
      }

      const actor = state.users.find((u) => u.id === req.auth!.sub);
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'User',
        action: 'SARATHI_DL_CONSENT_CHECK',
        entity: 'Driver',
        entityId: driver.id,
        meta: {
          dlMasked: driver.dlNumberMasked,
          status: driver.status,
          consentVersion: driver.consentVersion,
        },
        createdAt: now,
      });

      let notif: NotificationItem | undefined;
      if (nextStatus === 'MANUAL_REVIEW' || nextStatus === 'MISMATCH') {
        notif = pushNotification(state, {
          role: 'ADMIN',
          title: `Driver DL review needed: ${driver.name}`,
          body: `${driver.dlNumberMasked} returned ${nextStatus.replace(/_/g, ' ')}.`,
          category: 'KYC',
          targetUrl: '/admin/kyc',
        });
      }

      return { status: 200, driver, notif };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('kyc:updated', sanitizeDriver(out.driver));
    if (out.notif) broadcastEvent('notification:new', out.notif);
    res.json(sanitizeDriver(out.driver));
  });

  app.post('/api/admin/drivers/:id/review', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const decision = String(req.body?.decision || '');
    const note = String(req.body?.note || '').trim();
    if (!['VERIFIED', 'REJECTED'].includes(decision)) {
      res.status(400).json({ message: 'Decision must be VERIFIED or REJECTED.' });
      return;
    }

    const out = db.transaction((state) => {
      const driver = state.drivers.find((d) => d.id === req.params.id);
      if (!driver) return { status: 404, message: 'Driver not found.' };
      driver.status = decision as DriverVerificationStatus;
      driver.checkedAt = new Date().toISOString();
      if (decision === 'VERIFIED' && driver.authorizedClasses.length === 0) {
        driver.authorizedClasses = ['TRANS', 'HMV'];
      }
      if (decision === 'VERIFIED' && new Date(driver.dlValidUntil).getTime() <= Date.now()) {
        driver.dlValidUntil = new Date(Date.now() + 365 * 86400000).toISOString();
      }
      driver.reviewNote =
        note || (decision === 'VERIFIED' ? 'Approved by governance officer after DL verification.' : 'Rejected by governance officer.');

      const actor = state.users.find((u) => u.id === req.auth!.sub);
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Admin',
        action: `DRIVER_DL_${decision}`,
        entity: 'Driver',
        entityId: driver.id,
        meta: { dlMasked: driver.dlNumberMasked, note: driver.reviewNote },
        createdAt: new Date().toISOString(),
      });

      const notif = pushNotification(state, {
        role: 'TRANSPORTER',
        companyId: driver.companyId,
        title: `Driver DL ${decision === 'VERIFIED' ? 'Approved' : 'Rejected'}: ${driver.name}`,
        body: driver.reviewNote,
        category: 'KYC',
        targetUrl: '/transporter/drivers',
      });

      return { status: 200, driver, notif };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('kyc:updated', sanitizeDriver(out.driver));
    broadcastEvent('notification:new', out.notif);
    res.json(sanitizeDriver(out.driver));
  });

  // TRIPS & LIVE TRACKING
  app.get('/api/trips', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const enriched = state.trips
      .map((t) => {
        const rawBooking = state.bookings.find((bk) => bk.id === t.bookingId);
        const load = rawBooking ? state.loads.find((l) => l.id === rawBooking.loadId) : undefined;
        const rawVehicle = state.vehicles.find((v) => v.id === t.vehicleId);
        return { t, rawBooking, load, rawVehicle };
      })
      .filter((item) => {
        if (req.auth!.role === 'ADMIN') return true;
        if (req.auth!.role === 'CONSIGNOR') {
          return item.load?.consignorId === req.auth!.companyId;
        }
        if (req.auth!.role === 'TRANSPORTER') {
          return (
            item.rawBooking?.transporterCompanyId === req.auth!.companyId ||
            item.rawVehicle?.ownerId === req.auth!.companyId
          );
        }
        return false;
      })
      .map(({ t, rawBooking, load, rawVehicle }) => {
        const booking = rawBooking
          ? sanitizeBookingForViewer(
              state,
              rawBooking,
              rawVehicle,
              req.auth!.role,
              req.auth!.companyId
            )
          : undefined;
        const vehicle = sanitizeVehicleForViewer(
          rawVehicle,
          req.auth!.role,
          req.auth!.companyId,
          Boolean(booking?.contactsUnlocked)
        );
        return { ...t, booking, load, vehicle };
      });
    res.json(enriched);
  });

  app.get('/api/analytics/trips', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const rawRange = String(req.query.range || 'all').toLowerCase();
    const range: '7d' | '30d' | 'all' =
      rawRange === '7d' ? '7d' : rawRange === '30d' ? '30d' : 'all';

    const scopedAll = state.trips
      .map((t) => {
        const booking = state.bookings.find((bk) => bk.id === t.bookingId);
        const load = booking ? state.loads.find((l) => l.id === booking.loadId) : undefined;
        const vehicle = state.vehicles.find((v) => v.id === t.vehicleId);
        return { trip: t, booking, load, vehicle };
      })
      .filter(({ booking, load, vehicle }) => {
        if (req.auth!.role === 'ADMIN') return true;
        if (req.auth!.role === 'CONSIGNOR') {
          return load?.consignorId === req.auth!.companyId;
        }
        if (req.auth!.role === 'TRANSPORTER') {
          return (
            booking?.transporterCompanyId === req.auth!.companyId ||
            vehicle?.ownerId === req.auth!.companyId
          );
        }
        return false;
      });

    const cutoffMs =
      range === '7d'
        ? Date.now() - 7 * 86_400_000
        : range === '30d'
        ? Date.now() - 30 * 86_400_000
        : 0;

    const scoped = scopedAll.filter(({ trip, booking }) => {
      if (cutoffMs === 0) return true;
      const refIso = trip.deliveredAt || trip.startedAt || booking?.createdAt;
      if (!refIso) return false;
      const ms = new Date(refIso).getTime();
      return Number.isFinite(ms) && ms >= cutoffMs;
    });

    let completedTrips = 0;
    let activeTrips = 0;
    let disputedTrips = 0;
    let totalDistanceKm = 0;
    let totalTonnageMt = 0;
    let totalFreightPaise = 0;
    let totalMtKm = 0;
    let escrowReleasedPaise = 0;
    let escrowPendingPaise = 0;

    const transitHoursList: number[] = [];
    const speedSamples: number[] = [];
    let onTimeChecked = 0;
    let onTimePassed = 0;

    const corridorMap = new Map<
      string,
      {
        corridor: string;
        originCity: string;
        destCity: string;
        tripsCount: number;
        completedCount: number;
        totalDistanceKm: number;
        totalFreightPaise: number;
        transitHoursSum: number;
        transitHoursCount: number;
      }
    >();

    const recentTrips: Array<{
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
      sortRef: string;
    }> = [];

    const ratingValues: number[] = [];

    for (const { trip, booking, load, vehicle } of scoped) {
      const hasOpenDispute = booking
        ? state.disputes.some((d) => d.bookingId === booking.id && d.status !== 'RESOLVED')
        : false;
      const isDelivered = Boolean(trip.deliveredAt) || load?.status === 'DELIVERED';
      const status: 'DELIVERED' | 'IN_TRANSIT' | 'DISPUTED' = hasOpenDispute
        ? 'DISPUTED'
        : isDelivered
        ? 'DELIVERED'
        : 'IN_TRANSIT';

      if (status === 'DISPUTED') disputedTrips += 1;
      else if (status === 'DELIVERED') completedTrips += 1;
      else activeTrips += 1;

      const distKm = Math.max(0, load?.distanceKm ?? 0);
      const weightMt = Math.max(0, load?.weightMt ?? 0);
      const agreedPaise = booking?.agreedPaise ?? load?.budgetPaise ?? 0;

      totalDistanceKm += distKm;
      totalTonnageMt += weightMt;
      totalFreightPaise += agreedPaise;
      totalMtKm += distKm * weightMt;

      if (booking) {
        if (booking.balanceReleased) {
          escrowReleasedPaise += booking.agreedPaise;
        } else if (booking.advancePaid) {
          escrowReleasedPaise += booking.advancePaise;
          escrowPendingPaise += booking.balancePaise;
        } else {
          escrowPendingPaise += booking.agreedPaise;
        }
      }

      let transitHours: number | null = null;
      if (trip.startedAt && trip.deliveredAt) {
        const hrs =
          (new Date(trip.deliveredAt).getTime() - new Date(trip.startedAt).getTime()) /
          3_600_000;
        if (Number.isFinite(hrs) && hrs > 0) {
          transitHours = Number(hrs.toFixed(1));
          transitHoursList.push(hrs);
        }
      }

      const validPings = (trip.pings ?? []).filter((p) => Number(p.speedKmph) > 0);
      let avgTripSpeed: number | null = null;
      if (validPings.length > 0) {
        const sumSpd = validPings.reduce((s, p) => s + Number(p.speedKmph), 0);
        avgTripSpeed = Math.round(sumSpd / validPings.length);
        speedSamples.push(avgTripSpeed);
      }

      let onTime: boolean | null = null;
      if (isDelivered && distKm > 0 && transitHours !== null) {
        const expectedMaxHrs = Math.max(2, (distKm / 40) * 1.15);
        onTime = transitHours <= expectedMaxHrs;
        onTimeChecked += 1;
        if (onTime) onTimePassed += 1;
      } else if (isDelivered) {
        onTime = !hasOpenDispute;
        onTimeChecked += 1;
        if (onTime) onTimePassed += 1;
      }

      const originCity = load?.originCity || 'Origin';
      const destCity = load?.destCity || 'Destination';
      const corridorKey = `${originCity} → ${destCity}`;
      const existingCor = corridorMap.get(corridorKey) ?? {
        corridor: corridorKey,
        originCity,
        destCity,
        tripsCount: 0,
        completedCount: 0,
        totalDistanceKm: 0,
        totalFreightPaise: 0,
        transitHoursSum: 0,
        transitHoursCount: 0,
      };
      existingCor.tripsCount += 1;
      if (isDelivered) existingCor.completedCount += 1;
      existingCor.totalDistanceKm += distKm;
      existingCor.totalFreightPaise += agreedPaise;
      if (transitHours !== null) {
        existingCor.transitHoursSum += transitHours;
        existingCor.transitHoursCount += 1;
      }
      corridorMap.set(corridorKey, existingCor);

      const tripReviews = state.reviews.filter(
        (r) => r.tripId === trip.id || (booking && r.bookingId === booking.id)
      );
      for (const rev of tripReviews) {
        ratingValues.push(rev.transporterRating);
      }

      recentTrips.push({
        tripId: trip.id,
        bookingCode: booking?.code ?? '—',
        loadCode: load?.code ?? '—',
        route: corridorKey,
        vehicleRegNo: vehicle?.regNo ?? 'Unassigned',
        distanceKm: distKm,
        weightMt,
        agreedPaise,
        perKmPaise: distKm > 0 ? Math.round(agreedPaise / distKm) : 0,
        transitHours,
        avgSpeedKmph: avgTripSpeed,
        status,
        onTime,
        startedAt: trip.startedAt,
        deliveredAt: trip.deliveredAt,
        sortRef: trip.deliveredAt || trip.startedAt || booking?.createdAt || '',
      });
    }

    const totalTrips = scoped.length;
    const avgFreightPaise = totalTrips > 0 ? Math.round(totalFreightPaise / totalTrips) : 0;
    const avgRatePerKmPaise =
      totalDistanceKm > 0 ? Math.round(totalFreightPaise / totalDistanceKm) : 0;
    const avgRatePerMtKmPaise = totalMtKm > 0 ? Math.round(totalFreightPaise / totalMtKm) : 0;
    const avgTransitHours =
      transitHoursList.length > 0
        ? Number(
            (
              transitHoursList.reduce((a, b) => a + b, 0) / transitHoursList.length
            ).toFixed(1)
          )
        : null;
    const avgSpeedKmph =
      speedSamples.length > 0
        ? Math.round(speedSamples.reduce((a, b) => a + b, 0) / speedSamples.length)
        : null;
    const onTimeDeliveryRatePct =
      onTimeChecked > 0 ? Math.round((onTimePassed / onTimeChecked) * 100) : null;
    const disputeRatePct = totalTrips > 0 ? Math.round((disputedTrips / totalTrips) * 100) : 0;
    const avgRating =
      ratingValues.length > 0
        ? Number((ratingValues.reduce((a, b) => a + b, 0) / ratingValues.length).toFixed(1))
        : null;

    const corridors = Array.from(corridorMap.values())
      .map((c) => ({
        corridor: c.corridor,
        originCity: c.originCity,
        destCity: c.destCity,
        tripsCount: c.tripsCount,
        completedCount: c.completedCount,
        totalDistanceKm: c.totalDistanceKm,
        totalFreightPaise: c.totalFreightPaise,
        avgRatePerKmPaise:
          c.totalDistanceKm > 0 ? Math.round(c.totalFreightPaise / c.totalDistanceKm) : 0,
        avgTransitHours:
          c.transitHoursCount > 0
            ? Number((c.transitHoursSum / c.transitHoursCount).toFixed(1))
            : null,
      }))
      .sort((a, b) => b.totalFreightPaise - a.totalFreightPaise || b.tripsCount - a.tripsCount)
      .slice(0, 8);

    const statusCounts: Record<'DELIVERED' | 'IN_TRANSIT' | 'DISPUTED', { count: number; freightPaise: number }> = {
      DELIVERED: { count: 0, freightPaise: 0 },
      IN_TRANSIT: { count: 0, freightPaise: 0 },
      DISPUTED: { count: 0, freightPaise: 0 },
    };
    for (const r of recentTrips) {
      statusCounts[r.status].count += 1;
      statusCounts[r.status].freightPaise += r.agreedPaise;
    }

    recentTrips.sort((a, b) => b.sortRef.localeCompare(a.sortRef));

    res.json({
      range,
      totalAllTimeTrips: scopedAll.length,
      summary: {
        totalTrips,
        completedTrips,
        activeTrips,
        disputedTrips,
        totalDistanceKm,
        totalTonnageMt,
        totalFreightPaise,
        avgFreightPaise,
        avgRatePerKmPaise,
        avgRatePerMtKmPaise,
        avgTransitHours,
        avgSpeedKmph,
        onTimeDeliveryRatePct,
        disputeRatePct,
        escrowReleasedPaise,
        escrowPendingPaise,
        avgRating,
      },
      corridors,
      statusBreakdown: [
        { key: 'DELIVERED', label: 'Delivered & POD Verified', ...statusCounts.DELIVERED },
        { key: 'IN_TRANSIT', label: 'Active in Transit', ...statusCounts.IN_TRANSIT },
        { key: 'DISPUTED', label: 'Disputed / Escrow Paused', ...statusCounts.DISPUTED },
      ],
      recentTrips: recentTrips.slice(0, 8).map(({ sortRef: _s, ...row }) => row),
    });
  });

  app.get('/api/trips/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const trip = state.trips.find((t) => t.id === req.params.id);
    if (!trip) {
      res.status(404).json({ message: 'Trip not found.' });
      return;
    }
    const rawBooking = state.bookings.find((bk) => bk.id === trip.bookingId);
    const load = rawBooking ? state.loads.find((l) => l.id === rawBooking.loadId) : undefined;
    const rawVehicle = state.vehicles.find((v) => v.id === trip.vehicleId);

    if (req.auth!.role === 'CONSIGNOR' && load?.consignorId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden: trip belongs to another consignor.' });
      return;
    }
    if (
      req.auth!.role === 'TRANSPORTER' &&
      rawBooking?.transporterCompanyId !== req.auth!.companyId &&
      rawVehicle?.ownerId !== req.auth!.companyId
    ) {
      res.status(403).json({ message: 'Forbidden: trip belongs to another transporter.' });
      return;
    }

    const booking = rawBooking
      ? sanitizeBookingForViewer(
          state,
          rawBooking,
          rawVehicle,
          req.auth!.role,
          req.auth!.companyId
        )
      : undefined;
    const vehicle = sanitizeVehicleForViewer(
      rawVehicle,
      req.auth!.role,
      req.auth!.companyId,
      Boolean(booking?.contactsUnlocked)
    );
    const documents = state.documents.filter((d) => d.tripId === trip.id);
    const disputes = rawBooking ? state.disputes.filter((d) => d.bookingId === rawBooking.id) : [];
    const reviews = state.reviews.filter((r) => r.tripId === trip.id || (rawBooking && r.bookingId === rawBooking.id));
    const transporterCompany = rawVehicle ? state.companies.find((c) => c.id === rawVehicle.ownerId) : undefined;
    const driver =
      (rawBooking?.driverId ? state.drivers.find((d) => d.id === rawBooking.driverId) : undefined) ??
      (rawVehicle?.driverId ? state.drivers.find((d) => d.id === rawVehicle.driverId) : undefined) ??
      (rawBooking?.driverName && rawVehicle
        ? state.drivers.find(
            (d) =>
              d.companyId === rawVehicle.ownerId &&
              d.name.trim().toLowerCase() === rawBooking.driverName!.trim().toLowerCase()
          )
        : undefined);
    const activeRepair = state.repairRequests.find(
      (rr) =>
        (rr.tripId === trip.id || rr.vehicleId === trip.vehicleId) &&
        !['COMPLETED', 'CANCELLED'].includes(rr.status)
    );
    const latestPing = trip.pings[trip.pings.length - 1];
    const refLat = rawVehicle?.currentLat ?? latestPing?.lat;
    const refLng = rawVehicle?.currentLng ?? latestPing?.lng;
    const nearbyWorkshops = buildNearbyWorkshopList(state, refLat, refLng, {
      radiusKm: 1500,
      includeOutOfRadius: true,
    }).slice(0, 8);
    res.json({
      trip,
      booking,
      load,
      vehicle,
      documents,
      disputes,
      reviews,
      transporterRating: transporterCompany?.rating ?? 4.8,
      transporterReviewCount: transporterCompany?.reviewCount ?? 0,
      driverRating: driver?.rating ?? 4.8,
      driverReviewCount: driver?.reviewCount ?? 0,
      activeRepair: activeRepair ? sanitizeRepairForViewer(activeRepair, req.auth!.role) : null,
      nearbyWorkshops,
    });
  });

  function parseGoogleDurationSec(raw?: string): number | null {
    if (!raw) return null;
    const match = /^([0-9]+(?:\.[0-9]+)?)s$/.exec(String(raw).trim());
    if (!match) return null;
    const sec = Number(match[1]);
    return Number.isFinite(sec) ? sec : null;
  }

  function formatDurationMinutesLabel(totalMinutes: number): string {
    const safe = Math.max(1, Math.round(totalMinutes));
    const hrs = Math.floor(safe / 60);
    const mins = safe % 60;
    if (hrs === 0) return `${mins}m`;
    if (mins === 0) return `${hrs}h`;
    return `${hrs}h ${mins}m`;
  }

  function formatArrivalClockIST(targetDate: Date): string {
    return `${targetDate.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })} IST`;
  }

  interface ServerRoutesTrafficResult {
    ok: boolean;
    distanceKm: number;
    trafficDurationMinutes: number;
    staticDurationMinutes: number;
    trafficDelayMinutes: number;
    stepCorridors: string[];
    rateLimited?: boolean;
  }

  async function fetchServerGoogleRoutesTraffic(params: {
    originLatLng?: [number, number] | null;
    originAddress: string;
    destLatLng?: [number, number] | null;
    destAddress: string;
  }): Promise<ServerRoutesTrafficResult | null> {
    const apiKey =
      process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '';
    if (!apiKey || apiKey.includes('MY_')) return null;

    const toWaypoint = (coords: [number, number] | null | undefined, addr: string) =>
      coords
        ? { location: { latLng: { latitude: coords[0], longitude: coords[1] } } }
        : { address: addr };

    try {
      const resp = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
          'X-Goog-FieldMask':
            'routes.duration,routes.staticDuration,routes.distanceMeters,routes.legs.duration,routes.legs.staticDuration,routes.legs.distanceMeters,routes.legs.steps.staticDuration,routes.legs.steps.distanceMeters,routes.legs.steps.navigationInstruction',
        },
        body: JSON.stringify({
          origin: toWaypoint(params.originLatLng, params.originAddress),
          destination: toWaypoint(params.destLatLng, params.destAddress),
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
        }),
        signal: AbortSignal.timeout(7000),
      });

      if (resp.status === 429) {
        return {
          ok: false,
          distanceKm: 0,
          trafficDurationMinutes: 0,
          staticDurationMinutes: 0,
          trafficDelayMinutes: 0,
          stepCorridors: [],
          rateLimited: true,
        };
      }
      if (!resp.ok) return null;

      const json = (await resp.json()) as {
        routes?: Array<{
          distanceMeters?: number;
          duration?: string;
          staticDuration?: string;
          legs?: Array<{
            steps?: Array<{
              distanceMeters?: number;
              navigationInstruction?: { instructions?: string };
            }>;
          }>;
        }>;
      };
      const primary = json.routes?.[0];
      if (!primary) return null;

      const trafficSec = parseGoogleDurationSec(primary.duration);
      const staticSec = parseGoogleDurationSec(primary.staticDuration) ?? trafficSec;
      if (trafficSec == null || primary.distanceMeters == null) return null;

      const trafficMin = Math.max(1, Math.round(trafficSec / 60));
      const staticMin = Math.max(1, Math.round((staticSec ?? trafficSec) / 60));
      const stepCorridors: string[] = [];
      const steps = primary.legs?.[0]?.steps ?? [];
      for (const st of steps) {
        const inst = st.navigationInstruction?.instructions?.trim();
        if (inst && (st.distanceMeters ?? 0) >= 12000) {
          stepCorridors.push(inst.replace(/\s+/g, ' ').slice(0, 72));
        }
        if (stepCorridors.length >= 4) break;
      }

      return {
        ok: true,
        distanceKm: Math.max(1, Math.round(primary.distanceMeters / 1000)),
        trafficDurationMinutes: trafficMin,
        staticDurationMinutes: staticMin,
        trafficDelayMinutes: trafficMin - staticMin,
        stepCorridors,
      };
    } catch {
      return null;
    }
  }

  function baseFreightSpeedKmph(vehicleType: string, weightMt: number): number {
    const t = vehicleType.toLowerCase();
    let speed = 47;
    if (t.includes('trailer') || t.includes('low-bed') || t.includes('puller')) {
      speed = 40;
    } else if (t.includes('bulker') || t.includes('dumper') || t.includes('hyva')) {
      speed = 43;
    } else if (t.includes('16-wheeler') || t.includes('18-wheeler') || t.includes('14-wheeler')) {
      speed = 44;
    } else if (t.includes('multi-axle') || t.includes('12-wheeler') || t.includes('10-wheeler')) {
      speed = 47;
    } else if (t.includes('container') || t.includes('closed')) {
      speed = 50;
    } else if (t.includes('6-wheeler') || t.includes('eicher') || t.includes('19ft')) {
      speed = 53;
    }
    if (weightMt >= 30) speed -= 2;
    else if (weightMt <= 10) speed += 2;
    return Math.max(34, Math.min(58, speed));
  }

  function buildTripSegmentTelemetry(params: {
    state: DatabaseState;
    trip: Trip;
    booking?: Booking;
    load: Load;
    vehicle?: Vehicle;
    serverTraffic: ServerRoutesTrafficResult | null;
    clientLiveEta?: ClientLiveEtaPayload | null;
  }) {
    const { state, trip, load, vehicle, serverTraffic, clientLiveEta } = params;
    const originCoords = resolveHubCoords(load.originCity);
    const destCoords = resolveHubCoords(load.destCity);
    const latestPing = trip.pings.length > 0 ? trip.pings[trip.pings.length - 1] : null;
    const currentCoords: [number, number] | null = latestPing
      ? [latestPing.lat, latestPing.lng]
      : originCoords;

    // 1. Gather historical trip speeds on this corridor or nearby corridors
    const defaultSpeed = baseFreightSpeedKmph(vehicle?.category || load.vehicleType, load.weightMt);
    const exactCorridorSpeeds: number[] = [];
    const regionalSpeeds: number[] = [];

    for (const histTrip of state.trips) {
      if (histTrip.id === trip.id) continue;
      if (!histTrip.startedAt || !histTrip.deliveredAt) continue;
      const histBooking = state.bookings.find((b) => b.id === histTrip.bookingId);
      const histLoad = histBooking ? state.loads.find((l) => l.id === histBooking.loadId) : undefined;
      if (!histLoad) continue;

      const elapsedHours =
        (new Date(histTrip.deliveredAt).getTime() - new Date(histTrip.startedAt).getTime()) /
        3_600_000;
      if (!Number.isFinite(elapsedHours) || elapsedHours <= 0.5) continue;
      const observedSpeed = Math.max(24, Math.min(64, histLoad.distanceKm / elapsedHours));

      const ho = resolveHubCoords(histLoad.originCity);
      const hd = resolveHubCoords(histLoad.destCity);
      const matchesForward =
        originCoords &&
        destCoords &&
        ho &&
        hd &&
        haversineKm(originCoords[0], originCoords[1], ho[0], ho[1]) <= 65 &&
        haversineKm(destCoords[0], destCoords[1], hd[0], hd[1]) <= 65;
      const matchesReverse =
        originCoords &&
        destCoords &&
        ho &&
        hd &&
        haversineKm(originCoords[0], originCoords[1], hd[0], hd[1]) <= 65 &&
        haversineKm(destCoords[0], destCoords[1], ho[0], ho[1]) <= 65;

      if (matchesForward || matchesReverse) {
        exactCorridorSpeeds.push(observedSpeed);
      } else {
        regionalSpeeds.push(observedSpeed);
      }
    }

    // Factor GPS route history frequencies on vehicles operating this corridor
    let gpsHistoryTrips = 0;
    for (const v of state.vehicles) {
      for (const h of v.gpsRouteHistory ?? []) {
        if (!originCoords || !destCoords) continue;
        const nearForward =
          haversineKm(originCoords[0], originCoords[1], h.originLat, h.originLng) <= 55 &&
          haversineKm(destCoords[0], destCoords[1], h.destLat, h.destLng) <= 55;
        const nearReverse =
          haversineKm(originCoords[0], originCoords[1], h.destLat, h.destLng) <= 55 &&
          haversineKm(destCoords[0], destCoords[1], h.originLat, h.originLng) <= 55;
        if (nearForward || nearReverse) {
          gpsHistoryTrips += h.tripsCount || 1;
        }
      }
    }

    const avg = (arr: number[]) =>
      arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
    const corridorObservedSpeed = avg(exactCorridorSpeeds);
    const regionalObservedSpeed = avg(regionalSpeeds);

    const historicalHighwaySpeed = corridorObservedSpeed
      ? Math.round((corridorObservedSpeed * 0.65 + defaultSpeed * 0.35) * 10) / 10
      : regionalObservedSpeed
      ? Math.round((regionalObservedSpeed * 0.3 + defaultSpeed * 0.7) * 10) / 10
      : defaultSpeed;

    const historicalSamplesCount =
      exactCorridorSpeeds.length + gpsHistoryTrips + regionalSpeeds.length;

    // 2. Compute traveled vs remaining distance
    let completedDistanceKm = 0;
    if (latestPing && originCoords) {
      const straightDone = haversineKm(originCoords[0], originCoords[1], latestPing.lat, latestPing.lng);
      completedDistanceKm = Math.min(
        Math.max(0, Math.round(straightDone * 1.18)),
        Math.max(0, load.distanceKm - 15)
      );
    }

    let fallbackRemainingKm = Math.max(12, load.distanceKm - completedDistanceKm);
    if (currentCoords && destCoords) {
      const roadRemaining = Math.max(8, Math.round(haversineKm(currentCoords[0], currentCoords[1], destCoords[0], destCoords[1]) * 1.22));
      if (!latestPing) {
        fallbackRemainingKm = Math.max(load.distanceKm, roadRemaining);
      } else {
        fallbackRemainingKm = roadRemaining;
      }
    }

    const hasServerTraffic = Boolean(serverTraffic && serverTraffic.ok);
    const hasClientTraffic = Boolean(
      clientLiveEta &&
        Number.isFinite(clientLiveEta.durationMillis) &&
        clientLiveEta.durationMillis > 0
    );

    const trafficSource: TripAiEtaPrediction['trafficSource'] = hasServerTraffic
      ? 'GOOGLE_ROUTES_SERVER'
      : hasClientTraffic
      ? 'GOOGLE_ROUTES_CLIENT'
      : 'TELEMETRY_ONLY';

    const remainingDistanceKm = hasServerTraffic
      ? serverTraffic!.distanceKm
      : hasClientTraffic && clientLiveEta!.distanceKm > 0
      ? Math.round(clientLiveEta!.distanceKm)
      : fallbackRemainingKm;

    const googleTrafficRemainingMinutes = hasServerTraffic
      ? serverTraffic!.trafficDurationMinutes
      : hasClientTraffic
      ? Math.max(1, Math.round(clientLiveEta!.durationMillis / 60000))
      : null;

    const googleStaticRemainingMinutes = hasServerTraffic
      ? serverTraffic!.staticDurationMinutes
      : hasClientTraffic && clientLiveEta!.staticDurationMillis
      ? Math.max(1, Math.round(clientLiveEta!.staticDurationMillis / 60000))
      : null;

    const totalTrafficDelayMinutes =
      googleTrafficRemainingMinutes != null && googleStaticRemainingMinutes != null
        ? googleTrafficRemainingMinutes - googleStaticRemainingMinutes
        : hasClientTraffic && typeof clientLiveEta!.trafficDelayMinutes === 'number'
        ? Math.round(clientLiveEta!.trafficDelayMinutes)
        : 0;

    // 3. Build segments (Completed leg if moved + Active & Upcoming remaining corridor legs)
    const segments: TripRouteSegmentEta[] = [];
    let segIdx = 1;

    if (latestPing && completedDistanceKm >= 8) {
      const elapsedMinutes = trip.startedAt
        ? Math.max(10, Math.round((Date.now() - new Date(trip.startedAt).getTime()) / 60000))
        : Math.round((completedDistanceKm / historicalHighwaySpeed) * 60);
      const histLegMinutes = Math.max(
        10,
        Math.round((completedDistanceKm / historicalHighwaySpeed) * 60)
      );
      segments.push({
        segmentIndex: segIdx++,
        label: 'Completed Corridor Leg',
        fromLabel: `${load.originCity} Origin Gate`,
        toLabel: latestPing.locationLabel,
        distanceKm: completedDistanceKm,
        status: 'COMPLETED',
        historicalAvgMinutes: histLegMinutes,
        historicalSpeedKmph: historicalHighwaySpeed,
        googleTrafficMinutes: null,
        googleBaselineMinutes: null,
        trafficDelayMinutes: null,
        aiPredictedMinutes: elapsedMinutes,
        sampleTripsCount: Math.max(1, exactCorridorSpeeds.length + gpsHistoryTrips),
        congestionLevel: 'LOW',
        notes: `Logged at ${latestPing.speedKmph} km/h avg ping telemetry.`,
      });
    }

    const startPointLabel = latestPing ? latestPing.locationLabel : `${load.originCity} Origin Gate`;
    const endPointLabel = `${load.destCity} Unloading Gate`;

    // Partition remaining corridor into logical freight segments
    const remainingSpecs: Array<{
      label: string;
      fromLabel: string;
      toLabel: string;
      distanceKm: number;
      status: 'ACTIVE' | 'UPCOMING';
      speedFactor: number;
      checkpostDwellMinutes: number;
      delayWeight: number;
      stepHint?: string;
    }> = [];

    if (remainingDistanceKm <= 75) {
      remainingSpecs.push({
        label: 'Final Corridor & Destination Gate Approach',
        fromLabel: startPointLabel,
        toLabel: endPointLabel,
        distanceKm: remainingDistanceKm,
        status: 'ACTIVE',
        speedFactor: 0.78, // last-mile urban industrial gate speeds are slower
        checkpostDwellMinutes: 12,
        delayWeight: 1,
        stepHint: serverTraffic?.stepCorridors?.[0],
      });
    } else if (remainingDistanceKm <= 260) {
      const approachKm = Math.max(22, Math.min(45, Math.round(remainingDistanceKm * 0.22)));
      const highwayKm = Math.max(15, remainingDistanceKm - approachKm);
      remainingSpecs.push({
        label: 'Active Highway Corridor Stretch',
        fromLabel: startPointLabel,
        toLabel: `${load.destCity} Outer Ring Bypass`,
        distanceKm: highwayKm,
        status: 'ACTIVE',
        speedFactor: 1.0,
        checkpostDwellMinutes: 10,
        delayWeight: 0.52,
        stepHint: serverTraffic?.stepCorridors?.[0],
      });
      remainingSpecs.push({
        label: 'Destination Industrial Zone & Gate Approach',
        fromLabel: `${load.destCity} Outer Ring Bypass`,
        toLabel: endPointLabel,
        distanceKm: approachKm,
        status: 'UPCOMING',
        speedFactor: 0.72,
        checkpostDwellMinutes: 15,
        delayWeight: 0.48,
        stepHint: serverTraffic?.stepCorridors?.[1],
      });
    } else {
      const approachKm = Math.max(28, Math.min(50, Math.round(remainingDistanceKm * 0.14)));
      const activeKm = Math.round((remainingDistanceKm - approachKm) * 0.48);
      const midKm = Math.max(20, remainingDistanceKm - approachKm - activeKm);
      const borderCrossed = Boolean(
        trip.milestones.find((m) => m.key === 'BORDER_CROSSED')?.completedAt
      );
      remainingSpecs.push({
        label: 'Active Highway Segment (Next Toll Sector)',
        fromLabel: startPointLabel,
        toLabel: 'Mid-Corridor Highway Junction',
        distanceKm: activeKm,
        status: 'ACTIVE',
        speedFactor: 1.02,
        checkpostDwellMinutes: 8,
        delayWeight: 0.34,
        stepHint: serverTraffic?.stepCorridors?.[0],
      });
      remainingSpecs.push({
        label: borderCrossed
          ? 'Main Express Corridor & Weighbridge Sector'
          : 'Inter-State Border & Express Toll Sector',
        fromLabel: 'Mid-Corridor Highway Junction',
        toLabel: `${load.destCity} Outer Ring Bypass`,
        distanceKm: midKm,
        status: 'UPCOMING',
        speedFactor: 0.96,
        checkpostDwellMinutes: borderCrossed ? 12 : 24,
        delayWeight: 0.36,
        stepHint: serverTraffic?.stepCorridors?.[1],
      });
      remainingSpecs.push({
        label: 'Destination Metro Approach & Unloading Gate',
        fromLabel: `${load.destCity} Outer Ring Bypass`,
        toLabel: endPointLabel,
        distanceKm: approachKm,
        status: 'UPCOMING',
        speedFactor: 0.7,
        checkpostDwellMinutes: 15,
        delayWeight: 0.3,
        stepHint: serverTraffic?.stepCorridors?.[2],
      });
    }

    const totalWeight = remainingSpecs.reduce((acc, s) => acc + s.delayWeight, 0) || 1;
    let allocatedTrafficMins = 0;
    let allocatedStaticMins = 0;

    remainingSpecs.forEach((spec, i) => {
      const segHistSpeed = Math.round(historicalHighwaySpeed * spec.speedFactor * 10) / 10;
      const segHistMin = Math.max(
        10,
        Math.round((spec.distanceKm / segHistSpeed) * 60 + spec.checkpostDwellMinutes)
      );

      let segTrafficMin: number | null = null;
      let segStaticMin: number | null = null;
      let segDelayMin: number | null = null;

      if (googleTrafficRemainingMinutes != null) {
        const isLast = i === remainingSpecs.length - 1;
        const share = spec.delayWeight / totalWeight;
        segTrafficMin = isLast
          ? Math.max(5, googleTrafficRemainingMinutes - allocatedTrafficMins)
          : Math.max(5, Math.round(googleTrafficRemainingMinutes * share));
        allocatedTrafficMins += segTrafficMin;

        if (googleStaticRemainingMinutes != null) {
          segStaticMin = isLast
            ? Math.max(5, googleStaticRemainingMinutes - allocatedStaticMins)
            : Math.max(5, Math.round(googleStaticRemainingMinutes * share));
          allocatedStaticMins += segStaticMin;
          segDelayMin = segTrafficMin - segStaticMin;
        } else {
          segDelayMin = Math.round(totalTrafficDelayMinutes * share);
        }
      }

      const ratioVsStatic =
        segTrafficMin && segStaticMin && segStaticMin > 0 ? segTrafficMin / segStaticMin : 1;
      const congestionLevel: SegmentCongestionLevel =
        segTrafficMin == null
          ? 'UNKNOWN'
          : ratioVsStatic >= 1.22 || (segDelayMin ?? 0) >= 25
          ? 'HEAVY'
          : ratioVsStatic >= 1.08 || (segDelayMin ?? 0) >= 8
          ? 'MODERATE'
          : 'LOW';

      segments.push({
        segmentIndex: segIdx++,
        label: spec.label,
        fromLabel: spec.fromLabel,
        toLabel: spec.toLabel,
        distanceKm: spec.distanceKm,
        status: spec.status,
        historicalAvgMinutes: segHistMin,
        historicalSpeedKmph: segHistSpeed,
        googleTrafficMinutes: segTrafficMin,
        googleBaselineMinutes: segStaticMin,
        trafficDelayMinutes: segDelayMin,
        aiPredictedMinutes: segHistMin,
        sampleTripsCount: Math.max(1, historicalSamplesCount),
        congestionLevel,
        notes: spec.stepHint,
      });
    });

    const historicalBaselineRemainingMinutes = segments
      .filter((s) => s.status !== 'COMPLETED')
      .reduce((acc, s) => acc + s.historicalAvgMinutes, 0);

    return {
      trafficSource,
      remainingDistanceKm,
      historicalHighwaySpeed,
      historicalSamplesCount,
      historicalBaselineRemainingMinutes,
      googleTrafficRemainingMinutes,
      googleStaticRemainingMinutes,
      totalTrafficDelayMinutes,
      latestPing,
      segments,
    };
  }

  app.get('/api/trips/:id/eta-telemetry', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const trip = state.trips.find((t) => t.id === req.params.id);
    if (!trip) {
      res.status(404).json({ message: 'Trip not found.' });
      return;
    }
    const rawBooking = state.bookings.find((bk) => bk.id === trip.bookingId);
    const load = rawBooking ? state.loads.find((l) => l.id === rawBooking.loadId) : undefined;
    const rawVehicle = state.vehicles.find((v) => v.id === trip.vehicleId);
    if (!load) {
      res.status(404).json({ message: 'Load linked to trip not found.' });
      return;
    }

    if (req.auth!.role === 'CONSIGNOR' && load.consignorId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden: trip belongs to another consignor.' });
      return;
    }
    if (
      req.auth!.role === 'TRANSPORTER' &&
      rawBooking?.transporterCompanyId !== req.auth!.companyId &&
      rawVehicle?.ownerId !== req.auth!.companyId
    ) {
      res.status(403).json({ message: 'Forbidden: trip belongs to another transporter.' });
      return;
    }

    const telemetry = buildTripSegmentTelemetry({
      state,
      trip,
      booking: rawBooking,
      load,
      vehicle: rawVehicle,
      serverTraffic: null,
      clientLiveEta: null,
    });

    res.json({
      tripId: trip.id,
      loadCode: load.code,
      originCity: load.originCity,
      destCity: load.destCity,
      delivered: Boolean(trip.deliveredAt || load.status === 'DELIVERED'),
      ...telemetry,
    });
  });

  app.post('/api/trips/:id/ai-eta', requireAuth, async (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const trip = state.trips.find((t) => t.id === req.params.id);
    if (!trip) {
      res.status(404).json({ message: 'Trip not found.' });
      return;
    }
    const rawBooking = state.bookings.find((bk) => bk.id === trip.bookingId);
    const load = rawBooking ? state.loads.find((l) => l.id === rawBooking.loadId) : undefined;
    const rawVehicle = state.vehicles.find((v) => v.id === trip.vehicleId);
    if (!load) {
      res.status(404).json({ message: 'Load linked to trip not found.' });
      return;
    }

    if (req.auth!.role === 'CONSIGNOR' && load.consignorId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden: trip belongs to another consignor.' });
      return;
    }
    if (
      req.auth!.role === 'TRANSPORTER' &&
      rawBooking?.transporterCompanyId !== req.auth!.companyId &&
      rawVehicle?.ownerId !== req.auth!.companyId
    ) {
      res.status(403).json({ message: 'Forbidden: trip belongs to another transporter.' });
      return;
    }

    if (trip.deliveredAt || load.status === 'DELIVERED') {
      res.status(400).json({
        message: 'Trip is already delivered; live AI ETA prediction only runs on active or scheduled trips.',
      });
      return;
    }

    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey || geminiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({
        message:
          'GEMINI_API_KEY is not configured in server secrets. Configure GEMINI_API_KEY in Settings > Secrets to generate AI ETA predictions.',
      });
      return;
    }

    const clientLiveEta =
      req.body?.clientLiveEta && typeof req.body.clientLiveEta === 'object'
        ? (req.body.clientLiveEta as ClientLiveEtaPayload)
        : null;

    const originCoords = resolveHubCoords(load.originCity);
    const destCoords = resolveHubCoords(load.destCity);
    const latestPing = trip.pings.length > 0 ? trip.pings[trip.pings.length - 1] : null;
    const activeOriginCoords: [number, number] | null = latestPing
      ? [latestPing.lat, latestPing.lng]
      : originCoords;

    const serverTraffic = await fetchServerGoogleRoutesTraffic({
      originLatLng: activeOriginCoords,
      originAddress: load.originAddress
        ? `${load.originAddress}, ${load.originCity}, India`
        : `${load.originCity}, India`,
      destLatLng: destCoords,
      destAddress: load.destAddress
        ? `${load.destAddress}, ${load.destCity}, India`
        : `${load.destCity}, India`,
    });

    const telemetry = buildTripSegmentTelemetry({
      state,
      trip,
      booking: rawBooking,
      load,
      vehicle: rawVehicle,
      serverTraffic,
      clientLiveEta,
    });

    const remainingSegments = telemetry.segments.filter((s) => s.status !== 'COMPLETED');
    const nowIst = new Date().toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    });

    try {
      const ai = new GoogleGenAI({
        apiKey: geminiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const promptPayload = {
        currentTimeIst: nowIst,
        corridor: `${load.originCity} -> ${load.destCity}`,
        vehicleType: rawVehicle?.category || load.vehicleType,
        cargoMaterial: load.material,
        grossWeightMt: load.weightMt,
        remainingDistanceKm: telemetry.remainingDistanceKm,
        currentGpsPing: latestPing
          ? {
              locationLabel: latestPing.locationLabel,
              speedKmph: latestPing.speedKmph,
              recordedAt: latestPing.at,
            }
          : null,
        googleMapsTraffic: {
          source: telemetry.trafficSource,
          liveTrafficRemainingMinutes: telemetry.googleTrafficRemainingMinutes,
          staticUncongestedMinutes: telemetry.googleStaticRemainingMinutes,
          trafficDelayMinutes: telemetry.totalTrafficDelayMinutes,
        },
        historicalSegmentTelemetry: {
          historicalSamplesCount: telemetry.historicalSamplesCount,
          historicalCorridorAvgSpeedKmph: telemetry.historicalHighwaySpeed,
          historicalBaselineRemainingMinutes: telemetry.historicalBaselineRemainingMinutes,
        },
        segments: telemetry.segments.map((s) => ({
          segmentIndex: s.segmentIndex,
          label: s.label,
          status: s.status,
          distanceKm: s.distanceKm,
          historicalAvgMinutes: s.historicalAvgMinutes,
          historicalSpeedKmph: s.historicalSpeedKmph,
          googleTrafficMinutes: s.googleTrafficMinutes,
          trafficDelayMinutes: s.trafficDelayMinutes,
          congestionLevel: s.congestionLevel,
          highwayHint: s.notes || null,
        })),
      };

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Predict the remaining transit ETA for this active Indian commercial freight shipment by synthesizing Google Maps traffic telemetry with historical route-segment transit times:\n${JSON.stringify(promptPayload, null, 2)}`,
        config: {
          systemInstruction: `You are a commercial freight logistics ETA specialist for Golden Wheels Roadlines in India.
Combine the supplied Google Maps live traffic duration (which models passenger vehicle traffic) with historical heavy commercial truck route-segment transit times, weighbridge/checkpost dwell, vehicle weight class, current GPS speed, and IST time of day.
Rules:
1. Return strictly valid JSON matching the requested schema.
2. Predict realistic commercial truck transit times for every remaining segment (status ACTIVE or UPCOMING). Heavy commercial trucks in India typically run 12%–25% slower than passenger car Google Maps static times on long NH corridors and face urban gate/checkpost queuing.
3. Make sure predictedTotalRemainingMinutes equals the sum of aiPredictedMinutes across the ACTIVE and UPCOMING segments (do not add COMPLETED segment elapsed time into remaining minutes).
4. Keep aiSummary, riskFactors, and recommendations concise, specific to this corridor and segment data, and actionable for consignors and fleet dispatchers.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              predictedTotalRemainingMinutes: { type: Type.INTEGER },
              confidencePercent: { type: Type.INTEGER },
              confidenceLabel: { type: Type.STRING },
              aiSummary: { type: Type.STRING },
              riskFactors: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              recommendations: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              segmentPredictions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    segmentIndex: { type: Type.INTEGER },
                    aiPredictedMinutes: { type: Type.INTEGER },
                    congestionLevel: { type: Type.STRING },
                    notes: { type: Type.STRING },
                  },
                  required: ['segmentIndex', 'aiPredictedMinutes', 'congestionLevel'],
                },
              },
            },
            required: [
              'predictedTotalRemainingMinutes',
              'confidencePercent',
              'confidenceLabel',
              'aiSummary',
              'riskFactors',
              'recommendations',
              'segmentPredictions',
            ],
          },
        },
      });

      const rawText = response.text?.trim();
      if (!rawText) {
        res.status(502).json({ message: 'Gemini returned an empty ETA prediction response.' });
        return;
      }

      const parsed = JSON.parse(rawText) as {
        predictedTotalRemainingMinutes?: number;
        confidencePercent?: number;
        confidenceLabel?: string;
        aiSummary?: string;
        riskFactors?: string[];
        recommendations?: string[];
        segmentPredictions?: Array<{
          segmentIndex: number;
          aiPredictedMinutes: number;
          congestionLevel?: string;
          notes?: string;
        }>;
      };

      const predMap = new Map<number, { mins: number; congestion: SegmentCongestionLevel; notes?: string }>();
      for (const sp of parsed.segmentPredictions ?? []) {
        const congUpper = String(sp.congestionLevel || '').toUpperCase();
        const congestion: SegmentCongestionLevel =
          congUpper === 'LOW' || congUpper === 'MODERATE' || congUpper === 'HEAVY'
            ? congUpper
            : 'UNKNOWN';
        predMap.set(Number(sp.segmentIndex), {
          mins: Math.max(5, Math.round(Number(sp.aiPredictedMinutes) || 15)),
          congestion,
          notes: sp.notes ? String(sp.notes).slice(0, 160) : undefined,
        });
      }

      const mergedSegments: TripRouteSegmentEta[] = telemetry.segments.map((seg) => {
        if (seg.status === 'COMPLETED') return seg;
        const aiSeg = predMap.get(seg.segmentIndex);
        if (!aiSeg) return seg;
        return {
          ...seg,
          aiPredictedMinutes: aiSeg.mins,
          congestionLevel:
            aiSeg.congestion !== 'UNKNOWN' ? aiSeg.congestion : seg.congestionLevel,
          notes: aiSeg.notes || seg.notes,
        };
      });

      const summedRemaining = mergedSegments
        .filter((s) => s.status !== 'COMPLETED')
        .reduce((acc, s) => acc + s.aiPredictedMinutes, 0);

      const predictedTotalRemainingMinutes = Math.max(
        5,
        summedRemaining > 0
          ? summedRemaining
          : Math.round(
              Number(parsed.predictedTotalRemainingMinutes) ||
                telemetry.historicalBaselineRemainingMinutes
            )
      );

      const etaDate = new Date(Date.now() + predictedTotalRemainingMinutes * 60_000);
      const confidencePercent = Math.max(
        45,
        Math.min(98, Math.round(Number(parsed.confidencePercent) || 82))
      );
      const rawConfLabel = String(parsed.confidenceLabel || '').toUpperCase();
      const confidenceLabel: 'HIGH' | 'MEDIUM' | 'LOW' =
        rawConfLabel === 'HIGH' || rawConfLabel === 'MEDIUM' || rawConfLabel === 'LOW'
          ? rawConfLabel
          : confidencePercent >= 80
          ? 'HIGH'
          : confidencePercent >= 65
          ? 'MEDIUM'
          : 'LOW';

      const prediction: TripAiEtaPrediction = {
        tripId: trip.id,
        loadCode: load.code,
        originCity: load.originCity,
        destCity: load.destCity,
        generatedAt: new Date().toISOString(),
        model: 'gemini-4-hydrogen',
        predictedTotalRemainingMinutes,
        predictedRemainingLabel: formatDurationMinutesLabel(predictedTotalRemainingMinutes),
        predictedArrivalIso: etaDate.toISOString(),
        predictedArrivalIst: formatArrivalClockIST(etaDate),
        confidencePercent,
        confidenceLabel,
        historicalBaselineRemainingMinutes: telemetry.historicalBaselineRemainingMinutes,
        googleTrafficRemainingMinutes: telemetry.googleTrafficRemainingMinutes,
        googleStaticRemainingMinutes: telemetry.googleStaticRemainingMinutes,
        trafficDelayMinutes: telemetry.totalTrafficDelayMinutes,
        netVarianceVsTrafficMinutes:
          telemetry.googleTrafficRemainingMinutes != null
            ? predictedTotalRemainingMinutes - telemetry.googleTrafficRemainingMinutes
            : null,
        remainingDistanceKm: telemetry.remainingDistanceKm,
        trafficSource: telemetry.trafficSource,
        historicalSamplesCount: telemetry.historicalSamplesCount,
        aiSummary:
          String(parsed.aiSummary || '').trim() ||
          `AI combined live corridor traffic with ${telemetry.historicalSamplesCount} historical freight runs across ${remainingSegments.length} remaining segments.`,
        riskFactors: Array.isArray(parsed.riskFactors)
          ? parsed.riskFactors.map((r) => String(r)).slice(0, 4)
          : [],
        recommendations: Array.isArray(parsed.recommendations)
          ? parsed.recommendations.map((r) => String(r)).slice(0, 4)
          : [],
        segments: mergedSegments,
      };

      res.json(prediction);
    } catch (err) {
      const msg = String((err as { message?: string })?.message || err || '');
      const status = (err as { status?: number })?.status;
      console.error('Trip AI ETA Gemini error:', err);
      if (status === 429 || msg.includes('429') || msg.toUpperCase().includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          message: 'AI ETA predictor quota temporarily reached. Please retry in a few moments.',
        });
        return;
      }
      res.status(502).json({
        message: 'Unable to generate Gemini AI ETA prediction right now. Please check GEMINI_API_KEY or retry.',
      });
    }
  });

  app.get('/api/trips/:id/invoice', requireAuth, requireRole('CONSIGNOR', 'TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const compiled = compileTripInvoice(
      state,
      req.params.id,
      req.auth!.role as 'CONSIGNOR' | 'TRANSPORTER' | 'ADMIN'
    );
    if (!compiled.ok) {
      res.status(compiled.status).json({ message: compiled.message });
      return;
    }
    if (req.auth!.role === 'CONSIGNOR' && compiled.load.consignorId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden: invoice belongs to another consignor.' });
      return;
    }
    if (req.auth!.role === 'TRANSPORTER' && compiled.vehicle?.ownerId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden: invoice belongs to another fleet operator.' });
      return;
    }
    res.json(compiled.invoice);
  });

  app.get('/api/trips/:id/invoice.pdf', requireAuth, requireRole('CONSIGNOR', 'TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const compiled = compileTripInvoice(
      state,
      req.params.id,
      req.auth!.role as 'CONSIGNOR' | 'TRANSPORTER' | 'ADMIN'
    );
    if (!compiled.ok) {
      res.status(compiled.status).json({ message: compiled.message });
      return;
    }
    if (req.auth!.role === 'CONSIGNOR' && compiled.load.consignorId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden: invoice belongs to another consignor.' });
      return;
    }
    if (req.auth!.role === 'TRANSPORTER' && compiled.vehicle?.ownerId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden: invoice belongs to another fleet operator.' });
      return;
    }
    const pdfBuffer = renderTripInvoicePdf(compiled.invoice);
    const safeFile = `${compiled.invoice.invoiceNumber.replace(/[^A-Z0-9-]/gi, '')}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFile}"`);
    res.setHeader('Content-Length', String(pdfBuffer.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(pdfBuffer);
  });

  app.post('/api/trips/:id/start', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const out = db.transaction((state) => {
      const trip = state.trips.find((t) => t.id === req.params.id);
      if (!trip) return { status: 404, message: 'Trip not found.' };
      const booking = state.bookings.find((bk) => bk.id === trip.bookingId);
      if (!booking || !booking.advancePaid) {
        const pct = booking ? bookingAdvancePercent(booking) : 15;
        return { status: 400, message: `Cannot start trip until ${pct}% escrow advance is paid.` };
      }
      if (!booking.vehicleId || !booking.driverId) {
        return { status: 400, message: 'Assign a Vahan-verified vehicle and Sarathi-verified driver first.' };
      }
      const vehicle = state.vehicles.find((v) => v.id === booking.vehicleId);
      if (!vehicle) {
        return { status: 404, message: 'Assigned vehicle not found.' };
      }
      if (req.auth!.role === 'TRANSPORTER' && vehicle.ownerId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden: vehicle belongs to another company.' };
      }
      const vehCheck = evaluateServerVehicleEligibility(vehicle);
      if (!vehCheck.ok) {
        return { status: 400, message: vehCheck.message! };
      }
      const driver = state.drivers.find((d) => d.id === booking.driverId);
      if (!driver) {
        return { status: 400, message: 'Assigned driver record not found. Re-assign a Sarathi-verified driver.' };
      }
      const drvCheck = evaluateServerDriverEligibility(driver, vehicle);
      if (!drvCheck.ok) {
        return { status: 400, message: drvCheck.message! };
      }

      const load = state.loads.find((l) => l.id === booking.loadId);
      if (load) load.status = 'IN_TRANSIT';
      markVehicleEngaged(vehicle, booking, load);
      trip.startedAt = new Date().toISOString();
      trip.etaText = 'In Transit · On Schedule';
      const loaded = trip.milestones.find((m) => m.key === 'LOADED');
      if (loaded && !loaded.completedAt) loaded.completedAt = new Date().toISOString();
      const transit = trip.milestones.find((m) => m.key === 'IN_TRANSIT');
      if (transit && !transit.completedAt) transit.completedAt = new Date().toISOString();
      return { status: 200, trip };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('trip:ping', out.trip);
    res.json(out.trip);
  });

  app.post('/api/trips/:id/ping', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    const locationLabel = String(req.body?.locationLabel || 'NH-48 Expressway Corridor');
    const speedKmph = Number(req.body?.speedKmph || 58);

    const out = db.transaction((state) => {
      const trip = state.trips.find((t) => t.id === req.params.id);
      if (!trip) return { status: 404, message: 'Trip not found.' };
      const ping = {
        id: `ping-${crypto.randomUUID().slice(0, 8)}`,
        tripId: trip.id,
        lat: Number.isFinite(lat) ? lat : 13.5,
        lng: Number.isFinite(lng) ? lng : 76.5,
        locationLabel,
        speedKmph,
        at: new Date().toISOString(),
      };
      trip.pings.push(ping);
      trip.etaText = `${Math.max(1, 5 - trip.pings.length)} hrs remaining · ${locationLabel}`;
      const vehicle = state.vehicles.find((v) => v.id === trip.vehicleId);
      if (vehicle) {
        vehicle.currentLat = ping.lat;
        vehicle.currentLng = ping.lng;
        vehicle.currentLocationLabel = locationLabel;
        vehicle.gpsUpdatedAt = ping.at;
        vehicle.lastTelemetryAt = ping.at;
      }
      const milestoneKey = req.body?.milestoneKey as TripMilestone['key'] | undefined;
      if (milestoneKey) {
        const ms = trip.milestones.find((m) => m.key === milestoneKey);
        if (ms && !ms.completedAt) {
          ms.completedAt = new Date().toISOString();
          ms.location = locationLabel;
        }
      }
      const nearbyWorkshops = buildNearbyWorkshopList(state, ping.lat, ping.lng, {
        radiusKm: 1500,
        includeOutOfRadius: true,
      }).slice(0, 8);
      return { status: 201, ping, trip, vehicle, nearbyWorkshops };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('trip:ping', { tripId: out.trip.id, ping: out.ping, trip: out.trip });
    if (out.vehicle) {
      broadcastEvent('service:gps-ping', {
        vehicleId: out.vehicle.id,
        regNo: out.vehicle.regNo,
        lat: out.ping.lat,
        lng: out.ping.lng,
        locationLabel: out.ping.locationLabel,
        speedKmph: out.ping.speedKmph,
        recordedAt: out.ping.at,
      });
    }
    if (out.vehicle && out.nearbyWorkshops.length > 0) {
      broadcastEvent('service:nearby-workshop', {
        vehicleId: out.vehicle.id,
        regNo: out.vehicle.regNo,
        lat: out.ping.lat,
        lng: out.ping.lng,
        locationLabel: out.ping.locationLabel,
        workshops: out.nearbyWorkshops.slice(0, 5),
      });
    }
    res.status(201).json({ ...out.ping, nearbyWorkshops: out.nearbyWorkshops });
  });

  app.post('/api/trips/:id/deliver', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const receiverName = String(req.body?.receiverName || '').trim();
    const podFileKey = String(req.body?.podFileKey || 'pod-signed-delivery.pdf').trim();
    const rawPodPreview = req.body?.podPreviewDataUrl;
    const rawPodMime = req.body?.podMimeType;
    if (!receiverName) {
      res.status(400).json({ message: 'Consignee receiver name is required for POD.' });
      return;
    }

    let validatedPodScan:
      | {
          type: DocType;
          title: string;
          fileName: string;
          mimeType: string;
          previewDataUrl?: string;
        }
      | undefined;

    if (rawPodPreview) {
      const checked = validateDocUploadPayload(
        {
          type: 'POD',
          title: `Signed POD (${receiverName})`,
          fileName: podFileKey || `pod-${Date.now()}.jpg`,
          mimeType: rawPodMime || 'image/jpeg',
          previewDataUrl: rawPodPreview,
        },
        { requirePayload: true }
      );
      if (!checked.ok) {
        res.status(400).json({ message: checked.message });
        return;
      }
      validatedPodScan = checked;
    }

    const out = db.transaction((state) => {
      const trip = state.trips.find((t) => t.id === req.params.id);
      if (!trip) return { status: 404, message: 'Trip not found.' };
      const booking = state.bookings.find((bk) => bk.id === trip.bookingId);
      const load = booking ? state.loads.find((l) => l.id === booking.loadId) : undefined;
      const now = new Date().toISOString();

      trip.deliveredAt = now;
      trip.receiverName = receiverName;
      trip.podFileKey = validatedPodScan?.fileName || podFileKey;
      if (validatedPodScan?.previewDataUrl) {
        trip.podPreviewDataUrl = validatedPodScan.previewDataUrl;
        trip.podMimeType = validatedPodScan.mimeType;
      }
      trip.etaText = 'Delivered · POD Uploaded';
      for (const m of trip.milestones) {
        if (!m.completedAt) m.completedAt = now;
      }
      if (load && load.status !== 'DISPUTED') {
        load.status = 'DELIVERED';
      }
      const vehicle = state.vehicles.find((v) => v.id === trip.vehicleId);
      if (vehicle && load) {
        clearVehicleEngagement(vehicle);
        const firstPing = trip.pings[0];
        const lastPing = trip.pings[trip.pings.length - 1];
        recordVehicleGpsRoute(
          vehicle,
          load.originCity,
          load.destCity,
          firstPing ? [firstPing.lat, firstPing.lng] : resolveHubCoords(load.originCity),
          lastPing ? [lastPing.lat, lastPing.lng] : resolveHubCoords(load.destCity),
          'GPS_PROVIDER_API'
        );
      }
      state.documents.unshift({
        id: `doc-${crypto.randomUUID().slice(0, 8)}`,
        type: 'POD',
        title: `Signed POD (${receiverName})`,
        fileKey: trip.podFileKey,
        tripId: trip.id,
        companyId: vehicle?.ownerId,
        mimeType: validatedPodScan?.mimeType,
        previewDataUrl: validatedPodScan?.previewDataUrl,
        status: 'APPROVED',
        uploadedAt: now,
      });
      const balPct = booking ? 100 - bookingAdvancePercent(booking) : 85;
      const notif = pushNotification(state, {
        role: 'CONSIGNOR',
        companyId: load?.consignorId,
        title: `Delivery POD uploaded for ${booking?.code ?? trip.id}`,
        body: `Received by ${receiverName}. Review POD before ${balPct}% escrow balance release.`,
        category: 'TRIP',
        targetUrl: `/trips/${trip.id}`,
      });
      return { status: 200, trip, notif };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('trip:ping', out.trip);
    broadcastEvent('notification:new', out.notif);
    res.json(out.trip);
  });

  // DISPUTES
  app.post('/api/bookings/:id/disputes', requireAuth, requireRole('CONSIGNOR', 'TRANSPORTER'), (req: AuthedRequest, res: Response) => {
    const reason = String(req.body?.reason || '').trim();
    const description = String(req.body?.description || '').trim();
    if (!reason || !description) {
      res.status(400).json({ message: 'Dispute reason and detailed description are required.' });
      return;
    }

    const out = db.transaction((state) => {
      const booking = state.bookings.find((bk) => bk.id === req.params.id);
      if (!booking) return { status: 404, message: 'Booking not found.' };
      const load = state.loads.find((l) => l.id === booking.loadId);
      if (load) load.status = 'DISPUTED';
      const user = state.users.find((u) => u.id === req.auth!.sub);
      const company = state.companies.find((c) => c.id === req.auth!.companyId);

      const dispute = {
        id: `dsp-${crypto.randomUUID().slice(0, 8)}`,
        bookingId: booking.id,
        bookingCode: booking.code,
        raisedById: req.auth!.sub,
        raisedByName: company?.name ?? user?.name ?? 'Party',
        raisedByRole: req.auth!.role,
        reason,
        description,
        evidenceKeys: Array.isArray(req.body?.evidenceKeys) ? req.body.evidenceKeys : ['dispute-photo-1.jpg'],
        status: 'OPEN' as const,
        createdAt: new Date().toISOString(),
      };
      state.disputes.unshift(dispute);
      const notif = pushNotification(state, {
        role: 'ADMIN',
        title: `New escrow dispute on ${booking.code}`,
        body: `${dispute.raisedByName}: ${reason}`,
        category: 'DISPUTE',
        targetUrl: '/admin/disputes',
      });
      return { status: 201, dispute, notif };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('booking:updated', out.dispute);
    broadcastEvent('notification:new', out.notif);
    res.status(201).json(out.dispute);
  });

  // ADMIN GOVERNANCE ROUTES
  app.get('/api/admin/overview', requireAuth, requireRole('ADMIN'), (_req: AuthedRequest, res: Response) => {
    const state = db.read();
    const pendingKyc =
      state.documents.filter((d) => d.status === 'PENDING' || d.status === 'IN_REVIEW').length +
      state.vehicles.filter((v) => v.kyc === 'PENDING' || v.kyc === 'IN_REVIEW').length +
      state.drivers.filter((d) => ['MANUAL_REVIEW', 'MISMATCH', 'PENDING', 'EXPIRED'].includes(d.status)).length;
    const openDisputes = state.disputes.filter((d) => d.status !== 'RESOLVED').length;
    const deposits = state.escrowEntries
      .filter((e) => e.type === 'DEPOSIT')
      .reduce((s, e) => s + e.amountPaise, 0);
    const released = state.escrowEntries
      .filter((e) => e.type === 'RELEASE' || e.type === 'REFUND')
      .reduce((s, e) => s + e.amountPaise, 0);
    const expiringPermits = state.vehicles.filter((v) => {
      const days = Math.ceil((new Date(v.permitUntil).getTime() - Date.now()) / 86400000);
      return days <= 30;
    }).length;

    const recentLoads = [...state.loads]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 12)
      .map((l) => ({
        id: l.id,
        code: l.code,
        consignorName: l.consignorName,
        originCity: l.originCity,
        destCity: l.destCity,
        material: l.material,
        weightMt: l.weightMt,
        vehicleType: l.vehicleType,
        budgetPaise: l.budgetPaise,
        status: l.status,
        bidCount: state.bids.filter((b) => b.loadId === l.id).length,
        createdAt: l.createdAt,
      }));

    const recentTrips = [...state.trips]
      .slice(0, 10)
      .map((t) => {
        const booking = state.bookings.find((b) => b.id === t.bookingId);
        const load = booking ? state.loads.find((l) => l.id === booking.loadId) : undefined;
        const vehicle = state.vehicles.find((v) => v.id === t.vehicleId);
        return {
          id: t.id,
          bookingCode: booking?.code ?? '—',
          loadCode: load?.code ?? '—',
          route: load ? `${load.originCity} → ${load.destCity}` : '—',
          vehicleRegNo: vehicle?.regNo ?? 'Unassigned',
          driverName: booking?.driverName ?? vehicle?.driverName ?? 'Unassigned',
          advancePaid: Boolean(booking?.advancePaid),
          startedAt: t.startedAt,
          deliveredAt: t.deliveredAt,
          hasPod: Boolean(t.podFileKey),
          loadStatus: load?.status ?? 'BOOKED',
        };
      });

    res.json({
      kpis: {
        kycQueue: pendingKyc,
        disputesOpen: openDisputes,
        escrowHeldPaise: Math.max(0, deposits),
        releasedPaise: released,
        fleetApprovedTotal: state.vehicles.filter((v) => v.kyc === 'APPROVED').length,
        expiringPermits,
      },
      operations: {
        activeLoadsCount: state.loads.filter((l) => ['OPEN', 'NEGOTIATING', 'BOOKED', 'IN_TRANSIT'].includes(l.status)).length,
        liveTripsCount: state.trips.filter((t) => !t.deliveredAt).length,
        totalVehiclesCount: state.vehicles.length,
        totalPartnersCount: state.companies.filter((c) => c.id !== 'comp-admin-1').length,
        consignorsCount: state.users.filter((u) => u.role === 'CONSIGNOR').length,
        transportersCount: state.users.filter((u) => u.role === 'TRANSPORTER').length,
        supportInquiriesCount: state.supportInquiries.filter((s) => !s.acknowledgedAt).length,
      },
      recentLoads,
      recentTrips,
      supportInquiries: state.supportInquiries.slice(0, 12),
      auditLogs: state.auditLogs.slice(0, 100),
      batches: state.batches,
    });
  });

  app.post('/api/admin/support-inquiries/:id/acknowledge', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const out = db.transaction((state) => {
      const inquiry = state.supportInquiries.find((s) => s.id === req.params.id);
      if (!inquiry) return null;
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      inquiry.acknowledgedAt = new Date().toISOString();
      inquiry.acknowledgedBy = actor?.name || 'Admin Governance';
      state.auditLogs.unshift({
        id: `log-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name || 'Admin Governance',
        action: 'SUPPORT_INQUIRY_ACKNOWLEDGED',
        entity: 'SupportInquiry',
        entityId: inquiry.id,
        meta: { topic: inquiry.topic, contact: inquiry.contact },
        createdAt: new Date().toISOString(),
      });
      return inquiry;
    });
    if (!out) {
      res.status(404).json({ message: 'Support inquiry not found.' });
      return;
    }
    res.json(out);
  });

  app.get('/api/admin/kyc/queue', requireAuth, requireRole('ADMIN'), (_req: AuthedRequest, res: Response) => {
    const state = db.read();
    const docs = state.documents.map((d) => {
      const vehicle = d.vehicleId ? state.vehicles.find((v) => v.id === d.vehicleId) : undefined;
      const company = d.companyId ? state.companies.find((c) => c.id === d.companyId) : undefined;
      const driver = d.driverId ? state.drivers.find((drv) => drv.id === d.driverId) : undefined;
      return { ...d, vehicle, company, driver: driver ? sanitizeDriver(driver) : undefined };
    });
    res.json({
      documents: docs,
      vehicles: state.vehicles,
      companies: state.companies,
      drivers: state.drivers.map(sanitizeDriver),
    });
  });

  app.get('/api/admin/documents', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const statusFilter = String(req.query.status || 'ALL').toUpperCase();
    const entityType = String(req.query.entityType || 'ALL').toUpperCase();
    const docType = String(req.query.docType || 'ALL').toUpperCase();
    const q = String(req.query.q || '').trim().toLowerCase();
    const page = Math.max(1, Number(req.query.page || 1) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(req.query.pageSize || 10) || 10));

    const enriched = state.documents
      .map((d) => {
        const vehicle = d.vehicleId ? state.vehicles.find((v) => v.id === d.vehicleId) : undefined;
        const rawDriver = d.driverId ? state.drivers.find((drv) => drv.id === d.driverId) : undefined;
        const driver = rawDriver ? sanitizeDriver(rawDriver) : undefined;
        const companyId = d.companyId ?? vehicle?.ownerId ?? rawDriver?.companyId;
        const company = companyId ? state.companies.find((c) => c.id === companyId) : undefined;
        const entityKind: 'DRIVER' | 'VEHICLE' | 'OTHER' =
          d.driverId || d.type === 'DL' || d.type === 'DRIVER_PHOTO'
            ? 'DRIVER'
            : d.vehicleId || ['RC', 'PERMIT', 'INSURANCE', 'PUC', 'CHASSIS_RUB', 'TRUCK_PHOTO'].includes(d.type)
            ? 'VEHICLE'
            : 'OTHER';
        return {
          ...d,
          vehicle,
          driver,
          company,
          entityKind,
        };
      })
      .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());

    const summary = {
      total: enriched.length,
      pendingReview: enriched.filter((d) => d.status === 'PENDING' || d.status === 'IN_REVIEW').length,
      approved: enriched.filter((d) => d.status === 'APPROVED').length,
      rejected: enriched.filter((d) => d.status === 'REJECTED').length,
      driverPending: enriched.filter(
        (d) => d.entityKind === 'DRIVER' && (d.status === 'PENDING' || d.status === 'IN_REVIEW')
      ).length,
      vehiclePending: enriched.filter(
        (d) => d.entityKind === 'VEHICLE' && (d.status === 'PENDING' || d.status === 'IN_REVIEW')
      ).length,
    };

    const filtered = enriched.filter((d) => {
      if (statusFilter === 'PENDING_GROUP') {
        if (d.status !== 'PENDING' && d.status !== 'IN_REVIEW') return false;
      } else if (statusFilter !== 'ALL') {
        if (d.status !== statusFilter) return false;
      }

      if (entityType !== 'ALL' && d.entityKind !== entityType) return false;
      if (docType !== 'ALL' && d.type !== docType) return false;

      if (q) {
        const hay = [
          d.id,
          d.type,
          d.title,
          d.fileKey,
          d.reviewNote ?? '',
          d.vehicle?.regNo ?? '',
          d.vehicle?.ownerName ?? '',
          d.driver?.name ?? '',
          d.driver?.dlNumberMasked ?? '',
          d.company?.name ?? '',
          d.company?.gstin ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const items = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

    res.json({
      items,
      total,
      page: safePage,
      pageSize,
      summary,
    });
  });

  app.post('/api/admin/documents/upload', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const type = String(req.body?.type || '').toUpperCase() as DocType;
    const rawTitle = String(req.body?.title || '').trim().slice(0, 140);
    const rawFileName = String(req.body?.fileName || 'document.pdf')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 120);
    const mimeType = String(req.body?.mimeType || 'application/pdf').trim();
    const previewDataUrl = req.body?.previewDataUrl ? String(req.body.previewDataUrl) : undefined;
    const vehicleId = req.body?.vehicleId ? String(req.body.vehicleId) : undefined;
    const driverId = req.body?.driverId ? String(req.body.driverId) : undefined;
    const companyId = req.body?.companyId ? String(req.body.companyId) : undefined;
    const autoApprove = Boolean(req.body?.autoApprove);

    if (!['RC', 'DL', 'PERMIT', 'INSURANCE', 'PUC', 'GST', 'PAN', 'CHASSIS_RUB', 'DRIVER_PHOTO', 'TRUCK_PHOTO'].includes(type)) {
      res.status(400).json({ message: 'Unsupported KYC document type.' });
      return;
    }
    const photoOnly = PHOTO_ONLY_DOC_TYPES.includes(type);
    const allowedMimes = photoOnly ? ALLOWED_IMAGE_MIMES : ALLOWED_DOC_MIMES;
    if (!allowedMimes.includes(mimeType)) {
      res.status(400).json({
        message: photoOnly
          ? 'Photo uploads must be PNG, JPEG, or WebP images.'
          : 'Only PDF, PNG, JPEG, or WebP files are accepted.',
      });
      return;
    }
    if (previewDataUrl) {
      const validPrefix = (
        photoOnly
          ? /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/
          : /^data:(application\/pdf|image\/png|image\/jpeg|image\/webp);base64,[A-Za-z0-9+/=]+$/
      ).test(previewDataUrl);
      if (!validPrefix || previewDataUrl.length > 7_000_000) {
        res.status(400).json({ message: 'Invalid or oversized file payload (max 5 MB).' });
        return;
      }
    }

    const rawExpiresAt = req.body?.expiresAt ? String(req.body.expiresAt).trim() : '';
    let expiresAt: string | undefined;
    if (rawExpiresAt) {
      const parsedExp = /^\d{4}-\d{2}-\d{2}$/.test(rawExpiresAt)
        ? new Date(`${rawExpiresAt}T23:59:59.999Z`)
        : new Date(rawExpiresAt);
      if (!Number.isNaN(parsedExp.getTime())) {
        expiresAt = parsedExp.toISOString();
      }
    }

    const out = db.transaction((state) => {
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      const now = new Date().toISOString();
      const doc = {
        id: `doc-${crypto.randomUUID().slice(0, 8)}`,
        type,
        title:
          rawTitle ||
          (type === 'RC'
            ? 'Vahan Registration Certificate (RC)'
            : type === 'DL'
            ? 'Sarathi Driving Licence (DL)'
            : `${type} Compliance Document`),
        fileKey: `admin-kyc-${Date.now()}-${rawFileName}`,
        vehicleId,
        driverId,
        companyId,
        mimeType,
        previewDataUrl,
        expiresAt,
        uploadedBy: actor?.name ?? 'Admin Officer',
        status: (autoApprove ? 'APPROVED' : 'IN_REVIEW') as 'APPROVED' | 'IN_REVIEW',
        reviewNote: autoApprove ? 'Uploaded & verified by Admin KYC Desk.' : 'Uploaded by Admin KYC Desk for verification.',
        uploadedAt: now,
      };
      state.documents.unshift(doc);

      if (autoApprove && vehicleId && type === 'RC') {
        const veh = state.vehicles.find((v) => v.id === vehicleId);
        if (veh) {
          veh.vahanStatus = 'MATCHED';
          veh.parivahanSyncStatus = 'SYNCED';
          veh.parivahanLastSyncedAt = now;
        }
      }
      if (autoApprove && driverId && type === 'DL') {
        const drv = state.drivers.find((d) => d.id === driverId);
        if (drv) {
          drv.status = 'VERIFIED';
          drv.checkedAt = now;
          drv.sourceLabel = 'Sarathi Parivahan DL Upload (Admin Audit)';
        }
      }

      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Admin',
        action: 'ADMIN_KYC_DOCUMENT_UPLOADED',
        entity: 'Document',
        entityId: doc.id,
        meta: { type, fileKey: doc.fileKey, autoApprove, vehicleId, driverId },
        createdAt: now,
      });

      return { doc };
    });

    broadcastEvent('kyc:updated', out.doc);
    res.status(201).json(out.doc);
  });

  app.post('/api/admin/documents/:id/approve', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const out = db.transaction((state) => {
      const doc = state.documents.find((d) => d.id === req.params.id);
      if (!doc) return { status: 404, message: 'Document not found.' };
      const now = new Date().toISOString();
      doc.status = 'APPROVED';
      doc.reviewNote = req.body?.note ? String(req.body.note).trim() : 'Verified against official registry.';
      const actor = state.users.find((u) => u.id === req.auth!.sub);

      if (doc.companyId) {
        const comp = state.companies.find((c) => c.id === doc.companyId);
        if (comp && (doc.type === 'GST' || doc.type === 'PAN')) comp.kyc = 'APPROVED';
      }
      if (doc.vehicleId) {
        const veh = state.vehicles.find((v) => v.id === doc.vehicleId);
        if (veh) {
          if (doc.type === 'RC') {
            veh.vahanStatus = 'MATCHED';
            veh.parivahanSyncStatus = 'SYNCED';
            veh.parivahanLastSyncedAt = now;
          }
          if (doc.type === 'CHASSIS_RUB') {
            veh.chassisStatus = 'VERIFIED';
            veh.chassisNote = doc.reviewNote;
          }
          if (veh.vahanStatus === 'MATCHED' && veh.chassisStatus === 'VERIFIED') {
            veh.kyc = 'APPROVED';
          }
        }
      }
      if (doc.driverId && doc.type === 'DL') {
        const drv = state.drivers.find((d) => d.id === doc.driverId);
        if (drv) {
          drv.status = 'VERIFIED';
          drv.checkedAt = now;
          drv.sourceLabel = 'Sarathi DL Document Verified (Admin)';
          drv.reviewNote = doc.reviewNote;
        }
      }

      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Admin',
        action: 'DOCUMENT_APPROVED',
        entity: 'Document',
        entityId: doc.id,
        meta: { type: doc.type, title: doc.title, vehicleId: doc.vehicleId, driverId: doc.driverId },
        createdAt: now,
      });
      return { status: 200, doc };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('kyc:updated', out.doc);
    res.json(out.doc);
  });

  app.post('/api/admin/documents/:id/reject', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const reason = String(req.body?.reason || '').trim();
    if (!reason) {
      res.status(400).json({ message: 'Rejection reason is required.' });
      return;
    }

    const out = db.transaction((state) => {
      const doc = state.documents.find((d) => d.id === req.params.id);
      if (!doc) return { status: 404, message: 'Document not found.' };
      const now = new Date().toISOString();
      doc.status = 'REJECTED';
      doc.reviewNote = reason;
      const actor = state.users.find((u) => u.id === req.auth!.sub);

      if (doc.driverId && doc.type === 'DL') {
        const drv = state.drivers.find((d) => d.id === doc.driverId);
        if (drv) {
          drv.status = 'REJECTED';
          drv.checkedAt = now;
          drv.reviewNote = reason;
        }
      }
      if (doc.vehicleId) {
        const veh = state.vehicles.find((v) => v.id === doc.vehicleId);
        if (veh && doc.type === 'CHASSIS_RUB') {
          veh.chassisStatus = 'RERUB_REQUESTED';
          veh.chassisNote = reason;
        }
      }

      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Admin',
        action: 'DOCUMENT_REJECTED',
        entity: 'Document',
        entityId: doc.id,
        meta: { type: doc.type, reason, vehicleId: doc.vehicleId, driverId: doc.driverId },
        createdAt: now,
      });
      return { status: 200, doc };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('kyc:updated', out.doc);
    res.json(out.doc);
  });

  app.post('/api/admin/vehicles/:id/chassis-review', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const decision = String(req.body?.decision || '');
    const note = String(req.body?.note || '').trim();
    if (!['VERIFIED', 'RERUB_REQUESTED'].includes(decision)) {
      res.status(400).json({ message: 'Decision must be VERIFIED or RERUB_REQUESTED.' });
      return;
    }
    if (decision === 'RERUB_REQUESTED' && !note) {
      res.status(400).json({ message: 'Instruction note is required when requesting a re-rub.' });
      return;
    }

    const out = db.transaction((state) => {
      const veh = state.vehicles.find((v) => v.id === req.params.id);
      if (!veh) return { status: 404, message: 'Vehicle not found.' };
      veh.chassisStatus = decision as 'VERIFIED' | 'RERUB_REQUESTED';
      veh.chassisNote = note || 'Chassis impression matches VAHAN registration record.';
      if (decision === 'VERIFIED' && veh.vahanStatus === 'MATCHED') {
        veh.kyc = 'APPROVED';
      }
      const chassisDoc = state.documents.find((d) => d.vehicleId === veh.id && d.type === 'CHASSIS_RUB');
      if (chassisDoc) {
        chassisDoc.status = decision === 'VERIFIED' ? 'APPROVED' : 'REJECTED';
        chassisDoc.reviewNote = veh.chassisNote;
      }

      const actor = state.users.find((u) => u.id === req.auth!.sub);
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Admin',
        action: `CHASSIS_${decision}`,
        entity: 'Vehicle',
        entityId: veh.id,
        meta: { regNo: veh.regNo, note: veh.chassisNote },
        createdAt: new Date().toISOString(),
      });
      return { status: 200, vehicle: veh };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('kyc:updated', out.vehicle);
    res.json(out.vehicle);
  });

  app.post('/api/admin/vehicles/:id/permit-adjudicate', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const action = String(req.body?.action || 'EXTEND_30');
    const note = String(req.body?.note || '').trim();

    const out = db.transaction((state) => {
      const veh = state.vehicles.find((v) => v.id === req.params.id);
      if (!veh) return { status: 404, message: 'Vehicle not found.' };
      if (action === 'EXTEND_30') {
        const next = new Date(Math.max(Date.now(), new Date(veh.permitUntil).getTime()) + 30 * 86400000);
        veh.permitUntil = next.toISOString();
        veh.vahanStatus = 'MATCHED';
      } else if (action === 'RESOLVE_NAME') {
        veh.vahanStatus = 'MATCHED';
      }
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Admin',
        action: `PERMIT_ADJUDICATED_${action}`,
        entity: 'Vehicle',
        entityId: veh.id,
        meta: { regNo: veh.regNo, note },
        createdAt: new Date().toISOString(),
      });
      return { status: 200, vehicle: veh };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('kyc:updated', out.vehicle);
    res.json(out.vehicle);
  });

  app.get('/api/admin/fleet', requireAuth, requireRole('ADMIN'), (_req: AuthedRequest, res: Response) => {
    const state = db.read();
    res.json({
      vehicles: state.vehicles,
      batches: state.batches,
    });
  });

  app.get('/api/admin/partners', requireAuth, requireRole('ADMIN'), (_req: AuthedRequest, res: Response) => {
    const state = db.read();
    const partners = state.companies.map((c) => {
      const ownerUser = state.users.find((u) => u.companyId === c.id);
      return {
        ...c,
        role: ownerUser?.role ?? 'TRANSPORTER',
        phone: ownerUser?.phone ?? '',
        contactName: ownerUser?.name ?? c.name,
        vehicleCount: state.vehicles.filter((v) => v.ownerId === c.id).length,
        loadCount: state.loads.filter((l) => l.consignorId === c.id).length,
      };
    });
    res.json({ partners });
  });

  app.post('/api/admin/vehicles/:id/approve', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const out = db.transaction((state) => {
      const veh = state.vehicles.find((v) => v.id === req.params.id);
      if (!veh) return { status: 404, message: 'Vehicle not found.' };
      const now = new Date().toISOString();
      veh.kyc = 'APPROVED';
      veh.vahanStatus = 'MATCHED';
      veh.parivahanSyncStatus = 'SYNCED';
      veh.parivahanLastSyncedAt = now;
      if (veh.chassisStatus !== 'VERIFIED') veh.chassisStatus = 'VERIFIED';
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Admin',
        action: 'VEHICLE_KYC_APPROVED',
        entity: 'Vehicle',
        entityId: veh.id,
        meta: { regNo: veh.regNo, ownerId: veh.ownerId },
        createdAt: now,
      });
      return { status: 200, vehicle: veh };
    });
    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('kyc:updated', out.vehicle);
    res.json(out.vehicle);
  });

  app.post('/api/admin/vehicles/:id/reject', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const reason = String(req.body?.reason || 'Compliance documents incomplete.').trim();
    const out = db.transaction((state) => {
      const veh = state.vehicles.find((v) => v.id === req.params.id);
      if (!veh) return { status: 404, message: 'Vehicle not found.' };
      const now = new Date().toISOString();
      veh.kyc = 'REJECTED';
      veh.isAvailable = false;
      veh.chassisNote = reason;
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Admin',
        action: 'VEHICLE_KYC_REJECTED',
        entity: 'Vehicle',
        entityId: veh.id,
        meta: { regNo: veh.regNo, reason },
        createdAt: now,
      });
      return { status: 200, vehicle: veh };
    });
    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('kyc:updated', out.vehicle);
    res.json(out.vehicle);
  });

  app.post('/api/admin/companies/:id/kyc', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const decision = String(req.body?.decision || 'APPROVED').toUpperCase();
    if (!['APPROVED', 'REJECTED'].includes(decision)) {
      res.status(400).json({ message: 'Decision must be APPROVED or REJECTED.' });
      return;
    }
    const out = db.transaction((state) => {
      const comp = state.companies.find((c) => c.id === req.params.id);
      if (!comp) return { status: 404, message: 'Company not found.' };
      comp.kyc = decision as 'APPROVED' | 'REJECTED';
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Admin',
        action: `COMPANY_KYC_${decision}`,
        entity: 'Company',
        entityId: comp.id,
        meta: { name: comp.name },
        createdAt: new Date().toISOString(),
      });
      return { status: 200, company: comp };
    });
    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('kyc:updated', out.company);
    res.json(out.company);
  });

  app.post('/api/admin/vehicles/bulk-approve', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const vehicleIds = Array.isArray(req.body?.vehicleIds) ? (req.body.vehicleIds as string[]) : [];
    if (vehicleIds.length === 0) {
      res.status(400).json({ message: 'Select at least one vehicle to approve.' });
      return;
    }

    const out = db.transaction((state) => {
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      let count = 0;
      for (const id of vehicleIds) {
        const veh = state.vehicles.find((v) => v.id === id);
        if (veh) {
          veh.kyc = 'APPROVED';
          veh.vahanStatus = 'MATCHED';
          if (veh.chassisStatus === 'PENDING') veh.chassisStatus = 'VERIFIED';
          count += 1;
        }
      }
      for (const batch of state.batches) {
        const batchVehs = state.vehicles.filter((v) => v.batchId === batch.id);
        batch.totalCount = batchVehs.length;
        batch.approvedCount = batchVehs.filter((v) => v.kyc === 'APPROVED').length;
        if (batch.approvedCount === batch.totalCount && !batch.finalizedAt) {
          batch.finalizedAt = new Date().toISOString();
          batch.authorizedBy = actor?.name ?? 'Meera Krishnan';
        }
      }
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Admin',
        action: 'BULK_FLEET_APPROVED',
        entity: 'FleetBatch',
        entityId: 'GW-BATCH-2026-11',
        meta: { approvedCount: count, vehicleIds },
        createdAt: new Date().toISOString(),
      });
      return { approvedCount: count, batches: state.batches, vehicles: state.vehicles };
    });

    broadcastEvent('kyc:updated', out);
    res.json(out);
  });

  // DISPUTES (Admin)
  app.get('/api/disputes', requireAuth, requireRole('ADMIN', 'CONSIGNOR', 'TRANSPORTER'), (_req: AuthedRequest, res: Response) => {
    const state = db.read();
    const enriched = state.disputes.map((d) => {
      const booking = state.bookings.find((bk) => bk.id === d.bookingId);
      const load = booking ? state.loads.find((l) => l.id === booking.loadId) : undefined;
      const trip = booking ? state.trips.find((t) => t.bookingId === booking.id) : undefined;
      return { ...d, booking, load, trip };
    });
    res.json(enriched);
  });

  app.post('/api/disputes/:id/resolve', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const decision = String(req.body?.decision || '');
    const resolution = String(req.body?.resolution || '').trim();
    if (!['RELEASE', 'REFUND', 'SPLIT'].includes(decision)) {
      res.status(400).json({ message: 'Decision must be RELEASE, REFUND, or SPLIT.' });
      return;
    }
    if (!resolution) {
      res.status(400).json({ message: 'Mandatory resolution note is required.' });
      return;
    }

    const out = db.transaction((state) => {
      const dispute = state.disputes.find((d) => d.id === req.params.id);
      if (!dispute) return { status: 404, message: 'Dispute not found.' };
      if (dispute.status === 'RESOLVED') return { status: 409, message: 'Dispute already resolved.' };
      const booking = state.bookings.find((bk) => bk.id === dispute.bookingId);
      if (!booking) return { status: 404, message: 'Booking not found.' };
      const load = state.loads.find((l) => l.id === booking.loadId);

      const now = new Date().toISOString();
      dispute.status = 'RESOLVED';
      dispute.decision = decision as 'RELEASE' | 'REFUND' | 'SPLIT';
      dispute.resolution = resolution;
      dispute.resolvedAt = now;

      if (decision === 'RELEASE') {
        booking.balanceReleased = true;
        state.escrowEntries.unshift({
          id: `esc-${crypto.randomUUID().slice(0, 8)}`,
          bookingId: booking.id,
          bookingCode: booking.code,
          type: 'RELEASE',
          amountPaise: booking.balancePaise,
          paymentRef: `rel_${booking.code}_DSP`,
          note: `Dispute resolved (Release to Transporter): ${resolution}`,
          createdAt: now,
        });
      } else if (decision === 'REFUND') {
        booking.balanceReleased = true;
        state.escrowEntries.unshift({
          id: `esc-${crypto.randomUUID().slice(0, 8)}`,
          bookingId: booking.id,
          bookingCode: booking.code,
          type: 'REFUND',
          amountPaise: booking.advancePaise,
          paymentRef: `ref_${booking.code}_DSP`,
          note: `Dispute resolved (Refund Advance to Consignor): ${resolution}`,
          createdAt: now,
        });
      } else {
        const splitTransporter = Math.round(Number(req.body?.splitTransporterPaise ?? Math.round(booking.balancePaise * 0.8)));
        const splitConsignor = booking.balancePaise - splitTransporter;
        if (splitTransporter < 0 || splitConsignor < 0) {
          return { status: 400, message: 'Invalid split amounts exceeding balance.' };
        }
        dispute.splitTransporterPaise = splitTransporter;
        dispute.splitConsignorPaise = splitConsignor;
        booking.balanceReleased = true;
        state.escrowEntries.unshift({
          id: `esc-${crypto.randomUUID().slice(0, 8)}`,
          bookingId: booking.id,
          bookingCode: booking.code,
          type: 'RELEASE',
          amountPaise: splitTransporter,
          paymentRef: `rel_${booking.code}_SPLIT`,
          note: `Split settlement release to transporter: ${resolution}`,
          createdAt: now,
        });
        if (splitConsignor > 0) {
          state.escrowEntries.unshift({
            id: `esc-${crypto.randomUUID().slice(0, 8)}`,
            bookingId: booking.id,
            bookingCode: booking.code,
            type: 'REFUND',
            amountPaise: splitConsignor,
            paymentRef: `ref_${booking.code}_SPLIT`,
            note: `Split settlement credit to consignor: ${resolution}`,
            createdAt: now,
          });
        }
      }

      if (load) load.status = 'DELIVERED';
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Admin',
        action: `DISPUTE_RESOLVED_${decision}`,
        entity: 'Dispute',
        entityId: dispute.id,
        meta: { bookingCode: booking.code, resolution },
        createdAt: now,
      });
      return { status: 200, dispute };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('booking:updated', out.dispute);
    res.json(out.dispute);
  });

  // ESCROW LEDGER, RELEASE & BID AUDIT
  app.post('/api/bookings/:id/release', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const out = db.transaction((state) => {
      const booking = state.bookings.find((bk) => bk.id === req.params.id);
      if (!booking) return { status: 404, message: 'Booking not found.' };
      if (!booking.advancePaid) return { status: 400, message: 'Advance has not been paid.' };
      if (booking.preLoadingCancelledAt) {
        return { status: 409, message: 'Cannot release balance on a pre-loading cancelled booking.' };
      }
      if (booking.balanceReleased) return { status: 409, message: 'Balance already released.' };
      const openDispute = state.disputes.find((d) => d.bookingId === booking.id && d.status !== 'RESOLVED');
      if (openDispute) return { status: 409, message: 'Release blocked: an open dispute exists on this booking.' };

      booking.balanceReleased = true;
      const now = new Date().toISOString();
      const balPct = 100 - bookingAdvancePercent(booking);
      const entry = {
        id: `esc-${crypto.randomUUID().slice(0, 8)}`,
        bookingId: booking.id,
        bookingCode: booking.code,
        type: 'RELEASE' as const,
        amountPaise: booking.balancePaise,
        paymentRef: `rel_${booking.code}_${crypto.randomUUID().slice(0, 4)}`,
        note: `${balPct}% balance released upon verified POD`,
        createdAt: now,
      };
      state.escrowEntries.unshift(entry);
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      state.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.auth!.sub,
        actorName: actor?.name ?? 'Admin',
        action: 'ESCROW_BALANCE_RELEASED',
        entity: 'Booking',
        entityId: booking.id,
        meta: { bookingCode: booking.code, amountPaise: booking.balancePaise },
        createdAt: now,
      });
      return { status: 200, entry };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    res.json(out.entry);
  });

  app.get('/api/admin/escrow', requireAuth, requireRole('ADMIN'), (_req: AuthedRequest, res: Response) => {
    const state = db.read();
    const bidAudit = state.loads.map((load) => ({
      loadId: load.id,
      loadCode: load.code,
      route: `${load.originCity} -> ${load.destCity}`,
      budgetPaise: load.budgetPaise,
      status: load.status,
      bids: state.bids.filter((b) => b.loadId === load.id),
    }));
    const enrichedBookings = state.bookings.map((bk) => {
      const ld = state.loads.find((l) => l.id === bk.loadId);
      const veh = bk.vehicleId ? state.vehicles.find((v) => v.id === bk.vehicleId) : undefined;
      return sanitizeBookingForViewer(state, bk, veh, 'ADMIN', 'comp-admin-1');
    });
    res.json({
      entries: state.escrowEntries,
      bidAudit,
      bookings: enrichedBookings,
      platformSettlementConfig: state.platformSettlementConfig,
      payoutAccounts: state.payoutAccounts,
    });
  });

  // PAYOUT ACCOUNTS (Consignor / Transporter / Admin) & PLATFORM COMMISSION CONFIG
  app.get('/api/payout-accounts/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const account =
      state.payoutAccounts.find((p) => p.companyId === req.auth!.companyId) ?? null;
    res.json({ account });
  });

  app.put(
    '/api/payout-accounts/me',
    requireAuth,
    requireRole('CONSIGNOR', 'TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const state = db.read();
      const existing = state.payoutAccounts.find((p) => p.companyId === req.auth!.companyId);
      const checked = validatePayoutAccountInput(req.body ?? {}, existing);
      if (!checked.ok) {
        res.status(400).json({ message: checked.message });
        return;
      }

      const saved = db.transaction((dbState) => {
        const now = new Date().toISOString();
        const company = dbState.companies.find((c) => c.id === req.auth!.companyId);
        const idx = dbState.payoutAccounts.findIndex(
          (p) => p.companyId === req.auth!.companyId
        );
        const next: PayoutAccount = {
          id: existing?.id ?? `pa-${crypto.randomUUID().slice(0, 8)}`,
          companyId: req.auth!.companyId,
          companyName: company?.name ?? checked.accountHolderName,
          role: req.auth!.role,
          accountHolderName: checked.accountHolderName,
          bankName: checked.bankName,
          accountNumberMasked: checked.accountNumberMasked,
          accountNumberLast4: checked.accountNumberLast4,
          ifsc: checked.ifsc,
          upiId: checked.upiId,
          preferredMethod: checked.preferredMethod,
          whatsappNumber: checked.whatsappNumber,
          mobileNumber: checked.mobileNumber,
          verifiedByAdmin: req.auth!.role === 'ADMIN' ? true : existing?.verifiedByAdmin ?? false,
          verifiedAt: req.auth!.role === 'ADMIN' ? now : existing?.verifiedAt,
          updatedAt: now,
        };
        if (idx >= 0) {
          dbState.payoutAccounts[idx] = next;
        } else {
          dbState.payoutAccounts.unshift(next);
        }
        return next;
      });

      res.json({ account: saved });
    }
  );

  app.get('/api/settlement-config/collection', requireAuth, (_req: AuthedRequest, res: Response) => {
    const cfg = db.read().platformSettlementConfig;
    res.json({ config: cfg });
  });

  app.get(
    '/api/admin/settlement-config',
    requireAuth,
    requireRole('ADMIN'),
    (_req: AuthedRequest, res: Response) => {
      res.json({ config: db.read().platformSettlementConfig });
    }
  );

  app.put(
    '/api/admin/settlement-config',
    requireAuth,
    requireRole('ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const body = req.body ?? {};
      const current = db.read().platformSettlementConfig;

      const commissionMode: CommissionMode =
        String(body.commissionMode || current.commissionMode).toUpperCase() === 'FLAT'
          ? 'FLAT'
          : 'PERCENT';
      const commissionPercent = Number(
        body.commissionPercent ?? current.commissionPercent
      );
      const commissionFlatPaise = Math.round(
        Number(body.commissionFlatPaise ?? current.commissionFlatPaise)
      );
      const commissionApplyBase: CommissionApplyBase =
        String(body.commissionApplyBase || current.commissionApplyBase).toUpperCase() ===
        'ADVANCE_AMOUNT'
          ? 'ADVANCE_AMOUNT'
          : 'AGREED_FREIGHT';

      if (!Number.isFinite(commissionPercent) || commissionPercent < 0 || commissionPercent > 30) {
        res.status(400).json({ message: 'Commission percentage must be between 0% and 30%.' });
        return;
      }
      if (!Number.isInteger(commissionFlatPaise) || commissionFlatPaise < 0) {
        res.status(400).json({ message: 'Flat commission must be a non-negative integer paise value.' });
        return;
      }

      const adminUpiId = String(body.adminUpiId ?? current.adminUpiId).trim();
      if (!/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,32}$/.test(adminUpiId)) {
        res.status(400).json({ message: 'Enter a valid Admin collection UPI ID.' });
        return;
      }
      const adminIfsc = String(body.adminIfsc ?? current.adminIfsc).trim().toUpperCase();
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(adminIfsc)) {
        res.status(400).json({ message: 'Enter a valid 11-character IFSC code for Admin Bank.' });
        return;
      }
      const adminWhatsappPhone = normalizeIndianPhone(
        String(body.adminWhatsappPhone ?? current.adminWhatsappPhone)
      );
      const adminSupportPhone = normalizeIndianPhone(
        String(body.adminSupportPhone ?? current.adminSupportPhone)
      );
      if (!adminWhatsappPhone || !adminSupportPhone) {
        res.status(400).json({ message: 'Enter valid 10-digit Indian mobile numbers for Admin WhatsApp & Support.' });
        return;
      }

      let adminAccountMasked = current.adminAccountMasked;
      if (body.adminAccountNumber && String(body.adminAccountNumber).trim() !== '') {
        const digits = String(body.adminAccountNumber).replace(/[^\d]/g, '');
        if (digits.length < 6 || digits.length > 20) {
          res.status(400).json({ message: 'Admin bank account number must be 6 to 20 digits.' });
          return;
        }
        adminAccountMasked = `••••${digits.slice(-4)}`;
      }

      const updated = db.transaction((state) => {
        const next: PlatformSettlementConfig = {
          commissionMode,
          commissionPercent: Number(commissionPercent.toFixed(2)),
          commissionFlatPaise,
          commissionApplyBase,
          adminCompanyName:
            String(body.adminCompanyName ?? current.adminCompanyName).trim().slice(0, 120) ||
            current.adminCompanyName,
          adminWhatsappPhone,
          adminSupportPhone,
          adminUpiId,
          adminBankName:
            String(body.adminBankName ?? current.adminBankName).trim().slice(0, 80) ||
            current.adminBankName,
          adminAccountHolder:
            String(body.adminAccountHolder ?? current.adminAccountHolder).trim().slice(0, 120) ||
            current.adminAccountHolder,
          adminAccountMasked,
          adminIfsc,
          updatedAt: new Date().toISOString(),
        };
        state.platformSettlementConfig = next;
        const actor = state.users.find((u) => u.id === req.auth!.sub);
        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: actor?.name ?? 'Admin',
          action: 'PLATFORM_SETTLEMENT_CONFIG_UPDATED',
          entity: 'PlatformSettlementConfig',
          entityId: 'global',
          meta: {
            commissionMode: next.commissionMode,
            commissionPercent: next.commissionPercent,
            commissionFlatPaise: next.commissionFlatPaise,
            adminUpiId: next.adminUpiId,
          },
          createdAt: next.updatedAt,
        });
        return next;
      });

      res.json({ config: updated });
    }
  );

  app.get(
    '/api/admin/payout-accounts',
    requireAuth,
    requireRole('ADMIN'),
    (_req: AuthedRequest, res: Response) => {
      const state = db.read();
      const accountByComp = new Map(state.payoutAccounts.map((p) => [p.companyId, p]));
      const userRoleByComp = new Map<string, Role>();
      for (const u of state.users) {
        if (!userRoleByComp.has(u.companyId)) {
          userRoleByComp.set(u.companyId, u.role);
        }
      }
      const rows = state.companies
        .filter((c) => c.id !== 'comp-admin-1')
        .map((c) => ({
          companyId: c.id,
          companyName: c.name,
          city: c.city,
          kyc: c.kyc,
          role: userRoleByComp.get(c.id) ?? 'TRANSPORTER',
          account: accountByComp.get(c.id) ?? null,
        }));
      res.json({ items: rows });
    }
  );

  app.post(
    '/api/admin/payout-accounts/:companyId',
    requireAuth,
    requireRole('ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const state = db.read();
      const company = state.companies.find((c) => c.id === req.params.companyId);
      if (!company) {
        res.status(404).json({ message: 'Company not found.' });
        return;
      }
      const existing = state.payoutAccounts.find((p) => p.companyId === company.id);
      const checked = validatePayoutAccountInput(req.body ?? {}, existing);
      if (!checked.ok) {
        res.status(400).json({ message: checked.message });
        return;
      }

      const compUser = state.users.find((u) => u.companyId === company.id);
      const targetRole: Role = existing?.role ?? compUser?.role ?? 'TRANSPORTER';

      const saved = db.transaction((dbState) => {
        const now = new Date().toISOString();
        const idx = dbState.payoutAccounts.findIndex((p) => p.companyId === company.id);
        const next: PayoutAccount = {
          id: existing?.id ?? `pa-${crypto.randomUUID().slice(0, 8)}`,
          companyId: company.id,
          companyName: company.name,
          role: targetRole,
          accountHolderName: checked.accountHolderName,
          bankName: checked.bankName,
          accountNumberMasked: checked.accountNumberMasked,
          accountNumberLast4: checked.accountNumberLast4,
          ifsc: checked.ifsc,
          upiId: checked.upiId,
          preferredMethod: checked.preferredMethod,
          whatsappNumber: checked.whatsappNumber ?? compUser?.phone,
          mobileNumber: checked.mobileNumber ?? compUser?.phone,
          verifiedByAdmin: req.body?.verifiedByAdmin !== false,
          verifiedAt: now,
          updatedAt: now,
        };
        if (idx >= 0) {
          dbState.payoutAccounts[idx] = next;
        } else {
          dbState.payoutAccounts.unshift(next);
        }
        const actor = dbState.users.find((u) => u.id === req.auth!.sub);
        dbState.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: actor?.name ?? 'Admin',
          action: 'ADMIN_LINKED_PAYOUT_ACCOUNT',
          entity: 'PayoutAccount',
          entityId: next.id,
          meta: {
            companyId: company.id,
            companyName: company.name,
            preferredMethod: next.preferredMethod,
            upiId: next.upiId,
            accountNumberMasked: next.accountNumberMasked,
          },
          createdAt: now,
        });
        return next;
      });

      res.json({ account: saved });
    }
  );

  // ROLE-CURTAILED WHATSAPP DISPATCH DOSSIER & DRIVER GATE PASS
  app.get('/api/bookings/:id/dossier', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const booking = state.bookings.find((bk) => bk.id === req.params.id);
    if (!booking) {
      res.status(404).json({ message: 'Booking not found.' });
      return;
    }
    const load = state.loads.find((l) => l.id === booking.loadId);
    const vehicle = booking.vehicleId
      ? state.vehicles.find((v) => v.id === booking.vehicleId)
      : undefined;

    if (req.auth!.role === 'CONSIGNOR' && load?.consignorId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden: booking belongs to another consignor.' });
      return;
    }
    if (
      req.auth!.role === 'TRANSPORTER' &&
      booking.transporterCompanyId !== req.auth!.companyId &&
      vehicle?.ownerId !== req.auth!.companyId
    ) {
      res.status(403).json({ message: 'Forbidden: booking belongs to another transporter.' });
      return;
    }

    const viewerRole: DispatchRecipientRole =
      req.auth!.role === 'ADMIN'
        ? 'ADMIN'
        : req.auth!.role === 'CONSIGNOR'
        ? 'CONSIGNOR'
        : 'TRANSPORTER';

    res.json({
      dossier: buildRoleCurtailedDossier(state, booking, viewerRole, req.auth!.companyId),
    });
  });

  app.post(
    '/api/bookings/:id/driver-pass',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const out = db.transaction((state) => {
        const booking = state.bookings.find((bk) => bk.id === req.params.id);
        if (!booking) return { status: 404, message: 'Booking not found.' };
        const vehicle = booking.vehicleId
          ? state.vehicles.find((v) => v.id === booking.vehicleId)
          : undefined;
        if (
          req.auth!.role === 'TRANSPORTER' &&
          booking.transporterCompanyId !== req.auth!.companyId &&
          vehicle?.ownerId !== req.auth!.companyId
        ) {
          return { status: 403, message: 'Forbidden: booking belongs to another transporter.' };
        }
        const trip = state.trips.find((t) => t.bookingId === booking.id);
        if (!trip) {
          return {
            status: 400,
            message: 'Assign a verified truck & driver first to issue a Driver Gate Pass.',
          };
        }
        const token = createDriverPassToken(booking.id, trip.id, booking.driverPhone);
        const driverPassPath = `/driver-pass/${token}`;
        booking.driverPassPath = driverPassPath;
        return { status: 200, driverPassPath, token, bookingId: booking.id, tripId: trip.id };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      res.json(out);
    }
  );

  app.get('/api/driver-pass/:token', (req: Request, res: Response) => {
    const state = db.read();
    const verified = verifyDriverPassToken(req.params.token, state);
    if (!verified) {
      res.status(404).json({ message: 'Invalid or expired Driver Gate Pass link.' });
      return;
    }
    const { booking, trip, vehicle } = verified;
    const dossier = buildRoleCurtailedDossier(state, booking, 'DRIVER', '');
    const activeRepair = state.repairRequests.find(
      (rr) =>
        (rr.tripId === trip.id || rr.bookingId === booking.id || (verified.vehicle && rr.vehicleId === verified.vehicle.id)) &&
        !['COMPLETED', 'CANCELLED'].includes(rr.status)
    );
    const latestPing = trip.pings[trip.pings.length - 1];
    const refLat = vehicle?.currentLat ?? latestPing?.lat;
    const refLng = vehicle?.currentLng ?? latestPing?.lng;
    const nearbyWorkshops = buildNearbyWorkshopList(state, refLat, refLng, {
      radiusKm: 1500,
      includeOutOfRadius: true,
    }).slice(0, 8);
    res.json({
      dossier,
      trip: {
        id: trip.id,
        bookingId: trip.bookingId,
        startedAt: trip.startedAt,
        deliveredAt: trip.deliveredAt,
        reachedLoadingAt: trip.reachedLoadingAt,
        etaText: trip.etaText,
        challanUploadedAt: trip.challanUploadedAt,
        challanNo: trip.challanNo,
        podFileKey: trip.podFileKey,
        milestones: trip.milestones,
      },
      vehicleLocation: vehicle
        ? {
            vehicleId: vehicle.id,
            regNo: vehicle.regNo,
            lat: refLat,
            lng: refLng,
            locationLabel: vehicle.currentLocationLabel || latestPing?.locationLabel || vehicle.availableCity,
            gpsUpdatedAt: vehicle.gpsUpdatedAt || latestPing?.at,
          }
        : null,
      activeRepair: activeRepair ? sanitizeRepairForViewer(activeRepair, 'DRIVER') : null,
      nearbyWorkshops,
    });
  });

  app.post('/api/driver-pass/:token/location', (req: Request, res: Response) => {
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    const speedKmph = Math.max(0, Math.round(Number(req.body?.speedKmph || 0)));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({ message: 'Valid GPS latitude and longitude are required.' });
      return;
    }
    const locationLabel = String(
      req.body?.locationLabel || `Live GPS (${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E)`
    )
      .trim()
      .slice(0, 180);

    const out = db.transaction((state) => {
      const verified = verifyDriverPassToken(req.params.token, state);
      if (!verified) return { status: 404, message: 'Invalid or expired Driver Gate Pass.' };
      const { trip, vehicle } = verified;
      const nowIso = new Date().toISOString();
      const nowMs = Date.now();

      if (vehicle) {
        vehicle.currentLat = lat;
        vehicle.currentLng = lng;
        vehicle.currentLocationLabel = locationLabel;
        vehicle.gpsUpdatedAt = nowIso;
        vehicle.lastTelemetrySource = 'DRIVER_APP';
        vehicle.lastTelemetryAt = nowIso;

        const lastTel = state.vehicleTelemetryPoints
          .filter((p) => p.vehicleId === vehicle.id)
          .sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime())[0];
        const movedKm = lastTel ? haversineDistanceKm(lastTel.lat, lastTel.lng, lat, lng) : 999;
        const elapsedMs = lastTel ? nowMs - new Date(lastTel.recordedAt).getTime() : 999_999;
        if (movedKm >= 0.1 || elapsedMs >= 10_000) {
          state.vehicleTelemetryPoints.push({
            id: `tel-${crypto.randomUUID().slice(0, 8)}`,
            vehicleId: vehicle.id,
            regNo: vehicle.regNo,
            companyId: vehicle.ownerId,
            providerType: 'DRIVER_APP',
            lat,
            lng,
            speedKmph,
            ignitionOn: speedKmph > 0,
            odometerKm: vehicle.odometerKm,
            locationLabel,
            recordedAt: nowIso,
            ingestedAt: nowIso,
            rawSourceRef: 'driver-pass-live',
          });
        }
      }

      if (!trip.deliveredAt) {
        const lastPing = trip.pings[trip.pings.length - 1];
        const movedPingKm = lastPing ? haversineDistanceKm(lastPing.lat, lastPing.lng, lat, lng) : 999;
        const elapsedPingMs = lastPing ? nowMs - new Date(lastPing.at).getTime() : 999_999;
        if (movedPingKm >= 0.25 || elapsedPingMs >= 15_000) {
          trip.pings.push({
            id: `ping-${crypto.randomUUID().slice(0, 8)}`,
            tripId: trip.id,
            lat,
            lng,
            locationLabel,
            speedKmph,
            at: nowIso,
          });
        }
        if (trip.startedAt) {
          trip.etaText = `Live corridor (${speedKmph} km/h) · ${locationLabel}`;
        }
      }

      const nearestWorkshops = buildNearbyWorkshopList(state, lat, lng, {
        radiusKm: 1500,
        includeOutOfRadius: true,
      }).slice(0, 8);

      return {
        status: 200,
        lat,
        lng,
        locationLabel,
        recordedAt: nowIso,
        trip,
        vehicle,
        nearestWorkshops,
      };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }

    if (out.vehicle) {
      broadcastEvent('service:gps-ping', {
        vehicleId: out.vehicle.id,
        regNo: out.vehicle.regNo,
        lat: out.lat,
        lng: out.lng,
        locationLabel: out.locationLabel,
        speedKmph,
        recordedAt: out.recordedAt,
      });
      if (out.nearestWorkshops.length > 0) {
        broadcastEvent('service:nearby-workshop', {
          vehicleId: out.vehicle.id,
          regNo: out.vehicle.regNo,
          lat: out.lat,
          lng: out.lng,
          locationLabel: out.locationLabel,
          workshops: out.nearestWorkshops.slice(0, 5),
        });
      }
    }
    broadcastEvent('trip:ping', {
      tripId: out.trip.id,
      trip: out.trip,
      lat: out.lat,
      lng: out.lng,
      locationLabel: out.locationLabel,
    });

    res.json({
      ok: true,
      lat: out.lat,
      lng: out.lng,
      locationLabel: out.locationLabel,
      recordedAt: out.recordedAt,
      nearbyWorkshops: out.nearestWorkshops,
    });
  });

  app.post('/api/driver-pass/:token/loading-arrival', (req: Request, res: Response) => {
    const out = db.transaction((state) => {
      const verified = verifyDriverPassToken(req.params.token, state);
      if (!verified) return { status: 404, message: 'Invalid or expired Driver Gate Pass.' };
      const { booking, trip, load, vehicle } = verified;
      const now = new Date().toISOString();
      booking.truckReachedLoadingAt = booking.truckReachedLoadingAt ?? now;
      trip.reachedLoadingAt = trip.reachedLoadingAt ?? now;
      trip.etaText = `Arrived at ${load?.factoryName || load?.originCity || 'Loading Gate'} · Awaiting Loading Challan`;

      const actorName = booking.driverName || 'Assigned Driver';
      const notifConsignor = load
        ? pushNotification(state, {
            role: 'CONSIGNOR',
            companyId: load.consignorId,
            title: `Truck ${vehicle?.regNo || ''} reached loading point`,
            body: `${actorName} checked in at ${load.factoryName || load.originAddress}.`,
            category: 'TRIP',
            targetUrl: `/trips/${trip.id}`,
          })
        : undefined;
      const notifTransporter = pushNotification(state, {
        role: 'TRANSPORTER',
        companyId: booking.transporterCompanyId ?? vehicle?.ownerId,
        title: `Driver checked in at loading gate (${booking.code})`,
        body: `${actorName} arrived for loading. Scan & upload Factory Loading Challan once loaded.`,
        category: 'TRIP',
        targetUrl: '/transporter/dispatch',
      });
      return { status: 200, trip, booking, notifConsignor, notifTransporter };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('trip:ping', out.trip);
    broadcastEvent('booking:updated', { bookingId: out.booking.id });
    if (out.notifConsignor) broadcastEvent('notification:new', out.notifConsignor);
    broadcastEvent('notification:new', out.notifTransporter);
    res.json({ ok: true, reachedLoadingAt: out.trip.reachedLoadingAt });
  });

  function applyChallanUploadToState(
    state: DatabaseState,
    params: {
      booking: Booking;
      trip: Trip;
      load?: Load;
      vehicle?: Vehicle;
      challanNo?: string;
      factoryName?: string;
      loadedMt?: number;
      uploadedByRole: 'DRIVER' | 'TRANSPORTER' | 'ADMIN';
      uploadedByName: string;
      validatedDoc: {
        fileName: string;
        mimeType: string;
        previewDataUrl?: string;
      };
    }
  ) {
    const {
      booking,
      trip,
      load,
      vehicle,
      challanNo,
      factoryName,
      loadedMt,
      uploadedByRole,
      uploadedByName,
      validatedDoc,
    } = params;
    const now = new Date().toISOString();
    const resolvedFactory =
      factoryName?.trim() || load?.factoryName || load?.originAddress || 'Factory Loading Gate';
    const resolvedChallanNo = challanNo?.trim() || `CH-${booking.code.replace(/[^A-Z0-9]/g, '')}`;

    booking.truckReachedLoadingAt = booking.truckReachedLoadingAt ?? now;
    booking.challanUploadedAt = now;
    booking.challanNo = resolvedChallanNo;
    booking.challanFactoryName = resolvedFactory;
    booking.challanLoadedMt = loadedMt;
    booking.challanFileKey = validatedDoc.fileName;
    booking.challanPreviewDataUrl = validatedDoc.previewDataUrl;
    booking.challanMimeType = validatedDoc.mimeType;
    booking.challanUploadedByRole = uploadedByRole;
    booking.challanUploadedByName = uploadedByName;

    trip.reachedLoadingAt = trip.reachedLoadingAt ?? now;
    trip.challanUploadedAt = now;
    trip.challanNo = resolvedChallanNo;
    trip.challanFactoryName = resolvedFactory;
    trip.challanLoadedMt = loadedMt;
    trip.challanFileKey = validatedDoc.fileName;
    trip.challanPreviewDataUrl = validatedDoc.previewDataUrl;
    trip.challanMimeType = validatedDoc.mimeType;
    trip.challanUploadedByRole = uploadedByRole;
    trip.challanUploadedByName = uploadedByName;
    if (!trip.startedAt) {
      trip.startedAt = now;
    }
    trip.etaText = `Loaded · Factory Challan ${resolvedChallanNo} uploaded`;
    const loadedMs = trip.milestones.find((m) => m.key === 'LOADED');
    if (loadedMs && !loadedMs.completedAt) {
      loadedMs.completedAt = now;
      loadedMs.location = resolvedFactory;
    }
    if (load && load.status === 'BOOKED') {
      load.status = 'IN_TRANSIT';
    }

    state.documents.unshift({
      id: `doc-${crypto.randomUUID().slice(0, 8)}`,
      type: 'LOADING_CHALLAN',
      title: `Factory Loading Challan (${resolvedChallanNo})`,
      fileKey: validatedDoc.fileName,
      tripId: trip.id,
      vehicleId: vehicle?.id,
      companyId: vehicle?.ownerId ?? booking.transporterCompanyId,
      mimeType: validatedDoc.mimeType,
      previewDataUrl: validatedDoc.previewDataUrl,
      uploadedBy: uploadedByName,
      status: 'APPROVED',
      uploadedAt: now,
    });

    const transporterCompId = booking.transporterCompanyId ?? vehicle?.ownerId;
    const notifAdmin = pushNotification(state, {
      role: 'ADMIN',
      title: `Factory Challan Uploaded · Release Advance (${booking.code})`,
      body: `${uploadedByName} (${uploadedByRole}) uploaded Challan ${resolvedChallanNo} from ${resolvedFactory}. Verify & release net advance to Transporter.`,
      category: 'ESCROW',
      targetUrl: '/admin/escrow',
    });
    const notifConsignor = load
      ? pushNotification(state, {
          role: 'CONSIGNOR',
          companyId: load.consignorId,
          title: `Truck Loaded & Factory Challan Ready (${booking.code})`,
          body: `Challan ${resolvedChallanNo} uploaded by ${uploadedByName} (${uploadedByRole}). View or download in Live Tracking.`,
          category: 'TRIP',
          targetUrl: `/trips/${trip.id}`,
        })
      : undefined;
    const notifTransporter = pushNotification(state, {
      role: 'TRANSPORTER',
      companyId: transporterCompId,
      title: `Factory Challan ${resolvedChallanNo} recorded (${booking.code})`,
      body: `Uploaded by ${uploadedByName}. Admin notified to release net advance after commission.`,
      category: 'ESCROW',
      targetUrl: `/trips/${trip.id}`,
    });

    appendWhatsAppDispatchRecord(booking, {
      kind: 'CHALLAN_UPLOADED',
      recipientRole: 'ADMIN',
      recipientName: state.platformSettlementConfig.adminCompanyName,
      recipientPhone: state.platformSettlementConfig.adminWhatsappPhone,
      summaryTitle: `Factory Challan ${resolvedChallanNo} Uploaded (${booking.code})`,
      messagePreview: `Truck ${vehicle?.regNo || ''} loaded at ${resolvedFactory}. Challan ${resolvedChallanNo} submitted by ${uploadedByName} (${uploadedByRole}). Ready for Admin net advance release.`,
    });

    return { notifAdmin, notifConsignor, notifTransporter };
  }

  app.post('/api/driver-pass/:token/challan', (req: Request, res: Response) => {
    const rawPreview = req.body?.previewDataUrl;
    const fileKey = String(req.body?.fileName || req.body?.fileKey || `challan-${Date.now()}.jpg`).trim();
    const mimeType = String(req.body?.mimeType || 'image/jpeg').trim();
    const challanNo = req.body?.challanNo ? String(req.body.challanNo) : undefined;
    const factoryName = req.body?.factoryName ? String(req.body.factoryName) : undefined;
    const loadedMt = req.body?.loadedMt !== undefined ? Number(req.body.loadedMt) : undefined;

    const checked = validateDocUploadPayload(
      {
        type: 'LOADING_CHALLAN',
        title: challanNo ? `Factory Loading Challan (${challanNo})` : 'Factory Loading Challan',
        fileName: fileKey,
        mimeType,
        previewDataUrl: rawPreview,
      },
      { requirePayload: true }
    );
    if (!checked.ok) {
      res.status(400).json({ message: checked.message });
      return;
    }

    const out = db.transaction((state) => {
      const verified = verifyDriverPassToken(req.params.token, state);
      if (!verified) return { status: 404, message: 'Invalid or expired Driver Gate Pass.' };
      const { booking, trip, load, vehicle } = verified;
      const notifs = applyChallanUploadToState(state, {
        booking,
        trip,
        load,
        vehicle,
        challanNo,
        factoryName,
        loadedMt: Number.isFinite(loadedMt) ? loadedMt : undefined,
        uploadedByRole: 'DRIVER',
        uploadedByName: booking.driverName || 'Assigned Driver',
        validatedDoc: checked,
      });
      return { status: 201, booking, trip, notifs };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('trip:ping', out.trip);
    broadcastEvent('booking:updated', { bookingId: out.booking.id });
    broadcastEvent('notification:new', out.notifs.notifAdmin);
    if (out.notifs.notifConsignor) broadcastEvent('notification:new', out.notifs.notifConsignor);
    broadcastEvent('notification:new', out.notifs.notifTransporter);
    res.status(201).json({
      ok: true,
      challanNo: out.booking.challanNo,
      challanUploadedAt: out.booking.challanUploadedAt,
    });
  });

  app.post('/api/driver-pass/:token/deliver', (req: Request, res: Response) => {
    const receiverName = String(req.body?.receiverName || '').trim();
    if (!receiverName) {
      res.status(400).json({ message: 'Consignee receiver name is required for POD.' });
      return;
    }
    const podFileKey = String(req.body?.podFileKey || `pod-${Date.now()}.jpg`).trim();
    const rawPodPreview = req.body?.podPreviewDataUrl;
    const rawPodMime = String(req.body?.podMimeType || 'image/jpeg').trim();

    let validatedPod: { fileName: string; mimeType: string; previewDataUrl?: string } | undefined;
    if (rawPodPreview) {
      const checked = validateDocUploadPayload(
        {
          type: 'POD',
          title: `Signed POD (${receiverName})`,
          fileName: podFileKey,
          mimeType: rawPodMime,
          previewDataUrl: rawPodPreview,
        },
        { requirePayload: true }
      );
      if (!checked.ok) {
        res.status(400).json({ message: checked.message });
        return;
      }
      validatedPod = checked;
    }

    const out = db.transaction((state) => {
      const verified = verifyDriverPassToken(req.params.token, state);
      if (!verified) return { status: 404, message: 'Invalid or expired Driver Gate Pass.' };
      const { booking, trip, load, vehicle } = verified;
      const now = new Date().toISOString();
      trip.deliveredAt = now;
      trip.receiverName = receiverName;
      trip.podFileKey = validatedPod?.fileName || podFileKey;
      if (validatedPod?.previewDataUrl) {
        trip.podPreviewDataUrl = validatedPod.previewDataUrl;
        trip.podMimeType = validatedPod.mimeType;
      }
      trip.etaText = 'Delivered · POD Uploaded by Driver';
      for (const m of trip.milestones) {
        if (!m.completedAt) m.completedAt = now;
      }
      if (load && load.status !== 'DISPUTED') {
        load.status = 'DELIVERED';
      }
      if (vehicle && load) {
        clearVehicleEngagement(vehicle);
      }
      state.documents.unshift({
        id: `doc-${crypto.randomUUID().slice(0, 8)}`,
        type: 'POD',
        title: `Signed POD (${receiverName})`,
        fileKey: trip.podFileKey,
        tripId: trip.id,
        companyId: vehicle?.ownerId,
        mimeType: validatedPod?.mimeType,
        previewDataUrl: validatedPod?.previewDataUrl,
        uploadedBy: booking.driverName || 'Assigned Driver',
        status: 'APPROVED',
        uploadedAt: now,
      });
      const notif = load
        ? pushNotification(state, {
            role: 'CONSIGNOR',
            companyId: load.consignorId,
            title: `POD uploaded by Driver for ${booking.code}`,
            body: `Delivered to ${receiverName}. Review POD before final balance release.`,
            category: 'TRIP',
            targetUrl: `/trips/${trip.id}`,
          })
        : undefined;
      return { status: 200, trip, notif };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('trip:ping', out.trip);
    if (out.notif) broadcastEvent('notification:new', out.notif);
    res.json({ ok: true, trip: out.trip });
  });

  app.post(
    '/api/trips/:id/loading-arrival',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const out = db.transaction((state) => {
        const trip = state.trips.find((t) => t.id === req.params.id);
        if (!trip) return { status: 404, message: 'Trip not found.' };
        const booking = state.bookings.find((bk) => bk.id === trip.bookingId);
        if (!booking) return { status: 404, message: 'Booking not found.' };
        const vehicle = state.vehicles.find((v) => v.id === trip.vehicleId);
        if (
          req.auth!.role === 'TRANSPORTER' &&
          booking.transporterCompanyId !== req.auth!.companyId &&
          vehicle?.ownerId !== req.auth!.companyId
        ) {
          return { status: 403, message: 'Forbidden: trip belongs to another transporter.' };
        }
        const load = state.loads.find((l) => l.id === booking.loadId);
        const now = new Date().toISOString();
        booking.truckReachedLoadingAt = booking.truckReachedLoadingAt ?? now;
        trip.reachedLoadingAt = trip.reachedLoadingAt ?? now;
        trip.etaText = `Arrived at ${load?.factoryName || load?.originCity || 'Loading Gate'} · Awaiting Loading Challan`;
        return { status: 200, trip, booking };
      });
      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('trip:ping', out.trip);
      broadcastEvent('booking:updated', { bookingId: out.booking.id });
      res.json({ ok: true, reachedLoadingAt: out.trip.reachedLoadingAt });
    }
  );

  app.post(
    '/api/trips/:id/challan',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const rawPreview = req.body?.previewDataUrl;
      const fileKey = String(req.body?.fileName || req.body?.fileKey || `challan-${Date.now()}.jpg`).trim();
      const mimeType = String(req.body?.mimeType || 'image/jpeg').trim();
      const challanNo = req.body?.challanNo ? String(req.body.challanNo) : undefined;
      const factoryName = req.body?.factoryName ? String(req.body.factoryName) : undefined;
      const loadedMt = req.body?.loadedMt !== undefined ? Number(req.body.loadedMt) : undefined;

      const checked = validateDocUploadPayload(
        {
          type: 'LOADING_CHALLAN',
          title: challanNo ? `Factory Loading Challan (${challanNo})` : 'Factory Loading Challan',
          fileName: fileKey,
          mimeType,
          previewDataUrl: rawPreview,
        },
        { requirePayload: true }
      );
      if (!checked.ok) {
        res.status(400).json({ message: checked.message });
        return;
      }

      const out = db.transaction((state) => {
        const trip = state.trips.find((t) => t.id === req.params.id);
        if (!trip) return { status: 404, message: 'Trip not found.' };
        const booking = state.bookings.find((bk) => bk.id === trip.bookingId);
        if (!booking) return { status: 404, message: 'Booking not found.' };
        if (booking.preLoadingCancelledAt) {
          return { status: 409, message: 'Cannot upload challan on a cancelled booking.' };
        }
        const vehicle = state.vehicles.find((v) => v.id === trip.vehicleId);
        if (
          req.auth!.role === 'TRANSPORTER' &&
          booking.transporterCompanyId !== req.auth!.companyId &&
          vehicle?.ownerId !== req.auth!.companyId
        ) {
          return { status: 403, message: 'Forbidden: trip belongs to another transporter.' };
        }
        const load = state.loads.find((l) => l.id === booking.loadId);
        const actor = state.users.find((u) => u.id === req.auth!.sub);
        const uploadedByRole: 'TRANSPORTER' | 'ADMIN' =
          req.auth!.role === 'ADMIN' ? 'ADMIN' : 'TRANSPORTER';

        const notifs = applyChallanUploadToState(state, {
          booking,
          trip,
          load,
          vehicle,
          challanNo,
          factoryName,
          loadedMt: Number.isFinite(loadedMt) ? loadedMt : undefined,
          uploadedByRole,
          uploadedByName: actor?.name || (uploadedByRole === 'ADMIN' ? 'Admin Desk' : 'Transporter'),
          validatedDoc: checked,
        });
        return { status: 201, trip, booking, notifs };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('trip:ping', out.trip);
      broadcastEvent('booking:updated', { bookingId: out.booking.id });
      broadcastEvent('notification:new', out.notifs.notifAdmin);
      if (out.notifs.notifConsignor) broadcastEvent('notification:new', out.notifs.notifConsignor);
      broadcastEvent('notification:new', out.notifs.notifTransporter);
      res.status(201).json({
        trip: out.trip,
        challanNo: out.booking.challanNo,
        challanUploadedAt: out.booking.challanUploadedAt,
      });
    }
  );

  // ADMIN ADVANCE RELEASE (Strictly gated on Factory Loading Challan)
  app.post(
    '/api/bookings/:id/release-advance',
    requireAuth,
    requireRole('ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const out = db.transaction((state) => {
        const booking = state.bookings.find((bk) => bk.id === req.params.id);
        if (!booking) return { status: 404, message: 'Booking not found.' };
        if (!booking.advancePaid) {
          return { status: 400, message: 'Consignor advance has not been paid to Admin Escrow.' };
        }
        if (booking.preLoadingCancelledAt) {
          return {
            status: 409,
            message: 'Booking was cancelled before loading — issue a Consignor refund instead.',
          };
        }
        if (booking.advanceReleased) {
          return { status: 409, message: 'Booking advance has already been released.' };
        }
        const trip = state.trips.find((t) => t.bookingId === booking.id);
        const challanReady = Boolean(booking.challanUploadedAt || trip?.challanUploadedAt);
        if (!challanReady) {
          return {
            status: 400,
            message:
              'Factory Loading Challan must be uploaded by Driver, Transporter, or Admin before releasing advance.',
          };
        }
        const openDispute = state.disputes.find(
          (d) => d.bookingId === booking.id && d.status !== 'RESOLVED'
        );
        if (openDispute) {
          return { status: 409, message: 'Release blocked: an open dispute exists on this booking.' };
        }

        const config = state.platformSettlementConfig;
        const { commissionPaise, netAdvancePayablePaise, ruleLabel } = computeCommissionBreakdown(
          config,
          booking
        );
        const now = new Date().toISOString();
        const releaseRef = `adv_rel_${booking.code}_${crypto.randomUUID().slice(0, 4)}`;

        booking.advanceHeldByAdmin = false;
        booking.advanceReleased = true;
        booking.advanceReleasedAt = now;
        booking.advanceReleaseRef = releaseRef;
        booking.adminCommissionPaise = commissionPaise;
        booking.adminCommissionPercentUsed = config.commissionPercent;
        booking.advanceNetReleasedPaise = netAdvancePayablePaise;

        if (commissionPaise > 0) {
          state.escrowEntries.unshift({
            id: `esc-${crypto.randomUUID().slice(0, 8)}`,
            bookingId: booking.id,
            bookingCode: booking.code,
            type: 'FEE',
            amountPaise: commissionPaise,
            paymentRef: `fee_${booking.code}_${crypto.randomUUID().slice(0, 4)}`,
            note: `Golden Wheels platform commission (${ruleLabel}) collected upon Factory Challan ${booking.challanNo || trip?.challanNo || ''}`,
            createdAt: now,
          });
        }

        const transporterCompId = booking.transporterCompanyId;
        const transporterPayout = transporterCompId
          ? state.payoutAccounts.find((p) => p.companyId === transporterCompId)
          : undefined;
        const destLabel = resolvePayoutMaskedSummary(transporterPayout) || 'Transporter Linked Account';

        const releaseEntry = {
          id: `esc-${crypto.randomUUID().slice(0, 8)}`,
          bookingId: booking.id,
          bookingCode: booking.code,
          type: 'RELEASE' as const,
          amountPaise: netAdvancePayablePaise,
          paymentRef: releaseRef,
          note: `Net advance released to ${destLabel} after Factory Challan ${booking.challanNo || trip?.challanNo || ''} (Gross ${formatRupeesShort(booking.advancePaise)} − Commission ${formatRupeesShort(commissionPaise)})`,
          createdAt: now,
        };
        state.escrowEntries.unshift(releaseEntry);

        const actor = state.users.find((u) => u.id === req.auth!.sub);
        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: actor?.name ?? 'Admin',
          action: 'ESCROW_ADVANCE_RELEASED_AFTER_CHALLAN',
          entity: 'Booking',
          entityId: booking.id,
          meta: {
            bookingCode: booking.code,
            grossAdvancePaise: booking.advancePaise,
            commissionPaise,
            netAdvancePayablePaise,
            challanNo: booking.challanNo || trip?.challanNo,
          },
          createdAt: now,
        });

        const load = state.loads.find((l) => l.id === booking.loadId);
        const notifTransporter = pushNotification(state, {
          role: 'TRANSPORTER',
          companyId: transporterCompId,
          title: `Net Advance ${formatRupeesShort(netAdvancePayablePaise)} Released (${booking.code})`,
          body: `Admin verified Factory Challan ${booking.challanNo || ''} & released ${formatRupeesShort(netAdvancePayablePaise)} (Commission ${formatRupeesShort(commissionPaise)}) to ${destLabel}.`,
          category: 'ESCROW',
          targetUrl: `/bookings/${booking.id}/checkout`,
        });
        const notifConsignor = load
          ? pushNotification(state, {
              role: 'CONSIGNOR',
              companyId: load.consignorId,
              title: `Factory Challan Verified & Advance Released (${booking.code})`,
              body: `Admin verified truck loading & Challan ${booking.challanNo || ''} and settled the advance payout.`,
              category: 'ESCROW',
              targetUrl: `/trips/${trip?.id || booking.id}`,
            })
          : undefined;

        appendWhatsAppDispatchRecord(booking, {
          kind: 'ADVANCE_RELEASED',
          recipientRole: 'TRANSPORTER',
          recipientName: transporterPayout?.companyName || 'Transporter',
          recipientPhone: transporterPayout?.whatsappNumber || booking.ownerPhone || '',
          summaryTitle: `Advance Released ${releaseRef}`,
          messagePreview: `Admin released ${formatRupeesShort(netAdvancePayablePaise)} to ${destLabel} after verifying Factory Challan ${booking.challanNo || ''} (Commission: ${formatRupeesShort(commissionPaise)}).`,
        });

        return { status: 200, entry: releaseEntry, booking, notifTransporter, notifConsignor };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('booking:updated', { bookingId: out.booking.id });
      broadcastEvent('notification:new', out.notifTransporter);
      if (out.notifConsignor) broadcastEvent('notification:new', out.notifConsignor);
      res.json({ entry: out.entry, booking: out.booking });
    }
  );

  // PRE-LOADING TRUCK CANCELLATION (Breakdown / No-Show) -> Reopen Bidding & Trigger Admin Refund
  app.post(
    '/api/bookings/:id/cancel-pre-loading',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const reason = String(req.body?.reason || 'TRUCK_BREAKDOWN').trim().slice(0, 80);
      const note = req.body?.note ? String(req.body.note).trim().slice(0, 300) : undefined;

      const out = db.transaction((state) => {
        const booking = state.bookings.find((bk) => bk.id === req.params.id);
        if (!booking) return { status: 404, message: 'Booking not found.' };
        const load = state.loads.find((l) => l.id === booking.loadId);
        if (!load) return { status: 404, message: 'Load not found.' };
        const vehicle = booking.vehicleId
          ? state.vehicles.find((v) => v.id === booking.vehicleId)
          : undefined;

        const isConsignor =
          req.auth!.role === 'CONSIGNOR' && load.consignorId === req.auth!.companyId;
        const isTransporter =
          req.auth!.role === 'TRANSPORTER' &&
          (booking.transporterCompanyId === req.auth!.companyId ||
            vehicle?.ownerId === req.auth!.companyId);
        const isAdmin = req.auth!.role === 'ADMIN';
        if (!isConsignor && !isTransporter && !isAdmin) {
          return { status: 403, message: 'Forbidden: booking belongs to another company.' };
        }

        if (booking.preLoadingCancelledAt) {
          return { status: 409, message: 'Booking has already been cancelled prior to loading.' };
        }
        const trip = state.trips.find((t) => t.bookingId === booking.id);
        if (booking.advanceReleased || trip?.startedAt || trip?.deliveredAt || load.status === 'IN_TRANSIT' || load.status === 'DELIVERED') {
          return {
            status: 409,
            message:
              'Pre-loading cancellation is unavailable after truck loading/dispatch has started. Raise a dispute instead.',
          };
        }

        const now = new Date().toISOString();
        booking.preLoadingCancelledAt = now;
        booking.preLoadingCancelReason = reason;
        booking.preLoadingCancelNote = note;
        booking.refundStatus = booking.advancePaid ? 'REFUND_PENDING' : 'NONE';
        booking.advanceHeldByAdmin = booking.advancePaid;

        if (vehicle) {
          clearVehicleEngagement(vehicle);
          if (/breakdown|repair|mechanical|engine|accident/i.test(`${reason} ${note || ''}`)) {
            vehicle.operationalStatus = 'UNDER_REPAIR';
            vehicle.isAvailable = false;
            vehicle.operationalStatusNote = note || 'Reported breakdown before reaching loading gate.';
          } else {
            vehicle.operationalStatus = 'AVAILABLE';
            vehicle.isAvailable = true;
          }
        }

        // Reject previously accepted bid & reopen load for fresh bidding
        for (const b of state.bids) {
          if (b.loadId === load.id && b.status === 'ACCEPTED') {
            b.status = 'WITHDRAWN';
            b.note = `${b.note ? `${b.note} · ` : ''}Cancelled pre-loading (${reason})`;
          }
        }
        load.status = 'OPEN';

        const routeMatches = notifyMatchingTransporters(state, load);

        const actor = state.users.find((u) => u.id === req.auth!.sub);
        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: actor?.name ?? req.auth!.role,
          action: 'BOOKING_CANCELLED_PRE_LOADING_REOPENED_BIDDING',
          entity: 'Booking',
          entityId: booking.id,
          meta: {
            bookingCode: booking.code,
            loadCode: load.code,
            reason,
            refundStatus: booking.refundStatus,
          },
          createdAt: now,
        });

        const notifAdmin = pushNotification(state, {
          role: 'ADMIN',
          title: booking.advancePaid
            ? `Refund Required · Truck Cancelled (${booking.code})`
            : `Truck Cancelled Pre-Loading (${booking.code})`,
          body: booking.advancePaid
            ? `Reason: ${reason}. Load ${load.code} reopened for new bids; refund ${formatRupeesShort(booking.advancePaise)} advance to ${load.consignorName}.`
            : `Reason: ${reason}. Load ${load.code} reopened for fresh bidding.`,
          category: 'ESCROW',
          targetUrl: '/admin/escrow',
        });
        const notifConsignor = pushNotification(state, {
          role: 'CONSIGNOR',
          companyId: load.consignorId,
          title: `Load ${load.code} Reopened for Bidding`,
          body: booking.advancePaid
            ? `Truck assignment cancelled (${reason}). New bids are open and Admin will refund ${formatRupeesShort(booking.advancePaise)} advance to your linked account.`
            : `Truck assignment cancelled (${reason}). Your load is open for new quotes.`,
          category: 'BID',
          targetUrl: `/loads/${load.id}/negotiate`,
        });

        appendWhatsAppDispatchRecord(booking, {
          kind: 'PRE_LOADING_CANCELLED',
          recipientRole: 'CONSIGNOR',
          recipientName: load.consignorName,
          recipientPhone: '',
          summaryTitle: `Pre-Loading Cancelled (${reason}) · Load Reopened`,
          messagePreview: `Truck ${vehicle?.regNo || ''} could not reach loading point (${reason}). Load ${load.code} is reopened for fresh bidding${booking.advancePaid ? `; Admin will refund 100% advance (${formatRupeesShort(booking.advancePaise)})` : ''}.`,
        });

        return {
          status: 200,
          booking,
          load,
          vehicle,
          routeMatches,
          notifAdmin,
          notifConsignor,
        };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('booking:updated', { bookingId: out.booking.id });
      broadcastEvent('load:new', out.load);
      broadcastEvent('notification:new', out.notifAdmin);
      broadcastEvent('notification:new', out.notifConsignor);
      for (const m of out.routeMatches) {
        broadcastEvent('notification:new', m.notification);
        broadcastEvent('fleet:load-matched', {
          load: out.load,
          companyId: m.companyId,
          reasons: m.reasons,
          matchSource: m.matchSource,
          matchedRouteId: m.matchedRouteId,
          matchedRouteLabel: m.matchedRouteLabel,
          matchedVehicles: m.matchedVehicles,
          registeredSourceCity: m.registeredSourceCity,
          pushEnabled: m.pushEnabled,
          notificationId: m.notification.id,
        });
      }
      res.json({ booking: out.booking, load: out.load, alertedFleetCount: out.routeMatches.length });
    }
  );

  // ADMIN 100% REFUND TO CONSIGNOR ON PRE-LOADING CANCELLATION
  app.post(
    '/api/bookings/:id/refund-advance',
    requireAuth,
    requireRole('ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const out = db.transaction((state) => {
        const booking = state.bookings.find((bk) => bk.id === req.params.id);
        if (!booking) return { status: 404, message: 'Booking not found.' };
        if (!booking.advancePaid) {
          return { status: 400, message: 'No advance payment found on this booking.' };
        }
        if (booking.advanceReleased) {
          return { status: 409, message: 'Advance was already released after loading challan.' };
        }
        if (!booking.preLoadingCancelledAt) {
          return {
            status: 400,
            message: 'Cancel the pre-loading truck assignment first before issuing a pre-loading refund.',
          };
        }
        if (booking.refundStatus === 'REFUNDED') {
          return { status: 409, message: 'Advance has already been refunded to the Consignor.' };
        }

        const load = state.loads.find((l) => l.id === booking.loadId);
        const consignorPayout = load
          ? state.payoutAccounts.find((p) => p.companyId === load.consignorId)
          : undefined;
        const destLabel = resolvePayoutMaskedSummary(consignorPayout) || 'Consignor Linked Account';

        const now = new Date().toISOString();
        const refundRef = `ref_${booking.code}_${crypto.randomUUID().slice(0, 4)}`;
        booking.refundStatus = 'REFUNDED';
        booking.refundAmountPaise = booking.advancePaise;
        booking.refundRef = refundRef;
        booking.refundedAt = now;
        booking.advanceHeldByAdmin = false;

        const refundEntry = {
          id: `esc-${crypto.randomUUID().slice(0, 8)}`,
          bookingId: booking.id,
          bookingCode: booking.code,
          type: 'REFUND' as const,
          amountPaise: booking.advancePaise,
          paymentRef: refundRef,
          note: `100% Consignor advance refunded to ${destLabel} (pre-loading cancellation: ${booking.preLoadingCancelReason || 'Truck unavailable'})`,
          createdAt: now,
        };
        state.escrowEntries.unshift(refundEntry);

        const actor = state.users.find((u) => u.id === req.auth!.sub);
        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: actor?.name ?? 'Admin',
          action: 'CONSIGNOR_ADVANCE_REFUNDED_PRE_LOADING',
          entity: 'Booking',
          entityId: booking.id,
          meta: {
            bookingCode: booking.code,
            refundAmountPaise: booking.advancePaise,
            refundRef,
            destLabel,
          },
          createdAt: now,
        });

        const notifConsignor = load
          ? pushNotification(state, {
              role: 'CONSIGNOR',
              companyId: load.consignorId,
              title: `100% Advance Refunded · ${booking.code}`,
              body: `Admin refunded ${formatRupeesShort(booking.advancePaise)} (${refundRef}) to ${destLabel}.`,
              category: 'ESCROW',
              targetUrl: `/bookings/${booking.id}/checkout`,
            })
          : undefined;

        appendWhatsAppDispatchRecord(booking, {
          kind: 'ADVANCE_REFUNDED',
          recipientRole: 'CONSIGNOR',
          recipientName: load?.consignorName || 'Consignor',
          recipientPhone: consignorPayout?.whatsappNumber || '',
          summaryTitle: `100% Advance Refunded (${refundRef})`,
          messagePreview: `Golden Wheels Admin refunded ${formatRupeesShort(booking.advancePaise)} to ${destLabel} after pre-loading truck cancellation.`,
        });

        return { status: 200, entry: refundEntry, booking, notifConsignor };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('booking:updated', { bookingId: out.booking.id });
      if (out.notifConsignor) broadcastEvent('notification:new', out.notifConsignor);
      res.json({ entry: out.entry, booking: out.booking });
    }
  );

  app.get('/api/admin/escrow/export', requireAuth, requireRole('ADMIN'), (_req: AuthedRequest, res: Response) => {
    const state = db.read();
    const safeCsv = (value: unknown): string => {
      const raw = value === null || value === undefined ? '' : String(value);
      const guarded = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return /[",\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
    };
    const rows = [
      ['Entry ID', 'Booking Ref', 'Type', 'Amount (INR)', 'Amount (Paise)', 'Payment Ref', 'Note', 'Timestamp'].join(','),
      ...state.escrowEntries.map((e) =>
        [
          e.id,
          e.bookingCode,
          e.type,
          (e.amountPaise / 100).toFixed(2),
          e.amountPaise,
          e.paymentRef,
          e.note,
          e.createdAt,
        ]
          .map(safeCsv)
          .join(',')
      ),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="golden-wheels-escrow-ledger.csv"');
    res.send(`\uFEFF${rows.join('\r\n')}`);
  });

  // ARCHIVE EXPORT & CLEARANCE CERTIFICATE
  app.get('/api/admin/certificates/:batch', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const batch = state.batches.find((b) => b.code === req.params.batch || b.id === req.params.batch);
    if (!batch) {
      res.status(404).json({ message: 'Batch not found.' });
      return;
    }
    const vehicles = state.vehicles.filter((v) => v.batchId === batch.id);
    res.json({ batch, vehicles });
  });

  app.get('/api/admin/archive/:batch/download', requireAuth, requireRole('ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const batch = state.batches.find((b) => b.code === req.params.batch || b.id === req.params.batch);
    if (!batch) {
      res.status(404).json({ message: 'Batch not found.' });
      return;
    }
    const vehicles = state.vehicles.filter((v) => v.batchId === batch.id);
    const docs = state.documents.filter((d) => vehicles.some((v) => v.id === d.vehicleId));

    const manifest = JSON.stringify(
      {
        batch,
        generatedAt: new Date().toISOString(),
        vehicleCount: vehicles.length,
        documentCount: docs.length,
        vehicles: vehicles.map((v) => ({
          regNo: v.regNo,
          category: v.category,
          capacityMt: v.capacityMt,
          kyc: v.kyc,
          vahanStatus: v.vahanStatus,
          chassisNo: v.chassisNo,
          chassisStatus: v.chassisStatus,
          permitUntil: v.permitUntil,
        })),
      },
      null,
      2
    );

    const summaryCsv = [
      'Reg No,Category,Capacity MT,KYC,Vahan Status,Chassis Status,Permit Until',
      ...vehicles.map((v) =>
        [v.regNo, v.category, v.capacityMt, v.kyc, v.vahanStatus, v.chassisStatus, v.permitUntil].join(',')
      ),
    ].join('\n');

    const auditTxt = state.auditLogs
      .map((a) => `${a.createdAt} | ${a.actorName} | ${a.action} | ${a.entity}:${a.entityId}`)
      .join('\n');

    const zipBuf = buildSimpleZip([
      { name: `${batch.code}/manifest.json`, content: manifest },
      { name: `${batch.code}/fleet-compliance-summary.csv`, content: summaryCsv },
      { name: `${batch.code}/governance-audit-log.txt`, content: auditTxt },
    ]);

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${batch.code}-convoy-archive.zip"`);
    res.send(zipBuf);
  });

  // GLOBAL SEARCH (Loads, Trips, Transporters)
  app.get('/api/search', requireAuth, (req: AuthedRequest, res: Response) => {
    const rawQ = String(req.query.q || '').trim().slice(0, 80);
    const q = rawQ.toLowerCase();
    if (!q) {
      res.json({ loads: [], trips: [], transporters: [] });
      return;
    }

    const state = db.read();
    const role = req.auth!.role;
    const companyId = req.auth!.companyId;

    // 1. Loads (role-scoped)
    const accessibleLoads = state.loads.filter((l) => {
      if (role === 'ADMIN') return true;
      if (role === 'CONSIGNOR') return l.consignorId === companyId;
      return (
        l.status === 'OPEN' ||
        l.status === 'NEGOTIATING' ||
        state.bids.some((b) => b.loadId === l.id && b.transporterId === req.auth!.sub)
      );
    });

    const loads = accessibleLoads
      .filter(
        (l) =>
          l.code.toLowerCase().includes(q) ||
          l.id.toLowerCase().includes(q) ||
          l.originCity.toLowerCase().includes(q) ||
          l.destCity.toLowerCase().includes(q) ||
          l.material.toLowerCase().includes(q)
      )
      .slice(0, 5)
      .map((l) => {
        const booking = state.bookings.find((bk) => bk.loadId === l.id);
        const trip = booking ? state.trips.find((t) => t.bookingId === booking.id) : undefined;
        let targetUrl = `/loads/${l.id}/negotiate`;
        if (role === 'ADMIN') {
          targetUrl = trip ? `/trips/${trip.id}` : '/admin/escrow';
        } else if (trip && (l.status === 'IN_TRANSIT' || l.status === 'DELIVERED' || l.status === 'DISPUTED')) {
          targetUrl = `/trips/${trip.id}`;
        } else if (role === 'CONSIGNOR' && l.status === 'BOOKED' && booking && !booking.advancePaid) {
          targetUrl = `/bookings/${booking.id}/checkout`;
        }
        return {
          id: l.id,
          code: l.code,
          route: `${l.originCity} → ${l.destCity}`,
          material: l.material,
          weightMt: l.weightMt,
          status: l.status,
          budgetPaise: l.budgetPaise,
          targetUrl,
        };
      });

    // 2. Trips (role-scoped)
    const trips = state.trips
      .map((t) => {
        const booking = state.bookings.find((bk) => bk.id === t.bookingId);
        const load = booking ? state.loads.find((l) => l.id === booking.loadId) : undefined;
        const vehicle = state.vehicles.find((v) => v.id === t.vehicleId);
        return { t, booking, load, vehicle };
      })
      .filter(({ load, vehicle }) => {
        if (role === 'ADMIN') return true;
        if (role === 'CONSIGNOR') return load?.consignorId === companyId;
        return vehicle?.ownerId === companyId;
      })
      .filter(({ t, booking, load, vehicle }) => {
        return (
          t.id.toLowerCase().includes(q) ||
          (booking?.code.toLowerCase().includes(q) ?? false) ||
          (load?.code.toLowerCase().includes(q) ?? false) ||
          (vehicle?.regNo.toLowerCase().includes(q) ?? false) ||
          (booking?.driverName?.toLowerCase().includes(q) ?? false)
        );
      })
      .slice(0, 5)
      .map(({ t, booking, load, vehicle }) => ({
        id: t.id,
        bookingCode: booking?.code ?? '—',
        loadCode: load?.code ?? '—',
        route: load ? `${load.originCity} → ${load.destCity}` : 'Active Corridor',
        vehicleRegNo: vehicle?.regNo ?? 'Unassigned',
        etaText: t.etaText,
        status: load?.status ?? 'IN_TRANSIT',
        targetUrl: `/trips/${t.id}`,
      }));

    // 3. Transporters (companies owning fleet vehicles or placing bids)
    const transporterIds = new Set<string>([
      ...state.vehicles.map((v) => v.ownerId),
      ...state.users.filter((u) => u.role === 'TRANSPORTER').map((u) => u.companyId),
    ]);
    const transporters = state.companies
      .filter((c) => transporterIds.has(c.id))
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.city.toLowerCase().includes(q) ||
          c.id.toLowerCase().includes(q)
      )
      .slice(0, 5)
      .map((c) => {
        const vehCount = state.vehicles.filter((v) => v.ownerId === c.id).length;
        let targetUrl = '/consignor/dashboard';
        if (role === 'ADMIN') {
          targetUrl = '/admin/kyc';
        } else if (role === 'TRANSPORTER') {
          targetUrl = c.id === companyId ? '/transporter/vehicles' : '/transporter/loads';
        } else {
          const matchingBid = state.bids.find((b) => {
            const bidUser = state.users.find((u) => u.id === b.transporterId);
            const load = state.loads.find((l) => l.id === b.loadId);
            return bidUser?.companyId === c.id && load?.consignorId === companyId;
          });
          if (matchingBid) {
            targetUrl = `/loads/${matchingBid.loadId}/negotiate`;
          }
        }
        return {
          id: c.id,
          name: c.name,
          city: c.city,
          rating: c.rating,
          kyc: c.kyc,
          vehicleCount: vehCount,
          targetUrl,
        };
      });

    res.json({ loads, trips, transporters });
  });

  app.get('/api/maps/config', requireAuth, (_req: AuthedRequest, res: Response) => {
    const apiKey =
      process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '';
    res.json({ apiKey });
  });

  // AUTOMATED LOAD-MATCHING SUGGESTIONS FOR TRANSPORTERS ("Suggested for You")
  // Cross-references: (1) registered fleet types & capacity, (2) historical route preferences & GPS history, (3) current vehicle GPS location
  app.get('/api/transporter/recommended-loads', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const companyId = req.auth!.companyId;
    const comp = state.companies.find((c) => c.id === companyId);
    const allOwnedFleet = state.vehicles.filter((v) => v.ownerId === companyId);
    const approvedFleet = allOwnedFleet.filter((v) => v.kyc === 'APPROVED');
    const fleetPool = approvedFleet.length > 0 ? approvedFleet : allOwnedFleet;
    const pref = state.routePreferences.find((p) => p.companyId === companyId);

    // Collect historical & preferred corridor signals
    interface CorridorSignal {
      origin: string;
      dest: string;
      weight: number;
      source: 'SAVED_ROUTE' | 'PRIMARY_CORRIDOR' | 'GPS_HISTORY' | 'PAST_TRIPS';
      allowReturn: boolean;
    }

    const corridorSignals: CorridorSignal[] = [];
    const routeFrequency = new Map<string, { origin: string; dest: string; weight: number }>();
    const addCorridorSignal = (
      origin: string,
      dest: string,
      weight: number,
      source: CorridorSignal['source'],
      allowReturn = true
    ) => {
      const o = origin.trim();
      const d = dest.trim();
      if (!o || !d || d.toLowerCase() === 'any corridor') return;
      corridorSignals.push({ origin: o, dest: d, weight, source, allowReturn });
      const key = `${o.toLowerCase()}->${d.toLowerCase()}`;
      const existing = routeFrequency.get(key);
      if (existing) {
        existing.weight += weight;
      } else {
        routeFrequency.set(key, { origin: o, dest: d, weight });
      }
    };

    // 1. Saved frequent routes (highest explicit transporter preference)
    for (const sr of pref?.savedRoutes ?? []) {
      if (sr.alertsEnabled === false) continue;
      addCorridorSignal(
        sr.originCity,
        sr.destCity,
        6,
        'SAVED_ROUTE',
        sr.includeReturnRoute !== false
      );
    }

    // 2. Primary registered corridor on preferences or company profile
    const explicitOrigin = (pref?.primaryOriginCity || comp?.primaryOriginCity || '').trim();
    const explicitDest = (pref?.primaryDestCity || comp?.primaryDestCity || '').trim();
    if (explicitOrigin && explicitDest) {
      addCorridorSignal(explicitOrigin, explicitDest, 5, 'PRIMARY_CORRIDOR', true);
    }

    // 3. Vehicle GPS route history & assigned lanes across registered fleet
    for (const v of allOwnedFleet) {
      for (const h of v.gpsRouteHistory ?? []) {
        addCorridorSignal(
          h.originCity,
          h.destCity,
          Math.min(6, Math.max(2, h.tripsCount || 1)),
          'GPS_HISTORY',
          true
        );
      }
      if (v.availableCity && v.preferredDest) {
        addCorridorSignal(v.availableCity, v.preferredDest, 2, 'PRIMARY_CORRIDOR', true);
      }
    }

    // 4. Completed / active trips and past bid corridors
    const recentCities = new Set<string>();
    for (const t of state.trips) {
      const veh = state.vehicles.find((v) => v.id === t.vehicleId);
      if (veh?.ownerId !== companyId) continue;
      const bk = state.bookings.find((b) => b.id === t.bookingId);
      const ld = bk ? state.loads.find((l) => l.id === bk.loadId) : undefined;
      if (ld) {
        recentCities.add(ld.originCity.toLowerCase());
        recentCities.add(ld.destCity.toLowerCase());
        addCorridorSignal(ld.originCity, ld.destCity, 4, 'PAST_TRIPS', true);
      }
    }
    for (const b of state.bids) {
      if (b.transporterId !== req.auth!.sub) continue;
      const ld = state.loads.find((l) => l.id === b.loadId);
      if (ld) {
        recentCities.add(ld.originCity.toLowerCase());
        addCorridorSignal(ld.originCity, ld.destCity, 2, 'PAST_TRIPS', true);
      }
    }

    const sortedCorridors = Array.from(routeFrequency.values()).sort((a, b) => b.weight - a.weight);
    const topCorridor = sortedCorridors[0];
    const predictedPrimaryRoute =
      explicitOrigin && explicitDest
        ? `${explicitOrigin} → ${explicitDest}`
        : topCorridor
        ? `${topCorridor.origin} → ${topCorridor.dest}`
        : undefined;

    const primaryOriginLower = (explicitOrigin || topCorridor?.origin || '').toLowerCase();
    const primaryDestLower = (explicitDest || topCorridor?.dest || '').toLowerCase();

    const citiesRoughlyMatch = (cityA: string, cityB: string): boolean => {
      const a = cityA.trim().toLowerCase();
      const b = cityB.trim().toLowerCase();
      if (!a || !b) return false;
      if (a === b || a.includes(b) || b.includes(a)) return true;
      return citiesMatchForAlert(a, b);
    };

    const openLoads = state.loads.filter((l) => l.status === 'OPEN' || l.status === 'NEGOTIATING');

    const suggestions = openLoads
      .map((load) => {
        const consignor = state.companies.find((c) => c.id === load.consignorId);
        const myBids = state.bids
          .filter((b) => {
            if (b.loadId !== load.id) return false;
            const bComp =
              b.transporterCompanyId ??
              state.users.find((u) => u.id === b.transporterId)?.companyId;
            return b.transporterId === req.auth!.sub || bComp === req.auth!.companyId;
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        const myLatestBid = myBids[0];
        const loadFamily = inferTruckBodyFamily(load.vehicleType);
        const loadOriginCoords = resolveHubCoords(load.originCity);
        const originLower = load.originCity.toLowerCase();
        const destLower = load.destCity.toLowerCase();

        let score = 12;
        const reasons: string[] = [];

        // === PILLAR 1: REGISTERED FLEET TYPES & CAPACITY ===
        const candidateFleet = fleetPool
          .map((v) => {
            const vFamily = inferTruckBodyFamily(v.category);
            const familyMatch =
              vFamily === loadFamily ||
              matchesBodyFilter(load.vehicleType, v.category) ||
              v.category.toLowerCase() === load.vehicleType.toLowerCase();
            const capMatch = v.capacityMt >= load.weightMt;
            const utilPct =
              v.capacityMt > 0
                ? Math.min(100, Math.round((load.weightMt / v.capacityMt) * 100))
                : 0;
            let truckRank = 0;
            if (v.kyc === 'APPROVED') truckRank += 50;
            if (familyMatch) truckRank += 30;
            if (capMatch) truckRank += 20 + Math.round(utilPct / 10);
            if (v.isAvailable !== false) truckRank += 5;
            return { v, vFamily, familyMatch, capMatch, utilPct, truckRank };
          })
          .sort((a, b) => b.truckRank - a.truckRank);

        const bestExactFleet = candidateFleet.find((c) => c.familyMatch && c.capMatch);
        const bestCapFleet = candidateFleet.find((c) => c.capMatch);
        const prefVehicleMatched = (pref?.vehicleTypes ?? []).find((vt) =>
          matchesBodyFilter(load.vehicleType, vt)
        );

        let fleetMatch: {
          matched: boolean;
          regNo?: string;
          category?: string;
          bodyFamily?: string;
          capacityMt?: number;
          utilizationPct?: number;
          summary: string;
        };
        let matchedVehicleRegNo: string | undefined;
        let payloadUtilizationPct: number | undefined;

        if (bestExactFleet) {
          const { v, vFamily, utilPct } = bestExactFleet;
          matchedVehicleRegNo = v.regNo;
          payloadUtilizationPct = utilPct;
          score += utilPct >= 70 ? 34 : 28;
          const statusNote = v.kyc === 'APPROVED' ? '' : ' (KYC pending)';
          fleetMatch = {
            matched: true,
            regNo: v.regNo,
            category: v.category,
            bodyFamily: bodyFamilyLabel(vFamily),
            capacityMt: v.capacityMt,
            utilizationPct: utilPct,
            summary: `${v.regNo}${statusNote} · ${bodyFamilyLabel(vFamily)} (${v.capacityMt} MT, ${utilPct}% payload fit)`,
          };
          reasons.push(`Fleet match: ${fleetMatch.summary}`);
        } else if (prefVehicleMatched) {
          score += 14;
          fleetMatch = {
            matched: true,
            category: prefVehicleMatched,
            bodyFamily: bodyFamilyLabel(loadFamily),
            summary: `Matches saved fleet preference (${prefVehicleMatched})`,
          };
          reasons.push(fleetMatch.summary);
        } else if (bestCapFleet) {
          const { v, vFamily, utilPct } = bestCapFleet;
          payloadUtilizationPct = utilPct;
          score += 8;
          fleetMatch = {
            matched: false,
            regNo: v.regNo,
            category: v.category,
            bodyFamily: bodyFamilyLabel(vFamily),
            capacityMt: v.capacityMt,
            utilizationPct: utilPct,
            summary: `${v.regNo} has ${v.capacityMt} MT capacity (load requires ${bodyFamilyLabel(loadFamily)})`,
          };
        } else {
          fleetMatch = {
            matched: false,
            bodyFamily: bodyFamilyLabel(loadFamily),
            summary: `Requires ${load.vehicleType} (${load.weightMt} MT min)`,
          };
        }

        // === PILLAR 2: HISTORICAL ROUTE PREFERENCES ===
        let corridorMatchType:
          | 'EXACT_PRIMARY'
          | 'RETURN_CORRIDOR'
          | 'HISTORY_EXACT'
          | 'PREFERENCE'
          | 'CITY_ONLY'
          | undefined;
        let routePreferenceMatch: {
          matched: boolean;
          source: 'SAVED_ROUTE' | 'PRIMARY_CORRIDOR' | 'GPS_HISTORY' | 'PAST_TRIPS' | 'PREF_CITY' | 'NONE';
          routeLabel?: string;
          isReturnCorridor?: boolean;
          summary: string;
        } = {
          matched: false,
          source: 'NONE',
          summary: 'Outside your saved route corridors',
        };

        // Evaluate all corridor signals for exact forward or return corridor match
        const forwardMatches: CorridorSignal[] = [];
        const returnMatches: CorridorSignal[] = [];
        for (const sig of corridorSignals) {
          if (citiesRoughlyMatch(sig.origin, load.originCity) && citiesRoughlyMatch(sig.dest, load.destCity)) {
            forwardMatches.push(sig);
          } else if (
            sig.allowReturn &&
            citiesRoughlyMatch(sig.origin, load.destCity) &&
            citiesRoughlyMatch(sig.dest, load.originCity)
          ) {
            returnMatches.push(sig);
          }
        }

        const sourcePriority: Record<CorridorSignal['source'], number> = {
          SAVED_ROUTE: 4,
          PRIMARY_CORRIDOR: 3,
          GPS_HISTORY: 2,
          PAST_TRIPS: 1,
        };

        if (forwardMatches.length > 0) {
          const topSig = [...forwardMatches].sort(
            (a, b) => sourcePriority[b.source] - sourcePriority[a.source] || b.weight - a.weight
          )[0];
          const routeLabel = `${topSig.origin} → ${topSig.dest}`;
          const pts =
            topSig.source === 'SAVED_ROUTE'
              ? 36
              : topSig.source === 'PRIMARY_CORRIDOR'
              ? 34
              : topSig.source === 'GPS_HISTORY'
              ? 30
              : 26;
          score += pts;
          corridorMatchType =
            topSig.source === 'GPS_HISTORY' || topSig.source === 'PAST_TRIPS'
              ? 'HISTORY_EXACT'
              : topSig.source === 'SAVED_ROUTE'
              ? 'PREFERENCE'
              : 'EXACT_PRIMARY';
          const sourceText =
            topSig.source === 'SAVED_ROUTE'
              ? `Saved frequent route: ${routeLabel}`
              : topSig.source === 'PRIMARY_CORRIDOR'
              ? `Primary route corridor: ${routeLabel}`
              : topSig.source === 'GPS_HISTORY'
              ? `GPS history corridor: ${routeLabel}`
              : `Past trip corridor: ${routeLabel}`;
          routePreferenceMatch = {
            matched: true,
            source: topSig.source,
            routeLabel,
            isReturnCorridor: false,
            summary: sourceText,
          };
          reasons.push(sourceText);
        } else if (returnMatches.length > 0) {
          const topSig = [...returnMatches].sort(
            (a, b) => sourcePriority[b.source] - sourcePriority[a.source] || b.weight - a.weight
          )[0];
          const routeLabel = `${topSig.origin} → ${topSig.dest}`;
          const pts =
            topSig.source === 'SAVED_ROUTE' || topSig.source === 'PRIMARY_CORRIDOR' ? 26 : 22;
          score += pts;
          corridorMatchType = 'RETURN_CORRIDOR';
          const sourceText = `Return backhaul for ${routeLabel}`;
          routePreferenceMatch = {
            matched: true,
            source: topSig.source,
            routeLabel,
            isReturnCorridor: true,
            summary: sourceText,
          };
          reasons.push(sourceText);
        } else if (pref) {
          const matchesPrefOrigin = pref.originCities.some((c) => citiesRoughlyMatch(c, load.originCity));
          const matchesPrefDest = pref.destCities.some((c) => citiesRoughlyMatch(c, load.destCity));
          if (matchesPrefOrigin || matchesPrefDest) {
            score += 14;
            corridorMatchType = 'CITY_ONLY';
            const summary = matchesPrefOrigin
              ? `Matches preferred pickup city (${load.originCity})`
              : `Matches preferred drop city (${load.destCity})`;
            routePreferenceMatch = {
              matched: true,
              source: 'PREF_CITY',
              routeLabel: `${load.originCity} → ${load.destCity}`,
              summary,
            };
            reasons.push(summary);
          } else if (recentCities.has(originLower) || recentCities.has(destLower)) {
            score += 10;
            corridorMatchType = 'CITY_ONLY';
            const summary = recentCities.has(originLower)
              ? `Past dispatch activity in ${load.originCity}`
              : `Past dispatch activity in ${load.destCity}`;
            routePreferenceMatch = {
              matched: true,
              source: 'PAST_TRIPS',
              routeLabel: `${load.originCity} → ${load.destCity}`,
              summary,
            };
            reasons.push(summary);
          }
        }

        // Backward-compatibility check for primary corridor if not already tagged
        if (!corridorMatchType && primaryOriginLower && primaryDestLower) {
          if (originLower === primaryOriginLower && destLower === primaryDestLower) {
            corridorMatchType = 'EXACT_PRIMARY';
          }
        }

        // === PILLAR 3: CURRENT VEHICLE LOCATION (LIVE GPS / AVAILABLE HUB) ===
        interface VehicleProximity {
          v: Vehicle;
          distKm: number;
          locationText: string;
        }
        const proximities: VehicleProximity[] = [];
        for (const v of fleetPool) {
          const vLat =
            typeof v.currentLat === 'number'
              ? v.currentLat
              : v.availableCity
              ? resolveHubCoords(v.availableCity)?.[0]
              : undefined;
          const vLng =
            typeof v.currentLng === 'number'
              ? v.currentLng
              : v.availableCity
              ? resolveHubCoords(v.availableCity)?.[1]
              : undefined;
          let distKm: number | undefined;
          if (loadOriginCoords && typeof vLat === 'number' && typeof vLng === 'number') {
            distKm = Math.round(haversineKm(loadOriginCoords[0], loadOriginCoords[1], vLat, vLng) * 10) / 10;
          } else if (v.availableCity && citiesRoughlyMatch(v.availableCity, load.originCity)) {
            distKm = 5;
          }
          if (typeof distKm === 'number') {
            const locText =
              v.currentLocationLabel ||
              (v.availableCity ? `${v.availableCity} Hub` : 'GPS tracked');
            proximities.push({ v, distKm, locationText: locText });
          }
        }

        proximities.sort((a, b) => {
          // Prefer available + body-compatible vehicles if similarly close
          const aClose = a.distKm <= 150 ? 0 : 1;
          const bClose = b.distKm <= 150 ? 0 : 1;
          if (aClose !== bClose) return aClose - bClose;
          return a.distKm - b.distKm;
        });

        const closestTruck = proximities[0];
        let locationMatch: {
          matched: boolean;
          vehicleRegNo?: string;
          currentLocationLabel?: string;
          availableCity?: string;
          distanceKm?: number;
          gpsUpdatedAt?: string;
          summary: string;
        };

        if (closestTruck) {
          const dKm = closestTruck.distKm;
          const v = closestTruck.v;
          if (dKm <= 25) {
            score += 30;
          } else if (dKm <= 75) {
            score += 22;
          } else if (dKm <= 150) {
            score += 14;
          } else if (dKm <= 300) {
            score += 6;
          }
          const nearEnough = dKm <= 150;
          const summary = `${v.regNo} at ${closestTruck.locationText} (${dKm} km from ${load.originCity})`;
          locationMatch = {
            matched: nearEnough,
            vehicleRegNo: v.regNo,
            currentLocationLabel: closestTruck.locationText,
            availableCity: v.availableCity,
            distanceKm: dKm,
            gpsUpdatedAt: v.gpsUpdatedAt,
            summary,
          };
          if (nearEnough) {
            matchedVehicleRegNo = matchedVehicleRegNo ?? v.regNo;
            reasons.push(summary);
          }
        } else {
          locationMatch = {
            matched: false,
            summary: 'No vehicle GPS coordinates posted yet',
          };
        }

        const signalCount = [
          fleetMatch.matched,
          routePreferenceMatch.matched,
          locationMatch.matched,
        ].filter(Boolean).length;

        if (signalCount === 3) score += 10;
        else if (signalCount === 2) score += 5;

        const reqFamily = inferTruckBodyFamily(load.vehicleType);
        return {
          load: {
            ...load,
            consignorRating: consignor?.rating ?? 4.8,
            bidCount: state.bids.filter((b) => b.loadId === load.id).length,
            myLatestBid,
          },
          matchScore: Math.min(99, Math.max(20, score)),
          matchReasons: reasons.length > 0 ? reasons : ['Active corridor freight opportunity'],
          matchedVehicleRegNo,
          corridorMatchType,
          predictedPrimaryRoute,
          recommendedBodySummary: `${bodyFamilyLabel(reqFamily)} · ${load.weightMt} MT min`,
          recommendedTrucks: recommendTrucksForLoad(
            state,
            load,
            req.auth!.companyId,
            req.auth!.role,
            4
          ),
          payloadUtilizationPct,
          signalCount,
          fleetMatch,
          routePreferenceMatch,
          locationMatch,
        };
      })
      .sort((a, b) => {
        if ((b.signalCount ?? 0) !== (a.signalCount ?? 0)) {
          return (b.signalCount ?? 0) - (a.signalCount ?? 0);
        }
        if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
        const aUnbid = a.load.myLatestBid ? 0 : 1;
        const bUnbid = b.load.myLatestBid ? 0 : 1;
        if (bUnbid !== aUnbid) return bUnbid - aUnbid;
        return b.load.budgetPaise - a.load.budgetPaise;
      })
      .slice(0, 6);

    res.json(suggestions);
  });

  // MARKET HEAT MAP: ACTIVE CONSIGNOR SEARCH INTENT + OPEN LOADS VS IDLE/ENGAGED TRUCK SUPPLY
  app.get('/api/transporter/market-heatmap', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();

    type RegionId = 'WEST' | 'SOUTH' | 'NORTH' | 'EAST' | 'CENTRAL';
    const REGIONS: Array<{ id: RegionId; name: string; nameHi: string; hubsLabel: string }> = [
      { id: 'WEST', name: 'West India', nameHi: 'पश्चिम भारत', hubsLabel: 'Mumbai, Pune, Ahmedabad, Surat' },
      { id: 'SOUTH', name: 'South India', nameHi: 'दक्षिण भारत', hubsLabel: 'Bengaluru, Chennai, Hyderabad' },
      { id: 'NORTH', name: 'North India', nameHi: 'उत्तर भारत', hubsLabel: 'Delhi NCR, Jaipur, Ludhiana' },
      { id: 'EAST', name: 'East India', nameHi: 'पूर्व भारत', hubsLabel: 'Kolkata, Jamshedpur, Durgapur' },
      { id: 'CENTRAL', name: 'Central India', nameHi: 'मध्य भारत', hubsLabel: 'Nagpur, Indore, Raipur' },
    ];

    const classifyRegion = (cityRaw: string): RegionId => {
      const c = cityRaw.toLowerCase().trim();
      if (
        ['mumbai', 'navi mumbai', 'pune', 'thane', 'bhiwandi', 'nashik', 'aurangabad', 'kolhapur', 'solapur', 'satara', 'sangli', 'ahmednagar', 'jalgaon', 'ratnagiri', 'ahmedabad', 'surat', 'vadodara', 'bharuch', 'ankleshwar', 'vapi', 'hazira', 'rajkot', 'jamnagar', 'morbi', 'bhavnagar', 'mundra', 'kandla', 'mehsana', 'sanand', 'goa'].some((k) =>
          c.includes(k)
        )
      ) {
        return 'WEST';
      }
      if (
        ['bengaluru', 'bangalore', 'chennai', 'hyderabad', 'coimbatore', 'kochi', 'visakhapatnam', 'hosur', 'mysuru', 'madurai', 'vijayawada', 'salem', 'tiruchirappalli', 'mangaluru'].some((k) =>
          c.includes(k)
        )
      ) {
        return 'SOUTH';
      }
      if (
        ['delhi', 'ncr', 'gurugram', 'gurgaon', 'noida', 'faridabad', 'ghaziabad', 'manesar', 'bhiwadi', 'neemrana', 'panipat', 'sonipat', 'ambala', 'hisar', 'rohtak', 'jaipur', 'ludhiana', 'chandigarh', 'jalandhar', 'amritsar', 'kanpur', 'lucknow', 'agra', 'baddi', 'haridwar', 'rudrapur'].some((k) =>
          c.includes(k)
        )
      ) {
        return 'NORTH';
      }
      if (
        ['kolkata', 'jamshedpur', 'dankuni', 'haldia', 'durgapur', 'asansol', 'bhubaneswar', 'rourkela', 'cuttack', 'ranchi', 'patna', 'guwahati', 'siliguri', 'dhanbad'].some((k) =>
          c.includes(k)
        )
      ) {
        return 'EAST';
      }
      if (['nagpur', 'indore', 'bhopal', 'raipur', 'bhilai', 'jabalpur', 'gwalior', 'pithampur', 'korba'].some((k) => c.includes(k))) {
        return 'CENTRAL';
      }
      const coords = resolveHubCoords(cityRaw);
      if (coords) {
        const [lat, lng] = coords;
        if (lat < 16.5) return 'SOUTH';
        if (lat >= 25.5 && lng < 81) return 'NORTH';
        if (lng >= 83) return 'EAST';
        if (lng >= 76.5 && lat >= 19.5 && lat < 25.5) return 'CENTRAL';
      }
      return 'WEST';
    };

    const engagedMap = getEngagedVehicleMap(state);
    const openLoads = state.loads.filter((l) => l.status === 'OPEN' || l.status === 'NEGOTIATING');
    const activeVehicles = state.vehicles.filter((v) => v.kyc === 'APPROVED' || v.kyc === 'IN_REVIEW');
    const fourteenDaysAgo = Date.now() - 14 * 86400000;
    const recentIntents = (state.searchIntents ?? []).filter(
      (s) => new Date(s.createdAt).getTime() >= fourteenDaysAgo
    );

    const transporterCompanies = state.companies.filter(
      (c) =>
        state.users.some((u) => u.companyId === c.id && u.role === 'TRANSPORTER') ||
        state.vehicles.some((v) => v.ownerId === c.id)
    );

    const cityBuckets = new Map<
      string,
      {
        city: string;
        regionId: RegionId;
        lat: number;
        lng: number;
        availableLoads: number;
        totalLoads: number;
        availableTonnageMt: number;
        budgetSumPaise: number;
        transporterIds: Set<string>;
        activeTrucks: number;
        readyTrucks: number;
        idleTrucks: number;
        engagedTrucks: number;
        searchIntentCount: number;
        searchIntentTonnageMt: number;
        destCounts: Map<string, number>;
      }
    >();

    const ensureCity = (cityName: string, regionId?: RegionId) => {
      const clean = cityName.trim() || 'Mumbai';
      const key = clean.toLowerCase();
      let existing = cityBuckets.get(key);
      if (!existing) {
        const coords = resolveHubCoords(clean) ?? [19.076, 72.8777];
        existing = {
          city: clean,
          regionId: regionId ?? classifyRegion(clean),
          lat: coords[0],
          lng: coords[1],
          availableLoads: 0,
          totalLoads: 0,
          availableTonnageMt: 0,
          budgetSumPaise: 0,
          transporterIds: new Set<string>(),
          activeTrucks: 0,
          readyTrucks: 0,
          idleTrucks: 0,
          engagedTrucks: 0,
          searchIntentCount: 0,
          searchIntentTonnageMt: 0,
          destCounts: new Map<string, number>(),
        };
        cityBuckets.set(key, existing);
      }
      return existing;
    };

    const baselineCities: Array<[string, RegionId]> = [
      ['Mumbai', 'WEST'],
      ['Pune', 'WEST'],
      ['Ahmedabad', 'WEST'],
      ['Surat', 'WEST'],
      ['Bengaluru', 'SOUTH'],
      ['Chennai', 'SOUTH'],
      ['Hyderabad', 'SOUTH'],
      ['Delhi', 'NORTH'],
      ['Jaipur', 'NORTH'],
      ['Kolkata', 'EAST'],
      ['Jamshedpur', 'EAST'],
      ['Durgapur', 'EAST'],
      ['Nagpur', 'CENTRAL'],
      ['Indore', 'CENTRAL'],
    ];
    for (const [city, reg] of baselineCities) {
      ensureCity(city, reg);
    }

    for (const load of state.loads) {
      const bucket = ensureCity(load.originCity);
      bucket.totalLoads += 1;
      if (load.status === 'OPEN' || load.status === 'NEGOTIATING') {
        bucket.availableLoads += 1;
        bucket.availableTonnageMt += load.weightMt;
        bucket.budgetSumPaise += load.budgetPaise;
        if (load.destCity) {
          bucket.destCounts.set(load.destCity, (bucket.destCounts.get(load.destCity) || 0) + 2);
        }
      }
    }

    for (const si of recentIntents) {
      const bucket = ensureCity(si.originCity);
      bucket.searchIntentCount += 1;
      bucket.searchIntentTonnageMt += si.minCapacityMt ?? 16;
      if (si.destCity) {
        bucket.destCounts.set(si.destCity, (bucket.destCounts.get(si.destCity) || 0) + 1);
      }
    }

    for (const veh of activeVehicles) {
      const city = veh.availableCity || state.companies.find((c) => c.id === veh.ownerId)?.city || 'Mumbai';
      const bucket = ensureCity(city);
      bucket.activeTrucks += 1;
      const isEngaged = engagedMap.has(veh.id);
      if (isEngaged) {
        bucket.engagedTrucks += 1;
      } else if (veh.kyc === 'APPROVED' && veh.isAvailable !== false) {
        bucket.readyTrucks += 1;
        bucket.idleTrucks += 1;
      }
      bucket.transporterIds.add(veh.ownerId);
    }

    for (const comp of transporterCompanies) {
      if (comp.city) {
        const bucket = ensureCity(comp.city);
        bucket.transporterIds.add(comp.id);
      }
    }

    const computeSignal = (
      loadsCount: number,
      intentCount: number,
      idleCount: number,
      trucksCount: number,
      transportersCount: number
    ): 'HIGH_DEMAND' | 'BALANCED' | 'SURPLUS_FLEET' => {
      const demandUnits = loadsCount + intentCount * 0.6;
      const supplyDenom = Math.max(1, idleCount || trucksCount);
      if (demandUnits > 0 && (supplyDenom <= 2 || demandUnits / supplyDenom >= 0.45 || loadsCount >= transportersCount)) {
        return 'HIGH_DEMAND';
      }
      if (demandUnits > 0 || trucksCount === 0) {
        return 'BALANCED';
      }
      return 'SURPLUS_FLEET';
    };

    const regions = REGIONS.map((reg) => {
      const regLoads = openLoads.filter((l) => classifyRegion(l.originCity) === reg.id);
      const regAllLoads = state.loads.filter((l) => classifyRegion(l.originCity) === reg.id);
      const regIntents = recentIntents.filter((s) => classifyRegion(s.originCity) === reg.id);
      const regVehicles = activeVehicles.filter(
        (v) =>
          classifyRegion(
            v.availableCity || state.companies.find((c) => c.id === v.ownerId)?.city || 'Mumbai'
          ) === reg.id
      );
      const regTransporters = new Set<string>(regVehicles.map((v) => v.ownerId));
      for (const comp of transporterCompanies) {
        if (comp.city && classifyRegion(comp.city) === reg.id) {
          regTransporters.add(comp.id);
        }
      }

      const availableLoads = regLoads.length;
      const searchIntentCount = regIntents.length;
      const activeTransporters = regTransporters.size;
      const activeTrucks = regVehicles.length;
      const engagedTrucks = regVehicles.filter((v) => engagedMap.has(v.id)).length;
      const idleTrucks = regVehicles.filter(
        (v) => v.kyc === 'APPROVED' && v.isAvailable !== false && !engagedMap.has(v.id)
      ).length;
      const readyTrucks = idleTrucks;
      const availableTonnageMt = Number(regLoads.reduce((s, l) => s + l.weightMt, 0).toFixed(1));
      const avgBudgetPaise =
        availableLoads > 0
          ? Math.round(regLoads.reduce((s, l) => s + l.budgetPaise, 0) / availableLoads)
          : regAllLoads.length > 0
          ? Math.round(regAllLoads.reduce((s, l) => s + l.budgetPaise, 0) / regAllLoads.length)
          : 0;
      const loadToTruckRatio = Number(
        ((availableLoads + searchIntentCount * 0.5) / Math.max(1, idleTrucks || activeTrucks)).toFixed(2)
      );
      const signal = computeSignal(
        availableLoads,
        searchIntentCount,
        idleTrucks,
        activeTrucks,
        activeTransporters
      );

      const demandIntensity =
        availableLoads === 0 && searchIntentCount === 0
          ? 8
          : Math.min(
              100,
              Math.round(22 + availableLoads * 20 + searchIntentCount * 10 + Math.min(25, availableTonnageMt * 0.4))
            );

      const supplyIntensity =
        activeTrucks === 0 && activeTransporters === 0
          ? 8
          : Math.min(100, Math.round(14 + activeTransporters * 12 + idleTrucks * 6 + engagedTrucks * 3));

      const topCorridors = Array.from(
        new Set(regLoads.map((l) => `${l.originCity} → ${l.destCity}`))
      ).slice(0, 3);

      return {
        id: reg.id,
        name: reg.name,
        nameHi: reg.nameHi,
        hubsLabel: reg.hubsLabel,
        availableLoads,
        totalLoads: regAllLoads.length,
        availableTonnageMt,
        activeTransporters,
        activeTrucks,
        readyTrucks,
        idleTrucks,
        engagedTrucks,
        searchIntentCount,
        avgBudgetPaise,
        loadToTruckRatio,
        demandIntensity,
        supplyIntensity,
        signal,
        topCorridors,
      };
    });

    const cities = Array.from(cityBuckets.values())
      .map((b) => {
        const signal = computeSignal(
          b.availableLoads,
          b.searchIntentCount,
          b.idleTrucks,
          b.activeTrucks,
          b.transporterIds.size
        );
        const demandIntensity =
          b.availableLoads === 0 && b.searchIntentCount === 0
            ? 8
            : Math.min(
                100,
                Math.round(
                  20 +
                    b.availableLoads * 24 +
                    b.searchIntentCount * 15 +
                    Math.min(20, b.availableTonnageMt * 0.4)
                )
              );
        const supplyIntensity =
          b.activeTrucks === 0
            ? 6
            : Math.min(100, Math.round(14 + b.idleTrucks * 14 + b.engagedTrucks * 5));
        const loadToTruckRatio = Number(
          ((b.availableLoads + b.searchIntentCount * 0.5) / Math.max(1, b.idleTrucks || b.activeTrucks)).toFixed(2)
        );
        const topRequestedDests = [...b.destCounts.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([d]) => d);
        const positioningAdvice =
          signal === 'HIGH_DEMAND'
            ? `Stage idle units near ${b.city}: ${b.availableLoads} open load(s) & ${b.searchIntentCount} active consignor truck search(es) vs ${b.idleTrucks} idle truck(s).`
            : signal === 'BALANCED'
            ? `Steady two-way liquidity in ${b.city} (${b.searchIntentCount} consignor searches, ${b.idleTrucks} idle truck(s)).`
            : `Surplus idle trucks in ${b.city} (${b.idleTrucks} waiting). Reposition to a nearby High Demand corridor.`;

        return {
          city: b.city,
          regionId: b.regionId,
          lat: b.lat,
          lng: b.lng,
          availableLoads: b.availableLoads,
          totalLoads: b.totalLoads,
          availableTonnageMt: Number(b.availableTonnageMt.toFixed(1)),
          activeTransporters: b.transporterIds.size,
          activeTrucks: b.activeTrucks,
          readyTrucks: b.readyTrucks,
          idleTrucks: b.idleTrucks,
          engagedTrucks: b.engagedTrucks,
          searchIntentCount: b.searchIntentCount,
          searchIntentTonnageMt: Number(b.searchIntentTonnageMt.toFixed(1)),
          demandIntensity,
          supplyIntensity,
          loadToTruckRatio,
          avgBudgetPaise: b.availableLoads > 0 ? Math.round(b.budgetSumPaise / b.availableLoads) : 0,
          signal,
          topRequestedDests,
          positioningAdvice,
        };
      })
      .sort((a, b) => {
        if (b.demandIntensity !== a.demandIntensity) return b.demandIntensity - a.demandIntensity;
        return b.availableLoads - a.availableLoads;
      });

    // Strategic Idle Fleet Repositioning Tips for the authenticated transporter
    const myIdleFleet = state.vehicles
      .filter(
        (v) =>
          (req.auth!.role === 'ADMIN' || v.ownerId === req.auth!.companyId) &&
          v.kyc === 'APPROVED' &&
          v.isAvailable !== false &&
          !engagedMap.has(v.id)
      )
      .slice(0, 6);

    const highDemandHubs = cities.filter((c) => c.signal === 'HIGH_DEMAND' || c.searchIntentCount > 0);
    const transporterIdleFleet = myIdleFleet.map((v) => {
      const currentCity = v.availableCity || 'Mumbai';
      const vCoords =
        typeof v.currentLat === 'number' && typeof v.currentLng === 'number'
          ? ([v.currentLat, v.currentLng] as [number, number])
          : resolveHubCoords(currentCity) ?? ([19.076, 72.8777] as [number, number]);

      let bestHub = highDemandHubs[0] || cities[0];
      let bestScore = -999;
      for (const hub of highDemandHubs) {
        const dist = haversineKm(vCoords[0], vCoords[1], hub.lat, hub.lng);
        const score = hub.demandIntensity - dist * 0.08 - hub.idleTrucks * 3;
        if (score > bestScore) {
          bestScore = score;
          bestHub = hub;
        }
      }
      const distKm = bestHub
        ? Math.round(haversineKm(vCoords[0], vCoords[1], bestHub.lat, bestHub.lng))
        : 0;
      const sameCity = bestHub && bestHub.city.toLowerCase() === currentCity.toLowerCase();
      return {
        id: v.id,
        regNo: v.regNo,
        category: v.category,
        capacityMt: v.capacityMt,
        currentCity,
        preferredDest: v.preferredDest,
        currentLat: vCoords[0],
        currentLng: vCoords[1],
        recommendedHub: bestHub?.city || currentCity,
        recommendedReason: sameCity
          ? `Hold at ${bestHub.city}: ${bestHub.availableLoads} load(s) & ${bestHub.searchIntentCount} consignor search(es) active`
          : `Reposition ${distKm} km → ${bestHub.city} (${bestHub.demandIntensity}% demand, ${bestHub.searchIntentCount} searches, ${bestHub.idleTrucks} idle trucks)`,
        estimatedRatePaise: bestHub?.avgBudgetPaise || v.indicativeRatePaise,
      };
    });

    const totalIdle = activeVehicles.filter(
      (v) => v.kyc === 'APPROVED' && v.isAvailable !== false && !engagedMap.has(v.id)
    ).length;
    const totalEngaged = activeVehicles.filter((v) => engagedMap.has(v.id)).length;

    res.json({
      generatedAt: new Date().toISOString(),
      totals: {
        availableLoads: openLoads.length,
        availableTonnageMt: Number(openLoads.reduce((s, l) => s + l.weightMt, 0).toFixed(1)),
        activeTransporters: transporterCompanies.length,
        activeTrucks: activeVehicles.length,
        idleTrucks: totalIdle,
        engagedTrucks: totalEngaged,
        searchIntentCount: recentIntents.length,
      },
      regions,
      cities,
      transporterIdleFleet,
    });
  });

  // TRANSPORTER ROUTE PREFERENCES & SAVED FREQUENT ROUTE ALERTS
  app.get('/api/transporter/route-preferences', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const comp = state.companies.find((c) => c.id === req.auth!.companyId);
    const existing = state.routePreferences.find((p) => p.companyId === req.auth!.companyId);
    const defaultOrigin = comp?.primaryOriginCity || comp?.city || 'Mumbai';
    const defaultDest = comp?.primaryDestCity || 'Pune';
    if (existing) {
      const resolvedOrigin =
        existing.primaryOriginCity || comp?.primaryOriginCity || existing.originCities[0] || defaultOrigin;
      const resolvedDest =
        existing.primaryDestCity || comp?.primaryDestCity || existing.destCities[0] || defaultDest;
      const savedRoutes = Array.isArray(existing.savedRoutes)
        ? existing.savedRoutes
        : resolvedOrigin && resolvedDest
        ? [
            {
              id: `sroute-${existing.companyId}-primary`,
              originCity: resolvedOrigin,
              destCity: resolvedDest,
              alertsEnabled: true,
              pushEnabled: Boolean(existing.browserPushEnabled),
              includeReturnRoute: true,
              vehicleTypes: [],
              createdAt: existing.updatedAt || new Date().toISOString(),
            },
          ]
        : [];
      res.json({
        ...existing,
        primaryOriginCity: resolvedOrigin,
        primaryDestCity: resolvedDest,
        inAppAlertsEnabled: existing.inAppAlertsEnabled ?? true,
        fleetAvailabilityAlertsEnabled: existing.fleetAvailabilityAlertsEnabled ?? true,
        fleetAvailabilityPushEnabled: existing.fleetAvailabilityPushEnabled ?? true,
        savedRoutes,
      });
      return;
    }

    res.json({
      companyId: req.auth!.companyId,
      primaryOriginCity: defaultOrigin,
      primaryDestCity: defaultDest,
      originCities: [defaultOrigin],
      destCities: [defaultDest],
      vehicleTypes: ['32ft Multi-Axle Open'],
      browserPushEnabled: false,
      inAppAlertsEnabled: true,
      fleetAvailabilityAlertsEnabled: true,
      fleetAvailabilityPushEnabled: true,
      savedRoutes: [
        {
          id: `sroute-${req.auth!.companyId}-primary`,
          originCity: defaultOrigin,
          destCity: defaultDest,
          alertsEnabled: true,
          pushEnabled: false,
          includeReturnRoute: true,
          vehicleTypes: [],
          createdAt: new Date().toISOString(),
        },
      ],
      updatedAt: new Date().toISOString(),
    });
  });

  app.put('/api/transporter/route-preferences', requireAuth, requireRole('TRANSPORTER'), (req: AuthedRequest, res: Response) => {
    const primaryOriginCity = String(req.body?.primaryOriginCity || '').trim();
    const primaryDestCity = String(req.body?.primaryDestCity || '').trim();
    const rawOriginCities = Array.isArray(req.body?.originCities)
      ? req.body.originCities.map((c: unknown) => String(c).trim()).filter(Boolean)
      : [];
    const rawDestCities = Array.isArray(req.body?.destCities)
      ? req.body.destCities.map((c: unknown) => String(c).trim()).filter(Boolean)
      : [];
    const originCities = Array.from(
      new Set([...(primaryOriginCity ? [primaryOriginCity] : []), ...rawOriginCities])
    ).slice(0, 12);
    const destCities = Array.from(
      new Set([...(primaryDestCity ? [primaryDestCity] : []), ...rawDestCities])
    ).slice(0, 12);
    const vehicleTypes = Array.isArray(req.body?.vehicleTypes)
      ? req.body.vehicleTypes.map((c: unknown) => String(c).trim()).filter(Boolean).slice(0, 12)
      : [];
    const browserPushEnabled = Boolean(req.body?.browserPushEnabled);
    const inAppAlertsEnabled =
      req.body?.inAppAlertsEnabled === undefined ? true : Boolean(req.body.inAppAlertsEnabled);
    const fleetAvailabilityAlertsEnabled =
      req.body?.fleetAvailabilityAlertsEnabled === undefined
        ? undefined
        : Boolean(req.body.fleetAvailabilityAlertsEnabled);
    const fleetAvailabilityPushEnabled =
      req.body?.fleetAvailabilityPushEnabled === undefined
        ? undefined
        : Boolean(req.body.fleetAvailabilityPushEnabled);

    const updated = db.transaction((state) => {
      const comp = state.companies.find((c) => c.id === req.auth!.companyId);
      const existing = ensureRoutePrefForCompany(state, req.auth!.companyId);
      const resolvedPrimaryOrigin = primaryOriginCity || comp?.primaryOriginCity || originCities[0];
      const resolvedPrimaryDest = primaryDestCity || comp?.primaryDestCity || destCities[0];
      if (comp) {
        if (resolvedPrimaryOrigin) {
          comp.primaryOriginCity = resolvedPrimaryOrigin;
          comp.city = resolvedPrimaryOrigin;
        }
        if (resolvedPrimaryDest) {
          comp.primaryDestCity = resolvedPrimaryDest;
        }
      }

      const incomingSavedRoutes = Array.isArray(req.body?.savedRoutes)
        ? (req.body.savedRoutes as SavedFrequentRoute[])
            .filter((r) => r && String(r.originCity || '').trim() && String(r.destCity || '').trim())
            .slice(0, 25)
            .map((r) => ({
              id: String(r.id || `sroute-${crypto.randomUUID().slice(0, 8)}`),
              originCity: String(r.originCity).trim(),
              destCity: String(r.destCity).trim(),
              label: r.label ? String(r.label).trim() : undefined,
              alertsEnabled: r.alertsEnabled !== false,
              pushEnabled: Boolean(r.pushEnabled),
              includeReturnRoute: Boolean(r.includeReturnRoute),
              vehicleTypes: Array.isArray(r.vehicleTypes)
                ? r.vehicleTypes.map((v) => String(v).trim()).filter(Boolean)
                : [],
              minWeightMt:
                typeof r.minWeightMt === 'number' && Number.isFinite(r.minWeightMt) && r.minWeightMt > 0
                  ? r.minWeightMt
                  : undefined,
              createdAt: String(r.createdAt || new Date().toISOString()),
            }))
        : existing.savedRoutes ?? [];

      const next: RoutePreference = {
        companyId: req.auth!.companyId,
        primaryOriginCity: resolvedPrimaryOrigin,
        primaryDestCity: resolvedPrimaryDest,
        originCities,
        destCities,
        vehicleTypes,
        browserPushEnabled,
        inAppAlertsEnabled,
        fleetAvailabilityAlertsEnabled:
          fleetAvailabilityAlertsEnabled ?? existing.fleetAvailabilityAlertsEnabled ?? true,
        fleetAvailabilityPushEnabled:
          fleetAvailabilityPushEnabled ?? existing.fleetAvailabilityPushEnabled ?? true,
        savedRoutes: incomingSavedRoutes,
        updatedAt: new Date().toISOString(),
      };
      const idx = state.routePreferences.findIndex((p) => p.companyId === req.auth!.companyId);
      if (idx >= 0) {
        state.routePreferences[idx] = next;
      } else {
        state.routePreferences.push(next);
      }
      return next;
    });

    res.json(updated);
  });

  app.post('/api/transporter/saved-routes', requireAuth, requireRole('TRANSPORTER'), (req: AuthedRequest, res: Response) => {
    const originCity = String(req.body?.originCity || '').trim();
    const destCity = String(req.body?.destCity || '').trim();
    const label = String(req.body?.label || '').trim() || undefined;
    const alertsEnabled = req.body?.alertsEnabled === undefined ? true : Boolean(req.body.alertsEnabled);
    const pushEnabled = req.body?.pushEnabled === undefined ? true : Boolean(req.body.pushEnabled);
    const includeReturnRoute = Boolean(req.body?.includeReturnRoute);
    const vehicleTypes = Array.isArray(req.body?.vehicleTypes)
      ? req.body.vehicleTypes.map((v: unknown) => String(v).trim()).filter((v: string) => v && v !== 'all')
      : [];
    const rawMinWeight = Number(req.body?.minWeightMt || 0);
    const minWeightMt = Number.isFinite(rawMinWeight) && rawMinWeight > 0 ? rawMinWeight : undefined;

    if (!originCity || !destCity) {
      res.status(400).json({ message: 'Both source and destination cities are required to save a frequent route alert.' });
      return;
    }
    if (originCity.toLowerCase() === destCity.toLowerCase()) {
      res.status(400).json({ message: 'Source and destination cities must be different.' });
      return;
    }

    const out = db.transaction((state) => {
      const pref = ensureRoutePrefForCompany(state, req.auth!.companyId);
      const list = pref.savedRoutes ?? [];
      const existingIdx = list.findIndex(
        (r) =>
          citiesMatchForAlert(r.originCity, originCity) &&
          citiesMatchForAlert(r.destCity, destCity)
      );

      let savedRoute: SavedFrequentRoute;
      if (existingIdx >= 0) {
        savedRoute = {
          ...list[existingIdx],
          originCity,
          destCity,
          label: label ?? list[existingIdx].label,
          alertsEnabled,
          pushEnabled,
          includeReturnRoute,
          vehicleTypes,
          minWeightMt,
        };
        list[existingIdx] = savedRoute;
      } else {
        savedRoute = {
          id: `sroute-${crypto.randomUUID().slice(0, 8)}`,
          originCity,
          destCity,
          label,
          alertsEnabled,
          pushEnabled,
          includeReturnRoute,
          vehicleTypes,
          minWeightMt,
          createdAt: new Date().toISOString(),
        };
        list.unshift(savedRoute);
        if (list.length > 25) list.length = 25;
      }

      pref.savedRoutes = list;
      if (!pref.originCities.some((c) => c.toLowerCase() === originCity.toLowerCase())) {
        pref.originCities = [originCity, ...pref.originCities].slice(0, 12);
      }
      if (!pref.destCities.some((c) => c.toLowerCase() === destCity.toLowerCase())) {
        pref.destCities = [destCity, ...pref.destCities].slice(0, 12);
      }
      if (pushEnabled) {
        pref.browserPushEnabled = true;
      }
      pref.updatedAt = new Date().toISOString();
      return { pref, route: savedRoute };
    });

    res.status(201).json(out);
  });

  app.patch('/api/transporter/saved-routes/:routeId', requireAuth, requireRole('TRANSPORTER'), (req: AuthedRequest, res: Response) => {
    const { routeId } = req.params;
    const out = db.transaction((state) => {
      const pref = ensureRoutePrefForCompany(state, req.auth!.companyId);
      const list = pref.savedRoutes ?? [];
      const idx = list.findIndex((r) => r.id === routeId);
      if (idx < 0) return { status: 404, message: 'Saved route not found.' };

      const cur = list[idx];
      const next: SavedFrequentRoute = {
        ...cur,
        alertsEnabled:
          req.body?.alertsEnabled !== undefined ? Boolean(req.body.alertsEnabled) : cur.alertsEnabled,
        pushEnabled:
          req.body?.pushEnabled !== undefined ? Boolean(req.body.pushEnabled) : cur.pushEnabled,
        includeReturnRoute:
          req.body?.includeReturnRoute !== undefined
            ? Boolean(req.body.includeReturnRoute)
            : cur.includeReturnRoute,
        label: req.body?.label !== undefined ? String(req.body.label).trim() || undefined : cur.label,
        vehicleTypes: Array.isArray(req.body?.vehicleTypes)
          ? req.body.vehicleTypes.map((v: unknown) => String(v).trim()).filter((v: string) => v && v !== 'all')
          : cur.vehicleTypes,
        minWeightMt:
          req.body?.minWeightMt !== undefined
            ? Number(req.body.minWeightMt) > 0
              ? Number(req.body.minWeightMt)
              : undefined
            : cur.minWeightMt,
      };
      list[idx] = next;
      pref.savedRoutes = list;
      if (next.pushEnabled) {
        pref.browserPushEnabled = true;
      }
      pref.updatedAt = new Date().toISOString();
      return { status: 200, pref, route: next };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    res.json({ pref: out.pref, route: out.route });
  });

  app.delete('/api/transporter/saved-routes/:routeId', requireAuth, requireRole('TRANSPORTER'), (req: AuthedRequest, res: Response) => {
    const { routeId } = req.params;
    const out = db.transaction((state) => {
      const pref = ensureRoutePrefForCompany(state, req.auth!.companyId);
      const list = pref.savedRoutes ?? [];
      const nextList = list.filter((r) => r.id !== routeId);
      if (nextList.length === list.length) {
        return { status: 404, message: 'Saved route not found.' };
      }
      pref.savedRoutes = nextList;
      pref.updatedAt = new Date().toISOString();
      return { status: 200, pref };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    res.json(out.pref);
  });

  app.post('/api/transporter/route-alerts/test', requireAuth, requireRole('TRANSPORTER'), (req: AuthedRequest, res: Response) => {
    const routeId = String(req.body?.routeId || '').trim();
    const out = db.transaction((state) => {
      const pref = ensureRoutePrefForCompany(state, req.auth!.companyId);
      const savedList = pref.savedRoutes ?? [];
      const targetRoute =
        (routeId ? savedList.find((r) => r.id === routeId) : undefined) ||
        savedList.find((r) => r.alertsEnabled) ||
        savedList[0];

      const originCity = targetRoute?.originCity || pref.primaryOriginCity || 'Mumbai';
      const destCity = targetRoute?.destCity || pref.primaryDestCity || 'Pune';
      const matchedOpenLoad = state.loads.find(
        (l) =>
          l.status === 'OPEN' &&
          citiesMatchForAlert(l.originCity, originCity) &&
          citiesMatchForAlert(l.destCity, destCity)
      );
      const fallbackOpenLoad = matchedOpenLoad || state.loads.find((l) => l.status === 'OPEN') || state.loads[0];

      const sampleLoad: Load = fallbackOpenLoad
        ? {
            ...fallbackOpenLoad,
            originCity,
            destCity,
          }
        : {
            id: 'load-sample-alert',
            code: 'LD-TEST-ALERT',
            consignorId: 'comp-consignor-1',
            consignorName: 'Bharat Steel Works Pvt. Ltd.',
            originCity,
            originAddress: `${originCity} Industrial Estate`,
            destCity,
            destAddress: `${destCity} Logistics Hub`,
            distanceKm: estimateDistance(originCity, destCity),
            material: 'Industrial Steel Coils',
            hsn: '7208',
            weightMt: 20,
            vehicleType: targetRoute?.vehicleTypes?.[0] || '32ft Multi-Axle Open',
            budgetPaise: 4200000,
            loadingAt: new Date(Date.now() + 86_400_000).toISOString(),
            status: 'OPEN',
            createdAt: new Date().toISOString(),
          };

      const reason = `Test alert for saved route (${originCity} → ${destCity})`;
      const notification = pushNotification(state, {
        role: 'TRANSPORTER',
        companyId: req.auth!.companyId,
        title: `Matched Load ${sampleLoad.code}: ${originCity} → ${destCity}`,
        body: `${sampleLoad.material} (${sampleLoad.weightMt} MT · ₹${Math.round(sampleLoad.budgetPaise / 100).toLocaleString('en-IN')}) — ${reason}`,
        category: 'MATCH',
        targetUrl: matchedOpenLoad ? `/loads/${matchedOpenLoad.id}/negotiate` : '/transporter/loads',
      });

      return {
        notification,
        load: sampleLoad,
        companyId: req.auth!.companyId,
        reasons: [reason],
        matchedRouteId: targetRoute?.id,
        matchedRouteLabel: `${originCity} → ${destCity}`,
        pushEnabled: targetRoute ? targetRoute.pushEnabled : Boolean(pref.browserPushEnabled),
      };
    });

    broadcastEvent('notification:new', out.notification);
    broadcastEvent('load:matched', {
      load: out.load,
      companyId: out.companyId,
      reasons: out.reasons,
      matchSource: 'SAVED_ROUTE',
      matchedRouteId: out.matchedRouteId,
      matchedRouteLabel: out.matchedRouteLabel,
      pushEnabled: out.pushEnabled,
      notificationId: out.notification.id,
    });
    res.json({ ok: true, notification: out.notification, load: out.load });
  });

  app.get('/api/transporter/fleet-alert-coverage', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const targetCompanyId =
      req.auth!.role === 'ADMIN' && req.query.companyId
        ? String(req.query.companyId).trim()
        : req.auth!.companyId;
    const pref = state.routePreferences.find((p) => p.companyId === targetCompanyId);
    const engagedMap = getEngagedVehicleMap(state);
    const heldMap = getHeldVehicleMap(state);
    const openLoads = state.loads.filter((l) => l.status === 'OPEN');

    const companyVehicles = state.vehicles.filter((v) => v.ownerId === targetCompanyId);
    const items: FleetAlertCoverageItem[] = companyVehicles.map((v) => {
      const opStatus = effectiveOperationalStatus(v, engagedMap);
      const engaged = engagedMap.has(v.id);
      const held = heldMap.get(v.id);
      const registeredSourceCity = (v.availableCity || v.currentLocationLabel || '').trim() || 'Not set';

      let ineligibleReason: string | undefined;
      if (v.kyc !== 'APPROVED') {
        ineligibleReason = `KYC ${v.kyc.replace(/_/g, ' ')}`;
      } else if (engaged) {
        ineligibleReason = `Engaged on ${engagedMap.get(v.id)?.bookingCode || 'active booking'}`;
      } else if (opStatus !== 'AVAILABLE') {
        ineligibleReason = opStatus.replace(/_/g, ' ');
      } else if (!v.isAvailable) {
        ineligibleReason = 'Unlisted from availability';
      } else if (held) {
        ineligibleReason = `Held for ${held.loadCode || 'pending offer'}`;
      } else if (!v.availableCity && typeof v.currentLat !== 'number') {
        ineligibleReason = 'Register current source city';
      }

      const eligibleForAlerts = !ineligibleReason;
      let matchingOpenLoadsCount = 0;
      if (eligibleForAlerts) {
        for (const ld of openLoads) {
          const loadOriginCoords = resolveHubCoords(ld.originCity);
          if (evaluateVehicleAvailabilityMatchForLoad(v, ld, engagedMap, heldMap, loadOriginCoords)) {
            matchingOpenLoadsCount += 1;
          }
        }
      }

      return {
        vehicleId: v.id,
        regNo: v.regNo,
        category: v.category,
        capacityMt: v.capacityMt,
        registeredSourceCity,
        preferredDest: v.preferredDest,
        availableFrom: v.availableFrom,
        operationalStatus: opStatus,
        isAvailable: Boolean(v.isAvailable),
        kyc: v.kyc,
        engaged,
        eligibleForAlerts,
        ineligibleReason,
        matchingOpenLoadsCount,
      };
    });

    const monitoredSourceCities = Array.from(
      new Set(
        items
          .filter((i) => i.eligibleForAlerts && i.registeredSourceCity && i.registeredSourceCity !== 'Not set')
          .map((i) => i.registeredSourceCity)
      )
    );

    const payload: FleetAlertCoverageResponse = {
      fleetAvailabilityAlertsEnabled: pref?.fleetAvailabilityAlertsEnabled !== false,
      fleetAvailabilityPushEnabled: pref?.fleetAvailabilityPushEnabled !== false,
      browserPushEnabled: Boolean(pref?.browserPushEnabled),
      monitoredSourceCities,
      eligibleVehiclesCount: items.filter((i) => i.eligibleForAlerts).length,
      totalVehiclesCount: items.length,
      items,
    };

    res.json(payload);
  });

  app.post('/api/transporter/fleet-alerts/test', requireAuth, requireRole('TRANSPORTER'), (req: AuthedRequest, res: Response) => {
    const requestedVehicleId = String(req.body?.vehicleId || '').trim();
    const out = db.transaction((state) => {
      const pref = ensureRoutePrefForCompany(state, req.auth!.companyId);
      const engagedMap = getEngagedVehicleMap(state);
      const companyVehicles = state.vehicles.filter((v) => v.ownerId === req.auth!.companyId);

      const targetVehicle =
        (requestedVehicleId ? companyVehicles.find((v) => v.id === requestedVehicleId) : undefined) ||
        companyVehicles.find(
          (v) =>
            v.kyc === 'APPROVED' &&
            Boolean(v.isAvailable) &&
            effectiveOperationalStatus(v, engagedMap) === 'AVAILABLE' &&
            !engagedMap.has(v.id)
        ) ||
        companyVehicles[0];

      const sourceCity =
        targetVehicle?.availableCity?.trim() ||
        pref.primaryOriginCity ||
        'Mumbai';
      const destCity =
        (targetVehicle?.preferredDest &&
        !['any', 'any corridor', 'all'].includes(targetVehicle.preferredDest.trim().toLowerCase())
          ? targetVehicle.preferredDest.trim()
          : undefined) ||
        (citiesMatchForAlert(sourceCity, pref.primaryDestCity || 'Pune') ? 'Delhi' : pref.primaryDestCity || 'Pune');

      const matchedOpenLoad = state.loads.find(
        (l) =>
          l.status === 'OPEN' &&
          citiesMatchForAlert(l.originCity, sourceCity) &&
          (!targetVehicle || l.weightMt <= targetVehicle.capacityMt)
      );
      const fallbackOpenLoad = matchedOpenLoad || state.loads.find((l) => l.status === 'OPEN');

      const sampleWeight = targetVehicle
        ? Math.max(5, Math.min(targetVehicle.capacityMt, Math.round(targetVehicle.capacityMt * 0.85)))
        : 20;

      const sampleLoad: Load = fallbackOpenLoad
        ? {
            ...fallbackOpenLoad,
            originCity: sourceCity,
            destCity: matchedOpenLoad ? fallbackOpenLoad.destCity : destCity,
            weightMt: matchedOpenLoad ? fallbackOpenLoad.weightMt : sampleWeight,
            vehicleType: targetVehicle?.category || fallbackOpenLoad.vehicleType,
          }
        : {
            id: `load-fleet-test-${crypto.randomUUID().slice(0, 6)}`,
            code: 'GW-FLEET-LIVE',
            consignorId: 'comp-consignor-1',
            consignorName: 'Bharat Steel Works Pvt. Ltd.',
            originCity: sourceCity,
            originAddress: `${sourceCity} Logistics Yard`,
            destCity,
            destAddress: `${destCity} Industrial Hub`,
            distanceKm: estimateDistance(sourceCity, destCity),
            material: 'Industrial Steel Coils',
            hsn: '7208',
            weightMt: sampleWeight,
            vehicleType: targetVehicle?.category || '32ft Multi-Axle Open',
            budgetPaise: 4800000,
            loadingAt: new Date(Date.now() + 21_600_000).toISOString(),
            status: 'OPEN',
            createdAt: new Date().toISOString(),
          };

      const matchedVehicles: MatchedFleetVehicleSummary[] = targetVehicle
        ? [
            {
              id: targetVehicle.id,
              regNo: targetVehicle.regNo,
              category: targetVehicle.category,
              capacityMt: targetVehicle.capacityMt,
              registeredSourceCity: sourceCity,
              preferredDest: targetVehicle.preferredDest,
              distanceFromOriginKm: 0,
              bodyCompatible: true,
              destMatch: citiesMatchForAlert(destCity, sampleLoad.destCity),
            },
          ]
        : [];

      const reason = targetVehicle
        ? `Fleet available at ${sourceCity}: ${targetVehicle.regNo} (${targetVehicle.capacityMt} MT ${targetVehicle.category})`
        : `Test fleet availability alert at ${sourceCity}`;

      const notification = pushNotification(state, {
        role: 'TRANSPORTER',
        companyId: req.auth!.companyId,
        title: `Fleet Match ${sampleLoad.code}: ${sampleLoad.originCity} → ${sampleLoad.destCity}`,
        body: targetVehicle
          ? `${targetVehicle.regNo} available at ${sourceCity} · ${sampleLoad.material} (${sampleLoad.weightMt} MT · ₹${Math.round(sampleLoad.budgetPaise / 100).toLocaleString('en-IN')})`
          : `${sampleLoad.material} (${sampleLoad.weightMt} MT) — ${reason}`,
        category: 'MATCH',
        targetUrl: matchedOpenLoad ? `/loads/${matchedOpenLoad.id}/negotiate` : '/transporter/loads',
      });

      return {
        notification,
        load: sampleLoad,
        companyId: req.auth!.companyId,
        reasons: [reason],
        matchedVehicles,
        registeredSourceCity: sourceCity,
        pushEnabled: pref.fleetAvailabilityPushEnabled !== false,
      };
    });

    const matchPayload = {
      load: out.load,
      companyId: out.companyId,
      reasons: out.reasons,
      matchSource: 'FLEET_AVAILABILITY' as const,
      matchedVehicles: out.matchedVehicles,
      registeredSourceCity: out.registeredSourceCity,
      pushEnabled: out.pushEnabled,
      notificationId: out.notification.id,
    };

    broadcastEvent('notification:new', out.notification);
    broadcastEvent('load:matched', matchPayload);
    broadcastEvent('fleet:load-matched', matchPayload);
    res.json({
      ok: true,
      notification: out.notification,
      load: out.load,
      matchedVehicles: out.matchedVehicles,
    });
  });

  app.get('/api/transporter/route-history', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const companyId = req.auth!.companyId;
    const filterVehicleId = String(req.query.vehicleId || '').trim();

    const fleet = state.vehicles.filter((v) => {
      if (req.auth!.role !== 'ADMIN' && v.ownerId !== companyId) return false;
      if (filterVehicleId && v.id !== filterVehicleId) return false;
      return true;
    });
    const fleetIds = new Set(fleet.map((v) => v.id));

    const pref = state.routePreferences.find((p) => p.companyId === companyId);
    const savedRoutes = pref?.savedRoutes ?? [];
    const openLoads = state.loads.filter((l) => l.status === 'OPEN' || l.status === 'NEGOTIATING');

    const corridorAcc = new Map<
      string,
      {
        originCity: string;
        destCity: string;
        runsCount: number;
        completedTripsCount: number;
        totalDistanceKm: number;
        totalFreightPaise: number;
        transitHoursSum: number;
        transitHoursCount: number;
        lastSeenAt: string;
        vehicles: Set<string>;
        sources: Set<string>;
      }
    >();

    const recentRuns: Array<{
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
    }> = [];

    const touchCorridor = (
      originCity: string,
      destCity: string,
      opts: {
        runs?: number;
        completedTrip?: boolean;
        distanceKm?: number;
        freightPaise?: number;
        transitHrs?: number | null;
        seenAt: string;
        regNo: string;
        source: string;
      }
    ) => {
      const o = originCity.trim();
      const d = destCity.trim();
      if (!o || !d) return;
      const key = `${o.toLowerCase()}::${d.toLowerCase()}`;
      const existing = corridorAcc.get(key) ?? {
        originCity: o,
        destCity: d,
        runsCount: 0,
        completedTripsCount: 0,
        totalDistanceKm: 0,
        totalFreightPaise: 0,
        transitHoursSum: 0,
        transitHoursCount: 0,
        lastSeenAt: opts.seenAt,
        vehicles: new Set<string>(),
        sources: new Set<string>(),
      };
      existing.runsCount += opts.runs ?? 1;
      if (opts.completedTrip) existing.completedTripsCount += 1;
      if (opts.distanceKm && opts.distanceKm > 0) {
        existing.totalDistanceKm += opts.distanceKm;
      }
      if (opts.freightPaise && opts.freightPaise > 0) {
        existing.totalFreightPaise += opts.freightPaise;
      }
      if (typeof opts.transitHrs === 'number' && Number.isFinite(opts.transitHrs) && opts.transitHrs > 0) {
        existing.transitHoursSum += opts.transitHrs;
        existing.transitHoursCount += 1;
      }
      if (opts.seenAt > existing.lastSeenAt) existing.lastSeenAt = opts.seenAt;
      existing.vehicles.add(opts.regNo);
      existing.sources.add(opts.source);
      corridorAcc.set(key, existing);
    };

    // 1. Aggregate GPS Route History from vehicles
    for (const v of fleet) {
      for (const h of v.gpsRouteHistory ?? []) {
        touchCorridor(h.originCity, h.destCity, {
          runs: Math.max(1, h.tripsCount || 1),
          distanceKm: estimateDistance(h.originCity, h.destCity) * Math.max(1, h.tripsCount || 1),
          seenAt: h.lastSeenAt || v.gpsUpdatedAt || v.createdAt,
          regNo: v.regNo,
          source: h.source || 'GPS_PROVIDER_API',
        });
        recentRuns.push({
          id: `gps-${v.id}-${h.originCity}-${h.destCity}`,
          vehicleId: v.id,
          vehicleRegNo: v.regNo,
          corridor: `${h.originCity} → ${h.destCity}`,
          originCity: h.originCity,
          destCity: h.destCity,
          runsCount: Math.max(1, h.tripsCount || 1),
          source: h.source || 'GPS_PROVIDER_API',
          lastSeenAt: h.lastSeenAt || v.gpsUpdatedAt || v.createdAt,
        });
      }
    }

    // 2. Aggregate historical bookings/trips for freight economics & SLA transit
    for (const trip of state.trips) {
      const booking = state.bookings.find((bk) => bk.id === trip.bookingId);
      const load = booking ? state.loads.find((l) => l.id === booking.loadId) : undefined;
      const veh = state.vehicles.find((v) => v.id === trip.vehicleId);
      if (!load) continue;
      if (filterVehicleId && trip.vehicleId !== filterVehicleId) continue;
      if (
        req.auth!.role !== 'ADMIN' &&
        !fleetIds.has(trip.vehicleId) &&
        booking?.transporterCompanyId !== companyId
      ) {
        continue;
      }

      let transitHrs: number | null = null;
      if (trip.startedAt && trip.deliveredAt) {
        const hrs = (Date.parse(trip.deliveredAt) - Date.parse(trip.startedAt)) / 3_600_000;
        if (Number.isFinite(hrs) && hrs > 0) transitHrs = Number(hrs.toFixed(1));
      }
      const seenAt = trip.deliveredAt || trip.startedAt || booking?.createdAt || new Date().toISOString();
      const regNo = veh?.regNo || 'Fleet Truck';
      const distKm = load.distanceKm || estimateDistance(load.originCity, load.destCity);
      const freightPaise = booking?.agreedPaise ?? load.budgetPaise;

      touchCorridor(load.originCity, load.destCity, {
        runs: 1,
        completedTrip: Boolean(trip.deliveredAt),
        distanceKm: distKm,
        freightPaise,
        transitHrs,
        seenAt,
        regNo,
        source: trip.deliveredAt ? 'DELIVERED_TRIP' : 'ACTIVE_TRIP',
      });

      recentRuns.push({
        id: `trip-${trip.id}`,
        vehicleId: trip.vehicleId,
        vehicleRegNo: regNo,
        corridor: `${load.originCity} → ${load.destCity}`,
        originCity: load.originCity,
        destCity: load.destCity,
        runsCount: 1,
        source: trip.deliveredAt ? 'DELIVERED_TRIP' : 'ACTIVE_TRIP',
        lastSeenAt: seenAt,
        freightPaise,
        tripId: trip.id,
      });
    }

    const corridors = Array.from(corridorAcc.values())
      .map((c) => {
        const forwardLoads = openLoads.filter(
          (l) =>
            citiesMatchForAlert(l.originCity, c.originCity) &&
            citiesMatchForAlert(l.destCity, c.destCity)
        );
        const returnLoads = openLoads.filter(
          (l) =>
            citiesMatchForAlert(l.originCity, c.destCity) &&
            citiesMatchForAlert(l.destCity, c.originCity)
        );
        const alertSaved = savedRoutes.some(
          (r) =>
            (citiesMatchForAlert(r.originCity, c.originCity) &&
              citiesMatchForAlert(r.destCity, c.destCity)) ||
            (r.includeReturnRoute &&
              citiesMatchForAlert(r.originCity, c.destCity) &&
              citiesMatchForAlert(r.destCity, c.originCity))
        );
        const avgRatePerKmPaise =
          c.totalDistanceKm > 0 && c.totalFreightPaise > 0
            ? Math.round(c.totalFreightPaise / c.totalDistanceKm)
            : 0;
        const avgTransitHours =
          c.transitHoursCount > 0
            ? Number((c.transitHoursSum / c.transitHoursCount).toFixed(1))
            : null;
        const topFwd = [...forwardLoads].sort((a, b) => b.budgetPaise - a.budgetPaise)[0];
        const topRet = [...returnLoads].sort((a, b) => b.budgetPaise - a.budgetPaise)[0];

        return {
          corridor: `${c.originCity} → ${c.destCity}`,
          originCity: c.originCity,
          destCity: c.destCity,
          runsCount: c.runsCount,
          completedTripsCount: c.completedTripsCount,
          totalDistanceKm: c.totalDistanceKm,
          totalFreightPaise: c.totalFreightPaise,
          avgRatePerKmPaise,
          avgTransitHours,
          lastSeenAt: c.lastSeenAt,
          vehiclesUsed: Array.from(c.vehicles),
          sources: Array.from(c.sources),
          alertSaved,
          liveForwardLoadsCount: forwardLoads.length,
          liveReturnLoadsCount: returnLoads.length,
          topForwardLoad: topFwd
            ? {
                id: topFwd.id,
                code: topFwd.code,
                material: topFwd.material,
                weightMt: topFwd.weightMt,
                budgetPaise: topFwd.budgetPaise,
              }
            : undefined,
          topReturnLoad: topRet
            ? {
                id: topRet.id,
                code: topRet.code,
                material: topRet.material,
                weightMt: topRet.weightMt,
                budgetPaise: topRet.budgetPaise,
              }
            : undefined,
        };
      })
      .sort(
        (a, b) =>
          b.runsCount - a.runsCount ||
          b.totalFreightPaise - a.totalFreightPaise ||
          b.lastSeenAt.localeCompare(a.lastSeenAt)
      );

    recentRuns.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));

    const totalLoggedRuns = corridors.reduce((sum, c) => sum + c.runsCount, 0);
    const ratedCorridors = corridors.filter((c) => c.avgRatePerKmPaise > 0);
    const topYield = [...ratedCorridors].sort(
      (a, b) => b.avgRatePerKmPaise - a.avgRatePerKmPaise
    )[0];
    const avgCorridorRatePerKmPaise =
      ratedCorridors.length > 0
        ? Math.round(
            ratedCorridors.reduce((s, c) => s + c.avgRatePerKmPaise, 0) /
              ratedCorridors.length
          )
        : 0;
    const backhaulOpportunityCount = corridors.reduce(
      (sum, c) => sum + c.liveReturnLoadsCount,
      0
    );
    const savedAlertsCoveredCount = corridors.filter((c) => c.alertSaved).length;

    res.json({
      summary: {
        totalCorridors: corridors.length,
        totalLoggedRuns,
        topYieldCorridor: topYield?.corridor ?? null,
        topYieldRatePerKmPaise: topYield?.avgRatePerKmPaise ?? 0,
        avgCorridorRatePerKmPaise,
        backhaulOpportunityCount,
        savedAlertsCoveredCount,
      },
      corridors,
      recentRuns: recentRuns.slice(0, 12),
    });
  });

  // RATINGS & REVIEWS
  app.get('/api/reviews', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const companyId = String(req.query.companyId || '').trim();
    const driverId = String(req.query.driverId || '').trim();
    let items = state.reviews;
    if (companyId) items = items.filter((r) => r.transporterCompanyId === companyId);
    if (driverId) items = items.filter((r) => r.driverId === driverId);
    res.json(items);
  });

  app.post('/api/trips/:id/review', requireAuth, requireRole('CONSIGNOR', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const transporterRating = Number(req.body?.transporterRating);
    const driverRating = Number(req.body?.driverRating ?? transporterRating);
    const comment = String(req.body?.comment || '').trim().slice(0, 600);
    const tags = Array.isArray(req.body?.tags)
      ? req.body.tags.map((t: unknown) => String(t).trim()).filter(Boolean).slice(0, 6)
      : [];

    if (
      !Number.isFinite(transporterRating) ||
      transporterRating < 1 ||
      transporterRating > 5 ||
      !Number.isFinite(driverRating) ||
      driverRating < 1 ||
      driverRating > 5
    ) {
      res.status(400).json({ message: 'Ratings must be between 1 and 5 stars.' });
      return;
    }

    const out = db.transaction((state) => {
      const trip = state.trips.find((t) => t.id === req.params.id);
      if (!trip) return { status: 404, message: 'Trip not found.' };
      const booking = state.bookings.find((bk) => bk.id === trip.bookingId);
      const load = booking ? state.loads.find((l) => l.id === booking.loadId) : undefined;
      const vehicle = state.vehicles.find((v) => v.id === trip.vehicleId);
      if (!booking || !load || !vehicle) return { status: 404, message: 'Associated booking or vehicle not found.' };

      if (req.auth!.role === 'CONSIGNOR' && load.consignorId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.' };
      }

      const duplicate = state.reviews.find((r) => r.tripId === trip.id && r.reviewerId === req.auth!.sub);
      if (duplicate) {
        return { status: 409, message: 'You have already submitted a rating for this trip.' };
      }

      const reviewerComp = state.companies.find((c) => c.id === req.auth!.companyId);
      const transporterComp = state.companies.find((c) => c.id === vehicle.ownerId);
      const driver =
        (booking.driverId ? state.drivers.find((d) => d.id === booking.driverId) : undefined) ??
        (vehicle.driverId ? state.drivers.find((d) => d.id === vehicle.driverId) : undefined) ??
        (booking.driverName
          ? state.drivers.find(
              (d) =>
                d.companyId === vehicle.ownerId &&
                d.name.trim().toLowerCase() === booking.driverName!.trim().toLowerCase()
            )
          : undefined);

      const review: Review = {
        id: `rev-${crypto.randomUUID().slice(0, 8)}`,
        tripId: trip.id,
        bookingId: booking.id,
        loadId: load.id,
        loadCode: load.code,
        route: `${load.originCity} → ${load.destCity}`,
        reviewerId: req.auth!.sub,
        reviewerName: reviewerComp?.name ?? 'Consignor Partner',
        transporterCompanyId: vehicle.ownerId,
        transporterName: transporterComp?.name ?? vehicle.ownerName,
        driverId: driver?.id,
        driverName: driver?.name ?? booking.driverName,
        transporterRating,
        driverRating,
        comment: comment || 'Verified corridor delivery completed.',
        tags,
        createdAt: new Date().toISOString(),
      };
      state.reviews.unshift(review);

      if (transporterComp) {
        const compReviews = state.reviews.filter((r) => r.transporterCompanyId === transporterComp.id);
        const avg = compReviews.reduce((s, r) => s + r.transporterRating, 0) / compReviews.length;
        transporterComp.rating = Number(avg.toFixed(1));
        transporterComp.reviewCount = compReviews.length;
      }

      if (driver) {
        const drvReviews = state.reviews.filter((r) => r.driverId === driver.id);
        const avg = drvReviews.reduce((s, r) => s + r.driverRating, 0) / drvReviews.length;
        driver.rating = Number(avg.toFixed(1));
        driver.reviewCount = drvReviews.length;
      }

      const notif = pushNotification(state, {
        role: 'TRANSPORTER',
        companyId: vehicle.ownerId,
        title: `New ${transporterRating}★ Review on ${load.code}`,
        body: `${reviewerComp?.name ?? 'Consignor'} rated ${transporterComp?.name ?? 'your fleet'} ${transporterRating}/5 & driver ${driverRating}/5.`,
        category: 'TRIP',
        targetUrl: `/trips/${trip.id}`,
      });

      return { status: 201, review, notif };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('notification:new', out.notif);
    res.status(201).json(out.review);
  });

  // 2-WAY PARTNER TRUCK BIDDING (Transporter <-> Outside Platform Truck Owner)
  function sweepPartnerTruckBidExpiries(state: DatabaseState) {
    const nowMs = Date.now();
    for (const pb of state.partnerTruckBids ?? []) {
      if ((pb.status === 'PENDING' || pb.status === 'COUNTERED') && pb.expiresAt) {
        const exp = new Date(pb.expiresAt).getTime();
        if (Number.isFinite(exp) && exp <= nowMs) {
          pb.status = 'EXPIRED';
        }
      }
    }
  }

  app.get('/api/partner-truck-bids', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const list = (state.partnerTruckBids ?? []).filter((pb) =>
      req.auth!.role === 'ADMIN'
        ? true
        : pb.requesterCompanyId === req.auth!.companyId || pb.ownerCompanyId === req.auth!.companyId
    );
    const sorted = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json(sorted);
  });

  app.get('/api/partner-truck-bids/thread', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const vehicleId = String(req.query.vehicleId || '').trim();
    const loadId = String(req.query.loadId || '').trim() || undefined;
    const requestedCompId = String(req.query.requesterCompanyId || '').trim();
    if (!vehicleId) {
      res.status(400).json({ message: 'vehicleId is required.' });
      return;
    }

    const state = db.read();
    const vehicle = state.vehicles.find((v) => v.id === vehicleId);
    if (!vehicle) {
      res.status(404).json({ message: 'Vehicle not found.' });
      return;
    }

    const requesterCompanyId =
      requestedCompId ||
      (vehicle.ownerId === req.auth!.companyId
        ? (state.partnerTruckBids ?? []).find((pb) => pb.vehicleId === vehicleId && pb.ownerCompanyId === req.auth!.companyId)?.requesterCompanyId || ''
        : req.auth!.companyId);

    if (
      req.auth!.role !== 'ADMIN' &&
      requesterCompanyId !== req.auth!.companyId &&
      vehicle.ownerId !== req.auth!.companyId
    ) {
      res.status(403).json({ message: 'Forbidden.' });
      return;
    }

    const bids = (state.partnerTruckBids ?? [])
      .filter(
        (pb) =>
          pb.vehicleId === vehicleId &&
          (!requesterCompanyId || pb.requesterCompanyId === requesterCompanyId) &&
          (!loadId || !pb.loadId || pb.loadId === loadId)
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const messages = (state.partnerTruckBidMessages ?? [])
      .filter(
        (m) =>
          m.vehicleId === vehicleId &&
          (!requesterCompanyId || m.requesterCompanyId === requesterCompanyId) &&
          (!loadId || !m.loadId || m.loadId === loadId)
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    res.json({
      vehicle: {
        id: vehicle.id,
        regNo: vehicle.regNo,
        category: vehicle.category,
        capacityMt: vehicle.capacityMt,
        ownerId: vehicle.ownerId,
        ownerName: vehicle.ownerName,
        availableCity: vehicle.availableCity,
        preferredDest: vehicle.preferredDest,
        indicativeRatePaise: vehicle.indicativeRatePaise,
        operationalStatus: effectiveOperationalStatus(vehicle),
        wheelsLabel: extractWheelsLabel(vehicle.category, vehicle.capacityMt),
      },
      latestBid: bids[bids.length - 1] ?? null,
      bids,
      messages,
    });
  });

  app.post('/api/partner-truck-bids', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const vehicleId = String(req.body?.vehicleId || '').trim();
    const loadId = req.body?.loadId ? String(req.body.loadId).trim() : undefined;
    const amountPaise = Math.round(Number(req.body?.amountPaise));
    const advParsed = parseAdvancePercent(req.body?.advancePercent, 15);
    const valParsed = parseValidityHours(req.body?.validityHours, 6);
    const detParsed = parseDetentionPaise(req.body?.detentionRatePerDayPaise, 250000);
    const freeParsed = parseFreeLoadingHours(req.body?.freeLoadingHours, 24);
    const termsChecklist = normalizeTermsChecklist(req.body?.termsChecklist);
    const note = String(req.body?.note || '').trim();

    if (!vehicleId || !Number.isInteger(amountPaise) || amountPaise <= 0) {
      res.status(400).json({ message: 'Vehicle ID and positive integer paise bid amount are required.' });
      return;
    }
    if (!advParsed.ok || !valParsed.ok || !detParsed.ok || !freeParsed.ok) {
      res.status(400).json({ message: 'Invalid advance %, validity hours, detention rate, or free loading hours.' });
      return;
    }
    const advVal = advParsed.value;
    const valHours = valParsed.value;
    const detPaise = detParsed.value;
    const freeHours = freeParsed.value;

    const out = db.transaction((state) => {
      if (!Array.isArray(state.partnerTruckBids)) state.partnerTruckBids = [];
      if (!Array.isArray(state.partnerTruckBidMessages)) state.partnerTruckBidMessages = [];
      sweepPartnerTruckBidExpiries(state);

      const vehicle = state.vehicles.find((v) => v.id === vehicleId);
      if (!vehicle) return { status: 404, message: 'Partner vehicle not found.' };
      if (vehicle.ownerId === req.auth!.companyId && req.auth!.role !== 'ADMIN') {
        return { status: 400, message: 'Use own-fleet load bidding for trucks registered under your own company.' };
      }

      const engagedMap = getEngagedVehicleMap(state);
      if (
        vehicle.kyc !== 'APPROVED' ||
        vehicle.isAvailable === false ||
        engagedMap.has(vehicle.id) ||
        effectiveOperationalStatus(vehicle, engagedMap) !== 'AVAILABLE'
      ) {
        return {
          status: 409,
          message: `${vehicle.regNo} is currently ${effectiveOperationalStatus(vehicle, engagedMap).replace(/_/g, ' ')} and unavailable for partner dispatch bidding.`,
        };
      }

      const load = loadId ? state.loads.find((l) => l.id === loadId) : undefined;
      const requesterComp = state.companies.find((c) => c.id === req.auth!.companyId);
      const ownerComp = state.companies.find((c) => c.id === vehicle.ownerId);
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      const now = new Date().toISOString();
      const expiresAt = new Date(Date.now() + valHours * 3600000).toISOString();

      for (const prev of state.partnerTruckBids) {
        if (
          prev.vehicleId === vehicle.id &&
          prev.requesterCompanyId === req.auth!.companyId &&
          (prev.status === 'PENDING' || prev.status === 'COUNTERED')
        ) {
          prev.status = 'COUNTERED';
        }
      }

      const originCity = load?.originCity || String(req.body?.originCity || vehicle.availableCity || 'Origin Hub');
      const destCity = load?.destCity || String(req.body?.destCity || vehicle.preferredDest || 'Destination Hub');

      const bid: PartnerTruckBid = {
        id: `ptb-${crypto.randomUUID().slice(0, 8)}`,
        vehicleId: vehicle.id,
        vehicleRegNo: vehicle.regNo,
        vehicleCategory: vehicle.category,
        vehicleCapacityMt: vehicle.capacityMt,
        loadId: load?.id,
        loadCode: load?.code,
        originCity,
        destCity,
        requesterUserId: req.auth!.sub,
        requesterCompanyId: req.auth!.companyId,
        requesterName: requesterComp?.name ?? actor?.name ?? 'Partner Transporter',
        ownerCompanyId: vehicle.ownerId,
        ownerName: ownerComp?.name ?? vehicle.ownerName,
        proposedByCompanyId: req.auth!.companyId,
        proposedByRole: 'REQUESTER',
        amountPaise,
        advancePercent: advVal,
        freeLoadingHours: freeHours,
        detentionRatePerDayPaise: detPaise,
        validityHours: valHours,
        expiresAt,
        termsChecklist,
        note: note || undefined,
        status: 'PENDING',
        createdAt: now,
      };
      state.partnerTruckBids.unshift(bid);

      const msg: PartnerTruckBidMessage = {
        id: `ptm-${crypto.randomUUID().slice(0, 8)}`,
        threadKey: partnerBidThreadKey(vehicle.id, req.auth!.companyId, load?.id),
        vehicleId: vehicle.id,
        loadId: load?.id,
        requesterCompanyId: req.auth!.companyId,
        ownerCompanyId: vehicle.ownerId,
        senderId: req.auth!.sub,
        senderName: actor?.name ?? requesterComp?.name ?? 'Partner Transporter',
        senderCompanyId: req.auth!.companyId,
        kind: 'OFFER_EVENT',
        text:
          note ||
          `Proposed ₹${Math.round(amountPaise / 100).toLocaleString('en-IN')} (${advVal}% adv · ${freeHours}h free · ₹${Math.round(detPaise / 100).toLocaleString('en-IN')}/day det) for ${vehicle.regNo} (${originCity} → ${destCity}).`,
        amountPaise,
        advancePercent: advVal,
        freeLoadingHours: freeHours,
        detentionRatePerDayPaise: detPaise,
        termsChecklist,
        createdAt: now,
      };
      state.partnerTruckBidMessages.push(msg);

      const notif = pushNotification(state, {
        role: 'TRANSPORTER',
        companyId: vehicle.ownerId,
        title: `New Partner Truck Bid on ${vehicle.regNo}`,
        body: `${bid.requesterName} offered ₹${Math.round(amountPaise / 100).toLocaleString('en-IN')} for ${originCity} → ${destCity}${load ? ` (${load.code})` : ''}.`,
        category: 'BID',
        targetUrl: '/transporter?tab=bids',
      });

      return { status: 201, bid, msg, notif };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('truck-bid:new', out.bid);
    broadcastEvent('truck-bid:message', out.msg);
    broadcastEvent('notification:new', out.notif);
    res.status(201).json({ bid: out.bid, message: out.msg });
  });

  app.post('/api/partner-truck-bids/:id/counter', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const amountPaise = Math.round(Number(req.body?.amountPaise));
    const advParsed = parseAdvancePercent(req.body?.advancePercent, 15);
    const valParsed = parseValidityHours(req.body?.validityHours, 6);
    const detParsed = parseDetentionPaise(req.body?.detentionRatePerDayPaise, 250000);
    const freeParsed = parseFreeLoadingHours(req.body?.freeLoadingHours, 24);
    const termsChecklist = normalizeTermsChecklist(req.body?.termsChecklist);
    const note = String(req.body?.note || '').trim();

    if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
      res.status(400).json({ message: 'Positive integer paise counteroffer amount is required.' });
      return;
    }

    const out = db.transaction((state) => {
      if (!Array.isArray(state.partnerTruckBids)) state.partnerTruckBids = [];
      if (!Array.isArray(state.partnerTruckBidMessages)) state.partnerTruckBidMessages = [];
      sweepPartnerTruckBidExpiries(state);

      const prev = state.partnerTruckBids.find((b) => b.id === req.params.id);
      if (!prev) return { status: 404, message: 'Partner truck bid not found.' };
      if (
        req.auth!.role !== 'ADMIN' &&
        prev.requesterCompanyId !== req.auth!.companyId &&
        prev.ownerCompanyId !== req.auth!.companyId
      ) {
        return { status: 403, message: 'Forbidden.' };
      }
      if (prev.status === 'ACCEPTED' || prev.status === 'REJECTED') {
        return { status: 409, message: 'This partner truck negotiation is already finalized.' };
      }

      prev.status = 'COUNTERED';
      const isOwner = req.auth!.companyId === prev.ownerCompanyId;
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      const comp = state.companies.find((c) => c.id === req.auth!.companyId);
      const now = new Date().toISOString();
      const nextValidity = valParsed.ok ? valParsed.value : prev.validityHours;
      const expiresAt = new Date(Date.now() + nextValidity * 3600000).toISOString();

      const counter: PartnerTruckBid = {
        ...prev,
        id: `ptb-${crypto.randomUUID().slice(0, 8)}`,
        proposedByCompanyId: req.auth!.companyId,
        proposedByRole: isOwner ? 'OWNER' : 'REQUESTER',
        amountPaise,
        advancePercent: advParsed.ok ? advParsed.value : prev.advancePercent,
        freeLoadingHours: freeParsed.ok ? freeParsed.value : prev.freeLoadingHours,
        detentionRatePerDayPaise: detParsed.ok ? detParsed.value : prev.detentionRatePerDayPaise,
        validityHours: nextValidity,
        expiresAt,
        termsChecklist: termsChecklist.length > 0 ? termsChecklist : prev.termsChecklist,
        note: note || undefined,
        status: 'PENDING',
        parentBidId: prev.id,
        createdAt: now,
      };
      state.partnerTruckBids.unshift(counter);

      const msg: PartnerTruckBidMessage = {
        id: `ptm-${crypto.randomUUID().slice(0, 8)}`,
        threadKey: partnerBidThreadKey(prev.vehicleId, prev.requesterCompanyId, prev.loadId),
        vehicleId: prev.vehicleId,
        loadId: prev.loadId,
        requesterCompanyId: prev.requesterCompanyId,
        ownerCompanyId: prev.ownerCompanyId,
        senderId: req.auth!.sub,
        senderName: actor?.name ?? comp?.name ?? 'Partner',
        senderCompanyId: req.auth!.companyId,
        kind: 'OFFER_EVENT',
        text:
          note ||
          `Counteroffer ₹${Math.round(counter.amountPaise / 100).toLocaleString('en-IN')} (${counter.advancePercent}% adv · ${counter.freeLoadingHours}h free · ₹${Math.round(counter.detentionRatePerDayPaise / 100).toLocaleString('en-IN')}/day det).`,
        amountPaise: counter.amountPaise,
        advancePercent: counter.advancePercent,
        freeLoadingHours: counter.freeLoadingHours,
        detentionRatePerDayPaise: counter.detentionRatePerDayPaise,
        termsChecklist: counter.termsChecklist,
        createdAt: now,
      };
      state.partnerTruckBidMessages.push(msg);

      const recipientCompanyId = isOwner ? prev.requesterCompanyId : prev.ownerCompanyId;
      const notif = pushNotification(state, {
        role: 'TRANSPORTER',
        companyId: recipientCompanyId,
        title: `Counteroffer on ${prev.vehicleRegNo}`,
        body: `${comp?.name ?? 'Partner'} countered at ₹${Math.round(counter.amountPaise / 100).toLocaleString('en-IN')} for ${prev.originCity} → ${prev.destCity}.`,
        category: 'BID',
        targetUrl: '/transporter?tab=bids',
      });

      return { status: 201, bid: counter, msg, notif };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('truck-bid:new', out.bid);
    broadcastEvent('truck-bid:message', out.msg);
    broadcastEvent('notification:new', out.notif);
    res.status(201).json({ bid: out.bid, message: out.msg });
  });

  app.post('/api/partner-truck-bids/:id/accept', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const out = db.transaction((state) => {
      if (!Array.isArray(state.partnerTruckBids)) state.partnerTruckBids = [];
      if (!Array.isArray(state.partnerTruckBidMessages)) state.partnerTruckBidMessages = [];
      sweepPartnerTruckBidExpiries(state);

      const bid = state.partnerTruckBids.find((b) => b.id === req.params.id);
      if (!bid) return { status: 404, message: 'Partner truck bid not found.' };
      if (
        req.auth!.role !== 'ADMIN' &&
        bid.requesterCompanyId !== req.auth!.companyId &&
        bid.ownerCompanyId !== req.auth!.companyId
      ) {
        return { status: 403, message: 'Forbidden.' };
      }
      if (bid.proposedByCompanyId === req.auth!.companyId && req.auth!.role !== 'ADMIN') {
        return { status: 400, message: 'Waiting for the counterparty to review or accept your offer.' };
      }
      if (bid.status === 'EXPIRED') {
        return { status: 409, message: 'This offer has expired. Send a fresh counteroffer.' };
      }
      if (bid.status === 'ACCEPTED') {
        return { status: 200, bid };
      }

      bid.status = 'ACCEPTED';
      const now = new Date().toISOString();
      const actor = state.users.find((u) => u.id === req.auth!.sub);
      const comp = state.companies.find((c) => c.id === req.auth!.companyId);

      const msg: PartnerTruckBidMessage = {
        id: `ptm-${crypto.randomUUID().slice(0, 8)}`,
        threadKey: partnerBidThreadKey(bid.vehicleId, bid.requesterCompanyId, bid.loadId),
        vehicleId: bid.vehicleId,
        loadId: bid.loadId,
        requesterCompanyId: bid.requesterCompanyId,
        ownerCompanyId: bid.ownerCompanyId,
        senderId: req.auth!.sub,
        senderName: actor?.name ?? comp?.name ?? 'Partner',
        senderCompanyId: req.auth!.companyId,
        kind: 'OFFER_EVENT',
        text: `Accepted partner truck dispatch at ₹${Math.round(bid.amountPaise / 100).toLocaleString('en-IN')} (${bid.advancePercent}% adv) for ${bid.vehicleRegNo}.`,
        amountPaise: bid.amountPaise,
        advancePercent: bid.advancePercent,
        freeLoadingHours: bid.freeLoadingHours,
        detentionRatePerDayPaise: bid.detentionRatePerDayPaise,
        termsChecklist: bid.termsChecklist,
        createdAt: now,
      };
      state.partnerTruckBidMessages.push(msg);

      const counterpartyId =
        req.auth!.companyId === bid.ownerCompanyId ? bid.requesterCompanyId : bid.ownerCompanyId;
      const notif = pushNotification(state, {
        role: 'TRANSPORTER',
        companyId: counterpartyId,
        title: `Partner Truck Agreement Confirmed · ${bid.vehicleRegNo}`,
        body: `${comp?.name ?? 'Counterparty'} accepted ₹${Math.round(bid.amountPaise / 100).toLocaleString('en-IN')} for ${bid.originCity} → ${bid.destCity}.`,
        category: 'BID',
        targetUrl: '/transporter?tab=bids',
      });

      return { status: 200, bid, msg, notif };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('truck-bid:accepted', out.bid);
    if (out.msg) broadcastEvent('truck-bid:message', out.msg);
    if (out.notif) broadcastEvent('notification:new', out.notif);
    res.json({ bid: out.bid, message: out.msg });
  });

  app.post('/api/partner-truck-bids/:id/messages', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const text = String(req.body?.text || '').trim().slice(0, 600);
    if (!text) {
      res.status(400).json({ message: 'Message text is required.' });
      return;
    }

    const out = db.transaction((state) => {
      if (!Array.isArray(state.partnerTruckBids)) state.partnerTruckBids = [];
      if (!Array.isArray(state.partnerTruckBidMessages)) state.partnerTruckBidMessages = [];

      const bid = state.partnerTruckBids.find((b) => b.id === req.params.id);
      if (!bid) return { status: 404, message: 'Partner truck bid not found.' };
      if (
        req.auth!.role !== 'ADMIN' &&
        bid.requesterCompanyId !== req.auth!.companyId &&
        bid.ownerCompanyId !== req.auth!.companyId
      ) {
        return { status: 403, message: 'Forbidden.' };
      }

      const actor = state.users.find((u) => u.id === req.auth!.sub);
      const comp = state.companies.find((c) => c.id === req.auth!.companyId);
      const now = new Date().toISOString();

      const msg: PartnerTruckBidMessage = {
        id: `ptm-${crypto.randomUUID().slice(0, 8)}`,
        threadKey: partnerBidThreadKey(bid.vehicleId, bid.requesterCompanyId, bid.loadId),
        vehicleId: bid.vehicleId,
        loadId: bid.loadId,
        requesterCompanyId: bid.requesterCompanyId,
        ownerCompanyId: bid.ownerCompanyId,
        senderId: req.auth!.sub,
        senderName: actor?.name ?? comp?.name ?? 'Partner',
        senderCompanyId: req.auth!.companyId,
        kind: 'CHAT',
        text,
        createdAt: now,
      };
      state.partnerTruckBidMessages.push(msg);

      const counterpartyId =
        req.auth!.companyId === bid.ownerCompanyId ? bid.requesterCompanyId : bid.ownerCompanyId;
      const notif = pushNotification(state, {
        role: 'TRANSPORTER',
        companyId: counterpartyId,
        title: `Message on ${bid.vehicleRegNo}`,
        body: `${actor?.name ?? 'Partner'}: ${text.slice(0, 90)}`,
        category: 'BID',
        targetUrl: '/transporter?tab=bids',
      });

      return { status: 201, msg, notif };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('truck-bid:message', out.msg);
    broadcastEvent('notification:new', out.notif);
    res.status(201).json(out.msg);
  });

  // HELP CENTER CHATBOT (SERVER-SIDE GEMINI API)
  app.post('/api/help/chat', async (req: Request, res: Response) => {
    const message = String(req.body?.message || '').trim().slice(0, 1000);
    const language = req.body?.language === 'hi' ? 'hi' : 'en';
    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];

    if (!message) {
      res.status(400).json({ message: 'Please enter a question for the Help Center assistant.' });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({
        message: 'GEMINI_API_KEY is not configured in server secrets. Check Settings > Secrets.',
      });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const contextText = history
        .map((m: { role?: string; text?: string }) => `${m.role === 'user' ? 'User' : 'Support'}: ${String(m.text || '').slice(0, 400)}`)
        .join('\n');

      const prompt = contextText ? `${contextText}\nUser: ${message}` : message;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction: `You are the Golden Wheels Roadlines Freight Help Desk Assistant for India's B2B freight marketplace.
Answer concisely and clearly in ${language === 'hi' ? 'Hindi (Devanagari script, simple transport terms)' : 'English'}.
Help users with:
1. Posting loads, live bidding, counteroffers, and accepting quotes.
2. Variable escrow advance deposit (agreed during bidding, 1%–100%, default 15%) & remaining POD balance escrow protection via Razorpay HMAC-verified webhooks.
3. Truck registration: adding Truck Owner Name & Mobile, Driver Name & Mobile, GPS 10 km proximity matching, and syncing with Parivahan (parivahan.gov.in) and MoRTH Sarathi (sarathi.parivahan.gov.in).
4. Admin KYC verification for Vahan RC, National Permits, Chassis Pencil-Rub, and Sarathi DL.
5. Trip tracking, QR Code driver scan view, POD upload, ratings/reviews, and disputes.
Keep responses practical, structured in 2–5 short sentences or bullet points.`,
        },
      });

      const reply = response.text?.trim() || 'No response generated.';
      res.json({ reply });
    } catch (err) {
      console.error('Help Center Gemini error:', err);
      res.status(502).json({
        message: 'Unable to reach Gemini support service right now. Please verify GEMINI_API_KEY or use the FAQ / Support Desk contact tabs.',
      });
    }
  });

  registerServiceConnectRoutes(app, {
    verifyDriverPassToken,
    pushNotification,
    getWebhookSecret,
  });
}
