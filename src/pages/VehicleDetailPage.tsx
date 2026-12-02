import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  CalendarClock,
  Camera,
  CheckCircle2,
  Crosshair,
  Eye,
  FileCheck,
  Phone,
  Plus,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { ChassisRubViewer } from '../components/ChassisRubViewer';
import { CitySelect } from '../components/CitySelect';
import { ConsentVerificationModal } from '../components/ConsentVerificationModal';
import { DocumentScanOverlay, type ScanDocType } from '../components/DocumentScanOverlay';
import { PaginationBar } from '../components/PaginationBar';
import { SmartRouteHistoryPanel } from '../components/SmartRouteHistoryPanel';
import { SplitDetailSkeleton } from '../components/Skeleton';
import { StatusBadge, VerifiedStamp } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { ROUTE_PREFS_UPDATED_EVENT } from '../components/TransporterRouteAlertBar';
import { processComplianceFile } from '../components/VehicleDocumentsIntake';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';
import {
  BROWSER_PUSH_STATUS_EVENT,
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  type BrowserPushPermission,
} from '../lib/browserNotifications';
import { Link } from '../lib/router';
import {
  daysUntil,
  evaluateVehicleEligibility,
  formatDateIN,
  formatDateTimeIN,
  formatINR,
  type ComponentReplacementRecord,
  type DocType,
  type DocumentRecord,
  type ParivahanVehicleVerifyResult,
  type RepairRequest,
  type Vehicle,
  type VehicleMaintenanceRecord,
  type VehicleOperationalStatus,
  type VehicleTelemetryPoint,
} from '../types';

