import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  IdCard,
  Lock,
  MapPin,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { DocumentExpiryAlertsBanner } from '../components/DocumentExpiryAlertsBanner';
import { PaginationBar } from '../components/PaginationBar';
import { RegisterVehicleModal } from '../components/RegisterVehicleModal';
import { CardGridSkeleton } from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';
import { Link, useRouter } from '../lib/router';
import {
  daysUntil,
  evaluateVehicleEligibility,
  formatDateIN,
  formatINR,
  maskIdentifier,
  type Vehicle,
} from '../types';

export function FleetPage() {
  const { navigate, search: routeSearch } = useRouter();
  const { pushToast } = useToast();
  const { t } = useI18n();

  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('action') === 'add';
    } catch {
      return false;
    }
  });
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<
    'ALL' | 'APPROVED' | 'IN_REVIEW' | 'PENDING' | 'NEEDS_VAHAN' | 'LISTED' | 'ENGAGED'
  >('ALL');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);

  useEffect(() => {
    if (new URLSearchParams(routeSearch).get('action') === 'add') {
      setModalOpen(true);
    }
  }, [routeSearch]);

  const fetchVehicles = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api<Vehicle[]>('/vehicles');
      setVehicles(data);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void fetchVehicles();
    const es = new EventSource('/api/events');
    es.addEventListener('booking:updated', () => void fetchVehicles());
    es.addEventListener('load:engaged', () => void fetchVehicles());
    return () => es.close();
  }, [fetchVehicles]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vehicles.filter((v) => {
      if (filter === 'LISTED' && !v.isAvailable) return false;
      if (filter === 'ENGAGED' && !v.engagedBookingId) return false;
      if (
        filter === 'NEEDS_VAHAN' &&
        v.vahanStatus === 'MATCHED' &&
        Boolean(v.vahanConsentAt)
      ) {
        return false;
      }
      if (
        filter !== 'ALL' &&
        filter !== 'LISTED' &&
        filter !== 'ENGAGED' &&
        filter !== 'NEEDS_VAHAN' &&
        v.kyc !== filter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        v.regNo.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q) ||
        (v.driverName || '').toLowerCase().includes(q) ||
        (v.availableCity || '').toLowerCase().includes(q)
      );
    });
  }, [vehicles, filter, search]);

  const paged = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, page, pageSize]);

  const scrollToFleetResults = useCallback(() => {
    requestAnimationFrame(() => {
      document.getElementById('fleet-vehicle-results')?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    });
  }, []);

  return (
    <DashboardShell
      title="Fleet & Compliance"
      subtitle="Manage registered trucks, Vahan RC consent, availability schedules, and permit expiries."
      actions={
        <div className="flex items-center gap-2.5">
          <Link
            to="/transporter/drivers"
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f7f9fc] text-[#001633] text-sm font-semibold whitespace-nowrap"
          >
            <IdCard className="w-4 h-4 text-[#3e608b]" />
            <span>Drivers & DL</span>
          </Link>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Add Vehicle</span>
          </button>
        </div>
      }
    >
      {!loading && (
        <div className="mb-5">
          <DocumentExpiryAlertsBanner scope="VEHICLE" compact refreshKey={vehicles.length} />
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="bg-white border border-[#e0e3e6] rounded-lg p-4 mb-6 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#74777f] absolute left-3 top-3.5" aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search reg no, vehicle type, driver, or city..."
            className="w-full h-11 pl-9 pr-3 rounded border border-[#c4c6cf] text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'ALL', label: `All (${vehicles.length})` },
            { id: 'APPROVED', label: 'Approved' },
            { id: 'IN_REVIEW', label: 'In Review' },
            { id: 'PENDING', label: 'Pending' },
            {
              id: 'NEEDS_VAHAN',
              label: `Vahan Consent Needed (${
                vehicles.filter((v) => !v.vahanConsentAt || v.vahanStatus !== 'MATCHED').length
              })`,
            },
            {
              id: 'LISTED',
              label: `Listed Available (${vehicles.filter((v) => v.isAvailable).length})`,
            },
            {
              id: 'ENGAGED',
              label: `Engaged (${vehicles.filter((v) => Boolean(v.engagedBookingId)).length})`,
            },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setFilter(item.id as typeof filter);
                setPage(1);
                scrollToFleetResults();
              }}
              className={`px-3 h-9 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                filter === item.id
                  ? 'bg-[#001633] text-white'
                  : 'bg-[#f2f4f7] text-[#44474e] hover:text-[#001633]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div id="fleet-vehicle-results" className="scroll-mt-20">
      {loading ? (
        <CardGridSkeleton count={6} columns={3} />
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-[#e0e3e6] rounded-lg p-10 text-center space-y-3">
          <Truck className="w-8 h-8 text-[#74777f] mx-auto" />
          <div className="text-sm font-bold text-[#001633]">No vehicles match this filter</div>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setFilter('ALL');
              setPage(1);
            }}
            className="h-10 px-4 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#001633] cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {paged.map((v) => {
              const days = daysUntil(v.permitUntil);
              const expiringSoon = days <= 30;
              const maskedChassis = v.chassisMasked || maskIdentifier(v.chassisNo, 4, 4);
              return (
                <div
                  key={v.id}
                  onClick={() => navigate(`/transporter/vehicles/${v.id}`)}
                  className="bg-white border border-[#e0e3e6] hover:border-[#001633] rounded-lg p-5 cursor-pointer transition-colors flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Truck className="w-4 h-4 text-[#3e608b] shrink-0" />
                        <span className="font-mono text-base font-bold text-[#001633]">
                          {v.regNo}
                        </span>
                      </div>
                      <StatusBadge status={v.kyc} />
                    </div>

                    <div className="text-sm text-[#191c1e]">
                      {v.category} · <span className="tabular-nums font-semibold">{v.capacityMt} MT</span>
                    </div>

                    <div className="text-xs text-[#44474e] space-y-1">
                      <div>
                        Owner: <strong className="text-[#001633]">{v.ownerContactName || v.ownerName}</strong>
                        {v.ownerPhone && (
                          <span className="ml-1.5 font-mono text-[#3e608b]">
                            <Phone className="w-3 h-3 inline mr-0.5" />
                            {v.ownerPhone}
                          </span>
                        )}
                      </div>
                      <div>
                        Driver: <strong className="text-[#001633]">{v.driverName || 'Unassigned'}</strong>
                        {v.driverPhone && (
                          <span className="ml-1.5 font-mono text-[#3e608b]">
                            <Phone className="w-3 h-3 inline mr-0.5" />
                            {v.driverPhone}
                          </span>
                        )}
                      </div>
                      <div>
                        Chassis: <span className="font-mono">{maskedChassis}</span>
                        {v.currentLocationLabel && ` · GPS: ${v.currentLocationLabel}`}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#f2f4f7] border border-[#e0e3e6] text-[#001633] font-semibold">
                        <Lock className="w-3 h-3 text-[#3e608b]" />
                        Parivahan: {v.parivahanSyncStatus || v.vahanStatus.replace(/_/g, ' ')}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#f2f4f7] border border-[#e0e3e6] text-[#001633] font-semibold">
                        <ShieldCheck className="w-3 h-3 text-[#218653]" />
                        MoRTH DL: {v.morthDriverSyncStatus || 'PENDING'}
                      </span>
                    </div>

                    {!evaluateVehicleEligibility(v).eligible && (
                      <div className="text-[11px] font-semibold text-[#b55f06]">
                        {t('nav.safetyKyc')}: Dispatch Blocked until Vahan & KYC clear
                      </div>
                    )}

                    {v.engagedBookingId ? (
                      <div className="pt-1 flex items-center gap-1.5 text-xs font-semibold text-[#b55f06] tabular-nums">
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          ENGAGED · {v.engagedBookingCode || 'Active'}
                          {v.engagedLoadCode ? ` · ${v.engagedLoadCode}` : ''}
                          {v.engagedRoute ? ` (${v.engagedRoute})` : ''} · Hidden from search
                        </span>
                      </div>
                    ) : v.operationalStatus && v.operationalStatus !== 'AVAILABLE' ? (
                      <div className="pt-1 flex items-center gap-1.5 text-xs font-semibold text-[#b55f06]">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {v.operationalStatus.replace(/_/g, ' ')}
                          {v.operationalStatusNote ? ` · ${v.operationalStatusNote}` : ''} · Excluded from search
                        </span>
                      </div>
                    ) : (
                      v.isAvailable && (
                        <div className="pt-1 flex items-center gap-1.5 text-xs font-medium text-[#218653] tabular-nums">
                          <MapPin className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">
                            AVAILABLE · {v.availableCity} → {v.preferredDest || 'Any Corridor'}
                            {v.indicativeRatePaise ? ` · ${formatINR(v.indicativeRatePaise)}` : ''}
                          </span>
                        </div>
                      )
                    )}
                  </div>

                  <div className="pt-3 border-t border-[#e0e3e6] flex items-center justify-between text-xs">
                    <span className="text-[#44474e] tabular-nums">
                      Permit until {formatDateIN(v.permitUntil)}
                    </span>
                    {expiringSoon ? (
                      <span
                        className={`inline-flex items-center gap-1 font-bold tabular-nums ${
                          days < 0 ? 'text-[#ba1a1a]' : 'text-[#da7912]'
                        }`}
                      >
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {days < 0 ? `Expired ${Math.abs(days)}d ago` : `${days}d left`}
                      </span>
                    ) : (
                      <span className="text-[#3e608b] font-semibold">Inspect Docs →</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
            <PaginationBar
              totalItems={filtered.length}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(next) => {
                setPageSize(next);
                setPage(1);
              }}
              itemLabel="vehicles"
            />
          </div>
        </div>
      )}
      </div>

      <RegisterVehicleModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onRegistered={() => {
          void fetchVehicles();
        }}
      />
    </DashboardShell>
  );
}
