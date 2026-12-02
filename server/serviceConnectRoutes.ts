import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { requireAuth, requireRole, type AuthedRequest } from './auth';
import {
  decryptJsonSecret,
  encryptJsonSecret,
  maskSecretValue,
  verifyWebhookHmacSignature,
} from './cryptoVault';
import { broadcastEvent } from './events';
import { getGpsAdapter, normalizeTelemetryPayload } from './gpsAdapters';
import { paiseToWordsInr } from './pdfInvoice';
import {
  buildNearbyWorkshopList,
  canAccessVehicleTelemetry,
  canViewRepairRequest,
  getProviderListingGate,
  haversineDistanceKm,
  isProviderListedOnMap,
  isProviderSubscriptionActive,
  isRepairOwnerOrTransporter,
  sanitizeGpsProviderForViewer,
  sanitizeRepairForSse,
  sanitizeRepairForViewer,
} from './serviceConnectAccess';
import { db } from './store';
import { INDIA_STATES_DIRECTORY } from '../src/data/indiaLocations';
import type {
  Booking,
  ComponentCategory,
  DatabaseState,
  GpsProviderConfig,
  GpsProviderType,
  Load,
  NearbyWorkshopSummary,
  NotificationItem,
  ProviderPartPrice,
  ProviderSubscription,
  RepairEstimate,
  RepairEstimateItem,
  RepairEstimateType,
  RepairInvoice,
  RepairRequest,
  RepairStatus,
  RepairUrgency,
  ServiceDispute,
  ServiceProviderCategory,
  ServiceProviderProfile,
  SubscriptionPlanCode,
  Trip,
  Vehicle,
  VehicleGpsBinding,
  VehicleMaintenanceRecord,
  VehicleTelemetryPoint,
} from './types';

const recentProximityAlerts = new Map<string, number>();

function evaluateTruckProximityWorkshops(
  state: DatabaseState,
  vehicle: Vehicle,
  lat: number,
  lng: number,
  pushNotification: ServiceConnectDeps['pushNotification']
): {
  proximityAlert?: {
    vehicleId: string;
    regNo: string;
    lat: number;
    lng: number;
    locationLabel?: string;
    workshops: NearbyWorkshopSummary[];
  };
  notifications: NotificationItem[];
} {
  const nearby = buildNearbyWorkshopList(state, lat, lng, { radiusKm: 100 });
  const inRange = nearby.filter(
    (w) => w.distanceKm != null && w.distanceKm <= Math.min(w.serviceRadiusKm, 60)
  );
  if (inRange.length === 0) {
    return { notifications: [] };
  }

  const primary = inRange[0];
  const notifications: NotificationItem[] = [];
  const dedupKey = `${vehicle.id}:${primary.id}`;
  const nowMs = Date.now();
  const lastMs = recentProximityAlerts.get(dedupKey) ?? 0;

  if (nowMs - lastMs > 15 * 60 * 1000) {
    recentProximityAlerts.set(dedupKey, nowMs);
    notifications.push(
      pushNotification(state, {
        role: 'TRANSPORTER',
        companyId: vehicle.ownerId,
        title: `Truck ${vehicle.regNo} near ${primary.businessName} (${primary.distanceKm} km)`,
        body: `Mob: ${primary.phone} · ${primary.categories.join(', ')}${
          primary.inStockParts.length > 0
            ? ` · In Stock: ${primary.inStockParts.slice(0, 2).join(', ')}`
            : ''
        }`,
        category: 'SERVICE',
        targetUrl: '/service-connect',
      })
    );
  }

  return {
    proximityAlert: {
      vehicleId: vehicle.id,
      regNo: vehicle.regNo,
      lat,
      lng,
      locationLabel: vehicle.currentLocationLabel,
      workshops: inRange.slice(0, 5),
    },
    notifications,
  };
}

function pushRepairConsignorNotification(
  state: DatabaseState,
  repair: RepairRequest,
  pushNotification: ServiceConnectDeps['pushNotification'],
  title: string,
  body: string
): NotificationItem | undefined {
  if (!repair.bookingId) return undefined;
  const booking = state.bookings.find((b) => b.id === repair.bookingId);
  if (!booking || booking.preLoadingCancelledAt) return undefined;
  const load = state.loads.find((l) => l.id === booking.loadId);
  if (!load) return undefined;
  return pushNotification(state, {
    role: 'CONSIGNOR',
    companyId: load.consignorId,
    title,
    body: body.replace(/₹\s?[0-9,]+(?:\.[0-9]+)?/g, 'approved amount'),
    category: 'SERVICE',
    targetUrl: repair.tripId ? `/trips/${repair.tripId}` : `/bookings/${booking.id}`,
  });
}

export interface ServiceConnectDeps {
  verifyDriverPassToken: (
    token: string,
    state: DatabaseState
  ) => { booking: Booking; trip: Trip; load?: Load; vehicle?: Vehicle } | null;
  pushNotification: (
    state: DatabaseState,
    input: Omit<NotificationItem, 'id' | 'read' | 'createdAt'>
  ) => NotificationItem;
  getWebhookSecret: () => string;
}

export const SUBSCRIPTION_PLANS: Array<{
  code: SubscriptionPlanCode;
  label: string;
  amountPaise: number;
  durationDays: number;
  features: string[];
}> = [
  {
    code: 'BASIC',
    label: 'GWR Highway Directory (3 Months)',
    amountPaise: 299900,
    durationDays: 90,
    features: [
      'Listed on GWR Service Connect live map & corridor search',
      'Receive fleet repair requests & send itemized estimates',
      'WhatsApp & phone dispatch bridge with owners & drivers',
    ],
  },
  {
    code: 'PRO',
    label: 'GWR Pro Highway Partner (6 Months)',
    amountPaise: 599900,
    durationDays: 180,
    features: [
      'Priority SOS dispatch badge on highway breakdowns',
      'Standardized part SKU tariff & live stock matrix',
      'Digital GST repair invoicing, receipts & warranty tracking',
    ],
  },
  {
    code: 'FLEET_PARTNER',
    label: 'GWR Fleet SLA Partner (12 Months)',
    amountPaise: 999900,
    durationDays: 365,
    features: [
      'Annual enterprise SLA placement across multi-city fleets',
      'Bulk preventive maintenance contract support',
      'Priority Admin dispute protection & featured badge',
    ],
  },
];

function escapeHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInrText(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

function computeEstimateTotals(
  rawItems: Array<{
    catalogItemId?: string;
    sku?: string;
    partName?: string;
    itemType?: 'PART' | 'LABOUR' | 'TOWING' | 'CALLOUT';
    qty?: number;
    unitPricePaise?: number;
    labourPaise?: number;
    gstPercent?: number;
    warrantyDays?: number;
  }>
) {
  const items: RepairEstimateItem[] = [];
  let subtotalPartsPaise = 0;
  let subtotalLabourPaise = 0;
  let taxPaise = 0;

  for (const raw of rawItems) {
    const partName = String(raw.partName || '').trim().slice(0, 140);
    if (!partName) continue;
    const itemType =
      raw.itemType === 'LABOUR' || raw.itemType === 'TOWING' || raw.itemType === 'CALLOUT'
        ? raw.itemType
        : 'PART';
    const qty = Math.max(1, Math.min(50, Math.round(Number(raw.qty || 1))));
    const unitPricePaise = Math.max(0, Math.round(Number(raw.unitPricePaise || 0)));
    const labourPaise = Math.max(0, Math.round(Number(raw.labourPaise || 0)));
    const gstPercent = Math.max(0, Math.min(28, Number(raw.gstPercent ?? 18)));
    const warrantyDays = Math.max(0, Math.min(1825, Math.round(Number(raw.warrantyDays || 0))));

    const baseParts = itemType === 'PART' ? unitPricePaise * qty : 0;
    const baseLabour = itemType === 'PART' ? labourPaise * qty : (unitPricePaise + labourPaise) * qty;
    const baseTotal = baseParts + baseLabour;
    const lineTax = Math.round((baseTotal * gstPercent) / 100);
    const lineTotalPaise = baseTotal + lineTax;

    subtotalPartsPaise += baseParts;
    subtotalLabourPaise += baseLabour;
    taxPaise += lineTax;

    items.push({
      id: `ei-${crypto.randomUUID().slice(0, 8)}`,
      catalogItemId: raw.catalogItemId ? String(raw.catalogItemId) : undefined,
      sku: raw.sku ? String(raw.sku) : undefined,
      partName,
      itemType,
      qty,
      unitPricePaise,
      labourPaise,
      gstPercent,
      warrantyDays,
      lineTotalPaise,
    });
  }

  return {
    items,
    subtotalPartsPaise,
    subtotalLabourPaise,
    taxPaise,
    totalPaise: subtotalPartsPaise + subtotalLabourPaise + taxPaise,
  };
}

function renderRepairInvoiceHtml(repair: RepairRequest, invoice: RepairInvoice): string {
  const rowsHtml = invoice.items
    .map(
      (item, i) => `
      <tr>
        <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;">${i + 1}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;">
          <div style="font-weight:600;color:#0f172a;">${escapeHtml(item.partName)}</div>
          <div style="font-size:11px;color:#64748b;">
            ${item.sku ? `SKU: ${escapeHtml(item.sku)} · ` : ''}${escapeHtml(item.itemType)}${item.warrantyDays > 0 ? ` · ${item.warrantyDays}d Warranty` : ''}
          </div>
        </td>
        <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:center;">${item.qty}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:right;">${formatInrText(item.unitPricePaise)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:right;">${formatInrText(item.labourPaise)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:right;">${item.gstPercent}%</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:600;">${formatInrText(item.lineTotalPaise)}</td>
      </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>GWR Service Connect Tax Invoice ${escapeHtml(invoice.invoiceNumber)}</title>
<style>
  body { font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; margin: 24px; background: #fff; }
  .sheet { max-width: 820px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 10px; padding: 28px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #001633; padding-bottom: 16px; margin-bottom: 18px; }
  .badge { display: inline-block; padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 700; letter-spacing: 0.05em; }
  .paid { background: #dcfce7; color: #166534; }
  .unpaid { background: #fef3c7; color: #92400e; }
  table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 13px; }
  th { background: #f8fafc; text-align: left; padding: 9px 10px; border-bottom: 2px solid #cbd5e1; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #475569; }
  @media print { body { margin: 0; } .no-print { display: none; } }
</style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div>
        <div style="font-size:11px;font-weight:700;color:#475569;letter-spacing:0.08em;text-transform:uppercase;">Golden Wheels Roadlines · Service Connect</div>
        <h1 style="margin:4px 0 6px;font-size:22px;color:#001633;">Repair Tax Invoice &amp; Payment Receipt</h1>
        <div style="font-size:13px;color:#334155;">Repair Job: <strong>${escapeHtml(repair.code)}</strong> · Vehicle: <strong>${escapeHtml(invoice.vehicleRegNo)}</strong></div>
      </div>
      <div style="text-align:right;">
        <div style="font-size:13px;font-weight:700;">${escapeHtml(invoice.invoiceNumber)}</div>
        ${invoice.receiptNumber ? `<div style="font-size:12px;color:#166534;">Receipt: ${escapeHtml(invoice.receiptNumber)}</div>` : ''}
        <div style="font-size:12px;color:#64748b;margin-top:4px;">Issued: ${new Date(invoice.issuedAt).toLocaleString('en-IN')}</div>
        <div style="margin-top:6px;">
          <span class="badge ${invoice.paymentStatus === 'PAID' ? 'paid' : 'unpaid'}">${invoice.paymentStatus === 'PAID' ? 'PAID & SETTLED' : 'PAYMENT DUE'}</span>
        </div>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;font-size:13px;margin-bottom:14px;">
      <div style="background:#f8fafc;padding:12px;border-radius:8px;border:1px solid #e2e8f0;">
        <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;">Service Provider / Workshop</div>
        <div style="font-weight:700;margin-top:4px;">${escapeHtml(invoice.providerName)}</div>
        <div style="color:#475569;">GSTIN: ${escapeHtml(invoice.providerGstin || 'Unregistered / Composition')}</div>
        <div style="color:#475569;">Location: ${escapeHtml(repair.providerAddress || repair.breakdownLocationLabel)}</div>
      </div>
      <div style="background:#f8fafc;padding:12px;border-radius:8px;border:1px solid #e2e8f0;">
        <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;">Fleet Owner / Billed To</div>
        <div style="font-weight:700;margin-top:4px;">${escapeHtml(invoice.ownerCompanyName)}</div>
        <div style="color:#475569;">Vehicle: ${escapeHtml(invoice.vehicleRegNo)} (${escapeHtml(repair.vehicleCategory)})</div>
        <div style="color:#475569;">Breakdown Site: ${escapeHtml(repair.breakdownLocationLabel)}</div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th>#</th>
          <th>Component / Labour Description</th>
          <th style="text-align:center;">Qty</th>
          <th style="text-align:right;">Part Rate</th>
          <th style="text-align:right;">Labour</th>
          <th style="text-align:right;">GST</th>
          <th style="text-align:right;">Line Total</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    <div style="margin-top:18px;display:flex;justify-content:space-between;align-items:flex-end;gap:16px;">
      <div style="font-size:12px;color:#475569;max-width:440px;">
        <div><strong>Amount in Words:</strong> ${escapeHtml(paiseToWordsInr(invoice.grandTotalPaise))}</div>
        ${invoice.paymentStatus === 'PAID' ? `<div style="margin-top:6px;color:#166534;"><strong>Payment Ref:</strong> ${escapeHtml(invoice.paymentRef || 'Settled')} (${escapeHtml(invoice.paymentMethod || 'ONLINE')}) · ${new Date(invoice.paidAt || invoice.issuedAt).toLocaleString('en-IN')}</div>` : ''}
      </div>
      <div style="min-width:260px;font-size:13px;">
        <div style="display:flex;justify-content:space-between;padding:4px 0;"><span>Taxable Subtotal</span><span>${formatInrText(invoice.subtotalPaise)}</span></div>
        <div style="display:flex;justify-content:space-between;padding:4px 0;"><span>CGST + SGST</span><span>${formatInrText(invoice.cgstPaise + invoice.sgstPaise)}</span></div>
        <div style="display:flex;justify-content:space-between;padding:8px 0 0;border-top:2px solid #001633;font-size:16px;font-weight:800;color:#001633;">
          <span>Grand Total</span><span>${formatInrText(invoice.grandTotalPaise)}</span>
        </div>
      </div>
    </div>

    <div class="no-print" style="margin-top:22px;text-align:right;">
      <button onclick="window.print()" style="background:#001633;color:#fff;border:none;padding:10px 18px;border-radius:8px;font-weight:600;cursor:pointer;">Print / Save PDF</button>
    </div>
  </div>
</body>
</html>`;
}

function buildRepairWhatsAppMessages(repair: RepairRequest, state: DatabaseState) {
  const adminCfg = state.platformSettlementConfig;
  const workshopLoc = repair.providerAddress || repair.breakdownLocationLabel;
  const approvedTotal = repair.invoice
    ? formatInrText(repair.invoice.grandTotalPaise)
    : repair.estimates
        .filter((e) => e.status === 'APPROVED')
        .reduce((acc, e) => acc + e.totalPaise, 0) > 0
    ? formatInrText(
        repair.estimates
          .filter((e) => e.status === 'APPROVED')
          .reduce((acc, e) => acc + e.totalPaise, 0)
      )
    : 'Estimate Pending';

  const ownerMessage = [
    `*GWR SERVICE CONNECT REPAIR BRIEF* (${repair.code})`,
    `Truck: ${repair.vehicleRegNo} (${repair.vehicleCategory})`,
    `Status: ${repair.status.replace(/_/g, ' ')} · Urgency: ${repair.urgency}`,
    `Breakdown Location: ${repair.breakdownLocationLabel}`,
    `Issue: ${repair.issueSummary}`,
    `Assigned Workshop: ${repair.providerName || 'Unassigned'}${repair.providerPhone ? ` (${repair.providerPhone})` : ''}`,
    `Commercial Total: ${approvedTotal}`,
  ].join('\n');

  const driverMessage = [
    `*GWR ROAD ASSISTANCE ALERT* (${repair.code})`,
    `Truck: ${repair.vehicleRegNo}`,
    `Status: ${repair.status.replace(/_/g, ' ')}`,
    `Workshop: ${repair.providerName || 'Assigning nearest bay'}`,
    `Workshop Address: ${workshopLoc}`,
    repair.providerPhone ? `Workshop Helpline: ${repair.providerPhone}` : '',
    repair.providerLat != null && repair.providerLng != null
      ? `Maps Pin: https://maps.google.com/?q=${repair.providerLat},${repair.providerLng}`
      : '',
    `Safety Note: Park on highway shoulder with hazard lights & wheel chocks until mechanic arrives.`,
  ]
    .filter(Boolean)
    .join('\n');

  const providerMessage = [
    `*GWR SERVICE DISPATCH* (${repair.code})`,
    `Vehicle: ${repair.vehicleRegNo} (${repair.vehicleCategory})`,
    `Location: ${repair.breakdownLocationLabel}`,
    repair.breakdownLat != null && repair.breakdownLng != null
      ? `Breakdown GPS: https://maps.google.com/?q=${repair.breakdownLat},${repair.breakdownLng}`
      : '',
    `Driver: ${repair.driverName || 'Assigned Driver'}${repair.driverPhone ? ` (${repair.driverPhone})` : ''}`,
    `Owner Fleet: ${repair.ownerName}${repair.ownerPhone ? ` (${repair.ownerPhone})` : ''}`,
    `Reported Issue: ${repair.issueSummary}`,
  ]
    .filter(Boolean)
    .join('\n');

  return {
    owner: {
      role: 'OWNER' as const,
      name: repair.ownerName,
      phone: repair.ownerPhone || '',
      message: ownerMessage,
    },
    driver: {
      role: 'DRIVER' as const,
      name: repair.driverName || 'Driver',
      phone: repair.driverPhone || '',
      message: driverMessage,
    },
    provider: {
      role: 'SERVICE_PROVIDER' as const,
      name: repair.providerName || 'Workshop',
      phone: repair.providerWhatsapp || repair.providerPhone || '',
      message: providerMessage,
    },
    admin: {
      role: 'ADMIN' as const,
      name: adminCfg.adminCompanyName,
      phone: adminCfg.adminWhatsappPhone || adminCfg.adminSupportPhone,
      message: `${ownerMessage}\nAdmin Desk Ref: ${repair.id}`,
    },
  };
}

export function registerServiceConnectRoutes(app: Express, deps: ServiceConnectDeps) {
  const { verifyDriverPassToken, pushNotification, getWebhookSecret } = deps;

  // =========================================================================
  // 1. MULTI-PROVIDER GPS TRACKING & TELEMETRY
  // =========================================================================

  app.get(
    '/api/service-connect/gps/providers',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const state = db.read();
      const providers =
        req.auth!.role === 'ADMIN'
          ? state.gpsProviders
          : state.gpsProviders.filter((p) => p.companyId === req.auth!.companyId);
      res.json({
        providers: providers.map(sanitizeGpsProviderForViewer),
      });
    }
  );

  app.post(
    '/api/service-connect/gps/providers',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const providerType = String(req.body?.providerType || 'WHEELSEYE').toUpperCase() as GpsProviderType;
      if (!['WHEELSEYE', 'GENERIC_REST', 'WEBHOOK_PUSH', 'DRIVER_APP'].includes(providerType)) {
        res.status(400).json({ message: 'Invalid GPS provider type.' });
        return;
      }
      const label = String(req.body?.label || `${providerType} Fleet Feed`).trim().slice(0, 80);
      const apiBaseUrl = req.body?.apiBaseUrl ? String(req.body.apiBaseUrl).trim().slice(0, 300) : undefined;
      const authHeaderName = req.body?.authHeaderName
        ? String(req.body.authHeaderName).trim().slice(0, 60)
        : 'Authorization';
      const authScheme =
        req.body?.authScheme === 'ApiKey' || req.body?.authScheme === 'RawHeader'
          ? req.body.authScheme
          : 'Bearer';
      const pollIntervalSec = Math.max(15, Math.min(3600, Math.round(Number(req.body?.pollIntervalSec || 60))));
      const apiToken = req.body?.apiToken ? String(req.body.apiToken).trim() : '';
      const apiKey = req.body?.apiKey ? String(req.body.apiKey).trim() : '';
      const webhookSecret = req.body?.webhookSecret ? String(req.body.webhookSecret).trim() : '';

      const targetCompanyId =
        req.auth!.role === 'ADMIN' && req.body?.companyId
          ? String(req.body.companyId)
          : req.auth!.companyId;

      const out = db.transaction((state) => {
        const company = state.companies.find((c) => c.id === targetCompanyId);
        const actor = state.users.find((u) => u.id === req.auth!.sub);
        const now = new Date().toISOString();

        const hasSecretPayload = Boolean(apiToken || apiKey || webhookSecret);
        const encryptedCredentials = hasSecretPayload
          ? encryptJsonSecret({
              apiToken: apiToken || undefined,
              apiKey: apiKey || undefined,
              webhookSecret: webhookSecret || undefined,
            })
          : undefined;

        const isPullType = providerType === 'WHEELSEYE' || providerType === 'GENERIC_REST';
        const hasPullUrl = Boolean(
          apiBaseUrl || (providerType === 'WHEELSEYE' && process.env.WHEELSEYE_API_URL)
        );
        const hasPullToken = Boolean(
          apiToken || apiKey || (providerType === 'WHEELSEYE' && process.env.WHEELSEYE_API_TOKEN)
        );
        const initialStatus = isPullType
          ? hasPullUrl && hasPullToken
            ? 'ACTIVE'
            : 'UNCONFIGURED'
          : 'ACTIVE';

        const cfg: GpsProviderConfig = {
          id: `gps-${crypto.randomUUID().slice(0, 8)}`,
          companyId: targetCompanyId,
          companyName: company?.name ?? 'Fleet Company',
          providerType,
          label,
          apiBaseUrl,
          authHeaderName,
          authScheme,
          pollIntervalSec,
          status: initialStatus,
          tokenHint: maskSecretValue(apiToken || apiKey),
          webhookSecretHint: maskSecretValue(webhookSecret),
          encryptedCredentials,
          lastSyncStatus:
            initialStatus === 'UNCONFIGURED'
              ? 'Awaiting verified API URL & token credentials'
              : 'Configured and ready',
          createdAt: now,
          updatedAt: now,
        };
        state.gpsProviders.unshift(cfg);
        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: actor?.name ?? req.auth!.role,
          action: 'GPS_PROVIDER_REGISTERED',
          entity: 'GpsProviderConfig',
          entityId: cfg.id,
          meta: { providerType, label, status: cfg.status },
          createdAt: now,
        });
        return cfg;
      });

      res.status(201).json({ provider: sanitizeGpsProviderForViewer(out) });
    }
  );

  app.patch(
    '/api/service-connect/gps/providers/:id',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const out = db.transaction((state) => {
        const cfg = state.gpsProviders.find((p) => p.id === req.params.id);
        if (!cfg) return { status: 404, message: 'GPS provider configuration not found.' };
        if (req.auth!.role !== 'ADMIN' && cfg.companyId !== req.auth!.companyId) {
          return { status: 403, message: 'Forbidden: GPS configuration belongs to another company.' };
        }
        const now = new Date().toISOString();
        if (req.body?.label !== undefined) cfg.label = String(req.body.label).trim().slice(0, 80);
        if (req.body?.apiBaseUrl !== undefined) {
          cfg.apiBaseUrl = String(req.body.apiBaseUrl).trim().slice(0, 300) || undefined;
        }
        if (req.body?.authHeaderName !== undefined) {
          cfg.authHeaderName = String(req.body.authHeaderName).trim().slice(0, 60);
        }
        if (req.body?.authScheme) {
          cfg.authScheme = req.body.authScheme;
        }
        if (req.body?.pollIntervalSec !== undefined) {
          cfg.pollIntervalSec = Math.max(15, Math.min(3600, Math.round(Number(req.body.pollIntervalSec))));
        }

        const existingCreds = decryptJsonSecret<Record<string, unknown>>(cfg.encryptedCredentials) ?? {};
        const nextToken =
          req.body?.apiToken !== undefined ? String(req.body.apiToken).trim() : (existingCreds.apiToken as string | undefined);
        const nextKey =
          req.body?.apiKey !== undefined ? String(req.body.apiKey).trim() : (existingCreds.apiKey as string | undefined);
        const nextWebhookSecret =
          req.body?.webhookSecret !== undefined
            ? String(req.body.webhookSecret).trim()
            : (existingCreds.webhookSecret as string | undefined);

        if (
          req.body?.apiToken !== undefined ||
          req.body?.apiKey !== undefined ||
          req.body?.webhookSecret !== undefined
        ) {
          cfg.encryptedCredentials = encryptJsonSecret({
            apiToken: nextToken || undefined,
            apiKey: nextKey || undefined,
            webhookSecret: nextWebhookSecret || undefined,
          });
          cfg.tokenHint = maskSecretValue(nextToken || nextKey);
          cfg.webhookSecretHint = maskSecretValue(nextWebhookSecret);
        }

        if (req.body?.status === 'DISABLED') {
          cfg.status = 'DISABLED';
        } else {
          const isPull = cfg.providerType === 'WHEELSEYE' || cfg.providerType === 'GENERIC_REST';
          const hasUrl = Boolean(
            cfg.apiBaseUrl || (cfg.providerType === 'WHEELSEYE' && process.env.WHEELSEYE_API_URL)
          );
          const hasTok = Boolean(
            nextToken || nextKey || (cfg.providerType === 'WHEELSEYE' && process.env.WHEELSEYE_API_TOKEN)
          );
          cfg.status = isPull ? (hasUrl && hasTok ? 'ACTIVE' : 'UNCONFIGURED') : 'ACTIVE';
        }
        cfg.updatedAt = now;
        return { status: 200, cfg };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      res.json({ provider: sanitizeGpsProviderForViewer(out.cfg) });
    }
  );

  app.delete(
    '/api/service-connect/gps/providers/:id',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const out = db.transaction((state) => {
        const idx = state.gpsProviders.findIndex((p) => p.id === req.params.id);
        if (idx === -1) return { status: 404, message: 'GPS provider not found.' };
        const cfg = state.gpsProviders[idx];
        if (req.auth!.role !== 'ADMIN' && cfg.companyId !== req.auth!.companyId) {
          return { status: 403, message: 'Forbidden.' };
        }
        state.gpsProviders.splice(idx, 1);
        state.vehicleGpsBindings = state.vehicleGpsBindings.filter((b) => b.providerConfigId !== cfg.id);
        return { status: 200 };
      });
      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      res.json({ deleted: true });
    }
  );

  app.post(
    '/api/service-connect/gps/providers/:id/sync',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    async (req: AuthedRequest, res: Response) => {
      const pre = db.read();
      const cfg = pre.gpsProviders.find((p) => p.id === req.params.id);
      if (!cfg) {
        res.status(404).json({ message: 'GPS provider configuration not found.' });
        return;
      }
      if (req.auth!.role !== 'ADMIN' && cfg.companyId !== req.auth!.companyId) {
        res.status(403).json({ message: 'Forbidden.' });
        return;
      }

      const adapter = getGpsAdapter(cfg.providerType);
      const result = await adapter.pullTelemetry(cfg);

      const persisted = db.transaction((state) => {
        const targetCfg = state.gpsProviders.find((p) => p.id === cfg.id);
        if (!targetCfg) return null;
        const now = new Date().toISOString();
        targetCfg.lastSyncAt = now;
        targetCfg.status = result.status;
        targetCfg.lastSyncStatus = result.message;
        targetCfg.lastSyncError = result.ok ? undefined : result.message;
        targetCfg.updatedAt = now;

        const bindings = state.vehicleGpsBindings.filter((b) => b.providerConfigId === targetCfg.id && b.active);
        const createdPoints: VehicleTelemetryPoint[] = [];
        const proximityAlerts: Array<{
          vehicleId: string;
          regNo: string;
          lat: number;
          lng: number;
          locationLabel?: string;
          workshops: NearbyWorkshopSummary[];
        }> = [];
        const proximityNotifs: NotificationItem[] = [];

        if (result.ok) {
          for (const reading of result.points) {
            const binding = bindings.find(
              (b) =>
                (reading.externalDeviceId && b.externalDeviceId === reading.externalDeviceId) ||
                (reading.regNo && b.vehicleRegNo.replace(/\s+/g, '') === reading.regNo.replace(/\s+/g, ''))
            );
            const vehicle = binding
              ? state.vehicles.find((v) => v.id === binding.vehicleId)
              : reading.regNo
              ? state.vehicles.find(
                  (v) =>
                    v.ownerId === targetCfg.companyId &&
                    v.regNo.replace(/\s+/g, '') === reading.regNo!.replace(/\s+/g, '')
                )
              : undefined;
            if (!vehicle) continue;

            const pt: VehicleTelemetryPoint = {
              id: `tel-${crypto.randomUUID().slice(0, 8)}`,
              vehicleId: vehicle.id,
              regNo: vehicle.regNo,
              companyId: vehicle.ownerId,
              providerConfigId: targetCfg.id,
              providerType: targetCfg.providerType,
              lat: reading.lat,
              lng: reading.lng,
              speedKmph: reading.speedKmph,
              headingDeg: reading.headingDeg,
              ignitionOn: reading.ignitionOn,
              odometerKm: reading.odometerKm,
              locationLabel: reading.locationLabel,
              recordedAt: reading.recordedAt,
              ingestedAt: now,
              rawSourceRef: reading.rawSourceRef,
            };
            state.vehicleTelemetryPoints.push(pt);
            createdPoints.push(pt);

            vehicle.currentLat = pt.lat;
            vehicle.currentLng = pt.lng;
            vehicle.currentLocationLabel = pt.locationLabel;
            vehicle.gpsUpdatedAt = pt.recordedAt;
            vehicle.lastTelemetrySource = targetCfg.providerType;
            vehicle.lastTelemetryAt = pt.recordedAt;
            if (pt.odometerKm != null) vehicle.odometerKm = pt.odometerKm;
            if (binding) binding.lastSyncedAt = now;

            const prox = evaluateTruckProximityWorkshops(state, vehicle, pt.lat, pt.lng, pushNotification);
            if (prox.proximityAlert) proximityAlerts.push(prox.proximityAlert);
            proximityNotifs.push(...prox.notifications);
          }
          if (state.vehicleTelemetryPoints.length > 2000) {
            state.vehicleTelemetryPoints = state.vehicleTelemetryPoints.slice(-2000);
          }
        }

        return {
          provider: sanitizeGpsProviderForViewer(targetCfg),
          createdPoints,
          proximityAlerts,
          proximityNotifs,
        };
      });

      if (persisted?.createdPoints.length) {
        for (const pt of persisted.createdPoints) {
          broadcastEvent('service:gps-ping', pt);
        }
        for (const al of persisted.proximityAlerts) {
          broadcastEvent('service:nearby-workshop', al);
        }
        for (const n of persisted.proximityNotifs) {
          broadcastEvent('notification:new', n);
        }
      }

      res.status(result.ok ? 200 : result.status === 'UNCONFIGURED' ? 422 : 502).json({
        ok: result.ok,
        status: result.status,
        message: result.message,
        ingestedCount: persisted?.createdPoints.length ?? 0,
        provider: persisted?.provider,
      });
    }
  );

  app.get(
    '/api/service-connect/gps/bindings',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const state = db.read();
      const bindings =
        req.auth!.role === 'ADMIN'
          ? state.vehicleGpsBindings
          : state.vehicleGpsBindings.filter((b) => b.companyId === req.auth!.companyId);
      res.json({ bindings });
    }
  );

  app.post(
    '/api/service-connect/gps/bindings',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const vehicleId = String(req.body?.vehicleId || '');
      const providerConfigId = String(req.body?.providerConfigId || '');
      const externalDeviceId = String(req.body?.externalDeviceId || '').trim().slice(0, 80);
      const imei = req.body?.imei ? String(req.body.imei).trim().slice(0, 40) : undefined;
      const externalVehicleCode = req.body?.externalVehicleCode
        ? String(req.body.externalVehicleCode).trim().slice(0, 60)
        : undefined;

      if (!vehicleId || !providerConfigId || !externalDeviceId) {
        res.status(400).json({ message: 'vehicleId, providerConfigId, and externalDeviceId are required.' });
        return;
      }

      const out = db.transaction((state) => {
        const vehicle = state.vehicles.find((v) => v.id === vehicleId);
        if (!vehicle) return { status: 404, message: 'Vehicle not found.' };
        const cfg = state.gpsProviders.find((p) => p.id === providerConfigId);
        if (!cfg) return { status: 404, message: 'GPS provider configuration not found.' };
        if (
          req.auth!.role !== 'ADMIN' &&
          (vehicle.ownerId !== req.auth!.companyId || cfg.companyId !== req.auth!.companyId)
        ) {
          return { status: 403, message: 'Forbidden: can only bind your own vehicles and providers.' };
        }
        const now = new Date().toISOString();
        const existing = state.vehicleGpsBindings.find((b) => b.vehicleId === vehicle.id && b.providerConfigId === cfg.id);
        if (existing) {
          existing.externalDeviceId = externalDeviceId;
          existing.imei = imei;
          existing.externalVehicleCode = externalVehicleCode;
          existing.active = true;
          vehicle.primaryGpsBindingId = existing.id;
          return { status: 200, binding: existing };
        }
        const binding: VehicleGpsBinding = {
          id: `bind-${crypto.randomUUID().slice(0, 8)}`,
          vehicleId: vehicle.id,
          vehicleRegNo: vehicle.regNo,
          companyId: vehicle.ownerId,
          providerConfigId: cfg.id,
          providerType: cfg.providerType,
          externalDeviceId,
          externalVehicleCode,
          imei,
          active: true,
          createdAt: now,
        };
        state.vehicleGpsBindings.unshift(binding);
        vehicle.primaryGpsBindingId = binding.id;
        return { status: 201, binding };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      res.status(out.status).json({ binding: out.binding });
    }
  );

  app.delete(
    '/api/service-connect/gps/bindings/:id',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const out = db.transaction((state) => {
        const idx = state.vehicleGpsBindings.findIndex((b) => b.id === req.params.id);
        if (idx === -1) return { status: 404, message: 'GPS binding not found.' };
        const binding = state.vehicleGpsBindings[idx];
        if (req.auth!.role !== 'ADMIN' && binding.companyId !== req.auth!.companyId) {
          return { status: 403, message: 'Forbidden.' };
        }
        state.vehicleGpsBindings.splice(idx, 1);
        const vehicle = state.vehicles.find((v) => v.id === binding.vehicleId);
        if (vehicle && vehicle.primaryGpsBindingId === binding.id) {
          vehicle.primaryGpsBindingId = undefined;
        }
        return { status: 200 };
      });
      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      res.json({ deleted: true });
    }
  );

  app.post('/api/service-connect/gps/webhook/:providerId', (req: Request, res: Response) => {
    const pre = db.read();
    const cfg = pre.gpsProviders.find((p) => p.id === req.params.providerId);
    if (!cfg || cfg.status === 'DISABLED') {
      res.status(404).json({ message: 'Active GPS webhook endpoint not found.' });
      return;
    }

    const creds = decryptJsonSecret<{ webhookSecret?: string }>(cfg.encryptedCredentials);
    const webhookSecret = creds?.webhookSecret || process.env.WHEELSEYE_WEBHOOK_SECRET || '';
    const sigHeader =
      (req.headers['x-gwr-signature'] as string | undefined) ||
      (req.headers['x-wheelseye-signature'] as string | undefined) ||
      (req.headers['x-hub-signature-256'] as string | undefined);
    const rawBody = JSON.stringify(req.body ?? {});

    if (webhookSecret) {
      const hmacOk = verifyWebhookHmacSignature(rawBody, sigHeader, webhookSecret);
      const bearerHeader = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
      const tokenMatch =
        bearerHeader.length === webhookSecret.length &&
        bearerHeader.length > 0 &&
        crypto.timingSafeEqual(Buffer.from(bearerHeader), Buffer.from(webhookSecret));
      if (!hmacOk && !tokenMatch) {
        res.status(401).json({ message: 'Invalid GPS webhook HMAC signature or bearer secret.' });
        return;
      }
    }

    const points = normalizeTelemetryPayload(req.body, `webhook:${cfg.id}`);
    if (points.length === 0) {
      res.status(400).json({ message: 'No valid latitude/longitude readings found in webhook payload.' });
      return;
    }

    const out = db.transaction((state) => {
      const targetCfg = state.gpsProviders.find((p) => p.id === cfg.id)!;
      const now = new Date().toISOString();
      targetCfg.lastSyncAt = now;
      targetCfg.status = 'ACTIVE';
      targetCfg.lastSyncStatus = `Webhook received ${points.length} reading(s)`;
      targetCfg.lastSyncError = undefined;
      targetCfg.updatedAt = now;

      const bindings = state.vehicleGpsBindings.filter((b) => b.providerConfigId === targetCfg.id && b.active);
      const ingested: VehicleTelemetryPoint[] = [];
      const proximityAlerts: Array<{
        vehicleId: string;
        regNo: string;
        lat: number;
        lng: number;
        locationLabel?: string;
        workshops: NearbyWorkshopSummary[];
      }> = [];
      const proximityNotifs: NotificationItem[] = [];

      for (const reading of points) {
        const binding = bindings.find(
          (b) =>
            (reading.externalDeviceId && b.externalDeviceId === reading.externalDeviceId) ||
            (reading.regNo && b.vehicleRegNo.replace(/\s+/g, '') === reading.regNo.replace(/\s+/g, ''))
        );
        const vehicle = binding
          ? state.vehicles.find((v) => v.id === binding.vehicleId)
          : reading.regNo
          ? state.vehicles.find(
              (v) =>
                v.ownerId === targetCfg.companyId &&
                v.regNo.replace(/\s+/g, '') === reading.regNo!.replace(/\s+/g, '')
            )
          : undefined;
        if (!vehicle) continue;

        const pt: VehicleTelemetryPoint = {
          id: `tel-${crypto.randomUUID().slice(0, 8)}`,
          vehicleId: vehicle.id,
          regNo: vehicle.regNo,
          companyId: vehicle.ownerId,
          providerConfigId: targetCfg.id,
          providerType: targetCfg.providerType,
          lat: reading.lat,
          lng: reading.lng,
          speedKmph: reading.speedKmph,
          headingDeg: reading.headingDeg,
          ignitionOn: reading.ignitionOn,
          odometerKm: reading.odometerKm,
          locationLabel: reading.locationLabel,
          recordedAt: reading.recordedAt,
          ingestedAt: now,
          rawSourceRef: reading.rawSourceRef,
        };
        state.vehicleTelemetryPoints.push(pt);
        ingested.push(pt);

        vehicle.currentLat = pt.lat;
        vehicle.currentLng = pt.lng;
        vehicle.currentLocationLabel = pt.locationLabel;
        vehicle.gpsUpdatedAt = pt.recordedAt;
        vehicle.lastTelemetrySource = targetCfg.providerType;
        vehicle.lastTelemetryAt = pt.recordedAt;
        if (pt.odometerKm != null) vehicle.odometerKm = pt.odometerKm;
        if (binding) binding.lastSyncedAt = now;

        // Also update active in-transit trip pings if engaged
        if (vehicle.engagedBookingId) {
          const trip = state.trips.find((t) => t.bookingId === vehicle.engagedBookingId && !t.deliveredAt);
          if (trip) {
            trip.pings.push({
              id: `ping-${crypto.randomUUID().slice(0, 8)}`,
              tripId: trip.id,
              lat: pt.lat,
              lng: pt.lng,
              locationLabel: pt.locationLabel,
              speedKmph: pt.speedKmph,
              at: pt.recordedAt,
            });
          }
        }

        const prox = evaluateTruckProximityWorkshops(state, vehicle, pt.lat, pt.lng, pushNotification);
        if (prox.proximityAlert) proximityAlerts.push(prox.proximityAlert);
        proximityNotifs.push(...prox.notifications);
      }

      if (state.vehicleTelemetryPoints.length > 2000) {
        state.vehicleTelemetryPoints = state.vehicleTelemetryPoints.slice(-2000);
      }

      return { ingested, proximityAlerts, proximityNotifs };
    });

    for (const pt of out.ingested) {
      broadcastEvent('service:gps-ping', pt);
    }
    for (const al of out.proximityAlerts) {
      broadcastEvent('service:nearby-workshop', al);
    }
    for (const n of out.proximityNotifs) {
      broadcastEvent('notification:new', n);
    }
    res.json({ accepted: true, ingestedCount: out.ingested.length, points: out.ingested });
  });

  app.get('/api/service-connect/fleet/telemetry', requireAuth, requireRole('TRANSPORTER', 'ADMIN'), (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const vehicles =
      req.auth!.role === 'ADMIN'
        ? state.vehicles
        : state.vehicles.filter((v) => v.ownerId === req.auth!.companyId);

    const items = vehicles.map((v) => {
      const points = state.vehicleTelemetryPoints
        .filter((pt) => pt.vehicleId === v.id)
        .sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime());
      const activeRepair = state.repairRequests.find(
        (rr) => rr.vehicleId === v.id && !['COMPLETED', 'CANCELLED'].includes(rr.status)
      );
      const binding = state.vehicleGpsBindings.find((b) => b.vehicleId === v.id && b.active);
      return {
        vehicleId: v.id,
        regNo: v.regNo,
        category: v.category,
        operationalStatus: v.operationalStatus || (v.isAvailable ? 'AVAILABLE' : 'MAINTENANCE'),
        currentLat: v.currentLat,
        currentLng: v.currentLng,
        currentLocationLabel: v.currentLocationLabel || v.availableCity,
        gpsUpdatedAt: v.gpsUpdatedAt,
        lastTelemetrySource: v.lastTelemetrySource || binding?.providerType || 'DRIVER_APP',
        odometerKm: v.odometerKm,
        latestPoint: points[0] ?? null,
        historyCount: points.length,
        activeRepair: activeRepair ? sanitizeRepairForViewer(activeRepair, req.auth!.role) : null,
      };
    });

    res.json({ vehicles: items });
  });

  app.get('/api/service-connect/vehicles/:id/telemetry', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const vehicle = state.vehicles.find((v) => v.id === req.params.id);
    if (!vehicle) {
      res.status(404).json({ message: 'Vehicle not found.' });
      return;
    }
    if (!canAccessVehicleTelemetry(state, vehicle, req.auth!.role, req.auth!.companyId)) {
      res.status(403).json({ message: 'Forbidden: you do not have telemetry access for this vehicle.' });
      return;
    }

    const limit = Math.max(10, Math.min(200, Math.round(Number(req.query.limit || 60))));
    const points = state.vehicleTelemetryPoints
      .filter((pt) => pt.vehicleId === vehicle.id)
      .sort((a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime())
      .slice(-limit);

    res.json({
      vehicle: {
        id: vehicle.id,
        regNo: vehicle.regNo,
        category: vehicle.category,
        currentLat: vehicle.currentLat,
        currentLng: vehicle.currentLng,
        currentLocationLabel: vehicle.currentLocationLabel,
        gpsUpdatedAt: vehicle.gpsUpdatedAt,
        lastTelemetrySource: vehicle.lastTelemetrySource,
        odometerKm: vehicle.odometerKm,
        operationalStatus: vehicle.operationalStatus,
      },
      latestPoint: points[points.length - 1] ?? null,
      points,
    });
  });

  app.post(
    '/api/service-connect/vehicles/:id/telemetry',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const lat = Number(req.body?.lat);
      const lng = Number(req.body?.lng);
      const speedKmph = Math.max(0, Math.round(Number(req.body?.speedKmph || 0)));
      const odometerKm = req.body?.odometerKm != null ? Number(req.body.odometerKm) : undefined;
      const locationLabel = String(
        req.body?.locationLabel || `${lat.toFixed(4)}, ${lng.toFixed(4)}`
      )
        .trim()
        .slice(0, 180);

      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        res.status(400).json({ message: 'Valid latitude and longitude coordinates are required.' });
        return;
      }

      const out = db.transaction((state) => {
        const vehicle = state.vehicles.find((v) => v.id === req.params.id);
        if (!vehicle) return { status: 404, message: 'Vehicle not found.' };
        if (req.auth!.role !== 'ADMIN' && vehicle.ownerId !== req.auth!.companyId) {
          return { status: 403, message: 'Forbidden: vehicle belongs to another company.' };
        }
        const now = new Date().toISOString();
        const pt: VehicleTelemetryPoint = {
          id: `tel-${crypto.randomUUID().slice(0, 8)}`,
          vehicleId: vehicle.id,
          regNo: vehicle.regNo,
          companyId: vehicle.ownerId,
          providerType: 'DRIVER_APP',
          lat,
          lng,
          speedKmph,
          ignitionOn: speedKmph > 0,
          odometerKm: Number.isFinite(odometerKm) ? odometerKm : vehicle.odometerKm,
          locationLabel,
          recordedAt: now,
          ingestedAt: now,
          rawSourceRef: `manual:${req.auth!.sub}`,
        };
        state.vehicleTelemetryPoints.push(pt);
        vehicle.currentLat = lat;
        vehicle.currentLng = lng;
        vehicle.currentLocationLabel = locationLabel;
        vehicle.gpsUpdatedAt = now;
        vehicle.lastTelemetrySource = 'DRIVER_APP';
        vehicle.lastTelemetryAt = now;
        if (pt.odometerKm != null) vehicle.odometerKm = pt.odometerKm;

        const prox = evaluateTruckProximityWorkshops(state, vehicle, lat, lng, pushNotification);
        const nearestWorkshops = buildNearbyWorkshopList(state, lat, lng, {
          radiusKm: 1500,
          includeOutOfRadius: true,
        }).slice(0, 8);
        return {
          status: 201,
          point: pt,
          proximityAlert: prox.proximityAlert,
          proximityNotifs: prox.notifications,
          nearestWorkshops,
        };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:gps-ping', out.point);
      if (out.proximityAlert) {
        broadcastEvent('service:nearby-workshop', out.proximityAlert);
      } else if (out.nearestWorkshops.length > 0) {
        broadcastEvent('service:nearby-workshop', {
          vehicleId: out.point.vehicleId,
          regNo: out.point.regNo,
          lat: out.point.lat,
          lng: out.point.lng,
          locationLabel: out.point.locationLabel,
          workshops: out.nearestWorkshops.slice(0, 5),
        });
      }
      for (const n of out.proximityNotifs) {
        broadcastEvent('notification:new', n);
      }
      res.status(201).json({
        point: out.point,
        nearbyWorkshops: out.proximityAlert?.workshops ?? [],
        nearestWorkshops: out.nearestWorkshops,
      });
    }
  );

  app.get('/api/service-connect/vehicles/:id/nearby-workshops', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const vehicle = state.vehicles.find((v) => v.id === req.params.id);
    if (!vehicle) {
      res.status(404).json({ message: 'Vehicle not found.' });
      return;
    }
    if (!canAccessVehicleTelemetry(state, vehicle, req.auth!.role, req.auth!.companyId)) {
      res.status(403).json({ message: 'Forbidden: you do not have access to this vehicle.' });
      return;
    }
    const lat = req.query.lat !== undefined && Number.isFinite(Number(req.query.lat))
      ? Number(req.query.lat)
      : vehicle.currentLat;
    const lng = req.query.lng !== undefined && Number.isFinite(Number(req.query.lng))
      ? Number(req.query.lng)
      : vehicle.currentLng;
    const radiusKm = Math.max(10, Math.min(1500, Number(req.query.radiusKm || 150)));
    const category = String(req.query.category || '').toUpperCase().trim() as ServiceProviderCategory | '';
    const includeAll = req.query.includeAll !== '0';
    const workshops = buildNearbyWorkshopList(state, lat, lng, {
      radiusKm: includeAll ? 1500 : radiusKm,
      category,
      includeOutOfRadius: includeAll,
    }).slice(0, 12);
    res.json({
      vehicleId: vehicle.id,
      regNo: vehicle.regNo,
      currentLat: lat,
      currentLng: lng,
      currentLocationLabel: vehicle.currentLocationLabel || vehicle.availableCity,
      workshops,
    });
  });

  app.post('/api/service-connect/maps/resolve-location', requireAuth, async (req: AuthedRequest, res: Response) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim().slice(0, 180) : '';
    const rawLat = req.body?.lat !== undefined ? Number(req.body.lat) : NaN;
    const rawLng = req.body?.lng !== undefined ? Number(req.body.lng) : NaN;
    const hasCoords =
      Number.isFinite(rawLat) &&
      Number.isFinite(rawLng) &&
      rawLat >= -90 &&
      rawLat <= 90 &&
      rawLng >= -180 &&
      rawLng <= 180;

    if (!hasCoords && !query) {
      res.status(400).json({ message: 'Provide live GPS coordinates (lat, lng) or a shop location query.' });
      return;
    }

    const apiKey = (
      process.env.GOOGLE_MAPS_API_KEY ||
      process.env.VITE_GOOGLE_MAPS_API_KEY ||
      ''
    ).trim();
    const mapsApiConnected = Boolean(apiKey && !apiKey.includes('MY_') && !apiKey.includes('YOUR_GOOGLE_MAPS_API_KEY'));

    const allCities = INDIA_STATES_DIRECTORY.flatMap((st) =>
      st.cities.map((c) => ({ ...c, stateName: st.state }))
    );

    const findNearestCity = (lat: number, lng: number) => {
      let best = allCities[0];
      let bestDist = Infinity;
      for (const c of allCities) {
        const d = haversineDistanceKm(lat, lng, c.lat, c.lng);
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
      return { city: best, distKm: Math.round(bestDist * 10) / 10 };
    };

    if (mapsApiConnected) {
      try {
        if (query && !hasCoords) {
          const placesResp = await fetch('https://places.googleapis.com/v1/places:searchText', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Goog-Api-Key': apiKey,
              'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
              'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.location',
            },
            body: JSON.stringify({
              textQuery: query,
              regionCode: 'IN',
              maxResultCount: 1,
            }),
            signal: AbortSignal.timeout(5000),
          });
          if (placesResp.ok) {
            const pj = (await placesResp.json()) as {
              places?: Array<{
                id?: string;
                displayName?: { text?: string };
                formattedAddress?: string;
                location?: { latitude?: number; longitude?: number };
              }>;
            };
            const first = pj.places?.[0];
            if (first?.location?.latitude != null && first.location.longitude != null) {
              const lat = Number(first.location.latitude.toFixed(5));
              const lng = Number(first.location.longitude.toFixed(5));
              const nearest = findNearestCity(lat, lng);
              const googlePlaceId = first.id;
              const googleMapsUrl = googlePlaceId
                ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}&query_place_id=${encodeURIComponent(googlePlaceId)}`
                : `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
              res.json({
                lat,
                lng,
                formattedAddress: first.formattedAddress || `${nearest.city.name}, ${nearest.city.stateName}`,
                city: nearest.city.name,
                googlePlaceId,
                googleMapsUrl,
                source: 'GOOGLE_MAPS_API',
                mapsApiConnected: true,
              });
              return;
            }
          }
        }

        const geocodeUrl = hasCoords
          ? `https://maps.googleapis.com/maps/api/geocode/json?latlng=${rawLat},${rawLng}&key=${encodeURIComponent(apiKey)}`
          : `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}&region=in&key=${encodeURIComponent(apiKey)}`;
        const geoResp = await fetch(geocodeUrl, { signal: AbortSignal.timeout(5000) });
        if (geoResp.ok) {
          const gj = (await geoResp.json()) as {
            status?: string;
            results?: Array<{
              place_id?: string;
              formatted_address?: string;
              geometry?: { location?: { lat?: number; lng?: number } };
              address_components?: Array<{ long_name?: string; types?: string[] }>;
            }>;
          };
          const first = gj.results?.[0];
          const gLat = first?.geometry?.location?.lat ?? (hasCoords ? rawLat : undefined);
          const gLng = first?.geometry?.location?.lng ?? (hasCoords ? rawLng : undefined);
          if (gLat != null && gLng != null) {
            const lat = Number(gLat.toFixed(5));
            const lng = Number(gLng.toFixed(5));
            const cityComp = first?.address_components?.find(
              (ac) => ac.types?.includes('locality') || ac.types?.includes('administrative_area_level_2')
            );
            const nearest = findNearestCity(lat, lng);
            const googlePlaceId = first?.place_id;
            const googleMapsUrl = googlePlaceId
              ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}&query_place_id=${encodeURIComponent(googlePlaceId)}`
              : `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
            res.json({
              lat,
              lng,
              formattedAddress: first?.formatted_address || `${nearest.city.name}, ${nearest.city.stateName}`,
              city: cityComp?.long_name || nearest.city.name,
              googlePlaceId,
              googleMapsUrl,
              source: 'GOOGLE_MAPS_API',
              mapsApiConnected: true,
            });
            return;
          }
        }
      } catch {
        // Fall back gracefully below
      }
    }

    // Fallback: Resolve query against logistics hubs or resolve live GPS coordinates cleanly
    if (!hasCoords && query) {
      const qLower = query.toLowerCase();
      const matched =
        allCities.find((c) => qLower.includes(c.name.toLowerCase())) ||
        allCities.find((c) => c.name.toLowerCase().includes(qLower)) ||
        allCities[0];
      const lat = Number(matched.lat.toFixed(5));
      const lng = Number(matched.lng.toFixed(5));
      res.json({
        lat,
        lng,
        formattedAddress: `${query}, ${matched.name}, ${matched.stateName}`,
        city: matched.name,
        googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
        source: 'GPS_CORRIDOR_RESOLVER',
        mapsApiConnected,
      });
      return;
    }

    const lat = Number(rawLat.toFixed(5));
    const lng = Number(rawLng.toFixed(5));
    const nearest = findNearestCity(lat, lng);
    let formattedAddress =
      nearest.distKm <= 15
        ? `Near ${nearest.city.name}, ${nearest.city.stateName} (${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E)`
        : `${nearest.distKm} km from ${nearest.city.name}, ${nearest.city.stateName} (${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E)`;

    if (process.env.NODE_ENV !== 'test') {
      try {
        const nomResp = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`,
          {
            headers: { 'User-Agent': 'GoldenWheelsRoadlines/1.0' },
            signal: AbortSignal.timeout(2500),
          }
        );
        if (nomResp.ok) {
          const nj = (await nomResp.json()) as { display_name?: string };
          if (nj.display_name) formattedAddress = nj.display_name.slice(0, 220);
        }
      } catch {
        // Keep clean Indian corridor address fallback
      }
    }

    res.json({
      lat,
      lng,
      formattedAddress,
      city: nearest.city.name,
      googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
      source: 'GPS_GEOLOCATION',
      mapsApiConnected,
    });
  });

  // =========================================================================
  // 2. SERVICE PROVIDERS, DISCOVERY, SUBSCRIPTIONS & CATALOGUE
  // =========================================================================

  app.get('/api/service-connect/plans', (_req: Request, res: Response) => {
    res.json({ plans: SUBSCRIPTION_PLANS });
  });

  app.get('/api/service-connect/providers/nearby', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const lat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
    const lng = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
    const radiusKm = Math.max(10, Math.min(1000, Number(req.query.radiusKm || 180)));
    const category = String(req.query.category || '').toUpperCase().trim() as ServiceProviderCategory | '';
    const city = String(req.query.city || '').toLowerCase().trim();
    const q = String(req.query.q || '').toLowerCase().trim();
    const partSku = String(req.query.partSku || '').toUpperCase().trim();
    const only24x7 = req.query.only24x7 === 'true' || req.query.only24x7 === '1';

    const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

    const eligible = state.serviceProviders.filter((p) => {
      // Strictly gate Google Maps discovery to Admin-APPROVED + PAID active non-expired subscription
      if (!isProviderListedOnMap(p)) return false;
      if (category && !p.categories.includes(category)) return false;
      if (only24x7 && !p.is24x7) return false;
      if (city && !p.city.toLowerCase().includes(city) && !p.address.toLowerCase().includes(city)) {
        return false;
      }
      if (
        q &&
        !p.businessName.toLowerCase().includes(q) &&
        !p.city.toLowerCase().includes(q) &&
        !p.address.toLowerCase().includes(q) &&
        !p.highwayCorridors.some((c) => c.toLowerCase().includes(q))
      ) {
        return false;
      }
      if (partSku) {
        const hasPartInStock = state.providerPartPricing.some(
          (pp) => pp.providerId === p.id && pp.sku.toUpperCase() === partSku && pp.inStock
        );
        if (!hasPartInStock) return false;
      }
      return true;
    });

    const mapped = eligible
      .map((p) => {
        const distanceKm = hasCoords ? haversineDistanceKm(lat!, lng!, p.lat, p.lng) : undefined;
        const partPricing = state.providerPartPricing.filter((pp) => pp.providerId === p.id);
        const inStockItems = partPricing.filter((pp) => pp.inStock && pp.stockQty > 0);
        const gate = getProviderListingGate(p);
        return {
          ...p,
          distanceKm,
          withinServiceRadius: distanceKm != null ? distanceKm <= p.serviceRadiusKm : true,
          subscriptionActive: gate.paymentCompleted,
          paymentCompleted: gate.paymentCompleted,
          kycApproved: gate.kycApproved,
          mapListed: gate.mapListed,
          inStockCount: inStockItems.length,
          inStockParts: inStockItems.slice(0, 6).map((pp) => `${pp.partName} (${pp.stockQty})`),
          partPricing,
        };
      })
      .filter((p) => (hasCoords && p.distanceKm != null ? p.distanceKm <= radiusKm : true))
      .sort((a, b) => {
        if (a.distanceKm != null && b.distanceKm != null) {
          return a.distanceKm - b.distanceKm;
        }
        return b.rating - a.rating;
      });

    res.json({ providers: mapped });
  });

  app.get(
    '/api/service-connect/fleet/passing-trucks',
    requireAuth,
    requireRole('SERVICE_PROVIDER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const state = db.read();
      const provider =
        req.auth!.role === 'ADMIN' && req.query.providerId
          ? state.serviceProviders.find((p) => p.id === String(req.query.providerId))
          : state.serviceProviders.find((p) => p.companyId === req.auth!.companyId);
      if (!provider) {
        res.status(404).json({ message: 'Workshop profile not found.' });
        return;
      }
      const gate = getProviderListingGate(provider);
      if (!gate.mapListed && req.auth!.role !== 'ADMIN') {
        res.json({
          ...gate,
          providerId: provider.id,
          trucks: [],
        });
        return;
      }

      const trucks = state.vehicles
        .filter((v) => typeof v.currentLat === 'number' && typeof v.currentLng === 'number')
        .map((v) => {
          const distanceKm = haversineDistanceKm(provider.lat, provider.lng, v.currentLat!, v.currentLng!);
          return {
            vehicleId: v.id,
            regNo: v.regNo,
            category: v.category,
            operationalStatus: v.operationalStatus || (v.isAvailable ? 'AVAILABLE' : 'IN_TRANSIT'),
            lat: v.currentLat!,
            lng: v.currentLng!,
            locationLabel: v.currentLocationLabel || v.availableCity || 'Highway Corridor',
            gpsUpdatedAt: v.gpsUpdatedAt,
            distanceKm,
          };
        })
        .filter((t) => t.distanceKm <= Math.max(provider.serviceRadiusKm, 120))
        .sort((a, b) => a.distanceKm - b.distanceKm)
        .slice(0, 20);

      res.json({
        ...gate,
        providerId: provider.id,
        trucks,
      });
    }
  );

  app.get('/api/service-connect/catalog', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const category = String(req.query.category || '').toUpperCase().trim() as ComponentCategory | '';
    const q = String(req.query.q || '').toLowerCase().trim();
    const items = state.componentCatalog.filter((item) => {
      if (!item.active && req.auth!.role !== 'ADMIN') return false;
      if (category && item.category !== category) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.sku.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    res.json({ catalog: items });
  });

  app.post(
    '/api/service-connect/catalog',
    requireAuth,
    requireRole('ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const sku = String(req.body?.sku || '').trim().toUpperCase();
      const name = String(req.body?.name || '').trim().slice(0, 140);
      const category = String(req.body?.category || 'ENGINE').toUpperCase() as ComponentCategory;
      if (!sku || !name) {
        res.status(400).json({ message: 'SKU and component name are required.' });
        return;
      }
      const out = db.transaction((state) => {
        const existing = state.componentCatalog.find((c) => c.sku === sku);
        if (existing) {
          existing.name = name;
          existing.category = category;
          existing.compatibleAxles = String(req.body?.compatibleAxles || existing.compatibleAxles);
          existing.standardRateMinPaise = Math.max(0, Math.round(Number(req.body?.standardRateMinPaise ?? existing.standardRateMinPaise)));
          existing.standardRateMaxPaise = Math.max(existing.standardRateMinPaise, Math.round(Number(req.body?.standardRateMaxPaise ?? existing.standardRateMaxPaise)));
          existing.standardLabourPaise = Math.max(0, Math.round(Number(req.body?.standardLabourPaise ?? existing.standardLabourPaise)));
          existing.defaultWarrantyDays = Math.max(0, Math.round(Number(req.body?.defaultWarrantyDays ?? existing.defaultWarrantyDays)));
          existing.gstRatePercent = Math.max(0, Math.min(28, Number(req.body?.gstRatePercent ?? existing.gstRatePercent)));
          existing.active = req.body?.active !== undefined ? Boolean(req.body.active) : existing.active;
          return existing;
        }
        const item = {
          id: `cat-${crypto.randomUUID().slice(0, 8)}`,
          sku,
          name,
          category,
          compatibleAxles: String(req.body?.compatibleAxles || 'All Heavy Commercial Vehicles'),
          unitLabel: String(req.body?.unitLabel || 'Unit'),
          standardRateMinPaise: Math.max(0, Math.round(Number(req.body?.standardRateMinPaise || 100000))),
          standardRateMaxPaise: Math.max(0, Math.round(Number(req.body?.standardRateMaxPaise || 250000))),
          standardLabourPaise: Math.max(0, Math.round(Number(req.body?.standardLabourPaise || 50000))),
          defaultWarrantyDays: Math.max(0, Math.round(Number(req.body?.defaultWarrantyDays || 180))),
          gstRatePercent: Math.max(0, Math.min(28, Number(req.body?.gstRatePercent ?? 18))),
          active: true,
        };
        state.componentCatalog.push(item);
        return item;
      });
      res.status(201).json({ item: out });
    }
  );

  app.get('/api/service-connect/providers/:id/pricing', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const provider = state.serviceProviders.find((p) => p.id === req.params.id);
    if (!provider) {
      res.status(404).json({ message: 'Service provider not found.' });
      return;
    }
    const pricing = state.providerPartPricing.filter((pp) => pp.providerId === provider.id);
    res.json({
      providerId: provider.id,
      businessName: provider.businessName,
      pricing,
      catalog: state.componentCatalog.filter((c) => c.active),
    });
  });

  app.get(
    '/api/service-connect/providers/me',
    requireAuth,
    requireRole('SERVICE_PROVIDER'),
    (req: AuthedRequest, res: Response) => {
      const out = db.transaction((state) => {
        let provider = state.serviceProviders.find((p) => p.companyId === req.auth!.companyId);
        const user = state.users.find((u) => u.id === req.auth!.sub);
        const company = state.companies.find((c) => c.id === req.auth!.companyId);
        if (!provider) {
          const now = new Date().toISOString();
          provider = {
            id: `sp-${crypto.randomUUID().slice(0, 8)}`,
            companyId: req.auth!.companyId,
            userId: req.auth!.sub,
            businessName: company?.name || 'New Highway Workshop',
            ownerName: user?.name || 'Workshop Partner',
            phone: user?.phone || '',
            whatsappPhone: user?.phone || '',
            categories: ['GARAGE', 'MECHANIC'],
            city: company?.city || 'Mumbai',
            address: `${company?.city || 'Mumbai'} Transport Nagar`,
            lat: 19.076,
            lng: 72.8777,
            serviceRadiusKm: 100,
            highwayCorridors: [],
            is24x7: true,
            gstin: company?.gstin || '',
            approvalStatus: 'PENDING',
            rating: 4.5,
            reviewCount: 0,
            avgResponseMinutes: 30,
            subscriptionPlan: 'BASIC',
            subscriptionStatus: 'PENDING_PAYMENT',
            createdAt: now,
            updatedAt: now,
          };
          state.serviceProviders.push(provider);
        }
        const subscriptions = state.providerSubscriptions
          .filter((s) => s.providerId === provider!.id)
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        const pricing = state.providerPartPricing.filter((pp) => pp.providerId === provider!.id);
        const documents = state.documents.filter((d) => d.companyId === provider!.companyId);
        const gate = getProviderListingGate(provider!);
        const hasShopPhoto = Boolean(
          provider!.shopPhotoDataUrl || documents.some((d) => d.type === 'SHOP_PHOTO')
        );
        const hasShopVideo = Boolean(
          provider!.shopVideoDataUrl || documents.some((d) => d.type === 'SHOP_VIDEO')
        );
        const hasBusinessDoc = documents.some((d) =>
          ['WORKSHOP_LICENSE', 'GST', 'PAN'].includes(d.type)
        );
        const mapsKey = (
          process.env.GOOGLE_MAPS_API_KEY ||
          process.env.VITE_GOOGLE_MAPS_API_KEY ||
          ''
        ).trim();
        const mapsApiConnected = Boolean(
          mapsKey && !mapsKey.includes('MY_') && !mapsKey.includes('YOUR_GOOGLE_MAPS_API_KEY')
        );
        return {
          provider: {
            ...provider,
            subscriptionActive: gate.paymentCompleted,
            paymentCompleted: gate.paymentCompleted,
            kycApproved: gate.kycApproved,
            mapListed: gate.mapListed,
            googleMapsUrl:
              provider!.googleMapsUrl ||
              `https://www.google.com/maps/search/?api=1&query=${provider!.lat},${provider!.lng}`,
            inStockCount: pricing.filter((pp) => pp.inStock && pp.stockQty > 0).length,
            partPricing: pricing,
            kycOnboardingSteps: {
              locationVerified: Boolean(provider!.locationVerifiedAt || provider!.googlePlaceId),
              shopPhotoUploaded: hasShopPhoto,
              shopVideoUploaded: hasShopVideo,
              businessDocUploaded: hasBusinessDoc,
            },
          },
          subscriptions,
          pricing,
          documents,
          plans: SUBSCRIPTION_PLANS,
          mapsApiConnected,
        };
      });
      res.json(out);
    }
  );

  app.put(
    '/api/service-connect/providers/me',
    requireAuth,
    requireRole('SERVICE_PROVIDER'),
    (req: AuthedRequest, res: Response) => {
      const out = db.transaction((state) => {
        const provider = state.serviceProviders.find((p) => p.companyId === req.auth!.companyId);
        if (!provider) return { status: 404, message: 'Service provider profile not found.' };
        const now = new Date().toISOString();
        if (req.body?.businessName) provider.businessName = String(req.body.businessName).trim().slice(0, 120);
        if (req.body?.ownerName) provider.ownerName = String(req.body.ownerName).trim().slice(0, 80);
        if (req.body?.phone) provider.phone = String(req.body.phone).trim().slice(0, 20);
        if (req.body?.whatsappPhone) provider.whatsappPhone = String(req.body.whatsappPhone).trim().slice(0, 20);
        if (Array.isArray(req.body?.categories) && req.body.categories.length > 0) {
          provider.categories = req.body.categories.filter((c: string) =>
            ['GARAGE', 'MECHANIC', 'TYRE_SHOP', 'PARTS_SUPPLIER'].includes(c)
          );
        }
        if (req.body?.city) provider.city = String(req.body.city).trim().slice(0, 80);
        if (req.body?.address) provider.address = String(req.body.address).trim().slice(0, 240);
        if (Number.isFinite(Number(req.body?.lat)) && Number.isFinite(Number(req.body?.lng))) {
          provider.lat = Number(req.body.lat);
          provider.lng = Number(req.body.lng);
          provider.locationVerifiedAt = req.body?.locationVerifiedAt
            ? String(req.body.locationVerifiedAt)
            : now;
          provider.googleMapsUrl = req.body?.googleMapsUrl
            ? String(req.body.googleMapsUrl).trim()
            : `https://www.google.com/maps/search/?api=1&query=${provider.lat},${provider.lng}`;
        }
        if (req.body?.googlePlaceId !== undefined) {
          provider.googlePlaceId = req.body.googlePlaceId ? String(req.body.googlePlaceId).trim() : undefined;
        }
        if (req.body?.googleMapsUrl && !Number.isFinite(Number(req.body?.lat))) {
          provider.googleMapsUrl = String(req.body.googleMapsUrl).trim();
        }
        if (Number.isFinite(Number(req.body?.serviceRadiusKm))) {
          provider.serviceRadiusKm = Math.max(10, Math.min(500, Math.round(Number(req.body.serviceRadiusKm))));
        }
        if (Array.isArray(req.body?.highwayCorridors)) {
          provider.highwayCorridors = req.body.highwayCorridors.map((s: unknown) => String(s).trim()).filter(Boolean);
        }
        if (req.body?.is24x7 !== undefined) provider.is24x7 = Boolean(req.body.is24x7);
        if (req.body?.gstin !== undefined) provider.gstin = String(req.body.gstin).trim().toUpperCase();
        if (req.body?.licenseNo !== undefined) provider.licenseNo = String(req.body.licenseNo).trim();
        provider.updatedAt = now;
        const gate = getProviderListingGate(provider);
        return {
          status: 200,
          provider: {
            ...provider,
            subscriptionActive: gate.paymentCompleted,
            paymentCompleted: gate.paymentCompleted,
            kycApproved: gate.kycApproved,
            mapListed: gate.mapListed,
          },
        };
      });
      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:provider-status', out.provider);
      res.json({ provider: out.provider });
    }
  );

  app.post(
    '/api/service-connect/providers/me/documents',
    requireAuth,
    requireRole('SERVICE_PROVIDER'),
    (req: AuthedRequest, res: Response) => {
      const docType = String(req.body?.type || 'WORKSHOP_LICENSE').toUpperCase();
      if (!['WORKSHOP_LICENSE', 'GST', 'PAN', 'SHOP_PHOTO', 'SHOP_VIDEO'].includes(docType)) {
        res.status(400).json({
          message: 'Document type must be WORKSHOP_LICENSE, GST, PAN, SHOP_PHOTO, or SHOP_VIDEO.',
        });
        return;
      }
      const title = String(req.body?.title || `Workshop ${docType.replace(/_/g, ' ')}`)
        .trim()
        .slice(0, 120);
      const previewDataUrl = req.body?.previewDataUrl ? String(req.body.previewDataUrl) : undefined;
      if (previewDataUrl && previewDataUrl.length > 14 * 1024 * 1024) {
        res.status(413).json({
          message: 'Uploaded shop media exceeds 10 MB limit. Capture a shorter clip or photo.',
        });
        return;
      }
      const defaultMime = docType === 'SHOP_VIDEO' ? 'video/webm' : 'image/jpeg';
      const mimeType = req.body?.mimeType ? String(req.body.mimeType) : defaultMime;
      const mediaKind: 'PHOTO' | 'VIDEO' =
        docType === 'SHOP_VIDEO' || mimeType.startsWith('video/') ? 'VIDEO' : 'PHOTO';
      const rawCapLat = req.body?.capturedLat !== undefined ? Number(req.body.capturedLat) : NaN;
      const rawCapLng = req.body?.capturedLng !== undefined ? Number(req.body.capturedLng) : NaN;
      const hasGeoTag =
        Number.isFinite(rawCapLat) &&
        Number.isFinite(rawCapLng) &&
        rawCapLat >= -90 &&
        rawCapLat <= 90 &&
        rawCapLng >= -180 &&
        rawCapLng <= 180;
      const capturedLat = hasGeoTag ? Number(rawCapLat.toFixed(5)) : undefined;
      const capturedLng = hasGeoTag ? Number(rawCapLng.toFixed(5)) : undefined;
      const capturedAddress = req.body?.capturedAddress
        ? String(req.body.capturedAddress).trim().slice(0, 240)
        : undefined;
      const googlePlaceId = req.body?.googlePlaceId
        ? String(req.body.googlePlaceId).trim().slice(0, 140)
        : undefined;
      const googleMapsUrl = req.body?.googleMapsUrl
        ? String(req.body.googleMapsUrl).trim().slice(0, 280)
        : hasGeoTag
        ? `https://www.google.com/maps/search/?api=1&query=${capturedLat},${capturedLng}`
        : undefined;
      const durationSec =
        req.body?.durationSec != null && Number.isFinite(Number(req.body.durationSec))
          ? Math.max(1, Math.min(120, Math.round(Number(req.body.durationSec))))
          : undefined;

      const out = db.transaction((state) => {
        const provider = state.serviceProviders.find((p) => p.companyId === req.auth!.companyId);
        if (!provider) return { status: 404, message: 'Service provider not found.' };
        const now = new Date().toISOString();
        const ext = mediaKind === 'VIDEO' ? (mimeType.includes('mp4') ? 'mp4' : 'webm') : 'jpg';
        const doc = {
          id: `doc-${crypto.randomUUID().slice(0, 8)}`,
          type: docType as 'WORKSHOP_LICENSE' | 'GST' | 'PAN' | 'SHOP_PHOTO' | 'SHOP_VIDEO',
          title,
          fileKey: `${docType.toLowerCase()}-${provider.id}-${Date.now()}.${ext}`,
          companyId: provider.companyId,
          mimeType,
          previewDataUrl,
          mediaKind,
          capturedLat: capturedLat ?? provider.lat,
          capturedLng: capturedLng ?? provider.lng,
          capturedAddress: capturedAddress ?? provider.address,
          googlePlaceId: googlePlaceId ?? provider.googlePlaceId,
          googleMapsUrl:
            googleMapsUrl ??
            provider.googleMapsUrl ??
            `https://www.google.com/maps/search/?api=1&query=${provider.lat},${provider.lng}`,
          capturedAt: req.body?.capturedAt ? String(req.body.capturedAt) : now,
          durationSec,
          uploadedBy: req.auth!.sub,
          status: 'IN_REVIEW' as const,
          uploadedAt: now,
        };
        state.documents.unshift(doc);

        if (docType === 'SHOP_PHOTO' && previewDataUrl) {
          provider.shopPhotoDataUrl = previewDataUrl;
        }
        if (docType === 'SHOP_VIDEO' && previewDataUrl) {
          provider.shopVideoDataUrl = previewDataUrl;
        }
        if (hasGeoTag && req.body?.syncLocationToPin !== false) {
          provider.lat = capturedLat!;
          provider.lng = capturedLng!;
          if (capturedAddress) provider.address = capturedAddress;
          if (googlePlaceId) provider.googlePlaceId = googlePlaceId;
          provider.googleMapsUrl = googleMapsUrl;
          provider.locationVerifiedAt = now;
        }

        if (provider.approvalStatus === 'PENDING' || provider.approvalStatus === 'REJECTED') {
          provider.approvalStatus = 'IN_REVIEW';
          provider.updatedAt = now;
        }
        const notifAdmin = pushNotification(state, {
          role: 'ADMIN',
          title: `Workshop KYC Uploaded · ${provider.businessName}`,
          body: `${doc.title}${
            hasGeoTag ? ` (GPS ${capturedLat!.toFixed(4)}, ${capturedLng!.toFixed(4)})` : ''
          } uploaded for Service Connect verification.`,
          category: 'SERVICE',
          targetUrl: '/admin/service-connect',
        });
        const gate = getProviderListingGate(provider);
        return {
          status: 201,
          doc,
          notifAdmin,
          provider: { ...provider, subscriptionActive: gate.paymentCompleted, ...gate },
        };
      });
      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:provider-status', out.provider);
      broadcastEvent('notification:new', out.notifAdmin);
      res.status(201).json({ document: out.doc, provider: out.provider });
    }
  );

  app.post(
    '/api/service-connect/providers/me/subscription/checkout',
    requireAuth,
    requireRole('SERVICE_PROVIDER'),
    (req: AuthedRequest, res: Response) => {
      const planCode = String(req.body?.planCode || 'PRO').toUpperCase() as SubscriptionPlanCode;
      const plan = SUBSCRIPTION_PLANS.find((pl) => pl.code === planCode);
      if (!plan) {
        res.status(400).json({ message: 'Invalid subscription plan.' });
        return;
      }

      const out = db.transaction((state) => {
        const provider = state.serviceProviders.find((p) => p.companyId === req.auth!.companyId);
        if (!provider) return { status: 404, message: 'Service provider profile not found.' };
        const now = new Date().toISOString();
        const orderId = `order_sc_${crypto.randomUUID().slice(0, 10)}`;
        const sub: ProviderSubscription = {
          id: `sub-${crypto.randomUUID().slice(0, 8)}`,
          providerId: provider.id,
          companyId: provider.companyId,
          planCode: plan.code,
          planLabel: plan.label,
          amountPaise: plan.amountPaise,
          durationDays: plan.durationDays,
          status: 'PENDING_PAYMENT',
          razorpayOrderId: orderId,
          createdAt: now,
        };
        state.providerSubscriptions.unshift(sub);
        return { status: 201, subscription: sub, razorpayOrderId: orderId };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      res.status(201).json({
        subscription: out.subscription,
        razorpayOrderId: out.razorpayOrderId,
        keyId: process.env.RAZORPAY_KEY_ID || 'rzp_test_gwr_service_connect',
      });
    }
  );

  app.post(
    '/api/service-connect/providers/me/subscription/confirm',
    requireAuth,
    requireRole('SERVICE_PROVIDER'),
    (req: AuthedRequest, res: Response) => {
      const subscriptionId = String(req.body?.subscriptionId || '');
      const razorpayOrderId = String(req.body?.razorpayOrderId || '');
      const paymentRef = String(req.body?.paymentRef || `pay_sc_${crypto.randomUUID().slice(0, 10)}`);
      const razorpaySignature = req.body?.razorpaySignature ? String(req.body.razorpaySignature) : undefined;

      // Verify HMAC signature if a live Razorpay secret is configured AND signature is sent
      const rzpSecret = process.env.RAZORPAY_KEY_SECRET || getWebhookSecret();
      if (razorpaySignature && razorpayOrderId && rzpSecret) {
        const expected = crypto
          .createHmac('sha256', rzpSecret)
          .update(`${razorpayOrderId}|${paymentRef}`)
          .digest('hex');
        if (expected !== razorpaySignature && process.env.NODE_ENV === 'production') {
          res.status(401).json({ message: 'Invalid Razorpay signature for subscription renewal.' });
          return;
        }
      }

      const out = db.transaction((state) => {
        const provider = state.serviceProviders.find((p) => p.companyId === req.auth!.companyId);
        if (!provider) return { status: 404, message: 'Service provider profile not found.' };
        const sub = state.providerSubscriptions.find(
          (s) =>
            s.providerId === provider.id &&
            ((subscriptionId && s.id === subscriptionId) || (razorpayOrderId && s.razorpayOrderId === razorpayOrderId))
        );
        if (!sub) return { status: 404, message: 'Subscription checkout order not found.' };

        const now = new Date();
        const nowIso = now.toISOString();
        const baseStart =
          provider.subscriptionValidUntil &&
          new Date(provider.subscriptionValidUntil).getTime() > now.getTime()
            ? new Date(provider.subscriptionValidUntil)
            : now;
        const endsAtDate = new Date(baseStart.getTime() + sub.durationDays * 86400000);
        const endsAtIso = endsAtDate.toISOString();

        sub.status = 'ACTIVE';
        sub.paymentRef = paymentRef;
        sub.paidAt = nowIso;
        sub.startsAt = nowIso;
        sub.endsAt = endsAtIso;

        provider.subscriptionPlan = sub.planCode;
        provider.subscriptionStatus = 'ACTIVE';
        provider.subscriptionValidUntil = endsAtIso;
        provider.updatedAt = nowIso;

        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: provider.ownerName,
          action: 'SERVICE_PROVIDER_SUBSCRIPTION_ACTIVATED',
          entity: 'ServiceProviderProfile',
          entityId: provider.id,
          meta: { planCode: sub.planCode, endsAt: endsAtIso, paymentRef },
          createdAt: nowIso,
        });

        const notifAdmin = pushNotification(state, {
          role: 'ADMIN',
          title: `Subscription Renewed · ${provider.businessName}`,
          body: `${sub.planLabel} activated (${formatInrText(sub.amountPaise)}) valid until ${endsAtIso.slice(0, 10)}.`,
          category: 'SERVICE',
          targetUrl: '/admin/service-connect',
        });

        const gate = getProviderListingGate(provider);
        return {
          status: 200,
          subscription: sub,
          provider: {
            ...provider,
            subscriptionActive: gate.paymentCompleted,
            paymentCompleted: gate.paymentCompleted,
            kycApproved: gate.kycApproved,
            mapListed: gate.mapListed,
          },
          notifAdmin,
        };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:provider-status', out.provider);
      broadcastEvent('notification:new', out.notifAdmin);
      res.json({ subscription: out.subscription, provider: out.provider });
    }
  );

  app.put(
    '/api/service-connect/providers/me/pricing',
    requireAuth,
    requireRole('SERVICE_PROVIDER'),
    (req: AuthedRequest, res: Response) => {
      const entries = Array.isArray(req.body?.items)
        ? req.body.items
        : req.body?.catalogItemId
        ? [req.body]
        : [];
      if (entries.length === 0) {
        res.status(400).json({ message: 'Provide at least one part pricing item.' });
        return;
      }

      const out = db.transaction((state) => {
        const provider = state.serviceProviders.find((p) => p.companyId === req.auth!.companyId);
        if (!provider) return { status: 404, message: 'Service provider profile not found.' };
        const now = new Date().toISOString();
        const updated: ProviderPartPrice[] = [];

        for (const raw of entries) {
          const cat = state.componentCatalog.find((c) => c.id === String(raw.catalogItemId));
          if (!cat) continue;
          const unitPricePaise = Math.max(0, Math.round(Number(raw.unitPricePaise ?? cat.standardRateMinPaise)));
          const labourChargePaise = Math.max(0, Math.round(Number(raw.labourChargePaise ?? cat.standardLabourPaise)));
          const inStock = raw.inStock !== undefined ? Boolean(raw.inStock) : true;
          const stockQty = Math.max(0, Math.round(Number(raw.stockQty ?? (inStock ? 5 : 0))));
          const warrantyDays = Math.max(0, Math.round(Number(raw.warrantyDays ?? cat.defaultWarrantyDays)));
          const notes = raw.notes ? String(raw.notes).trim().slice(0, 140) : undefined;

          const existing = state.providerPartPricing.find(
            (pp) => pp.providerId === provider.id && pp.catalogItemId === cat.id
          );
          if (existing) {
            existing.unitPricePaise = unitPricePaise;
            existing.labourChargePaise = labourChargePaise;
            existing.inStock = inStock;
            existing.stockQty = stockQty;
            existing.warrantyDays = warrantyDays;
            existing.notes = notes;
            existing.updatedAt = now;
            updated.push(existing);
          } else {
            const created: ProviderPartPrice = {
              id: `ppp-${crypto.randomUUID().slice(0, 8)}`,
              providerId: provider.id,
              catalogItemId: cat.id,
              sku: cat.sku,
              partName: cat.name,
              category: cat.category,
              unitPricePaise,
              labourChargePaise,
              inStock,
              stockQty,
              warrantyDays,
              notes,
              updatedAt: now,
            };
            state.providerPartPricing.push(created);
            updated.push(created);
          }
        }

        const allPricing = state.providerPartPricing.filter((pp) => pp.providerId === provider.id);
        const gate = getProviderListingGate(provider);
        return {
          status: 200,
          updated,
          pricing: allPricing,
          providerPayload: {
            ...provider,
            subscriptionActive: gate.paymentCompleted,
            paymentCompleted: gate.paymentCompleted,
            kycApproved: gate.kycApproved,
            mapListed: gate.mapListed,
            inStockCount: allPricing.filter((pp) => pp.inStock && pp.stockQty > 0).length,
          },
        };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:provider-status', out.providerPayload);
      res.json({ updated: out.updated, pricing: out.pricing });
    }
  );

  // =========================================================================
  // 3. TRUCK REPAIR REQUESTS, ESTIMATES, ADDITIONAL EXPENSES & INVOICES
  // =========================================================================

  app.get('/api/service-connect/repairs', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const vehicleId = String(req.query.vehicleId || '').trim();
    const statusFilter = String(req.query.status || '').toUpperCase().trim();

    const visible = state.repairRequests
      .filter((rr) => canViewRepairRequest(state, rr, req.auth!.role, req.auth!.companyId))
      .filter((rr) => (!vehicleId ? true : rr.vehicleId === vehicleId))
      .filter((rr) => (!statusFilter ? true : rr.status === statusFilter))
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .map((rr) => sanitizeRepairForViewer(rr, req.auth!.role));

    res.json({ repairs: visible });
  });

  app.post(
    '/api/service-connect/repairs',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const vehicleId = String(req.body?.vehicleId || '');
      const issueSummary = String(req.body?.issueSummary || '').trim().slice(0, 400);
      const breakdownLocationLabel = String(req.body?.breakdownLocationLabel || '').trim().slice(0, 180);
      const categoryNeeded = String(req.body?.categoryNeeded || 'GARAGE').toUpperCase() as ServiceProviderCategory;
      const urgency = (String(req.body?.urgency || 'HIGH').toUpperCase() as RepairUrgency);
      const providerId = req.body?.providerId ? String(req.body.providerId) : undefined;
      const beforePhotoDataUrls = Array.isArray(req.body?.beforePhotoDataUrls)
        ? req.body.beforePhotoDataUrls.slice(0, 4).map((s: unknown) => String(s))
        : undefined;

      if (!vehicleId || !issueSummary) {
        res.status(400).json({ message: 'vehicleId and issueSummary are required.' });
        return;
      }

      const out = db.transaction((state) => {
        const vehicle = state.vehicles.find((v) => v.id === vehicleId);
        if (!vehicle) return { status: 404, message: 'Vehicle not found.' };
        if (req.auth!.role !== 'ADMIN' && vehicle.ownerId !== req.auth!.companyId) {
          return { status: 403, message: 'Forbidden: vehicle belongs to another fleet owner.' };
        }

        let provider: ServiceProviderProfile | undefined;
        if (providerId) {
          provider = state.serviceProviders.find((p) => p.id === providerId);
          if (!provider) return { status: 404, message: 'Selected service provider not found.' };
          if (provider.approvalStatus !== 'APPROVED' || !isProviderSubscriptionActive(provider)) {
            return {
              status: 409,
              message: 'Selected provider must be Admin-approved with an active subscription.',
            };
          }
        }

        const actor = state.users.find((u) => u.id === req.auth!.sub);
        const now = new Date().toISOString();
        const activeBooking = vehicle.engagedBookingId
          ? state.bookings.find((bk) => bk.id === vehicle.engagedBookingId && !bk.preLoadingCancelledAt)
          : undefined;
        const activeTrip = activeBooking
          ? state.trips.find((t) => t.bookingId === activeBooking.id)
          : undefined;

        const prevOpStatus =
          vehicle.operationalStatus && vehicle.operationalStatus !== 'UNDER_REPAIR'
            ? vehicle.operationalStatus
            : 'AVAILABLE';
        vehicle.operationalStatus = 'UNDER_REPAIR';
        vehicle.isAvailable = false;
        vehicle.operationalStatusNote = issueSummary.slice(0, 140);

        const lat = Number.isFinite(Number(req.body?.breakdownLat))
          ? Number(req.body.breakdownLat)
          : vehicle.currentLat;
        const lng = Number.isFinite(Number(req.body?.breakdownLng))
          ? Number(req.body.breakdownLng)
          : vehicle.currentLng;

        const repair: RepairRequest = {
          id: `rep-${crypto.randomUUID().slice(0, 8)}`,
          code: `REP-${new Date().getFullYear()}-${String(100 + state.repairRequests.length + 1).padStart(4, '0')}`,
          vehicleId: vehicle.id,
          vehicleRegNo: vehicle.regNo,
          vehicleCategory: vehicle.category,
          ownerCompanyId: vehicle.ownerId,
          ownerName: vehicle.ownerName,
          ownerPhone: vehicle.ownerPhone,
          transporterCompanyId: activeBooking?.transporterCompanyId || vehicle.ownerId,
          bookingId: activeBooking?.id,
          bookingCode: activeBooking?.code,
          tripId: activeTrip?.id,
          driverId: activeBooking?.driverId || vehicle.driverId,
          driverName: activeBooking?.driverName || vehicle.driverName,
          driverPhone: activeBooking?.driverPhone || vehicle.driverPhone,
          requestedByUserId: req.auth!.sub,
          requestedByRole: req.auth!.role,
          requestedByName: actor?.name || req.auth!.role,
          providerId: provider?.id,
          providerName: provider?.businessName,
          providerPhone: provider?.phone,
          providerWhatsapp: provider?.whatsappPhone,
          providerAddress: provider?.address,
          providerLat: provider?.lat,
          providerLng: provider?.lng,
          categoryNeeded,
          urgency,
          breakdownLat: lat,
          breakdownLng: lng,
          breakdownLocationLabel:
            breakdownLocationLabel || vehicle.currentLocationLabel || vehicle.availableCity || 'Highway Location',
          issueSummary,
          status: provider ? 'DISPATCHED' : 'REQUESTED',
          previousVehicleOpStatus: prevOpStatus,
          assignedAt: provider ? now : undefined,
          beforePhotoDataUrls,
          estimates: [],
          progressUpdates: [
            {
              id: `rpu-${crypto.randomUUID().slice(0, 8)}`,
              repairRequestId: '',
              stage: provider ? 'DISPATCHED' : 'REQUESTED',
              note: provider
                ? `Repair request raised and dispatched to ${provider.businessName}.`
                : 'Repair request created; truck marked UNDER_REPAIR.',
              actorRole: req.auth!.role,
              actorName: actor?.name || req.auth!.role,
              photoFileKeys: [],
              photoPreviewDataUrls: beforePhotoDataUrls ?? [],
              createdAt: now,
            },
          ],
          createdAt: now,
          updatedAt: now,
        };
        repair.progressUpdates[0].repairRequestId = repair.id;
        vehicle.activeRepairRequestId = repair.id;
        state.repairRequests.unshift(repair);

        const notifications: NotificationItem[] = [];
        if (provider) {
          notifications.push(
            pushNotification(state, {
              role: 'SERVICE_PROVIDER',
              companyId: provider.companyId,
              title: `New Repair Dispatch · ${vehicle.regNo} (${repair.code})`,
              body: `${repair.urgency}: ${issueSummary.slice(0, 90)} at ${repair.breakdownLocationLabel}.`,
              category: 'SERVICE',
              targetUrl: '/service-provider/dashboard',
            })
          );
        }
        if (activeBooking) {
          const load = state.loads.find((l) => l.id === activeBooking.loadId);
          if (load) {
            notifications.push(
              pushNotification(state, {
                role: 'CONSIGNOR',
                companyId: load.consignorId,
                title: `Vehicle Assistance Logged · ${vehicle.regNo}`,
                body: `Service Connect ticket ${repair.code} opened at ${repair.breakdownLocationLabel}. Track live status on your trip screen.`,
                category: 'SERVICE',
                targetUrl: activeTrip ? `/trips/${activeTrip.id}` : `/bookings/${activeBooking.id}`,
              })
            );
          }
        }

        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: actor?.name || req.auth!.role,
          action: 'REPAIR_REQUEST_CREATED',
          entity: 'RepairRequest',
          entityId: repair.id,
          meta: { repairCode: repair.code, vehicleRegNo: vehicle.regNo, providerId: provider?.id },
          createdAt: now,
        });

        return { status: 201, repair, notifications };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:repair-updated', sanitizeRepairForSse(out.repair));
      for (const n of out.notifications) broadcastEvent('notification:new', n);
      res.status(201).json({ repair: out.repair });
    }
  );

  // Driver Roadside Breakdown Endpoint (authenticated by signed Driver Gate Pass token, zero commercial pricing exposed)
  app.post('/api/driver-pass/:token/repair-request', (req: Request, res: Response) => {
    const issueSummary = String(req.body?.issueSummary || '').trim().slice(0, 400);
    const breakdownLocationLabel = String(req.body?.breakdownLocationLabel || '').trim().slice(0, 180);
    const categoryNeeded = String(req.body?.categoryNeeded || 'GARAGE').toUpperCase() as ServiceProviderCategory;
    const requestedProviderId = req.body?.providerId ? String(req.body.providerId).trim() : undefined;
    const lat = Number.isFinite(Number(req.body?.lat)) ? Number(req.body.lat) : undefined;
    const lng = Number.isFinite(Number(req.body?.lng)) ? Number(req.body.lng) : undefined;
    const beforePhotoDataUrls = Array.isArray(req.body?.beforePhotoDataUrls)
      ? req.body.beforePhotoDataUrls.slice(0, 3).map((s: unknown) => String(s))
      : undefined;

    if (!issueSummary) {
      res.status(400).json({ message: 'Please describe the breakdown issue.' });
      return;
    }

    const out = db.transaction((state) => {
      const verified = verifyDriverPassToken(req.params.token, state);
      if (!verified) return { status: 404, message: 'Invalid or expired Driver Gate Pass.' };
      const { booking, trip, load, vehicle } = verified;
      if (!vehicle) return { status: 404, message: 'Assigned vehicle not found.' };

      const now = new Date().toISOString();
      const useLat = lat ?? vehicle.currentLat;
      const useLng = lng ?? vehicle.currentLng;

      // Prefer explicit driver-picked approved+paid workshop, else auto-suggest nearest listed workshop
      let nearestProvider: ServiceProviderProfile | undefined;
      if (requestedProviderId) {
        const chosen = state.serviceProviders.find((p) => p.id === requestedProviderId);
        if (!chosen || !isProviderListedOnMap(chosen)) {
          return {
            status: 409,
            message: 'Selected workshop is not currently active and approved on Service Connect.',
          };
        }
        nearestProvider = chosen;
      } else if (useLat != null && useLng != null) {
        const candidates = state.serviceProviders
          .filter((p) => isProviderListedOnMap(p))
          .map((p) => ({ p, dist: haversineDistanceKm(useLat, useLng, p.lat, p.lng) }))
          .filter((entry) => entry.dist <= entry.p.serviceRadiusKm)
          .sort((a, b) => a.dist - b.dist);
        nearestProvider = candidates[0]?.p;
      }

      const prevOp =
        vehicle.operationalStatus && vehicle.operationalStatus !== 'UNDER_REPAIR'
          ? vehicle.operationalStatus
          : 'IN_TRANSIT';
      vehicle.operationalStatus = 'UNDER_REPAIR';
      vehicle.isAvailable = false;
      vehicle.operationalStatusNote = `Driver SOS: ${issueSummary.slice(0, 120)}`;
      if (useLat != null && useLng != null) {
        vehicle.currentLat = useLat;
        vehicle.currentLng = useLng;
        vehicle.gpsUpdatedAt = now;
      }

      const repair: RepairRequest = {
        id: `rep-${crypto.randomUUID().slice(0, 8)}`,
        code: `REP-${new Date().getFullYear()}-${String(100 + state.repairRequests.length + 1).padStart(4, '0')}`,
        vehicleId: vehicle.id,
        vehicleRegNo: vehicle.regNo,
        vehicleCategory: vehicle.category,
        ownerCompanyId: vehicle.ownerId,
        ownerName: vehicle.ownerName,
        ownerPhone: vehicle.ownerPhone,
        transporterCompanyId: booking.transporterCompanyId || vehicle.ownerId,
        bookingId: booking.id,
        bookingCode: booking.code,
        tripId: trip.id,
        driverId: booking.driverId || vehicle.driverId,
        driverName: booking.driverName || vehicle.driverName || 'Driver',
        driverPhone: booking.driverPhone || vehicle.driverPhone,
        requestedByUserId: booking.driverId || 'driver-pass',
        requestedByRole: 'DRIVER',
        requestedByName: booking.driverName || 'Assigned Driver',
        providerId: nearestProvider?.id,
        providerName: nearestProvider?.businessName,
        providerPhone: nearestProvider?.phone,
        providerWhatsapp: nearestProvider?.whatsappPhone,
        providerAddress: nearestProvider?.address,
        providerLat: nearestProvider?.lat,
        providerLng: nearestProvider?.lng,
        categoryNeeded,
        urgency: 'EMERGENCY_ROADSIDE',
        breakdownLat: useLat,
        breakdownLng: useLng,
        breakdownLocationLabel:
          breakdownLocationLabel ||
          vehicle.currentLocationLabel ||
          (load ? `${load.originCity} → ${load.destCity} Corridor` : 'Highway Roadside'),
        issueSummary,
        status: nearestProvider ? 'DISPATCHED' : 'REQUESTED',
        previousVehicleOpStatus: prevOp,
        assignedAt: nearestProvider ? now : undefined,
        beforePhotoDataUrls,
        estimates: [],
        progressUpdates: [
          {
            id: `rpu-${crypto.randomUUID().slice(0, 8)}`,
            repairRequestId: '',
            stage: nearestProvider ? 'DISPATCHED' : 'REQUESTED',
            note: nearestProvider
              ? `Driver SOS logged. Auto-dispatched to nearest approved workshop: ${nearestProvider.businessName}.`
              : 'Driver SOS logged. Awaiting Fleet Owner workshop assignment.',
            actorRole: 'DRIVER',
            actorName: booking.driverName || 'Assigned Driver',
            photoFileKeys: [],
            photoPreviewDataUrls: beforePhotoDataUrls ?? [],
            createdAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      };
      repair.progressUpdates[0].repairRequestId = repair.id;
      vehicle.activeRepairRequestId = repair.id;
      state.repairRequests.unshift(repair);

      const notifs: NotificationItem[] = [];
      notifs.push(
        pushNotification(state, {
          role: 'TRANSPORTER',
          companyId: booking.transporterCompanyId || vehicle.ownerId,
          title: `Driver Roadside SOS · ${vehicle.regNo} (${repair.code})`,
          body: `${repair.driverName}: ${issueSummary.slice(0, 90)} at ${repair.breakdownLocationLabel}.`,
          category: 'SERVICE',
          targetUrl: '/service-connect',
        })
      );
      if (nearestProvider) {
        notifs.push(
          pushNotification(state, {
            role: 'SERVICE_PROVIDER',
            companyId: nearestProvider.companyId,
            title: `Emergency SOS Dispatch · ${vehicle.regNo}`,
            body: `${issueSummary.slice(0, 80)} near ${repair.breakdownLocationLabel}.`,
            category: 'SERVICE',
            targetUrl: '/service-provider/dashboard',
          })
        );
      }
      if (load) {
        notifs.push(
          pushNotification(state, {
            role: 'CONSIGNOR',
            companyId: load.consignorId,
            title: `Vehicle Assistance Alert · ${vehicle.regNo}`,
            body: `Roadside assistance ticket ${repair.code} active for booking ${booking.code}.`,
            category: 'SERVICE',
            targetUrl: `/trips/${trip.id}`,
          })
        );
      }

      return { status: 201, repair: sanitizeRepairForViewer(repair, 'DRIVER'), notifs };
    });

    if ('message' in out) {
      res.status(out.status).json({ message: out.message });
      return;
    }
    broadcastEvent('service:repair-updated', sanitizeRepairForSse(out.repair));
    for (const n of out.notifs) broadcastEvent('notification:new', n);
    res.status(201).json({ repair: out.repair });
  });

  app.get('/api/service-connect/repairs/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const repair = state.repairRequests.find((rr) => rr.id === req.params.id);
    if (!repair) {
      res.status(404).json({ message: 'Repair request not found.' });
      return;
    }
    if (!canViewRepairRequest(state, repair, req.auth!.role, req.auth!.companyId)) {
      res.status(403).json({ message: 'Forbidden: you cannot access this repair ticket.' });
      return;
    }
    res.json({ repair: sanitizeRepairForViewer(repair, req.auth!.role) });
  });

  app.post(
    '/api/service-connect/repairs/:id/assign',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const providerId = String(req.body?.providerId || '');
      if (!providerId) {
        res.status(400).json({ message: 'providerId is required.' });
        return;
      }

      const out = db.transaction((state) => {
        const repair = state.repairRequests.find((rr) => rr.id === req.params.id);
        if (!repair) return { status: 404, message: 'Repair request not found.' };
        if (!isRepairOwnerOrTransporter(repair, req.auth!.role, req.auth!.companyId)) {
          return { status: 403, message: 'Forbidden.' };
        }
        const provider = state.serviceProviders.find((p) => p.id === providerId);
        if (!provider) return { status: 404, message: 'Service provider not found.' };
        if (!isProviderListedOnMap(provider)) {
          return {
            status: 409,
            message: 'Provider must have APPROVED KYC and a PAID active subscription.',
          };
        }

        const actor = state.users.find((u) => u.id === req.auth!.sub);
        const now = new Date().toISOString();
        repair.providerId = provider.id;
        repair.providerName = provider.businessName;
        repair.providerPhone = provider.phone;
        repair.providerWhatsapp = provider.whatsappPhone;
        repair.providerAddress = provider.address;
        repair.providerLat = provider.lat;
        repair.providerLng = provider.lng;
        repair.assignedAt = now;
        repair.providerDeclinedReason = undefined;
        repair.status = 'DISPATCHED';
        repair.updatedAt = now;
        repair.progressUpdates.push({
          id: `rpu-${crypto.randomUUID().slice(0, 8)}`,
          repairRequestId: repair.id,
          stage: 'DISPATCHED',
          note: `Assigned to ${provider.businessName} (${provider.city}).`,
          actorRole: req.auth!.role,
          actorName: actor?.name || req.auth!.role,
          photoFileKeys: [],
          photoPreviewDataUrls: [],
          createdAt: now,
        });

        const notifications: NotificationItem[] = [
          pushNotification(state, {
            role: 'SERVICE_PROVIDER',
            companyId: provider.companyId,
            title: `Repair Assigned · ${repair.vehicleRegNo} (${repair.code})`,
            body: `${repair.issueSummary.slice(0, 90)} at ${repair.breakdownLocationLabel}.`,
            category: 'SERVICE',
            targetUrl: '/service-provider/dashboard',
          }),
        ];
        const notifConsignor = pushRepairConsignorNotification(
          state,
          repair,
          pushNotification,
          `Workshop Assigned · ${repair.vehicleRegNo}`,
          `${provider.businessName} (${provider.city}) dispatched for roadside/workshop service (${repair.code}).`
        );
        if (notifConsignor) notifications.push(notifConsignor);

        return { status: 200, repair, notifications };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:repair-updated', sanitizeRepairForSse(out.repair));
      for (const n of out.notifications) broadcastEvent('notification:new', n);
      res.json({ repair: out.repair });
    }
  );

  app.post(
    '/api/service-connect/repairs/:id/provider-response',
    requireAuth,
    requireRole('SERVICE_PROVIDER'),
    (req: AuthedRequest, res: Response) => {
      const action = String(req.body?.action || '').toUpperCase();
      if (!['ACCEPT', 'DECLINE'].includes(action)) {
        res.status(400).json({ message: 'action must be ACCEPT or DECLINE.' });
        return;
      }

      const out = db.transaction((state) => {
        const provider = state.serviceProviders.find((p) => p.companyId === req.auth!.companyId);
        if (!provider) return { status: 404, message: 'Service provider profile not found.' };
        const repair = state.repairRequests.find((rr) => rr.id === req.params.id);
        if (!repair) return { status: 404, message: 'Repair request not found.' };
        if (repair.providerId !== provider.id) {
          return { status: 403, message: 'Forbidden: repair is assigned to a different workshop.' };
        }
        const now = new Date().toISOString();

        if (action === 'ACCEPT') {
          repair.providerAcceptedAt = now;
          repair.status = 'INSPECTING';
          repair.updatedAt = now;
          repair.progressUpdates.push({
            id: `rpu-${crypto.randomUUID().slice(0, 8)}`,
            repairRequestId: repair.id,
            stage: 'INSPECTING',
            note: `${provider.businessName} accepted job and started vehicle inspection.`,
            actorRole: 'SERVICE_PROVIDER',
            actorName: provider.ownerName,
            photoFileKeys: [],
            photoPreviewDataUrls: [],
            createdAt: now,
          });
        } else {
          const reason = String(req.body?.reason || 'Workshop capacity full').trim().slice(0, 180);
          repair.providerDeclinedReason = reason;
          repair.providerId = undefined;
          repair.providerName = undefined;
          repair.providerPhone = undefined;
          repair.providerWhatsapp = undefined;
          repair.providerAddress = undefined;
          repair.providerLat = undefined;
          repair.providerLng = undefined;
          repair.status = 'REQUESTED';
          repair.updatedAt = now;
          repair.progressUpdates.push({
            id: `rpu-${crypto.randomUUID().slice(0, 8)}`,
            repairRequestId: repair.id,
            stage: 'REQUESTED',
            note: `Workshop declined dispatch (${reason}). Ready to assign another approved workshop.`,
            actorRole: 'SERVICE_PROVIDER',
            actorName: provider.ownerName,
            photoFileKeys: [],
            photoPreviewDataUrls: [],
            createdAt: now,
          });
        }

        const notifications: NotificationItem[] = [
          pushNotification(state, {
            role: 'TRANSPORTER',
            companyId: repair.ownerCompanyId,
            title:
              action === 'ACCEPT'
                ? `Workshop Accepted · ${repair.code}`
                : `Workshop Declined · ${repair.code}`,
            body:
              action === 'ACCEPT'
                ? `${provider.businessName} has started inspection for ${repair.vehicleRegNo}.`
                : `${provider.businessName} declined (${repair.providerDeclinedReason}). Reassign another workshop.`,
            category: 'SERVICE',
            targetUrl: '/service-connect',
          }),
        ];
        const notifConsignor = pushRepairConsignorNotification(
          state,
          repair,
          pushNotification,
          action === 'ACCEPT'
            ? `Workshop Inspection Started · ${repair.vehicleRegNo}`
            : `Workshop Reassignment Pending · ${repair.vehicleRegNo}`,
          action === 'ACCEPT'
            ? `${provider.businessName} started inspecting ${repair.vehicleRegNo} (${repair.code}).`
            : `${provider.businessName} could not attend; fleet owner reassigning workshop.`
        );
        if (notifConsignor) notifications.push(notifConsignor);

        return { status: 200, repair, notifications };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:repair-updated', sanitizeRepairForSse(out.repair));
      for (const n of out.notifications) broadcastEvent('notification:new', n);
      res.json({ repair: out.repair });
    }
  );

  app.post(
    '/api/service-connect/repairs/:id/inspection',
    requireAuth,
    requireRole('SERVICE_PROVIDER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const findings = String(req.body?.findings || '').trim().slice(0, 500);
      if (!findings) {
        res.status(400).json({ message: 'Inspection findings are required.' });
        return;
      }
      const out = db.transaction((state) => {
        const repair = state.repairRequests.find((rr) => rr.id === req.params.id);
        if (!repair) return { status: 404, message: 'Repair request not found.' };
        const provider = state.serviceProviders.find((p) => p.companyId === req.auth!.companyId);
        if (req.auth!.role !== 'ADMIN' && (!provider || repair.providerId !== provider.id)) {
          return { status: 403, message: 'Forbidden: only the assigned workshop can submit inspection.' };
        }
        const now = new Date().toISOString();
        const photoPreviewDataUrls: string[] = Array.isArray(req.body?.photoPreviewDataUrls)
          ? req.body.photoPreviewDataUrls.slice(0, 6).map((s: unknown) => String(s))
          : [];
        const odometerKm = Number.isFinite(Number(req.body?.odometerKm))
          ? Number(req.body.odometerKm)
          : undefined;
        repair.inspection = {
          id: `insp-${crypto.randomUUID().slice(0, 8)}`,
          repairRequestId: repair.id,
          providerId: repair.providerId || provider?.id || '',
          mechanicName: String(req.body?.mechanicName || provider?.ownerName || 'Lead Mechanic').trim(),
          findings,
          severity:
            req.body?.severity === 'CRITICAL' || req.body?.severity === 'MINOR'
              ? req.body.severity
              : 'MODERATE',
          recommendedActions: String(req.body?.recommendedActions || findings).trim().slice(0, 400),
          estimatedCompletionHours: Math.max(1, Math.min(240, Number(req.body?.estimatedCompletionHours || 4))),
          odometerKm,
          photoFileKeys: photoPreviewDataUrls.map((_, i) => `insp-${repair.id}-${i + 1}.jpg`),
          photoPreviewDataUrls,
          submittedAt: now,
        };
        if (repair.status === 'DISPATCHED' || repair.status === 'REQUESTED') {
          repair.status = 'INSPECTING';
        }
        if (odometerKm != null) {
          const vehicle = state.vehicles.find((v) => v.id === repair.vehicleId);
          if (vehicle) vehicle.odometerKm = odometerKm;
        }
        repair.updatedAt = now;
        repair.progressUpdates.push({
          id: `rpu-${crypto.randomUUID().slice(0, 8)}`,
          repairRequestId: repair.id,
          stage: repair.status,
          note: `Inspection logged (${repair.inspection.severity}): ${findings.slice(0, 120)}`,
          actorRole: req.auth!.role,
          actorName: repair.inspection.mechanicName,
          photoFileKeys: repair.inspection.photoFileKeys,
          photoPreviewDataUrls,
          createdAt: now,
        });
        const notifications: NotificationItem[] = [
          pushNotification(state, {
            role: 'TRANSPORTER',
            companyId: repair.ownerCompanyId,
            title: `Workshop Inspection Logged · ${repair.code}`,
            body: `${repair.inspection.severity}: ${findings.slice(0, 110)} (Est. ${repair.inspection.estimatedCompletionHours}h)`,
            category: 'SERVICE',
            targetUrl: '/service-connect',
          }),
        ];
        const notifConsignor = pushRepairConsignorNotification(
          state,
          repair,
          pushNotification,
          `Vehicle Inspection Update · ${repair.vehicleRegNo}`,
          `${repair.providerName || 'Workshop'} logged ${repair.inspection.severity} findings (Est. ${repair.inspection.estimatedCompletionHours}h).`
        );
        if (notifConsignor) notifications.push(notifConsignor);

        return { status: 200, repair, notifications };
      });
      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:repair-updated', sanitizeRepairForSse(out.repair));
      for (const n of out.notifications) broadcastEvent('notification:new', n);
      res.json({ repair: out.repair });
    }
  );

  app.post(
    '/api/service-connect/repairs/:id/estimates',
    requireAuth,
    requireRole('SERVICE_PROVIDER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const estType = (String(req.body?.type || 'INITIAL').toUpperCase() === 'ADDITIONAL_EXPENSE'
        ? 'ADDITIONAL_EXPENSE'
        : 'INITIAL') as RepairEstimateType;
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      const computed = computeEstimateTotals(rawItems);
      if (computed.items.length === 0) {
        res.status(400).json({ message: 'At least one itemized part, labour, or callout line is required.' });
        return;
      }

      const out = db.transaction((state) => {
        const repair = state.repairRequests.find((rr) => rr.id === req.params.id);
        if (!repair) return { status: 404, message: 'Repair request not found.' };
        const provider = state.serviceProviders.find((p) => p.companyId === req.auth!.companyId);
        if (req.auth!.role !== 'ADMIN' && (!provider || repair.providerId !== provider.id)) {
          return { status: 403, message: 'Forbidden: only the assigned workshop can submit estimates.' };
        }
        const actor = state.users.find((u) => u.id === req.auth!.sub);
        const now = new Date().toISOString();
        const estimate: RepairEstimate = {
          id: `est-${crypto.randomUUID().slice(0, 8)}`,
          repairRequestId: repair.id,
          providerId: repair.providerId || provider?.id || '',
          type: estType,
          version: repair.estimates.length + 1,
          title: String(
            req.body?.title ||
              (estType === 'ADDITIONAL_EXPENSE'
                ? 'Supplemental Additional Expense Request'
                : 'Initial Repair Estimate')
          )
            .trim()
            .slice(0, 140),
          reasonNote: req.body?.reasonNote ? String(req.body.reasonNote).trim().slice(0, 300) : undefined,
          items: computed.items,
          subtotalPartsPaise: computed.subtotalPartsPaise,
          subtotalLabourPaise: computed.subtotalLabourPaise,
          taxPaise: computed.taxPaise,
          totalPaise: computed.totalPaise,
          status: 'PENDING_APPROVAL',
          submittedByUserId: req.auth!.sub,
          submittedByName: actor?.name || provider?.ownerName || 'Workshop',
          submittedAt: now,
        };
        repair.estimates.push(estimate);
        repair.status =
          estType === 'ADDITIONAL_EXPENSE' ? 'ADDITIONAL_EXPENSE_PENDING' : 'ESTIMATE_SUBMITTED';
        repair.updatedAt = now;
        repair.progressUpdates.push({
          id: `rpu-${crypto.randomUUID().slice(0, 8)}`,
          repairRequestId: repair.id,
          stage: repair.status,
          note:
            estType === 'ADDITIONAL_EXPENSE'
              ? `Additional expense request (${formatInrText(estimate.totalPaise)}) submitted: ${estimate.reasonNote || estimate.title}`
              : `Itemized estimate v${estimate.version} (${formatInrText(estimate.totalPaise)}) submitted for approval.`,
          actorRole: req.auth!.role,
          actorName: estimate.submittedByName,
          photoFileKeys: [],
          photoPreviewDataUrls: [],
          createdAt: now,
        });

        const notifOwner = pushNotification(state, {
          role: 'TRANSPORTER',
          companyId: repair.ownerCompanyId,
          title:
            estType === 'ADDITIONAL_EXPENSE'
              ? `Additional Expense Approval Required · ${repair.code}`
              : `Repair Estimate Submitted · ${repair.code}`,
          body: `${repair.providerName || 'Workshop'} sent ${estimate.title} (${formatInrText(estimate.totalPaise)}) for ${repair.vehicleRegNo}.`,
          category: 'SERVICE',
          targetUrl: '/service-connect',
        });

        return { status: 201, repair, estimate, notifOwner };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent(
        estType === 'ADDITIONAL_EXPENSE' ? 'service:expense-requested' : 'service:estimate-submitted',
        { repairId: out.repair.id, status: out.repair.status, estimateId: out.estimate.id }
      );
      broadcastEvent('service:repair-updated', sanitizeRepairForSse(out.repair));
      broadcastEvent('notification:new', out.notifOwner);
      res.status(201).json({ estimate: out.estimate, repair: out.repair });
    }
  );

  app.post(
    '/api/service-connect/repairs/:id/estimates/:estimateId/decision',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const decision = String(req.body?.decision || '').toUpperCase();
      if (!['APPROVE', 'REJECT'].includes(decision)) {
        res.status(400).json({ message: 'decision must be APPROVE or REJECT.' });
        return;
      }

      const out = db.transaction((state) => {
        const repair = state.repairRequests.find((rr) => rr.id === req.params.id);
        if (!repair) return { status: 404, message: 'Repair request not found.' };
        if (!isRepairOwnerOrTransporter(repair, req.auth!.role, req.auth!.companyId)) {
          return { status: 403, message: 'Forbidden: only the Truck Owner / Transporter or Admin can decide estimates.' };
        }
        const estimate = repair.estimates.find((e) => e.id === req.params.estimateId);
        if (!estimate) return { status: 404, message: 'Estimate not found.' };
        if (estimate.status !== 'PENDING_APPROVAL') {
          return { status: 409, message: `Estimate is already ${estimate.status}.` };
        }

        const actor = state.users.find((u) => u.id === req.auth!.sub);
        const now = new Date().toISOString();
        const decisionNote = req.body?.decisionNote ? String(req.body.decisionNote).trim().slice(0, 240) : undefined;
        estimate.status = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
        estimate.decidedByUserId = req.auth!.sub;
        estimate.decidedByName = actor?.name || req.auth!.role;
        estimate.decidedAt = now;
        estimate.decisionNote = decisionNote;

        const hasAnyPendingAdditional = repair.estimates.some(
          (e) => e.status === 'PENDING_APPROVAL' && e.type === 'ADDITIONAL_EXPENSE'
        );
        const hasAnyApproved = repair.estimates.some((e) => e.status === 'APPROVED');
        if (decision === 'APPROVE') {
          repair.status = hasAnyPendingAdditional ? 'ADDITIONAL_EXPENSE_PENDING' : 'IN_REPAIR';
        } else {
          repair.status = hasAnyApproved ? 'IN_REPAIR' : 'INSPECTING';
        }
        repair.updatedAt = now;
        repair.progressUpdates.push({
          id: `rpu-${crypto.randomUUID().slice(0, 8)}`,
          repairRequestId: repair.id,
          stage: repair.status,
          note: `${estimate.type === 'ADDITIONAL_EXPENSE' ? 'Additional expense' : 'Estimate'} (${formatInrText(estimate.totalPaise)}) ${
            decision === 'APPROVE' ? 'APPROVED' : 'REJECTED'
          } by ${estimate.decidedByName}${decisionNote ? ` · ${decisionNote}` : ''}.`,
          actorRole: req.auth!.role,
          actorName: estimate.decidedByName,
          photoFileKeys: [],
          photoPreviewDataUrls: [],
          createdAt: now,
        });

        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: estimate.decidedByName,
          action: decision === 'APPROVE' ? 'REPAIR_ESTIMATE_APPROVED' : 'REPAIR_ESTIMATE_REJECTED',
          entity: 'RepairEstimate',
          entityId: estimate.id,
          meta: { repairCode: repair.code, type: estimate.type, totalPaise: estimate.totalPaise },
          createdAt: now,
        });

        const notifications: NotificationItem[] = [];
        if (repair.providerId) {
          const prov = state.serviceProviders.find((p) => p.id === repair.providerId);
          if (prov) {
            notifications.push(
              pushNotification(state, {
                role: 'SERVICE_PROVIDER',
                companyId: prov.companyId,
                title: `${estimate.type === 'ADDITIONAL_EXPENSE' ? 'Supplemental Expense' : 'Estimate'} ${
                  decision === 'APPROVE' ? 'Approved' : 'Rejected'
                } · ${repair.code}`,
                body: `${estimate.decidedByName} ${decision === 'APPROVE' ? 'approved' : 'declined'} ${formatInrText(estimate.totalPaise)} for ${repair.vehicleRegNo}.`,
                category: 'SERVICE',
                targetUrl: '/service-provider/dashboard',
              })
            );
          }
        }
        if (decision === 'APPROVE') {
          const notifConsignor = pushRepairConsignorNotification(
            state,
            repair,
            pushNotification,
            `Repair Work Approved & Started · ${repair.vehicleRegNo}`,
            `${repair.providerName || 'Workshop'} is now carrying out approved repairs (${repair.code}).`
          );
          if (notifConsignor) notifications.push(notifConsignor);
        }

        return { status: 200, repair, estimate, notifications };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:repair-updated', sanitizeRepairForSse(out.repair));
      for (const n of out.notifications) broadcastEvent('notification:new', n);
      res.json({ estimate: out.estimate, repair: out.repair });
    }
  );

  app.post(
    '/api/service-connect/repairs/:id/progress',
    requireAuth,
    requireRole('SERVICE_PROVIDER', 'TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const stage = String(req.body?.stage || 'IN_REPAIR').toUpperCase() as RepairStatus;
      const note = String(req.body?.note || '').trim().slice(0, 400);
      if (!note) {
        res.status(400).json({ message: 'Progress update note is required.' });
        return;
      }
      if (!['INSPECTING', 'ESTIMATE_APPROVED', 'IN_REPAIR', 'READY'].includes(stage)) {
        res.status(400).json({ message: 'Stage must be INSPECTING, ESTIMATE_APPROVED, IN_REPAIR, or READY.' });
        return;
      }

      const out = db.transaction((state) => {
        const repair = state.repairRequests.find((rr) => rr.id === req.params.id);
        if (!repair) return { status: 404, message: 'Repair request not found.' };
        const provider = state.serviceProviders.find((p) => p.companyId === req.auth!.companyId);
        const allowed =
          req.auth!.role === 'ADMIN' ||
          isRepairOwnerOrTransporter(repair, req.auth!.role, req.auth!.companyId) ||
          Boolean(provider && repair.providerId === provider.id);
        if (!allowed) return { status: 403, message: 'Forbidden.' };

        const actor = state.users.find((u) => u.id === req.auth!.sub);
        const now = new Date().toISOString();
        const photoPreviewDataUrls: string[] = Array.isArray(req.body?.photoPreviewDataUrls)
          ? req.body.photoPreviewDataUrls.slice(0, 6).map((s: unknown) => String(s))
          : [];
        repair.status = stage;
        repair.updatedAt = now;
        repair.progressUpdates.push({
          id: `rpu-${crypto.randomUUID().slice(0, 8)}`,
          repairRequestId: repair.id,
          stage,
          note,
          actorRole: req.auth!.role,
          actorName: actor?.name || provider?.ownerName || req.auth!.role,
          photoFileKeys: photoPreviewDataUrls.map((_, i) => `prog-${repair.id}-${Date.now()}-${i + 1}.jpg`),
          photoPreviewDataUrls,
          createdAt: now,
        });

        const notifications: NotificationItem[] = [];
        if (req.auth!.role === 'SERVICE_PROVIDER') {
          notifications.push(
            pushNotification(state, {
              role: 'TRANSPORTER',
              companyId: repair.ownerCompanyId,
              title: `Repair Update (${stage}) · ${repair.vehicleRegNo}`,
              body: note.slice(0, 120),
              category: 'SERVICE',
              targetUrl: '/service-connect',
            })
          );
        }
        const notifConsignor = pushRepairConsignorNotification(
          state,
          repair,
          pushNotification,
          `Truck Repair Status: ${stage} · ${repair.vehicleRegNo}`,
          note.slice(0, 120)
        );
        if (notifConsignor) notifications.push(notifConsignor);

        return { status: 200, repair, notifications };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:repair-updated', sanitizeRepairForSse(out.repair));
      for (const n of out.notifications) broadcastEvent('notification:new', n);
      res.json({ repair: out.repair });
    }
  );

  app.post(
    '/api/service-connect/repairs/:id/invoice',
    requireAuth,
    requireRole('SERVICE_PROVIDER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const out = db.transaction((state) => {
        const repair = state.repairRequests.find((rr) => rr.id === req.params.id);
        if (!repair) return { status: 404, message: 'Repair request not found.' };
        const provider = state.serviceProviders.find(
          (p) => p.id === repair.providerId || p.companyId === req.auth!.companyId
        );
        if (req.auth!.role !== 'ADMIN' && (!provider || repair.providerId !== provider.id)) {
          return { status: 403, message: 'Forbidden: only the assigned workshop can issue final invoice.' };
        }

        const approvedItems = repair.estimates
          .filter((e) => e.status === 'APPROVED')
          .flatMap((e) => e.items);
        if (approvedItems.length === 0) {
          return {
            status: 409,
            message: 'Owner must approve at least one estimate before generating the final invoice.',
          };
        }

        const subtotalPaise = approvedItems.reduce(
          (sum, it) =>
            sum +
            (it.itemType === 'PART'
              ? (it.unitPricePaise + it.labourPaise) * it.qty
              : (it.unitPricePaise + it.labourPaise) * it.qty),
          0
        );
        const totalTaxPaise = approvedItems.reduce(
          (sum, it) => sum + Math.max(0, it.lineTotalPaise - (it.unitPricePaise + it.labourPaise) * it.qty),
          0
        );
        const cgstPaise = Math.floor(totalTaxPaise / 2);
        const sgstPaise = totalTaxPaise - cgstPaise;
        const grandTotalPaise = subtotalPaise + totalTaxPaise;
        const now = new Date().toISOString();

        const invoice: RepairInvoice = {
          id: `rinv-${crypto.randomUUID().slice(0, 8)}`,
          invoiceNumber: `INV-SC-${new Date().getFullYear()}-${String(1000 + state.repairRequests.length).slice(-4)}`,
          repairRequestId: repair.id,
          providerId: repair.providerId || provider?.id || '',
          providerName: repair.providerName || provider?.businessName || 'Workshop',
          providerGstin: provider?.gstin,
          ownerCompanyId: repair.ownerCompanyId,
          ownerCompanyName: repair.ownerName,
          vehicleRegNo: repair.vehicleRegNo,
          items: approvedItems,
          subtotalPaise,
          cgstPaise,
          sgstPaise,
          igstPaise: 0,
          totalTaxPaise,
          grandTotalPaise,
          paymentStatus: 'UNPAID',
          issuedAt: now,
        };
        repair.invoice = invoice;
        repair.status = 'READY';
        repair.updatedAt = now;
        repair.progressUpdates.push({
          id: `rpu-${crypto.randomUUID().slice(0, 8)}`,
          repairRequestId: repair.id,
          stage: 'READY',
          note: `Truck ready for dispatch. Final Tax Invoice ${invoice.invoiceNumber} (${formatInrText(grandTotalPaise)}) issued.`,
          actorRole: req.auth!.role,
          actorName: provider?.ownerName || 'Workshop',
          photoFileKeys: [],
          photoPreviewDataUrls: [],
          createdAt: now,
        });

        const notifications: NotificationItem[] = [
          pushNotification(state, {
            role: 'TRANSPORTER',
            companyId: repair.ownerCompanyId,
            title: `Truck Ready & Repair Invoice Issued · ${repair.vehicleRegNo}`,
            body: `${invoice.invoiceNumber} for ${formatInrText(grandTotalPaise)} ready for payment settlement.`,
            category: 'SERVICE',
            targetUrl: '/service-connect',
          }),
        ];
        const notifConsignor = pushRepairConsignorNotification(
          state,
          repair,
          pushNotification,
          `Truck Repair Completed & Ready · ${repair.vehicleRegNo}`,
          `${repair.providerName || 'Workshop'} marked ${repair.vehicleRegNo} READY after repair.`
        );
        if (notifConsignor) notifications.push(notifConsignor);

        return { status: 201, repair, invoice, notifications };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:repair-updated', sanitizeRepairForSse(out.repair));
      for (const n of out.notifications) broadcastEvent('notification:new', n);
      res.status(201).json({ invoice: out.invoice, repair: out.repair });
    }
  );

  app.post(
    '/api/service-connect/repairs/:id/pay-invoice',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const paymentMethod = String(req.body?.paymentMethod || 'UPI / Razorpay Escrow').trim().slice(0, 60);
      const paymentRef = String(req.body?.paymentRef || `pay_sc_${crypto.randomUUID().slice(0, 10)}`).trim();

      const out = db.transaction((state) => {
        const repair = state.repairRequests.find((rr) => rr.id === req.params.id);
        if (!repair) return { status: 404, message: 'Repair request not found.' };
        if (!isRepairOwnerOrTransporter(repair, req.auth!.role, req.auth!.companyId)) {
          return { status: 403, message: 'Forbidden.' };
        }
        if (!repair.invoice) {
          return { status: 409, message: 'Final repair invoice has not been generated yet.' };
        }
        if (repair.invoice.paymentStatus === 'PAID') {
          return { status: 200, repair, invoice: repair.invoice, alreadyPaid: true };
        }

        const now = new Date().toISOString();
        const actor = state.users.find((u) => u.id === req.auth!.sub);
        repair.invoice.paymentStatus = 'PAID';
        repair.invoice.paymentMethod = paymentMethod;
        repair.invoice.paymentRef = paymentRef;
        repair.invoice.receiptNumber = `RCP-SC-${new Date().getFullYear()}-${String(1000 + state.repairRequests.length).slice(-4)}`;
        repair.invoice.paidAt = now;
        repair.status = 'COMPLETED';
        repair.completedAt = now;
        repair.updatedAt = now;

        repair.progressUpdates.push({
          id: `rpu-${crypto.randomUUID().slice(0, 8)}`,
          repairRequestId: repair.id,
          stage: 'COMPLETED',
          note: `Invoice paid (${formatInrText(repair.invoice.grandTotalPaise)}, Ref: ${paymentRef}). Receipt ${repair.invoice.receiptNumber} generated & vehicle released.`,
          actorRole: req.auth!.role,
          actorName: actor?.name || req.auth!.role,
          photoFileKeys: [],
          photoPreviewDataUrls: [],
          createdAt: now,
        });

        // Restore Vehicle operationalStatus & availability (unless currently engaged on a booking)
        const vehicle = state.vehicles.find((v) => v.id === repair.vehicleId);
        const currentOdo = repair.inspection?.odometerKm || vehicle?.odometerKm;
        if (vehicle) {
          vehicle.activeRepairRequestId = undefined;
          vehicle.operationalStatus = vehicle.engagedBookingId
            ? 'IN_TRANSIT'
            : repair.previousVehicleOpStatus && repair.previousVehicleOpStatus !== 'UNDER_REPAIR'
            ? repair.previousVehicleOpStatus
            : 'AVAILABLE';
          vehicle.isAvailable = !vehicle.engagedBookingId && vehicle.operationalStatus === 'AVAILABLE';
          vehicle.operationalStatusNote = `Repaired & cleared (${repair.code})`;
          if (currentOdo != null) vehicle.odometerKm = currentOdo;
        }

        // Write Maintenance Logbook & Component Replacement Warranty Records
        const maintRecord: VehicleMaintenanceRecord = {
          id: `vmr-${crypto.randomUUID().slice(0, 8)}`,
          vehicleId: repair.vehicleId,
          vehicleRegNo: repair.vehicleRegNo,
          ownerCompanyId: repair.ownerCompanyId,
          repairRequestId: repair.id,
          repairCode: repair.code,
          providerId: repair.providerId,
          providerName: repair.providerName,
          serviceType: repair.urgency === 'SCHEDULED' ? 'PREVENTIVE_SERVICE' : 'BREAKDOWN_REPAIR',
          summary: `${repair.issueSummary} · ${repair.invoice.items.map((i) => i.partName).join(', ')}`.slice(0, 260),
          odometerKm: currentOdo,
          totalCostPaise: repair.invoice.grandTotalPaise,
          invoiceNumber: repair.invoice.invoiceNumber,
          receiptNumber: repair.invoice.receiptNumber,
          completedAt: now,
          nextServiceDueKm: currentOdo ? currentOdo + 20000 : undefined,
          nextServiceDueAt: addDaysIso(90),
        };
        state.vehicleMaintenanceRecords.unshift(maintRecord);

        for (const it of repair.invoice.items) {
          if (it.itemType !== 'PART') continue;
          const catItem = it.catalogItemId
            ? state.componentCatalog.find((c) => c.id === it.catalogItemId)
            : undefined;
          state.componentReplacements.unshift({
            id: `cmp-${crypto.randomUUID().slice(0, 8)}`,
            vehicleId: repair.vehicleId,
            vehicleRegNo: repair.vehicleRegNo,
            ownerCompanyId: repair.ownerCompanyId,
            repairRequestId: repair.id,
            providerId: repair.providerId || '',
            providerName: repair.providerName || 'Workshop',
            catalogItemId: it.catalogItemId,
            sku: it.sku,
            partName: it.partName,
            category: catItem?.category || 'OTHER',
            qty: it.qty,
            warrantyDays: it.warrantyDays,
            warrantyExpiresAt: addDaysIso(it.warrantyDays || 90),
            odometerKm: currentOdo,
            replacedAt: now,
          });
        }

        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: actor?.name || req.auth!.role,
          action: 'REPAIR_INVOICE_PAID_COMPLETED',
          entity: 'RepairRequest',
          entityId: repair.id,
          meta: {
            invoiceNumber: repair.invoice.invoiceNumber,
            receiptNumber: repair.invoice.receiptNumber,
            grandTotalPaise: repair.invoice.grandTotalPaise,
          },
          createdAt: now,
        });

        const notifications: NotificationItem[] = [];
        if (repair.providerId) {
          const prov = state.serviceProviders.find((p) => p.id === repair.providerId);
          if (prov) {
            notifications.push(
              pushNotification(state, {
                role: 'SERVICE_PROVIDER',
                companyId: prov.companyId,
                title: `Repair Payment Settled · ${repair.code}`,
                body: `${formatInrText(repair.invoice.grandTotalPaise)} settled (${repair.invoice.receiptNumber}).`,
                category: 'SERVICE',
                targetUrl: '/service-provider/dashboard',
              })
            );
          }
        }
        const notifConsignor = pushRepairConsignorNotification(
          state,
          repair,
          pushNotification,
          `Truck Released & Resuming Transit · ${repair.vehicleRegNo}`,
          `${repair.code} completed. ${repair.vehicleRegNo} is cleared to resume haulage.`
        );
        if (notifConsignor) notifications.push(notifConsignor);

        return { status: 200, repair, invoice: repair.invoice, maintRecord, notifications };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:repair-updated', sanitizeRepairForSse(out.repair));
      for (const n of out.notifications ?? []) broadcastEvent('notification:new', n);
      res.json({ repair: out.repair, invoice: out.invoice, maintenanceRecord: out.maintRecord });
    }
  );

  app.post(
    '/api/service-connect/repairs/:id/cancel',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const reason = String(req.body?.reason || 'Cancelled by fleet owner').trim().slice(0, 200);
      const out = db.transaction((state) => {
        const repair = state.repairRequests.find((rr) => rr.id === req.params.id);
        if (!repair) return { status: 404, message: 'Repair request not found.' };
        if (!isRepairOwnerOrTransporter(repair, req.auth!.role, req.auth!.companyId)) {
          return { status: 403, message: 'Forbidden.' };
        }
        if (repair.status === 'COMPLETED' || repair.invoice?.paymentStatus === 'PAID') {
          return { status: 409, message: 'Completed or paid repair tickets cannot be cancelled.' };
        }
        const now = new Date().toISOString();
        repair.status = 'CANCELLED';
        repair.updatedAt = now;
        const actor = state.users.find((u) => u.id === req.auth!.sub);
        repair.progressUpdates.push({
          id: `rpu-${crypto.randomUUID().slice(0, 8)}`,
          repairRequestId: repair.id,
          stage: 'CANCELLED',
          note: `Repair ticket cancelled: ${reason}`,
          actorRole: req.auth!.role,
          actorName: actor?.name || req.auth!.role,
          photoFileKeys: [],
          photoPreviewDataUrls: [],
          createdAt: now,
        });
        const vehicle = state.vehicles.find((v) => v.id === repair.vehicleId);
        if (vehicle && vehicle.activeRepairRequestId === repair.id) {
          vehicle.activeRepairRequestId = undefined;
          vehicle.operationalStatus = vehicle.engagedBookingId
            ? 'IN_TRANSIT'
            : repair.previousVehicleOpStatus || 'AVAILABLE';
          vehicle.isAvailable = !vehicle.engagedBookingId && vehicle.operationalStatus === 'AVAILABLE';
        }
        const notifications: NotificationItem[] = [];
        if (repair.providerId) {
          const prov = state.serviceProviders.find((p) => p.id === repair.providerId);
          if (prov) {
            notifications.push(
              pushNotification(state, {
                role: 'SERVICE_PROVIDER',
                companyId: prov.companyId,
                title: `Repair Ticket Cancelled · ${repair.code}`,
                body: `${repair.vehicleRegNo}: ${reason}`,
                category: 'SERVICE',
                targetUrl: '/service-provider/dashboard',
              })
            );
          }
        }
        const notifConsignor = pushRepairConsignorNotification(
          state,
          repair,
          pushNotification,
          `Service Ticket Cancelled · ${repair.vehicleRegNo}`,
          `Ticket ${repair.code} was closed by the fleet owner (${reason}).`
        );
        if (notifConsignor) notifications.push(notifConsignor);

        return { status: 200, repair, notifications };
      });
      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:repair-updated', sanitizeRepairForSse(out.repair));
      for (const n of out.notifications) broadcastEvent('notification:new', n);
      res.json({ repair: out.repair });
    }
  );

  app.get('/api/service-connect/repairs/:id/invoice.pdf', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const repair = state.repairRequests.find((rr) => rr.id === req.params.id);
    if (!repair) {
      res.status(404).json({ message: 'Repair request not found.' });
      return;
    }
    if (req.auth!.role === 'CONSIGNOR') {
      res.status(403).json({ message: 'Forbidden: repair tax invoices are restricted to Fleet Owners, Workshops, and Admin.' });
      return;
    }
    if (!canViewRepairRequest(state, repair, req.auth!.role, req.auth!.companyId)) {
      res.status(403).json({ message: 'Forbidden.' });
      return;
    }
    if (!repair.invoice) {
      res.status(409).json({ message: 'Repair invoice has not been generated yet.' });
      return;
    }
    const html = renderRepairInvoiceHtml(repair, repair.invoice);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  });

  app.post(
    '/api/service-connect/repairs/:id/whatsapp-dispatch',
    requireAuth,
    requireRole('TRANSPORTER', 'SERVICE_PROVIDER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const out = db.transaction((state) => {
        const repair = state.repairRequests.find((rr) => rr.id === req.params.id);
        if (!repair) return { status: 404, message: 'Repair request not found.' };
        if (!canViewRepairRequest(state, repair, req.auth!.role, req.auth!.companyId)) {
          return { status: 403, message: 'Forbidden.' };
        }
        const messages = buildRepairWhatsAppMessages(repair, state);
        const now = new Date().toISOString();
        const entries = Object.values(messages).map((m) => ({
          id: `rwa-${crypto.randomUUID().slice(0, 8)}`,
          repairRequestId: repair.id,
          recipientRole: m.role,
          recipientName: m.name,
          recipientPhone: m.phone,
          summaryTitle: `${repair.code} · ${m.role}`,
          messagePreview: m.message,
          createdAt: now,
        }));
        state.repairWhatsappDispatches.unshift(...entries);
        return { status: 200, messages, dispatches: entries };
      });
      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      res.json({ messages: out.messages, dispatches: out.dispatches });
    }
  );

  // =========================================================================
  // 4. VEHICLE MAINTENANCE LOGBOOK, COMPONENTS & DISPUTES
  // =========================================================================

  app.get('/api/service-connect/vehicles/:id/maintenance', requireAuth, (req: AuthedRequest, res: Response) => {
    const state = db.read();
    const vehicle = state.vehicles.find((v) => v.id === req.params.id);
    if (!vehicle) {
      res.status(404).json({ message: 'Vehicle not found.' });
      return;
    }
    if (req.auth!.role === 'CONSIGNOR') {
      res.status(403).json({ message: 'Forbidden: vehicle maintenance and component pricing records are private to fleet owners.' });
      return;
    }
    if (req.auth!.role === 'TRANSPORTER' && vehicle.ownerId !== req.auth!.companyId) {
      res.status(403).json({ message: 'Forbidden: vehicle belongs to another transporter.' });
      return;
    }
    if (req.auth!.role === 'SERVICE_PROVIDER') {
      const prov = state.serviceProviders.find((p) => p.companyId === req.auth!.companyId);
      const assigned = prov && state.repairRequests.some((r) => r.vehicleId === vehicle.id && r.providerId === prov.id);
      if (!assigned) {
        res.status(403).json({ message: 'Forbidden.' });
        return;
      }
    }

    const maintenanceRecords = state.vehicleMaintenanceRecords
      .filter((r) => r.vehicleId === vehicle.id)
      .sort((a, b) => new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime());
    const componentReplacements = state.componentReplacements
      .filter((c) => c.vehicleId === vehicle.id)
      .sort((a, b) => new Date(b.replacedAt).getTime() - new Date(a.replacedAt).getTime());
    const repairs = state.repairRequests
      .filter((rr) => rr.vehicleId === vehicle.id)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

    res.json({
      vehicleId: vehicle.id,
      vehicleRegNo: vehicle.regNo,
      odometerKm: vehicle.odometerKm,
      maintenanceRecords,
      componentReplacements,
      repairs,
    });
  });

  app.post(
    '/api/service-connect/vehicles/:id/maintenance',
    requireAuth,
    requireRole('TRANSPORTER', 'ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const summary = String(req.body?.summary || '').trim().slice(0, 300);
      if (!summary) {
        res.status(400).json({ message: 'Service summary is required.' });
        return;
      }
      const out = db.transaction((state) => {
        const vehicle = state.vehicles.find((v) => v.id === req.params.id);
        if (!vehicle) return { status: 404, message: 'Vehicle not found.' };
        if (req.auth!.role !== 'ADMIN' && vehicle.ownerId !== req.auth!.companyId) {
          return { status: 403, message: 'Forbidden.' };
        }
        const now = new Date().toISOString();
        const odo = req.body?.odometerKm != null ? Number(req.body.odometerKm) : vehicle.odometerKm;
        if (Number.isFinite(odo)) vehicle.odometerKm = Number(odo);
        const rec: VehicleMaintenanceRecord = {
          id: `vmr-${crypto.randomUUID().slice(0, 8)}`,
          vehicleId: vehicle.id,
          vehicleRegNo: vehicle.regNo,
          ownerCompanyId: vehicle.ownerId,
          providerName: req.body?.providerName ? String(req.body.providerName).trim() : 'In-House Fleet Workshop',
          serviceType:
            req.body?.serviceType === 'TYRE_REPLACEMENT' || req.body?.serviceType === 'INSPECTION'
              ? req.body.serviceType
              : 'PREVENTIVE_SERVICE',
          summary,
          odometerKm: Number.isFinite(odo) ? Number(odo) : undefined,
          totalCostPaise: Math.max(0, Math.round(Number(req.body?.totalCostPaise || 0))),
          invoiceNumber: req.body?.invoiceNumber ? String(req.body.invoiceNumber).trim() : undefined,
          completedAt: now,
          nextServiceDueKm: Number.isFinite(Number(req.body?.nextServiceDueKm))
            ? Number(req.body.nextServiceDueKm)
            : Number.isFinite(odo)
            ? Number(odo) + 20000
            : undefined,
          nextServiceDueAt: req.body?.nextServiceDueAt
            ? String(req.body.nextServiceDueAt)
            : addDaysIso(90),
        };
        state.vehicleMaintenanceRecords.unshift(rec);
        return { status: 201, record: rec };
      });
      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      res.status(201).json({ record: out.record });
    }
  );

  app.post(
    '/api/service-connect/repairs/:id/disputes',
    requireAuth,
    requireRole('TRANSPORTER', 'SERVICE_PROVIDER'),
    (req: AuthedRequest, res: Response) => {
      const reason = String(req.body?.reason || '').trim().slice(0, 120);
      const description = String(req.body?.description || '').trim().slice(0, 400);
      if (!reason || !description) {
        res.status(400).json({ message: 'Dispute reason and description are required.' });
        return;
      }
      const out = db.transaction((state) => {
        const repair = state.repairRequests.find((rr) => rr.id === req.params.id);
        if (!repair) return { status: 404, message: 'Repair request not found.' };
        if (!canViewRepairRequest(state, repair, req.auth!.role, req.auth!.companyId)) {
          return { status: 403, message: 'Forbidden.' };
        }
        const actor = state.users.find((u) => u.id === req.auth!.sub);
        const now = new Date().toISOString();
        const dispute: ServiceDispute = {
          id: `sdisp-${crypto.randomUUID().slice(0, 8)}`,
          repairRequestId: repair.id,
          repairCode: repair.code,
          vehicleRegNo: repair.vehicleRegNo,
          providerId: repair.providerId || '',
          providerName: repair.providerName || 'Unassigned',
          raisedById: req.auth!.sub,
          raisedByName: actor?.name || req.auth!.role,
          raisedByRole: req.auth!.role,
          reason,
          description,
          status: 'OPEN',
          createdAt: now,
        };
        state.serviceDisputes.unshift(dispute);
        const notifAdmin = pushNotification(state, {
          role: 'ADMIN',
          title: `Service Connect Dispute Raised · ${repair.code}`,
          body: `${dispute.raisedByName}: ${reason}`,
          category: 'SERVICE',
          targetUrl: '/admin/service-connect',
        });
        return { status: 201, dispute, notifAdmin };
      });
      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('notification:new', out.notifAdmin);
      res.status(201).json({ dispute: out.dispute });
    }
  );

  // =========================================================================
  // 5. ADMIN GOVERNANCE: APPROVALS, SUBSCRIPTIONS, DISPUTES, AUDIT & GPS
  // =========================================================================

  app.get(
    '/api/admin/service-connect/overview',
    requireAuth,
    requireRole('ADMIN'),
    (_req: AuthedRequest, res: Response) => {
      const state = db.read();
      const providers = state.serviceProviders.map((p) => {
        const gate = getProviderListingGate(p);
        const inStockCount = state.providerPartPricing.filter(
          (pp) => pp.providerId === p.id && pp.inStock && pp.stockQty > 0
        ).length;
        const providerDocs = state.documents.filter(
          (d) =>
            d.companyId === p.companyId &&
            ['WORKSHOP_LICENSE', 'GST', 'PAN', 'SHOP_PHOTO', 'SHOP_VIDEO'].includes(d.type)
        );
        return {
          ...p,
          subscriptionActive: gate.paymentCompleted,
          paymentCompleted: gate.paymentCompleted,
          kycApproved: gate.kycApproved,
          mapListed: gate.mapListed,
          googleMapsUrl:
            p.googleMapsUrl || `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`,
          inStockCount,
          documents: providerDocs,
        };
      });
      const serviceAuditLogs = state.auditLogs
        .filter((l) =>
          [
            'GpsProviderConfig',
            'ServiceProviderProfile',
            'RepairRequest',
            'RepairEstimate',
            'ServiceDispute',
          ].includes(l.entity)
        )
        .slice(0, 60);

      res.json({
        summary: {
          totalProviders: providers.length,
          approvedActiveProviders: providers.filter((p) => p.mapListed).length,
          pendingApprovalProviders: providers.filter((p) =>
            ['PENDING', 'IN_REVIEW'].includes(p.approvalStatus)
          ).length,
          expiredSubscriptionProviders: providers.filter(
            (p) => p.approvalStatus === 'APPROVED' && !p.paymentCompleted
          ).length,
          activeRepairsCount: state.repairRequests.filter(
            (r) => !['COMPLETED', 'CANCELLED'].includes(r.status)
          ).length,
          openDisputesCount: state.serviceDisputes.filter((d) => d.status !== 'RESOLVED').length,
          gpsProvidersCount: state.gpsProviders.length,
        },
        providers,
        documents: state.documents.filter((d) =>
          ['WORKSHOP_LICENSE', 'GST', 'PAN', 'SHOP_PHOTO', 'SHOP_VIDEO'].includes(d.type)
        ),
        subscriptions: state.providerSubscriptions,
        repairs: state.repairRequests,
        disputes: state.serviceDisputes,
        gpsProviders: state.gpsProviders.map(sanitizeGpsProviderForViewer),
        catalog: state.componentCatalog,
        auditLogs: serviceAuditLogs,
      });
    }
  );

  app.post(
    '/api/admin/service-connect/providers/:id/review',
    requireAuth,
    requireRole('ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const decision = String(req.body?.decision || '').toUpperCase();
      if (!['APPROVED', 'REJECTED'].includes(decision)) {
        res.status(400).json({ message: 'decision must be APPROVED or REJECTED.' });
        return;
      }
      const out = db.transaction((state) => {
        const provider = state.serviceProviders.find((p) => p.id === req.params.id);
        if (!provider) return { status: 404, message: 'Service provider not found.' };
        const adminUser = state.users.find((u) => u.id === req.auth!.sub);
        const now = new Date().toISOString();
        provider.approvalStatus = decision as 'APPROVED' | 'REJECTED';
        provider.updatedAt = now;
        if (decision === 'APPROVED') {
          provider.approvedAt = now;
          provider.approvedBy = adminUser?.name || 'Admin';
          provider.rejectionReason = undefined;
        } else {
          provider.rejectionReason = String(req.body?.reason || 'Verification incomplete').trim().slice(0, 200);
        }

        const comp = state.companies.find((c) => c.id === provider.companyId);
        if (comp) comp.kyc = provider.approvalStatus;

        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: adminUser?.name || 'Admin',
          action: decision === 'APPROVED' ? 'SERVICE_PROVIDER_APPROVED' : 'SERVICE_PROVIDER_REJECTED',
          entity: 'ServiceProviderProfile',
          entityId: provider.id,
          meta: { businessName: provider.businessName, decision },
          createdAt: now,
        });

        const gate = getProviderListingGate(provider);
        const notifProvider = pushNotification(state, {
          role: 'SERVICE_PROVIDER',
          companyId: provider.companyId,
          title:
            decision === 'APPROVED'
              ? `Workshop Approved by GWR · ${provider.businessName}`
              : `Workshop Verification Update · ${provider.businessName}`,
          body:
            decision === 'APPROVED'
              ? gate.paymentCompleted
                ? 'Your workshop KYC is approved & subscription is active — now LIVE on Google Maps!'
                : 'Your workshop KYC is approved. Complete your subscription payment to appear live on Google Maps.'
              : `Action needed: ${provider.rejectionReason}`,
          category: 'SERVICE',
          targetUrl: '/service-provider/dashboard',
        });

        return {
          status: 200,
          provider: {
            ...provider,
            subscriptionActive: gate.paymentCompleted,
            paymentCompleted: gate.paymentCompleted,
            kycApproved: gate.kycApproved,
            mapListed: gate.mapListed,
          },
          notifProvider,
        };
      });

      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:provider-status', out.provider);
      broadcastEvent('notification:new', out.notifProvider);
      res.json({ provider: out.provider });
    }
  );

  app.post(
    '/api/admin/service-connect/providers/:id/subscription',
    requireAuth,
    requireRole('ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const action = String(req.body?.action || 'EXTEND').toUpperCase();
      const days = Math.max(1, Math.min(730, Math.round(Number(req.body?.days || 90))));
      const out = db.transaction((state) => {
        const provider = state.serviceProviders.find((p) => p.id === req.params.id);
        if (!provider) return { status: 404, message: 'Service provider not found.' };
        const adminUser = state.users.find((u) => u.id === req.auth!.sub);
        const now = new Date();
        const nowIso = now.toISOString();

        if (action === 'EXPIRE' || action === 'SUSPEND') {
          provider.subscriptionStatus = action === 'EXPIRE' ? 'EXPIRED' : 'CANCELLED';
          provider.subscriptionValidUntil = new Date(now.getTime() - 60000).toISOString();
        } else {
          const base =
            provider.subscriptionValidUntil &&
            new Date(provider.subscriptionValidUntil).getTime() > now.getTime()
              ? new Date(provider.subscriptionValidUntil)
              : now;
          provider.subscriptionStatus = 'ACTIVE';
          provider.subscriptionValidUntil = new Date(base.getTime() + days * 86400000).toISOString();
          if (req.body?.planCode && ['BASIC', 'PRO', 'FLEET_PARTNER'].includes(req.body.planCode)) {
            provider.subscriptionPlan = req.body.planCode;
          }
        }
        provider.updatedAt = nowIso;

        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: adminUser?.name || 'Admin',
          action: `ADMIN_SUBSCRIPTION_${action}`,
          entity: 'ServiceProviderProfile',
          entityId: provider.id,
          meta: {
            subscriptionStatus: provider.subscriptionStatus,
            subscriptionValidUntil: provider.subscriptionValidUntil,
          },
          createdAt: nowIso,
        });

        const gate = getProviderListingGate(provider);
        return {
          status: 200,
          provider: {
            ...provider,
            subscriptionActive: gate.paymentCompleted,
            paymentCompleted: gate.paymentCompleted,
            kycApproved: gate.kycApproved,
            mapListed: gate.mapListed,
          },
        };
      });
      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      broadcastEvent('service:provider-status', out.provider);
      res.json({ provider: out.provider });
    }
  );

  app.post(
    '/api/admin/service-connect/disputes/:id/resolve',
    requireAuth,
    requireRole('ADMIN'),
    (req: AuthedRequest, res: Response) => {
      const resolution = String(req.body?.resolution || '').trim().slice(0, 400);
      if (!resolution) {
        res.status(400).json({ message: 'Dispute resolution summary is required.' });
        return;
      }
      const out = db.transaction((state) => {
        const dispute = state.serviceDisputes.find((d) => d.id === req.params.id);
        if (!dispute) return { status: 404, message: 'Service dispute not found.' };
        const adminUser = state.users.find((u) => u.id === req.auth!.sub);
        const now = new Date().toISOString();
        dispute.status = 'RESOLVED';
        dispute.resolution = resolution;
        dispute.refundAmountPaise = Math.max(0, Math.round(Number(req.body?.refundAmountPaise || 0)));
        dispute.resolvedBy = adminUser?.name || 'Admin';
        dispute.resolvedAt = now;

        state.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.auth!.sub,
          actorName: adminUser?.name || 'Admin',
          action: 'SERVICE_DISPUTE_RESOLVED',
          entity: 'ServiceDispute',
          entityId: dispute.id,
          meta: { repairCode: dispute.repairCode, refundAmountPaise: dispute.refundAmountPaise },
          createdAt: now,
        });

        return { status: 200, dispute };
      });
      if ('message' in out) {
        res.status(out.status).json({ message: out.message });
        return;
      }
      res.json({ dispute: out.dispute });
    }
  );
}