export function VehicleDetailPage({ vehicleId }: { vehicleId: string }) {
  const { pushToast } = useToast();
  const { t } = useI18n();

  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [docType, setDocType] = useState<DocType>('RC');
  const [fileKey, setFileKey] = useState('');
  const [selectedFilePayload, setSelectedFilePayload] = useState<{
    fileName: string;
    mimeType: string;
    previewDataUrl: string;
    sizeLabel: string;
  } | null>(null);
  const [processingUploadFile, setProcessingUploadFile] = useState(false);
  const [docExpiresAt, setDocExpiresAt] = useState('');
  const [uploading, setUploading] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<DocumentRecord | null>(null);
  const [scanOverlayOpen, setScanOverlayOpen] = useState(false);
  const detailFileInputRef = useRef<HTMLInputElement | null>(null);

  // Vahan RC Consent stepped workflow state
  const [vahanModalOpen, setVahanModalOpen] = useState(false);

  // Owner / Driver Contacts + Parivahan & MoRTH Sync state
  const [ownerContactName, setOwnerContactName] = useState('');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [syncingTarget, setSyncingTarget] = useState<string | null>(null);
  const [verifyingParivahanApi, setVerifyingParivahanApi] = useState(false);

  // GPS tracking update state
  const [gpsLocationLabel, setGpsLocationLabel] = useState('');
  const [updatingGps, setUpdatingGps] = useState(false);

  // Availability scheduling state
  const [isAvailable, setIsAvailable] = useState(false);
  const [operationalStatus, setOperationalStatus] = useState<VehicleOperationalStatus>('AVAILABLE');
  const [operationalStatusNote, setOperationalStatusNote] = useState('');
  const [availableCity, setAvailableCity] = useState('Mumbai');
  const [preferredDest, setPreferredDest] = useState('Pune');
  const [availableFrom, setAvailableFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [indicativeRateRupees, setIndicativeRateRupees] = useState(50000);
  const [savingAvail, setSavingAvail] = useState(false);
  const [browserPerm, setBrowserPerm] = useState<BrowserPushPermission>(() =>
    getBrowserNotificationPermission()
  );
  const [docPage, setDocPage] = useState(1);
  const [docPageSize, setDocPageSize] = useState(5);

  // Service Connect maintenance logbook & telemetry
  const [telemetryLatest, setTelemetryLatest] = useState<VehicleTelemetryPoint | null>(null);
  const [maintenanceRecords, setMaintenanceRecords] = useState<VehicleMaintenanceRecord[]>([]);
  const [componentReplacements, setComponentReplacements] = useState<ComponentReplacementRecord[]>([]);
  const [vehicleRepairs, setVehicleRepairs] = useState<RepairRequest[]>([]);
  const [maintModalOpen, setMaintModalOpen] = useState(false);
  const [maintType, setMaintType] = useState<'PREVENTIVE_SERVICE' | 'TYRE_REPLACEMENT' | 'INSPECTION'>('PREVENTIVE_SERVICE');
  const [maintSummary, setMaintSummary] = useState('');
  const [maintOdometer, setMaintOdometer] = useState('');
  const [maintProviderName, setMaintProviderName] = useState('');
  const [maintCostRupees, setMaintCostRupees] = useState('');
  const [maintInvoiceNo, setMaintInvoiceNo] = useState('');
  const [maintNextDueKm, setMaintNextDueKm] = useState('');
  const [savingMaint, setSavingMaint] = useState(false);

  useEffect(() => {
    const onPerm = (evt: Event) => {
      const custom = evt as CustomEvent<BrowserPushPermission | undefined>;
      setBrowserPerm(custom.detail ?? getBrowserNotificationPermission());
    };
    window.addEventListener(BROWSER_PUSH_STATUS_EVENT, onPerm);
    return () => window.removeEventListener(BROWSER_PUSH_STATUS_EVENT, onPerm);
  }, []);

  const fetchDetail = useCallback(async () => {
    try {
      const res = await api<{ vehicle: Vehicle; documents: DocumentRecord[] }>(
        `/vehicles/${vehicleId}`
      );
      setVehicle(res.vehicle);
      setDocuments(res.documents);
      setFileKey(`${res.vehicle.regNo.toLowerCase().replace(/\s+/g, '')}-rerub-v2.jpg`);
      setOwnerContactName(res.vehicle.ownerContactName || res.vehicle.ownerName || '');
      setOwnerPhone(res.vehicle.ownerPhone || '');
      setDriverName(res.vehicle.driverName || '');
      setDriverPhone(res.vehicle.driverPhone || '');
      setGpsLocationLabel(res.vehicle.currentLocationLabel || '');
      setIsAvailable(Boolean(res.vehicle.isAvailable));
      setOperationalStatus(
        res.vehicle.operationalStatus ||
          (res.vehicle.engagedBookingId
            ? 'IN_TRANSIT'
            : res.vehicle.isAvailable
            ? 'AVAILABLE'
            : 'MAINTENANCE')
      );
      setOperationalStatusNote(res.vehicle.operationalStatusNote || '');
      setAvailableCity(res.vehicle.availableCity || 'Mumbai');
      setPreferredDest(res.vehicle.preferredDest || 'Pune');
      setAvailableFrom(
        res.vehicle.availableFrom
          ? res.vehicle.availableFrom.slice(0, 10)
          : new Date().toISOString().slice(0, 10)
      );
      setIndicativeRateRupees(
        res.vehicle.indicativeRatePaise ? Math.round(res.vehicle.indicativeRatePaise / 100) : 50000
      );

      // Load Service Connect maintenance logbook & telemetry
      void api<{
        latestPoint?: VehicleTelemetryPoint | null;
      }>(`/service-connect/vehicles/${vehicleId}/telemetry`)
        .then((tel) => setTelemetryLatest(tel.latestPoint ?? null))
        .catch(() => setTelemetryLatest(null));

      void api<{
        maintenanceRecords: VehicleMaintenanceRecord[];
        componentReplacements: ComponentReplacementRecord[];
        repairs: RepairRequest[];
      }>(`/service-connect/vehicles/${vehicleId}/maintenance`)
        .then((m) => {
          setMaintenanceRecords(m.maintenanceRecords ?? []);
          setComponentReplacements(m.componentReplacements ?? []);
          setVehicleRepairs(m.repairs ?? []);
        })
        .catch(() => {
          setMaintenanceRecords([]);
          setComponentReplacements([]);
          setVehicleRepairs([]);
        });
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [vehicleId, pushToast]);

  useEffect(() => {
    void fetchDetail();
    const es = new EventSource('/api/events');
    es.addEventListener('booking:updated', () => void fetchDetail());
    es.addEventListener('load:engaged', () => void fetchDetail());
    es.addEventListener('service:repair-updated', () => void fetchDetail());
    es.addEventListener('gps:telemetry', () => void fetchDetail());
    return () => es.close();
  }, [fetchDetail]);

  const handlePickDetailFile = async (file: File | undefined) => {
    if (!file) return;
    const imageOnly = docType === 'DRIVER_PHOTO' || docType === 'TRUCK_PHOTO';
    setProcessingUploadFile(true);
    try {
      const processed = await processComplianceFile(file, { imageOnly });
      setSelectedFilePayload(processed);
      setFileKey(processed.fileName);
      pushToast(`${processed.fileName} ready (${processed.sizeLabel}).`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setProcessingUploadFile(false);
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehicle) return;
    if ((docType === 'DRIVER_PHOTO' || docType === 'TRUCK_PHOTO') && !selectedFilePayload) {
      pushToast('Please upload or capture a photo before submitting.', 'error');
      return;
    }
    setUploading(true);
    try {
      const defaultTitleMap: Partial<Record<DocType, string>> = {
        CHASSIS_RUB: 'Chassis Pencil-Rub Impression (Updated)',
        RC: 'Vahan Registration Certificate (RC)',
        INSURANCE: 'Commercial Motor Insurance',
        DL: 'Driver Driving Licence (DL)',
        DRIVER_PHOTO: 'Driver Live Photo / Portrait',
        TRUCK_PHOTO: 'Truck Photo (Number Plate & Body)',
        PERMIT: 'National Permit Renewal',
        PUC: 'PUC Certificate',
      };
      await api(`/vehicles/${vehicle.id}/documents`, {
        method: 'POST',
        body: JSON.stringify({
          type: docType,
          title: defaultTitleMap[docType] || `${docType} Compliance Certificate`,
          fileKey: selectedFilePayload ? selectedFilePayload.fileName : fileKey,
          fileName: selectedFilePayload?.fileName,
          mimeType: selectedFilePayload?.mimeType,
          previewDataUrl: selectedFilePayload?.previewDataUrl,
          expiresAt: docExpiresAt || undefined,
        }),
      });
      pushToast(`${docType} uploaded and queued for Admin KYC review.`, 'success');
      setSelectedFilePayload(null);
      setDocExpiresAt('');
      void fetchDetail();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleVerifyParivahanApi = async () => {
    if (!vehicle) return;
    setVerifyingParivahanApi(true);
    try {
      const res = await api<ParivahanVehicleVerifyResult>('/parivahan/verify-vehicle', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: vehicle.id,
          regNo: vehicle.regNo,
          chassisNo: vehicle.chassisNo,
          ownerName: vehicle.ownerName,
        }),
      });
      if (res.vehicle) setVehicle(res.vehicle);
      pushToast(res.message, res.verified ? 'success' : 'error');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setVerifyingParivahanApi(false);
    }
  };

  const handleSyncRegistries = async (syncTarget: 'PARIVAHAN' | 'MORTH' | 'BOTH') => {
    if (!vehicle) return;
    setSyncingTarget(syncTarget);
    try {
      const updated = await api<Vehicle>(`/vehicles/${vehicle.id}/sync-registries`, {
        method: 'POST',
        body: JSON.stringify({
          ownerContactName,
          ownerPhone,
          driverName,
          driverPhone,
          syncTarget,
        }),
      });
      setVehicle(updated);
      pushToast(
        syncTarget === 'PARIVAHAN'
          ? 'Synced truck RC records with Parivahan (parivahan.gov.in).'
          : syncTarget === 'MORTH'
          ? 'Synced driver details with MoRTH Sarathi (sarathi.parivahan.gov.in).'
          : 'Synced truck & driver records with Parivahan & MoRTH websites.',
        'success'
      );
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSyncingTarget(null);
    }
  };

  const handleUpdateLiveGps = () => {
    if (!vehicle) return;
    const sendCoords = async (lat: number, lng: number, label: string) => {
      setUpdatingGps(true);
      try {
        const updated = await api<Vehicle>(`/vehicles/${vehicle.id}/gps`, {
          method: 'POST',
          body: JSON.stringify({ lat, lng, locationLabel: label, availableCity }),
        });
        setVehicle(updated);
        setGpsLocationLabel(updated.currentLocationLabel || label);
        pushToast(`Live GPS updated (${lat}, ${lng}) for 10 km matching.`, 'success');
      } catch (err) {
        pushToast((err as Error).message, 'error');
      } finally {
        setUpdatingGps(false);
      }
    };

    if (navigator.geolocation) {
      setUpdatingGps(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(5));
          const lng = Number(pos.coords.longitude.toFixed(5));
          void sendCoords(lat, lng, gpsLocationLabel || `${availableCity} Live GPS`);
        },
        () => {
          void sendCoords(
            vehicle.currentLat ?? 19.076,
            vehicle.currentLng ?? 72.8777,
            gpsLocationLabel || `${availableCity} Freight Hub`
          );
        },
        { enableHighAccuracy: true, timeout: 5000 }
      );
    } else {
      void sendCoords(
        vehicle.currentLat ?? 19.076,
        vehicle.currentLng ?? 72.8777,
        gpsLocationLabel || `${availableCity} Freight Hub`
      );
    }
  };

  const handleSaveAvailability = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehicle) return;
    setSavingAvail(true);
    try {
      const ratePaise = Math.max(100000, Math.round(indicativeRateRupees * 100));
      const updated = await api<Vehicle>(`/vehicles/${vehicle.id}/availability`, {
        method: 'PATCH',
        body: JSON.stringify({
          isAvailable: operationalStatus === 'AVAILABLE' ? isAvailable : false,
          operationalStatus,
          operationalStatusNote: operationalStatusNote.trim(),
          availableCity,
          preferredDest,
          availableFrom: new Date(`${availableFrom}T06:00:00.000Z`).toISOString(),
          indicativeRatePaise: ratePaise,
        }),
      });
      setVehicle(updated);
      setIsAvailable(Boolean(updated.isAvailable));
      window.dispatchEvent(new CustomEvent(ROUTE_PREFS_UPDATED_EVENT));
      pushToast(
        updated.isAvailable
          ? `Truck marked AVAILABLE at ${updated.availableCity || availableCity} with live load push active.`
          : `Truck condition saved as ${(updated.operationalStatus || operationalStatus).replace(/_/g, ' ')} (excluded from search).`,
        'success'
      );
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSavingAvail(false);
    }
  };

  const handleCreateMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehicle || !maintSummary.trim()) return;
    setSavingMaint(true);
    try {
      await api(`/service-connect/vehicles/${vehicle.id}/maintenance`, {
        method: 'POST',
        body: JSON.stringify({
          serviceType: maintType,
          summary: maintSummary.trim(),
          odometerKm: maintOdometer ? Number(maintOdometer) : undefined,
          providerName: maintProviderName.trim() || undefined,
          totalCostPaise: maintCostRupees ? Math.round(Number(maintCostRupees) * 100) : 0,
          invoiceNumber: maintInvoiceNo.trim() || undefined,
          nextServiceDueKm: maintNextDueKm ? Number(maintNextDueKm) : undefined,
        }),
      });
      pushToast('Maintenance logbook entry recorded.', 'success');
      setMaintModalOpen(false);
      setMaintSummary('');
      setMaintOdometer('');
      setMaintProviderName('');
      setMaintCostRupees('');
      setMaintInvoiceNo('');
      setMaintNextDueKm('');
      void fetchDetail();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSavingMaint(false);
    }
  };

  const permitDays = vehicle ? daysUntil(vehicle.permitUntil) : 99;
  const vehicleEligibility = vehicle ? evaluateVehicleEligibility(vehicle) : null;
  const pagedDocs = useMemo(
    () => documents.slice((docPage - 1) * docPageSize, docPage * docPageSize),
    [documents, docPage, docPageSize]
  );

  return (
    <DashboardShell
      title={vehicle ? `Vehicle Compliance · ${vehicle.regNo}` : 'Vehicle Compliance'}
      subtitle={
        vehicle
          ? `${vehicle.category} · ${vehicle.capacityMt} MT · Chassis ${vehicle.chassisMasked || vehicle.chassisNo}`
          : 'Vahan RC, chassis verification & directory availability'
      }
      actions={
        <Link
          to="/transporter/vehicles"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs font-semibold text-[#191c1e]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>All Vehicles</span>
        </Link>
      }
    >
      {loading ? (
        <SplitDetailSkeleton />
      ) : vehicle ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-6">
            {/* Permit Renewal Card (Amber warning when < 30 days) */}
            {permitDays <= 30 && (
              <div className="bg-[#fff3e6] border border-[#ffb77d] rounded-lg p-5 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-[#da7912] shrink-0 mt-0.5" />
                <div className="text-sm">
                  <div className="font-bold text-[#001633]">
                    Permit Expiring in {permitDays} Day(s) — Renewal Required
                  </div>
                  <p className="text-[#44474e] mt-1">
                    National Permit expires on {formatDateIN(vehicle.permitUntil)}. Upload renewed
                    Form 47 below so Governance can extend clearance without interrupting dispatch.
                  </p>
                </div>
              </div>
            )}

            {/* Chassis Pencil-Rub & Parivahan Verification */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#001633]">
                  Chassis & Parivahan RC Verification
                </h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={verifyingParivahanApi}
                    onClick={() => void handleVerifyParivahanApi()}
                    className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded border border-[#001633] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${verifyingParivahanApi ? 'animate-spin' : ''}`} />
                    <span>{verifyingParivahanApi ? 'Verifying...' : 'Verify Reg & Chassis (Parivahan API)'}</span>
                  </button>
                  <StatusBadge status={vehicle.chassisStatus} />
                </div>
              </div>
              {vehicle.chassisNote && (
                <div className="p-3 rounded bg-[#ffdad6]/50 border border-[#ba1a1a] text-xs text-[#ba1a1a]">
                  Admin Audit Note: {vehicle.chassisNote}
                </div>
              )}
              <ChassisRubViewer
                chassisNo={vehicle.chassisNo}
                regNo={vehicle.regNo}
                status={vehicle.chassisStatus}
              />
            </div>

            {/* Uploaded Documents Checklist */}
            <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 bg-[#f2f4f7] border-b border-[#e0e3e6] text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                Document &amp; Photo Checklist (RC, Insurance, DL, Driver &amp; Truck Photos)
              </div>
              <div className="divide-y divide-[#e0e3e6]">
                {documents.length === 0 ? (
                  <div className="p-6 text-sm text-[#44474e]">
                    No individual documents logged yet for this vehicle. Use the upload form to
                    submit RC, Insurance, DL, Driver Photo, or Truck Photo.
                  </div>
                ) : (
                  pagedDocs.map((doc) => (
                    <div key={doc.id} className="p-4 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        {doc.previewDataUrl && doc.mimeType?.startsWith('image/') ? (
                          <button
                            type="button"
                            onClick={() => setPreviewDoc(doc)}
                            className="shrink-0 cursor-pointer rounded overflow-hidden border border-[#c4c6cf]"
                            aria-label={`Preview ${doc.title}`}
                          >
                            <img
                              src={doc.previewDataUrl}
                              alt={doc.title}
                              className="w-11 h-11 object-cover bg-[#f7f9fc]"
                            />
                          </button>
                        ) : (
                          <FileCheck className="w-4 h-4 text-[#3e608b] mt-1 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[#001633]">{doc.title}</div>
                          <div className="text-xs text-[#74777f] font-mono truncate">
                            {doc.type} · {doc.fileKey}
                          </div>
                          {doc.expiresAt && (() => {
                            const expDays = daysUntil(doc.expiresAt);
                            return (
                              <div
                                className={`mt-1 text-[11px] font-semibold tabular-nums ${
                                  expDays < 0
                                    ? 'text-[#ba1a1a]'
                                    : expDays <= 30
                                    ? 'text-[#b55f06]'
                                    : 'text-[#44474e]'
                                }`}
                              >
                                Valid until {formatDateIN(doc.expiresAt)}{' '}
                                {expDays < 0
                                  ? `(Expired ${Math.abs(expDays)}d ago)`
                                  : expDays <= 30
                                  ? `(${expDays}d left)`
                                  : ''}
                              </div>
                            );
                          })()}
                          {doc.reviewNote && (
                            <div className="mt-1 text-xs text-[#ba1a1a]">{doc.reviewNote}</div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {doc.previewDataUrl && (
                          <button
                            type="button"
                            onClick={() => setPreviewDoc(doc)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[11px] font-semibold text-[#001633] cursor-pointer"
                          >
                            <Eye className="w-3 h-3 text-[#3e608b]" />
                            <span>View</span>
                          </button>
                        )}
                        <StatusBadge status={doc.status} />
                      </div>
                    </div>
                  ))
                )}
              </div>
              {documents.length > 0 && (
                <PaginationBar
                  compact
                  totalItems={documents.length}
                  page={docPage}
                  pageSize={docPageSize}
                  onPageChange={setDocPage}
                  onPageSizeChange={(next) => {
                    setDocPageSize(next);
                    setDocPage(1);
                  }}
                  pageSizeOptions={[5, 10, 20]}
                  itemLabel="documents"
                />
              )}
            </div>

            <div className="bg-white border border-[#e0e3e6] rounded-lg p-5">
              <SmartRouteHistoryPanel
                vehicleId={vehicle.id}
                compact
                refreshSignal={vehicle.gpsUpdatedAt || documents.length}
              />
            </div>

            {/* Service Connect Telemetry, Maintenance Logbook & Component Warranties */}
            <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#e0e3e6]">
                <div className="flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-[#3e608b]" />
                  <div>
                    <h2 className="font-display text-base font-bold text-[#001633]">
                      Service Connect · Maintenance &amp; Warranty Logbook
                    </h2>
                    <p className="text-[11px] text-[#44474e]">
                      Live GPS telemetry, breakdown repairs, preventive service &amp; replaced part warranties
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setMaintModalOpen(true)}
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded border border-[#001633] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Log Service</span>
                  </button>
                  <Link
                    to="/service-connect"
                    className="inline-flex items-center gap-1 h-8 px-3 rounded bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold"
                  >
                    <span>Open Service Connect</span>
                  </Link>
                </div>
              </div>

              {/* Latest GPS Telemetry Strip */}
              <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                    Latest Service Connect Telemetry
                  </span>
                  <div className="font-semibold text-[#001633] mt-0.5">
                    {telemetryLatest
                      ? `${telemetryLatest.locationLabel} (${telemetryLatest.providerType}) · ${telemetryLatest.speedKmph} km/h`
                      : vehicle.currentLocationLabel
                      ? `${vehicle.currentLocationLabel} · Waiting for external GPS adapter ping`
                      : 'No telemetry ping recorded yet'}
                  </div>
                </div>
                {telemetryLatest && (
                  <span className="font-mono text-[11px] text-[#3e608b] tabular-nums">
                    {formatDateTimeIN(telemetryLatest.recordedAt)}
                  </span>
                )}
              </div>

              {/* Active Repair Banner */}
              {vehicleRepairs.some((r) => !['COMPLETED', 'CANCELLED'].includes(r.status)) && (
                <div className="space-y-2">
                  {vehicleRepairs
                    .filter((r) => !['COMPLETED', 'CANCELLED'].includes(r.status))
                    .map((rep) => (
                      <div
                        key={rep.id}
                        className="p-3 rounded-lg bg-[#fff3e6] border border-[#ffb77d] flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <div className="font-bold text-[#9b5000]">
                            Active Repair {rep.code} · {rep.status.replace(/_/g, ' ')}
                          </div>
                          <div className="text-[#44474e] mt-0.5">
                            {rep.issueSummary}
                            {rep.providerName ? ` · Workshop: ${rep.providerName}` : ''}
                          </div>
                        </div>
                        <Link
                          to="/service-connect"
                          className="px-2.5 py-1 rounded bg-[#001633] text-white text-[11px] font-semibold"
                        >
                          Manage Repair
                        </Link>
                      </div>
                    ))}
                </div>
              )}

              {/* Maintenance Records */}
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                  Service &amp; Repair History ({maintenanceRecords.length})
                </div>
                {maintenanceRecords.length === 0 ? (
                  <div className="p-3.5 rounded bg-[#f7f9fc] border border-[#e0e3e6] text-xs text-[#44474e]">
                    No maintenance entries logged yet. Settled Service Connect repairs and manual preventive services appear here automatically.
                  </div>
                ) : (
                  <div className="divide-y divide-[#e0e3e6] border border-[#e0e3e6] rounded-lg">
                    {maintenanceRecords.slice(0, 6).map((rec) => (
                      <div key={rec.id} className="p-3 flex flex-wrap items-start justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-[#001633]">
                              {rec.serviceType.replace(/_/g, ' ')}
                            </span>
                            {rec.repairCode && (
                              <span className="font-mono text-[11px] text-[#3e608b]">
                                {rec.repairCode}
                              </span>
                            )}
                            {rec.invoiceNumber && (
                              <span className="font-mono text-[11px] text-[#44474e]">
                                Inv {rec.invoiceNumber}
                              </span>
                            )}
                          </div>
                          <div className="text-[#44474e] mt-0.5">{rec.summary}</div>
                          <div className="text-[11px] text-[#74777f] mt-0.5">
                            {rec.providerName || 'Fleet Workshop'} · {formatDateIN(rec.completedAt)}
                            {rec.odometerKm ? ` · Odo ${rec.odometerKm.toLocaleString('en-IN')} km` : ''}
                            {rec.nextServiceDueKm
                              ? ` · Next due @ ${rec.nextServiceDueKm.toLocaleString('en-IN')} km`
                              : ''}
                          </div>
                        </div>
                        <div className="font-mono font-bold text-[#001633] tabular-nums">
                          {rec.totalCostPaise > 0 ? formatINR(rec.totalCostPaise) : 'Recorded'}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Replaced Component Warranty Tracker */}
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                  Replaced Component Warranties ({componentReplacements.length})
                </div>
                {componentReplacements.length === 0 ? (
                  <div className="p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6] text-xs text-[#74777f]">
                    Replaced parts with warranty coverage will be tracked automatically after repair invoice settlement.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {componentReplacements.map((part) => {
                      const remainingDays = daysUntil(part.warrantyExpiresAt);
                      const inWarranty = remainingDays >= 0;
                      return (
                        <div
                          key={part.id}
                          className="p-3 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] text-xs space-y-1"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-bold text-[#001633]">{part.partName}</span>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${
                                inWarranty
                                  ? 'bg-[#e6f4ec] text-[#218653]'
                                  : 'bg-[#eceef1] text-[#74777f]'
                              }`}
                            >
                              {inWarranty ? `${remainingDays}d Warranty` : 'Expired'}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#44474e]">
                            {part.sku ? `${part.sku} · ` : ''}Qty {part.qty} · {part.providerName}
                          </div>
                          <div className="text-[10px] text-[#74777f] tabular-nums">
                            Replaced {formatDateIN(part.replacedAt)} · Valid till {formatDateIN(part.warrantyExpiresAt)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right: Registry, Vahan Consent, Availability & Document Upload */}
          <aside className="lg:col-span-5 space-y-6">
            {/* Registry & Vahan RC Consent Card */}
            <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4">
              <div className="flex items-center justify-between pb-2.5 border-b border-[#e0e3e6]">
                <span className="font-display text-base font-bold text-[#001633]">
                  Registry & Vahan RC Check
                </span>
                <StatusBadge status={vehicle.kyc} />
              </div>

              <dl className="space-y-2 text-sm">
                <div className="flex justify-between items-center">
                  <dt className="text-[#44474e]">Vahan Check</dt>
                  <dd>
                    <StatusBadge status={vehicle.vahanStatus} />
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#44474e]">Vahan Registered Name</dt>
                  <dd className="font-medium text-right">{vehicle.vahanOwnerName}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#44474e]">Permit Valid Until</dt>
                  <dd className="font-semibold tabular-nums">{formatDateIN(vehicle.permitUntil)}</dd>
                </div>
                {vehicle.parivahanRto && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#44474e]">Parivahan RTO</dt>
                    <dd className="font-medium text-right">{vehicle.parivahanRto}</dd>
                  </div>
                )}
                {vehicle.parivahanRef && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#44474e]">Parivahan Ref</dt>
                    <dd className="font-mono text-xs text-[#001633] text-right">{vehicle.parivahanRef}</dd>
                  </div>
                )}
                {vehicle.requiredDriverClass && (
                  <div className="flex justify-between items-center">
                    <dt className="text-[#44474e]">Required Driver Class</dt>
                    <dd>
                      <StatusBadge status={vehicle.requiredDriverClass} />
                    </dd>
                  </div>
                )}
              </dl>

              {vehicle.vahanCheckedAt && (
                <div className="p-3 rounded bg-[#e6f4ec]/60 border border-[#a7dec0] space-y-1">
                  <VerifiedStamp
                    label={vehicle.vahanSource || 'Parivahan Vahan 4.0 API Gateway'}
                  />
                  <div className="text-[11px] text-[#44474e] tabular-nums">
                    Checked {formatDateTimeIN(vehicle.vahanCheckedAt)}
                    {vehicle.vahanConsentAt
                      ? ` · Consent logged ${formatDateTimeIN(vehicle.vahanConsentAt)}`
                      : ''}
                  </div>
                  {vehicle.vahanConsentVersion && (
                    <div className="text-[11px] font-mono text-[#3e608b]">
                      {vehicle.vahanConsentVersion}
                    </div>
                  )}
                </div>
              )}

              {/* 3-Step Vahan RC Consent & Dispatch Gate Strip */}
              {vehicleEligibility && (
                <div className="pt-3 border-t border-[#e0e3e6] space-y-3">
                  <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                    Consent-Based Vahan RC Workflow
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                    {[
                      {
                        step: 1,
                        label: 'Owner Consent',
                        done: vehicleEligibility.vahanConsentRecorded,
                      },
                      {
                        step: 2,
                        label: 'RC Matched',
                        done: vehicleEligibility.vahanMatched,
                      },
                      {
                        step: 3,
                        label: 'Dispatch Ready',
                        done: vehicleEligibility.eligible,
                      },
                    ].map((s) => (
                      <div
                        key={s.step}
                        className={`p-2 rounded border flex items-center gap-1.5 font-semibold ${
                          s.done
                            ? 'bg-[#e6f4ec]/70 border-[#a7dec0] text-[#218653]'
                            : 'bg-[#f7f9fc] border-[#e0e3e6] text-[#44474e]'
                        }`}
                      >
                        <CheckCircle2
                          className={`w-3.5 h-3.5 shrink-0 ${
                            s.done ? 'text-[#218653]' : 'text-[#c4c6cf]'
                          }`}
                        />
                        <span className="truncate">{s.label}</span>
                      </div>
                    ))}
                  </div>

                  <div
                    className={`p-3 rounded-lg border text-xs ${
                      vehicleEligibility.eligible
                        ? 'bg-[#e6f4ec]/50 border-[#a7dec0] text-[#218653]'
                        : 'bg-[#fff3e6]/70 border-[#ffb77d] text-[#b55f06]'
                    }`}
                  >
                    <strong>
                      {vehicleEligibility.eligible
                        ? 'Dispatch Eligibility Granted:'
                        : 'Dispatch Eligibility Blocked:'}
                    </strong>{' '}
                    {vehicleEligibility.reason}
                  </div>

                  <button
                    type="button"
                    onClick={() => setVahanModalOpen(true)}
                    className="w-full h-11 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4 text-[#a7dec0]" />
                    <span>
                      {vehicle.vahanConsentAt
                        ? 'Re-verify RC via Vahan (3-Step Consent)'
                        : 'Start Vahan RC Consent Workflow'}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* Owner & Driver Contacts + Parivahan & MoRTH Live Sync */}
            <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4">
              <div className="flex items-center justify-between pb-2.5 border-b border-[#e0e3e6]">
                <div className="flex items-center gap-2">
                  <Phone className="w-4 h-4 text-[#3e608b]" />
                  <span className="font-display text-base font-bold text-[#001633]">
                    Owner & Driver Contacts · Parivahan / MoRTH Sync
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                    Truck Owner Name
                  </label>
                  <input
                    type="text"
                    value={ownerContactName}
                    onChange={(e) => setOwnerContactName(e.target.value)}
                    className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                    Truck Owner Mobile (+91)
                  </label>
                  <input
                    type="tel"
                    value={ownerPhone}
                    onChange={(e) => setOwnerPhone(e.target.value)}
                    className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                    Assigned Driver Name
                  </label>
                  <input
                    type="text"
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                    Driver Mobile (+91)
                  </label>
                  <input
                    type="tel"
                    value={driverPhone}
                    onChange={(e) => setDriverPhone(e.target.value)}
                    className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="p-2.5 rounded bg-[#f7f9fc] border border-[#e0e3e6]">
                  <div className="text-[#44474e]">Parivahan Website Status</div>
                  <div className="font-bold text-[#001633] mt-0.5">
                    {vehicle.parivahanSyncStatus || 'PENDING'}
                  </div>
                  {vehicle.parivahanLastSyncedAt && (
                    <div className="text-[10px] text-[#74777f] tabular-nums">
                      {formatDateTimeIN(vehicle.parivahanLastSyncedAt)}
                    </div>
                  )}
                </div>
                <div className="p-2.5 rounded bg-[#f7f9fc] border border-[#e0e3e6]">
                  <div className="text-[#44474e]">MoRTH Sarathi DL Status</div>
                  <div className="font-bold text-[#001633] mt-0.5">
                    {vehicle.morthDriverSyncStatus || 'PENDING'}
                  </div>
                  {vehicle.morthLastSyncedAt && (
                    <div className="text-[10px] text-[#74777f] tabular-nums">
                      {formatDateTimeIN(vehicle.morthLastSyncedAt)}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={syncingTarget !== null}
                  onClick={() => void handleSyncRegistries('PARIVAHAN')}
                  className="h-10 px-3 rounded-lg border border-[#001633] text-[#001633] hover:bg-[#f2f4f7] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t('common.syncParivahan')}</span>
                </button>
                <button
                  type="button"
                  disabled={syncingTarget !== null}
                  onClick={() => void handleSyncRegistries('MORTH')}
                  className="h-10 px-3 rounded-lg border border-[#218653] text-[#218653] hover:bg-[#e6f4ec]/50 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t('common.syncMorth')}</span>
                </button>
              </div>
              <button
                type="button"
                disabled={syncingTarget !== null}
                onClick={() => void handleSyncRegistries('BOTH')}
                className="w-full h-10 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer"
              >
                {syncingTarget ? 'Syncing with Govt Portals...' : 'Save Contacts & Sync Both (Parivahan + MoRTH)'}
              </button>

              {/* Live GPS Pin Card */}
              <div className="pt-3 border-t border-[#e0e3e6] space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#001633]">Live Truck GPS Coordinates</span>
                  <span className="font-mono text-[#3e608b]">
                    {vehicle.currentLat && vehicle.currentLng
                      ? `${vehicle.currentLat}, ${vehicle.currentLng}`
                      : 'Not captured'}
                  </span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={gpsLocationLabel}
                    onChange={(e) => setGpsLocationLabel(e.target.value)}
                    placeholder="Yard / Highway checkpoint label"
                    className="flex-1 h-9 px-3 rounded border border-[#c4c6cf] text-xs"
                  />
                  <button
                    type="button"
                    disabled={updatingGps}
                    onClick={handleUpdateLiveGps}
                    className="inline-flex items-center gap-1 px-3 h-9 rounded bg-[#3e608b] hover:bg-[#001633] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    <span>{updatingGps ? 'Locating...' : t('common.detectGps')}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Truck Availability Scheduling Card */}
            <form
              onSubmit={handleSaveAvailability}
              className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4"
            >
              <div className="flex items-center justify-between pb-2.5 border-b border-[#e0e3e6]">
                <div className="flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-[#3e608b]" />
                  <h3 className="font-display text-base font-bold text-[#001633]">
                    Directory Availability
                  </h3>
                </div>
                <StatusBadge
                  status={
                    vehicle.engagedBookingId
                      ? 'IN_TRANSIT'
                      : vehicle.isAvailable
                      ? 'VERIFIED'
                      : 'NOT_STARTED'
                  }
                  labelOverride={
                    vehicle.engagedBookingId
                      ? 'Engaged'
                      : vehicle.isAvailable
                      ? 'Listed'
                      : 'Unlisted'
                  }
                />
              </div>

              {vehicle.engagedBookingId && (
                <div className="p-3 rounded bg-[#fff3e6] border border-[#ffb77d] text-xs text-[#b55f06]">
                  <strong>Truck Engaged:</strong> Assigned to{' '}
                  <span className="font-mono font-bold">{vehicle.engagedBookingCode}</span>
                  {vehicle.engagedLoadCode ? ` (${vehicle.engagedLoadCode}` : ''}
                  {vehicle.engagedRoute ? ` · ${vehicle.engagedRoute})` : vehicle.engagedLoadCode ? ')' : ''}
                  . This vehicle is locked and excluded from marketplace search until POD delivery.
                </div>
              )}

              {vehicle.kyc !== 'APPROVED' && (
                <div className="p-3 rounded bg-[#fff3e6] border border-[#ffb77d] text-xs text-[#b55f06]">
                  Only KYC APPROVED vehicles can be listed in the Consignor Find Trucks directory.
                </div>
              )}

              <div className="space-y-2.5">
                <div>
                  <label
                    htmlFor="veh-op-status"
                    className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1"
                  >
                    Truck Operational Condition at Source
                  </label>
                  <select
                    id="veh-op-status"
                    value={operationalStatus}
                    disabled={Boolean(vehicle.engagedBookingId)}
                    onChange={(e) => {
                      const next = e.target.value as VehicleOperationalStatus;
                      setOperationalStatus(next);
                      if (next !== 'AVAILABLE') {
                        setIsAvailable(false);
                      } else if (vehicle.kyc === 'APPROVED' && !vehicle.engagedBookingId) {
                        setIsAvailable(true);
                      }
                    }}
                    className="w-full h-10 px-3 rounded border border-[#c4c6cf] bg-white text-sm font-medium text-[#001633]"
                  >
                    <option value="AVAILABLE">Available (Ready at Source)</option>
                    <option value="UNLOADING">Unloading (Excluded from search)</option>
                    <option value="UNDER_REPAIR">Under Repair (Excluded from search)</option>
                    <option value="MAINTENANCE">Scheduled Maintenance (Excluded from search)</option>
                  </select>
                </div>

                {operationalStatus !== 'AVAILABLE' && (
                  <div>
                    <label
                      htmlFor="veh-op-note"
                      className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1"
                    >
                      Condition / ETA Note
                    </label>
                    <input
                      id="veh-op-note"
                      type="text"
                      value={operationalStatusNote}
                      onChange={(e) => setOperationalStatusNote(e.target.value)}
                      placeholder="e.g. Unloading at Chakan bay 2; Axle brake service till 6 PM"
                      className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-xs"
                    />
                  </div>
                )}

                <label className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] cursor-pointer">
                  <div>
                    <div className="text-sm font-semibold text-[#001633]">
                      List Truck as Available
                    </div>
                    <div className="text-xs text-[#44474e]">
                      Visible to verified consignors &amp; partner transporters when status is Available
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={isAvailable}
                    disabled={
                      vehicle.kyc !== 'APPROVED' ||
                      Boolean(vehicle.engagedBookingId) ||
                      operationalStatus !== 'AVAILABLE'
                    }
                    onChange={(e) => setIsAvailable(e.target.checked)}
                    className="w-4 h-4"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <CitySelect
                  id="veh-available-city"
                  label="Current City"
                  value={availableCity}
                  onChange={setAvailableCity}
                  allowCustom
                  compact
                  customPlaceholder="Enter current city"
                />
                <CitySelect
                  id="veh-preferred-dest"
                  label="Preferred Return / Dest"
                  value={preferredDest}
                  onChange={setPreferredDest}
                  allowAll
                  allLabel="Any Corridor"
                  allowCustom
                  compact
                  customPlaceholder="Enter preferred return city"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                    Available From
                  </label>
                  <input
                    type="date"
                    value={availableFrom}
                    onChange={(e) => setAvailableFrom(e.target.value)}
                    className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                    Indicative Rate (INR)
                  </label>
                  <div className="flex">
                    <span className="inline-flex items-center px-2.5 h-10 rounded-l border border-r-0 border-[#c4c6cf] bg-[#f2f4f7] text-xs font-bold">
                      ₹
                    </span>
                    <input
                      type="number"
                      min={1000}
                      step={500}
                      value={indicativeRateRupees}
                      onChange={(e) => setIndicativeRateRupees(Number(e.target.value) || 0)}
                      className="w-full h-10 px-2.5 rounded-r border border-[#c4c6cf] text-sm font-semibold tabular-nums"
                    />
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={savingAvail || Boolean(vehicle.engagedBookingId)}
                className="w-full h-11 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {vehicle.engagedBookingId
                  ? 'Locked Until Trip POD Delivery'
                  : savingAvail
                  ? 'Saving Availability...'
                  : `Save Availability (${formatINR(indicativeRateRupees * 100)})`}
              </button>

              {vehicle.kyc === 'APPROVED' &&
                !vehicle.engagedBookingId &&
                operationalStatus === 'AVAILABLE' &&
                isAvailable && (
                  <div className="pt-2 border-t border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 text-[#218653] font-medium min-w-0">
                      <Bell className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        Real-time load push active at{' '}
                        <strong className="text-[#001633]">{availableCity || 'source city'}</strong>
                      </span>
                    </div>
                    {browserPerm === 'default' && (
                      <button
                        type="button"
                        onClick={() => {
                          void requestBrowserNotificationPermission().then((perm) => {
                            setBrowserPerm(perm);
                            if (perm === 'granted') {
                              pushToast('Browser push notifications enabled for this truck.', 'success');
                            }
                          });
                        }}
                        className="px-2.5 py-1 rounded bg-[#fff3e6] border border-[#da7912]/40 text-[11px] font-semibold text-[#9b5000] hover:bg-[#ffe8cf] cursor-pointer whitespace-nowrap"
                      >
                        Allow Browser Push
                      </button>
                    )}
                  </div>
                )}
            </form>

            {/* Document & Photo Intake Upload */}
            <form
              onSubmit={handleUpload}
              className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-base font-bold text-[#001633]">
                  Upload Documents &amp; Photo Intake
                </h3>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#218653]">
                  <ScanLine className="w-3.5 h-3.5" />
                  <span>1-Tap Camera Scan</span>
                </span>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                  Quick-Scan via Camera
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { type: 'RC', label: 'RC Card' },
                      { type: 'INSURANCE', label: 'Insurance' },
                      { type: 'PERMIT', label: 'Permit' },
                      { type: 'PUC', label: 'PUC' },
                      { type: 'CHASSIS_RUB', label: 'Chassis' },
                      { type: 'TRUCK_PHOTO', label: 'Truck Photo' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.type}
                      type="button"
                      disabled={processingUploadFile}
                      onClick={() => {
                        setDocType(item.type);
                        setSelectedFilePayload(null);
                        setScanOverlayOpen(true);
                      }}
                      className={`h-8 px-2 rounded border text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap transition-colors ${
                        docType === item.type
                          ? 'bg-[#001633] text-white border-[#001633]'
                          : 'bg-[#f7f9fc] hover:bg-[#eceef1] text-[#001633] border-[#c4c6cf]'
                      }`}
                    >
                      <Camera className="w-3 h-3 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Document / Photo Category
                </label>
                <select
                  value={docType}
                  onChange={(e) => {
                    setDocType(e.target.value as DocType);
                    setSelectedFilePayload(null);
                  }}
                  className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm bg-white"
                >
                  <option value="RC">Registration Certificate (RC)</option>
                  <option value="INSURANCE">Commercial Insurance</option>
                  <option value="DL">Driver Driving Licence (DL)</option>
                  <option value="DRIVER_PHOTO">Driver Photo Intake</option>
                  <option value="TRUCK_PHOTO">Truck Photo Intake</option>
                  <option value="PERMIT">National Permit Renewal</option>
                  <option value="PUC">PUC Certificate</option>
                  <option value="CHASSIS_RUB">Chassis Pencil-Rub</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  {docType === 'DRIVER_PHOTO' || docType === 'TRUCK_PHOTO'
                    ? 'Capture or Upload Photo (PNG / JPEG / WebP)'
                    : 'Upload File or Take Photo (PDF / PNG / JPEG / WebP)'}
                </label>
                <input
                  ref={detailFileInputRef}
                  type="file"
                  accept={
                    docType === 'DRIVER_PHOTO' || docType === 'TRUCK_PHOTO'
                      ? 'image/png,image/jpeg,image/webp'
                      : 'application/pdf,image/png,image/jpeg,image/webp'
                  }
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    void handlePickDetailFile(file);
                    e.target.value = '';
                  }}
                />

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={processingUploadFile}
                    onClick={() => detailFileInputRef.current?.click()}
                    className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-lg border border-[#c4c6cf] bg-[#f7f9fc] hover:bg-[#eceef1] text-xs font-semibold text-[#001633] cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#3e608b]" />
                    <span>{processingUploadFile ? 'Processing...' : 'Choose File'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={processingUploadFile}
                    onClick={() => setScanOverlayOpen(true)}
                    className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer"
                  >
                    {docType === 'DRIVER_PHOTO' || docType === 'TRUCK_PHOTO' ? (
                      <Camera className="w-3.5 h-3.5" />
                    ) : (
                      <ScanLine className="w-3.5 h-3.5 text-[#a7dec0]" />
                    )}
                    <span>
                      {docType === 'DRIVER_PHOTO'
                        ? 'Driver Camera'
                        : docType === 'TRUCK_PHOTO'
                        ? 'Truck Camera'
                        : 'Document Scan'}
                    </span>
                  </button>
                </div>

                {selectedFilePayload && (
                  <div className="mt-2.5 p-2.5 rounded-lg bg-[#e6f4ec]/50 border border-[#a7dec0] flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {selectedFilePayload.mimeType.startsWith('image/') ? (
                        <img
                          src={selectedFilePayload.previewDataUrl}
                          alt={selectedFilePayload.fileName}
                          className="w-10 h-10 rounded object-cover border border-[#a7dec0] shrink-0"
                        />
                      ) : (
                        <FileCheck className="w-5 h-5 text-[#218653] shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#001633] truncate">
                          {selectedFilePayload.fileName}
                        </div>
                        <div className="text-[11px] text-[#218653] font-mono">
                          {selectedFilePayload.sizeLabel} · Ready to submit
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedFilePayload(null)}
                      aria-label="Clear selected file"
                      className="p-1.5 rounded text-[#74777f] hover:text-[#ba1a1a] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              {['RC', 'INSURANCE', 'DL', 'PERMIT', 'PUC'].includes(docType) && (
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                    Document Expiry Date (For Renewal Alerts)
                  </label>
                  <input
                    type="date"
                    value={docExpiresAt}
                    onChange={(e) => setDocExpiresAt(e.target.value)}
                    className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm tabular-nums"
                  />
                </div>
              )}

              {!selectedFilePayload && docType !== 'DRIVER_PHOTO' && docType !== 'TRUCK_PHOTO' && (
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                    Or File Reference Key
                  </label>
                  <input
                    type="text"
                    required
                    value={fileKey}
                    onChange={(e) => setFileKey(e.target.value)}
                    className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm font-mono"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={uploading || processingUploadFile}
                className="w-full h-11 rounded-lg bg-[#001633] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Upload className="w-4 h-4" />
                <span>{uploading ? 'Uploading...' : 'Submit for Verification'}</span>
              </button>
            </form>
          </aside>
        </div>
      ) : (
        <div className="bg-white border border-[#e0e3e6] rounded-lg p-8 text-sm text-[#44474e]">
          Vehicle compliance record not found.
        </div>
      )}
      {vahanModalOpen && vehicle && (
        <ConsentVerificationModal
          mode="VAHAN_RC"
          vehicle={vehicle}
          onClose={() => setVahanModalOpen(false)}
          onCompleted={(updated) => {
            setVehicle(updated);
            void fetchDetail();
          }}
        />
      )}
      {previewDoc && (
        <div
          className="fixed inset-0 z-50 bg-[#001633]/65 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${previewDoc.title}`}
        >
          <div className="bg-white border border-[#e0e3e6] rounded-xl max-w-xl w-full overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-2">
                <span className="font-display text-sm font-bold text-[#001633] truncate">
                  {previewDoc.title}
                </span>
                <StatusBadge status={previewDoc.status} />
              </div>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                aria-label="Close document preview"
                className="p-1.5 rounded hover:bg-[#eceef1] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div className="text-xs font-mono text-[#44474e] break-all">
                {previewDoc.type} · {previewDoc.fileKey}
              </div>
              {previewDoc.previewDataUrl ? (
                previewDoc.mimeType === 'application/pdf' ? (
                  <iframe
                    src={previewDoc.previewDataUrl}
                    title={previewDoc.title}
                    className="w-full h-[360px] border border-[#e0e3e6] rounded-lg"
                  />
                ) : (
                  <img
                    src={previewDoc.previewDataUrl}
                    alt={previewDoc.title}
                    className="w-full max-h-[380px] object-contain border border-[#e0e3e6] rounded-lg bg-[#f7f9fc]"
                  />
                )
              ) : (
                <div className="p-4 rounded bg-[#f7f9fc] border border-[#e0e3e6] text-xs text-[#44474e]">
                  Preview unavailable for legacy seeded key.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      <DocumentScanOverlay
        open={scanOverlayOpen}
        docType={(docType as ScanDocType) || 'RC'}
        allowSwitchDocType={docType === 'RC' || docType === 'DL'}
        subjectLabel={vehicle?.regNo}
        onClose={() => setScanOverlayOpen(false)}
        onCaptured={(result) => {
          if (result.docType !== 'POD' && result.docType !== 'EWAY_BILL') {
            setDocType(result.docType);
          }
          setSelectedFilePayload({
            fileName: result.fileName,
            mimeType: result.mimeType,
            previewDataUrl: result.previewDataUrl,
            sizeLabel: result.sizeLabel,
          });
          setFileKey(result.fileName);
          pushToast(`${result.docType} scan captured (${result.sizeLabel}). Ready to submit.`, 'success');
        }}
      />
      {maintModalOpen && vehicle && (
        <div
          className="fixed inset-0 z-50 bg-[#001633]/65 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Log Preventive Service"
        >
          <form
            onSubmit={handleCreateMaintenance}
            className="bg-white border border-[#e0e3e6] rounded-xl max-w-lg w-full overflow-hidden shadow-2xl"
          >
            <div className="px-4 py-3 border-b border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-between">
              <span className="font-display text-sm font-bold text-[#001633]">
                Log Maintenance Entry · {vehicle.regNo}
              </span>
              <button
                type="button"
                onClick={() => setMaintModalOpen(false)}
                className="p-1.5 rounded hover:bg-[#eceef1] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                    Service Type
                  </label>
                  <select
                    value={maintType}
                    onChange={(e) => setMaintType(e.target.value as typeof maintType)}
                    className="w-full h-10 px-3 rounded border border-[#c4c6cf] bg-white text-xs"
                  >
                    <option value="PREVENTIVE_SERVICE">Preventive Service / Oil Change</option>
                    <option value="TYRE_REPLACEMENT">Tyre Replacement / Alignment</option>
                    <option value="INSPECTION">Safety &amp; Brake Inspection</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                    Workshop / Garage Name
                  </label>
                  <input
                    type="text"
                    value={maintProviderName}
                    onChange={(e) => setMaintProviderName(e.target.value)}
                    placeholder="e.g. Highway Fleet Care"
                    className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Work Done Summary
                </label>
                <textarea
                  required
                  rows={2}
                  value={maintSummary}
                  onChange={(e) => setMaintSummary(e.target.value)}
                  placeholder="Engine oil, air filter, and rear brake shoe inspection..."
                  className="w-full p-2.5 rounded border border-[#c4c6cf] text-xs"
                />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#44474e] mb-1">
                    Odometer (km)
                  </label>
                  <input
                    type="number"
                    value={maintOdometer}
                    onChange={(e) => setMaintOdometer(e.target.value)}
                    placeholder="142500"
                    className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#44474e] mb-1">
                    Cost (INR)
                  </label>
                  <input
                    type="number"
                    value={maintCostRupees}
                    onChange={(e) => setMaintCostRupees(e.target.value)}
                    placeholder="6500"
                    className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#44474e] mb-1">
                    Invoice No.
                  </label>
                  <input
                    type="text"
                    value={maintInvoiceNo}
                    onChange={(e) => setMaintInvoiceNo(e.target.value)}
                    placeholder="INV-204"
                    className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#44474e] mb-1">
                    Next Due (km)
                  </label>
                  <input
                    type="number"
                    value={maintNextDueKm}
                    onChange={(e) => setMaintNextDueKm(e.target.value)}
                    placeholder="152500"
                    className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMaintModalOpen(false)}
                  className="h-9 px-4 rounded-lg border border-[#c4c6cf] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingMaint}
                  className="h-9 px-4 rounded-lg bg-[#001633] text-white font-semibold cursor-pointer disabled:opacity-60"
                >
                  {savingMaint ? 'Saving...' : 'Save Maintenance Record'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </DashboardShell>
  );
}

