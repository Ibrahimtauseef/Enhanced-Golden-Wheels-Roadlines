import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  IdCard,
  Lock,
  MessageSquareText,
  Plus,
  Search,
  ShieldCheck,
  Star,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { ConsentVerificationModal } from '../components/ConsentVerificationModal';
import { DocumentExpiryAlertsBanner } from '../components/DocumentExpiryAlertsBanner';
import { PaginationBar } from '../components/PaginationBar';
import { RatingStars } from '../components/RatingStars';
import { KpiStripSkeleton, TableSkeleton } from '../components/Skeleton';
import { StatCard } from '../components/StatCard';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { api } from '../lib/api';
import {
  daysUntil,
  formatDateIN,
  formatDateTimeIN,
  type Driver,
  type Review,
  type VehicleClassCode,
} from '../types';

const ALL_CLASSES: VehicleClassCode[] = ['LMV', 'MGV', 'HMV', 'TRANS', 'TRAILER'];

interface DriverReviewsPayload {
  driver: Driver;
  reviews: Review[];
  tagSummary: Array<{ tag: string; count: number }>;
}

export function DriversPage() {
  const { pushToast } = useToast();

  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const scrollToDriversRoster = () => {
    requestAnimationFrame(() => {
      document.getElementById('drivers-roster-panel')?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    });
  };

  // Add Driver Modal
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [dlNumber, setDlNumber] = useState('');
  const [dlValidUntil, setDlValidUntil] = useState('2028-06-30');
  const [selectedClasses, setSelectedClasses] = useState<VehicleClassCode[]>(['TRANS', 'HMV']);
  const [addConsent, setAddConsent] = useState(false);
  const [saving, setSaving] = useState(false);

  // Verify DL Modal (3-step Consent Flow)
  const [verifyDriver, setVerifyDriver] = useState<Driver | null>(null);

  // Driver Reviews Modal
  const [reviewsModalDriver, setReviewsModalDriver] = useState<Driver | null>(null);
  const [reviewsData, setReviewsData] = useState<DriverReviewsPayload | null>(null);
  const [reviewsLoading, setReviewsLoading] = useState(false);

  const loadDrivers = useCallback(async () => {
    try {
      const data = await api<Driver[]>('/drivers');
      setDrivers(data);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadDrivers();
  }, [loadDrivers]);

  const openDriverReviews = async (drv: Driver) => {
    setReviewsModalDriver(drv);
    setReviewsData(null);
    setReviewsLoading(true);
    try {
      const payload = await api<DriverReviewsPayload>(`/drivers/${drv.id}/reviews`);
      setReviewsData(payload);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setReviewsLoading(false);
    }
  };

  const toggleClass = (code: VehicleClassCode) => {
    setSelectedClasses((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const handleAddDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api('/drivers', {
        method: 'POST',
        body: JSON.stringify({
          name,
          phone,
          dlNumber,
          dlValidUntil,
          authorizedClasses: selectedClasses,
          consentAccepted: addConsent,
        }),
      });
      setAddOpen(false);
      setName('');
      setPhone('');
      setDlNumber('');
      setAddConsent(false);
      pushToast(
        addConsent
          ? 'Driver added and Sarathi DL check recorded.'
          : 'Driver added. Complete Sarathi DL consent check before dispatch.',
        'success'
      );
      void loadDrivers();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const metrics = useMemo(() => {
    const verifiedCount = drivers.filter((d) => d.status === 'VERIFIED').length;
    const rated = drivers.filter((d) => typeof d.rating === 'number' && d.rating > 0);
    const avgRating =
      rated.length > 0
        ? (rated.reduce((s, d) => s + (d.rating ?? 0), 0) / rated.length).toFixed(1)
        : '—';
    const totalReviews = drivers.reduce((s, d) => s + (d.reviewCount ?? 0), 0);
    const expiringCount = drivers.filter(
      (d) => d.status === 'EXPIRED' || daysUntil(d.dlValidUntil) <= 30
    ).length;
    return { verifiedCount, avgRating, totalReviews, expiringCount };
  }, [drivers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return drivers.filter((d) => {
      if (statusFilter === 'EXPIRING') {
        if (!(d.status === 'EXPIRED' || daysUntil(d.dlValidUntil) <= 30)) return false;
      } else if (statusFilter === 'RATED') {
        if (!((d.reviewCount ?? 0) > 0)) return false;
      } else if (statusFilter !== 'ALL' && d.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        d.dlNumberMasked.toLowerCase().includes(q) ||
        d.phone.toLowerCase().includes(q)
      );
    });
  }, [drivers, search, statusFilter]);

  const paged = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, page, pageSize]);

  return (
    <DashboardShell
      title="Drivers, Ratings & Sarathi DL Verification"
      subtitle="Verify commercial driving licences with explicit consent and track consignor safety ratings."
      actions={
        <button
          type="button"
          onClick={() => setAddOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Add Driver</span>
        </button>
      }
    >
      {/* Driver Fleet KPIs */}
      {loading ? (
        <div className="mb-6">
          <KpiStripSkeleton count={4} />
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <StatCard
            label="Fleet Drivers"
            value={drivers.length}
            subtext="Registered commercial roster"
            active={statusFilter === 'ALL'}
            actionLabel="Show All"
            onClick={() => {
              setStatusFilter('ALL');
              setPage(1);
              scrollToDriversRoster();
            }}
          />
          <StatCard
            label="Sarathi Verified"
            value={metrics.verifiedCount}
            subtext={`${drivers.length - metrics.verifiedCount} pending or expired`}
            tone="green"
            active={statusFilter === 'VERIFIED'}
            actionLabel={statusFilter === 'VERIFIED' ? 'Viewing' : 'Filter'}
            onClick={() => {
              setStatusFilter('VERIFIED');
              setPage(1);
              scrollToDriversRoster();
            }}
          />
          <StatCard
            label="Avg Driver Rating"
            value={metrics.avgRating === '—' ? 'New' : `${metrics.avgRating} ★`}
            subtext={`${metrics.totalReviews} consignor trip review(s)`}
            active={statusFilter === 'RATED'}
            actionLabel={metrics.totalReviews > 0 ? 'View Rated' : 'Verified'}
            onClick={() => {
              setStatusFilter(metrics.totalReviews > 0 ? 'RATED' : 'VERIFIED');
              setPage(1);
              scrollToDriversRoster();
            }}
          />
          <StatCard
            label="DL Renewal Alerts"
            value={metrics.expiringCount}
            subtext="Expired or within 30 days"
            tone={metrics.expiringCount > 0 ? 'amber' : 'default'}
            active={statusFilter === 'EXPIRING'}
            actionLabel="View Expired"
            onClick={() => {
              setStatusFilter('EXPIRING');
              setPage(1);
              scrollToDriversRoster();
            }}
          />
        </div>
      )}

      {/* Driver DL Expiry Alerts Banner */}
      <DocumentExpiryAlertsBanner scope="DRIVER" refreshKey={drivers.length} />

      {/* Privacy & Sandbox Banner */}
      <div className="mb-6 bg-[#f2f4f7] border border-[#e0e3e6] rounded-lg p-4 flex items-start gap-3 text-xs text-[#44474e]">
        <ShieldCheck className="w-5 h-5 text-[#218653] shrink-0 mt-0.5" />
        <div>
          <strong className="text-[#001633]">Explicit Consent & Masked Identifiers:</strong>{' '}
          Raw driving licence numbers are never displayed in roster tables (`MH12••••8192`). Every
          Sarathi DL lookup requires recorded driver consent and enforces vehicle class compatibility
          (`TRANS`, `HMV`, `TRAILER`) at dispatch.
        </div>
      </div>

      {/* Filters & Roster Anchor */}
      <div
        id="drivers-roster-panel"
        className="scroll-mt-20 bg-white border border-[#e0e3e6] rounded-lg p-4 mb-6 space-y-3"
      >
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[#74777f] absolute left-3 top-3.5" aria-hidden="true" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search driver name, masked DL, or mobile..."
              className="w-full h-11 pl-9 pr-3 rounded border border-[#c4c6cf] text-sm"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="h-11 px-3 rounded border border-[#c4c6cf] text-sm bg-white"
          >
            <option value="ALL">All DL Statuses ({drivers.length})</option>
            <option value="VERIFIED">Sarathi Verified ({metrics.verifiedCount})</option>
            <option value="EXPIRING">DL Renewal / Expired ({metrics.expiringCount})</option>
            <option value="RATED">Rated Drivers ({metrics.totalReviews > 0 ? drivers.filter((d) => (d.reviewCount ?? 0) > 0).length : 0})</option>
            <option value="CONSENT_REQUIRED">Consent Needed</option>
            <option value="MANUAL_REVIEW">Manual Review</option>
            <option value="EXPIRED">Expired Only</option>
            <option value="MISMATCH">Name Mismatch</option>
          </select>
        </div>

        {(statusFilter !== 'ALL' || search.trim()) && (
          <div className="pt-2.5 border-t border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[#44474e] tabular-nums">
              Showing <strong className="text-[#001633]">{filtered.length}</strong> of{' '}
              {drivers.length} driver(s)
              {statusFilter !== 'ALL' && (
                <span>
                  {' '}
                  · Filter:{' '}
                  <strong className="text-[#001633]">
                    {statusFilter === 'VERIFIED'
                      ? 'Sarathi Verified'
                      : statusFilter === 'EXPIRING'
                      ? 'DL Renewal Alerts / Expired'
                      : statusFilter === 'RATED'
                      ? 'Rated Drivers'
                      : statusFilter}
                  </strong>
                </span>
              )}
            </span>
            <button
              type="button"
              onClick={() => {
                setStatusFilter('ALL');
                setSearch('');
                setPage(1);
              }}
              className="font-semibold text-[#3e608b] hover:text-[#001633] hover:underline cursor-pointer"
            >
              Show All Drivers ({drivers.length})
            </button>
          </div>
        )}
      </div>

      {/* Drivers Table */}
      {loading ? (
        <TableSkeleton columns={7} rows={5} />
      ) : (
      <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <IdCard className="w-8 h-8 text-[#74777f] mx-auto" />
            <div className="text-sm font-bold text-[#001633]">No drivers match this filter</div>
            {(statusFilter !== 'ALL' || search.trim()) && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('ALL');
                  setSearch('');
                  setPage(1);
                }}
                className="px-4 h-9 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#001633] hover:bg-[#f2f4f7] cursor-pointer"
              >
                Show All Fleet Drivers
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#f2f4f7] border-b border-[#e0e3e6] text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                    <th className="py-3 px-4">Driver & Mobile</th>
                    <th className="py-3 px-3">Masked DL</th>
                    <th className="py-3 px-3">Authorized Classes</th>
                    <th className="py-3 px-3">Valid Until</th>
                    <th className="py-3 px-3">Rating & Reviews</th>
                    <th className="py-3 px-3">Sarathi Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e0e3e6] text-sm">
                  {paged.map((d) => {
                    const dlDays = daysUntil(d.dlValidUntil);
                    const isExpired = d.status === 'EXPIRED' || dlDays < 0;
                    const isExpiringSoon = !isExpired && dlDays <= 30;
                    return (
                    <tr key={d.id} className="hover:bg-[#f7f9fc]">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#001633]">{d.name}</div>
                        <div className="text-xs text-[#74777f] tabular-nums">{d.phone}</div>
                      </td>
                      <td className="py-3 px-3 font-mono font-semibold text-[#001633]">
                        {d.dlNumberMasked}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap gap-1">
                          {d.authorizedClasses.length === 0 ? (
                            <span className="text-xs text-[#74777f]">Pending lookup</span>
                          ) : (
                            d.authorizedClasses.map((cls) => (
                              <StatusBadge key={cls} status={cls} />
                            ))
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-xs tabular-nums">
                        <div className={isExpired ? 'font-bold text-[#ba1a1a]' : 'text-[#44474e]'}>
                          {formatDateIN(d.dlValidUntil)}
                        </div>
                        {(isExpired || isExpiringSoon) && (
                          <div
                            className={`inline-flex items-center gap-1 text-[11px] font-bold mt-0.5 ${
                              isExpired ? 'text-[#ba1a1a]' : 'text-[#b55f06]'
                            }`}
                          >
                            <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>
                              {isExpired
                                ? `Expired ${Math.abs(dlDays)}d ago`
                                : `${dlDays}d left`}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div className="space-y-1">
                          <RatingStars
                            rating={d.rating}
                            reviewCount={d.reviewCount ?? 0}
                            size="xs"
                          />
                          <div>
                            <button
                              type="button"
                              onClick={() => void openDriverReviews(d)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#3e608b] hover:text-[#001633] hover:underline cursor-pointer"
                            >
                              <MessageSquareText className="w-3 h-3" aria-hidden="true" />
                              <span>View Reviews</span>
                            </button>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <StatusBadge status={d.status} />
                        <div className="mt-1 flex items-center gap-1 text-[11px] text-[#44474e] tabular-nums">
                          <Lock className="w-3 h-3 text-[#3e608b] shrink-0" />
                          <span>
                            {d.consentAccepted && d.consentAt
                              ? `Consent ${formatDateTimeIN(d.consentAt)}`
                              : 'Explicit consent required'}
                          </span>
                        </div>
                        {d.reviewNote && (
                          <div className="text-[11px] text-[#74777f] mt-1 max-w-[220px]">
                            {d.reviewNote}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setVerifyDriver(d)}
                          className="h-9 px-3.5 rounded-lg border border-[#001633] text-xs font-semibold text-[#001633] hover:bg-[#d5e3ff]/40 cursor-pointer"
                        >
                          {d.status === 'VERIFIED' ? 'Re-verify DL' : 'Verify DL (Consent)'}
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-[#e0e3e6]">
              {paged.map((d) => {
                const dlDays = daysUntil(d.dlValidUntil);
                const isExpired = d.status === 'EXPIRED' || dlDays < 0;
                const isExpiringSoon = !isExpired && dlDays <= 30;
                return (
                <div key={d.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-[#001633]">{d.name}</div>
                      <div className="text-xs font-mono text-[#3e608b]">{d.dlNumberMasked}</div>
                      <div className="mt-1">
                        <RatingStars
                          rating={d.rating}
                          reviewCount={d.reviewCount ?? 0}
                          size="xs"
                        />
                      </div>
                    </div>
                    <StatusBadge status={d.status} />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {d.authorizedClasses.map((cls) => (
                      <StatusBadge key={cls} status={cls} />
                    ))}
                  </div>
                  <div className="text-xs text-[#44474e] tabular-nums">
                    {d.phone} · Valid until{' '}
                    <span className={isExpired ? 'font-bold text-[#ba1a1a]' : 'font-medium'}>
                      {formatDateIN(d.dlValidUntil)}
                    </span>
                    {(isExpired || isExpiringSoon) && (
                      <span
                        className={`ml-1.5 font-bold ${
                          isExpired ? 'text-[#ba1a1a]' : 'text-[#b55f06]'
                        }`}
                      >
                        ({isExpired ? `Expired ${Math.abs(dlDays)}d ago` : `${dlDays}d left`})
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#44474e] tabular-nums">
                    {d.consentAccepted && d.consentAt
                      ? `Consent logged ${formatDateTimeIN(d.consentAt)}`
                      : 'Explicit Sarathi consent not yet recorded'}
                  </div>
                  {d.reviewNote && <p className="text-xs text-[#74777f]">{d.reviewNote}</p>}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => void openDriverReviews(d)}
                      className="h-11 rounded-lg border border-[#c4c6cf] bg-white text-xs font-semibold text-[#001633]"
                    >
                      View Reviews
                    </button>
                    <button
                      type="button"
                      onClick={() => setVerifyDriver(d)}
                      className="h-11 rounded-lg border border-[#001633] text-xs font-semibold text-[#001633]"
                    >
                      {d.status === 'VERIFIED' ? 'Re-verify DL' : 'Verify DL'}
                    </button>
                  </div>
                </div>
                );
              })}
            </div>

            <PaginationBar
              totalItems={filtered.length}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(next) => {
                setPageSize(next);
                setPage(1);
              }}
              itemLabel="drivers"
            />
          </>
        )}
      </div>
      )}

      {/* Driver Reviews & Safety Feedback Modal */}
      <BottomSheetModal
        open={Boolean(reviewsModalDriver)}
        onClose={() => setReviewsModalDriver(null)}
        title={
          reviewsModalDriver
            ? `Driver Ratings · ${reviewsModalDriver.name}`
            : 'Driver Ratings'
        }
        maxWidthClass="sm:max-w-lg"
      >
        {reviewsModalDriver && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-[#001633]">
                  {reviewsModalDriver.name}
                </div>
                <div className="text-xs font-mono text-[#44474e]">
                  {reviewsModalDriver.dlNumberMasked} · {reviewsModalDriver.phone}
                </div>
              </div>
              <RatingStars
                label="Driver Score"
                rating={reviewsData?.driver.rating ?? reviewsModalDriver.rating}
                reviewCount={reviewsData?.driver.reviewCount ?? reviewsModalDriver.reviewCount ?? 0}
                size="md"
              />
            </div>

            {reviewsLoading ? (
              <div className="py-6 text-center text-xs text-[#44474e]">
                Loading consignor trip reviews...
              </div>
            ) : !reviewsData || reviewsData.reviews.length === 0 ? (
              <div className="p-6 rounded-lg border border-[#e0e3e6] text-center space-y-1.5">
                <Star className="w-6 h-6 text-[#c4c6cf] mx-auto" aria-hidden="true" />
                <div className="text-sm font-semibold text-[#001633]">No trip reviews logged yet</div>
                <p className="text-xs text-[#44474e]">
                  Consignor ratings submitted after POD delivery automatically update this driver&apos;s
                  score.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {reviewsData.tagSummary.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#44474e]">
                    <span className="font-semibold text-[#001633]">Top strengths:</span>
                    {reviewsData.tagSummary.map((item, idx) => (
                      <span key={item.tag} className="tabular-nums">
                        {idx > 0 && <span className="mr-2 text-[#c4c6cf]">·</span>}
                        {item.tag} ({item.count})
                      </span>
                    ))}
                  </div>
                )}

                <div className="divide-y divide-[#e0e3e6] border border-[#e0e3e6] rounded-lg">
                  {reviewsData.reviews.map((rev) => (
                    <div key={rev.id} className="p-3.5 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#001633]">
                          {rev.reviewerName} · {rev.route}
                        </span>
                        <span className="text-[11px] font-mono text-[#74777f] tabular-nums">
                          {rev.loadCode} · {formatDateIN(rev.createdAt)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-4 text-xs">
                        <RatingStars label="Driver:" rating={rev.driverRating} size="xs" />
                        <RatingStars label="Fleet:" rating={rev.transporterRating} size="xs" />
                      </div>
                      <p className="text-xs text-[#44474e]">{rev.comment}</p>
                      {rev.tags.length > 0 && (
                        <div className="text-[11px] text-[#3e608b]">
                          {rev.tags.join(' · ')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </BottomSheetModal>

      {/* Add Driver Modal / Mobile Bottom Sheet */}
      <BottomSheetModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Register Commercial Driver"
        maxWidthClass="sm:max-w-md"
      >
        <form onSubmit={handleAddDriver} className="space-y-4">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
              Driver Full Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Balwinder Singh"
              className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Mobile Number
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="9822011990"
                className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Transport Valid Until
              </label>
              <input
                type="date"
                required
                value={dlValidUntil}
                onChange={(e) => setDlValidUntil(e.target.value)}
                className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
              Driving Licence Number
            </label>
            <input
              type="text"
              required
              value={dlNumber}
              onChange={(e) => setDlNumber(e.target.value.toUpperCase())}
              placeholder="MH12 2018 0041920"
              className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm font-mono uppercase"
            />
          </div>

          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-2">
              Authorized Vehicle Classes
            </div>
            <div className="flex flex-wrap gap-2">
              {ALL_CLASSES.map((code) => {
                const checked = selectedClasses.includes(code);
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => toggleClass(code)}
                    className={`px-3 py-1.5 rounded border text-xs font-semibold cursor-pointer ${
                      checked
                        ? 'bg-[#001633] text-white border-[#001633]'
                        : 'bg-white text-[#44474e] border-[#c4c6cf]'
                    }`}
                  >
                    {code}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex items-start gap-2.5 p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6] text-xs text-[#191c1e] cursor-pointer">
            <input
              type="checkbox"
              checked={addConsent}
              onChange={(e) => setAddConsent(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              Driver consent has been captured to run immediate Sarathi Parivahan DL
              verification (sandbox mode).
            </span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="h-11 sm:h-10 px-4 rounded-lg border border-[#c4c6cf] text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-11 sm:h-10 px-5 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Driver'}
            </button>
          </div>
        </form>
      </BottomSheetModal>

      {/* 3-Step Consent-Based Sarathi DL Verification Modal */}
      {verifyDriver && (
        <ConsentVerificationModal
          mode="SARATHI_DL"
          driver={verifyDriver}
          onClose={() => setVerifyDriver(null)}
          onCompleted={(updated) => {
            setDrivers((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
            setVerifyDriver(updated);
            void loadDrivers();
          }}
        />
      )}
    </DashboardShell>
  );
}

