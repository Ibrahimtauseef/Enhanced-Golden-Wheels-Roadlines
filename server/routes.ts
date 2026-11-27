import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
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
import { db } from './store';
import { INDIA_STATES_DIRECTORY } from '../src/data/indiaLocations';
import type {
  Bid,
  Booking,
  DatabaseState,
  DocType,
  DocumentRecord,
  Driver,
  DriverVerificationStatus,
  EwayBillStatus,
  ExpiryAlertItem,
  ExpiryAlertsResponse,
  ExpirySeverity,
  GpsRouteHistoryEntry,
  Load,
  NotificationItem,
  Review,
  Role,
  RoutePreference,
  TripMilestone,
  Vehicle,
  VehicleClassCode,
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
  'CHASSIS_RUB',
  'DRIVER_PHOTO',
  'TRUCK_PHOTO',
];
const PHOTO_ONLY_DOC_TYPES: DocType[] = ['DRIVER_PHOTO', 'TRUCK_PHOTO'];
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
  CHASSIS_RUB: 'Chassis Pencil-Rub Impression',
  DRIVER_PHOTO: 'Driver Live Photo / Portrait',
  TRUCK_PHOTO: 'Truck Photo (Registration & Body)',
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
  const materialFamilies = inferMaterialPreferredFamilies(load.material);

  const approvedVehicles = state.vehicles.filter((v) => v.kyc === 'APPROVED');

  const scored = approvedVehicles.map((v) => {
    const vFamily = inferTruckBodyFamily(v.category);
    const bodyTypeMatched =
      vFamily === requiredFamily ||
      v.category.toLowerCase() === load.vehicleType.toLowerCase() ||
      load.vehicleType.toLowerCase().includes(v.category.toLowerCase().split(' ')[0]);
    const capacityFit = v.capacityMt >= load.weightMt;
    const materialFit = materialFamilies.includes(vFamily);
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
      fitReasons.push(`${bodyFamilyLabel(vFamily)} matches ${load.vehicleType}`);
    } else {
      fitScore -= 12;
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
      fitScore += 12;
      fitReasons.unshift('Your verified fleet');
    }

    const canSeeContacts = viewerRole === 'ADMIN' || isOwnFleet;
    const driver = v.driverId ? state.drivers.find((d) => d.id === v.driverId) : undefined;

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
      ownerPhone: canSeeContacts ? v.ownerPhone : undefined,
      driverName: driver?.name ?? v.driverName,
      driverPhone: canSeeContacts ? (driver?.phone ?? v.driverPhone) : undefined,
      contactsLocked: !canSeeContacts,
    };
  });

  return scored
    .filter((t) => t.bodyTypeMatched || t.capacityFit || t.routeMatched || t.isOwnFleet)
    .sort((a, b) => {
      if (a.bodyTypeMatched !== b.bodyTypeMatched) return a.bodyTypeMatched ? -1 : 1;
      if (a.capacityFit !== b.capacityFit) return a.capacityFit ? -1 : 1;
      if (a.routeMatched !== b.routeMatched) return a.routeMatched ? -1 : 1;
      if (b.fitScore !== a.fitScore) return b.fitScore - a.fitScore;
      return (a.distanceFromSourceKm ?? 9999) - (b.distanceFromSourceKm ?? 9999);
    })
    .slice(0, limit);
}


