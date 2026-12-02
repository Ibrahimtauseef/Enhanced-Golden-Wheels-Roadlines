import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardList,
  Clock,
  CreditCard,
  FileText,
  History,
  Link2,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  Plus,
  RefreshCw,
  Satellite,
  Search,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
  Truck,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { DocumentScanOverlay, type ScannedDocumentResult } from '../components/DocumentScanOverlay';
import { RepairWhatsAppHub } from '../components/RepairWhatsAppHub';
import {
  ServiceConnectMapsHub,
  type FleetTelemetryItem,
} from '../components/ServiceConnectMapsHub';
import { useToast } from '../components/ToastContext';
import { api, getAuthToken } from '../lib/api';
import { buildTelHref, buildWhatsAppHref } from '../lib/whatsapp';
import {
  formatDateTimeIN,
  formatINR,
  INDIAN_CITIES,
  type ComponentCatalogItem,
  type GpsProviderConfigDto,
  type GpsProviderType,
  type NearbyWorkshopSummary,
  type ProviderPartPrice,
  type RepairRequest,
  type RepairStatus,
  type RepairUrgency,
  type ServiceProviderCategory,
  type ServiceProviderProfile,
  type VehicleGpsBinding,
  type VehicleTelemetryPoint,
} from '../types';

type HubTab = 'LIVE_MAP' | 'WORKSHOPS' | 'REPAIRS' | 'GPS_CONFIG';

const REPAIR_STAGE_STEPS: Array<{ key: RepairStatus; label: string }> = [
  { key: 'REQUESTED', label: 'Requested' },
  { key: 'DISPATCHED', label: 'Dispatched' },
  { key: 'INSPECTING', label: 'Inspecting' },
  { key: 'ESTIMATE_SUBMITTED', label: 'Estimate' },
  { key: 'IN_REPAIR', label: 'In Repair' },
  { key: 'READY', label: 'Ready & Billed' },
  { key: 'COMPLETED', label: 'Paid & Released' },
];

function getRepairStatusBadge(status: RepairStatus): string {
  switch (status) {
    case 'COMPLETED':
      return 'bg-[#e6f4ec] text-[#17643d]';
    case 'READY':
      return 'bg-[#d5e3ff] text-[#001633]';
    case 'ADDITIONAL_EXPENSE_PENDING':
    case 'ESTIMATE_SUBMITTED':
      return 'bg-[#fff3e6] text-[#9e5305]';
    case 'CANCELLED':
      return 'bg-[#ffdad6] text-[#93000a]';
    default:
      return 'bg-[#f2f4f7] text-[#191c1e]';
  }
}

