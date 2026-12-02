import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Check,
  Clock,
  Download,
  Gavel,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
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
import { PaginationBar } from '../components/PaginationBar';
import { PartnerTruckBidModal, type PartnerTruckTarget } from '../components/PartnerTruckBidModal';
import { KpiStripSkeleton, ListRowsSkeleton } from '../components/Skeleton';
import { StatCard } from '../components/StatCard';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { exportToCsv } from '../lib/csv';
import { useRouter } from '../lib/router';
import {
  formatDateTimeIN,
  formatINR,
  type BidWorkspaceItem,
  type BidWorkspaceResponse,
  type Booking,
  type PartnerTruckBid,
} from '../types';

type StatusFilter = 'ALL' | 'ACTION_REQUIRED' | 'PENDING' | 'ACCEPTED' | 'CLOSED';
type KindFilter = 'ALL' | 'LOAD_BID' | 'PARTNER_TRUCK_BID';
type SortMode = 'ACTION_FIRST' | 'NEWEST' | 'HIGHEST_AMOUNT' | 'EXPIRING_SOON';

const VALID_STATUS_FILTERS: StatusFilter[] = ['ALL', 'ACTION_REQUIRED', 'PENDING', 'ACCEPTED', 'CLOSED'];
const VALID_KIND_FILTERS: KindFilter[] = ['ALL', 'LOAD_BID', 'PARTNER_TRUCK_BID'];
const VALID_SORT_MODES: SortMode[] = ['ACTION_FIRST', 'NEWEST', 'HIGHEST_AMOUNT', 'EXPIRING_SOON'];

function formatCountdown(expiresAt: string | undefined, nowMs: number): {
  label: string;
  urgent: boolean;
  expired: boolean;
} | null {
  if (!expiresAt) return null;
  const target = Date.parse(expiresAt);
  if (!Number.isFinite(target)) return null;
  const diff = target - nowMs;
  if (diff <= 0) {
    return { label: 'Expired', urgent: true, expired: true };
  }
  const totalMins = Math.floor(diff / 60000);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const label = hrs > 0 ? `${hrs}h ${mins}m left` : `${mins}m left`;
  return { label, urgent: diff <= 2 * 3_600_000, expired: false };
}

