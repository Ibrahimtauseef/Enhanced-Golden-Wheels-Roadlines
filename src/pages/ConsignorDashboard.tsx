import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpDown,
  Check,
  ChevronRight,
  Clock,
  Download,
  Gavel,
  Landmark,
  MessageSquare,
  Navigation,
  Plus,
  QrCode,
  Send,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { BottomSheetModal } from '../components/BottomSheetModal';
import {
  DETENTION_RUPEES_PRESETS,
  FREE_HOURS_PRESETS,
  TERMS_STAND_OPTIONS,
  VALIDITY_PRESETS,
} from '../components/FreightBidPanel';
import { LoadQrModal } from '../components/LoadQrModal';
import { NotificationsPanel } from '../components/NotificationsPanel';
import { PaginationBar } from '../components/PaginationBar';
import { PaymentAccountModal } from '../components/PaymentAccountModal';
import {
  KpiStripSkeleton,
  ListRowsSkeleton,
  SkeletonBlock,
  TableSkeleton,
} from '../components/Skeleton';
import { StatCard } from '../components/StatCard';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { TripAnalyticsPanel } from '../components/TripAnalyticsPanel';
import { TripProgressBar } from '../components/TripProgressBar';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';
import { exportToCsv } from '../lib/csv';
import { Link, useRouter } from '../lib/router';
import {
  formatDateIN,
  formatINR,
  getAdvancePercent,
  type Bid,
  type Booking,
  type Load,
  type LoadRecommendedTruck,
  type Trip,
  type UnassignedLoadMatchItem,
} from '../types';

type SortField = 'code' | 'loadingAt' | 'budget' | 'status';
type LoadKpiFilter = 'ALL' | 'ACTIVE' | 'BIDS_WAITING' | 'IN_TRANSIT';