function notifyMatchingTransporters(
  state: DatabaseState,
  load: Load
): Array<{ notification: NotificationItem; companyId: string; reasons: string[] }> {
  const transporterCompanyIds = Array.from(
    new Set(state.users.filter((u) => u.role === 'TRANSPORTER').map((u) => u.companyId))
  );
  const matches: Array<{ notification: NotificationItem; companyId: string; reasons: string[] }> = [];
  const loadOriginCoords = resolveHubCoords(load.originCity);
  const loadDestCoords = resolveHubCoords(load.destCity);

  for (const companyId of transporterCompanyIds) {
    const comp = state.companies.find((c) => c.id === companyId);
    const pref = state.routePreferences.find((p) => p.companyId === companyId);
    const fleet = state.vehicles.filter((v) => v.ownerId === companyId && v.kyc === 'APPROVED');
    const reasons: string[] = [];

    const primaryOrigin = (pref?.primaryOriginCity || comp?.primaryOriginCity || pref?.originCities[0] || '').trim();
    const primaryDest = (pref?.primaryDestCity || comp?.primaryDestCity || pref?.destCities[0] || '').trim();

    if (primaryOrigin && primaryDest) {
      if (
        load.originCity.toLowerCase() === primaryOrigin.toLowerCase() &&
        load.destCity.toLowerCase() === primaryDest.toLowerCase()
      ) {
        reasons.push(`Exact main route match (${primaryOrigin} → ${primaryDest})`);
      } else if (
        load.originCity.toLowerCase() === primaryDest.toLowerCase() &&
        load.destCity.toLowerCase() === primaryOrigin.toLowerCase()
      ) {
        reasons.push(`Return load for main route (${primaryOrigin} → ${primaryDest})`);
      }
    }

    // Check vehicle-level GPS route history & proximity (<= 50 km from loading point)
    if (fleet.length > 0) {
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
          reasons.push(
            distKm !== null
              ? `${v.regNo} (${distKm.toFixed(1)} km away) · ${corridorMatch.matchDetail}`
              : `${v.regNo} · ${corridorMatch.matchDetail}`
          );
          break;
        }
      }
    }

    if (reasons.length === 0 && pref) {
      const originHit = pref.originCities.some((c) => c.toLowerCase() === load.originCity.toLowerCase());
      const destHit = pref.destCities.some((c) => c.toLowerCase() === load.destCity.toLowerCase());
      if (originHit && destHit) {
        reasons.push(`Matches saved route preference (${load.originCity} → ${load.destCity})`);
      }
    }

    if (reasons.length > 0) {
      const notification = pushNotification(state, {
        role: 'TRANSPORTER',
        companyId,
        title: `Matched Load ${load.code}: ${load.originCity} → ${load.destCity}`,
        body: `${load.material} (${load.weightMt} MT · ₹${Math.round(load.budgetPaise / 100).toLocaleString('en-IN')}) — ${reasons[0]}`,
        category: 'MATCH',
        targetUrl: `/loads/${load.id}/negotiate`,
      });
      matches.push({ notification, companyId, reasons });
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
): Booking {
  const lockState = getBookingLockState(booking);
  const { ownerContactName, ownerPhone } = resolveBookingOwnerContact(state, booking, vehicle);
  const driverRecord = booking.driverId
    ? state.drivers.find((d) => d.id === booking.driverId)
    : undefined;
  const resolvedDriverPhone = booking.driverPhone ?? driverRecord?.phone ?? vehicle?.driverPhone;
  const resolvedDriverName = booking.driverName ?? driverRecord?.name ?? vehicle?.driverName;

  const isOwningTransporter =
    viewerRole === 'TRANSPORTER' &&
    (booking.transporterCompanyId
      ? booking.transporterCompanyId === viewerCompanyId
      : vehicle?.ownerId === viewerCompanyId);

  const canRevealNumbers = lockState.unlocked || viewerRole === 'ADMIN' || isOwningTransporter;

  if (canRevealNumbers) {
    return {
      ...booking,
      driverName: resolvedDriverName,
      driverPhone: resolvedDriverPhone,
      ownerContactName,
      ownerPhone,
      contactsUnlocked: lockState.unlocked,
      contactsLockReason: lockState.reason,
    };
  }

  return {
    ...booking,
    driverName: resolvedDriverName,
    driverPhone: undefined,
    ownerContactName,
    ownerPhone: undefined,
    contactsUnlocked: false,
    contactsLockReason: lockState.reason,
  };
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

function processRazorpayCapture(rawBody: Buffer, signature: string): { ok: boolean; duplicate?: boolean; bookingId?: string; message?: string; notif?: NotificationItem } {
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
      state.escrowEntries.unshift({
        id: `esc-${crypto.randomUUID().slice(0, 8)}`,
        bookingId: booking.id,
        bookingCode: booking.code,
        type: 'DEPOSIT',
        amountPaise: booking.advancePaise,
        paymentRef: payment.id,
        note: `${advPct}% advance deposit verified via Razorpay HMAC webhook`,
        createdAt: new Date().toISOString(),
      });

      const load = state.loads.find((l) => l.id === booking.loadId);
      const hasTrip = state.trips.some((t) => t.bookingId === booking.id);
      if (!hasTrip && booking.vehicleId) {
        state.trips.unshift({
          id: `trip-${crypto.randomUUID().slice(0, 8)}`,
          bookingId: booking.id,
          vehicleId: booking.vehicleId,
          etaText: 'Awaiting dispatch start',
          milestones: [
            { key: 'LOADED', label: 'Loaded at Origin', location: load?.originCity ?? 'Origin' },
            { key: 'IN_TRANSIT', label: 'In Transit', location: 'National Highway Corridor' },
            { key: 'BORDER_CROSSED', label: 'Crossed State Border', location: 'Interstate Checkpost' },
            { key: 'AT_DESTINATION', label: 'Reached Destination City', location: load?.destCity ?? 'Destination' },
            { key: 'DELIVERED', label: 'Delivered & POD Signed', location: load?.destAddress ?? 'Consignee Gate' },
          ],
          pings: [],
        });
      }

      const vehicle = booking.vehicleId
        ? state.vehicles.find((v) => v.id === booking.vehicleId)
        : undefined;
      const transporterCompId = booking.transporterCompanyId ?? vehicle?.ownerId;

      const notif = pushNotification(state, {
        role: 'TRANSPORTER',
        companyId: transporterCompId,
        title: `${advPct}% Escrow funded for ${booking.code}`,
        body: booking.ownerAccepted
          ? `Advance of ₹${Math.round(booking.advancePaise / 100).toLocaleString('en-IN')} captured. Driver & Fleet Owner contacts unlocked for Consignor; start dispatch.`
          : `Advance of ₹${Math.round(booking.advancePaise / 100).toLocaleString('en-IN')} captured. Driver & Fleet Owner contacts unlocked for Consignor; confirm conditions & assign truck in Dispatch.`,
        category: 'ESCROW',
        targetUrl: '/transporter/dispatch',
      });

      if (load) {
        pushNotification(state, {
          role: 'CONSIGNOR',
          companyId: load.consignorId,
          title: `Payment verified & Driver/Owner numbers unlocked (${booking.code})`,
          body: `${advPct}% Escrow advance captured. Fleet Owner & Driver mobile numbers are now unlocked on Checkout, Load Details & Live Tracking.`,
          category: 'ESCROW',
          targetUrl: `/bookings/${booking.id}/checkout`,
        });
      }

      return { ok: true, duplicate: false, bookingId: booking.id, notif };
    });
    return out;
  }