export function BidManagementPage() {
  const { user } = useAuth();
  const { navigate, search: routeSearch } = useRouter();
  const { pushToast } = useToast();

  const kpisRef = useRef<HTMLDivElement | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const sectionBannerRef = useRef<HTMLDivElement | null>(null);
  const deepLinkedRef = useRef(false);

  const [workspace, setWorkspace] = useState<BidWorkspaceResponse | null>(null);
  const [partnerBids, setPartnerBids] = useState<PartnerTruckBid[]>([]);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [statusFilter, setStatusFilter] = useState<StatusFilter>(() => {
    const raw = new URLSearchParams(window.location.search).get('status')?.toUpperCase() as StatusFilter;
    return VALID_STATUS_FILTERS.includes(raw) ? raw : 'ALL';
  });
  const [kindFilter, setKindFilter] = useState<KindFilter>(() => {
    const raw = new URLSearchParams(window.location.search).get('kind')?.toUpperCase() as KindFilter;
    return VALID_KIND_FILTERS.includes(raw) ? raw : 'ALL';
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>(() => {
    const raw = new URLSearchParams(window.location.search).get('sort')?.toUpperCase() as SortMode;
    return VALID_SORT_MODES.includes(raw) ? raw : 'ACTION_FIRST';
  });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [busyBidId, setBusyBidId] = useState<string | null>(null);

  // Counteroffer modal state
  const [counterItem, setCounterItem] = useState<BidWorkspaceItem | null>(null);
  const [amountRupees, setAmountRupees] = useState('');
  const [advancePercent, setAdvancePercent] = useState('15');
  const [freeLoadingHours, setFreeLoadingHours] = useState('24');
  const [detentionRupees, setDetentionRupees] = useState('2500');
  const [validityHours, setValidityHours] = useState('6');
  const [termsChecklist, setTermsChecklist] = useState<string[]>(['GPS Live Tracking Mandatory']);
  const [note, setNote] = useState('');
  const [submittingCounter, setSubmittingCounter] = useState(false);

  // Partner truck 2-way negotiation modal
  const [partnerModalTarget, setPartnerModalTarget] = useState<{
    truck: PartnerTruckTarget;
    requesterCompanyId?: string;
  } | null>(null);

  const fetchWorkspace = useCallback(async () => {
    try {
      const [ws, pb] = await Promise.all([
        api<BidWorkspaceResponse>('/bids/workspace'),
        user?.role === 'CONSIGNOR'
          ? Promise.resolve([] as PartnerTruckBid[])
          : api<PartnerTruckBid[]>('/partner-truck-bids').catch(() => [] as PartnerTruckBid[]),
      ]);
      setWorkspace(ws);
      setPartnerBids(pb);
    } catch (err) {
      pushToast((err as Error).message || 'Could not load bid workspace.', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast, user?.role]);

  useEffect(() => {
    void fetchWorkspace();
    const es = new EventSource('/api/events');
    const refresh = () => void fetchWorkspace();
    es.addEventListener('bid:new', refresh);
    es.addEventListener('bid:accepted', refresh);
    es.addEventListener('bid:rejected', refresh);
    es.addEventListener('bid:expired', refresh);
    es.addEventListener('truck-bid:new', refresh);
    es.addEventListener('truck-bid:accepted', refresh);
    es.addEventListener('truck-bid:message', refresh);
    return () => es.close();
  }, [fetchWorkspace]);

  const scrollToFilterSection = useCallback((target: 'workspace' | 'section' = 'workspace') => {
    requestAnimationFrame(() => {
      const el =
        target === 'section' && sectionBannerRef.current
          ? sectionBannerRef.current
          : resultsRef.current || document.getElementById('bid-desk-results');
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(routeSearch);
    const nextStatus = params.get('status')?.toUpperCase() as StatusFilter;
    const nextKind = params.get('kind')?.toUpperCase() as KindFilter;
    const nextSort = params.get('sort')?.toUpperCase() as SortMode;
    let hasQueryFilter = false;
    if (VALID_STATUS_FILTERS.includes(nextStatus)) {
      setStatusFilter(nextStatus);
      hasQueryFilter = true;
    }
    if (VALID_KIND_FILTERS.includes(nextKind)) {
      setKindFilter(nextKind);
      hasQueryFilter = true;
    }
    if (VALID_SORT_MODES.includes(nextSort)) {
      setSortMode(nextSort);
      hasQueryFilter = true;
    }
    if (hasQueryFilter) {
      deepLinkedRef.current = true;
      setPage(1);
    }
  }, [routeSearch]);

  useEffect(() => {
    if (!loading && deepLinkedRef.current) {
      deepLinkedRef.current = false;
      scrollToFilterSection('workspace');
    }
  }, [loading, scrollToFilterSection]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const filteredItems = useMemo(() => {
    const items = workspace?.items ?? [];
    const q = searchQuery.trim().toLowerCase();
    const filtered = items.filter((item) => {
      if (statusFilter === 'ACTION_REQUIRED' && !item.actionRequired) return false;
      if (statusFilter === 'PENDING' && item.status !== 'PENDING') return false;
      if (statusFilter === 'ACCEPTED' && item.status !== 'ACCEPTED') return false;
      if (
        statusFilter === 'CLOSED' &&
        item.status !== 'REJECTED' &&
        item.status !== 'EXPIRED'
      ) {
        return false;
      }
      if (kindFilter !== 'ALL' && item.kind !== kindFilter) return false;
      if (q) {
        const haystack = [
          item.loadCode || '',
          item.route,
          item.material || '',
          item.counterpartyName,
          item.vehicleRegNo || '',
          item.vehicleType || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortMode === 'HIGHEST_AMOUNT') return b.amountPaise - a.amountPaise;
      if (sortMode === 'NEWEST') return b.createdAt.localeCompare(a.createdAt);
      if (sortMode === 'EXPIRING_SOON') {
        const ae = a.expiresAt ? Date.parse(a.expiresAt) : Number.MAX_SAFE_INTEGER;
        const be = b.expiresAt ? Date.parse(b.expiresAt) : Number.MAX_SAFE_INTEGER;
        return ae - be;
      }
      if (a.actionRequired !== b.actionRequired) return a.actionRequired ? -1 : 1;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [workspace, statusFilter, kindFilter, searchQuery, sortMode]);

  const pagedItems = useMemo(
    () => filteredItems.slice((page - 1) * pageSize, page * pageSize),
    [filteredItems, page, pageSize]
  );

  const openCounterModal = (item: BidWorkspaceItem) => {
    setCounterItem(item);
    setAmountRupees(String(Math.round(item.amountPaise / 100)));
    setAdvancePercent(String(item.advancePercent || 15));
    setFreeLoadingHours(String(item.freeLoadingHours || 24));
    setDetentionRupees(String(Math.round((item.detentionRatePerDayPaise || 250000) / 100)));
    setValidityHours(String(item.validityHours || 6));
    setTermsChecklist(
      item.termsChecklist?.length ? [...item.termsChecklist] : ['GPS Live Tracking Mandatory']
    );
    setNote('');
  };

  const handleSubmitCounter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!counterItem) return;
    const paise = Math.round(Number(amountRupees) * 100);
    if (!Number.isInteger(paise) || paise <= 0) {
      pushToast('Enter a valid freight rate in INR.', 'error');
      return;
    }
    setSubmittingCounter(true);
    try {
      const endpoint =
        counterItem.kind === 'PARTNER_TRUCK_BID'
          ? `/partner-truck-bids/${counterItem.bidId}/counter`
          : `/bids/${counterItem.bidId}/counter`;
      await api(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: paise,
          advancePercent: Number(advancePercent),
          freeLoadingHours: Number(freeLoadingHours),
          detentionRatePerDayPaise: Math.round(Number(detentionRupees) * 100),
          validityHours: Number(validityHours),
          termsChecklist,
          note: note.trim() || undefined,
        }),
      });
      pushToast(`Counteroffer ${formatINR(paise)} sent to ${counterItem.counterpartyName}.`, 'success');
      setCounterItem(null);
      await fetchWorkspace();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSubmittingCounter(false);
    }
  };

  const handleAccept = async (item: BidWorkspaceItem) => {
    setBusyBidId(item.bidId);
    try {
      if (item.kind === 'PARTNER_TRUCK_BID') {
        await api(`/partner-truck-bids/${item.bidId}/accept`, { method: 'POST' });
        pushToast(`Partner truck offer accepted for ${item.vehicleRegNo || item.route}.`, 'success');
      } else {
        const res = await api<{ booking: Booking }>(`/bids/${item.bidId}/accept`, {
          method: 'POST',
        });
        pushToast(`Offer accepted at ${formatINR(item.amountPaise)} (${res.booking.code}).`, 'success');
        if (user?.role === 'CONSIGNOR' && res.booking?.id) {
          navigate(`/bookings/${res.booking.id}/checkout`);
          return;
        }
      }
      await fetchWorkspace();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusyBidId(null);
    }
  };

  const handleReject = async (item: BidWorkspaceItem) => {
    if (item.kind !== 'LOAD_BID') return;
    setBusyBidId(item.bidId);
    try {
      await api(`/bids/${item.bidId}/reject`, { method: 'POST' });
      pushToast(`Offer declined for ${item.loadCode || item.route}.`, 'info');
      await fetchWorkspace();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusyBidId(null);
    }
  };

  const handleOpenRoom = (item: BidWorkspaceItem) => {
    if (item.kind === 'LOAD_BID' && item.loadId) {
      navigate(`/loads/${item.loadId}/negotiate`);
      return;
    }
    const rawPb = partnerBids.find((pb) => pb.id === item.bidId);
    setPartnerModalTarget({
      truck: {
        id: rawPb?.vehicleId || item.vehicleId || item.bidId,
        regNo: rawPb?.vehicleRegNo || item.vehicleRegNo || 'Partner Truck',
        category: rawPb?.vehicleCategory || item.vehicleCategory || item.vehicleType || 'Fleet Truck',
        capacityMt: rawPb?.vehicleCapacityMt || item.weightMt || 25,
        ownerId: rawPb?.ownerCompanyId || item.counterpartyCompanyId,
        ownerName: rawPb?.ownerName || item.counterpartyName,
        availableCity: item.originCity,
        preferredDest: item.destCity,
        indicativeRatePaise: item.amountPaise,
      },
      requesterCompanyId: rawPb?.requesterCompanyId,
    });
  };

  const handleExportCsv = () => {
    if (filteredItems.length === 0) {
      pushToast('No bids to export.', 'info');
      return;
    }
    exportToCsv(
      'bid-management-desk.csv',
      [
        'Kind',
        'Load / Vehicle',
        'Route',
        'Counterparty',
        'Offer (INR)',
        'Status',
        'Action Required',
        'Advance (%)',
        'Free Loading (hrs)',
        'Detention / Day (INR)',
        'Expires At',
        'Created At',
      ],
      filteredItems.map((i) => [
        i.kind,
        i.loadCode || i.vehicleRegNo || i.bidId,
        i.route,
        i.counterpartyName,
        (i.amountPaise / 100).toFixed(2),
        i.status,
        i.actionRequired ? 'Yes' : 'No',
        i.advancePercent,
        i.freeLoadingHours,
        (i.detentionRatePerDayPaise / 100).toFixed(2),
        i.expiresAt || '',
        i.createdAt,
      ])
    );
    pushToast(`Exported ${filteredItems.length} bid record(s) to CSV.`, 'success');
  };

  const summary = workspace?.summary;

  const activeSectionMeta = useMemo(() => {
    if (statusFilter === 'ACTION_REQUIRED') {
      return {
        title: 'Action Required · Counteroffers Awaiting Your Reply',
        subtitle: 'Accept, counter, or open the 2-way room to respond before validity locks expire.',
      };
    }
    if (statusFilter === 'PENDING' && sortMode === 'EXPIRING_SOON') {
      return {
        title: 'Expiring Within 2h · Urgent Pending Pipeline',
        subtitle: 'Sorted by earliest quote validity deadline so urgent negotiations stay at the top.',
      };
    }
    if (statusFilter === 'PENDING') {
      return {
        title: 'Pending Pipeline · Active Negotiations',
        subtitle: 'All open spot freight bids and partner truck offers currently in 2-way negotiation.',
      };
    }
    if (statusFilter === 'ACCEPTED') {
      return {
        title: 'Accepted Offers · Confirmed Deals',
        subtitle: 'Agreed quotes ready for dispatch assignment or escrow settlement.',
      };
    }
    if (statusFilter === 'CLOSED') {
      return {
        title: 'Closed Negotiations · Declined & Expired',
        subtitle: 'Historical quotes that were declined or exceeded their validity timer.',
      };
    }
    return {
      title: 'All Negotiations & Quote Pipeline',
      subtitle: 'Action-required counteroffers are prioritized at the top.',
    };
  }, [statusFilter, sortMode]);

  return (
    <DashboardShell
      title="Bid Management Desk"
      subtitle="Unified 2-way negotiation control center across spot freight quotes and partner truck offers."
      actions={
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => void fetchWorkspace()}
            className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#3e608b]" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Bids CSV</span>
          </button>
        </div>
      }
    >
      {loading && !summary ? (
        <div className="mb-6">
          <KpiStripSkeleton count={4} />
        </div>
      ) : summary ? (
        <div
          id="bid-desk-kpis"
          ref={kpisRef}
          className="scroll-mt-20 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6"
        >
          <StatCard
            label="Action Required"
            value={summary.actionRequiredCount}
            subtext="Counteroffers awaiting your reply"
            tone={summary.actionRequiredCount > 0 ? 'amber' : 'default'}
            active={statusFilter === 'ACTION_REQUIRED'}
            actionLabel={statusFilter === 'ACTION_REQUIRED' ? 'Viewing' : 'Filter'}
            onClick={() => {
              setStatusFilter((prev) => (prev === 'ACTION_REQUIRED' ? 'ALL' : 'ACTION_REQUIRED'));
              if (sortMode === 'EXPIRING_SOON') setSortMode('ACTION_FIRST');
              setPage(1);
              scrollToFilterSection('workspace');
            }}
          />
          <StatCard
            label="Pending Pipeline"
            value={formatINR(summary.activePipelinePaise)}
            subtext={`${summary.pendingCount} open negotiation(s)`}
            active={statusFilter === 'PENDING' && sortMode !== 'EXPIRING_SOON'}
            actionLabel={
              statusFilter === 'PENDING' && sortMode !== 'EXPIRING_SOON' ? 'Viewing' : 'View'
            }
            onClick={() => {
              const isCurrentlyPending =
                statusFilter === 'PENDING' && sortMode !== 'EXPIRING_SOON';
              setStatusFilter(isCurrentlyPending ? 'ALL' : 'PENDING');
              setSortMode('ACTION_FIRST');
              setPage(1);
              scrollToFilterSection('workspace');
            }}
          />
          <StatCard
            label="Expiring Within 2h"
            value={summary.expiringSoonCount}
            subtext="Validity lock closing soon"
            tone={summary.expiringSoonCount > 0 ? 'amber' : 'default'}
            active={statusFilter === 'PENDING' && sortMode === 'EXPIRING_SOON'}
            actionLabel={
              statusFilter === 'PENDING' && sortMode === 'EXPIRING_SOON'
                ? 'Viewing'
                : 'Sort Urgent'
            }
            onClick={() => {
              setStatusFilter('PENDING');
              setSortMode('EXPIRING_SOON');
              setPage(1);
              scrollToFilterSection('workspace');
            }}
          />
          <StatCard
            label="Win Rate & Accepted"
            value={summary.winRatePct !== null ? `${summary.winRatePct}%` : `${summary.acceptedCount}`}
            subtext={`${summary.acceptedCount} accepted · ${summary.rejectedOrExpiredCount} closed`}
            tone="green"
            active={statusFilter === 'ACCEPTED'}
            actionLabel={statusFilter === 'ACCEPTED' ? 'Viewing' : 'Accepted'}
            onClick={() => {
              setStatusFilter((prev) => (prev === 'ACCEPTED' ? 'ALL' : 'ACCEPTED'));
              if (sortMode === 'EXPIRING_SOON') setSortMode('ACTION_FIRST');
              setPage(1);
              scrollToFilterSection('workspace');
            }}
          />
        </div>
      ) : null}

      <div
        id="bid-desk-results"
        ref={resultsRef}
        className="scroll-mt-20 bg-white border border-[#e0e3e6] rounded-lg overflow-hidden"
      >
        {/* Filter & Search Toolbar */}
        <div className="p-4 border-b border-[#e0e3e6] space-y-3 bg-[#f7f9fc]">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap">
              {(
                [
                  { id: 'ALL', label: `All (${workspace?.summary.totalCount ?? 0})` },
                  {
                    id: 'ACTION_REQUIRED',
                    label: `Action Needed (${workspace?.summary.actionRequiredCount ?? 0})`,
                  },
                  { id: 'PENDING', label: `Pending (${workspace?.summary.pendingCount ?? 0})` },
                  { id: 'ACCEPTED', label: `Accepted (${workspace?.summary.acceptedCount ?? 0})` },
                  {
                    id: 'CLOSED',
                    label: `Closed (${workspace?.summary.rejectedOrExpiredCount ?? 0})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setStatusFilter(tab.id);
                    if (tab.id !== 'PENDING' && sortMode === 'EXPIRING_SOON') {
                      setSortMode('ACTION_FIRST');
                    }
                    setPage(1);
                    scrollToFilterSection('section');
                  }}
                  className={`h-9 px-3 rounded-lg border text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                    statusFilter === tab.id
                      ? 'bg-[#001633] text-white border-[#001633]'
                      : 'bg-white text-[#44474e] border-[#c4c6cf] hover:text-[#001633]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {user?.role !== 'CONSIGNOR' && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {(
                  [
                    { id: 'ALL', label: 'All Types' },
                    { id: 'LOAD_BID', label: 'Load Bids' },
                    { id: 'PARTNER_TRUCK_BID', label: 'Partner Trucks' },
                  ] as const
                ).map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    onClick={() => {
                      setKindFilter(k.id);
                      setPage(1);
                      scrollToFilterSection('section');
                    }}
                    className={`h-8 px-2.5 rounded border text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                      kindFilter === k.id
                        ? 'bg-[#d5e3ff] text-[#001633] border-[#3e608b]'
                        : 'bg-white text-[#44474e] border-[#c4c6cf]'
                    }`}
                  >
                    {k.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-[#74777f] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search load code, corridor city, counterparty, or truck reg..."
                className="w-full h-10 pl-9 pr-3 rounded-lg border border-[#c4c6cf] bg-white text-xs sm:text-sm text-[#001633]"
              />
            </div>

            <select
              value={sortMode}
              onChange={(e) => {
                setSortMode(e.target.value as SortMode);
                scrollToFilterSection('section');
              }}
              aria-label="Sort bids"
              className="h-10 px-3 rounded-lg border border-[#c4c6cf] bg-white text-xs font-semibold text-[#001633]"
            >
              <option value="ACTION_FIRST">Sort: Action Required First</option>
              <option value="EXPIRING_SOON">Sort: Expiring Soonest</option>
              <option value="HIGHEST_AMOUNT">Sort: Highest Offer (₹)</option>
              <option value="NEWEST">Sort: Newest Quotes</option>
            </select>
          </div>
        </div>

        {/* Active Section Header Banner */}
        <div
          id="bid-desk-section-header"
          ref={sectionBannerRef}
          className="scroll-mt-20 px-4 py-3 bg-[#f4f8ff] border-b border-[#d5e3ff] flex flex-wrap items-center justify-between gap-2"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-sm font-bold text-[#001633]">
                {activeSectionMeta.title}
              </h2>
              <span className="text-xs font-semibold text-[#3e608b] tabular-nums">
                ({filteredItems.length})
              </span>
            </div>
            <p className="text-[11px] text-[#44474e] mt-0.5">{activeSectionMeta.subtitle}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {(statusFilter !== 'ALL' || kindFilter !== 'ALL' || searchQuery.trim()) && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('ALL');
                  setKindFilter('ALL');
                  setSearchQuery('');
                  setSortMode('ACTION_FIRST');
                  setPage(1);
                }}
                className="h-8 px-2.5 rounded border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[11px] font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
              >
                Show All
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                kpisRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[11px] font-semibold text-[#3e608b] cursor-pointer whitespace-nowrap"
            >
              <ArrowUp className="w-3 h-3" />
              <span>Summary</span>
            </button>
          </div>
        </div>

        {/* Workspace Rows */}
        {loading ? (
          <ListRowsSkeleton rows={5} />
        ) : pagedItems.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Gavel className="w-7 h-7 text-[#74777f] mx-auto" />
            <div className="font-display text-base font-bold text-[#001633]">
              No matching bids in this view
            </div>
            <p className="text-xs text-[#44474e] max-w-md mx-auto">
              Adjust status filters or browse live freight loads and partner trucks to initiate new 2-way negotiations.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#e0e3e6]">
            {pagedItems.map((item) => {
              const countdown =
                item.status === 'PENDING' ? formatCountdown(item.expiresAt, nowMs) : null;
              const canMutate = item.kind === 'PARTNER_TRUCK_BID' || user?.role !== 'ADMIN';
              const isBusy = busyBidId === item.bidId;
              const deltaPaise =
                item.targetBudgetPaise && item.targetBudgetPaise > 0
                  ? item.amountPaise - item.targetBudgetPaise
                  : null;

              return (
                <div
                  key={`${item.kind}-${item.bidId}`}
                  className={`p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 hover:bg-[#fcfdfe] transition-colors ${
                    item.actionRequired ? 'border-l-[3px] border-l-[#da7912]' : ''
                  }`}
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <span className="font-mono font-bold text-[#001633]">
                        {item.loadCode || item.vehicleRegNo || item.bidId}
                      </span>
                      <StatusBadge status={item.status} />
                      <span className="text-[#74777f]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-semibold text-[#3e608b]">
                        {item.kind === 'PARTNER_TRUCK_BID' ? 'Partner Truck Offer' : 'Spot Load Bid'}
                      </span>
                      {item.actionRequired ? (
                        <span className="font-bold text-[#b55f06]">
                          · Action Needed (Counterparty Offer)
                        </span>
                      ) : item.status === 'PENDING' ? (
                        <span className="text-[#44474e]">· Awaiting {item.counterpartyName}</span>
                      ) : null}
                      {countdown && (
                        <span
                          className={`inline-flex items-center gap-1 font-mono tabular-nums ${
                            countdown.urgent ? 'text-[#ba1a1a] font-bold' : 'text-[#44474e]'
                          }`}
                        >
                          · <Clock className="w-3 h-3" /> {countdown.label}
                        </span>
                      )}
                    </div>

                    <div className="font-display text-base font-bold text-[#001633]">
                      {item.route}
                      {item.weightMt ? ` · ${item.weightMt} MT` : ''}
                      {item.material ? ` · ${item.material}` : ''}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#44474e] tabular-nums">
                      <span>
                        Counterparty:{' '}
                        <strong className="text-[#001633]">{item.counterpartyName}</strong>
                      </span>
                      {item.vehicleRegNo && (
                        <span>
                          Truck: <strong className="font-mono text-[#001633]">{item.vehicleRegNo}</strong>
                        </span>
                      )}
                      <span>
                        {item.advancePercent}% adv · {item.freeLoadingHours}h free ·{' '}
                        {formatINR(item.detentionRatePerDayPaise)}/day detention
                      </span>
                    </div>

                    {item.note && (
                      <p className="text-xs text-[#44474e] italic">“{item.note}”</p>
                    )}

                    <div className="text-[11px] text-[#74777f] tabular-nums">
                      Updated {formatDateTimeIN(item.createdAt)}
                      {item.termsChecklist?.length
                        ? ` · Terms: ${item.termsChecklist.slice(0, 3).join(', ')}`
                        : ''}
                    </div>
                  </div>

                  {/* Right Offer Value & Actions */}
                  <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end justify-between gap-3 shrink-0">
                    <div className="text-left lg:text-right">
                      <div className="font-display text-xl font-bold text-[#001633] tabular-nums">
                        {formatINR(item.amountPaise)}
                      </div>
                      {item.targetBudgetPaise && deltaPaise !== null && (
                        <div className="text-[11px] text-[#44474e] tabular-nums">
                          Target {formatINR(item.targetBudgetPaise)} (
                          <span
                            className={
                              deltaPaise <= 0 ? 'text-[#218653] font-semibold' : 'text-[#b55f06] font-semibold'
                            }
                          >
                            {deltaPaise >= 0 ? '+' : ''}
                            {formatINR(deltaPaise)}
                          </span>
                          )
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {item.status === 'PENDING' && item.actionRequired && canMutate && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAccept(item)}
                          className="h-9 px-3 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Accept</span>
                        </button>
                      )}

                      {item.status === 'PENDING' && canMutate && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openCounterModal(item)}
                          className="h-9 px-3 rounded-lg border border-[#3e608b] bg-[#f4f8ff] hover:bg-[#e8f0fe] text-[#001633] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50"
                        >
                          <Send className="w-3.5 h-3.5 text-[#3e608b]" />
                          <span>Counter</span>
                        </button>
                      )}

                      {item.kind === 'LOAD_BID' &&
                        item.status === 'PENDING' &&
                        user?.role !== 'ADMIN' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleReject(item)}
                            className="h-9 px-2.5 rounded-lg border border-[#f2b8b5] bg-white hover:bg-[#ffdad6]/40 text-[#ba1a1a] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Decline</span>
                          </button>
                        )}

                      <button
                        type="button"
                        onClick={() => handleOpenRoom(item)}
                        className="h-9 px-3 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>2-Way Room</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {filteredItems.length > 0 && (
          <PaginationBar
            totalItems={filteredItems.length}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(next) => {
              setPageSize(next);
              setPage(1);
            }}
            itemLabel="bids"
          />
        )}
      </div>

      {/* Inline Counteroffer Modal */}
      <BottomSheetModal
        open={Boolean(counterItem)}
        onClose={() => setCounterItem(null)}
        title="Send Counteroffer"
        subtitle={
          counterItem
            ? `${counterItem.loadCode || counterItem.vehicleRegNo || ''} · ${counterItem.route} · ${counterItem.counterpartyName}`
            : undefined
        }
      >
        {counterItem && (
          <form onSubmit={handleSubmitCounter} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Counteroffer Rate (INR)
                </label>
                <div className="flex">
                  <span className="inline-flex items-center px-3 h-11 rounded-l border border-r-0 border-[#c4c6cf] bg-[#f2f4f7] text-xs font-bold">
                    ₹
                  </span>
                  <input
                    type="number"
                    required
                    min={1000}
                    step={500}
                    value={amountRupees}
                    onChange={(e) => setAmountRupees(e.target.value)}
                    className="w-full h-11 px-3 rounded-r border border-[#c4c6cf] text-sm font-semibold tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Escrow Advance (%)
                </label>
                <select
                  value={advancePercent}
                  onChange={(e) => setAdvancePercent(e.target.value)}
                  className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm bg-white"
                >
                  {[10, 15, 20, 25, 30, 50].map((pct) => (
                    <option key={pct} value={String(pct)}>
                      {pct}% Advance
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Free Loading
                </label>
                <select
                  value={freeLoadingHours}
                  onChange={(e) => setFreeLoadingHours(e.target.value)}
                  className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] text-xs bg-white"
                >
                  {FREE_HOURS_PRESETS.map((h) => (
                    <option key={h} value={String(h)}>
                      {h} hrs
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Detention / Day
                </label>
                <select
                  value={detentionRupees}
                  onChange={(e) => setDetentionRupees(e.target.value)}
                  className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] text-xs bg-white"
                >
                  {DETENTION_RUPEES_PRESETS.map((r) => (
                    <option key={r} value={String(r)}>
                      ₹{r.toLocaleString('en-IN')}/day
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Quote Validity
                </label>
                <select
                  value={validityHours}
                  onChange={(e) => setValidityHours(e.target.value)}
                  className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] text-xs bg-white"
                >
                  {VALIDITY_PRESETS.map((h) => (
                    <option key={h} value={String(h)}>
                      {h} hrs
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                Standard Corridor Terms
              </div>
              <div className="flex flex-wrap gap-1.5">
                {TERMS_STAND_OPTIONS.map((term) => {
                  const active = termsChecklist.includes(term);
                  return (
                    <button
                      key={term}
                      type="button"
                      onClick={() =>
                        setTermsChecklist((prev) =>
                          active ? prev.filter((x) => x !== term) : [...prev, term]
                        )
                      }
                      className={`px-2.5 py-1.5 rounded border text-xs font-semibold cursor-pointer ${
                        active
                          ? 'bg-[#001633] text-white border-[#001633]'
                          : 'bg-[#f7f9fc] text-[#44474e] border-[#c4c6cf]'
                      }`}
                    >
                      {term}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Counteroffer Note (Optional)
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Ready for gate-in by 6 PM with clean tarpaulin"
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-xs"
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setCounterItem(null)}
                className="w-full sm:w-auto px-4 h-11 sm:h-10 rounded-lg border border-[#c4c6cf] text-sm font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingCounter}
                className="w-full sm:w-auto px-5 h-11 sm:h-10 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                {submittingCounter ? 'Sending...' : 'Send Counteroffer'}
              </button>
            </div>
          </form>
        )}
      </BottomSheetModal>

      <PartnerTruckBidModal
        open={Boolean(partnerModalTarget)}
        truck={partnerModalTarget?.truck ?? null}
        requesterCompanyId={partnerModalTarget?.requesterCompanyId}
        onClose={() => setPartnerModalTarget(null)}
        onUpdated={() => void fetchWorkspace()}
      />
    </DashboardShell>
  );
}
