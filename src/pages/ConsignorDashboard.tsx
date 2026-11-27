import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowRight, ArrowUpDown, Download, Plus, QrCode, Truck, X } from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { LoadQrModal } from '../components/LoadQrModal';
import { NotificationsPanel } from '../components/NotificationsPanel';
import { PaginationBar } from '../components/PaginationBar';
import {
  KpiStripSkeleton,
  ListRowsSkeleton,
  SkeletonBlock,
  TableSkeleton,
} from '../components/Skeleton';
import { StatCard } from '../components/StatCard';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { TripProgressBar } from '../components/TripProgressBar';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';
import { exportToCsv } from '../lib/csv';
import { Link, useRouter } from '../lib/router';
import { formatDateIN, formatINR, getAdvancePercent, type Booking, type Load, type Trip } from '../types';

type SortField = 'code' | 'loadingAt' | 'budget' | 'status';
type LoadKpiFilter = 'ALL' | 'ACTIVE' | 'BIDS_WAITING' | 'IN_TRANSIT';

export function ConsignorDashboard() {
  const { navigate } = useRouter();
  const { t } = useI18n();
  const { pushToast } = useToast();
  const [loads, setLoads] = useState<Load[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortField, setSortField] = useState<SortField>('loadingAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [loadFilter, setLoadFilter] = useState<LoadKpiFilter>('ALL');
  const [escrowModalOpen, setEscrowModalOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [qrLoad, setQrLoad] = useState<Load | null>(null);

  const scrollToLoadsTable = () => {
    document.getElementById('consignor-loads-table')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  };

  const loadData = useCallback(async () => {
    try {
      const [l, b, tr] = await Promise.all([
        api<Load[]>('/loads/mine'),
        api<Booking[]>('/bookings'),
        api<Trip[]>('/trips').catch(() => [] as Trip[]),
      ]);
      setLoads(l);
      setBookings(b);
      setTrips(tr);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadData();
    const es = new EventSource('/api/events');
    es.addEventListener('bid:new', () => void loadData());
    es.addEventListener('booking:updated', () => void loadData());
    return () => es.close();
  }, [loadData]);

  const publishDraft = async (id: string) => {
    try {
      await api(`/loads/${id}/publish`, { method: 'POST' });
      pushToast('Load published to the Live Spot Board.', 'success');
      void loadData();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'budget' ? 'desc' : 'asc');
    }
    setPage(1);
  };

  const filteredLoads = useMemo(() => {
    if (loadFilter === 'ACTIVE') {
      return loads.filter((l) => l.status === 'OPEN' || l.status === 'NEGOTIATING');
    }
    if (loadFilter === 'BIDS_WAITING') {
      return loads.filter((l) => (l.pendingBidCount ?? 0) > 0);
    }
    if (loadFilter === 'IN_TRANSIT') {
      return loads.filter((l) => l.status === 'IN_TRANSIT');
    }
    return loads;
  }, [loads, loadFilter]);

  const sortedLoads = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filteredLoads].sort((a, b) => {
      if (sortField === 'budget') return (a.budgetPaise - b.budgetPaise) * dir;
      if (sortField === 'code') return a.code.localeCompare(b.code) * dir;
      if (sortField === 'status') return a.status.localeCompare(b.status) * dir;
      return a.loadingAt.localeCompare(b.loadingAt) * dir;
    });
  }, [filteredLoads, sortField, sortDir]);

  const paginatedLoads = useMemo(() => {
    const start = (page - 1) * pageSize;
    return sortedLoads.slice(start, start + pageSize);
  }, [sortedLoads, page, pageSize]);

  const tripById = useMemo(() => {
    const map = new Map<string, Trip>();
    for (const tr of trips) map.set(tr.id, tr);
    return map;
  }, [trips]);

  const activeLoadsCount = loads.filter((l) => l.status === 'OPEN' || l.status === 'NEGOTIATING').length;
  const bidsWaitingCount = loads.reduce((sum, l) => sum + (l.pendingBidCount ?? 0), 0);
  const inTransitCount = loads.filter((l) => l.status === 'IN_TRANSIT').length;
  const escrowHeldBookings = useMemo(
    () => bookings.filter((b) => b.advancePaid && !b.balanceReleased),
    [bookings]
  );
  const escrowHeldPaise = escrowHeldBookings.reduce((sum, b) => sum + b.advancePaise, 0);

  const attentionItems = [
    ...loads
      .filter((l) => (l.pendingBidCount ?? 0) > 0 && (l.status === 'OPEN' || l.status === 'NEGOTIATING'))
      .map((l) => ({
        id: `att-bid-${l.id}`,
        title: `${l.pendingBidCount} bid(s) waiting on ${l.code}`,
        sub: `${l.originCity} → ${l.destCity} · ${formatINR(l.budgetPaise)}`,
        cta: 'Review & Negotiate',
        to: `/loads/${l.id}/negotiate`,
        tone: 'amber' as const,
      })),
    ...bookings
      .filter((b) => !b.advancePaid)
      .map((b) => ({
        id: `att-pay-${b.id}`,
        title: `${getAdvancePercent(b)}% Advance due for ${b.code}`,
        sub: `${formatINR(b.advancePaise)} escrow deposit required before dispatch`,
        cta: 'Pay Advance',
        to: `/bookings/${b.id}/checkout`,
        tone: 'amber' as const,
      })),
  ];

  const handleExportLoadsCsv = () => {
    if (sortedLoads.length === 0) {
      pushToast('No loads to export.', 'info');
      return;
    }
    exportToCsv(
      'consignor-loads.csv',
      [
        'Load Code',
        'Origin',
        'Destination',
        'Distance (km)',
        'Material',
        'Weight (MT)',
        'Vehicle Type',
        'Budget (INR)',
        'Loading Date',
        'Status',
        'Bid Count',
      ],
      sortedLoads.map((l) => [
        l.code,
        l.originCity,
        l.destCity,
        l.distanceKm,
        l.material,
        l.weightMt,
        l.vehicleType,
        (l.budgetPaise / 100).toFixed(2),
        formatDateIN(l.loadingAt),
        l.status,
        l.bidCount ?? 0,
      ])
    );
    pushToast(`Exported ${sortedLoads.length} load(s) to CSV.`, 'success');
  };

  return (
    <DashboardShell
      title={t('consignor.title', 'Consignor Logistics Command')}
      subtitle={t(
        'consignor.subtitle',
        'Manage posted freight loads, active negotiations, and escrow-protected trips.'
      )}
      actions={
        <div className="flex items-center gap-2.5 flex-wrap">
          <Link
            to="/consignor/trucks"
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f7f9fc] text-[#001633] text-sm font-semibold whitespace-nowrap"
          >
            <Truck className="w-4 h-4 text-[#3e608b]" />
            <span>{t('consignor.findTrucksBtn', 'Find Trucks')}</span>
          </Link>
          <Link
            to="/consignor/post-load"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{t('consignor.postLoadBtn', 'Post a Load')}</span>
          </Link>
        </div>
      }
    >
      {/* KPI Stat Cards */}
      {loading ? (
        <div className="mb-6">
          <KpiStripSkeleton count={4} />
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <StatCard
            label="Active Loads"
            value={activeLoadsCount}
            subtext="Open & negotiating"
            active={loadFilter === 'ACTIVE'}
            actionLabel={loadFilter === 'ACTIVE' ? 'Clear' : 'Filter'}
            onClick={() => {
              setLoadFilter((prev) => (prev === 'ACTIVE' ? 'ALL' : 'ACTIVE'));
              setPage(1);
              scrollToLoadsTable();
            }}
          />
          <StatCard
            label="Bids Waiting"
            value={bidsWaitingCount}
            subtext="Pending consignor action"
            tone={bidsWaitingCount > 0 ? 'amber' : 'default'}
            active={loadFilter === 'BIDS_WAITING'}
            actionLabel={loadFilter === 'BIDS_WAITING' ? 'Clear' : 'Review'}
            onClick={() => {
              setLoadFilter((prev) => (prev === 'BIDS_WAITING' ? 'ALL' : 'BIDS_WAITING'));
              setPage(1);
              scrollToLoadsTable();
            }}
          />
          <StatCard
            label="Trips in Transit"
            value={inTransitCount}
            subtext="Live GPS active"
            active={loadFilter === 'IN_TRANSIT'}
            actionLabel={loadFilter === 'IN_TRANSIT' ? 'Clear' : 'Track'}
            onClick={() => {
              setLoadFilter((prev) => (prev === 'IN_TRANSIT' ? 'ALL' : 'IN_TRANSIT'));
              setPage(1);
              scrollToLoadsTable();
            }}
          />
          <StatCard
            label="Escrow Held"
            value={formatINR(escrowHeldPaise)}
            subtext="Bid-agreed advances secured"
            tone="green"
            actionLabel="Breakdown"
            onClick={() => setEscrowModalOpen(true)}
          />
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* My Loads Table */}
        <div
          id="consignor-loads-table"
          className="lg:col-span-8 bg-white border border-[#e0e3e6] rounded-lg overflow-hidden scroll-mt-20"
        >
          <div className="px-5 py-4 border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display text-base font-bold text-[#001633]">My Loads</h2>
                {loadFilter !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => {
                      setLoadFilter('ALL');
                      setPage(1);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#d5e3ff] text-[#001633] text-[11px] font-semibold cursor-pointer"
                  >
                    <span>
                      {loadFilter === 'ACTIVE'
                        ? 'Active Only'
                        : loadFilter === 'BIDS_WAITING'
                        ? 'Bids Waiting'
                        : 'In Transit'}
                    </span>
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              {loading ? (
                <SkeletonBlock className="h-3.5 w-24 mt-1" />
              ) : (
                <span className="text-xs text-[#44474e] tabular-nums">
                  {sortedLoads.length} of {loads.length} loads shown
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={handleExportLoadsCsv}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[#3e608b]" />
              <span>Export to CSV</span>
            </button>
          </div>

          {loading ? (
            <TableSkeleton columns={5} rows={5} />
          ) : loads.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm text-[#44474e]">No loads posted yet.</p>
              <Link
                to="/consignor/post-load"
                className="mt-3 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#001633] text-white text-sm font-semibold"
              >
                Post Your First Load
              </Link>
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#f2f4f7] border-b border-[#e0e3e6] text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                      <th className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => toggleSort('code')}
                          className="inline-flex items-center gap-1 hover:text-[#001633] cursor-pointer"
                        >
                          <span>Load / Route</span>
                          <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-3 px-3">Material & Weight</th>
                      <th className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort('budget')}
                          className="inline-flex items-center gap-1 hover:text-[#001633] cursor-pointer ml-auto"
                        >
                          <span>Budget</span>
                          <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-3 px-3">
                        <button
                          type="button"
                          onClick={() => toggleSort('status')}
                          className="inline-flex items-center gap-1 hover:text-[#001633] cursor-pointer"
                        >
                          <span>Status</span>
                          <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e0e3e6] text-sm">
                    {paginatedLoads.map((load) => {
                      const linkedTrip = load.tripId ? tripById.get(load.tripId) : undefined;
                      return (
                      <tr key={load.id} className="hover:bg-[#f7f9fc] transition-colors">
                        <td className="py-3 px-4">
                          <div className="font-mono text-xs text-[#3e608b] font-semibold">
                            {load.code}
                          </div>
                          <div className="font-semibold text-[#001633]">
                            {load.originCity} → {load.destCity}
                          </div>
                          <div className="text-xs text-[#74777f] tabular-nums">
                            Loading {formatDateIN(load.loadingAt)} ·{' '}
                            <Link
                              to={`/consignor/loads/${load.id}`}
                              className={`font-semibold hover:underline ${
                                load.ewayBillStatus === 'VALIDATED'
                                  ? 'text-[#218653]'
                                  : load.ewayBillStatus === 'INVALID' || load.ewayBillStatus === 'EXPIRED'
                                  ? 'text-[#ba1a1a]'
                                  : load.ewayBillNumber
                                  ? 'text-[#b55f06]'
                                  : 'text-[#3e608b]'
                              }`}
                            >
                              {load.ewayBillNumber
                                ? `EWB ${load.ewayBillNumber} (${(load.ewayBillStatus || 'PENDING_VALIDATION').replace(/_/g, ' ')})`
                                : 'Link E-Way Bill'}
                            </Link>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="text-[#191c1e]">{load.material}</div>
                          <div className="text-xs text-[#44474e] tabular-nums">
                            {load.weightMt} MT · {load.vehicleType}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-semibold text-[#001633] tabular-nums">
                          {formatINR(load.budgetPaise)}
                          <div className="text-[11px] font-normal text-[#44474e]">
                            {load.bidCount ?? 0} bid(s)
                          </div>
                        </td>
                        <td className="py-3 px-3 min-w-[175px]">
                          <StatusBadge status={load.status} />
                          {linkedTrip && (
                            <div className="mt-2">
                              <TripProgressBar trip={linkedTrip} variant="compact" />
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setQrLoad(load)}
                              title="Generate Driver QR Code"
                              aria-label={`Generate QR for ${load.code}`}
                              className="p-1.5 rounded border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] cursor-pointer"
                            >
                              <QrCode className="w-3.5 h-3.5" />
                            </button>
                            {load.status === 'DRAFT' ? (
                              <button
                                type="button"
                                onClick={() => void publishDraft(load.id)}
                                className="px-3 py-1.5 rounded border border-[#001633] text-xs font-semibold text-[#001633] hover:bg-[#d5e3ff]/40 cursor-pointer"
                              >
                                Publish
                              </button>
                            ) : load.status === 'OPEN' || load.status === 'NEGOTIATING' ? (
                              <button
                                type="button"
                                onClick={() => navigate(`/loads/${load.id}/negotiate`)}
                                className="px-3 py-1.5 rounded bg-[#001633] text-white text-xs font-semibold hover:bg-[#102b4e] cursor-pointer"
                              >
                                Negotiate ({load.bidCount ?? 0})
                              </button>
                            ) : load.status === 'BOOKED' && load.bookingId && !load.advancePaid ? (
                              <button
                                type="button"
                                onClick={() => navigate(`/bookings/${load.bookingId}/checkout`)}
                                className="px-3 py-1.5 rounded bg-[#da7912] text-white text-xs font-semibold hover:bg-[#c36b0e] cursor-pointer"
                              >
                                Pay {load.advancePercent ?? 15}% Advance
                              </button>
                            ) : load.tripId ? (
                              <button
                                type="button"
                                onClick={() => navigate(`/trips/${load.tripId}`)}
                                className="px-3 py-1.5 rounded border border-[#c4c6cf] text-xs font-semibold text-[#001633] hover:bg-[#f2f4f7] cursor-pointer"
                              >
                                Track Trip
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => navigate(`/loads/${load.id}/negotiate`)}
                                className="text-xs font-semibold text-[#3e608b] hover:underline cursor-pointer"
                              >
                                View
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Stacked Cards */}
              <div className="md:hidden divide-y divide-[#e0e3e6]">
                {paginatedLoads.map((load) => {
                  const linkedTrip = load.tripId ? tripById.get(load.tripId) : undefined;
                  return (
                  <div key={load.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs text-[#3e608b] font-semibold">
                          {load.code}
                        </span>
                        <div className="font-semibold text-[#001633]">
                          {load.originCity} → {load.destCity}
                        </div>
                      </div>
                      <StatusBadge status={load.status} />
                    </div>
                    <div className="text-xs text-[#44474e] tabular-nums">
                      {load.material} · {load.weightMt} MT · {formatINR(load.budgetPaise)}
                    </div>
                    <div className="text-xs tabular-nums">
                      <Link
                        to={`/consignor/loads/${load.id}`}
                        className={`font-semibold hover:underline ${
                          load.ewayBillStatus === 'VALIDATED'
                            ? 'text-[#218653]'
                            : load.ewayBillStatus === 'INVALID' || load.ewayBillStatus === 'EXPIRED'
                            ? 'text-[#ba1a1a]'
                            : load.ewayBillNumber
                            ? 'text-[#b55f06]'
                            : 'text-[#3e608b]'
                        }`}
                      >
                        {load.ewayBillNumber
                          ? `E-Way Bill: ${load.ewayBillNumber} · ${(load.ewayBillStatus || 'PENDING_VALIDATION').replace(/_/g, ' ')}`
                          : 'Load Details · Link E-Way Bill →'}
                      </Link>
                    </div>
                    {linkedTrip && <TripProgressBar trip={linkedTrip} variant="compact" />}
                    <div className="pt-1">
                      {load.status === 'BOOKED' && load.bookingId && !load.advancePaid ? (
                        <button
                          type="button"
                          onClick={() => navigate(`/bookings/${load.bookingId}/checkout`)}
                          className="w-full h-11 rounded bg-[#da7912] text-white text-xs font-semibold"
                        >
                          Pay {load.advancePercent ?? 15}% Advance
                        </button>
                      ) : load.tripId ? (
                        <button
                          type="button"
                          onClick={() => navigate(`/trips/${load.tripId}`)}
                          className="w-full h-11 rounded border border-[#001633] text-[#001633] text-xs font-semibold"
                        >
                          Track Live Trip
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => navigate(`/loads/${load.id}/negotiate`)}
                          className="w-full h-11 rounded bg-[#001633] text-white text-xs font-semibold"
                        >
                          Open Bids & Negotiation ({load.bidCount ?? 0})
                        </button>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>

              <PaginationBar
                totalItems={sortedLoads.length}
                page={page}
                pageSize={pageSize}
                onPageChange={setPage}
                onPageSizeChange={(next) => {
                  setPageSize(next);
                  setPage(1);
                }}
                itemLabel="loads"
              />
            </>
          )}
        </div>

        {/* Right Column: Needs Attention */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white border border-[#e0e3e6] rounded-lg p-5">
            <div className="flex items-center gap-2 pb-3 border-b border-[#e0e3e6]">
              <AlertCircle className="w-4 h-4 text-[#da7912]" />
              <h2 className="font-display text-base font-bold text-[#001633]">Needs Attention</h2>
            </div>

            {loading ? (
              <div className="mt-2 -mx-3">
                <ListRowsSkeleton rows={3} />
              </div>
            ) : attentionItems.length === 0 ? (
              <p className="mt-4 text-sm text-[#44474e]">
                All active bids and advance deposits are up to date.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-[#e0e3e6]">
                {attentionItems.map((item) => (
                  <div key={item.id} className="py-3 space-y-2">
                    <div className="text-sm font-semibold text-[#191c1e]">{item.title}</div>
                    <div className="text-xs text-[#44474e]">{item.sub}</div>
                    <Link
                      to={item.to}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3e608b] hover:text-[#001633]"
                    >
                      <span>{item.cta}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>

          <NotificationsPanel
            variant="card"
            title="Consignor Notifications"
            defaultPageSize={5}
          />
        </div>
      </div>
      {qrLoad && (
        <LoadQrModal
          open={Boolean(qrLoad)}
          onClose={() => setQrLoad(null)}
          loadCode={qrLoad.code}
          loadId={qrLoad.id}
          tripId={qrLoad.tripId}
          originCity={qrLoad.originCity}
          destCity={qrLoad.destCity}
        />
      )}

      <BottomSheetModal
        open={escrowModalOpen}
        onClose={() => setEscrowModalOpen(false)}
        title="Escrow Deposits Secured"
        subtitle={`Active advance held in escrow: ${formatINR(escrowHeldPaise)}`}
      >
        {escrowHeldBookings.length === 0 ? (
          <div className="py-6 text-center text-sm text-[#44474e]">
            No active advance deposits currently held in escrow.
          </div>
        ) : (
          <div className="space-y-3">
            {escrowHeldBookings.map((bk) => {
              const linkedTrip = trips.find((tr) => tr.bookingId === bk.id);
              return (
                <div
                  key={bk.id}
                  className="p-4 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono text-xs font-bold text-[#3e608b]">{bk.code}</div>
                      <div className="text-sm font-semibold text-[#001633]">
                        {bk.load ? `${bk.load.originCity} → ${bk.load.destCity}` : 'Booked Load'}
                      </div>
                    </div>
                    <StatusBadge status={bk.load?.status || 'BOOKED'} />
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs tabular-nums pt-1 border-t border-[#e0e3e6]">
                    <div>
                      <div className="text-[#74777f]">Agreed</div>
                      <div className="font-semibold text-[#001633]">
                        {formatINR(bk.agreedPaise)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#74777f]">Advance Held</div>
                      <div className="font-bold text-[#218653]">{formatINR(bk.advancePaise)}</div>
                    </div>
                    <div>
                      <div className="text-[#74777f]">Balance on POD</div>
                      <div className="font-semibold text-[#44474e]">
                        {formatINR(bk.balancePaise)}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEscrowModalOpen(false);
                        navigate(`/bookings/${bk.id}/checkout`);
                      }}
                      className="flex-1 h-9 px-3 rounded border border-[#001633] bg-white text-[#001633] text-xs font-semibold cursor-pointer"
                    >
                      View Escrow Receipt
                    </button>
                    {linkedTrip && (
                      <button
                        type="button"
                        onClick={() => {
                          setEscrowModalOpen(false);
                          navigate(`/trips/${linkedTrip.id}`);
                        }}
                        className="flex-1 h-9 px-3 rounded bg-[#001633] text-white text-xs font-semibold cursor-pointer"
                      >
                        Track Live Trip
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </BottomSheetModal>
    </DashboardShell>
  );
}
