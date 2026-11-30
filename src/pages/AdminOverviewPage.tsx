import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Download,
  FileText,
  IdCard,
  KeyRound,
  MessageSquare,
  Package,
  PackagePlus,
  RefreshCw,
  Route,
  Search,
  ShieldCheck,
  Truck,
  XCircle,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { CitySelect } from '../components/CitySelect';
import { DocumentExpiryAlertsBanner } from '../components/DocumentExpiryAlertsBanner';
import { NotificationsPanel } from '../components/NotificationsPanel';
import { OtpVerificationModal } from '../components/OtpVerificationModal';
import { PaginationBar } from '../components/PaginationBar';
import { RatingStars } from '../components/RatingStars';
import {
  KpiStripSkeleton,
  SkeletonBlock,
  TableSkeleton,
} from '../components/Skeleton';
import { StatCard } from '../components/StatCard';
import { StatusBadge } from '../components/StatusBadge';
import { TripAnalyticsPanel } from '../components/TripAnalyticsPanel';
import { useToast } from '../components/ToastContext';
import {
  getDefaultPassingMt,
  VehicleCategorySelect,
} from '../components/VehicleCategorySelect';
import {
  type IntakeDocType,
  type StagedVehicleDocument,
  VehicleDocumentsIntake,
} from '../components/VehicleDocumentsIntake';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { exportToCsv } from '../lib/csv';
import { Link, useRouter } from '../lib/router';
import {
  formatDateIN,
  formatDateTimeIN,
  formatINR,
  type AuditLog,
  type Company,
  type DocumentRecord,
  type Driver,
  type FleetBatch,
  type ParivahanVehicleVerifyResult,
  type Role,
  type Vehicle,
} from '../types';

interface AdminLoadSummary {
  id: string;
  code: string;
  consignorName: string;
  originCity: string;
  destCity: string;
  material: string;
  weightMt: number;
  vehicleType: string;
  budgetPaise: number;
  status: string;
  bidCount: number;
  createdAt: string;
}

interface AdminTripSummary {
  id: string;
  bookingCode: string;
  loadCode: string;
  route: string;
  vehicleRegNo: string;
  driverName: string;
  advancePaid: boolean;
  startedAt?: string;
  deliveredAt?: string;
  hasPod: boolean;
  loadStatus: string;
}

interface AdminSupportInquiry {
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

interface AdminOverviewData {
  kpis: {
    kycQueue: number;
    disputesOpen: number;
    escrowHeldPaise: number;
    releasedPaise: number;
    fleetApprovedTotal: number;
    expiringPermits: number;
  };
  operations?: {
    activeLoadsCount: number;
    liveTripsCount: number;
    totalVehiclesCount: number;
    totalPartnersCount: number;
    consignorsCount: number;
    transportersCount: number;
    supportInquiriesCount: number;
  };
  recentLoads?: AdminLoadSummary[];
  recentTrips?: AdminTripSummary[];
  supportInquiries?: AdminSupportInquiry[];
  auditLogs: AuditLog[];
  batches: FleetBatch[];
}

interface PartnerCompany extends Company {
  role: Role;
  phone: string;
  contactName: string;
  vehicleCount: number;
  loadCount: number;
}

interface KycQueuePayload {
  documents: DocumentRecord[];
  vehicles: Vehicle[];
  companies: Company[];
  drivers: Driver[];
}

type AuditFilter = 'ALL' | 'KYC' | 'VEHICLE' | 'ESCROW' | 'DISPUTE';
type ApprovalTab = 'vehicles' | 'documents' | 'drivers' | 'companies';
type MonitorTab = 'loads' | 'trips' | 'inquiries';

export function AdminOverviewPage() {
  const { user } = useAuth();
  const { navigate } = useRouter();
  const { pushToast } = useToast();
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [partners, setPartners] = useState<PartnerCompany[]>([]);
  const [queue, setQueue] = useState<KycQueuePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [auditFilter, setAuditFilter] = useState<AuditFilter>('ALL');
  const [auditPage, setAuditPage] = useState(1);
  const [auditPageSize, setAuditPageSize] = useState(10);
  const [approvalTab, setApprovalTab] = useState<ApprovalTab>('vehicles');
  const [approvalSearch, setApprovalSearch] = useState('');
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);
  const [monitorTab, setMonitorTab] = useState<MonitorTab>('loads');
  const [otpModalOpen, setOtpModalOpen] = useState(false);

  // Modal: Add Truck on behalf of Truck Owner
  const [truckModalOpen, setTruckModalOpen] = useState(false);
  const [ownerCompanyId, setOwnerCompanyId] = useState('');
  const [ownerCompanyName, setOwnerCompanyName] = useState('');
  const [ownerContactName, setOwnerContactName] = useState('');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [regNo, setRegNo] = useState('');
  const [chassisNo, setChassisNo] = useState('');
  const [vehCategory, setVehCategory] = useState('12-Wheeler Open / Dala Body (25 Ton Passing)');
  const [capacityMt, setCapacityMt] = useState('25');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [vehCity, setVehCity] = useState('Mumbai');
  const [vehLocationLabel, setVehLocationLabel] = useState('');
  const [approveVehNow, setApproveVehNow] = useState(false);
  const [listVehAvailable, setListVehAvailable] = useState(true);
  const [verifyingParivahan, setVerifyingParivahan] = useState(false);
  const [parivahanResult, setParivahanResult] = useState<ParivahanVehicleVerifyResult | null>(null);
  const [parivahanError, setParivahanError] = useState<string | null>(null);
  const [adminStagedDocs, setAdminStagedDocs] = useState<Partial<Record<IntakeDocType, StagedVehicleDocument>>>({});
  const [truckSubmitting, setTruckSubmitting] = useState(false);

  // Modal: Add Load on behalf of Transporter / Consignor
  const [loadModalOpen, setLoadModalOpen] = useState(false);
  const [loadCompanyId, setLoadCompanyId] = useState('');
  const [onBehalfName, setOnBehalfName] = useState('');
  const [onBehalfPhone, setOnBehalfPhone] = useState('');
  const [onBehalfRole, setOnBehalfRole] = useState<'TRANSPORTER' | 'CONSIGNOR'>('TRANSPORTER');
  const [originCity, setOriginCity] = useState('Mumbai');
  const [originAddress, setOriginAddress] = useState('');
  const [destCity, setDestCity] = useState('Pune');
  const [destAddress, setDestAddress] = useState('');
  const [material, setMaterial] = useState('Hot Rolled Steel Coils');
  const [hsn, setHsn] = useState('7208');
  const [weightMt, setWeightMt] = useState('20');
  const [loadVehicleType, setLoadVehicleType] = useState('12-Wheeler Open / Dala Body (25 Ton Passing)');
  const [budgetRupees, setBudgetRupees] = useState('48000');
  const [loadingDate, setLoadingDate] = useState(() => {
    const d = new Date(Date.now() + 86400000);
    return d.toISOString().slice(0, 10);
  });
  const [publishNow, setPublishNow] = useState(true);
  const [loadSubmitting, setLoadSubmitting] = useState(false);