export function ServiceConnectHubPage() {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<HubTab>('LIVE_MAP');
  const [loading, setLoading] = useState(true);

  // Core state
  const [fleet, setFleet] = useState<FleetTelemetryItem[]>([]);
  const [providers, setProviders] = useState<ServiceProviderProfile[]>([]);
  const [repairs, setRepairs] = useState<RepairRequest[]>([]);
  const [catalog, setCatalog] = useState<ComponentCatalogItem[]>([]);
  const [gpsProviders, setGpsProviders] = useState<GpsProviderConfigDto[]>([]);
  const [bindings, setBindings] = useState<VehicleGpsBinding[]>([]);

  // Proximity nearby workshop alert state
  const [proximityAlert, setProximityAlert] = useState<{
    vehicleRegNo: string;
    vehicleId: string;
    locationLabel: string;
    workshops: NearbyWorkshopSummary[];
  } | null>(null);
  const [selectedNearbyWorkshops, setSelectedNearbyWorkshops] = useState<NearbyWorkshopSummary[]>([]);

  // Selection & telemetry history
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('');
  const [selectedProviderId, setSelectedProviderId] = useState<string>('');
  const [selectedRepairId, setSelectedRepairId] = useState<string>('');
  const [vehicleHistory, setVehicleHistory] = useState<VehicleTelemetryPoint[]>([]);

  // Nearby Workshop filters
  const [filterCity, setFilterCity] = useState('');
  const [filterCategory, setFilterCategory] = useState<ServiceProviderCategory | ''>('');
  const [filterPartSku, setFilterPartSku] = useState('');
  const [filter24x7, setFilter24x7] = useState(false);
  const [expandedPricingProviderId, setExpandedPricingProviderId] = useState<string | null>(null);
  const [providerPricingMap, setProviderPricingMap] = useState<Record<string, ProviderPartPrice[]>>({});

  // Manual GPS ping form
  const [pingLat, setPingLat] = useState('');
  const [pingLng, setPingLng] = useState('');
  const [pingLabel, setPingLabel] = useState('');
  const [pingSpeed, setPingSpeed] = useState('54');
  const [sendingPing, setSendingPing] = useState(false);

  // Repair Request modal
  const [repairModalOpen, setRepairModalOpen] = useState(false);
  const [reqVehicleId, setReqVehicleId] = useState('');
  const [reqProviderId, setReqProviderId] = useState('');
  const [reqCategory, setReqCategory] = useState<ServiceProviderCategory>('GARAGE');
  const [reqUrgency, setReqUrgency] = useState<RepairUrgency>('HIGH');
  const [reqLocation, setReqLocation] = useState('');
  const [reqIssue, setReqIssue] = useState('');
  const [reqPhotos, setReqPhotos] = useState<string[]>([]);
  const [scanOverlayOpen, setScanOverlayOpen] = useState(false);
  const [creatingRepair, setCreatingRepair] = useState(false);

  // Assign provider / Invoice payment / Dispute state
  const [assigningRepairId, setAssigningRepairId] = useState<string | null>(null);
  const [assignProviderPick, setAssignProviderPick] = useState('');
  const [payMethod, setPayMethod] = useState('UPI / Razorpay Escrow');
  const [payRef, setPayRef] = useState('');
  const [invoicePreviewHtml, setInvoicePreviewHtml] = useState<string | null>(null);
  const [invoicePreviewTitle, setInvoicePreviewTitle] = useState('');
  const [disputeModalRepair, setDisputeModalRepair] = useState<RepairRequest | null>(null);
  const [disputeReason, setDisputeReason] = useState('Overbilling / Unapproved Parts');
  const [disputeDesc, setDisputeDesc] = useState('');

  // GPS Provider registration & binding form
  const [gpsType, setGpsType] = useState<GpsProviderType>('WHEELSEYE');
  const [gpsLabel, setGpsLabel] = useState('WheelsEye Fleet GPS');
  const [gpsApiUrl, setGpsApiUrl] = useState('');
  const [gpsToken, setGpsToken] = useState('');
  const [gpsWebhookSecret, setGpsWebhookSecret] = useState('');
  const [gpsSaving, setGpsSaving] = useState(false);
  const [syncingProviderId, setSyncingProviderId] = useState<string | null>(null);

  const [bindVehicleId, setBindVehicleId] = useState('');
  const [bindProviderId, setBindProviderId] = useState('');
  const [bindDeviceId, setBindDeviceId] = useState('');
  const [bindImei, setBindImei] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [fleetRes, provRes, repRes, catRes, gpsRes, bindRes] = await Promise.all([
        api<{ vehicles: FleetTelemetryItem[] }>('/service-connect/fleet/telemetry'),
        api<{ providers: ServiceProviderProfile[] }>('/service-connect/providers/nearby'),
        api<{ repairs: RepairRequest[] }>('/service-connect/repairs'),
        api<{ catalog: ComponentCatalogItem[] }>('/service-connect/catalog'),
        api<{ providers: GpsProviderConfigDto[] }>('/service-connect/gps/providers'),
        api<{ bindings: VehicleGpsBinding[] }>('/service-connect/gps/bindings'),
      ]);
      setFleet(fleetRes.vehicles);
      setProviders(provRes.providers);
      setRepairs(repRes.repairs);
      setCatalog(catRes.catalog);
      setGpsProviders(gpsRes.providers);
      setBindings(bindRes.bindings);

      if (fleetRes.vehicles.length > 0 && !selectedVehicleId) {
        const v0 = fleetRes.vehicles[0];
        setSelectedVehicleId(v0.vehicleId);
        setReqVehicleId(v0.vehicleId);
        setBindVehicleId(v0.vehicleId);
      }
      if (repRes.repairs.length > 0 && !selectedRepairId) {
        setSelectedRepairId(repRes.repairs[0].id);
      }
      if (gpsRes.providers.length > 0 && !bindProviderId) {
        setBindProviderId(gpsRes.providers[0].id);
      }
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Unable to load Service Connect workspace',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [bindProviderId, pushToast, selectedRepairId, selectedVehicleId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Fetch vehicle telemetry breadcrumbs + nearby approved workshops whenever selectedVehicleId changes
  useEffect(() => {
    if (!selectedVehicleId) {
      setVehicleHistory([]);
      setSelectedNearbyWorkshops([]);
      return;
    }
    api<{ points: VehicleTelemetryPoint[] }>(`/service-connect/vehicles/${selectedVehicleId}/telemetry`)
      .then((res) => setVehicleHistory(res.points))
      .catch(() => setVehicleHistory([]));

    api<{ workshops: NearbyWorkshopSummary[] }>(
      `/service-connect/vehicles/${selectedVehicleId}/nearby-workshops?radiusKm=120`
    )
      .then((res) => setSelectedNearbyWorkshops(res.workshops ?? []))
      .catch(() => setSelectedNearbyWorkshops([]));
  }, [selectedVehicleId, providers]);

  // Live SSE sync for GPS pings, nearby workshop alerts, repair transitions & estimates
  useEffect(() => {
    const es = new EventSource('/api/events');
    const refresh = () => void loadAll();
    es.addEventListener('service:gps-ping', () => {
      refresh();
      if (selectedVehicleId) {
        api<{ points: VehicleTelemetryPoint[] }>(
          `/service-connect/vehicles/${selectedVehicleId}/telemetry`
        )
          .then((res) => setVehicleHistory(res.points))
          .catch(() => undefined);
      }
    });
    es.addEventListener('service:nearby-workshop', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as {
          vehicleId: string;
          vehicleRegNo: string;
          locationLabel: string;
          workshops: NearbyWorkshopSummary[];
        };
        if (payload.workshops?.length > 0) {
          setProximityAlert({
            vehicleId: payload.vehicleId,
            vehicleRegNo: payload.vehicleRegNo,
            locationLabel: payload.locationLabel,
            workshops: payload.workshops,
          });
          if (payload.vehicleId === selectedVehicleId) {
            setSelectedNearbyWorkshops(payload.workshops);
          }
          pushToast(
            `${payload.vehicleRegNo} near ${payload.workshops[0].businessName} (${payload.workshops[0].distanceKm} km) · ${payload.workshops[0].phone}`,
            'info'
          );
        }
      } catch {
        // ignore parse issues
      }
      refresh();
    });
    es.addEventListener('service:repair-updated', refresh);
    es.addEventListener('service:estimate-submitted', refresh);
    es.addEventListener('service:expense-requested', refresh);
    es.addEventListener('service:provider-status', refresh);
    return () => es.close();
  }, [loadAll, pushToast, selectedVehicleId]);

  const handleFilterWorkshops = async () => {
    const selVeh = fleet.find((v) => v.vehicleId === selectedVehicleId);
    const params = new URLSearchParams();
    if (!filterCity && selVeh?.currentLat != null && selVeh?.currentLng != null) {
      params.set('lat', String(selVeh.currentLat));
      params.set('lng', String(selVeh.currentLng));
      params.set('radiusKm', '450');
    }
    if (filterCity) params.set('city', filterCity);
    if (filterCategory) params.set('category', filterCategory);
    if (filterPartSku) params.set('partSku', filterPartSku);
    if (filter24x7) params.set('only24x7', 'true');

    try {
      const res = await api<{ providers: ServiceProviderProfile[] }>(
        `/service-connect/providers/nearby?${params.toString()}`
      );
      setProviders(res.providers);
      pushToast(`Found ${res.providers.length} verified workshop(s)`, 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Workshop filter failed', 'error');
    }
  };

  const handleToggleProviderPricing = async (providerId: string) => {
    if (expandedPricingProviderId === providerId) {
      setExpandedPricingProviderId(null);
      return;
    }
    setExpandedPricingProviderId(providerId);
    if (!providerPricingMap[providerId]) {
      try {
        const res = await api<{ pricing: ProviderPartPrice[] }>(
          `/service-connect/providers/${providerId}/pricing`
        );
        setProviderPricingMap((prev) => ({ ...prev, [providerId]: res.pricing }));
      } catch {
        // ignore
      }
    }
  };

  const handleSendManualPing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedVehicleId) return;
    const lat = Number(pingLat);
    const lng = Number(pingLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      pushToast('Enter valid latitude & longitude coordinates', 'error');
      return;
    }
    setSendingPing(true);
    try {
      await api(`/service-connect/vehicles/${selectedVehicleId}/telemetry`, {
        method: 'POST',
        body: JSON.stringify({
          lat,
          lng,
          locationLabel: pingLabel.trim() || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
          speedKmph: Number(pingSpeed || 0),
        }),
      });
      pushToast('GPS coordinate update recorded & broadcast live', 'success');
      setPingLabel('');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update GPS telemetry', 'error');
    } finally {
      setSendingPing(false);
    }
  };

  const openRepairModalFor = (vehicleId: string, providerId = '') => {
    const veh = fleet.find((v) => v.vehicleId === vehicleId) ?? fleet[0];
    setReqVehicleId(veh?.vehicleId || '');
    setReqProviderId(providerId);
    setReqLocation(veh?.currentLocationLabel || '');
    setReqIssue('');
    setReqPhotos([]);
    setRepairModalOpen(true);
  };

  const handleCreateRepair = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqVehicleId || !reqIssue.trim()) {
      pushToast('Select vehicle and describe the mechanical issue', 'error');
      return;
    }
    setCreatingRepair(true);
    try {
      const res = await api<{ repair: RepairRequest }>('/service-connect/repairs', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: reqVehicleId,
          providerId: reqProviderId || undefined,
          categoryNeeded: reqCategory,
          urgency: reqUrgency,
          breakdownLocationLabel: reqLocation.trim() || undefined,
          issueSummary: reqIssue.trim(),
          beforePhotoDataUrls: reqPhotos,
        }),
      });
      setRepairModalOpen(false);
      setTab('REPAIRS');
      setSelectedRepairId(res.repair.id);
      pushToast(`Repair ticket ${res.repair.code} created; truck marked UNDER REPAIR`, 'success');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to create repair ticket', 'error');
    } finally {
      setCreatingRepair(false);
    }
  };

  const handleAssignWorkshop = async (repairId: string) => {
    if (!assignProviderPick) {
      pushToast('Choose an approved workshop first', 'error');
      return;
    }
    try {
      await api(`/service-connect/repairs/${repairId}/assign`, {
        method: 'POST',
        body: JSON.stringify({ providerId: assignProviderPick }),
      });
      setAssigningRepairId(null);
      setAssignProviderPick('');
      pushToast('Workshop assigned and notified for inspection', 'success');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Assignment failed', 'error');
    }
  };

  const handleEstimateDecision = async (
    repairId: string,
    estimateId: string,
    decision: 'APPROVE' | 'REJECT'
  ) => {
    try {
      await api(`/service-connect/repairs/${repairId}/estimates/${estimateId}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      pushToast(
        decision === 'APPROVE'
          ? 'Estimate approved — workshop cleared to proceed'
          : 'Estimate rejected — workshop notified',
        decision === 'APPROVE' ? 'success' : 'info'
      );
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Decision failed', 'error');
    }
  };

  const handlePayInvoice = async (repair: RepairRequest) => {
    try {
      await api(`/service-connect/repairs/${repair.id}/pay-invoice`, {
        method: 'POST',
        body: JSON.stringify({
          paymentMethod: payMethod,
          paymentRef: payRef.trim() || undefined,
        }),
      });
      pushToast(
        `Invoice settled! ${repair.vehicleRegNo} restored & warranty logged.`,
        'success'
      );
      setPayRef('');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Invoice payment failed', 'error');
    }
  };

  const handleOpenPrintableInvoice = async (repair: RepairRequest) => {
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/service-connect/repairs/${repair.id}/invoice.pdf`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Unable to load printable tax invoice');
      const html = await res.text();
      setInvoicePreviewTitle(`${repair.invoice?.invoiceNumber || repair.code} · ${repair.vehicleRegNo}`);
      setInvoicePreviewHtml(html);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not load invoice', 'error');
    }
  };

  const handleCancelRepair = async (repairId: string) => {
    try {
      await api(`/service-connect/repairs/${repairId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled by Fleet Owner from Service Connect' }),
      });
      pushToast('Repair ticket cancelled and vehicle availability restored', 'info');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not cancel ticket', 'error');
    }
  };

  const handleSubmitDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disputeModalRepair || !disputeDesc.trim()) return;
    try {
      await api(`/service-connect/repairs/${disputeModalRepair.id}/disputes`, {
        method: 'POST',
        body: JSON.stringify({ reason: disputeReason, description: disputeDesc.trim() }),
      });
      pushToast('Service dispute escalated to GWR Admin Governance', 'success');
      setDisputeModalRepair(null);
      setDisputeDesc('');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Dispute submission failed', 'error');
    }
  };

  const handleRegisterGpsProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setGpsSaving(true);
    try {
      await api('/service-connect/gps/providers', {
        method: 'POST',
        body: JSON.stringify({
          providerType: gpsType,
          label: gpsLabel.trim(),
          apiBaseUrl: gpsApiUrl.trim() || undefined,
          apiToken: gpsToken.trim() || undefined,
          webhookSecret: gpsWebhookSecret.trim() || undefined,
        }),
      });
      pushToast('GPS provider registered with AES-256 encrypted credentials', 'success');
      setGpsToken('');
      setGpsWebhookSecret('');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not register GPS provider', 'error');
    } finally {
      setGpsSaving(false);
    }
  };

  const handleSyncGpsProvider = async (providerId: string) => {
    setSyncingProviderId(providerId);
    try {
      const res = await api<{ ok: boolean; status: string; message: string; ingestedCount: number }>(
        `/service-connect/gps/providers/${providerId}/sync`,
        { method: 'POST' }
      );
      pushToast(`${res.status}: ${res.message}`, res.ok ? 'success' : 'info');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'GPS sync diagnostic returned an error', 'info');
      await loadAll();
    } finally {
      setSyncingProviderId(null);
    }
  };

  const handleBindVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bindVehicleId || !bindProviderId || !bindDeviceId.trim()) {
      pushToast('Select vehicle, GPS provider, and device/IMEI ID', 'error');
      return;
    }
    try {
      await api('/service-connect/gps/bindings', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: bindVehicleId,
          providerConfigId: bindProviderId,
          externalDeviceId: bindDeviceId.trim(),
          imei: bindImei.trim() || undefined,
        }),
      });
      pushToast('Vehicle GPS hardware binding saved', 'success');
      setBindDeviceId('');
      setBindImei('');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to bind device', 'error');
    }
  };

  const selectedVehicle = fleet.find((v) => v.vehicleId === selectedVehicleId) ?? fleet[0];
  const selectedRepair = repairs.find((r) => r.id === selectedRepairId) ?? repairs[0];
  const pendingApprovalCount = repairs.reduce(
    (sum, r) => sum + r.estimates.filter((e) => e.status === 'PENDING_APPROVAL').length,
    0
  );

  return (
    <DashboardShell
      title="GWR Service Connect"
      subtitle="Multi-provider GPS tracking (WheelsEye + Webhook), approved highway garages, itemized repair approvals & spare-part warranty."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openRepairModalFor(selectedVehicleId)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer"
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>Request Breakdown Repair</span>
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      }
    >
      {/* Top KPI Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
        <div className="bg-white border border-[#e0e3e6] rounded-xl p-4">
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
            Tracked Fleet Units
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-[#001633] tabular-nums">
            {fleet.length}
          </div>
          <div className="text-xs text-[#44474e] mt-0.5">
            {fleet.filter((v) => v.operationalStatus === 'UNDER_REPAIR').length} currently under repair
          </div>
        </div>
        <div className="bg-white border border-[#e0e3e6] rounded-xl p-4">
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
            Approved Workshops
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-[#218653] tabular-nums">
            {providers.length}
          </div>
          <div className="text-xs text-[#44474e] mt-0.5">KYC approved &amp; active plan</div>
        </div>
        <div className="bg-white border border-[#e0e3e6] rounded-xl p-4">
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
            Pending Estimate Approvals
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-[#9e5305] tabular-nums">
            {pendingApprovalCount}
          </div>
          <div className="text-xs text-[#44474e] mt-0.5">Initial + additional expense gates</div>
        </div>
        <div className="bg-white border border-[#e0e3e6] rounded-xl p-4">
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
            GPS Connectors
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-[#001633] tabular-nums">
            {gpsProviders.length}
          </div>
          <div className="text-xs text-[#44474e] mt-0.5">{bindings.length} truck device bindings</div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 mb-6 border-b border-[#e0e3e6] pb-3">
        {(
          [
            { id: 'LIVE_MAP', label: 'Live Map & Telemetry', icon: <Navigation className="w-4 h-4" /> },
            { id: 'WORKSHOPS', label: 'Nearby Garages & Parts', icon: <Search className="w-4 h-4" /> },
            {
              id: 'REPAIRS',
              label: `Repairs & Approvals (${repairs.length})`,
              icon: <ClipboardList className="w-4 h-4" />,
            },
            { id: 'GPS_CONFIG', label: 'GPS Providers & WheelsEye', icon: <Satellite className="w-4 h-4" /> },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              tab === item.id
                ? 'bg-[#001633] text-white'
                : 'bg-white border border-[#e0e3e6] text-[#44474e] hover:bg-[#f2f4f7]'
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="bg-white border border-[#e0e3e6] rounded-xl p-10 text-center text-sm text-[#44474e]">
          Loading GWR Service Connect telemetry and workshop directory...
        </div>
      ) : tab === 'LIVE_MAP' ? (
        <div className="space-y-6">
          {/* Real-Time Truck Proximity Workshop Radar Banner */}
          {(proximityAlert || selectedNearbyWorkshops.length > 0) && (
            <div className="bg-[#e6f4ec] border border-[#a7dec0] rounded-xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-[#17643d] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>
                    {proximityAlert
                      ? `PROXIMITY ALERT: ${proximityAlert.vehicleRegNo} passing near ${proximityAlert.locationLabel}`
                      : `Verified Workshops & Tyre Shops Near ${selectedVehicle?.regNo || 'Truck'}`}
                  </span>
                </div>
                {proximityAlert && (
                  <button
                    type="button"
                    onClick={() => setProximityAlert(null)}
                    className="text-[11px] font-semibold text-[#17643d] underline cursor-pointer"
                  >
                    Dismiss Alert
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {(proximityAlert?.workshops ?? selectedNearbyWorkshops).slice(0, 3).map((w) => {
                  const targetVehId = proximityAlert?.vehicleId ?? selectedVehicleId;
                  const telHref = buildTelHref(w.phone);
                  const waHref = buildWhatsAppHref(
                    w.whatsappPhone || w.phone,
                    `Hello ${w.businessName}, Truck ${
                      proximityAlert?.vehicleRegNo || selectedVehicle?.regNo || ''
                    } is ${w.distanceKm} km away and requires roadside / tyre / parts support.`
                  );
                  return (
                    <div
                      key={w.id}
                      className="bg-white border border-[#a7dec0] rounded-lg p-3 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#001633] truncate">{w.businessName}</span>
                        <span className="font-mono text-[10px] font-bold text-[#218653] shrink-0">
                          {w.distanceKm} km
                        </span>
                      </div>
                      <div className="text-[11px] text-[#44474e] truncate">{w.address}</div>
                      {w.inStockParts?.length > 0 && (
                        <div className="text-[10px] font-medium text-[#17643d] truncate">
                          Stock: {w.inStockParts.slice(0, 2).join(' · ')}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {telHref && (
                          <a
                            href={telHref}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#001633] text-white text-[11px] font-semibold"
                          >
                            <Phone className="w-3 h-3" />
                            <span>{w.phone}</span>
                          </a>
                        )}
                        {waHref && (
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#218653] text-white text-[11px] font-semibold"
                          >
                            <MessageCircle className="w-3 h-3" />
                            <span>WhatsApp</span>
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => openRepairModalFor(targetVehId, w.id)}
                          className="px-2.5 py-1 rounded border border-[#001633] text-[#001633] text-[11px] font-semibold cursor-pointer"
                        >
                          Request Service
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <ServiceConnectMapsHub
            fleet={fleet}
            providers={providers}
            selectedVehicleId={selectedVehicleId}
            selectedProviderId={selectedProviderId}
            vehicleHistory={vehicleHistory}
            onSelectVehicle={(id) => setSelectedVehicleId(id)}
            onSelectProvider={(p) => setSelectedProviderId(p.id)}
            onOpenRepairModal={(id) => openRepairModalFor(id)}
          />

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Vehicle selector & telemetry history */}
            <div className="lg:col-span-2 bg-white border border-[#e0e3e6] rounded-xl p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-bold text-[#001633]">
                    Vehicle Telemetry Breadcrumbs
                  </h2>
                  <p className="text-xs text-[#44474e]">
                    Select a vehicle to inspect multi-provider GPS coordinates and odometer history.
                  </p>
                </div>
                <select
                  value={selectedVehicleId}
                  onChange={(e) => setSelectedVehicleId(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs font-semibold text-[#001633]"
                >
                  {fleet.map((v) => (
                    <option key={v.vehicleId} value={v.vehicleId}>
                      {v.regNo} · {v.operationalStatus}
                    </option>
                  ))}
                </select>
              </div>

              {selectedVehicle && (
                <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-mono font-bold text-[#001633]">
                      {selectedVehicle.regNo} · {selectedVehicle.category}
                    </div>
                    <div className="text-[#44474e] mt-0.5">
                      Latest: {selectedVehicle.currentLocationLabel || 'N/A'} · Source:{' '}
                      <strong>{selectedVehicle.lastTelemetrySource || 'DRIVER_APP'}</strong>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedVehicle.odometerKm != null && (
                      <span className="font-mono text-xs px-2.5 py-1 rounded bg-white border border-[#e0e3e6] text-[#001633]">
                        Odo: {selectedVehicle.odometerKm.toLocaleString('en-IN')} km
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => openRepairModalFor(selectedVehicle.vehicleId, selectedProviderId)}
                      className="px-3 py-1.5 rounded-md bg-[#001633] text-white text-xs font-semibold cursor-pointer"
                    >
                      Open Repair Ticket
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {vehicleHistory.length > 0 ? (
                  [...vehicleHistory].reverse().map((pt) => (
                    <div
                      key={pt.id}
                      className="p-2.5 rounded-lg border border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-[#001633]">{pt.locationLabel}</div>
                        <div className="font-mono text-[11px] text-[#74777f]">
                          {pt.lat.toFixed(4)}° N, {pt.lng.toFixed(4)}° E · {pt.speedKmph} km/h ·{' '}
                          {pt.providerType}
                        </div>
                      </div>
                      <div className="text-[11px] text-[#44474e] tabular-nums">
                        {formatDateTimeIN(pt.recordedAt)}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="text-xs text-[#74777f] py-6 text-center">
                    No stored telemetry points yet for this vehicle. Log a GPS ping or sync WheelsEye.
                  </div>
                )}
              </div>
            </div>

            {/* Record GPS ping */}
            <form
              onSubmit={handleSendManualPing}
              className="bg-white border border-[#e0e3e6] rounded-xl p-4 space-y-3"
            >
              <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
                Push Driver / Test GPS Ping
              </div>
              <p className="text-xs text-[#44474e]">
                Record verified coordinates for {selectedVehicle?.regNo || 'selected truck'} to test
                proximity alerts and route calculations.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                    Latitude
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    value={pingLat}
                    onChange={(e) => setPingLat(e.target.value)}
                    placeholder="19.1245"
                    className="w-full px-2.5 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                    Longitude
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    value={pingLng}
                    onChange={(e) => setPingLng(e.target.value)}
                    placeholder="73.0124"
                    className="w-full px-2.5 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
                    required
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Highway Landmark
                </label>
                <input
                  type="text"
                  value={pingLabel}
                  onChange={(e) => setPingLabel(e.target.value)}
                  placeholder="NH-48 Khalapur Toll Plaza"
                  className="w-full px-2.5 py-2 rounded-lg border border-[#c4c6cf] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Speed (km/h)
                </label>
                <input
                  type="number"
                  min={0}
                  max={140}
                  value={pingSpeed}
                  onChange={(e) => setPingSpeed(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={sendingPing || !selectedVehicleId}
                className="w-full py-2.5 rounded-lg bg-[#218653] hover:bg-[#196b41] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {sendingPing ? 'Recording Ping...' : 'Record Live GPS Ping'}
              </button>
            </form>
          </div>
        </div>
      ) : tab === 'WORKSHOPS' ? (
        <div className="space-y-5">
          {/* Search & Filter Bar */}
          <div className="bg-white border border-[#e0e3e6] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                City / Corridor
              </label>
              <input
                list="sc-city-list"
                value={filterCity}
                onChange={(e) => setFilterCity(e.target.value)}
                placeholder="Mumbai, Pune, Nagpur..."
                className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs"
              />
              <datalist id="sc-city-list">
                {INDIAN_CITIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                Service Category
              </label>
              <select
                value={filterCategory}
                onChange={(e) => setFilterCategory(e.target.value as ServiceProviderCategory | '')}
                className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs bg-white"
              >
                <option value="">All Categories</option>
                <option value="GARAGE">Heavy Truck Garage</option>
                <option value="MECHANIC">Mobile Highway Mechanic</option>
                <option value="TYRE_SHOP">Tyre &amp; Rim Service</option>
                <option value="PARTS_SUPPLIER">Spare Parts Supplier</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                Part / SKU In Stock
              </label>
              <select
                value={filterPartSku}
                onChange={(e) => setFilterPartSku(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs bg-white"
              >
                <option value="">Any Spare Part</option>
                {catalog.map((item) => (
                  <option key={item.id} value={item.sku}>
                    {item.sku} · {item.name}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-[#001633] pb-2 cursor-pointer">
              <input
                type="checkbox"
                checked={filter24x7}
                onChange={(e) => setFilter24x7(e.target.checked)}
                className="rounded border-[#c4c6cf]"
              />
              <span>24×7 Emergency Support</span>
            </label>
            <button
              type="button"
              onClick={() => void handleFilterWorkshops()}
              className="py-2.5 px-4 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer"
            >
              Search Approved Workshops
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {providers.map((p) => {
              const expanded = expandedPricingProviderId === p.id;
              const pricing = providerPricingMap[p.id] ?? p.partPricing ?? [];
              return (
                <div
                  key={p.id}
                  className="bg-white border border-[#e0e3e6] rounded-xl p-4 space-y-3 flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.06em] text-[#218653]">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>Approved · {p.subscriptionPlan}</span>
                          {p.is24x7 && <span className="px-1.5 py-0.5 rounded bg-[#e6f4ec]">24×7</span>}
                        </div>
                        <h3 className="font-display text-base font-bold text-[#001633] mt-0.5">
                          {p.businessName}
                        </h3>
                      </div>
                      <div className="text-right">
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-[#9e5305]">
                          <Star className="w-3.5 h-3.5 fill-current" />
                          {p.rating.toFixed(1)}
                        </span>
                        {p.distanceKm != null && (
                          <div className="font-mono text-[11px] text-[#218653] font-semibold">
                            {p.distanceKm} km away
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="text-xs text-[#44474e] flex items-start gap-1.5">
                      <MapPin className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#3e608b]" />
                      <span>
                        {p.address} · Corridors: {p.highwayCorridors.join(', ') || p.city}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {p.categories.map((cat) => (
                        <span
                          key={cat}
                          className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[#f2f4f7] text-[#001633]"
                        >
                          {cat.replace(/_/g, ' ')}
                        </span>
                      ))}
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[#eef2f6] text-[#44474e]">
                        Avg Response: {p.avgResponseMinutes} min
                      </span>
                    </div>
                    {p.inStockParts && p.inStockParts.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {p.inStockParts.slice(0, 3).map((part, idx) => (
                          <span
                            key={idx}
                            className="text-[10px] font-medium px-2 py-0.5 rounded bg-[#e6f4ec] text-[#17643d]"
                          >
                            {part}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {expanded && (
                    <div className="border-t border-[#e0e3e6] pt-3 space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e]">
                        Standard Spare Parts &amp; Labour Tariff
                      </div>
                      {pricing.length > 0 ? (
                        <div className="space-y-1.5 max-h-40 overflow-y-auto">
                          {pricing.map((pp) => (
                            <div
                              key={pp.id}
                              className="flex items-center justify-between text-xs bg-[#f7f9fc] px-2.5 py-1.5 rounded border border-[#e0e3e6]"
                            >
                              <div>
                                <div className="font-semibold text-[#001633]">{pp.partName}</div>
                                <div className="text-[11px] text-[#74777f]">
                                  {pp.sku} · {pp.warrantyDays}d warranty ·{' '}
                                  {pp.inStock ? `In Stock (${pp.stockQty})` : 'Out of Stock'}
                                </div>
                              </div>
                              <div className="text-right font-mono">
                                <div className="font-bold text-[#001633]">
                                  {formatINR(pp.unitPricePaise)}
                                </div>
                                <div className="text-[10px] text-[#44474e]">
                                  +{formatINR(pp.labourChargePaise)} labour
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-xs text-[#74777f]">
                          Custom inspection quote based on GWR standard catalog benchmarks.
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#e0e3e6]">
                    <button
                      type="button"
                      onClick={() => openRepairModalFor(selectedVehicleId, p.id)}
                      className="px-3 py-1.5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer"
                    >
                      Dispatch Repair Here
                    </button>
                    {buildTelHref(p.phone) && (
                      <a
                        href={buildTelHref(p.phone)!}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#c4c6cf] bg-white text-[#001633] text-xs font-semibold"
                      >
                        <Phone className="w-3 h-3" />
                        <span>{p.phone}</span>
                      </a>
                    )}
                    {buildWhatsAppHref(
                      p.whatsappPhone || p.phone,
                      `Hello ${p.businessName}, inquiring from GWR Fleet Hub regarding truck support.`
                    ) && (
                      <a
                        href={
                          buildWhatsAppHref(
                            p.whatsappPhone || p.phone,
                            `Hello ${p.businessName}, inquiring from GWR Fleet Hub regarding truck support.`
                          )!
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#218653] text-white text-xs font-semibold"
                      >
                        <MessageCircle className="w-3 h-3" />
                        <span>WhatsApp</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleToggleProviderPricing(p.id)}
                      className="px-3 py-1.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold cursor-pointer"
                    >
                      {expanded ? 'Hide Part Pricing' : 'View Part Tariff'}
                    </button>
                  </div>
                </div>
              );
            })}
            {providers.length === 0 && (
              <div className="col-span-full bg-white border border-[#e0e3e6] rounded-xl p-8 text-center text-xs text-[#74777f]">
                No approved active-subscription workshops match your filters. Try clearing filters.
              </div>
            )}
          </div>
        </div>
      ) : tab === 'REPAIRS' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Left Ticket List */}
          <div className="bg-white border border-[#e0e3e6] rounded-xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 bg-[#f7f9fc] border-b border-[#e0e3e6] flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
                Fleet Repair Tickets ({repairs.length})
              </span>
              <button
                type="button"
                onClick={() => openRepairModalFor(selectedVehicleId)}
                className="text-xs font-semibold text-[#218653] hover:underline cursor-pointer"
              >
                + New Ticket
              </button>
            </div>
            <div className="divide-y divide-[#e0e3e6] max-h-[680px] overflow-y-auto">
              {repairs.map((rr) => {
                const pendingCount = rr.estimates.filter(
                  (e) => e.status === 'PENDING_APPROVAL'
                ).length;
                return (
                  <button
                    key={rr.id}
                    type="button"
                    onClick={() => setSelectedRepairId(rr.id)}
                    className={`w-full text-left p-3.5 transition-colors cursor-pointer ${
                      selectedRepair?.id === rr.id ? 'bg-[#f2f4f7]' : 'hover:bg-[#f7f9fc]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-[#001633]">
                        {rr.code} · {rr.vehicleRegNo}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded ${getRepairStatusBadge(
                          rr.status
                        )}`}
                      >
                        {rr.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="text-xs text-[#191c1e] font-medium mt-1 line-clamp-2">
                      {rr.issueSummary}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#74777f] mt-1.5">
                      <span>{rr.providerName || 'Unassigned Workshop'}</span>
                      {pendingCount > 0 && (
                        <span className="font-bold text-[#9e5305]">
                          {pendingCount} approval needed
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
              {repairs.length === 0 && (
                <div className="p-8 text-center text-xs text-[#74777f]">
                  No repair tickets yet. Raise one from Live Map or Nearby Garages.
                </div>
              )}
            </div>
          </div>

          {/* Right Ticket Workbench */}
          <div className="lg:col-span-2 space-y-4">
            {selectedRepair ? (
              <>
                <div className="bg-white border border-[#e0e3e6] rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#3e608b]">
                          {selectedRepair.code}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded ${getRepairStatusBadge(
                            selectedRepair.status
                          )}`}
                        >
                          {selectedRepair.status.replace(/_/g, ' ')}
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#f2f4f7] text-[#44474e]">
                          {selectedRepair.urgency.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <h2 className="font-display text-lg font-bold text-[#001633] mt-1">
                        {selectedRepair.vehicleRegNo} · {selectedRepair.issueSummary}
                      </h2>
                      <div className="text-xs text-[#44474e] mt-1">
                        Location: <strong>{selectedRepair.breakdownLocationLabel}</strong> · Workshop:{' '}
                        <strong>{selectedRepair.providerName || 'Awaiting Assignment'}</strong>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {!['COMPLETED', 'CANCELLED'].includes(selectedRepair.status) && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setAssigningRepairId(
                                assigningRepairId === selectedRepair.id ? null : selectedRepair.id
                              );
                              setAssignProviderPick(selectedRepair.providerId || providers[0]?.id || '');
                            }}
                            className="px-3 py-1.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer"
                          >
                            {selectedRepair.providerId ? 'Reassign Workshop' : 'Assign Workshop'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDisputeModalRepair(selectedRepair)}
                            className="px-3 py-1.5 rounded-lg border border-[#f2b8b5] bg-[#fff5f5] text-xs font-semibold text-[#ba1a1a] cursor-pointer"
                          >
                            Raise Dispute
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCancelRepair(selectedRepair.id)}
                            className="px-3 py-1.5 rounded-lg border border-[#e0e3e6] bg-white text-xs font-medium text-[#44474e] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Assign workshop inline panel */}
                  {assigningRepairId === selectedRepair.id && (
                    <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#c4c6cf] flex flex-wrap items-center gap-2">
                      <select
                        value={assignProviderPick}
                        onChange={(e) => setAssignProviderPick(e.target.value)}
                        className="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                      >
                        <option value="">Select GWR-approved workshop...</option>
                        {providers.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.businessName} · {p.city} ({p.categories.join('/')})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleAssignWorkshop(selectedRepair.id)}
                        className="px-4 py-2 rounded-lg bg-[#218653] text-white text-xs font-semibold cursor-pointer"
                      >
                        Confirm Dispatch
                      </button>
                    </div>
                  )}

                  {/* Stage Progress Stepper */}
                  <div className="grid grid-cols-2 sm:grid-cols-7 gap-1.5 pt-1">
                    {REPAIR_STAGE_STEPS.map((st, idx) => {
                      const currentIdx = REPAIR_STAGE_STEPS.findIndex(
                        (s) => s.key === selectedRepair.status
                      );
                      const isDone =
                        selectedRepair.status === 'COMPLETED' ||
                        (currentIdx >= 0 && idx <= currentIdx);
                      return (
                        <div
                          key={st.key}
                          className={`px-2 py-1.5 rounded text-[10px] font-bold text-center border ${
                            isDone
                              ? 'bg-[#e6f4ec] border-[#a7dec0] text-[#17643d]'
                              : 'bg-[#f7f9fc] border-[#e0e3e6] text-[#74777f]'
                          }`}
                        >
                          {st.label}
                        </div>
                      );
                    })}
                  </div>

                  {/* Inspection Findings */}
                  {selectedRepair.inspection && (
                    <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#001633]">
                          Mechanic Inspection · {selectedRepair.inspection.mechanicName}
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#fff3e6] text-[#9e5305]">
                          {selectedRepair.inspection.severity} · Est.{' '}
                          {selectedRepair.inspection.estimatedCompletionHours}h
                        </span>
                      </div>
                      <p className="text-xs text-[#191c1e]">{selectedRepair.inspection.findings}</p>
                      {selectedRepair.inspection.photoPreviewDataUrls.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {selectedRepair.inspection.photoPreviewDataUrls.map((src, i) => (
                            <img
                              key={i}
                              src={src}
                              alt={`Inspection ${i + 1}`}
                              className="w-20 h-16 object-cover rounded border border-[#c4c6cf]"
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Estimates & Additional Expense Approvals */}
                  <div className="space-y-3">
                    <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
                      Itemized Estimates &amp; Additional Expense Approvals
                    </div>
                    {selectedRepair.estimates.length > 0 ? (
                      selectedRepair.estimates.map((est) => (
                        <div
                          key={est.id}
                          className={`p-3.5 rounded-lg border space-y-2.5 ${
                            est.status === 'PENDING_APPROVAL'
                              ? 'border-[#da7912] bg-[#fff9f2]'
                              : 'border-[#e0e3e6] bg-white'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="text-[10px] font-bold uppercase tracking-[0.06em] px-2 py-0.5 rounded bg-[#001633] text-white mr-2">
                                {est.type === 'ADDITIONAL_EXPENSE'
                                  ? 'Additional Expense Request'
                                  : `Estimate v${est.version}`}
                              </span>
                              <span className="text-xs font-bold text-[#001633]">{est.title}</span>
                              {est.reasonNote && (
                                <p className="text-xs text-[#9e5305] mt-1">{est.reasonNote}</p>
                              )}
                            </div>
                            <div className="text-right">
                              <div className="font-mono text-base font-bold text-[#001633]">
                                {formatINR(est.totalPaise)}
                              </div>
                              <div className="text-[11px] font-bold text-[#44474e]">
                                {est.status.replace(/_/g, ' ')}
                              </div>
                            </div>
                          </div>

                          <div className="overflow-x-auto">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="text-left text-[10px] uppercase text-[#74777f] border-b border-[#e0e3e6]">
                                  <th className="py-1.5">Part / Service</th>
                                  <th className="py-1.5">Qty</th>
                                  <th className="py-1.5">Parts</th>
                                  <th className="py-1.5">Labour</th>
                                  <th className="py-1.5">Warranty</th>
                                  <th className="py-1.5 text-right">Total (incl. GST)</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#e0e3e6]">
                                {est.items.map((it) => (
                                  <tr key={it.id}>
                                    <td className="py-1.5 font-medium text-[#191c1e]">
                                      {it.partName}
                                      {it.sku && (
                                        <span className="ml-1.5 font-mono text-[10px] text-[#74777f]">
                                          ({it.sku})
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-1.5 font-mono">{it.qty}</td>
                                    <td className="py-1.5 font-mono">{formatINR(it.unitPricePaise)}</td>
                                    <td className="py-1.5 font-mono">{formatINR(it.labourPaise)}</td>
                                    <td className="py-1.5">{it.warrantyDays}d</td>
                                    <td className="py-1.5 text-right font-mono font-semibold">
                                      {formatINR(it.lineTotalPaise)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>

                          {est.status === 'PENDING_APPROVAL' && (
                            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#e0e3e6]">
                              <button
                                type="button"
                                onClick={() =>
                                  void handleEstimateDecision(selectedRepair.id, est.id, 'REJECT')
                                }
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#f2b8b5] bg-white text-[#ba1a1a] text-xs font-semibold cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Reject</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleEstimateDecision(selectedRepair.id, est.id, 'APPROVE')
                                }
                                className="inline-flex items-center gap-1 px-4 py-1.5 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Approve {formatINR(est.totalPaise)}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      ))
                    ) : (
                      <div className="p-4 rounded-lg border border-dashed border-[#c4c6cf] text-xs text-[#74777f]">
                        Workshop has not submitted an itemized estimate yet.
                      </div>
                    )}
                  </div>

                  {/* Invoice & Payment Settlement */}
                  {selectedRepair.invoice && (
                    <div className="p-4 rounded-xl bg-[#f7f9fc] border border-[#001633]/20 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                            GST Tax Invoice &amp; Settlement
                          </div>
                          <div className="font-mono text-sm font-bold text-[#001633]">
                            {selectedRepair.invoice.invoiceNumber}
                            {selectedRepair.invoice.receiptNumber
                              ? ` · Receipt ${selectedRepair.invoice.receiptNumber}`
                              : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xs font-bold px-2.5 py-1 rounded ${
                              selectedRepair.invoice.paymentStatus === 'PAID'
                                ? 'bg-[#e6f4ec] text-[#17643d]'
                                : 'bg-[#fff3e6] text-[#9e5305]'
                            }`}
                          >
                            {selectedRepair.invoice.paymentStatus} ·{' '}
                            {formatINR(selectedRepair.invoice.grandTotalPaise)}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleOpenPrintableInvoice(selectedRepair)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>View Tax Invoice</span>
                          </button>
                        </div>
                      </div>

                      {selectedRepair.invoice.paymentStatus !== 'PAID' && (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#e0e3e6]">
                          <select
                            value={payMethod}
                            onChange={(e) => setPayMethod(e.target.value)}
                            className="px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                          >
                            <option value="UPI / Razorpay Escrow">UPI / Razorpay Escrow</option>
                            <option value="NEFT / RTGS Corporate">NEFT / RTGS Corporate</option>
                            <option value="Fleet Card / Cashless">Fleet Card / Cashless</option>
                          </select>
                          <input
                            type="text"
                            value={payRef}
                            onChange={(e) => setPayRef(e.target.value)}
                            placeholder="Optional UTR / Razorpay Ref"
                            className="flex-1 min-w-[160px] px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => void handlePayInvoice(selectedRepair)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer"
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                            <span>
                              Pay {formatINR(selectedRepair.invoice.grandTotalPaise)} &amp; Release
                              Truck
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Timeline Progress Log */}
                  <div className="space-y-2">
                    <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#44474e]">
                      Repair Activity Timeline ({selectedRepair.progressUpdates.length})
                    </div>
                    <div className="space-y-2 max-h-56 overflow-y-auto">
                      {[...selectedRepair.progressUpdates].reverse().map((pu) => (
                        <div
                          key={pu.id}
                          className="p-2.5 rounded-lg border border-[#e0e3e6] bg-white text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#001633]">
                              {pu.stage.replace(/_/g, ' ')} · {pu.actorName}
                            </span>
                            <span className="text-[11px] text-[#74777f] tabular-nums">
                              {formatDateTimeIN(pu.createdAt)}
                            </span>
                          </div>
                          <p className="text-[#44474e]">{pu.note}</p>
                          {pu.photoPreviewDataUrls.length > 0 && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {pu.photoPreviewDataUrls.map((src, idx) => (
                                <img
                                  key={idx}
                                  src={src}
                                  alt="Repair log"
                                  className="w-16 h-12 object-cover rounded border border-[#c4c6cf]"
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <RepairWhatsAppHub repair={selectedRepair} />
              </>
            ) : (
              <div className="bg-white border border-[#e0e3e6] rounded-xl p-8 text-center text-xs text-[#74777f]">
                Select a repair ticket to inspect estimates, timelines, invoices &amp; WhatsApp
                dispatches.
              </div>
            )}
          </div>
        </div>
      ) : (
        /* GPS_CONFIG Tab */
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Register GPS Provider */}
          <div className="space-y-4">
            <form
              onSubmit={handleRegisterGpsProvider}
              className="bg-white border border-[#e0e3e6] rounded-xl p-5 space-y-3"
            >
              <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
                Connect Multi-Provider GPS Adapter
              </div>
              <p className="text-xs text-[#44474e]">
                Credentials are encrypted at rest with AES-256-GCM and never returned in frontend
                responses. Unconfigured pulls fail honestly with explicit diagnostics.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                    Provider Type
                  </label>
                  <select
                    value={gpsType}
                    onChange={(e) => setGpsType(e.target.value as GpsProviderType)}
                    className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                  >
                    <option value="WHEELSEYE">WheelsEye GPS API</option>
                    <option value="GENERIC_REST">Generic REST Telemetry API</option>
                    <option value="WEBHOOK_PUSH">Webhook Push (HMAC-SHA256)</option>
                    <option value="DRIVER_APP">GWR Driver App Feed</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                    Integration Label
                  </label>
                  <input
                    type="text"
                    value={gpsLabel}
                    onChange={(e) => setGpsLabel(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs"
                    required
                  />
                </div>
              </div>

              {(gpsType === 'WHEELSEYE' || gpsType === 'GENERIC_REST') && (
                <>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                      Vendor API Endpoint URL
                    </label>
                    <input
                      type="url"
                      value={gpsApiUrl}
                      onChange={(e) => setGpsApiUrl(e.target.value)}
                      placeholder="https://api.wheelseye.com/currentLoc/..."
                      className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                      API Token / Key (Encrypted Server-Side)
                    </label>
                    <input
                      type="password"
                      value={gpsToken}
                      onChange={(e) => setGpsToken(e.target.value)}
                      placeholder="Enter WheelsEye / REST Bearer token"
                      className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Webhook HMAC Signing Secret (Optional for Push GPS)
                </label>
                <input
                  type="password"
                  value={gpsWebhookSecret}
                  onChange={(e) => setGpsWebhookSecret(e.target.value)}
                  placeholder="HMAC-SHA256 secret for X-GWR-Signature"
                  className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
                />
              </div>

              <button
                type="submit"
                disabled={gpsSaving}
                className="w-full py-2.5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer"
              >
                {gpsSaving ? 'Encrypting & Saving...' : 'Register Encrypted GPS Provider'}
              </button>
            </form>

            {/* Configured Providers List */}
            <div className="bg-white border border-[#e0e3e6] rounded-xl p-4 space-y-3">
              <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
                Registered Providers ({gpsProviders.length})
              </div>
              {gpsProviders.map((gp) => (
                <div
                  key={gp.id}
                  className="p-3 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-[#001633]">{gp.label}</span>
                      <span className="ml-2 text-[10px] font-mono px-1.5 py-0.5 rounded bg-white border border-[#e0e3e6]">
                        {gp.providerType}
                      </span>
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                        gp.status === 'ACTIVE'
                          ? 'bg-[#e6f4ec] text-[#17643d]'
                          : 'bg-[#fff3e6] text-[#9e5305]'
                      }`}
                    >
                      {gp.status}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-[#44474e] break-all">
                    Webhook: {gp.webhookEndpointPath}
                  </div>
                  <div className="flex flex-wrap gap-3 text-[11px] text-[#74777f]">
                    <span>Token: {gp.tokenHint || 'Not set'}</span>
                    <span>Webhook Secret: {gp.webhookSecretHint || 'Not set'}</span>
                  </div>
                  {gp.lastSyncStatus && (
                    <div className="text-[11px] text-[#44474e]">
                      Last Sync: {gp.lastSyncStatus}
                    </div>
                  )}
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={syncingProviderId === gp.id}
                      onClick={() => void handleSyncGpsProvider(gp.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-[#001633] text-white text-[11px] font-semibold cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${syncingProviderId === gp.id ? 'animate-spin' : ''}`}
                      />
                      <span>Run Sync / Health Check</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Device Bindings */}
          <div className="space-y-4">
            <form
              onSubmit={handleBindVehicle}
              className="bg-white border border-[#e0e3e6] rounded-xl p-5 space-y-3"
            >
              <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
                Bind Truck to GPS Hardware / WheelsEye Unit
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                    Fleet Vehicle
                  </label>
                  <select
                    value={bindVehicleId}
                    onChange={(e) => setBindVehicleId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                  >
                    {fleet.map((v) => (
                      <option key={v.vehicleId} value={v.vehicleId}>
                        {v.regNo} ({v.category})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                    GPS Provider
                  </label>
                  <select
                    value={bindProviderId}
                    onChange={(e) => setBindProviderId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                  >
                    {gpsProviders.map((gp) => (
                      <option key={gp.id} value={gp.id}>
                        {gp.label} ({gp.providerType})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                    External Device / Unit ID
                  </label>
                  <input
                    type="text"
                    value={bindDeviceId}
                    onChange={(e) => setBindDeviceId(e.target.value)}
                    placeholder="WE-MH04-9981"
                    className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                    Tracker IMEI (Optional)
                  </label>
                  <input
                    type="text"
                    value={bindImei}
                    onChange={(e) => setBindImei(e.target.value)}
                    placeholder="358910092837112"
                    className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Bind GPS Device to Truck</span>
              </button>
            </form>

            <div className="bg-white border border-[#e0e3e6] rounded-xl p-4 space-y-2">
              <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
                Active Vehicle Hardware Bindings ({bindings.length})
              </div>
              {bindings.map((b) => (
                <div
                  key={b.id}
                  className="p-2.5 rounded-lg border border-[#e0e3e6] flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="font-mono font-bold text-[#001633]">
                      {b.vehicleRegNo} → {b.externalDeviceId}
                    </div>
                    <div className="text-[11px] text-[#74777f]">
                      {b.providerType} {b.imei ? `· IMEI ${b.imei}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await api(`/service-connect/gps/bindings/${b.id}`, { method: 'DELETE' });
                      pushToast('Device binding removed', 'info');
                      await loadAll();
                    }}
                    className="p-1.5 text-[#ba1a1a] hover:bg-[#ffdad6]/40 rounded cursor-pointer"
                    aria-label="Delete binding"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              {bindings.length === 0 && (
                <div className="text-xs text-[#74777f] py-4 text-center">
                  No vehicle bindings created yet.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create Repair Request Modal */}
      {repairModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#001633]/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-[#e0e3e6] max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-[#001633]">
                Raise Truck Repair / Roadside Request
              </h3>
              <button
                type="button"
                onClick={() => setRepairModalOpen(false)}
                className="p-1 text-[#44474e] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateRepair} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Fleet Vehicle
                </label>
                <select
                  value={reqVehicleId}
                  onChange={(e) => setReqVehicleId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                  required
                >
                  {fleet.map((v) => (
                    <option key={v.vehicleId} value={v.vehicleId}>
                      {v.regNo} · {v.category} ({v.operationalStatus})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                    Service Category
                  </label>
                  <select
                    value={reqCategory}
                    onChange={(e) => setReqCategory(e.target.value as ServiceProviderCategory)}
                    className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                  >
                    <option value="GARAGE">Heavy Truck Garage</option>
                    <option value="MECHANIC">Roadside Mechanic</option>
                    <option value="TYRE_SHOP">Tyre Shop</option>
                    <option value="PARTS_SUPPLIER">Parts Supplier</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                    Urgency
                  </label>
                  <select
                    value={reqUrgency}
                    onChange={(e) => setReqUrgency(e.target.value as RepairUrgency)}
                    className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                  >
                    <option value="EMERGENCY_ROADSIDE">Emergency Roadside SOS</option>
                    <option value="HIGH">High Priority</option>
                    <option value="SCHEDULED">Scheduled Maintenance</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Assign Approved Workshop (Optional)
                </label>
                <select
                  value={reqProviderId}
                  onChange={(e) => setReqProviderId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                >
                  <option value="">Assign later from workshop directory</option>
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.businessName} · {p.city}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Breakdown / Workshop Location
                </label>
                <input
                  type="text"
                  value={reqLocation}
                  onChange={(e) => setReqLocation(e.target.value)}
                  placeholder="NH-48 Talegaon Toll Plaza"
                  className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Mechanical / Electrical Issue Summary
                </label>
                <textarea
                  rows={3}
                  value={reqIssue}
                  onChange={(e) => setReqIssue(e.target.value)}
                  placeholder="Describe brake air pressure drop, tyre burst, clutch slippage, radiator leak..."
                  className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs"
                  required
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setScanOverlayOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#c4c6cf] bg-[#f7f9fc] text-xs font-semibold text-[#001633] cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Capture Breakdown Photo ({reqPhotos.length})</span>
                </button>
                <button
                  type="submit"
                  disabled={creatingRepair}
                  className="px-4 py-2 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer"
                >
                  {creatingRepair ? 'Submitting...' : 'Create Repair Ticket'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Invoice Preview Modal (Auth-fetched HTML rendered cleanly inside iframe) */}
      {invoicePreviewHtml && (
        <div className="fixed inset-0 z-50 bg-[#001633]/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-[#e0e3e6] max-w-4xl w-full h-[85vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 bg-[#f7f9fc] border-b border-[#e0e3e6] flex items-center justify-between">
              <span className="font-mono text-xs font-bold text-[#001633]">
                {invoicePreviewTitle}
              </span>
              <button
                type="button"
                onClick={() => setInvoicePreviewHtml(null)}
                className="p-1 text-[#44474e] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <iframe
              title="Repair Tax Invoice"
              srcDoc={invoicePreviewHtml}
              className="flex-1 w-full bg-white"
            />
          </div>
        </div>
      )}

      {/* Dispute Modal */}
      {disputeModalRepair && (
        <div className="fixed inset-0 z-50 bg-[#001633]/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitDispute}
            className="bg-white rounded-xl border border-[#e0e3e6] max-w-md w-full p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#001633]">
                Raise Service Dispute · {disputeModalRepair.code}
              </h3>
              <button
                type="button"
                onClick={() => setDisputeModalRepair(null)}
                className="p-1 text-[#44474e]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              value={disputeReason}
              onChange={(e) => setDisputeReason(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs"
              required
            />
            <textarea
              rows={3}
              value={disputeDesc}
              onChange={(e) => setDisputeDesc(e.target.value)}
              placeholder="Explain workshop billing discrepancy, delayed release, or part quality concern..."
              className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs"
              required
            />
            <button
              type="submit"
              className="w-full py-2.5 rounded-lg bg-[#ba1a1a] text-white text-xs font-semibold cursor-pointer"
            >
              Escalate to GWR Admin
            </button>
          </form>
        </div>
      )}

      <DocumentScanOverlay
        open={scanOverlayOpen}
        docType="REPAIR_BEFORE_PHOTO"
        subjectLabel="Breakdown Inspection"
        onClose={() => setScanOverlayOpen(false)}
        onCaptured={(res: ScannedDocumentResult) => {
          setReqPhotos((prev) => [...prev.slice(-3), res.previewDataUrl]);
          pushToast('Pre-repair inspection photo attached', 'success');
        }}
      />
    </DashboardShell>
  );
}