export function registerRoutes(app: Express) {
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
        if (!['CONSIGNOR', 'TRANSPORTER'].includes(role)) {
          return { status: 400, error: 'New accounts can register as CONSIGNOR or TRANSPORTER.' };
        }
        isNewUser = true;
        const now = new Date().toISOString();
        const compId = `comp-${crypto.randomUUID().slice(0, 8)}`;
        const resolvedDest =
          role === 'TRANSPORTER' ? primaryDestCity || undefined : primaryDestCity || undefined;
        state.companies.push({
          id: compId,
          name: companyName || (role === 'CONSIGNOR' ? 'New Consignor Enterprise' : 'New Fleet Partner'),
          gstin,
          pan: gstin.length >= 12 ? gstin.slice(2, 12) : '',
          city,
          primaryOriginCity: city,
          primaryDestCity: resolvedDest,
          kyc: 'APPROVED',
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
            updatedAt: now,
          });
        }
        user = {
          id: `user-${crypto.randomUUID().slice(0, 8)}`,
          phone,
          name: name || (role === 'TRANSPORTER' ? 'Fleet Partner' : 'Marketplace Partner'),
          role,
          companyId: compId,
          otpVerifiedAt: now,
          createdAt: now,
        };
        state.users.push(user);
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
      return {
        ...l,
        consignorRating: consignor?.rating ?? 4.8,
        bidCount: state.bids.filter((b) => b.loadId === l.id).length,
        myLatestBid: state.bids.find(
          (b) => b.loadId === l.id && b.transporterId === req.auth!.sub
        ),
        recommendedBodySummary: `${bodyFamilyLabel(reqFamily)} (${l.weightMt} MT min)`,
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

  // INTELLIGENT TRANSPORTER LOAD SEARCH (Source -> Destination + Material + Truck Body + Recommended Trucks)
  app.get('/api/transporter/find-loads', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const originCity = String(req.query.originCity || req.query.origin || '').trim();
    const destCity = String(req.query.destCity || req.query.dest || '').trim();
    const vehicleType = String(req.query.vehicleType || 'all').trim();
    const material = String(req.query.material || '').trim();
    const minWeight = Number(req.query.minWeight || 0);
    const dateFromRaw = String(req.query.dateFrom || '').trim();
    const dateToRaw = String(req.query.dateTo || '').trim();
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
      let score = 30;
      const matchReasons: string[] = [];

      if (oLower && dLower) {
        if (originMatches && destMatches) {
          routeMatchType = 'EXACT_ROUTE';
          score += 52;
          matchReasons.push(`Direct route match: ${load.originCity} → ${load.destCity}`);
        } else if (reverseMatches) {
          routeMatchType = 'RETURN_CORRIDOR';
          score += 34;
          matchReasons.push(`Return-trip load: ${load.originCity} → ${load.destCity}`);
        } else if (originMatches) {
          routeMatchType = 'ORIGIN_NEARBY';
          score += 18;
          matchReasons.push(`Origin match near ${originCity} (dest: ${load.destCity})`);
        } else if (destMatches) {
          routeMatchType = 'DEST_MATCH';
          score += 14;
          matchReasons.push(`Drops at ${load.destCity}`);
        }
      } else if (oLower && originMatches) {
        routeMatchType = 'ORIGIN_NEARBY';
        score += 38;
        matchReasons.push(`Pickup from ${load.originCity}`);
      } else if (dLower && destMatches) {
        routeMatchType = 'DEST_MATCH';
        score += 35;
        matchReasons.push(`Unloading at ${load.destCity}`);
      } else {
        matchReasons.push(`Active corridor: ${load.originCity} → ${load.destCity}`);
      }

      if (mLower && load.material.toLowerCase().includes(mLower)) {
        score += 12;
        matchReasons.push(`Cargo match: ${load.material}`);
      }
      if (vehicleType && vehicleType.toLowerCase() !== 'all') {
        score += 10;
        matchReasons.push(`Body requirement: ${load.vehicleType}`);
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
      return {
        load: {
          ...load,
          consignorRating: consignor?.rating ?? 4.8,
          bidCount: state.bids.filter((b) => b.loadId === load.id).length,
          myLatestBid: state.bids.find(
            (b) => b.loadId === load.id && b.transporterId === req.auth!.sub
          ),
        },
        matchScore: Math.min(99, score),
        routeMatchType,
        matchReasons,
        recommendedBodySummary: `${bodyFamilyLabel(reqFamily)} · ${load.weightMt} MT min`,
        recommendedTrucks,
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
      if (sort === 'closest') return a.load.distanceKm - b.load.distanceKm;
      if (sort === 'newest') return b.load.createdAt.localeCompare(a.load.createdAt);
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
      return b.load.budgetPaise - a.load.budgetPaise;
    });

    const exactRouteCount = finalItems.filter((i) => i.routeMatchType === 'EXACT_ROUTE').length;
    res.json({
      originCity,
      destCity,
      vehicleType,
      material,
      exactRouteCount,
      totalCount: finalItems.length,
      fallbackUsed,
      items: finalItems,
    });
  });

  app.get('/api/loads/mine', requireAuth, requireRole('CONSIGNOR', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const items =
      req.auth!.role === 'ADMIN'
        ? state.loads
        : state.loads.filter((l) => l.consignorId === req.auth!.companyId);

    const enriched = items.map((l) => {
      const loadBids = state.bids.filter((b) => b.loadId === l.id);
      const booking = state.bookings.find((bk) => bk.loadId === l.id);
      const trip = booking ? state.trips.find((t) => t.bookingId === booking.id) : undefined;
      return {
        ...l,
        bidCount: loadBids.length,
        pendingBidCount: loadBids.filter((b) => b.status === 'PENDING').length,
        bookingId: booking?.id,
        bookingCode: booking?.code,
        advancePaid: booking?.advancePaid ?? false,
        advancePercent: booking ? bookingAdvancePercent(booking) : undefined,
        tripId: trip?.id,
      };
    });
    res.json(enriched);
  });

  app.get('/api/loads/:id', requireAuth, (req: AuthedRequest, res: Response) => {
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
    const bids = state.bids
      .filter((b) => b.loadId === load.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((b) => {
        const u = state.users.find((usr) => usr.id === b.transporterId);
        const comp = u ? state.companies.find((c) => c.id === u.companyId) : undefined;
        return {
          ...b,
          transporterRating: comp?.rating ?? b.transporterRating,
          transporterReviewCount: comp?.reviewCount ?? 0,
        };
      });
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
    res.json({ load, bids, booking, tripId: trip?.id, marketBenchmark });
  });

  app.post('/api/loads', requireAuth, requireRole('CONSIGNOR', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const {
      originCity,
      originAddress,
      destCity,
      destAddress,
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
        originCity: String(originCity).trim(),
        originAddress: String(originAddress || originCity).trim(),
        destCity: String(destCity).trim(),
        destAddress: String(destAddress || destCity).trim(),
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
        broadcastEvent('load:matched', {
          load: result.load,
          companyId: m.companyId,
          reasons: m.reasons,
        });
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
      broadcastEvent('load:matched', {
        load: out.load,
        companyId: m.companyId,
        reasons: m.reasons,
      });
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
    const note = req.body?.note ? String(req.body.note).trim() : undefined;
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
      res.status(400).json({ message: 'Positive integer paise bid amount required.' });
      return;
    }
    if (!advParsed.ok) {
      res.status(400).json({ message: advParsed.message });
      return;
    }

    const out = db.transaction((state) => {
      const company = state.companies.find((c) => c.id === req.auth!.companyId);
      if (!company || company.kyc !== 'APPROVED') {
        return { status: 403, message: 'Company KYC must be APPROVED before placing bids.' };
      }
      const load = state.loads.find((l) => l.id === req.params.id);
      if (!load) return { status: 404, message: 'Load not found.' };
      if (load.status !== 'OPEN' && load.status !== 'NEGOTIATING') {
        return { status: 409, message: 'Load is no longer accepting bids.' };
      }
      load.status = 'NEGOTIATING';
      const bid: Bid = {
        id: `bid-${crypto.randomUUID().slice(0, 8)}`,
        loadId: load.id,
        transporterId: req.auth!.sub,
        transporterName: company.name,
        transporterRating: company.rating,
        proposedByRole: 'TRANSPORTER',
        amountPaise,
        advancePercent: advParsed.value,
        status: 'PENDING',
        note,
        createdAt: new Date().toISOString(),
      };
      state.bids.push(bid);
      const notif = pushNotification(state, {
        role: 'CONSIGNOR',
        companyId: load.consignorId,
        title: `New bid on ${load.code}`,
        body: `${company.name} quoted ₹${Math.round(amountPaise / 100).toLocaleString('en-IN')} (${advParsed.value}% advance) (${load.originCity} → ${load.destCity}).`,
        category: 'BID',
        targetUrl: `/loads/${load.id}/negotiate`,
      });
      return { status: 201, bid, notif };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('bid:new', out.bid);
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
    const note = req.body?.note ? String(req.body.note).trim() : undefined;
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
      res.status(400).json({ message: 'Valid counteroffer amount required.' });
      return;
    }
    if (advParsed && !advParsed.ok) {
      res.status(400).json({ message: advParsed.message });
      return;
    }

    const out = db.transaction((state) => {
      const parent = state.bids.find((b) => b.id === req.params.id);
      if (!parent) return { status: 404, message: 'Bid not found.' };
      const load = state.loads.find((l) => l.id === parent.loadId);
      if (!load) return { status: 404, message: 'Load not found.' };
      if (load.status !== 'OPEN' && load.status !== 'NEGOTIATING') {
        return { status: 409, message: 'Load negotiation is closed.' };
      }
      if (req.auth!.role === 'CONSIGNOR' && load.consignorId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.' };
      }
      if (req.auth!.role === 'TRANSPORTER' && parent.transporterId !== req.auth!.sub) {
        return { status: 403, message: 'Forbidden.' };
      }

      const counterAdvancePercent = advParsed ? advParsed.value : (parent.advancePercent ?? 15);
      parent.status = 'COUNTERED';
      load.status = 'NEGOTIATING';
      const counter: Bid = {
        id: `bid-${crypto.randomUUID().slice(0, 8)}`,
        loadId: load.id,
        transporterId: parent.transporterId,
        transporterName: parent.transporterName,
        transporterRating: parent.transporterRating,
        proposedByRole: req.auth!.role === 'CONSIGNOR' ? 'CONSIGNOR' : 'TRANSPORTER',
        amountPaise,
        advancePercent: counterAdvancePercent,
        status: 'PENDING',
        parentBidId: parent.id,
        note,
        createdAt: new Date().toISOString(),
      };
      state.bids.push(counter);

      const transporterUser = state.users.find((u) => u.id === parent.transporterId);
      const notif = pushNotification(state, {
        role: req.auth!.role === 'CONSIGNOR' ? 'TRANSPORTER' : 'CONSIGNOR',
        companyId: req.auth!.role === 'CONSIGNOR' ? transporterUser?.companyId : load.consignorId,
        title: `Counteroffer on ${load.code}`,
        body: `New counter of ₹${Math.round(amountPaise / 100).toLocaleString('en-IN')} (${counterAdvancePercent}% advance) on ${load.originCity} → ${load.destCity}.`,
        category: 'BID',
        targetUrl: `/loads/${load.id}/negotiate`,
      });
      return { status: 201, bid: counter, notif };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('bid:new', out.bid);
    broadcastEvent('notification:new', out.notif);
    res.status(201).json(out.bid);
  });

  app.post('/api/bids/:id/accept', requireAuth, requireRole('CONSIGNOR', 'TRANSPORTER'), (req: AuthedRequest, res: Response) => {
    const conditionsNote = req.body?.conditionsNote
      ? String(req.body.conditionsNote).trim().slice(0, 300)
      : undefined;

    const out = db.transaction((state) => {
      const bid = state.bids.find((b) => b.id === req.params.id);
      if (!bid) return { status: 404, message: 'Bid not found.' };
      if (bid.status !== 'PENDING') {
        return { status: 409, message: 'Only pending offers can be accepted.' };
      }
      const load = state.loads.find((l) => l.id === bid.loadId);
      if (!load) return { status: 404, message: 'Load not found.' };
      if (load.status !== 'OPEN' && load.status !== 'NEGOTIATING') {
        return { status: 409, message: 'Load is already booked or closed.' };
      }

      const transporterUser = state.users.find((u) => u.id === bid.transporterId);
      const transporterCompanyId = transporterUser?.companyId;

      if (req.auth!.role === 'CONSIGNOR') {
        if (load.consignorId !== req.auth!.companyId) {
          return { status: 403, message: 'Forbidden.' };
        }
        if (bid.proposedByRole === 'CONSIGNOR') {
          return {
            status: 400,
            message: 'Wait for the Fleet Owner to accept your counteroffer or direct quote.',
          };
        }
      } else {
        // TRANSPORTER accepting a Consignor offer/counteroffer
        const matchesUser =
          bid.transporterId === req.auth!.sub ||
          (transporterCompanyId && transporterCompanyId === req.auth!.companyId);
        if (!matchesUser) {
          return { status: 403, message: 'Forbidden: bid belongs to another transporter.' };
        }
        if (bid.proposedByRole !== 'CONSIGNOR') {
          return {
            status: 400,
            message: 'Wait for the Consignor to accept your bid, or counteroffer.',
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
      const booking: Booking = {
        id: `bk-${crypto.randomUUID().slice(0, 8)}`,
        code: `BK-2026-${seq}`,
        loadId: load.id,
        transporterCompanyId,
        transporterUserId: bid.transporterId,
        agreedPaise,
        advancePercent,
        advancePaise,
        balancePaise,
        advancePaid: false,
        balanceReleased: false,
        ownerAccepted: ownerAcceptedImmediately,
        ownerAcceptedAt: ownerAcceptedImmediately ? now : undefined,
        ownerAcceptedBy: ownerAcceptedImmediately ? req.auth!.sub : undefined,
        ownerConditionsNote: ownerAcceptedImmediately
          ? conditionsNote || 'Accepted Consignor bidding price & corridor booking conditions.'
          : undefined,
        createdAt: now,
      };
      state.bookings.unshift(booking);

      const notif = ownerAcceptedImmediately
        ? pushNotification(state, {
            role: 'CONSIGNOR',
            companyId: load.consignorId,
            title: `Fleet Owner accepted ${booking.code} — Pay ${advancePercent}% Advance`,
            body: `${bid.transporterName} accepted ₹${Math.round(agreedPaise / 100).toLocaleString('en-IN')} & conditions. Complete ${advancePercent}% escrow advance to unlock Owner & Driver numbers.`,
            category: 'BID',
            targetUrl: `/bookings/${booking.id}/checkout`,
          })
        : pushNotification(state, {
            role: 'TRANSPORTER',
            companyId: transporterCompanyId,
            title: `Quote accepted for ${booking.code} (${advancePercent}% Advance) — Owner confirmation needed`,
            body: `Consignor accepted ₹${Math.round(agreedPaise / 100).toLocaleString('en-IN')} (${advancePercent}% advance) for ${load.originCity} → ${load.destCity}. Confirm price & conditions in Dispatch.`,
            category: 'BID',
            targetUrl: '/transporter/dispatch',
          });

      const safeBooking = sanitizeBookingForViewer(
        state,
        booking,
        undefined,
        req.auth!.role,
        req.auth!.companyId
      );
      return { status: 201, booking: safeBooking, bid, notif };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('booking:updated', { bookingId: out.booking.id });
    broadcastEvent('notification:new', out.notif);
    res.status(201).json({ booking: out.booking, bid: out.bid });
  });

  app.post('/api/bids/:id/reject', requireAuth, requireRole('CONSIGNOR', 'TRANSPORTER'), (req: AuthedRequest, res: Response) => {
    const out = db.transaction((state) => {
      const bid = state.bids.find((b) => b.id === req.params.id);
      if (!bid) return { status: 404, message: 'Bid not found.' };
      const load = state.loads.find((l) => l.id === bid.loadId);
      if (!load) return { status: 404, message: 'Load not found.' };
      if (req.auth!.role === 'CONSIGNOR' && load.consignorId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.' };
      }
      if (req.auth!.role === 'TRANSPORTER') {
        const u = state.users.find((usr) => usr.id === bid.transporterId);
        if (bid.transporterId !== req.auth!.sub && u?.companyId !== req.auth!.companyId) {
          return { status: 403, message: 'Forbidden.' };
        }
      }
      bid.status = 'REJECTED';
      return { status: 200, bid };
    });
    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('bid:new', out.bid);
    res.json(out.bid);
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
      const drvCheck = evaluateServerDriverEligibility(driver, vehicle);
      if (!drvCheck.ok) {
        return { status: 400, message: drvCheck.message! };
      }

      booking.transporterCompanyId = vehicle.ownerId;
      booking.ownerContactName = vehicle.ownerContactName;
      booking.ownerPhone = vehicle.ownerPhone;
      booking.driverId = driver.id;
      booking.vehicleId = vehicle.id;
      booking.driverName = driver.name;
      booking.driverPhone = driver.phone;

      if (acceptConditions && !booking.ownerAccepted) {
        const now = new Date().toISOString();
        booking.ownerAccepted = true;
        booking.ownerAcceptedAt = now;
        booking.ownerAcceptedBy = req.auth!.sub;
        booking.ownerConditionsNote =
          conditionsNote ||
          'Fleet Owner accepted final bidding price & dispatch conditions during vehicle assignment.';
      }

      const existingTrip = state.trips.find((t) => t.bookingId === booking.id);
      if (existingTrip) {
        existingTrip.vehicleId = vehicle.id;
      } else {
        const load = state.loads.find((l) => l.id === booking.loadId);
        state.trips.unshift({
          id: `trip-${crypto.randomUUID().slice(0, 8)}`,
          bookingId: booking.id,
          vehicleId: vehicle.id,
          etaText: 'Awaiting advance payment & dispatch start',
          milestones: [
            { key: 'LOADED', label: 'Loaded at Origin', location: load?.originCity ?? 'Origin' },
            { key: 'IN_TRANSIT', label: 'In Transit', location: 'National Highway Corridor' },
            { key: 'BORDER_CROSSED', label: 'Crossed State Border', location: 'Interstate Checkpost' },
            { key: 'AT_DESTINATION', label: 'Reached Destination City', location: load?.destCity ?? 'Destination' },
            { key: 'DELIVERED', label: 'Delivered & POD Signed', location: load?.destAddress ?? 'Consignee Gate' },
          ],
          pings: [],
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
      };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('booking:updated', { bookingId: out.booking.id });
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
    if (result.notif) broadcastEvent('notification:new', result.notif);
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
    if (result.notif) broadcastEvent('notification:new', result.notif);
    res.json({ captured: true, duplicate: result.duplicate ?? false, paymentId });
  });

  // FIND TRUCKS DIRECTORY (Consignor & Admin)
  app.get('/api/trucks', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const city = String(req.query.city || '').toLowerCase().trim();
    const dest = String(req.query.dest || '').toLowerCase().trim();
    const vehicleType = String(req.query.vehicleType || '').toLowerCase().trim();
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

    let items = state.vehicles.filter((v) => v.kyc === 'APPROVED' && v.isAvailable === true);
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
      items = items.filter((v) => v.category.toLowerCase().includes(vehicleType));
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
    const minCapacity = Number(req.query.minCapacity || 0);

    const originCoords = resolveHubCoords(originCity, qLat, qLng);
    if (!originCoords) {
      res.status(400).json({ message: `Unable to resolve GPS coordinates for "${originCity}".` });
      return;
    }
    const destCoords = destCity ? resolveHubCoords(destCity) : null;

    const candidates = state.vehicles
      .filter((v) => v.kyc === 'APPROVED' && typeof v.currentLat === 'number' && typeof v.currentLng === 'number')
      .filter((v) => (minCapacity > 0 ? v.capacityMt >= minCapacity : true))
      .map((v) => {
        const company = state.companies.find((c) => c.id === v.ownerId);
        const driver = v.driverId ? state.drivers.find((d) => d.id === v.driverId) : undefined;
        const reqClass = v.requiredDriverClass ?? inferRequiredClass(v.category, v.capacityMt);
        const distKm = haversineKm(originCoords[0], originCoords[1], v.currentLat!, v.currentLng!);
        const bodyMatches =
          !vehicleType ||
          vehicleType === 'all' ||
          v.category.toLowerCase().includes(vehicleType.split(' ')[0]);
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
      trucks: resultTrucks,
      fallbackUsed,
    });
  });

  app.post('/api/loads/:id/quote-truck', requireAuth, requireRole('CONSIGNOR', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const vehicleId = String(req.body?.vehicleId || '');
    const amountPaise = Math.round(Number(req.body?.amountPaise));
    const advParsed = parseAdvancePercent(req.body?.advancePercent, 15);
    const note = String(req.body?.note || '').trim();
    if (!vehicleId || !Number.isInteger(amountPaise) || amountPaise <= 0) {
      res.status(400).json({ message: 'Vehicle ID and positive integer paise quotation amount required.' });
      return;
    }
    if (!advParsed.ok) {
      res.status(400).json({ message: advParsed.message });
      return;
    }

    const out = db.transaction((state) => {
      const load = state.loads.find((l) => l.id === req.params.id);
      if (!load) return { status: 404, message: 'Load not found.' };
      if (req.auth!.role === 'CONSIGNOR' && load.consignorId !== req.auth!.companyId) {
        return { status: 403, message: 'Forbidden.' };
      }
      if (load.status !== 'OPEN' && load.status !== 'NEGOTIATING') {
        return { status: 409, message: 'Load is already booked or closed.' };
      }
      const vehicle = state.vehicles.find((v) => v.id === vehicleId);
      if (!vehicle) return { status: 404, message: 'Vehicle not found.' };

      const ownerUser = state.users.find((u) => u.companyId === vehicle.ownerId && u.role === 'TRANSPORTER');
      const ownerCompany = state.companies.find((c) => c.id === vehicle.ownerId);
      load.status = 'NEGOTIATING';

      const bid: Bid = {
        id: `bid-${crypto.randomUUID().slice(0, 8)}`,
        loadId: load.id,
        transporterId: ownerUser?.id ?? 'user-transporter-1',
        transporterName: ownerCompany?.name ?? vehicle.ownerName,
        transporterRating: ownerCompany?.rating ?? 4.8,
        proposedByRole: 'CONSIGNOR',
        amountPaise,
        advancePercent: advParsed.value,
        status: 'PENDING',
        note:
          note ||
          `Direct consignor quotation to nearby truck ${vehicle.regNo} (Owner: ${
            vehicle.ownerContactName || vehicle.ownerName
          }, ${vehicle.ownerPhone || ''})`,
        createdAt: new Date().toISOString(),
      };
      state.bids.push(bid);

      const notif = pushNotification(state, {
        role: 'TRANSPORTER',
        companyId: vehicle.ownerId,
        title: `Direct truck quotation for ${vehicle.regNo}`,
        body: `${load.consignorName} offered ₹${Math.round(amountPaise / 100).toLocaleString('en-IN')} (${advParsed.value}% advance) on ${load.originCity} → ${load.destCity} (${load.code}).`,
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
        createdAt: new Date().toISOString(),
      });

      return { status: 201, bid, notif, vehicle };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('bid:new', out.bid);
    broadcastEvent('notification:new', out.notif);
    res.status(201).json({ bid: out.bid, vehicle: out.vehicle });
  });

  // VEHICLES & DOCUMENTS (Transporter)
  app.get('/api/vehicles', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const items =
      req.auth!.role === 'ADMIN'
        ? state.vehicles
        : state.vehicles.filter((v) => v.ownerId === req.auth!.companyId);

    const enriched = items.map((v) => ({
      ...v,
      chassisMasked: maskId(v.chassisNo, 4, 4),
      documents: state.documents.filter((d) => d.vehicleId === v.id),
    }));
    res.json(enriched);
  });

  app.get('/api/vehicles/:id', requireAuth, (req: AuthedRequest, res: Response) => {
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
    const documents = state.documents.filter((d) => d.vehicleId === vehicle.id);
    res.json({
      vehicle: { ...vehicle, chassisMasked: maskId(vehicle.chassisNo, 4, 4) },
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
        isAvailable: adminApproved && Boolean(listAvailable),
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

      const isAvailable = Boolean(req.body?.isAvailable);
      if (isAvailable && vehicle.kyc !== 'APPROVED') {
        return { status: 400, message: 'Only KYC APPROVED vehicles can be listed in the Find Trucks directory.' };
      }

      vehicle.isAvailable = isAvailable;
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
      if (req.body?.preferredDest) vehicle.preferredDest = String(req.body.preferredDest).trim();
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
      if (consentAccepted) {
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
    });
  });

  app.get('/api/trips/:id/invoice', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const compiled = compileTripInvoice(state, req.params.id, req.auth!.role);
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

  app.get('/api/trips/:id/invoice.pdf', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const compiled = compileTripInvoice(state, req.params.id, req.auth!.role);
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
      const milestoneKey = req.body?.milestoneKey as TripMilestone['key'] | undefined;
      if (milestoneKey) {
        const ms = trip.milestones.find((m) => m.key === milestoneKey);
        if (ms && !ms.completedAt) {
          ms.completedAt = new Date().toISOString();
          ms.location = locationLabel;
        }
      }
      return { status: 201, ping, trip };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('trip:ping', { tripId: out.trip.id, ping: out.ping, trip: out.trip });
    res.status(201).json(out.ping);
  });

  app.post('/api/trips/:id/deliver', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const receiverName = String(req.body?.receiverName || '').trim();
    const podFileKey = String(req.body?.podFileKey || 'pod-signed-delivery.pdf').trim();
    if (!receiverName) {
      res.status(400).json({ message: 'Consignee receiver name is required for POD.' });
      return;
    }

    const out = db.transaction((state) => {
      const trip = state.trips.find((t) => t.id === req.params.id);
      if (!trip) return { status: 404, message: 'Trip not found.' };
      const booking = state.bookings.find((bk) => bk.id === trip.bookingId);
      const load = booking ? state.loads.find((l) => l.id === booking.loadId) : undefined;
      const now = new Date().toISOString();

      trip.deliveredAt = now;
      trip.receiverName = receiverName;
      trip.podFileKey = podFileKey;
      trip.etaText = 'Delivered · POD Uploaded';
      for (const m of trip.milestones) {
        if (!m.completedAt) m.completedAt = now;
      }
      if (load && load.status !== 'DISPUTED') {
        load.status = 'DELIVERED';
      }
      const vehicle = state.vehicles.find((v) => v.id === trip.vehicleId);
      if (vehicle && load) {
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
        fileKey: podFileKey,
        tripId: trip.id,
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
    res.json({
      entries: state.escrowEntries,
      bidAudit,
      bookings: state.bookings,
    });
  });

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

  // AUTOMATED LOAD-MATCHING SUGGESTIONS FOR TRANSPORTERS
  app.get('/api/transporter/recommended-loads', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const companyId = req.auth!.companyId;
    const comp = state.companies.find((c) => c.id === companyId);
    const allOwnedFleet = state.vehicles.filter((v) => v.ownerId === companyId);
    const fleet = allOwnedFleet.filter((v) => v.kyc === 'APPROVED');
    const pref = state.routePreferences.find((p) => p.companyId === companyId);

    // Build directed corridor signals from registration, preferences, fleet lanes, and trip/bid history
    const routeFrequency = new Map<string, { origin: string; dest: string; weight: number }>();
    const addCorridorSignal = (origin: string, dest: string, weight: number) => {
      const o = origin.trim();
      const d = dest.trim();
      if (!o || !d || d.toLowerCase() === 'any corridor') return;
      const key = `${o.toLowerCase()}->${d.toLowerCase()}`;
      const existing = routeFrequency.get(key);
      if (existing) {
        existing.weight += weight;
      } else {
        routeFrequency.set(key, { origin: o, dest: d, weight });
      }
    };

    const explicitOrigin = (pref?.primaryOriginCity || comp?.primaryOriginCity || '').trim();
    const explicitDest = (pref?.primaryDestCity || comp?.primaryDestCity || '').trim();
    if (explicitOrigin && explicitDest) {
      addCorridorSignal(explicitOrigin, explicitDest, 5);
    }

    for (const v of allOwnedFleet) {
      if (v.availableCity && v.preferredDest) {
        addCorridorSignal(v.availableCity, v.preferredDest, 2);
      }
    }

    const recentRoutes = new Set<string>();
    const recentCities = new Set<string>();
    for (const t of state.trips) {
      const veh = state.vehicles.find((v) => v.id === t.vehicleId);
      if (veh?.ownerId !== companyId) continue;
      const bk = state.bookings.find((b) => b.id === t.bookingId);
      const ld = bk ? state.loads.find((l) => l.id === bk.loadId) : undefined;
      if (ld) {
        recentRoutes.add(`${ld.originCity.toLowerCase()}->${ld.destCity.toLowerCase()}`);
        recentCities.add(ld.originCity.toLowerCase());
        recentCities.add(ld.destCity.toLowerCase());
        addCorridorSignal(ld.originCity, ld.destCity, 3);
      }
    }
    for (const b of state.bids) {
      if (b.transporterId !== req.auth!.sub) continue;
      const ld = state.loads.find((l) => l.id === b.loadId);
      if (ld) {
        recentRoutes.add(`${ld.originCity.toLowerCase()}->${ld.destCity.toLowerCase()}`);
        recentCities.add(ld.originCity.toLowerCase());
        addCorridorSignal(ld.originCity, ld.destCity, 1);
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

    const openLoads = state.loads.filter((l) => l.status === 'OPEN' || l.status === 'NEGOTIATING');
    const suggestions = openLoads
      .map((load) => {
        let score = 0;
        const reasons: string[] = [];
        let matchedVehicleRegNo: string | undefined;
        let corridorMatchType:
          | 'EXACT_PRIMARY'
          | 'RETURN_CORRIDOR'
          | 'HISTORY_EXACT'
          | 'PREFERENCE'
          | 'CITY_ONLY'
          | undefined;

        const originLower = load.originCity.toLowerCase();
        const destLower = load.destCity.toLowerCase();
        const routeKey = `${originLower}->${destLower}`;
        const reverseKey = `${destLower}->${originLower}`;

        if (primaryOriginLower && primaryDestLower) {
          if (originLower === primaryOriginLower && destLower === primaryDestLower) {
            score += 45;
            corridorMatchType = 'EXACT_PRIMARY';
            reasons.push(`Exact main route match (${predictedPrimaryRoute})`);
          } else if (originLower === primaryDestLower && destLower === primaryOriginLower) {
            score += 32;
            corridorMatchType = 'RETURN_CORRIDOR';
            reasons.push(`Return load for main route (${predictedPrimaryRoute})`);
          }
        }

        const matchingTruck = fleet.find((v) => {
          const vWord = v.category.toLowerCase().split(' ')[0];
          const loadWord = load.vehicleType.toLowerCase();
          return (
            (loadWord.includes(vWord) || v.category.toLowerCase() === loadWord) &&
            v.capacityMt >= load.weightMt
          );
        });
        if (matchingTruck) {
          score += 30;
          matchedVehicleRegNo = matchingTruck.regNo;
          reasons.push(`Fleet fit: ${matchingTruck.regNo} (${matchingTruck.category}, ${matchingTruck.capacityMt} MT)`);
        }

        const exactLaneTruck = fleet.find(
          (v) =>
            (v.availableCity || '').toLowerCase() === originLower &&
            (v.preferredDest || '').toLowerCase() === destLower
        );
        if (exactLaneTruck) {
          score += 20;
          matchedVehicleRegNo = matchedVehicleRegNo ?? exactLaneTruck.regNo;
          corridorMatchType = corridorMatchType ?? 'EXACT_PRIMARY';
          reasons.push(`${exactLaneTruck.regNo} assigned to ${load.originCity} → ${load.destCity}`);
        } else {
          const nearFleet = fleet.find(
            (v) => (v.availableCity || '').toLowerCase() === originLower
          );
          if (nearFleet) {
            score += 18;
            matchedVehicleRegNo = matchedVehicleRegNo ?? nearFleet.regNo;
            reasons.push(`${nearFleet.regNo} ready near ${load.originCity}`);
          }
        }

        if (recentRoutes.has(routeKey)) {
          score += 22;
          corridorMatchType = corridorMatchType ?? 'HISTORY_EXACT';
          reasons.push(`Frequent corridor history: ${load.originCity} → ${load.destCity}`);
        } else if (recentRoutes.has(reverseKey)) {
          score += 16;
          corridorMatchType = corridorMatchType ?? 'RETURN_CORRIDOR';
          reasons.push(`Return corridor for past route: ${load.destCity} → ${load.originCity}`);
        } else if (recentCities.has(originLower)) {
          score += 10;
          corridorMatchType = corridorMatchType ?? 'CITY_ONLY';
          reasons.push(`Past dispatch activity in ${load.originCity}`);
        }

        if (pref) {
          const matchesPrefOrigin = pref.originCities.some((c) => c.toLowerCase() === originLower);
          const matchesPrefDest = pref.destCities.some((c) => c.toLowerCase() === destLower);
          if (matchesPrefOrigin && matchesPrefDest) {
            score += 20;
            corridorMatchType = corridorMatchType ?? 'PREFERENCE';
            reasons.push(`Matches saved route (${load.originCity} → ${load.destCity})`);
          } else if (matchesPrefOrigin || matchesPrefDest) {
            score += 10;
            corridorMatchType = corridorMatchType ?? 'CITY_ONLY';
            reasons.push(`Matches saved ${matchesPrefOrigin ? 'origin' : 'destination'} city`);
          }
        }

        const reqFamily = inferTruckBodyFamily(load.vehicleType);
        return {
          load: {
            ...load,
            bidCount: state.bids.filter((b) => b.loadId === load.id).length,
          },
          matchScore: Math.min(99, Math.max(20, score)),
          matchReasons: reasons.length > 0 ? reasons : ['Corridor freight opportunity'],
          matchedVehicleRegNo,
          corridorMatchType,
          predictedPrimaryRoute,
          recommendedBodySummary: `${bodyFamilyLabel(reqFamily)} · ${load.weightMt} MT min`,
          recommendedTrucks: recommendTrucksForLoad(
            state,
            load,
            req.auth!.companyId,
            req.auth!.role,
            3
          ),
        };
      })
      .sort((a, b) => b.matchScore - a.matchScore)
      .slice(0, 6);

    res.json(suggestions);
  });

  // MARKET HEAT MAP: AVAILABLE LOADS VS ACTIVE TRANSPORTERS BY REGION & HUB
  app.get('/api/transporter/market-heatmap', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (_req: AuthedRequest, res: Response) => {
    const state = db.read();

    type RegionId = 'WEST' | 'SOUTH' | 'NORTH' | 'EAST' | 'CENTRAL';
    const REGIONS: Array<{ id: RegionId; name: string; nameHi: string; hubsLabel: string }> = [
      { id: 'WEST', name: 'West India', nameHi: 'पश्चिम भारत', hubsLabel: 'Mumbai, Pune, Ahmedabad, Surat' },
      { id: 'SOUTH', name: 'South India', nameHi: 'दक्षिण भारत', hubsLabel: 'Bengaluru, Chennai, Hyderabad' },
      { id: 'NORTH', name: 'North India', nameHi: 'उत्तर भारत', hubsLabel: 'Delhi NCR, Jaipur, Ludhiana' },
      { id: 'EAST', name: 'East India', nameHi: 'पूर्व भारत', hubsLabel: 'Kolkata, Jamshedpur, Bhubaneswar' },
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

    const openLoads = state.loads.filter((l) => l.status === 'OPEN' || l.status === 'NEGOTIATING');
    const activeVehicles = state.vehicles.filter((v) => v.kyc === 'APPROVED' || v.kyc === 'IN_REVIEW');
    const transporterCompanies = state.companies.filter((c) =>
      state.users.some((u) => u.companyId === c.id && u.role === 'TRANSPORTER') ||
      state.vehicles.some((v) => v.ownerId === c.id)
    );

    const cityBuckets = new Map<
      string,
      {
        city: string;
        regionId: RegionId;
        availableLoads: number;
        totalLoads: number;
        availableTonnageMt: number;
        budgetSumPaise: number;
        transporterIds: Set<string>;
        activeTrucks: number;
        readyTrucks: number;
      }
    >();

    const ensureCity = (cityName: string, regionId?: RegionId) => {
      const clean = cityName.trim() || 'Mumbai';
      const key = clean.toLowerCase();
      let existing = cityBuckets.get(key);
      if (!existing) {
        existing = {
          city: clean,
          regionId: regionId ?? classifyRegion(clean),
          availableLoads: 0,
          totalLoads: 0,
          availableTonnageMt: 0,
          budgetSumPaise: 0,
          transporterIds: new Set<string>(),
          activeTrucks: 0,
          readyTrucks: 0,
        };
        cityBuckets.set(key, existing);
      }
      return existing;
    };

    // Seed baseline industrial freight hubs so all 5 regions appear cleanly even when quiet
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
      }
    }

    for (const veh of activeVehicles) {
      const city = veh.availableCity || state.companies.find((c) => c.id === veh.ownerId)?.city || 'Mumbai';
      const bucket = ensureCity(city);
      bucket.activeTrucks += 1;
      if (veh.kyc === 'APPROVED' && veh.isAvailable) {
        bucket.readyTrucks += 1;
      }
      bucket.transporterIds.add(veh.ownerId);
    }

    for (const comp of transporterCompanies) {
      if (comp.city) {
        const bucket = ensureCity(comp.city);
        bucket.transporterIds.add(comp.id);
      }
    }

    const computeSignal = (loadsCount: number, trucksCount: number, transportersCount: number): 'HIGH_DEMAND' | 'BALANCED' | 'SURPLUS_FLEET' => {
      if (loadsCount > 0 && (trucksCount <= 2 || loadsCount / Math.max(1, trucksCount) >= 0.25 || loadsCount >= transportersCount)) {
        return 'HIGH_DEMAND';
      }
      if (loadsCount > 0 || trucksCount === 0) {
        return 'BALANCED';
      }
      return 'SURPLUS_FLEET';
    };

    const regions = REGIONS.map((reg) => {
      const regLoads = openLoads.filter((l) => classifyRegion(l.originCity) === reg.id);
      const regAllLoads = state.loads.filter((l) => classifyRegion(l.originCity) === reg.id);
      const regVehicles = activeVehicles.filter(
        (v) => classifyRegion(v.availableCity || state.companies.find((c) => c.id === v.ownerId)?.city || 'Mumbai') === reg.id
      );
      const regTransporters = new Set<string>(regVehicles.map((v) => v.ownerId));
      for (const comp of transporterCompanies) {
        if (comp.city && classifyRegion(comp.city) === reg.id) {
          regTransporters.add(comp.id);
        }
      }

      const availableLoads = regLoads.length;
      const activeTransporters = regTransporters.size;
      const activeTrucks = regVehicles.length;
      const readyTrucks = regVehicles.filter((v) => v.kyc === 'APPROVED' && v.isAvailable).length;
      const availableTonnageMt = Number(regLoads.reduce((s, l) => s + l.weightMt, 0).toFixed(1));
      const avgBudgetPaise = availableLoads > 0
        ? Math.round(regLoads.reduce((s, l) => s + l.budgetPaise, 0) / availableLoads)
        : regAllLoads.length > 0
        ? Math.round(regAllLoads.reduce((s, l) => s + l.budgetPaise, 0) / regAllLoads.length)
        : 0;
      const loadToTruckRatio = Number((availableLoads / Math.max(1, activeTrucks)).toFixed(2));
      const signal = computeSignal(availableLoads, activeTrucks, activeTransporters);

      // Intensity 15..100 for proportional heat bar rendering
      const demandIntensity = availableLoads === 0
        ? 8
        : Math.min(100, Math.round(28 + availableLoads * 22 + Math.min(30, availableTonnageMt * 0.5)));

      const supplyIntensity = activeTrucks === 0 && activeTransporters === 0
        ? 8
        : Math.min(100, Math.round(16 + activeTransporters * 14 + activeTrucks * 3.5));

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
        avgBudgetPaise,
        loadToTruckRatio,
        demandIntensity,
        supplyIntensity,
        signal,
        topCorridors,
      };
    });

    const cities = Array.from(cityBuckets.values())
      .map((b) => ({
        city: b.city,
        regionId: b.regionId,
        availableLoads: b.availableLoads,
        totalLoads: b.totalLoads,
        availableTonnageMt: Number(b.availableTonnageMt.toFixed(1)),
        activeTransporters: b.transporterIds.size,
        activeTrucks: b.activeTrucks,
        readyTrucks: b.readyTrucks,
        avgBudgetPaise: b.availableLoads > 0 ? Math.round(b.budgetSumPaise / b.availableLoads) : 0,
        signal: computeSignal(b.availableLoads, b.activeTrucks, b.transporterIds.size),
      }))
      .sort((a, b) => {
        if (b.availableLoads !== a.availableLoads) return b.availableLoads - a.availableLoads;
        return b.activeTrucks - a.activeTrucks;
      });

    res.json({
      generatedAt: new Date().toISOString(),
      totals: {
        availableLoads: openLoads.length,
        availableTonnageMt: Number(openLoads.reduce((s, l) => s + l.weightMt, 0).toFixed(1)),
        activeTransporters: transporterCompanies.length,
        activeTrucks: activeVehicles.length,
      },
      regions,
      cities,
    });
  });

  // TRANSPORTER ROUTE PREFERENCES (FOR LIVE ALERTS)
  app.get('/api/transporter/route-preferences', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const comp = state.companies.find((c) => c.id === req.auth!.companyId);
    const existing = state.routePreferences.find((p) => p.companyId === req.auth!.companyId);
    const defaultOrigin = comp?.primaryOriginCity || comp?.city || 'Mumbai';
    const defaultDest = comp?.primaryDestCity || 'Pune';
    const pref = existing
      ? {
          ...existing,
          primaryOriginCity: existing.primaryOriginCity || comp?.primaryOriginCity || existing.originCities[0] || defaultOrigin,
          primaryDestCity: existing.primaryDestCity || comp?.primaryDestCity || existing.destCities[0] || defaultDest,
        }
      : {
          companyId: req.auth!.companyId,
          primaryOriginCity: defaultOrigin,
          primaryDestCity: defaultDest,
          originCities: [defaultOrigin],
          destCities: [defaultDest],
          vehicleTypes: ['32ft Multi-Axle Open'],
          browserPushEnabled: false,
          updatedAt: new Date().toISOString(),
        };
    res.json(pref);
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

    const updated = db.transaction((state) => {
      const comp = state.companies.find((c) => c.id === req.auth!.companyId);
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
      const next: RoutePreference = {
        companyId: req.auth!.companyId,
        primaryOriginCity: resolvedPrimaryOrigin,
        primaryDestCity: resolvedPrimaryDest,
        originCities,
        destCities,
        vehicleTypes,
        browserPushEnabled,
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
}
