import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ChevronRight,
  Download,
  Gavel,
  IdCard,
  Landmark,
  MessageSquare,
  Plus,
  Search,
  Truck,
  UserPlus,
  X,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { DocumentExpiryAlertsBanner } from '../components/DocumentExpiryAlertsBanner';
import { PlaceBidModal } from '../components/FreightBidPanel';
import { MarketHeatMapCard } from '../components/MarketHeatMapCard';
import { NotificationsPanel } from '../components/NotificationsPanel';
import { PaginationBar } from '../components/PaginationBar';
import { PaymentAccountModal } from '../components/PaymentAccountModal';
import {
  PartnerTruckBidModal,
  truckToPartnerTarget,
  type PartnerTruckTarget,
} from '../components/PartnerTruckBidModal';
import { RegisterDriverModal } from '../components/RegisterDriverModal';
import { RegisterVehicleModal } from '../components/RegisterVehicleModal';
import { KpiStripSkeleton, ListRowsSkeleton } from '../components/Skeleton';
import { StatCard } from '../components/StatCard';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import {
  RecommendedTrucksInline,
  TransporterLoadFinder,
} from '../components/TransporterLoadFinder';
import { SmartRouteHistoryPanel } from '../components/SmartRouteHistoryPanel';
import { TripAnalyticsPanel } from '../components/TripAnalyticsPanel';
import { TripProgressBar } from '../components/TripProgressBar';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';
import { exportToCsv } from '../lib/csv';
import { Link, useRouter } from '../lib/router';
import {
  daysUntil,
  formatINR,
  type Booking,
  type Driver,
  type Load,
  type LoadRecommendedTruck,
  type MarketHeatMapData,
  type PartnerTruckBid,
  type RecommendedLoad,
  type RoutePreference,
  type Trip,
  type Vehicle,
} from '../types';