  const loadOverview = useCallback(async () => {
    try {
      const [overviewRes, partnersRes, kycRes] = await Promise.all([
        api<AdminOverviewData>('/admin/overview'),
        api<{ partners: PartnerCompany[] }>('/admin/partners'),
        api<KycQueuePayload>('/admin/kyc/queue'),
      ]);
      setData(overviewRes);
      setPartners(partnersRes.partners);
      setQueue(kycRes);

      const firstTransporter = partnersRes.partners.find((p) => p.role === 'TRANSPORTER');
      setOwnerCompanyId((prev) => prev || firstTransporter?.id || '__NEW__');
      setLoadCompanyId((prev) => prev || firstTransporter?.id || '__NEW__');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const transporterPartners = useMemo(
    () => partners.filter((p) => p.role === 'TRANSPORTER'),
    [partners]
  );

  const normalizedSearch = approvalSearch.trim().toLowerCase();

  const pendingVehicles = useMemo(() => {
    const items = (queue?.vehicles ?? []).filter((v) => v.kyc !== 'APPROVED');
    if (!normalizedSearch) return items;
    return items.filter((v) =>
      `${v.regNo} ${v.ownerName} ${v.ownerPhone ?? ''} ${v.category} ${v.availableCity ?? ''}`
        .toLowerCase()
        .includes(normalizedSearch)
    );
  }, [queue?.vehicles, normalizedSearch]);

  const pendingDocs = useMemo(() => {
    const items = (queue?.documents ?? []).filter(
      (d) => d.status === 'PENDING' || d.status === 'IN_REVIEW'
    );
    if (!normalizedSearch) return items;
    return items.filter((d) =>
      `${d.title} ${d.type} ${d.vehicle?.regNo ?? ''} ${d.driver?.name ?? ''} ${d.company?.name ?? ''}`
        .toLowerCase()
        .includes(normalizedSearch)
    );
  }, [queue?.documents, normalizedSearch]);

  const pendingDrivers = useMemo(() => {
    const items = (queue?.drivers ?? []).filter((d) => d.status !== 'VERIFIED');
    if (!normalizedSearch) return items;
    return items.filter((d) =>
      `${d.name} ${d.companyName} ${d.dlNumberMasked} ${d.authorizedClasses.join(' ')}`
        .toLowerCase()
        .includes(normalizedSearch)
    );
  }, [queue?.drivers, normalizedSearch]);

  const pendingCompanies = useMemo(() => {
    const items = (queue?.companies ?? []).filter((c) => c.kyc !== 'APPROVED');
    if (!normalizedSearch) return items;
    return items.filter((c) =>
      `${c.name} ${c.city} ${c.gstin ?? ''}`.toLowerCase().includes(normalizedSearch)
    );
  }, [queue?.companies, normalizedSearch]);

  const filteredLogs = useMemo(() => {
    const logs = data?.auditLogs ?? [];
    if (auditFilter === 'ALL') return logs;
    return logs.filter((l) => {
      const hay = `${l.action} ${l.entity}`.toUpperCase();
      if (auditFilter === 'KYC')
        return hay.includes('KYC') || hay.includes('DOC') || hay.includes('SARATHI') || hay.includes('DRIVER');
      if (auditFilter === 'VEHICLE')
        return hay.includes('VEHICLE') || hay.includes('VAHAN') || hay.includes('CHASSIS') || hay.includes('FLEET') || hay.includes('PERMIT');
      if (auditFilter === 'ESCROW')
        return hay.includes('ESCROW') || hay.includes('RELEASE') || hay.includes('ADVANCE');
      if (auditFilter === 'DISPUTE') return hay.includes('DISPUTE');
      return true;
    });
  }, [data?.auditLogs, auditFilter]);

  const paginatedLogs = useMemo(() => {
    const start = (auditPage - 1) * auditPageSize;
    return filteredLogs.slice(start, start + auditPageSize);
  }, [filteredLogs, auditPage, auditPageSize]);

  const handleVerifyParivahanAdmin = async () => {
    if (!regNo.trim() || !chassisNo.trim()) {
      const msg = 'Enter both Registration Number and Chassis Number before verifying via Parivahan API.';
      setParivahanError(msg);
      pushToast(msg, 'error');
      return;
    }
    setVerifyingParivahan(true);
    setParivahanError(null);
    try {
      const selectedPartner = transporterPartners.find((p) => p.id === ownerCompanyId);
      const res = await api<ParivahanVehicleVerifyResult>('/parivahan/verify-vehicle', {
        method: 'POST',
        body: JSON.stringify({
          regNo,
          chassisNo,
          ownerName:
            ownerContactName.trim() ||
            ownerCompanyName.trim() ||
            selectedPartner?.name ||
            undefined,
        }),
      });
      setParivahanResult(res);
      setRegNo(res.regNo);
      setChassisNo(res.chassisNo);
      if (res.verified && res.chassisMatched) {
        pushToast(res.message, 'success');
      } else {
        setParivahanError(res.message);
        pushToast(res.message, 'error');
      }
    } catch (err) {
      const msg = (err as Error).message;
      setParivahanResult(null);
      setParivahanError(msg);
      pushToast(msg, 'error');
    } finally {
      setVerifyingParivahan(false);
    }
  };

  const handleAddTruckOnBehalf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regNo.trim() || !chassisNo.trim()) {
      pushToast('Registration Number and Chassis Number are required for Parivahan verification.', 'error');
      return;
    }
    const cap = Number(capacityMt);
    if (!Number.isFinite(cap) || cap < 1 || cap > 100) {
      pushToast('Enter a valid truck capacity between 1 and 100 MT.', 'error');
      return;
    }
    if (ownerCompanyId === '__NEW__' && (!ownerContactName.trim() || !ownerPhone.trim())) {
      pushToast('Truck Owner Name and 10-digit Mobile are required for a new owner.', 'error');
      return;
    }
    const initialDocuments = Object.values(adminStagedDocs)
      .filter((d): d is StagedVehicleDocument => Boolean(d))
      .map((d) => ({
        type: d.type,
        title: d.title,
        fileName: d.fileName,
        mimeType: d.mimeType,
        previewDataUrl: d.previewDataUrl,
        expiresAt: d.expiresAt,
      }));
    setTruckSubmitting(true);
    try {
      const created = await api<Vehicle>('/vehicles', {
        method: 'POST',
        body: JSON.stringify({
          regNo,
          chassisNo,
          category: vehCategory,
          capacityMt: cap,
          ownerCompanyId,
          ownerCompanyName: ownerCompanyName.trim() || ownerContactName.trim(),
          ownerContactName: ownerContactName.trim() || undefined,
          ownerPhone: ownerPhone.trim() || undefined,
          driverName: driverName.trim() || undefined,
          driverPhone: driverPhone.trim() || undefined,
          availableCity: vehCity,
          currentLocationLabel: vehLocationLabel.trim() || `${vehCity} Freight Terminal`,
          approveNow: approveVehNow,
          listAvailable: approveVehNow && listVehAvailable,
          verifyWithParivahan: true,
          initialDocuments: initialDocuments.length > 0 ? initialDocuments : undefined,
        }),
      });
      pushToast(
        `Added truck ${created.regNo} on behalf of ${created.ownerName}${
          created.kyc === 'APPROVED' ? ' (Approved)' : ' (Queued for approval)'
        }${initialDocuments.length > 0 ? ` · ${initialDocuments.length} file(s) attached` : ''}.`,
        'success'
      );
      setTruckModalOpen(false);
      setRegNo('');
      setChassisNo('');
      setParivahanResult(null);
      setParivahanError(null);
      setAdminStagedDocs({});
      setOwnerCompanyName('');
      setOwnerContactName('');
      setOwnerPhone('');
      setDriverName('');
      setDriverPhone('');
      setVehLocationLabel('');
      void loadOverview();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setTruckSubmitting(false);
    }
  };

  const handleAddLoadOnBehalf = async (e: React.FormEvent) => {
    e.preventDefault();
    const weight = Number(weightMt);
    const budgetPaise = Math.round(Number(budgetRupees) * 100);
    if (!Number.isFinite(weight) || weight <= 0 || !Number.isInteger(budgetPaise) || budgetPaise <= 0) {
      pushToast('Enter valid payload weight (MT) and budget (INR).', 'error');
      return;
    }
    if (loadCompanyId === '__NEW__' && !onBehalfName.trim()) {
      pushToast('Enter the transporter or partner name.', 'error');
      return;
    }
    setLoadSubmitting(true);
    try {
      const created = await api<{ code: string; consignorName: string; status: string }>('/loads', {
        method: 'POST',
        body: JSON.stringify({
          originCity,
          originAddress: originAddress.trim() || `${originCity} Industrial Hub`,
          destCity,
          destAddress: destAddress.trim() || `${destCity} Transport Nagar`,
          material,
          hsn,
          weightMt: weight,
          vehicleType: loadVehicleType,
          budgetPaise,
          loadingAt: loadingDate ? new Date(`${loadingDate}T09:00:00`).toISOString() : undefined,
          publishNow,
          onBehalfOfCompanyId: loadCompanyId,
          onBehalfOfName: onBehalfName.trim() || undefined,
          onBehalfOfPhone: onBehalfPhone.trim() || undefined,
          onBehalfOfRole: onBehalfRole,
        }),
      });
      pushToast(
        `Load ${created.code} posted on behalf of ${created.consignorName} (${created.status}).`,
        'success'
      );
      setLoadModalOpen(false);
      setOriginAddress('');
      setDestAddress('');
      setOnBehalfName('');
      setOnBehalfPhone('');
      void loadOverview();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoadSubmitting(false);
    }
  };

  const handleApproveVehicle = async (vehId: string, approve: boolean) => {
    setApprovalBusyId(vehId);
    try {
      await api(`/admin/vehicles/${vehId}/${approve ? 'approve' : 'reject'}`, {
        method: 'POST',
        body: JSON.stringify(
          approve ? {} : { reason: 'Rejected during Admin Governance review; re-upload RC & chassis.' }
        ),
      });
      pushToast(approve ? 'Vehicle KYC approved & Vahan synced.' : 'Vehicle rejected.', approve ? 'success' : 'info');
      void loadOverview();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setApprovalBusyId(null);
    }
  };

  const handleApproveDoc = async (docId: string, approve: boolean) => {
    setApprovalBusyId(docId);
    try {
      await api(`/admin/documents/${docId}/${approve ? 'approve' : 'reject'}`, {
        method: 'POST',
        body: JSON.stringify(
          approve
            ? { note: 'Approved from Admin Command Desk.' }
            : { reason: 'Document illegible or expired; please re-upload.' }
        ),
      });
      pushToast(approve ? 'Document approved.' : 'Document rejected.', approve ? 'success' : 'info');
      void loadOverview();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setApprovalBusyId(null);
    }
  };

  const handleReviewDriver = async (driverId: string, decision: 'VERIFIED' | 'REJECTED') => {
    setApprovalBusyId(driverId);
    try {
      await api(`/admin/drivers/${driverId}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          note:
            decision === 'VERIFIED'
              ? 'Sarathi DL verified from Admin Command Desk.'
              : 'Sarathi DL mismatch or expired.',
        }),
      });
      pushToast(
        decision === 'VERIFIED' ? 'Driver DL verified.' : 'Driver DL rejected.',
        decision === 'VERIFIED' ? 'success' : 'info'
      );
      void loadOverview();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setApprovalBusyId(null);
    }
  };

  const handleCompanyKyc = async (companyId: string, decision: 'APPROVED' | 'REJECTED') => {
    setApprovalBusyId(companyId);
    try {
      await api(`/admin/companies/${companyId}/kyc`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      pushToast(`Company KYC ${decision.toLowerCase()}.`, decision === 'APPROVED' ? 'success' : 'info');
      void loadOverview();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setApprovalBusyId(null);
    }
  };

  const handleAcknowledgeInquiry = async (inquiryId: string) => {
    setApprovalBusyId(inquiryId);
    try {
      await api(`/admin/support-inquiries/${inquiryId}/acknowledge`, { method: 'POST' });
      pushToast('Support inquiry acknowledged & logged.', 'success');
      void loadOverview();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setApprovalBusyId(null);
    }
  };

  return (
    <DashboardShell
      title="Admin Command & Governance Desk"
      subtitle="Add trucks for owners, add loads on behalf of transporters, and oversee all KYC, permit & dispute approvals."
      actions={
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setOtpModalOpen(true)}
            className={`inline-flex items-center gap-1.5 px-3 h-10 rounded-lg border text-xs font-semibold cursor-pointer whitespace-nowrap ${
              user?.otpVerifiedAt
                ? 'bg-[#e6f4ec] border-[#a7dec0] text-[#145c38]'
                : 'bg-[#fff3e6] border-[#ffb77d] text-[#8a4500]'
            }`}
          >
            {user?.otpVerifiedAt ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Admin OTP Verified</span>
              </>
            ) : (
              <>
                <KeyRound className="w-3.5 h-3.5" />
                <span>Verify Admin OTP</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTruckModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 h-10 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap"
          >
            <Truck className="w-4 h-4 text-[#ffb77d]" />
            <span>+ Add Truck (For Owner)</span>
          </button>
          <button
            type="button"
            onClick={() => setLoadModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 h-10 rounded-lg bg-[#da7912] hover:bg-[#c36b0e] text-white text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap"
          >
            <PackagePlus className="w-4 h-4" />
            <span>+ Add Load (For Transporter)</span>
          </button>
        </div>
      }
    >
      {loading ? (
        <div className="mb-6">
          <KpiStripSkeleton count={4} />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
            <StatCard
              label="KYC & Permit Queue"
              value={data?.kpis.kycQueue ?? '—'}
              subtext={`${data?.kpis.expiringPermits ?? 0} permits < 30 days`}
              tone={(data?.kpis.kycQueue ?? 0) > 0 ? 'amber' : 'default'}
              actionLabel="Review Queue"
              onClick={() => navigate('/admin/kyc')}
            />
            <StatCard
              label="Disputes Open"
              value={data?.kpis.disputesOpen ?? '—'}
              subtext="Escrow release paused"
              tone={(data?.kpis.disputesOpen ?? 0) > 0 ? 'red' : 'default'}
              actionLabel="Arbitrate"
              onClick={() => navigate('/admin/disputes')}
            />
            <StatCard
              label="Escrow Deposits"
              value={data ? formatINR(data.kpis.escrowHeldPaise) : '—'}
              subtext={data ? `${formatINR(data.kpis.releasedPaise)} released` : ''}
              actionLabel="View Ledger"
              onClick={() => navigate('/admin/escrow')}
            />
            <StatCard
              label="Approved Fleet"
              value={data?.kpis.fleetApprovedTotal ?? '—'}
              subtext="Vahan & chassis cleared"
              tone="green"
              actionLabel="Manage Fleet"
              onClick={() => navigate('/admin/fleet')}
            />
          </div>

          <div className="mb-6">
            <DocumentExpiryAlertsBanner refreshKey={data?.kpis.kycQueue} />
          </div>

          {data?.operations && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
              <div className="bg-white border border-[#e0e3e6] rounded-lg px-4 py-3 flex items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                    Active Marketplace Loads
                  </div>
                  <div className="text-lg font-display font-bold text-[#001633] tabular-nums">
                    {data.operations.activeLoadsCount}
                  </div>
                </div>
                <Package className="w-5 h-5 text-[#da7912] shrink-0" />
              </div>
              <div className="bg-white border border-[#e0e3e6] rounded-lg px-4 py-3 flex items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                    Live / Scheduled Trips
                  </div>
                  <div className="text-lg font-display font-bold text-[#001633] tabular-nums">
                    {data.operations.liveTripsCount}
                  </div>
                </div>
                <Route className="w-5 h-5 text-[#3e608b] shrink-0" />
              </div>
              <div className="bg-white border border-[#e0e3e6] rounded-lg px-4 py-3 flex items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                    Registered Partners
                  </div>
                  <div className="text-lg font-display font-bold text-[#001633] tabular-nums">
                    {data.operations.totalPartnersCount}
                  </div>
                  <div className="text-[11px] text-[#44474e]">
                    {data.operations.consignorsCount} Consignors · {data.operations.transportersCount} Fleets
                  </div>
                </div>
                <Building2 className="w-5 h-5 text-[#218653] shrink-0" />
              </div>
              <div className="bg-white border border-[#e0e3e6] rounded-lg px-4 py-3 flex items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                    Open Support Inquiries
                  </div>
                  <div className="text-lg font-display font-bold text-[#001633] tabular-nums">
                    {data.operations.supportInquiriesCount}
                  </div>
                </div>
                <MessageSquare className="w-5 h-5 text-[#3e608b] shrink-0" />
              </div>
            </div>
          )}
        </>
      )}

      {/* Unified Pending Approvals Center */}
      <section className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden mb-6">
        <div className="px-5 py-4 border-b border-[#e0e3e6] space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-[#001633] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#218653]" />
                <span>Unified Approval Center (Vehicles, Documents, Drivers &amp; Companies)</span>
              </h2>
              <p className="text-xs text-[#44474e] mt-0.5">
                Approve or reject pending fleet registrations, KYC documents, Sarathi DLs, and company accounts directly.
              </p>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-[#74777f] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={approvalSearch}
                onChange={(e) => setApprovalSearch(e.target.value)}
                placeholder="Filter reg no, owner, city..."
                className="w-full h-9 pl-8 pr-3 rounded-lg border border-[#c4c6cf] bg-[#f7f9fc] text-xs text-[#191c1e] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'vehicles', label: `Vehicles (${pendingVehicles.length})` },
                { id: 'documents', label: `Documents (${pendingDocs.length})` },
                { id: 'drivers', label: `Drivers DL (${pendingDrivers.length})` },
                { id: 'companies', label: `Companies (${pendingCompanies.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setApprovalTab(tab.id)}
                className={`px-3 h-8 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  approvalTab === tab.id
                    ? 'bg-[#001633] text-white'
                    : 'bg-[#f2f4f7] text-[#44474e] hover:text-[#001633]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-[#e0e3e6]">
          {approvalTab === 'vehicles' &&
            (pendingVehicles.length === 0 ? (
              <div className="p-6 text-center text-sm text-[#44474e]">
                All registered trucks are KYC approved.
              </div>
            ) : (
              pendingVehicles.slice(0, 8).map((v) => (
                <div
                  key={v.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#f7f9fc]"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-[#001633]">{v.regNo}</span>
                      <StatusBadge status={v.kyc} />
                      <span className="text-xs text-[#44474e]">
                        {v.category} · {v.capacityMt} MT
                      </span>
                    </div>
                    <div className="text-xs text-[#44474e]">
                      Owner: <strong className="text-[#001633]">{v.ownerName}</strong>
                      {v.ownerPhone ? ` (${v.ownerPhone})` : ''} · Hub: {v.availableCity || 'Mumbai'} · Permit until{' '}
                      {formatDateIN(v.permitUntil)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Link
                      to={`/admin/vehicles/${v.id}`}
                      className="px-3 h-9 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] inline-flex items-center"
                    >
                      Audit
                    </Link>
                    <button
                      type="button"
                      disabled={approvalBusyId === v.id}
                      onClick={() => void handleApproveVehicle(v.id, true)}
                      className="inline-flex items-center gap-1 px-3 h-9 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      disabled={approvalBusyId === v.id}
                      onClick={() => void handleApproveVehicle(v.id, false)}
                      className="inline-flex items-center gap-1 px-3 h-9 rounded-lg border border-[#f2b8b5] text-[#ba1a1a] hover:bg-[#ffdad6]/40 text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              ))
            ))}

          {approvalTab === 'documents' &&
            (pendingDocs.length === 0 ? (
              <div className="p-6 text-center text-sm text-[#44474e]">
                No pending compliance documents in queue.
              </div>
            ) : (
              pendingDocs.slice(0, 8).map((d) => (
                <div
                  key={d.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#f7f9fc]"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <FileText className="w-4 h-4 text-[#3e608b]" />
                      <span className="text-sm font-bold text-[#001633]">{d.title}</span>
                      <StatusBadge status={d.status} />
                      <span className="font-mono text-[11px] text-[#74777f]">{d.type}</span>
                    </div>
                    <div className="text-xs text-[#44474e]">
                      {d.vehicle ? `Vehicle ${d.vehicle.regNo} · ` : ''}
                      {d.driver ? `Driver ${d.driver.name} · ` : ''}
                      {d.company ? `${d.company.name} · ` : ''}
                      Uploaded {formatDateTimeIN(d.uploadedAt)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={approvalBusyId === d.id}
                      onClick={() => void handleApproveDoc(d.id, true)}
                      className="inline-flex items-center gap-1 px-3 h-9 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      disabled={approvalBusyId === d.id}
                      onClick={() => void handleApproveDoc(d.id, false)}
                      className="inline-flex items-center gap-1 px-3 h-9 rounded-lg border border-[#f2b8b5] text-[#ba1a1a] hover:bg-[#ffdad6]/40 text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              ))
            ))}

          {approvalTab === 'drivers' &&
            (pendingDrivers.length === 0 ? (
              <div className="p-6 text-center text-sm text-[#44474e]">
                All driver Sarathi DLs are verified.
              </div>
            ) : (
              pendingDrivers.slice(0, 8).map((drv) => (
                <div
                  key={drv.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#f7f9fc]"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <IdCard className="w-4 h-4 text-[#3e608b]" />
                      <span className="text-sm font-bold text-[#001633]">{drv.name}</span>
                      <StatusBadge status={drv.status} />
                      <span className="font-mono text-xs text-[#44474e]">{drv.dlNumberMasked}</span>
                      <RatingStars
                        label="Driver"
                        rating={drv.rating}
                        reviewCount={drv.reviewCount}
                        size="xs"
                      />
                    </div>
                    <div className="text-xs text-[#44474e]">
                      {drv.companyName} · Classes: {drv.authorizedClasses.join(', ')} · Valid until{' '}
                      {formatDateIN(drv.dlValidUntil)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={approvalBusyId === drv.id}
                      onClick={() => void handleReviewDriver(drv.id, 'VERIFIED')}
                      className="inline-flex items-center gap-1 px-3 h-9 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Verify DL</span>
                    </button>
                    <button
                      type="button"
                      disabled={approvalBusyId === drv.id}
                      onClick={() => void handleReviewDriver(drv.id, 'REJECTED')}
                      className="inline-flex items-center gap-1 px-3 h-9 rounded-lg border border-[#f2b8b5] text-[#ba1a1a] hover:bg-[#ffdad6]/40 text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              ))
            ))}

          {approvalTab === 'companies' &&
            (pendingCompanies.length === 0 ? (
              <div className="p-6 text-center text-sm text-[#44474e]">
                All partner companies have approved KYC.
              </div>
            ) : (
              pendingCompanies.slice(0, 8).map((c) => (
                <div
                  key={c.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#f7f9fc]"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Building2 className="w-4 h-4 text-[#001633]" />
                      <span className="text-sm font-bold text-[#001633]">{c.name}</span>
                      <StatusBadge status={c.kyc} />
                    </div>
                    <div className="text-xs text-[#44474e]">
                      City: {c.city} {c.gstin ? `· GSTIN: ${c.gstin}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={approvalBusyId === c.id}
                      onClick={() => void handleCompanyKyc(c.id, 'APPROVED')}
                      className="inline-flex items-center gap-1 px-3 h-9 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve KYC</span>
                    </button>
                    <button
                      type="button"
                      disabled={approvalBusyId === c.id}
                      onClick={() => void handleCompanyKyc(c.id, 'REJECTED')}
                      className="inline-flex items-center gap-1 px-3 h-9 rounded-lg border border-[#f2b8b5] text-[#ba1a1a] hover:bg-[#ffdad6]/40 text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              ))
            ))}
        </div>
      </section>

      {/* Platform-Wide Trip Analytics */}
      {data && (
        <div className="mb-6">
          <TripAnalyticsPanel
            title="Platform Trip Telemetry & Freight Analytics"
            subtitle="Aggregated corridor freight throughput, average ₹/km unit pricing, SLA adherence & dispute incidence."
            refreshSignal={data.operations?.liveTripsCount ?? 0}
          />
        </div>
      )}

      {/* Live Marketplace & Support Monitor */}
      {data && (
        <section className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden mb-6">
          <div className="px-5 py-4 border-b border-[#e0e3e6] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-[#001633]">
                Live Marketplace &amp; Operations Monitor
              </h2>
              <p className="text-xs text-[#44474e] mt-0.5">
                Track recently posted loads, active trip checkpoints, and incoming support inquiries.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'loads', label: `Recent Loads (${data.recentLoads?.length ?? 0})` },
                  { id: 'trips', label: `Active Trips (${data.recentTrips?.length ?? 0})` },
                  {
                    id: 'inquiries',
                    label: `Support Inquiries (${data.supportInquiries?.length ?? 0})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMonitorTab(tab.id)}
                  className={`px-3 h-8 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                    monitorTab === tab.id
                      ? 'bg-[#001633] text-white'
                      : 'bg-[#f2f4f7] text-[#44474e] hover:text-[#001633]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-[#e0e3e6]">
            {monitorTab === 'loads' &&
              ((data.recentLoads ?? []).length === 0 ? (
                <div className="p-6 text-center text-sm text-[#44474e]">No loads posted yet.</div>
              ) : (
                (data.recentLoads ?? []).slice(0, 6).map((l) => (
                  <div
                    key={l.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#f7f9fc]"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#3e608b]">{l.code}</span>
                        <StatusBadge status={l.status} />
                        <span className="text-sm font-bold text-[#001633]">
                          {l.originCity} → {l.destCity}
                        </span>
                      </div>
                      <div className="text-xs text-[#44474e]">
                        {l.consignorName} · {l.material} ({l.weightMt} MT) · {l.vehicleType} ·{' '}
                        <strong className="text-[#001633]">{formatINR(l.budgetPaise)}</strong> ·{' '}
                        {l.bidCount} bid(s)
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] text-[#74777f] tabular-nums">
                        {formatDateIN(l.createdAt)}
                      </span>
                    </div>
                  </div>
                ))
              ))}

            {monitorTab === 'trips' &&
              ((data.recentTrips ?? []).length === 0 ? (
                <div className="p-6 text-center text-sm text-[#44474e]">No active trips yet.</div>
              ) : (
                (data.recentTrips ?? []).slice(0, 6).map((t) => (
                  <div
                    key={t.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#f7f9fc]"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#3e608b]">
                          {t.bookingCode}
                        </span>
                        <StatusBadge status={t.loadStatus} />
                        <span className="text-sm font-bold text-[#001633]">{t.route}</span>
                      </div>
                      <div className="text-xs text-[#44474e]">
                        Vehicle <span className="font-mono font-semibold">{t.vehicleRegNo}</span> ·
                        Driver: {t.driverName} · Advance:{' '}
                        <strong className={t.advancePaid ? 'text-[#218653]' : 'text-[#b55f06]'}>
                          {t.advancePaid ? 'Paid' : 'Pending'}
                        </strong>{' '}
                        · POD: {t.hasPod ? 'Uploaded' : 'Awaiting'}
                      </div>
                    </div>
                    <Link
                      to={`/trips/${t.id}`}
                      className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] shrink-0"
                    >
                      <span>Track Trip</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                ))
              ))}

            {monitorTab === 'inquiries' &&
              ((data.supportInquiries ?? []).length === 0 ? (
                <div className="p-6 text-center text-sm text-[#44474e]">
                  No support inquiries received yet.
                </div>
              ) : (
                (data.supportInquiries ?? []).map((inq) => (
                  <div
                    key={inq.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#f7f9fc]"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-[#001633]">{inq.name}</span>
                        <span className="px-2 py-0.5 rounded bg-[#f2f4f7] text-[11px] font-semibold text-[#3e608b]">
                          {inq.topic}
                        </span>
                        {inq.acknowledgedAt ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#e6f4ec] text-[#218653] text-[11px] font-semibold">
                            <CheckCircle2 className="w-3 h-3" />
                            Reviewed
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-[#fff3e6] text-[#b55f06] text-[11px] font-semibold">
                            New Inquiry
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#44474e]">
                        {inq.roleInterest} · Contact: <span className="font-mono">{inq.contact}</span>
                      </div>
                      <div className="text-xs text-[#191c1e]">{inq.message}</div>
                    </div>
                    {!inq.acknowledgedAt && (
                      <button
                        type="button"
                        disabled={approvalBusyId === inq.id}
                        onClick={() => void handleAcknowledgeInquiry(inq.id)}
                        className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold shrink-0 cursor-pointer disabled:opacity-60"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#a7dec0]" />
                        <span>Acknowledge</span>
                      </button>
                    )}
                  </div>
                ))
              ))}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Governance Activity Feed Table + Mobile Cards */}
        <div className="lg:col-span-7 bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-[#001633]">
                Governance Audit Trail
              </h2>
              <span className="text-xs text-[#74777f]">Immutable compliance & ledger events</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {(['ALL', 'KYC', 'VEHICLE', 'ESCROW', 'DISPUTE'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setAuditFilter(cat);
                      setAuditPage(1);
                    }}
                    className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                      auditFilter === cat
                        ? 'bg-[#001633] text-white'
                        : 'bg-[#f2f4f7] text-[#44474e] hover:text-[#001633]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={filteredLogs.length === 0}
                onClick={() => {
                  exportToCsv(
                    'golden-wheels-governance-audit',
                    ['Log ID', 'Action', 'Actor', 'Entity', 'Entity ID', 'Timestamp'],
                    filteredLogs.map((l) => [
                      l.id,
                      l.action,
                      l.actorName,
                      l.entity,
                      l.entityId,
                      l.createdAt,
                    ])
                  );
                  pushToast(`Exported ${filteredLogs.length} audit log(s) to CSV.`, 'success');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export to CSV</span>
              </button>
            </div>
          </div>

          {loading ? (
            <TableSkeleton columns={3} rows={6} />
          ) : filteredLogs.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#44474e]">
              No audit records match the selected category.
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#f2f4f7] border-b border-[#e0e3e6] text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                      <th className="py-2.5 px-4">Governance Action</th>
                      <th className="py-2.5 px-3">Actor & Record</th>
                      <th className="py-2.5 px-4 text-right">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e0e3e6] text-sm">
                    {paginatedLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[#f7f9fc]">
                        <td className="py-3 px-4 font-semibold text-[#001633]">
                          {log.action.replace(/_/g, ' ')}
                        </td>
                        <td className="py-3 px-3 text-xs text-[#44474e]">
                          {log.actorName} · <span className="font-mono">{log.entity} ({log.entityId})</span>
                        </td>
                        <td className="py-3 px-4 text-right text-xs text-[#74777f] tabular-nums whitespace-nowrap">
                          {formatDateTimeIN(log.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Responsive Cards */}
              <div className="md:hidden divide-y divide-[#e0e3e6]">
                {paginatedLogs.map((log) => (
                  <div key={log.id} className="p-4 space-y-1.5">
                    <div className="font-semibold text-sm text-[#001633]">
                      {log.action.replace(/_/g, ' ')}
                    </div>
                    <div className="text-xs text-[#44474e]">
                      {log.actorName} · <span className="font-mono">{log.entity} ({log.entityId})</span>
                    </div>
                    <div className="text-[11px] text-[#74777f] tabular-nums">
                      {formatDateTimeIN(log.createdAt)}
                    </div>
                  </div>
                ))}
              </div>

              <PaginationBar
                totalItems={filteredLogs.length}
                page={auditPage}
                pageSize={auditPageSize}
                onPageChange={setAuditPage}
                onPageSizeChange={(next) => {
                  setAuditPageSize(next);
                  setAuditPage(1);
                }}
                pageSizeOptions={[10, 20, 50]}
                itemLabel="audit logs"
              />
            </>
          )}
        </div>

        {/* Right Column: Quick Workflows, Notifications Panel, Batch Progress */}
        <aside className="lg:col-span-5 space-y-4">
          <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-3">
            <h2 className="font-display text-base font-bold text-[#001633]">
              Priority Governance Workflows
            </h2>
            <div className="space-y-2">
              {[
                { label: 'KYC & Permit Adjudication Hub', to: '/admin/kyc' },
                { label: 'Admin Document Management (Driver & Vehicle KYC)', to: '/admin/documents' },
                { label: 'Vehicle Audit (TN 09 CB 4510 · Re-rub)', to: '/admin/vehicles/veh-4' },
                { label: 'Bulk Fleet Approval (Batch #GW-BATCH-2026-11)', to: '/admin/fleet' },
                { label: 'Dispute Resolution Desk', to: '/admin/disputes' },
                { label: 'Escrow Ledger & Bid Audit', to: '/admin/escrow' },
                { label: 'Convoy Archive Export (ZIP)', to: '/admin/archive' },
              ].map((link) => (
                <Link
                  key={link.to}
                  to={link.to}
                  className="flex items-center justify-between p-3 rounded border border-[#e0e3e6] hover:border-[#001633] hover:bg-[#f7f9fc] text-sm font-medium text-[#001633]"
                >
                  <span>{link.label}</span>
                  <ArrowRight className="w-4 h-4 text-[#3e608b]" />
                </Link>
              ))}
            </div>
          </div>

          <NotificationsPanel
            variant="card"
            title="Governance Notifications"
            defaultPageSize={5}
          />

          {loading ? (
            <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-2.5">
              <SkeletonBlock className="h-3.5 w-32" />
              <SkeletonBlock className="h-4 w-56" />
              <SkeletonBlock className="h-3 w-40" />
              <SkeletonBlock className="h-2 w-full rounded-full" />
            </div>
          ) : (
            data?.batches.map((b) => (
              <div key={b.id} className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-[#3e608b]">{b.code}</span>
                  {b.finalizedAt && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#218653]">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Finalized
                    </span>
                  )}
                </div>
                <div className="font-semibold text-sm text-[#001633]">{b.title}</div>
                <div className="text-xs text-[#44474e] tabular-nums">
                  {b.approvedCount} of {b.totalCount} vehicles approved
                </div>
                <div className="w-full h-2 rounded-full bg-[#eceef1] overflow-hidden">
                  <div
                    className="h-full bg-[#218653] transition-all"
                    style={{ width: `${Math.round((b.approvedCount / Math.max(1, b.totalCount)) * 100)}%` }}
                  />
                </div>
              </div>
            ))
          )}
        </aside>
      </div>

      {/* Modal: Add Truck on Behalf of Truck Owner */}
      <BottomSheetModal
        open={truckModalOpen}
        onClose={() => setTruckModalOpen(false)}
        title="Add Truck on Behalf of Truck Owner"
        maxWidthClass="sm:max-w-lg"
      >
        <form onSubmit={handleAddTruckOnBehalf} className="space-y-4">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
              Truck Owner / Fleet Account
            </label>
            <select
              value={ownerCompanyId}
              onChange={(e) => setOwnerCompanyId(e.target.value)}
              className="w-full h-11 px-3 rounded border border-[#c4c6cf] bg-white text-sm"
            >
              {transporterPartners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.phone || p.city}) · {p.vehicleCount} trucks
                </option>
              ))}
              <option value="__NEW__">+ New Truck Owner (Create Account)</option>
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6]">
            {ownerCompanyId === '__NEW__' && (
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Fleet / Company Name
                </label>
                <input
                  type="text"
                  value={ownerCompanyName}
                  onChange={(e) => setOwnerCompanyName(e.target.value)}
                  placeholder="e.g. Sharma Roadlines"
                  className="w-full h-10 px-3 rounded border border-[#c4c6cf] bg-white text-sm"
                />
              </div>
            )}
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Truck Owner Name {ownerCompanyId === '__NEW__' ? '*' : '(Optional)'}
              </label>
              <input
                type="text"
                required={ownerCompanyId === '__NEW__'}
                value={ownerContactName}
                onChange={(e) => setOwnerContactName(e.target.value)}
                placeholder="e.g. Ramesh Sharma"
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] bg-white text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Owner Mobile (+91) {ownerCompanyId === '__NEW__' ? '*' : '(Optional)'}
              </label>
              <input
                type="tel"
                required={ownerCompanyId === '__NEW__'}
                value={ownerPhone}
                onChange={(e) => setOwnerPhone(e.target.value)}
                placeholder="9821144556"
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] bg-white text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Registration Number *
              </label>
              <input
                type="text"
                required
                value={regNo}
                onChange={(e) => {
                  setRegNo(e.target.value);
                  setParivahanResult(null);
                  setParivahanError(null);
                }}
                placeholder="MH 12 AB 4321"
                className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm font-mono uppercase"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Chassis Number *
              </label>
              <input
                type="text"
                required
                minLength={10}
                maxLength={17}
                value={chassisNo}
                onChange={(e) => {
                  setChassisNo(e.target.value);
                  setParivahanResult(null);
                  setParivahanError(null);
                }}
                placeholder="MAT448204P1G12345"
                className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm font-mono uppercase"
              />
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="text-[11px] text-[#44474e]">
                <span className="font-bold uppercase tracking-[0.08em] text-[#001633]">
                  Parivahan Vahan 4.0 RC & Chassis Verification
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleVerifyParivahanAdmin()}
                disabled={verifyingParivahan || !regNo.trim() || !chassisNo.trim()}
                className="inline-flex items-center justify-center gap-1.5 px-3 h-9 rounded-lg bg-[#001633] hover:bg-[#102b4e] disabled:bg-[#c4c6cf] text-white text-xs font-semibold cursor-pointer shrink-0 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${verifyingParivahan ? 'animate-spin' : ''}`} />
                <span>
                  {verifyingParivahan ? 'Verifying...' : 'Verify via Parivahan API'}
                </span>
              </button>
            </div>
            {parivahanError && (
              <div className="p-2 rounded bg-[#ffdad6]/55 border border-[#ba1a1a] text-xs text-[#ba1a1a] flex items-start gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{parivahanError}</span>
              </div>
            )}
            {parivahanResult && parivahanResult.verified && (
              <div className="p-2.5 rounded bg-[#e6f4ec]/70 border border-[#a7dec0] text-[11px] text-[#191c1e] space-y-1">
                <div className="flex items-center justify-between gap-2 font-bold text-[#218653]">
                  <span>✓ RC & Chassis Verified ({parivahanResult.rtoOffice})</span>
                  <span className="font-mono text-[#001633]">{parivahanResult.parivahanRef}</span>
                </div>
                <div>
                  Chassis <span className="font-mono font-semibold">{parivahanResult.chassisMasked}</span> ·{' '}
                  {parivahanResult.makerModel}
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <VehicleCategorySelect
                id="admin-veh-category"
                label="Vehicle Category"
                value={vehCategory}
                onChange={(nextCat) => {
                  setVehCategory(nextCat);
                  const defMt = getDefaultPassingMt(nextCat);
                  if (defMt !== null) setCapacityMt(String(defMt));
                }}
                allowCustom
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Passing (MT)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                step="any"
                value={capacityMt}
                onChange={(e) => setCapacityMt(e.target.value)}
                className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Driver Name (Optional)
              </label>
              <input
                type="text"
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
                placeholder="e.g. Suresh Yadav"
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Driver Mobile (+91)
              </label>
              <input
                type="tel"
                value={driverPhone}
                onChange={(e) => setDriverPhone(e.target.value)}
                placeholder="9811122334"
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm font-mono"
              />
            </div>
            <CitySelect
              id="admin-veh-city"
              label="Current Hub City"
              value={vehCity}
              onChange={setVehCity}
              allowCustom
              compact
            />
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Yard / Landmark
              </label>
              <input
                type="text"
                value={vehLocationLabel}
                onChange={(e) => setVehLocationLabel(e.target.value)}
                placeholder="e.g. Kalamboli Yard"
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm"
              />
            </div>
          </div>

          <VehicleDocumentsIntake value={adminStagedDocs} onChange={setAdminStagedDocs} />

          <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2 text-xs text-[#191c1e]">
            <label className="flex items-center gap-2 cursor-pointer font-medium">
              <input
                type="checkbox"
                checked={approveVehNow}
                onChange={(e) => setApproveVehNow(e.target.checked)}
              />
              <span>Approve Vehicle KYC &amp; Vahan RC immediately (otherwise enters Approval Queue)</span>
            </label>
            {approveVehNow && (
              <label className="flex items-center gap-2 cursor-pointer pl-5 text-[#44474e]">
                <input
                  type="checkbox"
                  checked={listVehAvailable}
                  onChange={(e) => setListVehAvailable(e.target.checked)}
                />
                <span>List truck as Available in Find Trucks directory</span>
              </label>
            )}
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setTruckModalOpen(false)}
              className="px-4 h-10 rounded-lg border border-[#c4c6cf] text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={truckSubmitting}
              className="px-5 h-10 rounded-lg bg-[#001633] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {truckSubmitting ? 'Saving...' : 'Add Truck for Owner'}
            </button>
          </div>
        </form>
      </BottomSheetModal>

      {/* Modal: Add Load on Behalf of Transporter / Consignor */}
      <BottomSheetModal
        open={loadModalOpen}
        onClose={() => setLoadModalOpen(false)}
        title="Add Load on Behalf of Transporter / Partner"
        maxWidthClass="sm:max-w-lg"
      >
        <form onSubmit={handleAddLoadOnBehalf} className="space-y-4">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
              On Behalf Of (Transporter or Consignor)
            </label>
            <select
              value={loadCompanyId}
              onChange={(e) => setLoadCompanyId(e.target.value)}
              className="w-full h-11 px-3 rounded border border-[#c4c6cf] bg-white text-sm"
            >
              {partners.map((p) => (
                <option key={p.id} value={p.id}>
                  [{p.role}] {p.name} ({p.city})
                </option>
              ))}
              <option value="__NEW__">+ New Transporter / Partner</option>
            </select>
          </div>

          {loadCompanyId === '__NEW__' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6]">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Partner / Transporter Name *
                </label>
                <input
                  type="text"
                  required
                  value={onBehalfName}
                  onChange={(e) => setOnBehalfName(e.target.value)}
                  placeholder="e.g. Jai Hind Roadlines"
                  className="w-full h-10 px-3 rounded border border-[#c4c6cf] bg-white text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Account Type
                </label>
                <select
                  value={onBehalfRole}
                  onChange={(e) => setOnBehalfRole(e.target.value as 'TRANSPORTER' | 'CONSIGNOR')}
                  className="w-full h-10 px-2 rounded border border-[#c4c6cf] bg-white text-xs"
                >
                  <option value="TRANSPORTER">Transporter</option>
                  <option value="CONSIGNOR">Consignor</option>
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Partner Mobile (+91) (Optional)
                </label>
                <input
                  type="tel"
                  value={onBehalfPhone}
                  onChange={(e) => setOnBehalfPhone(e.target.value)}
                  placeholder="9821144556"
                  className="w-full h-10 px-3 rounded border border-[#c4c6cf] bg-white text-sm font-mono"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <CitySelect
              id="admin-load-origin"
              label="Origin City"
              value={originCity}
              onChange={setOriginCity}
              allowCustom
              compact
            />
            <CitySelect
              id="admin-load-dest"
              label="Destination City"
              value={destCity}
              onChange={setDestCity}
              allowCustom
              compact
            />
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Origin Pickup Address
              </label>
              <input
                type="text"
                value={originAddress}
                onChange={(e) => setOriginAddress(e.target.value)}
                placeholder="e.g. Taloja MIDC Plot 12"
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Destination Delivery Address
              </label>
              <input
                type="text"
                value={destAddress}
                onChange={(e) => setDestAddress(e.target.value)}
                placeholder="e.g. Chakan Industrial Area"
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Cargo Material *
              </label>
              <input
                type="text"
                required
                value={material}
                onChange={(e) => setMaterial(e.target.value)}
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                HSN Code
              </label>
              <input
                type="text"
                value={hsn}
                onChange={(e) => setHsn(e.target.value)}
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <VehicleCategorySelect
                id="admin-load-veh-type"
                label="Required Truck Type"
                value={loadVehicleType}
                onChange={setLoadVehicleType}
                allowCustom
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Weight (MT) *
              </label>
              <input
                type="number"
                required
                min={1}
                max={100}
                step="any"
                value={weightMt}
                onChange={(e) => setWeightMt(e.target.value)}
                className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Target Freight Budget (INR) *
              </label>
              <input
                type="number"
                required
                min={500}
                value={budgetRupees}
                onChange={(e) => setBudgetRupees(e.target.value)}
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Loading Date
              </label>
              <input
                type="date"
                value={loadingDate}
                onChange={(e) => setLoadingDate(e.target.value)}
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] text-xs font-medium text-[#191c1e] cursor-pointer">
            <input
              type="checkbox"
              checked={publishNow}
              onChange={(e) => setPublishNow(e.target.checked)}
            />
            <span>Publish immediately to the Live Load Board (OPEN)</span>
          </label>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setLoadModalOpen(false)}
              className="px-4 h-10 rounded-lg border border-[#c4c6cf] text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loadSubmitting}
              className="px-5 h-10 rounded-lg bg-[#da7912] hover:bg-[#c36b0e] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {loadSubmitting ? 'Posting...' : 'Post Load on Behalf'}
            </button>
          </div>
        </form>
      </BottomSheetModal>

      <OtpVerificationModal
        open={otpModalOpen}
        onClose={() => setOtpModalOpen(false)}
        purpose="Admin Governance Desk & High-Privilege Operations Verification"
      />
    </DashboardShell>
  );
}