export function ConsignorDashboard() {
  const { navigate } = useRouter();
  const { t } = useI18n();
  const { pushToast } = useToast();
  const [loads, setLoads] = useState<Load[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [unassignedMatches, setUnassignedMatches] = useState<UnassignedLoadMatchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortField, setSortField] = useState<SortField>('loadingAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [loadFilter, setLoadFilter] = useState<LoadKpiFilter>('ALL');
  const [escrowModalOpen, setEscrowModalOpen] = useState(false);
  const [quickActionsOpen, setQuickActionsOpen] = useState(false);
  const [payoutModalOpen, setPayoutModalOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [qrLoad, setQrLoad] = useState<Load | null>(null);

  const [bidModalState, setBidModalState] = useState<{
    mode: 'QUOTE_TRUCK' | 'COUNTER_BID';
    load: Load;
    truck?: LoadRecommendedTruck;
    bidId?: string;
    transporterCompanyId?: string;
    counterpartyName?: string;
  } | null>(null);
  const [modalAmountRupees, setModalAmountRupees] = useState('');
  const [modalAdvancePercent, setModalAdvancePercent] = useState('15');
  const [modalFreeHours, setModalFreeHours] = useState('24');
  const [modalDetentionRupees, setModalDetentionRupees] = useState('2500');
  const [modalValidityHours, setModalValidityHours] = useState('6');
  const [modalTerms, setModalTerms] = useState<string[]>(['GPS Live Tracking Mandatory']);
  const [modalNote, setModalNote] = useState('');
  const [modalChatText, setModalChatText] = useState('');
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [acceptingBidId, setAcceptingBidId] = useState<string | null>(null);

  const scrollToLoadsTable = () => {
    document.getElementById('consignor-loads-table')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  };

  const loadData = useCallback(async () => {
    try {
      const [l, b, tr, um] = await Promise.all([
        api<Load[]>('/loads/mine'),
        api<Booking[]>('/bookings'),
        api<Trip[]>('/trips').catch(() => [] as Trip[]),
        api<UnassignedLoadMatchItem[]>('/consignor/unassigned-load-matches').catch(
          () => [] as UnassignedLoadMatchItem[]
        ),
      ]);
      setLoads(l);
      setBookings(b);
      setTrips(tr);
      setUnassignedMatches(um);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadData();
    const es = new EventSource('/api/events');
    const refresh = () => void loadData();
    es.addEventListener('bid:new', refresh);
    es.addEventListener('bid:accepted', refresh);
    es.addEventListener('bid:rejected', refresh);
    es.addEventListener('bid:expired', refresh);
    es.addEventListener('booking:updated', refresh);
    es.addEventListener('load:new', refresh);
    es.addEventListener('load:engaged', refresh);
    return () => es.close();
  }, [loadData]);

  useEffect(() => {
    if (!quickActionsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQuickActionsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [quickActionsOpen]);

  const openQuoteTruckModal = (load: Load, truck: LoadRecommendedTruck) => {
    setBidModalState({
      mode: 'QUOTE_TRUCK',
      load,
      truck,
      transporterCompanyId: truck.ownerId,
      counterpartyName: truck.ownerName,
    });
    setModalAmountRupees(
      String(Math.round((truck.indicativeRatePaise || load.budgetPaise) / 100))
    );
    setModalAdvancePercent('15');
    setModalFreeHours('24');
    setModalDetentionRupees('2500');
    setModalValidityHours('6');
    setModalTerms(['GPS Live Tracking Mandatory']);
    setModalNote('');
    setModalChatText('');
  };

  const openCounterBidModal = (
    load: Load,
    bid: {
      id: string;
      amountPaise: number;
      advancePercent?: number;
      freeLoadingHours?: number;
      detentionRatePerDayPaise?: number;
      validityHours?: number;
      termsChecklist?: string[];
      transporterCompanyId?: string;
      transporterName?: string;
    },
    truck?: LoadRecommendedTruck
  ) => {
    setBidModalState({
      mode: 'COUNTER_BID',
      load,
      truck,
      bidId: bid.id,
      transporterCompanyId: bid.transporterCompanyId ?? truck?.ownerId,
      counterpartyName: bid.transporterName ?? truck?.ownerName,
    });
    setModalAmountRupees(String(Math.round(bid.amountPaise / 100)));
    setModalAdvancePercent(String(bid.advancePercent ?? 15));
    setModalFreeHours(String(bid.freeLoadingHours ?? 24));
    setModalDetentionRupees(
      String(Math.round((bid.detentionRatePerDayPaise ?? 250000) / 100))
    );
    setModalValidityHours(String(bid.validityHours ?? 6));
    setModalTerms(
      bid.termsChecklist?.length ? [...bid.termsChecklist] : ['GPS Live Tracking Mandatory']
    );
    setModalNote('');
    setModalChatText('');
  };

  const handleSubmitBidModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bidModalState) return;
    const paise = Math.round(Number(modalAmountRupees) * 100);
    if (!Number.isInteger(paise) || paise <= 0) {
      pushToast('Enter a valid freight rate in INR.', 'error');
      return;
    }
    const advPct = Number(modalAdvancePercent);
    const freeHrs = Number(modalFreeHours);
    const detPaise = Math.round(Number(modalDetentionRupees) * 100);
    const valHrs = Number(modalValidityHours);

    setModalSubmitting(true);
    try {
      if (bidModalState.mode === 'QUOTE_TRUCK' && bidModalState.truck) {
        await api(`/loads/${bidModalState.load.id}/quote-truck`, {
          method: 'POST',
          body: JSON.stringify({
            vehicleId: bidModalState.truck.id,
            amountPaise: paise,
            advancePercent: advPct,
            freeLoadingHours: freeHrs,
            detentionRatePerDayPaise: detPaise,
            validityHours: valHrs,
            termsChecklist: modalTerms,
            note: modalNote.trim() || undefined,
          }),
        });
        if (modalChatText.trim()) {
          await api(`/loads/${bidModalState.load.id}/messages`, {
            method: 'POST',
            body: JSON.stringify({
              text: modalChatText.trim(),
              transporterCompanyId: bidModalState.truck.ownerId,
            }),
          });
        }
        pushToast(
          `2-way quotation ${formatINR(paise)} sent for ${bidModalState.truck.regNo}.`,
          'success'
        );
      } else if (bidModalState.mode === 'COUNTER_BID' && bidModalState.bidId) {
        await api(`/bids/${bidModalState.bidId}/counter`, {
          method: 'POST',
          body: JSON.stringify({
            amountPaise: paise,
            advancePercent: advPct,
            freeLoadingHours: freeHrs,
            detentionRatePerDayPaise: detPaise,
            validityHours: valHrs,
            termsChecklist: modalTerms,
            note: modalNote.trim() || undefined,
          }),
        });
        if (modalChatText.trim() && bidModalState.transporterCompanyId) {
          await api(`/loads/${bidModalState.load.id}/messages`, {
            method: 'POST',
            body: JSON.stringify({
              text: modalChatText.trim(),
              transporterCompanyId: bidModalState.transporterCompanyId,
            }),
          });
        }
        pushToast(`Updated counteroffer ${formatINR(paise)} sent.`, 'success');
      }
      setBidModalState(null);
      await loadData();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleAcceptBidDirect = async (bidId: string, amountPaise: number) => {
    setAcceptingBidId(bidId);
    try {
      const res = await api<{ booking: Booking }>(`/bids/${bidId}/accept`, { method: 'POST' });
      pushToast(
        `Bid accepted at ${formatINR(amountPaise)}. Proceed to advance escrow checkout.`,
        'success'
      );
      await loadData();
      navigate(`/bookings/${res.booking.id}/checkout`);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setAcceptingBidId(null);
    }
  };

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
  const firstUnpaidBooking = useMemo(
    () => bookings.find((b) => !b.advancePaid),
    [bookings]
  );
  const activeLiveTrips = useMemo(
    () => trips.filter((tr) => !tr.deliveredAt),
    [trips]
  );

  const attentionItems = [
    ...loads
      .filter((l) => (l.pendingBidCount ?? 0) > 0 && (l.status === 'OPEN' || l.status === 'NEGOTIATING'))
      .map((l) => ({
        id: `att-bid-${l.id}`,
        title: `${l.pendingBidCount} bid(s) waiting on ${l.code}`,
        sub: `${l.originCity} → ${l.destCity} · ${formatINR(l.budgetPaise)}`,
        cta: 'Review & Negotiate',
        to: `/loads/${l.id}/negotiate`,
        load: l,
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
        load: undefined as Load | undefined,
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
            <div className="p-8 sm:p-10 text-center space-y-3">
              <div className="font-display text-base font-bold text-[#001633]">
                Post your first load to activate AI truck matching &amp; 2-way bidding
              </div>
              <p className="text-sm text-[#44474e] max-w-md mx-auto">
                Enter your source, destination, cargo weight, and truck body requirement to get matched with Vahan-verified AVAILABLE trucks at origin.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <Link
                  to="/consignor/post-load"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#001633] text-white text-sm font-semibold"
                >
                  <Plus className="w-4 h-4" />
                  <span>Post Your First Load</span>
                </Link>
                <Link
                  to="/consignor/trucks"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f7f9fc] text-[#001633] text-sm font-semibold"
                >
                  <Truck className="w-4 h-4 text-[#3e608b]" />
                  <span>Browse Available Trucks</span>
                </Link>
              </div>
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
                              <>
                                {load.latestPendingBid && (
                                  <button
                                    type="button"
                                    onClick={() => openCounterBidModal(load, load.latestPendingBid!)}
                                    className="px-2.5 py-1.5 rounded border border-[#3e608b] bg-[#f4f8ff] hover:bg-[#e8f0fe] text-[#001633] text-xs font-semibold cursor-pointer"
                                  >
                                    Counter
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => navigate(`/loads/${load.id}/negotiate`)}
                                  className="px-3 py-1.5 rounded bg-[#001633] text-white text-xs font-semibold hover:bg-[#102b4e] cursor-pointer"
                                >
                                  Negotiate ({load.bidCount ?? 0})
                                </button>
                              </>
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
                        <div className="flex items-center gap-2">
                          {load.latestPendingBid && (
                            <button
                              type="button"
                              onClick={() => openCounterBidModal(load, load.latestPendingBid!)}
                              className="h-11 px-4 rounded border border-[#3e608b] bg-[#f4f8ff] text-[#001633] text-xs font-semibold whitespace-nowrap"
                            >
                              Counter
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => navigate(`/loads/${load.id}/negotiate`)}
                            className="flex-1 h-11 rounded bg-[#001633] text-white text-xs font-semibold"
                          >
                            Open Bids &amp; Negotiation ({load.bidCount ?? 0})
                          </button>
                        </div>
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
                    <div className="flex flex-wrap items-center gap-3">
                      <Link
                        to={item.to}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3e608b] hover:text-[#001633]"
                      >
                        <span>{item.cta}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                      {item.load?.latestPendingBid && (
                        <button
                          type="button"
                          onClick={() =>
                            openCounterBidModal(item.load!, item.load!.latestPendingBid!)
                          }
                          className="text-xs font-semibold text-[#001633] underline cursor-pointer"
                        >
                          Counter
                        </button>
                      )}
                    </div>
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

      {/* Intelligent Truck Matching & 2-Way Bidding for Unassigned Loads */}
      {!loading && unassignedMatches.length > 0 && (
        <section
          id="unassigned-truck-matches"
          className="mt-6 bg-white border border-[#e0e3e6] rounded-lg overflow-hidden"
        >
          <div className="px-5 py-4 bg-[#f7f9fc] border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-[#001633]">
                Intelligent Load-to-Truck Matching &amp; 2-Way Bidding (Unassigned Loads)
              </h2>
              <p className="text-xs text-[#44474e]">
                Live Vahan-verified AVAILABLE trucks matched by route, payload passing, wheels, and body type. Send direct quotes or update counteroffers.
              </p>
            </div>
            <span className="text-xs font-semibold text-[#3e608b] tabular-nums">
              {unassignedMatches.length} unassigned load(s)
            </span>
          </div>

          <div className="divide-y divide-[#e0e3e6]">
            {unassignedMatches.map((item) => {
              const { load, matchedTrucks } = item;
              return (
                <div key={load.id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span className="font-mono font-bold text-[#3e608b]">{load.code}</span>
                        <StatusBadge status={load.status} />
                        <span className="text-[#44474e] tabular-nums">
                          · {load.weightMt} MT · {load.vehicleType}
                        </span>
                      </div>
                      <div className="font-display text-base font-bold text-[#001633]">
                        {load.originCity} → {load.destCity}{' '}
                        <span className="text-xs font-normal text-[#44474e]">
                          ({load.material} · Target {formatINR(load.budgetPaise)})
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {item.latestPendingBid && (
                        <button
                          type="button"
                          onClick={() => openCounterBidModal(load, item.latestPendingBid!)}
                          className="h-9 px-3 rounded-lg border border-[#3e608b] bg-[#f4f8ff] hover:bg-[#e8f0fe] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
                        >
                          Counter ({formatINR(item.latestPendingBid.amountPaise)})
                        </button>
                      )}
                      <Link
                        to={`/loads/${load.id}/negotiate`}
                        className="h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-[#3e608b]" />
                        <span>2-Way Room ({item.bidCount})</span>
                      </Link>
                    </div>
                  </div>

                  {matchedTrucks.length === 0 ? (
                    <div className="p-3.5 rounded bg-[#f7f9fc] border border-[#e0e3e6] text-xs text-[#44474e] flex flex-wrap items-center justify-between gap-2">
                      <span>
                        No unassigned AVAILABLE trucks matched within {load.originCity} right now.
                      </span>
                      <Link
                        to={`/consignor/trucks?city=${encodeURIComponent(load.originCity)}&dest=${encodeURIComponent(load.destCity)}`}
                        className="font-semibold text-[#3e608b] hover:underline"
                      >
                        Search Truck Directory →
                      </Link>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-[#e0e3e6] bg-[#fcfdfe] divide-y divide-[#eef0f3] px-3.5">
                      {matchedTrucks.map((trk) => {
                        const hasPendingBid =
                          Boolean(trk.existingBidId) && trk.existingBidStatus === 'PENDING';
                        const canAccept =
                          hasPendingBid && trk.existingProposedByRole === 'TRANSPORTER';
                        return (
                          <div
                            key={trk.id}
                            className="py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 text-xs"
                          >
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="font-mono font-bold text-[#001633]">
                                  {trk.regNo}
                                </span>
                                <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
                                <span className="font-medium text-[#191c1e]">{trk.category}</span>
                                {trk.wheelsLabel && (
                                  <>
                                    <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
                                    <span className="text-[#44474e]">{trk.wheelsLabel}</span>
                                  </>
                                )}
                                <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
                                <span className="tabular-nums font-semibold text-[#001633]">
                                  {trk.capacityMt} MT
                                </span>
                                <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
                                <span className="font-semibold text-[#3e608b]">{trk.ownerName}</span>
                                <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
                                <span className="font-bold text-[#218653] tabular-nums">
                                  {trk.fitScore}% fit
                                </span>
                              </div>
                              <div className="text-[11px] text-[#44474e] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span>{trk.fitReasons.join(' · ')}</span>
                                {trk.existingBidAmountPaise && (
                                  <>
                                    <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
                                    <span className="font-semibold text-[#001633] tabular-nums">
                                      Active Offer: {formatINR(trk.existingBidAmountPaise)} (
                                      {trk.existingProposedByRole === 'CONSIGNOR'
                                        ? 'Your Quote'
                                        : 'Transporter Bid'}
                                      )
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => navigate(`/loads/${load.id}/negotiate`)}
                                className="h-9 px-3 rounded border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <MessageSquare className="w-3.5 h-3.5 text-[#3e608b]" />
                                <span>2-Way Room</span>
                              </button>
                              {hasPendingBid && trk.existingBidId ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openCounterBidModal(
                                        load,
                                        {
                                          id: trk.existingBidId!,
                                          amountPaise:
                                            trk.existingBidAmountPaise || load.budgetPaise,
                                          advancePercent: trk.existingAdvancePercent,
                                          freeLoadingHours: trk.existingFreeLoadingHours,
                                          detentionRatePerDayPaise:
                                            trk.existingDetentionRatePerDayPaise,
                                          termsChecklist: trk.existingTermsChecklist,
                                          transporterCompanyId: trk.ownerId,
                                          transporterName: trk.ownerName,
                                        },
                                        trk
                                      )
                                    }
                                    className="h-9 px-3 rounded border border-[#3e608b] bg-[#f4f8ff] hover:bg-[#e8f0fe] text-[#001633] text-xs font-semibold cursor-pointer whitespace-nowrap"
                                  >
                                    Counter
                                  </button>
                                  {canAccept && (
                                    <button
                                      type="button"
                                      disabled={acceptingBidId === trk.existingBidId}
                                      onClick={() =>
                                        void handleAcceptBidDirect(
                                          trk.existingBidId!,
                                          trk.existingBidAmountPaise || load.budgetPaise
                                        )
                                      }
                                      className="h-9 px-3 rounded bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                                    >
                                      {acceptingBidId === trk.existingBidId
                                        ? 'Accepting...'
                                        : 'Accept'}
                                    </button>
                                  )}
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => openQuoteTruckModal(load, trk)}
                                  className="h-9 px-3.5 rounded bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                                >
                                  <Gavel className="w-3.5 h-3.5" />
                                  <span>Quote &amp; Bid (2-Way)</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {!loading && (
        <div id="consignor-trip-analytics" className="mt-6 scroll-mt-20">
          <TripAnalyticsPanel
            title="Consignor Trip Analytics & Freight Spend"
            subtitle="Track lane freight economics (₹/km), on-time POD adherence, and active trip telemetry."
            refreshSignal={trips.length + bookings.length}
          />
        </div>
      )}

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

      <BottomSheetModal
        open={Boolean(bidModalState)}
        onClose={() => setBidModalState(null)}
        title={
          bidModalState?.mode === 'QUOTE_TRUCK'
            ? 'Send 2-Way Quote to Matched Truck'
            : 'Counteroffer & Communicate (2-Way)'
        }
        subtitle={
          bidModalState
            ? `${bidModalState.load.code} · ${bidModalState.load.originCity} → ${bidModalState.load.destCity}${
                bidModalState.truck ? ` · ${bidModalState.truck.regNo}` : ''
              }`
            : undefined
        }
        maxWidthClass="sm:max-w-lg"
      >
        {bidModalState && (
          <form onSubmit={handleSubmitBidModal} className="space-y-3.5">
            <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] text-xs space-y-1">
              <div className="font-semibold text-[#001633]">
                {bidModalState.counterpartyName || 'Matched Transporter'}
                {bidModalState.truck ? ` · ${bidModalState.truck.regNo} (${bidModalState.truck.capacityMt} MT)` : ''}
              </div>
              <div className="text-[#44474e] tabular-nums">
                Load Target: {formatINR(bidModalState.load.budgetPaise)} · {bidModalState.load.weightMt} MT ·{' '}
                {bidModalState.load.vehicleType}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Updated Freight Rate (INR)
                </label>
                <div className="flex">
                  <span className="inline-flex items-center px-3 h-10 rounded-l border border-r-0 border-[#c4c6cf] bg-[#f2f4f7] text-xs font-bold">
                    ₹
                  </span>
                  <input
                    type="number"
                    min={1000}
                    required
                    value={modalAmountRupees}
                    onChange={(e) => setModalAmountRupees(e.target.value)}
                    className="flex-1 h-10 px-3 rounded-r border border-[#c4c6cf] text-sm font-semibold tabular-nums"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                    Advance %
                  </label>
                  <div className="flex items-center gap-1">
                    {[10, 15, 25, 50].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setModalAdvancePercent(String(pct))}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border cursor-pointer tabular-nums ${
                          Number(modalAdvancePercent) === pct
                            ? 'bg-[#001633] text-white border-[#001633]'
                            : 'bg-white text-[#44474e] border-[#c4c6cf]'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  min={1}
                  max={100}
                  required
                  value={modalAdvancePercent}
                  onChange={(e) => setModalAdvancePercent(e.target.value)}
                  className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm font-semibold tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-semibold text-[#44474e]">
                    Free Loading (hrs)
                  </label>
                  <div className="flex items-center gap-1">
                    {FREE_HOURS_PRESETS.map((hrs) => (
                      <button
                        key={hrs}
                        type="button"
                        onClick={() => setModalFreeHours(String(hrs))}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border cursor-pointer tabular-nums ${
                          Number(modalFreeHours) === hrs
                            ? 'bg-[#001633] text-white border-[#001633]'
                            : 'bg-white text-[#44474e] border-[#c4c6cf]'
                        }`}
                      >
                        {hrs}h
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  min={2}
                  max={168}
                  required
                  value={modalFreeHours}
                  onChange={(e) => setModalFreeHours(e.target.value)}
                  className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] text-xs font-semibold tabular-nums"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-semibold text-[#44474e]">
                    Detention (₹/day)
                  </label>
                  <div className="flex items-center gap-1">
                    {DETENTION_RUPEES_PRESETS.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setModalDetentionRupees(String(amt))}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border cursor-pointer tabular-nums ${
                          Number(modalDetentionRupees) === amt
                            ? 'bg-[#001633] text-white border-[#001633]'
                            : 'bg-white text-[#44474e] border-[#c4c6cf]'
                        }`}
                      >
                        ₹{(amt / 1000).toFixed(1)}k
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  min={0}
                  max={25000}
                  step={100}
                  required
                  value={modalDetentionRupees}
                  onChange={(e) => setModalDetentionRupees(e.target.value)}
                  className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] text-xs font-semibold tabular-nums"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#44474e]">
                <Clock className="w-3.5 h-3.5 text-[#3e608b]" />
                <span>Quote Validity</span>
              </span>
              <div className="flex items-center gap-1">
                {VALIDITY_PRESETS.map((hrs) => (
                  <button
                    key={hrs}
                    type="button"
                    onClick={() => setModalValidityHours(String(hrs))}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold border cursor-pointer tabular-nums ${
                      Number(modalValidityHours) === hrs
                        ? 'bg-[#001633] text-white border-[#001633]'
                        : 'bg-white text-[#44474e] border-[#c4c6cf]'
                    }`}
                  >
                    {hrs}h
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {TERMS_STAND_OPTIONS.map((term) => {
                const active = modalTerms.includes(term);
                return (
                  <button
                    key={term}
                    type="button"
                    onClick={() =>
                      setModalTerms((prev) =>
                        prev.includes(term) ? prev.filter((x) => x !== term) : [...prev, term]
                      )
                    }
                    aria-pressed={active}
                    className={`text-left px-2.5 py-2 rounded border text-xs flex items-center gap-2 cursor-pointer ${
                      active
                        ? 'bg-[#f4f8ff] border-[#001633] text-[#001633] font-semibold'
                        : 'bg-white border-[#e0e3e6] text-[#44474e]'
                    }`}
                  >
                    <span
                      className={`w-4 h-4 rounded-xs border flex items-center justify-center shrink-0 ${
                        active ? 'bg-[#001633] border-[#001633] text-white' : 'border-[#c4c6cf]'
                      }`}
                    >
                      {active && <Check className="w-3 h-3" />}
                    </span>
                    <span className="leading-snug">{term}</span>
                  </button>
                );
              })}
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Commercial Stand / Note
              </label>
              <input
                type="text"
                value={modalNote}
                onChange={(e) => setModalNote(e.target.value)}
                placeholder="e.g. Gate entry by 9 AM, 24h free detention inclusive"
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Live 2-Way Room Message (Optional)
              </label>
              <input
                type="text"
                value={modalChatText}
                onChange={(e) => setModalChatText(e.target.value)}
                placeholder="Send a direct message into the live negotiation room..."
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const lid = bidModalState.load.id;
                  setBidModalState(null);
                  navigate(`/loads/${lid}/negotiate`);
                }}
                className="h-10 px-3 rounded-lg border border-[#3e608b] text-xs font-semibold text-[#3e608b] hover:bg-[#f4f8ff] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Open Full 2-Way Room</span>
              </button>

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => setBidModalState(null)}
                  className="h-10 px-4 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#001633] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={modalSubmitting}
                  className="h-10 px-4 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {modalSubmitting
                      ? 'Sending...'
                      : bidModalState.mode === 'QUOTE_TRUCK'
                      ? 'Send 2-Way Quote'
                      : 'Send Counteroffer'}
                  </span>
                </button>
              </div>
            </div>
          </form>
        )}
      </BottomSheetModal>

      {/* Floating Quick Actions Menu (FAB) — clears mobile bottom nav & top bar */}
      {quickActionsOpen && (
        <div
          onClick={() => setQuickActionsOpen(false)}
          aria-hidden="true"
          className="fixed inset-0 bg-[#001633]/25 z-[45] no-print"
        />
      )}

      <div className="fixed bottom-[68px] right-4 lg:bottom-6 lg:right-6 z-50 flex flex-col items-end gap-2 no-print">
        {quickActionsOpen && (
          <div
            role="menu"
            aria-label="Consignor Quick Actions"
            className="w-[min(20rem,calc(100vw-2rem))] max-h-[calc(100dvh-200px)] lg:max-h-[calc(100dvh-112px)] bg-white border border-[#c4c6cf] rounded-xl shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="px-3.5 py-2 bg-[#f7f9fc] border-b border-[#e0e3e6] flex items-center justify-between shrink-0">
              <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                Quick Actions
              </span>
              <span className="text-[11px] text-[#74777f]">Loads &amp; Escrow</span>
            </div>
            <div className="divide-y divide-[#eef0f3] overflow-y-auto overscroll-contain">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setQuickActionsOpen(false);
                  navigate('/consignor/post-load');
                }}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#f7f9fc] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-[#001633] text-white flex items-center justify-center shrink-0">
                    <Plus className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#001633]">Post a New Load</div>
                    <div className="text-[11px] text-[#44474e] truncate">
                      Create spot load &amp; start 2-way bidding
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#74777f] shrink-0" />
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setQuickActionsOpen(false);
                  navigate('/consignor/trucks');
                }}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#f7f9fc] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-[#f4f8ff] border border-[#c4c6cf] text-[#001633] flex items-center justify-center shrink-0">
                    <Truck className="w-4 h-4 text-[#3e608b]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#001633]">Find Trucks Near Source</div>
                    <div className="text-[11px] text-[#44474e] truncate">
                      Browse Vahan-verified trucks &amp; quote
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#74777f] shrink-0" />
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setQuickActionsOpen(false);
                  navigate('/bids');
                }}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#f7f9fc] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-[#f4f8ff] border border-[#c4c6cf] text-[#001633] flex items-center justify-center shrink-0">
                    <Gavel className="w-4 h-4 text-[#3e608b]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#001633]">Bid Management Desk</div>
                    <div className="text-[11px] text-[#44474e] truncate tabular-nums">
                      {bidsWaitingCount > 0
                        ? `${bidsWaitingCount} bid(s) waiting for action`
                        : 'Manage all quotes & counteroffers'}
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#74777f] shrink-0" />
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setQuickActionsOpen(false);
                  if (firstUnpaidBooking) {
                    navigate(`/bookings/${firstUnpaidBooking.id}/checkout`);
                  } else {
                    setEscrowModalOpen(true);
                  }
                }}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#f7f9fc] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-[#f4f8ff] border border-[#c4c6cf] text-[#001633] flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-4 h-4 text-[#3e608b]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#001633]">
                      {firstUnpaidBooking ? 'Pay Pending Advance' : 'Escrow Deposits'}
                    </div>
                    <div className="text-[11px] text-[#44474e] truncate tabular-nums">
                      {firstUnpaidBooking
                        ? `${firstUnpaidBooking.code} · ${formatINR(firstUnpaidBooking.advancePaise)} due`
                        : `${escrowHeldBookings.length} secured advance(s)`}
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#74777f] shrink-0" />
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setQuickActionsOpen(false);
                  if (activeLiveTrips.length > 0) {
                    navigate(`/trips/${activeLiveTrips[0].id}`);
                  } else {
                    document.getElementById('consignor-trip-analytics')?.scrollIntoView({
                      behavior: 'smooth',
                      block: 'start',
                    });
                  }
                }}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#f7f9fc] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-[#f4f8ff] border border-[#c4c6cf] text-[#001633] flex items-center justify-center shrink-0">
                    <Navigation className="w-4 h-4 text-[#3e608b]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#001633]">
                      {activeLiveTrips.length > 0 ? 'Track Live Trip' : 'Trip Analytics & SLA'}
                    </div>
                    <div className="text-[11px] text-[#44474e] truncate tabular-nums">
                      {activeLiveTrips.length > 0
                        ? `${activeLiveTrips.length} active trip(s) in transit`
                        : 'View freight spend & POD metrics'}
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#74777f] shrink-0" />
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setQuickActionsOpen(false);
                  setPayoutModalOpen(true);
                }}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#f7f9fc] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-[#f4f8ff] border border-[#c4c6cf] text-[#001633] flex items-center justify-center shrink-0">
                    <Landmark className="w-4 h-4 text-[#3e608b]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#001633]">Refund Bank / UPI</div>
                    <div className="text-[11px] text-[#44474e] truncate">
                      Link Consignor Bank Account &amp; UPI
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#74777f] shrink-0" />
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => setQuickActionsOpen((prev) => !prev)}
          aria-expanded={quickActionsOpen}
          aria-haspopup="menu"
          aria-label="Toggle Consignor Quick Actions Menu"
          className={`h-12 px-4 rounded-xl shadow-[0_10px_28px_rgba(0,22,51,0.28)] border inline-flex items-center gap-2 text-xs sm:text-sm font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
            quickActionsOpen
              ? 'bg-white text-[#001633] border-[#001633]'
              : 'bg-[#001633] hover:bg-[#102b4e] text-white border-white/15'
          }`}
        >
          {quickActionsOpen ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          <span>{quickActionsOpen ? 'Close' : 'Quick Actions'}</span>
        </button>
      </div>

      <PaymentAccountModal
        open={payoutModalOpen}
        onClose={() => setPayoutModalOpen(false)}
        title="Consignor Refund Bank Account / UPI"
        subtitle="Admin sends 100% advance refunds here if a truck breaks down or cancels prior to factory loading."
      />
    </DashboardShell>
  );
}