export function TransporterDashboard() {
  const { user } = useAuth();
  const { navigate } = useRouter();
  const { pushToast } = useToast();
  const { t } = useI18n();

  const [tab, setTab] = useState<'bids' | 'active' | 'completed' | 'analytics' | 'history'>('active');
  const [loads, setLoads] = useState<Load[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [recommended, setRecommended] = useState<RecommendedLoad[]>([]);
  const [partnerBids, setPartnerBids] = useState<PartnerTruckBid[]>([]);
  const [routePref, setRoutePref] = useState<RoutePreference | null>(null);
  const [heatMap, setHeatMap] = useState<MarketHeatMapData | null>(null);
  const [heatLoading, setHeatLoading] = useState(true);
  const [heatError, setHeatError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [addVehicleOpen, setAddVehicleOpen] = useState(false);
  const [addDriverOpen, setAddDriverOpen] = useState(false);
  const [quickActionsOpen, setQuickActionsOpen] = useState(false);
  const [fleetModalOpen, setFleetModalOpen] = useState(false);
  const [balanceModalOpen, setBalanceModalOpen] = useState(false);
  const [payoutModalOpen, setPayoutModalOpen] = useState(false);
  const [bidLoad, setBidLoad] = useState<Load | null>(null);
  const [bidDefaultVehicleId, setBidDefaultVehicleId] = useState<string | undefined>(undefined);
  const [partnerBidTarget, setPartnerBidTarget] = useState<{
    truck: PartnerTruckTarget;
    load?: Load | null;
    requesterCompanyId?: string;
  } | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const scrollToOpsPanel = useCallback(() => {
    requestAnimationFrame(() => {
      document.getElementById('transporter-ops-panel')?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    });
  }, []);

  const loadHeatMap = useCallback(async () => {
    setHeatLoading(true);
    setHeatError(null);
    try {
      const data = await api<MarketHeatMapData>('/transporter/market-heatmap');
      setHeatMap(data);
    } catch (err) {
      setHeatError((err as Error).message);
    } finally {
      setHeatLoading(false);
    }
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [l, b, v, d, tr, rec, pref, pb] = await Promise.all([
        api<Load[]>('/loads'),
        api<Booking[]>('/bookings'),
        api<Vehicle[]>('/vehicles'),
        api<Driver[]>('/drivers'),
        api<Trip[]>('/trips'),
        api<RecommendedLoad[]>('/transporter/recommended-loads').catch(() => [] as RecommendedLoad[]),
        api<RoutePreference>('/transporter/route-preferences').catch(() => null),
        api<PartnerTruckBid[]>('/partner-truck-bids').catch(() => [] as PartnerTruckBid[]),
      ]);
      setLoads(l);
      setBookings(b);
      setVehicles(v);
      setDrivers(d);
      setTrips(tr);
      setRecommended(rec);
      setRoutePref(pref);
      setPartnerBids(pb);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadAll();
    void loadHeatMap();
    const es = new EventSource('/api/events');
    const refreshDash = () => {
      void loadAll();
      void loadHeatMap();
    };
    es.addEventListener('load:new', refreshDash);
    es.addEventListener('load:engaged', refreshDash);
    es.addEventListener('booking:updated', refreshDash);
    es.addEventListener('bid:new', () => void loadAll());
    es.addEventListener('bid:accepted', () => void loadAll());
    es.addEventListener('bid:rejected', () => void loadAll());
    es.addEventListener('bid:expired', () => void loadAll());
    es.addEventListener('truck-bid:new', () => void loadAll());
    es.addEventListener('truck-bid:accepted', () => void loadAll());
    es.addEventListener('truck-bid:message', () => void loadAll());
    return () => es.close();
  }, [loadAll, loadHeatMap]);

  useEffect(() => {
    if (!quickActionsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQuickActionsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [quickActionsOpen]);

  const activeTrips = useMemo(() => trips.filter((t) => !t.deliveredAt), [trips]);
  const completedTrips = useMemo(() => trips.filter((t) => Boolean(t.deliveredAt)), [trips]);
  const openBids = useMemo(() => loads.filter((l) => l.myLatestBid), [loads]);
  const availableFleet = vehicles.filter((v) => v.kyc === 'APPROVED');
  const verifiedDrivers = drivers.filter((d) => d.status === 'VERIFIED');
  const pendingPayoutBookings = useMemo(
    () => bookings.filter((b) => b.advancePaid && !b.balanceReleased),
    [bookings]
  );
  const pendingPayoutPaise = pendingPayoutBookings.reduce((s, b) => s + b.balancePaise, 0);

  const currentTotal =
    tab === 'active'
      ? activeTrips.length
      : tab === 'bids'
      ? openBids.length
      : completedTrips.length;

  const pagedActive = useMemo(
    () => activeTrips.slice((page - 1) * pageSize, page * pageSize),
    [activeTrips, page, pageSize]
  );
  const pagedBids = useMemo(
    () => openBids.slice((page - 1) * pageSize, page * pageSize),
    [openBids, page, pageSize]
  );
  const pagedCompleted = useMemo(
    () => completedTrips.slice((page - 1) * pageSize, page * pageSize),
    [completedTrips, page, pageSize]
  );

  const handleExportCsv = () => {
    if (tab === 'bids') {
      if (openBids.length === 0) {
        pushToast('No bids to export.', 'info');
        return;
      }
      exportToCsv(
        'transporter-bids.csv',
        ['Load Code', 'Origin', 'Destination', 'Material', 'Weight (MT)', 'Latest Bid (INR)', 'Bid Status'],
        openBids.map((l) => [
          l.code,
          l.originCity,
          l.destCity,
          l.material,
          l.weightMt,
          ((l.myLatestBid?.amountPaise ?? 0) / 100).toFixed(2),
          l.myLatestBid?.status ?? l.status,
        ])
      );
      pushToast(`Exported ${openBids.length} bid(s) to CSV.`, 'success');
      return;
    }

    const list = tab === 'active' ? activeTrips : completedTrips;
    if (tab === 'analytics') {
      pushToast('Use the Export CSV button inside Trip Analytics for corridor metrics.', 'info');
      return;
    }
    if (list.length === 0) {
      pushToast(`No ${tab} trips to export.`, 'info');
      return;
    }
    exportToCsv(
      `transporter-${tab}-trips.csv`,
      ['Trip ID', 'Load Code', 'Origin', 'Destination', 'Vehicle Reg No', 'Status', 'ETA / Receiver'],
      list.map((t) => [
        t.id,
        t.load?.code ?? '',
        t.load?.originCity ?? '',
        t.load?.destCity ?? '',
        t.vehicle?.regNo ?? '',
        t.load?.status ?? (t.deliveredAt ? 'DELIVERED' : 'IN_TRANSIT'),
        t.deliveredAt ? t.receiverName || 'Verified POD' : t.etaText,
      ])
    );
    pushToast(`Exported ${list.length} ${tab} trip(s) to CSV.`, 'success');
  };

  return (
    <DashboardShell
      title={t('transporter.title')}
      subtitle={t('transporter.subtitle')}
      actions={
        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => setAddVehicleOpen(true)}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg border border-[#001633] bg-white hover:bg-[#f7f9fc] text-[#001633] text-sm font-semibold cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4 text-[#001633]" />
            <span>{t('transporter.addVehicleBtn', 'Add Vehicle')}</span>
          </button>
          <Link
            to="/transporter/drivers"
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f7f9fc] text-[#001633] text-sm font-semibold whitespace-nowrap"
          >
            <IdCard className="w-4 h-4 text-[#3e608b]" />
            <span>{t('nav.transporter.drivers')}</span>
          </Link>
          <Link
            to="/transporter/dispatch"
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f7f9fc] text-[#001633] text-sm font-semibold whitespace-nowrap"
          >
            <Truck className="w-4 h-4 text-[#3e608b]" />
            <span>{t('transporter.dispatchBtn', 'Dispatch Fleet')}</span>
          </Link>
          <Link
            to="/consignor/trucks"
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f7f9fc] text-[#001633] text-sm font-semibold whitespace-nowrap"
          >
            <Search className="w-4 h-4 text-[#3e608b]" />
            <span>Find Trucks</span>
          </Link>
          <Link
            to="/transporter/loads"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold whitespace-nowrap shrink-0"
          >
            <Search className="w-4 h-4" />
            <span>{t('transporter.bidLoadsBtn', 'Find Loads')}</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      }
    >
      <TransporterLoadFinder
        defaultOrigin={routePref?.primaryOriginCity || routePref?.originCities?.[0] || ''}
        defaultDest={routePref?.primaryDestCity || routePref?.destCities?.[0] || ''}
        onBidLoad={(l) => setBidLoad(l)}
      />

      {loading ? (
        <div className="mb-6">
          <KpiStripSkeleton count={4} />
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <StatCard
            label="Active Trips"
            value={activeTrips.length}
            subtext="Dispatched or in transit"
            active={tab === 'active'}
            actionLabel="View Trips"
            onClick={() => {
              setTab('active');
              setPage(1);
              scrollToOpsPanel();
            }}
          />
          <StatCard
            label="Open Bids"
            value={openBids.length + partnerBids.length}
            subtext="Active load & partner truck negotiations"
            active={tab === 'bids'}
            actionLabel="View Bids"
            onClick={() => {
              setTab('bids');
              setPage(1);
              scrollToOpsPanel();
            }}
          />
          <StatCard
            label="Fleet & DL Ready"
            value={availableFleet.length}
            subtext={`${verifiedDrivers.length}/${drivers.length} drivers DL verified`}
            tone="green"
            actionLabel="Details"
            onClick={() => setFleetModalOpen(true)}
          />
          <StatCard
            label="Balance Pending"
            value={formatINR(pendingPayoutPaise)}
            subtext="Remaining balance held until POD"
            tone="amber"
            actionLabel="Breakdown"
            onClick={() => setBalanceModalOpen(true)}
          />
        </div>
      )}

      {!loading && <DocumentExpiryAlertsBanner refreshKey={vehicles.length + drivers.length} />}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start mb-6">
        {/* Main Tabbed View */}
        <div
          id="transporter-ops-panel"
          className="lg:col-span-8 bg-white border border-[#e0e3e6] rounded-lg overflow-hidden scroll-mt-20"
        >
          <div className="px-4 pt-3 border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 overflow-x-auto">
              {[
                { id: 'active', label: `Active Trips (${activeTrips.length})` },
                { id: 'bids', label: `My Bids (${openBids.length + partnerBids.length})` },
                { id: 'completed', label: `Completed (${completedTrips.length})` },
                { id: 'analytics', label: 'Trip Analytics' },
                { id: 'history', label: 'Route History' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTab(t.id as 'bids' | 'active' | 'completed' | 'analytics' | 'history');
                    setPage(1);
                    if (window.innerWidth < 1024) {
                      scrollToOpsPanel();
                    }
                  }}
                  className={`px-3.5 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    tab === t.id
                      ? 'border-[#001633] text-[#001633]'
                      : 'border-transparent text-[#74777f] hover:text-[#191c1e]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {tab !== 'analytics' && tab !== 'history' && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="mb-2 inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#3e608b]" />
                <span>Export to CSV</span>
              </button>
            )}
          </div>

          {loading ? (
            <ListRowsSkeleton rows={5} />
          ) : (
            <div className="divide-y divide-[#e0e3e6]">
              {tab === 'active' &&
                (activeTrips.length === 0 ? (
                  <div className="p-8 text-center text-sm text-[#44474e]">
                    No active trips right now. Check Dispatch & Sync for newly booked loads.
                  </div>
                ) : (
                pagedActive.map((trip) => (
                  <div
                    key={trip.id}
                    className="p-5 flex flex-wrap items-center justify-between gap-4 hover:bg-[#f7f9fc]"
                  >
                    <div className="flex-1 min-w-[220px] space-y-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-[#3e608b]">
                            {trip.load?.code}
                          </span>
                          <StatusBadge status={trip.load?.status || 'IN_TRANSIT'} />
                        </div>
                        <div className="font-semibold text-[#001633] mt-1">
                          {trip.load?.originCity} → {trip.load?.destCity}
                        </div>
                        <div className="text-xs text-[#44474e]">
                          Vehicle {trip.vehicle?.regNo} · {trip.etaText}
                        </div>
                      </div>
                      <TripProgressBar trip={trip} variant="compact" />
                    </div>
                    <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                      <button
                        type="button"
                        onClick={() => navigate('/transporter/dispatch')}
                        className="flex-1 sm:flex-initial h-10 sm:h-9 px-3 rounded border border-[#c4c6cf] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
                      >
                        Dispatch / POD
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate(`/trips/${trip.id}`)}
                        className="flex-1 sm:flex-initial h-10 sm:h-9 px-3 rounded bg-[#001633] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        Track GPS
                      </button>
                    </div>
                  </div>
                ))
              ))}

            {tab === 'bids' && (
              <>
                <div className="px-5 py-2.5 bg-[#f7f9fc] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#001633]">
                    Quick Bid Desk Filters:
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to="/bids?status=ACTION_REQUIRED"
                      className="px-2.5 py-1 rounded border border-[#da7912]/40 bg-[#fff8ed] text-[#9b5000] font-semibold hover:bg-[#ffedd5] whitespace-nowrap"
                    >
                      Action Required →
                    </Link>
                    <Link
                      to="/bids?status=PENDING"
                      className="px-2.5 py-1 rounded border border-[#3e608b]/40 bg-[#f4f8ff] text-[#001633] font-semibold hover:bg-[#e8f0fe] whitespace-nowrap"
                    >
                      Pending Pipeline →
                    </Link>
                    {partnerBids.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          document
                            .getElementById('transporter-partner-bids-section')
                            ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                        }
                        className="px-2.5 py-1 rounded border border-[#c4c6cf] bg-white text-[#3e608b] font-semibold hover:text-[#001633] cursor-pointer whitespace-nowrap"
                      >
                        Partner Trucks ({partnerBids.length}) ↓
                      </button>
                    )}
                  </div>
                </div>
                {openBids.length === 0 && partnerBids.length === 0 ? (
                  <div className="p-8 text-center text-sm text-[#44474e]">
                    You have no active bids. Browse Find Loads or Find Trucks to place 2-way quotes.
                  </div>
                ) : (
                  <>
                    {pagedBids.map((load) => {
                      const latestBid = load.myLatestBid!;
                      const isConsignorCounter =
                        latestBid.proposedByRole === 'CONSIGNOR' && latestBid.status === 'PENDING';
                      return (
                        <div
                          key={load.id}
                          className="p-5 flex flex-wrap items-center justify-between gap-4"
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-xs text-[#3e608b]">{load.code}</span>
                              <StatusBadge status={latestBid.status} />
                              {isConsignorCounter && (
                                <span className="text-[11px] font-bold uppercase tracking-wider text-[#b55f06]">
                                  · Consignor Counteroffer · Action Needed
                                </span>
                              )}
                            </div>
                            <div className="font-semibold text-[#001633]">
                              {load.originCity} → {load.destCity} ({load.weightMt} MT)
                            </div>
                            <div className="text-xs text-[#44474e] tabular-nums">
                              {latestBid.proposedByRole === 'CONSIGNOR'
                                ? `Consignor offered: ${formatINR(latestBid.amountPaise)}`
                                : `Your latest bid: ${formatINR(latestBid.amountPaise)}`}{' '}
                              · {latestBid.advancePercent ?? 15}% adv ·{' '}
                              {latestBid.freeLoadingHours ?? 24}h free ·{' '}
                              {formatINR(latestBid.detentionRatePerDayPaise ?? 250000)}/day
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => navigate(`/loads/${load.id}/negotiate`)}
                            className="w-full sm:w-auto h-10 sm:h-9 px-3.5 rounded bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            {isConsignorCounter ? 'Accept / Counteroffer' : 'Open Negotiation'}
                          </button>
                        </div>
                      );
                    })}

                    {partnerBids.length > 0 && (
                      <div id="transporter-partner-bids-section" className="scroll-mt-20 bg-[#f7f9fc]">
                        <div className="px-5 py-2.5 border-b border-[#e0e3e6] text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                          2-Way Partner Truck Negotiations ({partnerBids.length})
                        </div>
                        <div className="divide-y divide-[#e0e3e6] bg-white">
                          {partnerBids.map((pb) => {
                            const isOwner = pb.ownerCompanyId === user?.companyId;
                            const needsReply =
                              (pb.status === 'PENDING' || pb.status === 'COUNTERED') &&
                              pb.proposedByCompanyId !== user?.companyId;
                            return (
                              <div
                                key={pb.id}
                                className="p-5 flex flex-wrap items-center justify-between gap-4"
                              >
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                                    <span className="font-mono font-bold text-[#001633]">
                                      {pb.vehicleRegNo}
                                    </span>
                                    <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
                                    <StatusBadge status={pb.status} />
                                    <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
                                    <span className="font-semibold text-[#3e608b]">
                                      {isOwner
                                        ? `Incoming bid from ${pb.requesterName}`
                                        : `Partner: ${pb.ownerName}`}
                                    </span>
                                    {needsReply && (
                                      <span className="font-bold text-[#b55f06]">
                                        · Action Needed
                                      </span>
                                    )}
                                  </div>
                                  <div className="font-semibold text-[#001633]">
                                    {pb.originCity} → {pb.destCity} ({pb.vehicleCategory} ·{' '}
                                    {pb.vehicleCapacityMt} MT)
                                    {pb.loadCode ? ` · ${pb.loadCode}` : ''}
                                  </div>
                                  <div className="text-xs text-[#44474e] tabular-nums">
                                    Offer: {formatINR(pb.amountPaise)} · {pb.advancePercent}% adv ·{' '}
                                    {pb.freeLoadingHours}h free ·{' '}
                                    {formatINR(pb.detentionRatePerDayPaise)}/day
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPartnerBidTarget({
                                      truck: {
                                        id: pb.vehicleId,
                                        regNo: pb.vehicleRegNo,
                                        category: pb.vehicleCategory,
                                        capacityMt: pb.vehicleCapacityMt,
                                        ownerId: pb.ownerCompanyId,
                                        ownerName: pb.ownerName,
                                        availableCity: pb.originCity,
                                        preferredDest: pb.destCity,
                                        indicativeRatePaise: pb.amountPaise,
                                      },
                                      load: pb.loadId
                                        ? loads.find((ld) => ld.id === pb.loadId) ?? null
                                        : null,
                                      requesterCompanyId: pb.requesterCompanyId,
                                    })
                                  }
                                  className="w-full sm:w-auto h-10 sm:h-9 px-3.5 rounded border border-[#3e608b] bg-[#f4f8ff] hover:bg-[#e8f0fe] text-[#001633] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                                >
                                  <MessageSquare className="w-3.5 h-3.5 text-[#3e608b]" />
                                  <span>
                                    {needsReply
                                      ? 'Reply / Accept (2-Way)'
                                      : 'Open 2-Way Negotiation'}
                                  </span>
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </>
            )}

            {tab === 'completed' &&
              (completedTrips.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#44474e]">No completed trips yet.</div>
              ) : (
                pagedCompleted.map((trip) => (
                  <div key={trip.id} className="p-5 flex flex-wrap items-center justify-between gap-4 hover:bg-[#f7f9fc]">
                    <div className="flex-1 min-w-[220px] space-y-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-[#3e608b]">
                            {trip.load?.code}
                          </span>
                          <StatusBadge status={trip.load?.status || 'DELIVERED'} />
                        </div>
                        <div className="font-semibold text-[#001633] mt-1">
                          {trip.load?.originCity} → {trip.load?.destCity}
                        </div>
                        <div className="text-xs text-[#44474e]">
                          Receiver: {trip.receiverName || 'Verified POD'}
                        </div>
                      </div>
                      <TripProgressBar trip={trip} variant="compact" />
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate(`/trips/${trip.id}`)}
                      className="w-full sm:w-auto h-10 sm:h-9 px-3.5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Trip Details &amp; Invoice
                    </button>
                  </div>
                ))
              ))}
            {tab === 'analytics' && (
              <TripAnalyticsPanel
                embedded
                compact
                refreshSignal={trips.length + bookings.length}
              />
            )}
            {tab === 'history' && (
              <SmartRouteHistoryPanel refreshSignal={trips.length + bookings.length} />
            )}
            </div>
          )}

          {tab !== 'analytics' && tab !== 'history' && currentTotal > 0 && (
            <PaginationBar
              totalItems={currentTotal}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(next) => {
                setPageSize(next);
                setPage(1);
              }}
              itemLabel={tab === 'bids' ? 'bids' : 'trips'}
            />
          )}
        </div>

        {/* Right Column: Fleet Readiness & Notifications Panel */}
        <aside className="lg:col-span-4 space-y-4">
          <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-[#e0e3e6]">
              <h2 className="font-display text-base font-bold text-[#001633]">Fleet Readiness</h2>
              <Link to="/transporter/vehicles" className="text-xs font-semibold text-[#3e608b] hover:underline">
                Manage Fleet
              </Link>
            </div>
          <div className="divide-y divide-[#e0e3e6]">
            {loading ? (
              <div className="-mx-3">
                <ListRowsSkeleton rows={4} />
              </div>
            ) : (
              vehicles.slice(0, 6).map((v) => {
              const days = daysUntil(v.permitUntil);
              return (
                <div
                  key={v.id}
                  onClick={() => navigate(`/transporter/vehicles/${v.id}`)}
                  className="py-2.5 flex items-center justify-between gap-2 cursor-pointer hover:bg-[#f7f9fc] px-1 rounded"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Truck className="w-4 h-4 text-[#3e608b] shrink-0" />
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-bold text-[#001633] truncate">
                        {v.regNo}
                      </div>
                      <div className="text-[11px] text-[#44474e] truncate">
                        {v.category}
                        {v.isAvailable && v.availableCity ? ` · ${v.availableCity}` : ''}
                        {' · '}
                        <span
                          className={
                            (v.operationalStatus || (v.isAvailable ? 'AVAILABLE' : 'MAINTENANCE')) ===
                            'AVAILABLE'
                              ? 'text-[#218653] font-semibold'
                              : 'text-[#b55f06] font-semibold'
                          }
                        >
                          {(v.operationalStatus || (v.engagedBookingId ? 'IN_TRANSIT' : v.isAvailable ? 'AVAILABLE' : 'MAINTENANCE')).replace(
                            /_/g,
                            ' '
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {days <= 30 && (
                      <span className="text-[10px] font-bold text-[#da7912] tabular-nums">
                        {days}d permit
                      </span>
                    )}
                    <StatusBadge status={v.kyc} />
                  </div>
                </div>
              );
            })
            )}
          </div>
          <div className="pt-2 border-t border-[#e0e3e6] flex items-center justify-between text-xs">
            <span className="text-[#44474e] tabular-nums">
              {verifiedDrivers.length} of {drivers.length} drivers Sarathi verified
            </span>
            <Link to="/transporter/drivers" className="font-semibold text-[#3e608b] hover:underline">
              Manage DLs →
            </Link>
          </div>
          </div>

          <NotificationsPanel
            variant="card"
            title="Transporter Notifications"
            defaultPageSize={5}
          />
        </aside>
      </div>

      {/* Automated Load-Matching Suggestions */}
      {!loading && recommended.length > 0 && (
        <section className="mb-6 bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 bg-[#f7f9fc] border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#44474e]">
                <h2 className="font-display text-sm font-bold text-[#001633]">
                  {t('transporter.recommendedTitle')}
                </h2>
                {recommended[0]?.predictedPrimaryRoute && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-[#001633]">
                      Predicted Main Route: {recommended[0].predictedPrimaryRoute}
                    </span>
                  </>
                )}
              </div>
              <p className="text-[11px] text-[#44474e] mt-0.5">{t('transporter.recommendedSubtitle')}</p>
            </div>
            <Link
              to="/transporter/loads"
              className="text-xs font-semibold text-[#3e608b] hover:underline whitespace-nowrap shrink-0"
            >
              {t('nav.transporter.loadBoard')} →
            </Link>
          </div>
          <div className="divide-y divide-[#e0e3e6]">
            {recommended.slice(0, 3).map((rec) => (
              <div
                key={rec.load.id}
                className="p-5 bg-white hover:bg-[#fcfdfe] transition-colors"
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#44474e]">
                      <span className="font-mono font-semibold text-[#3e608b]">
                        {rec.load.code}
                      </span>
                      {rec.corridorMatchType === 'EXACT_PRIMARY' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-[#001633]">Main Route</span>
                        </>
                      )}
                      {rec.corridorMatchType === 'RETURN_CORRIDOR' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-[#9b5000]">Return Load</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-bold text-[#218653] tabular-nums">
                        {rec.matchScore}% Match
                      </span>
                    </div>

                    <div className="font-semibold text-base text-[#001633]">
                      {rec.load.originCity} → {rec.load.destCity} ·{' '}
                      <span className="tabular-nums">{rec.load.weightMt} MT</span>
                    </div>

                    <div className="text-xs text-[#44474e]">
                      {rec.load.material} · {rec.load.vehicleType}
                    </div>

                    <div className="text-[11px] text-[#3e608b]">
                      {rec.matchReasons.slice(0, 3).join(' · ')}
                    </div>
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                    <span className="font-display text-lg font-bold text-[#001633] tabular-nums">
                      {formatINR(rec.load.budgetPaise)}
                    </span>
                    <div className="flex items-center gap-2">
                      <Link
                        to={`/loads/${rec.load.id}/negotiate`}
                        className="px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold whitespace-nowrap shrink-0"
                      >
                        Live Room
                      </Link>
                      <button
                        type="button"
                        onClick={() => setBidLoad(rec.load)}
                        className="px-3.5 py-2 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {rec.load.myLatestBid ? 'Update Bid' : t('common.placeBid')}
                      </button>
                    </div>
                  </div>
                </div>

                <RecommendedTrucksInline
                  trucks={rec.recommendedTrucks}
                  recommendedBodySummary={rec.recommendedBodySummary}
                  originCity={rec.load.originCity}
                  load={rec.load}
                  onBidOwnTruck={(trk: LoadRecommendedTruck, ld?: Load) => {
                    setBidDefaultVehicleId(trk.id);
                    setBidLoad(ld || rec.load);
                  }}
                  onBidPartnerTruck={(trk: LoadRecommendedTruck, ld?: Load) => {
                    setPartnerBidTarget({
                      truck: truckToPartnerTarget(trk),
                      load: ld || rec.load,
                    });
                  }}
                  onOpenLoadRoom={(ld: Load) => navigate(`/loads/${ld.id}/negotiate`)}
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Regional Market Heat Map Analytics */}
      <MarketHeatMapCard
        data={heatMap}
        loading={heatLoading}
        error={heatError}
        onRefresh={() => void loadHeatMap()}
      />

      <RegisterVehicleModal
        open={addVehicleOpen}
        onClose={() => setAddVehicleOpen(false)}
        onRegistered={() => {
          void loadAll();
        }}
      />

      {/* Fleet & DL Readiness Modal */}
      <BottomSheetModal
        open={fleetModalOpen}
        onClose={() => setFleetModalOpen(false)}
        title="Fleet & Driver DL Readiness"
        subtitle={`${availableFleet.length} KYC-approved vehicles · ${verifiedDrivers.length}/${drivers.length} Sarathi DL verified`}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 rounded-lg bg-[#e6f4ec]/60 border border-[#a7dec0]">
              <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#218653]">
                KYC-Approved Trucks
              </div>
              <div className="font-display text-2xl font-bold text-[#001633] tabular-nums mt-1">
                {availableFleet.length} / {vehicles.length}
              </div>
              <div className="text-xs text-[#44474e] mt-0.5">
                {vehicles.filter((v) => v.isAvailable).length} marked available now
              </div>
            </div>
            <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6]">
              <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3e608b]">
                Verified Drivers
              </div>
              <div className="font-display text-2xl font-bold text-[#001633] tabular-nums mt-1">
                {verifiedDrivers.length} / {drivers.length}
              </div>
              <div className="text-xs text-[#44474e] mt-0.5">
                {drivers.length - verifiedDrivers.length} pending or renewal needed
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => {
                setFleetModalOpen(false);
                navigate('/transporter/vehicles');
              }}
              className="flex-1 h-11 px-4 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer"
            >
              Open Fleet &amp; Docs ({vehicles.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setFleetModalOpen(false);
                navigate('/transporter/drivers');
              }}
              className="flex-1 h-11 px-4 rounded-lg border border-[#001633] bg-white hover:bg-[#f7f9fc] text-[#001633] text-xs font-semibold cursor-pointer"
            >
              Open Drivers &amp; DL ({drivers.length})
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setFleetModalOpen(false);
              setAddVehicleOpen(true);
            }}
            className="w-full h-10 px-4 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#3e608b] hover:text-[#001633] hover:bg-[#f7f9fc] cursor-pointer"
          >
            + Register New Vehicle
          </button>
        </div>
      </BottomSheetModal>

      {/* Balance Pending Breakdown Modal */}
      <BottomSheetModal
        open={balanceModalOpen}
        onClose={() => setBalanceModalOpen(false)}
        title="Balance Pending POD Settlement"
        subtitle={`Total held in escrow: ${formatINR(pendingPayoutPaise)}`}
      >
        {pendingPayoutBookings.length === 0 ? (
          <div className="py-6 text-center space-y-3">
            <p className="text-sm text-[#44474e]">
              No pending POD balances right now. Once a consignor deposits advance into escrow, the
              remaining balance appears here.
            </p>
            <button
              type="button"
              onClick={() => {
                setBalanceModalOpen(false);
                navigate('/transporter/loads');
              }}
              className="px-4 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
            >
              Browse Live Load Board
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {pendingPayoutBookings.map((bk) => {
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
                        {bk.load ? `${bk.load.originCity} → ${bk.load.destCity}` : 'Booked Trip'}
                      </div>
                    </div>
                    <StatusBadge status={bk.load?.status || 'IN_TRANSIT'} />
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs tabular-nums pt-1 border-t border-[#e0e3e6]">
                    <div>
                      <div className="text-[#74777f]">Agreed</div>
                      <div className="font-semibold text-[#001633]">
                        {formatINR(bk.agreedPaise)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#74777f]">Advance Paid</div>
                      <div className="font-semibold text-[#218653]">
                        {formatINR(bk.advancePaise)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#74777f]">Pending POD</div>
                      <div className="font-bold text-[#da7912]">{formatINR(bk.balancePaise)}</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    {linkedTrip ? (
                      <button
                        type="button"
                        onClick={() => {
                          setBalanceModalOpen(false);
                          navigate(`/trips/${linkedTrip.id}`);
                        }}
                        className="flex-1 h-9 px-3 rounded bg-[#001633] text-white text-xs font-semibold cursor-pointer"
                      >
                        Track GPS &amp; POD
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setBalanceModalOpen(false);
                          navigate('/transporter/dispatch');
                        }}
                        className="flex-1 h-9 px-3 rounded bg-[#001633] text-white text-xs font-semibold cursor-pointer"
                      >
                        Open Dispatch &amp; Sync
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </BottomSheetModal>

      <PlaceBidModal
        load={bidLoad}
        open={Boolean(bidLoad)}
        onClose={() => {
          setBidLoad(null);
          setBidDefaultVehicleId(undefined);
        }}
        fleetVehicles={vehicles}
        defaultVehicleId={bidDefaultVehicleId}
        onSubmitted={() => {
          void loadAll();
          void loadHeatMap();
        }}
      />

      <RegisterDriverModal
        open={addDriverOpen}
        onClose={() => setAddDriverOpen(false)}
        onRegistered={() => {
          void loadAll();
        }}
      />

      <PartnerTruckBidModal
        open={Boolean(partnerBidTarget)}
        truck={partnerBidTarget?.truck ?? null}
        load={partnerBidTarget?.load ?? null}
        requesterCompanyId={partnerBidTarget?.requesterCompanyId}
        onClose={() => setPartnerBidTarget(null)}
        onUpdated={() => {
          void loadAll();
        }}
      />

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
            aria-label="Transporter Quick Actions"
            className="w-[min(20rem,calc(100vw-2rem))] max-h-[calc(100dvh-200px)] lg:max-h-[calc(100dvh-112px)] bg-white border border-[#c4c6cf] rounded-xl shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="px-3.5 py-2 bg-[#f7f9fc] border-b border-[#e0e3e6] flex items-center justify-between shrink-0">
              <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                Quick Actions
              </span>
              <span className="text-[11px] text-[#74777f]">Fleet &amp; Bidding</span>
            </div>
            <div className="divide-y divide-[#eef0f3] overflow-y-auto overscroll-contain">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setQuickActionsOpen(false);
                  setAddVehicleOpen(true);
                }}
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left hover:bg-[#f7f9fc] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-[#001633] text-white flex items-center justify-center shrink-0">
                    <Truck className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#001633]">New Vehicle Listing</div>
                    <div className="text-[11px] text-[#44474e] truncate">
                      Register truck + Vahan RC check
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
                  setAddDriverOpen(true);
                }}
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left hover:bg-[#f7f9fc] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-[#f4f8ff] border border-[#c4c6cf] text-[#001633] flex items-center justify-center shrink-0">
                    <UserPlus className="w-4 h-4 text-[#3e608b]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#001633]">Add New Driver</div>
                    <div className="text-[11px] text-[#44474e] truncate">
                      Driver profile + Sarathi DL check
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
                  navigate('/transporter/loads');
                }}
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left hover:bg-[#f7f9fc] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-[#f4f8ff] border border-[#c4c6cf] text-[#001633] flex items-center justify-center shrink-0">
                    <Search className="w-4 h-4 text-[#3e608b]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#001633]">Find Matching Loads</div>
                    <div className="text-[11px] text-[#44474e] truncate">
                      Browse consignor loads &amp; bid live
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
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left hover:bg-[#f7f9fc] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-[#f4f8ff] border border-[#c4c6cf] text-[#001633] flex items-center justify-center shrink-0">
                    <Gavel className="w-4 h-4 text-[#3e608b]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#001633]">Find &amp; Bid Partner Trucks</div>
                    <div className="text-[11px] text-[#44474e] truncate">
                      Available trucks at source · 2-way chat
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
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left hover:bg-[#f7f9fc] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-[#f4f8ff] border border-[#c4c6cf] text-[#001633] flex items-center justify-center shrink-0">
                    <MessageSquare className="w-4 h-4 text-[#3e608b]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#001633]">Bid Management Desk</div>
                    <div className="text-[11px] text-[#44474e] truncate tabular-nums">
                      {openBids.length + partnerBids.length} active quote(s) &amp; counteroffers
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
                  setTab('history');
                  setPage(1);
                  scrollToOpsPanel();
                }}
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left hover:bg-[#f7f9fc] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-[#f4f8ff] border border-[#c4c6cf] text-[#001633] flex items-center justify-center shrink-0">
                    <ArrowRight className="w-4 h-4 text-[#3e608b]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#001633]">Smart Route History</div>
                    <div className="text-[11px] text-[#44474e] truncate">
                      Corridor yield, backhauls &amp; route alerts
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
                  navigate('/transporter/dispatch');
                }}
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left hover:bg-[#f7f9fc] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-[#f4f8ff] border border-[#c4c6cf] text-[#001633] flex items-center justify-center shrink-0">
                    <IdCard className="w-4 h-4 text-[#3e608b]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#001633]">Dispatch Fleet &amp; POD</div>
                    <div className="text-[11px] text-[#44474e] truncate">
                      Assign drivers &amp; scan trip POD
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
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left hover:bg-[#f7f9fc] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-[#f4f8ff] border border-[#c4c6cf] text-[#001633] flex items-center justify-center shrink-0">
                    <Landmark className="w-4 h-4 text-[#3e608b]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#001633]">Payout Bank / UPI</div>
                    <div className="text-[11px] text-[#44474e] truncate">
                      Link account for advance &amp; balance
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
          aria-label="Toggle Transporter Quick Actions Menu"
          className={`h-11 px-4 rounded-xl shadow-[0_10px_28px_rgba(0,22,51,0.28)] border inline-flex items-center gap-2 text-xs sm:text-sm font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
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
        title="Transporter Bank Account / UPI"
        subtitle="Admin releases net advance (after Factory Loading Challan) and final POD balance to this account."
      />
    </DashboardShell>
  );
}
