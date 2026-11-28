import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Lock,
  MapPin,
  MessageSquare,
  Phone,
  Printer,
  QrCode,
  Radio,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Truck,
  XCircle,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { BrandMark } from '../components/BrandMark';
import { EwayBillModule } from '../components/EwayBillModule';
import { FreightBidForm, TERMS_STAND_OPTIONS } from '../components/FreightBidPanel';
import { LoadQrModal } from '../components/LoadQrModal';
import { MarketRateReferencePanel } from '../components/MarketRateReferencePanel';
import { RatingStars } from '../components/RatingStars';
import { SplitDetailSkeleton } from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { UnlockedContactsCard } from '../components/UnlockedContactsCard';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';
import { Link, useRouter } from '../lib/router';
import {
  formatDateIN,
  formatDateTimeIN,
  formatINR,
  getAdvancePercent,
  type Bid,
  type Booking,
  type Load,
  type MarketBenchmark,
  type NegotiationMessage,
  type TruckDirectoryItem,
  type Vehicle,
} from '../types';

const QUICK_CHAT_CHIPS = [
  'Tolls & weighbridge inclusive',
  '24-hr free gate detention',
  'Tarpaulin & watertight seal confirmed',
  'Truck ready for immediate dispatch',
];

export function NegotiationPage({ loadId }: { loadId: string }) {
  const { user } = useAuth();
  const { t } = useI18n();
  const { navigate } = useRouter();
  const { pushToast } = useToast();

  const isMobileScanView =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('view') === 'mobile';

  const [load, setLoad] = useState<Load | null>(null);
  const [bids, setBids] = useState<Bid[]>([]);
  const [messages, setMessages] = useState<NegotiationMessage[]>([]);
  const [booking, setBooking] = useState<Booking | undefined>(undefined);
  const [benchmark, setBenchmark] = useState<MarketBenchmark | null>(null);
  const [nearbyTrucks, setNearbyTrucks] = useState<TruckDirectoryItem[]>([]);
  const [nearbyFallback, setNearbyFallback] = useState(false);
  const [fleetVehicles, setFleetVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortBy, setSortBy] = useState<'price' | 'rating' | 'latest'>('latest');

  const [selectedThreadCompanyId, setSelectedThreadCompanyId] = useState<string>('');
  const [selectedBidId, setSelectedBidId] = useState<string | null>(null);

  const [counterAmountRupees, setCounterAmountRupees] = useState<string>('');
  const [counterAdvancePercent, setCounterAdvancePercent] = useState<string>('15');
  const [counterVehicleId, setCounterVehicleId] = useState<string>('');
  const [counterTerms, setCounterTerms] = useState<string[]>([]);
  const [counterNote, setCounterNote] = useState('');

  const [chatText, setChatText] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const [busy, setBusy] = useState(false);
  const [quotingTruckId, setQuotingTruckId] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  const fetchDetail = useCallback(async () => {
    try {
      const res = await api<{
        load: Load;
        bids: Bid[];
        booking?: Booking;
        marketBenchmark?: MarketBenchmark;
        negotiationMessages?: NegotiationMessage[];
      }>(`/loads/${loadId}`);
      setLoad(res.load);
      setBids(res.bids);
      setMessages(res.negotiationMessages ?? []);
      setBooking(res.booking);
      setBenchmark(res.marketBenchmark ?? null);

      if (user?.role === 'TRANSPORTER') {
        const ownBids = res.bids.filter(
          (b) =>
            b.transporterId === user.id ||
            (user.companyId && b.transporterCompanyId === user.companyId)
        );
        const ownPending =
          [...ownBids].reverse().find((b) => b.status === 'PENDING') ||
          ownBids[ownBids.length - 1];
        if (ownPending) {
          setSelectedBidId((prev) =>
            prev && ownBids.some((b) => b.id === prev) ? prev : ownPending.id
          );
          setCounterAmountRupees((prev) =>
            prev || String(Math.round(ownPending.amountPaise / 100))
          );
          setCounterAdvancePercent((prev) =>
            prev || String(ownPending.advancePercent ?? 15)
          );
          if (ownPending.proposedVehicleId) {
            setCounterVehicleId((prev) => prev || ownPending.proposedVehicleId || '');
          }
          if (ownPending.termsChecklist?.length) {
            setCounterTerms((prev) => (prev.length ? prev : ownPending.termsChecklist || []));
          }
        }
      } else {
        const pending = [...res.bids].reverse().find((b) => b.status === 'PENDING') || res.bids[res.bids.length - 1];
        if (pending) {
          const compKey = pending.transporterCompanyId || pending.transporterId;
          setSelectedThreadCompanyId((prev) => prev || compKey);
          setSelectedBidId((prev) => prev || pending.id);
          setCounterAmountRupees((prev) => prev || String(Math.round(pending.amountPaise / 100)));
          setCounterAdvancePercent((prev) => prev || String(pending.advancePercent ?? 15));
        }
      }

      if (
        user?.role === 'CONSIGNOR' &&
        (res.load.status === 'OPEN' || res.load.status === 'NEGOTIATING')
      ) {
        try {
          const nearRes = await api<{
            trucks: TruckDirectoryItem[];
            fallbackUsed: boolean;
          }>(
            `/trucks/nearby?originCity=${encodeURIComponent(
              res.load.originCity
            )}&destCity=${encodeURIComponent(res.load.destCity)}&vehicleType=${encodeURIComponent(
              res.load.vehicleType
            )}&radiusKm=10`
          );
          setNearbyTrucks(nearRes.trucks);
          setNearbyFallback(nearRes.fallbackUsed);
        } catch {
          // ignore nearby error
        }
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [loadId, pushToast, user?.role, user?.id, user?.companyId]);

  useEffect(() => {
    if (user?.role === 'TRANSPORTER') {
      api<Vehicle[]>('/vehicles')
        .then((list) => setFleetVehicles(list.filter((v) => v.kyc === 'APPROVED' && !v.engagedBookingId)))
        .catch(() => {});
    }
  }, [user?.role]);

  useEffect(() => {
    void fetchDetail();
    const es = new EventSource('/api/events');
    es.addEventListener('bid:new', () => void fetchDetail());
    es.addEventListener('booking:updated', () => void fetchDetail());
    es.addEventListener('load:engaged', () => void fetchDetail());
    es.addEventListener('negotiation:message', (evt) => {
      try {
        const parsed = JSON.parse((evt as MessageEvent).data) as {
          loadId?: string;
          message?: NegotiationMessage;
        };
        if (parsed.loadId === loadId && parsed.message) {
          const incoming = parsed.message;
          if (
            user?.role === 'TRANSPORTER' &&
            incoming.transporterCompanyId &&
            incoming.transporterCompanyId !== user.companyId
          ) {
            return;
          }
          setMessages((prev) =>
            prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]
          );
          return;
        }
      } catch {
        // fallback to full refresh
      }
      void fetchDetail();
    });
    return () => es.close();
  }, [fetchDetail, loadId, user?.role, user?.companyId]);

  // Distinct bidder companies (for Consignor/Admin thread tabs)
  const bidderThreads = useMemo(() => {
    const map = new Map<
      string,
      {
        companyId: string;
        transporterName: string;
        latestBid: Bid;
        bidsCount: number;
      }
    >();
    for (const b of bids) {
      const key = b.transporterCompanyId || b.transporterId;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          companyId: key,
          transporterName: b.transporterName,
          latestBid: b,
          bidsCount: 1,
        });
      } else {
        existing.latestBid = b;
        existing.bidsCount += 1;
      }
    }
    return Array.from(map.values());
  }, [bids]);

  // Thread-isolated bids
  const threadBids = useMemo(() => {
    if (user?.role === 'TRANSPORTER') {
      return bids.filter(
        (b) =>
          b.transporterId === user.id ||
          (user.companyId && b.transporterCompanyId === user.companyId)
      );
    }
    if (selectedThreadCompanyId) {
      return bids.filter(
        (b) => (b.transporterCompanyId || b.transporterId) === selectedThreadCompanyId
      );
    }
    return bids;
  }, [bids, user?.role, user?.id, user?.companyId, selectedThreadCompanyId]);

  // Active bid strictly belonging to user's allowed thread
  const activeBid = useMemo(() => {
    if (threadBids.length === 0) return undefined;
    return (
      threadBids.find((b) => b.id === selectedBidId) ||
      [...threadBids].reverse().find((b) => b.status === 'PENDING') ||
      threadBids[threadBids.length - 1]
    );
  }, [threadBids, selectedBidId]);

  const activeThreadCompanyId = useMemo(() => {
    if (user?.role === 'TRANSPORTER') return user.companyId || '';
    return (
      selectedThreadCompanyId ||
      activeBid?.transporterCompanyId ||
      activeBid?.transporterId ||
      bidderThreads[0]?.companyId ||
      ''
    );
  }, [user?.role, user?.companyId, selectedThreadCompanyId, activeBid, bidderThreads]);

  const visibleMessages = useMemo(() => {
    if (user?.role === 'TRANSPORTER') return messages;
    if (!activeThreadCompanyId) return messages;
    return messages.filter((m) => m.transporterCompanyId === activeThreadCompanyId);
  }, [messages, user?.role, activeThreadCompanyId]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [visibleMessages.length]);

  const handleAccept = async (bidId: string) => {
    setBusy(true);
    try {
      const res = await api<{ booking: Booking }>(`/bids/${bidId}/accept`, { method: 'POST' });
      pushToast(`Quote accepted! Booking ${res.booking.code} created.`, 'success');
      navigate(`/bookings/${res.booking.id}/checkout`);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async (bidId: string) => {
    setBusy(true);
    try {
      await api(`/bids/${bidId}/reject`, { method: 'POST' });
      pushToast('Bid rejected.', 'info');
      void fetchDetail();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCounter = async () => {
    if (!activeBid) return;
    const paise = Math.round(Number(counterAmountRupees) * 100);
    if (!paise || paise <= 0) {
      pushToast('Enter a valid counteroffer amount in INR.', 'error');
      return;
    }
    const advPct = Number(counterAdvancePercent);
    if (!Number.isInteger(advPct) || advPct < 1 || advPct > 100) {
      pushToast('Escrow advance percentage must be a whole number between 1% and 100%.', 'error');
      return;
    }
    setBusy(true);
    try {
      await api(`/bids/${activeBid.id}/counter`, {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: paise,
          advancePercent: advPct,
          vehicleId: user?.role === 'TRANSPORTER' ? counterVehicleId || undefined : undefined,
          termsChecklist: counterTerms,
          note: counterNote,
        }),
      });
      setCounterNote('');
      pushToast(`Counteroffer (${advPct}% escrow advance) sent live.`, 'success');
      void fetchDetail();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSendChat = async (e?: React.FormEvent, presetText?: string) => {
    if (e) e.preventDefault();
    if (!load) return;
    const textToSend = (presetText ?? chatText).trim();
    if (!textToSend) return;
    setSendingChat(true);
    try {
      const created = await api<NegotiationMessage>(`/loads/${load.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          text: textToSend,
          transporterCompanyId: activeThreadCompanyId || undefined,
        }),
      });
      setMessages((prev) => (prev.some((m) => m.id === created.id) ? prev : [...prev, created]));
      if (!presetText) setChatText('');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSendingChat(false);
    }
  };

  const handleSendTruckQuote = async (truck: TruckDirectoryItem) => {
    if (!load) return;
    const parsedAdv = Number(counterAdvancePercent);
    const advPct = Number.isInteger(parsedAdv) && parsedAdv >= 1 && parsedAdv <= 100 ? parsedAdv : 15;
    setQuotingTruckId(truck.id);
    try {
      await api(`/loads/${load.id}/quote-truck`, {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: truck.id,
          amountPaise: load.budgetPaise,
          advancePercent: advPct,
          note: `Direct GPS proximity quotation (${
            truck.distanceFromSourceKm?.toFixed(1) ?? '≤10'
          } km from ${load.originCity}, ${advPct}% escrow advance)`,
        }),
      });
      pushToast(
        `Quotation sent to ${truck.ownerContactName || truck.ownerName} (${truck.regNo}).`,
        'success'
      );
      void fetchDetail();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setQuotingTruckId(null);
    }
  };

  const sortedBids = [...threadBids].sort((a, b) => {
    if (sortBy === 'price') return a.amountPaise - b.amountPaise;
    if (sortBy === 'rating') return b.transporterRating - a.transporterRating;
    return a.createdAt.localeCompare(b.createdAt);
  });

  const canTransporterPlaceInitialBid = Boolean(
    load &&
      user?.role === 'TRANSPORTER' &&
      !booking &&
      (load.status === 'OPEN' || load.status === 'NEGOTIATING') &&
      threadBids.length === 0
  );

  const convergenceInfo = useMemo(() => {
    if (!load || !activeBid) return null;
    const target = load.budgetPaise;
    const offer = activeBid.amountPaise;
    const diff = offer - target;
    const midpoint = Math.round((target + offer) / 2 / 100) * 100;
    return {
      target,
      offer,
      diff,
      midpoint,
      aligned: Math.abs(diff) <= Math.round(target * 0.02),
    };
  }, [load, activeBid]);

  const hasMobileStickyBar = Boolean(
    load &&
      ((booking && user?.role === 'CONSIGNOR' && !booking.advancePaid) ||
        (!booking &&
          (load.status === 'OPEN' || load.status === 'NEGOTIATING') &&
          (activeBid || canTransporterPlaceInitialBid)))
  );

  const scrollToOfferControls = () => {
    document.getElementById('offer-controls-panel')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  };

  return (
    <DashboardShell
      title={load ? `${load.code} · Load Summary & Negotiation` : 'Negotiation Centre'}
      subtitle={
        load
          ? `${load.originCity} → ${load.destCity} · ${load.material} (${load.weightMt} MT)`
          : 'Live freight quote thread & commercial benchmark'
      }
      hideMobileBottomNav={hasMobileStickyBar || isMobileScanView}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {load && (
            <>
              <button
                type="button"
                onClick={() => setQrOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>{t('common.generateQr', 'Generate QR Code')}</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{t('common.printA4', 'Print A4 Summary')}</span>
              </button>
            </>
          )}
          <Link
            to={user?.role === 'CONSIGNOR' ? '/consignor/dashboard' : '/transporter/loads'}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs font-semibold text-[#191c1e] whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </Link>
        </div>
      }
    >
      {loading ? (
        <SplitDetailSkeleton />
      ) : load ? (
        <div className="print-sheet space-y-6">
          {/* Post-Payment Engaged Notice */}
          {booking?.advancePaid && (
            <div className="no-print bg-[#e6f4ec] border border-[#218653]/40 rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Lock className="w-4 h-4 text-[#218653] mt-0.5 shrink-0" />
                <div className="text-xs">
                  <div className="font-bold text-[#001633] uppercase tracking-[0.06em]">
                    Bidding Closed · Load &amp; Truck Engaged ({booking.code})
                  </div>
                  <p className="text-[#191c1e] mt-0.5">
                    Escrow advance ({formatINR(booking.advancePaise)}) is settled. Load{' '}
                    <strong>{load.code}</strong>
                    {booking.vehicle ? ` and truck ${booking.vehicle.regNo}` : ''} are marked
                    engaged and removed from active marketplace search results.
                  </p>
                </div>
              </div>
              {load.tripId && (
                <Link
                  to={`/trips/${load.tripId}`}
                  className="px-3.5 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  Open Live Trip →
                </Link>
              )}
            </div>
          )}

          {/* Mobile Driver QR View Banner */}
          {isMobileScanView && (
            <div className="no-print bg-[#001633] text-white rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#ffb77d]">
                  <Smartphone className="w-4 h-4" />
                  Driver Mobile Load View
                </span>
                <StatusBadge status={load.status} />
              </div>
              <div className="font-display text-lg font-bold">
                {load.originCity} → {load.destCity} ({load.distanceKm} km)
              </div>
              <div className="text-xs text-[#d5e3ff] space-y-1">
                <div>Pickup: {load.originAddress}</div>
                <div>Drop: {load.destAddress}</div>
                <div>
                  Cargo: {load.material} · {load.weightMt} MT · {load.vehicleType}
                </div>
              </div>
              {load.tripId && (
                <Link
                  to={`/trips/${load.tripId}?view=mobile`}
                  className="inline-flex items-center gap-1.5 mt-1 px-3 py-1.5 rounded-lg bg-[#da7912] text-white text-xs font-semibold"
                >
                  Open Live Trip Checkpoint Console →
                </Link>
              )}
            </div>
          )}

          {/* Print-Only Physical A4 Load Summary Header & Specification Table */}
          <div className="print-only pb-3 border-b-2 border-[#001633] space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <BrandMark />
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#3e608b]">
                  A4 Load Summary &amp; Commercial Freight Schedule
                </div>
                <h2 className="font-display text-lg font-extrabold text-[#001633]">
                  {load.code} · {load.originCity} → {load.destCity}
                </h2>
              </div>
              <div className="text-right text-xs text-[#44474e] tabular-nums space-y-1">
                <div>
                  <span className="print-badge">{load.status}</span>
                </div>
                {booking && <div className="font-mono font-bold">Booking: {booking.code}</div>}
                <div>Printed: {formatDateTimeIN(new Date().toISOString())}</div>
              </div>
            </div>

            <table className="print-table">
              <thead>
                <tr>
                  <th>Consignor</th>
                  <th>Origin Gate</th>
                  <th>Destination Gate</th>
                  <th>Cargo &amp; HSN</th>
                  <th>Vehicle Spec</th>
                  <th>Target Budget</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>{load.consignorName}</td>
                  <td>
                    {load.originCity}
                    <br />
                    <span className="text-[#44474e]">{load.originAddress}</span>
                  </td>
                  <td>
                    {load.destCity}
                    <br />
                    <span className="text-[#44474e]">{load.destAddress}</span>
                  </td>
                  <td>
                    {load.material} ({load.weightMt} MT)
                    <br />
                    HSN: {load.hsn}
                    {load.ewayBillNumber && (
                      <>
                        <br />
                        EWB: {load.ewayBillNumber} ({load.ewayBillStatus || 'LINKED'})
                      </>
                    )}
                  </td>
                  <td>
                    {load.vehicleType}
                    <br />
                    Load: {formatDateIN(load.loadingAt)} ({load.distanceKm} km)
                  </td>
                  <td className="font-mono font-bold">{formatINR(load.budgetPaise)}</td>
                </tr>
              </tbody>
            </table>

            {sortedBids.length > 0 && (
              <div className="print-avoid-break pt-1">
                <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#001633] mb-1">
                  Recorded Bid &amp; Counteroffer Schedule ({sortedBids.length})
                </div>
                <table className="print-table">
                  <thead>
                    <tr>
                      <th>Transporter / Party</th>
                      <th>Role</th>
                      <th>Rating</th>
                      <th>Quoted Freight</th>
                      <th>Escrow Split</th>
                      <th>Status</th>
                      <th>Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedBids.map((b) => {
                      const bAdv = b.advancePercent ?? 15;
                      return (
                        <tr key={`print-${b.id}`}>
                          <td>{b.transporterName}</td>
                          <td>{b.proposedByRole}</td>
                          <td>{b.transporterRating.toFixed(1)} / 5</td>
                          <td className="font-mono font-bold">{formatINR(b.amountPaise)}</td>
                          <td className="tabular-nums">
                            {bAdv}% Adv / {100 - bAdv}% POD
                          </td>
                          <td>
                            <span className="print-badge">{b.status}</span>
                          </td>
                          <td className="tabular-nums">{formatDateTimeIN(b.createdAt)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start print-grid-2">
            {/* Left: Load Details, 2-Way Live Negotiation Room, Bid Thread & Nearby Trucks */}
            <div className="lg:col-span-7 space-y-4">
              <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4 print-avoid-break">
                <div className="space-y-1">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span className="font-display text-lg font-bold text-[#001633]">
                      {load.originCity} → {load.destCity}
                    </span>
                    <StatusBadge status={load.status} />
                  </div>
                  <div className="text-xs text-[#44474e]">
                    {load.distanceKm} km · {load.vehicleType} · Budget {formatINR(load.budgetPaise)}
                    {user?.role === 'TRANSPORTER' && (load.competingOfferCount ?? 0) > 0 && (
                      <span> · {load.competingOfferCount} competing offer(s) active</span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 no-print">
                  <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                    Sort
                  </span>
                  {(['latest', 'price', 'rating'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setSortBy(mode)}
                      className={`px-2.5 py-1.5 rounded text-xs font-medium capitalize cursor-pointer ${
                        sortBy === mode
                          ? 'bg-[#001633] text-white'
                          : 'bg-[#f2f4f7] text-[#44474e] hover:text-[#001633]'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              {/* Bidder Thread Selector for Consignor / Admin */}
              {user?.role !== 'TRANSPORTER' && bidderThreads.length > 1 && (
                <div className="bg-white border border-[#e0e3e6] rounded-lg p-3.5 space-y-2 no-print">
                  <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                    Select Transporter Negotiation Thread ({bidderThreads.length})
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {bidderThreads.map((th) => {
                      const active = activeThreadCompanyId === th.companyId;
                      return (
                        <button
                          key={th.companyId}
                          type="button"
                          onClick={() => {
                            setSelectedThreadCompanyId(th.companyId);
                            setSelectedBidId(th.latestBid.id);
                            setCounterAmountRupees(
                              String(Math.round(th.latestBid.amountPaise / 100))
                            );
                            setCounterAdvancePercent(String(th.latestBid.advancePercent ?? 15));
                          }}
                          className={`px-3 py-2 rounded-lg border text-xs text-left cursor-pointer transition-colors ${
                            active
                              ? 'bg-[#001633] border-[#001633] text-white'
                              : 'bg-[#f7f9fc] border-[#e0e3e6] text-[#001633] hover:border-[#3e608b]'
                          }`}
                        >
                          <div className="font-semibold">{th.transporterName}</div>
                          <div
                            className={`text-[11px] tabular-nums ${
                              active ? 'text-[#d5e3ff]' : 'text-[#44474e]'
                            }`}
                          >
                            {formatINR(th.latestBid.amountPaise)} · {th.latestBid.status}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 2-Way Intelligent Bidding Live Chat Room */}
              <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden no-print">
                <div className="px-5 py-3.5 border-b border-[#e0e3e6] bg-[#f7f9fc] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-[#001633]" />
                    <span className="font-display text-sm font-bold text-[#001633]">
                      2-Way Live Negotiation Room
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#218653]">
                    <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Real-time Consignor ↔ Transporter Sync</span>
                  </span>
                </div>

                {/* Deal Convergence Assistant */}
                {convergenceInfo &&
                  !booking &&
                  (load.status === 'OPEN' || load.status === 'NEGOTIATING') && (
                    <div className="px-5 py-3 border-b border-[#e0e3e6] bg-[#fcfdfe] flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
                        <span className="inline-flex items-center gap-1 font-semibold text-[#001633]">
                          <Sparkles className="w-3.5 h-3.5 text-[#da7912]" />
                          <span>Deal Convergence:</span>
                        </span>
                        <span className="text-[#44474e]">
                          Target{' '}
                          <strong className="text-[#001633]">
                            {formatINR(convergenceInfo.target)}
                          </strong>
                        </span>
                        <span className="text-[#44474e]">
                          Active Offer{' '}
                          <strong className="text-[#001633]">
                            {formatINR(convergenceInfo.offer)}
                          </strong>
                        </span>
                        <span
                          className={`font-semibold ${
                            convergenceInfo.aligned
                              ? 'text-[#218653]'
                              : convergenceInfo.diff > 0
                              ? 'text-[#b55f06]'
                              : 'text-[#218653]'
                          }`}
                        >
                          {convergenceInfo.aligned
                            ? 'Aligned within 2%'
                            : convergenceInfo.diff > 0
                            ? `Gap +${formatINR(convergenceInfo.diff)}`
                            : `${formatINR(Math.abs(convergenceInfo.diff))} below target`}
                        </span>
                      </div>

                      {!convergenceInfo.aligned && activeBid && (
                        <button
                          type="button"
                          onClick={() => {
                            setCounterAmountRupees(
                              String(Math.round(convergenceInfo.midpoint / 100))
                            );
                            pushToast(
                              `Pre-filled midpoint compromise ${formatINR(
                                convergenceInfo.midpoint
                              )} in Offer Controls.`,
                              'info'
                            );
                            scrollToOfferControls();
                          }}
                          className="px-2.5 py-1.5 rounded border border-[#3e608b] bg-white hover:bg-[#f4f8ff] text-[11px] font-semibold text-[#3e608b] cursor-pointer whitespace-nowrap"
                        >
                          Use Midpoint {formatINR(convergenceInfo.midpoint)}
                        </button>
                      )}
                    </div>
                  )}

                {/* Unified Live Timeline */}
                <div
                  ref={chatScrollRef}
                  className="max-h-72 overflow-y-auto p-4 space-y-2.5 bg-[#f7f9fc]"
                >
                  {visibleMessages.length === 0 ? (
                    <div className="py-6 text-center text-xs text-[#44474e]">
                      {user?.role === 'TRANSPORTER' && threadBids.length === 0
                        ? 'Place an initial quote on the right or send a quick message below to negotiate rate, detention, or truck placement.'
                        : 'Live room connected. Discuss freight terms, gate detention, or loading timing directly.'}
                    </div>
                  ) : (
                    visibleMessages.map((msg) => {
                      if (msg.kind === 'SYSTEM') {
                        return (
                          <div
                            key={msg.id}
                            className="px-3 py-2 rounded bg-[#e6f4ec] border border-[#a7dec0] text-xs text-[#001633] flex items-center gap-2"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 text-[#218653] shrink-0" />
                            <span>{msg.text}</span>
                          </div>
                        );
                      }
                      const isMine =
                        msg.senderRole === user?.role &&
                        (user?.role !== 'TRANSPORTER' ||
                          !msg.transporterCompanyId ||
                          msg.transporterCompanyId === user.companyId);
                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                        >
                          <div
                            className={`max-w-[85%] rounded-lg px-3.5 py-2.5 text-xs border ${
                              msg.kind === 'OFFER_EVENT'
                                ? 'bg-white border-[#3e608b]/40 text-[#001633]'
                                : isMine
                                ? 'bg-[#001633] border-[#001633] text-white'
                                : 'bg-white border-[#e0e3e6] text-[#191c1e]'
                            }`}
                          >
                            <div
                              className={`flex items-center justify-between gap-3 text-[10px] mb-1 ${
                                msg.kind === 'CHAT' && isMine
                                  ? 'text-[#d5e3ff]'
                                  : 'text-[#74777f]'
                              }`}
                            >
                              <span className="font-semibold">
                                {msg.senderName} ({msg.senderRole})
                              </span>
                              <span className="tabular-nums">
                                {new Date(msg.createdAt).toLocaleTimeString('en-IN', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>
                            <div className="leading-relaxed">{msg.text}</div>
                            {msg.termsChecklist && msg.termsChecklist.length > 0 && (
                              <div className="mt-1.5 pt-1.5 border-t border-black/10 text-[11px] text-[#3e608b]">
                                Stand: {msg.termsChecklist.join(' · ')}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Quick Commercial Stand Chips + Chat Composer */}
                {!booking?.advancePaid &&
                  (load.status === 'OPEN' || load.status === 'NEGOTIATING') && (
                    <div className="p-3.5 border-t border-[#e0e3e6] bg-white space-y-2.5">
                      <div className="flex flex-wrap gap-1.5">
                        {QUICK_CHAT_CHIPS.map((chip) => (
                          <button
                            key={chip}
                            type="button"
                            disabled={sendingChat}
                            onClick={() => void handleSendChat(undefined, chip)}
                            className="px-2.5 py-1 rounded border border-[#e0e3e6] bg-[#f7f9fc] hover:border-[#001633] text-[11px] font-medium text-[#001633] cursor-pointer disabled:opacity-50"
                          >
                            + {chip}
                          </button>
                        ))}
                      </div>
                      <form onSubmit={(e) => void handleSendChat(e)} className="flex gap-2">
                        <input
                          type="text"
                          value={chatText}
                          onChange={(e) => setChatText(e.target.value)}
                          placeholder="Negotiate rate, detention, tarpaulin or dispatch timing..."
                          className="flex-1 h-10 px-3 rounded border border-[#c4c6cf] text-xs text-[#001633]"
                        />
                        <button
                          type="submit"
                          disabled={sendingChat || !chatText.trim()}
                          className="h-10 px-4 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Send</span>
                        </button>
                      </form>
                    </div>
                  )}
              </div>

              {/* Bid Thread List */}
              <div className="bg-white border border-[#e0e3e6] rounded-lg divide-y divide-[#e0e3e6]">
                {sortedBids.length === 0 ? (
                  <div className="p-6 text-center text-sm text-[#44474e]">
                    {user?.role === 'TRANSPORTER'
                      ? 'You have not placed a quote on this load yet. Use Offer Controls to submit your initial quote and commercial stand.'
                      : 'No bids placed yet on this load. Send a direct quotation to a nearby truck below or wait for open bids.'}
                  </div>
                ) : (
                  sortedBids.map((bid) => {
                    const isMine =
                      (user?.role === 'CONSIGNOR' && bid.proposedByRole === 'CONSIGNOR') ||
                      (user?.role === 'TRANSPORTER' && bid.proposedByRole === 'TRANSPORTER');
                    const isSelected = activeBid?.id === bid.id;

                    return (
                      <div
                        key={bid.id}
                        onClick={() => {
                          setSelectedBidId(bid.id);
                          setCounterAmountRupees(String(Math.round(bid.amountPaise / 100)));
                          setCounterAdvancePercent(String(bid.advancePercent ?? 15));
                          if (bid.proposedVehicleId) setCounterVehicleId(bid.proposedVehicleId);
                          if (bid.termsChecklist) setCounterTerms(bid.termsChecklist);
                        }}
                        className={`p-5 transition-colors cursor-pointer print-avoid-break ${
                          isSelected ? 'bg-[#d5e3ff]/20' : 'hover:bg-[#f7f9fc]'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-[#001633]">
                                {bid.proposedByRole === 'CONSIGNOR'
                                  ? `${load.consignorName} (Consignor Counter)`
                                  : bid.transporterName}
                              </span>
                              {bid.proposedByRole !== 'CONSIGNOR' && (
                                <RatingStars
                                  rating={bid.transporterRating}
                                  reviewCount={bid.transporterReviewCount}
                                  size="xs"
                                />
                              )}
                              {isMine && (
                                <span className="text-[11px] font-medium text-[#3e608b]">
                                  · You
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-[#74777f] flex flex-wrap items-center gap-2">
                              <span>
                                {formatDateTimeIN(bid.createdAt)}
                                {bid.parentBidId && ' · Counteroffer in thread'}
                              </span>
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#f2f4f7] border border-[#e0e3e6] text-[10px] font-bold text-[#001633] tabular-nums">
                                {bid.advancePercent ?? 15}% Adv / {100 - (bid.advancePercent ?? 15)}
                                % POD
                              </span>
                              {bid.proposedVehicleRegNo && (
                                <span className="font-mono text-[11px] font-semibold text-[#001633]">
                                  · Truck {bid.proposedVehicleRegNo}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-3">
                            <span className="font-display text-lg font-bold text-[#001633] tabular-nums">
                              {formatINR(bid.amountPaise)}
                            </span>
                            <StatusBadge status={bid.status} />
                          </div>
                        </div>

                        {bid.termsChecklist && bid.termsChecklist.length > 0 && (
                          <div className="mt-2 text-xs text-[#3e608b]">
                            <strong>Commercial Stand:</strong> {bid.termsChecklist.join(' · ')}
                          </div>
                        )}

                        {bid.note && (
                          <p className="mt-2.5 text-sm text-[#44474e] bg-[#f7f9fc] border border-[#e0e3e6] rounded px-3 py-2">
                            {bid.note}
                          </p>
                        )}

                        {user?.role === 'CONSIGNOR' &&
                          bid.status === 'PENDING' &&
                          (load.status === 'OPEN' || load.status === 'NEGOTIATING') && (
                            <div className="mt-3 flex flex-wrap items-center gap-2 no-print">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleAccept(bid.id);
                                }}
                                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 h-11 sm:h-9 px-3.5 rounded bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Accept &amp; Lock Quote</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleReject(bid.id);
                                }}
                                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 h-11 sm:h-9 px-3 rounded border border-[#c4c6cf] text-xs font-semibold text-[#ba1a1a] hover:bg-[#ffdad6]/40 cursor-pointer whitespace-nowrap"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Reject</span>
                              </button>
                            </div>
                          )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Load Details & GST E-Way Bill Compliance */}
              <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4 print-avoid-break">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#e0e3e6]">
                  <div>
                    <h2 className="font-display text-base font-bold text-[#001633]">
                      Load Details
                    </h2>
                    <p className="text-xs text-[#44474e]">
                      Pickup/drop gates, cargo specification, and dispatch schedule for {load.code}.
                    </p>
                  </div>
                  <span className="font-mono text-xs font-semibold text-[#3e608b] tabular-nums">
                    Loading {formatDateIN(load.loadingAt)}
                  </span>
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-xs">
                  <div>
                    <dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                      Origin Gate
                    </dt>
                    <dd className="text-[#001633] font-medium mt-0.5">
                      {load.originCity} — {load.originAddress}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                      Destination Gate
                    </dt>
                    <dd className="text-[#001633] font-medium mt-0.5">
                      {load.destCity} — {load.destAddress}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                      Material &amp; HSN
                    </dt>
                    <dd className="text-[#191c1e] font-medium mt-0.5 tabular-nums">
                      {load.material} · HSN {load.hsn} · {load.weightMt} MT
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                      Consignor &amp; Fleet Spec
                    </dt>
                    <dd className="text-[#191c1e] font-medium mt-0.5">
                      {load.consignorName} · {load.vehicleType}
                    </dd>
                  </div>
                  {load.handlingNotes && (
                    <div className="sm:col-span-2">
                      <dt className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                        Handling Notes
                      </dt>
                      <dd className="text-[#44474e] mt-0.5">{load.handlingNotes}</dd>
                    </div>
                  )}
                </dl>
              </div>

              <EwayBillModule
                load={load}
                canEdit={Boolean(
                  user &&
                    (user.role === 'ADMIN' ||
                      (user.role === 'CONSIGNOR' && load.consignorId === user.companyId))
                )}
                onUpdated={(nextLoad) => setLoad(nextLoad)}
              />

              {/* 10 km GPS Nearby Trucks for Consignor Direct Quotation */}
              {user?.role === 'CONSIGNOR' &&
                (load.status === 'OPEN' || load.status === 'NEGOTIATING') &&
                nearbyTrucks.length > 0 && (
                  <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden no-print">
                    <div className="px-5 py-3.5 border-b border-[#e0e3e6] bg-[#f7f9fc] flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <MapPin className="w-4 h-4 text-[#218653]" />
                        <span className="font-display text-sm font-bold text-[#001633]">
                          {nearbyFallback
                            ? `Registered Fleet Near ${load.originCity} Corridor`
                            : `GPS Matched Trucks Within 10 km of ${load.originCity}`}
                        </span>
                      </div>
                      <Link
                        to={`/consignor/trucks?city=${encodeURIComponent(
                          load.originCity
                        )}&dest=${encodeURIComponent(load.destCity)}`}
                        className="text-xs font-semibold text-[#3e608b] hover:underline"
                      >
                        Open Full Map Matcher →
                      </Link>
                    </div>

                    <div className="divide-y divide-[#e0e3e6]">
                      {nearbyTrucks.slice(0, 4).map((trk) => (
                        <div
                          key={trk.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <Truck className="w-4 h-4 text-[#001633]" />
                              <span className="font-mono text-sm font-bold text-[#001633]">
                                {trk.regNo}
                              </span>
                              {typeof trk.distanceFromSourceKm === 'number' && (
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    trk.within10Km
                                      ? 'bg-[#e6f4ec] text-[#218653] border border-[#a7dec0]'
                                      : 'bg-[#f2f4f7] text-[#44474e] border border-[#c4c6cf]'
                                  }`}
                                >
                                  {trk.distanceFromSourceKm.toFixed(1)} km away
                                </span>
                              )}
                              <RatingStars
                                rating={trk.ownerRating}
                                reviewCount={trk.ownerReviewCount}
                                size="xs"
                              />
                            </div>
                            <div className="text-xs text-[#44474e]">
                              {trk.category} ({trk.capacityMt} MT) ·{' '}
                              {trk.currentLocationLabel || trk.availableCity}
                            </div>
                            <div className="text-[11px] text-[#74777f] flex flex-wrap gap-3">
                              <span className="inline-flex items-center gap-1">
                                <Phone className="w-3 h-3" />
                                Owner: {trk.ownerContactName || trk.ownerName} ({trk.ownerPhone})
                              </span>
                              {trk.driverName && (
                                <span>
                                  Driver: {trk.driverName} ({trk.driverPhone || '—'})
                                </span>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={quotingTruckId === trk.id}
                            onClick={() => void handleSendTruckQuote(trk)}
                            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>
                              {quotingTruckId === trk.id
                                ? 'Sending...'
                                : `Quote ${formatINR(load.budgetPaise)}`}
                            </span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
            </div>

            {/* Right: Live Negotiation Control Panel & Market Rate Reference */}
            <aside className="lg:col-span-5 space-y-4">
              <div
                id="offer-controls-panel"
                className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4 print-avoid-break scroll-mt-20"
              >
                <div className="flex items-center justify-between pb-3 border-b border-[#e0e3e6]">
                  <span className="font-display text-base font-bold text-[#001633]">
                    {canTransporterPlaceInitialBid ? 'Submit Freight Quote' : 'Offer Controls'}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#218653] no-print">
                    <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                    Live Room
                  </span>
                </div>

                {!canTransporterPlaceInitialBid && (
                  <dl className="space-y-2 text-sm">
                    <div className="flex justify-between">
                      <dt className="text-[#44474e]">Consignor Budget</dt>
                      <dd className="font-semibold tabular-nums">
                        {formatINR(load.budgetPaise)}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-[#44474e]">Selected Offer</dt>
                      <dd className="font-display font-bold text-[#001633] tabular-nums text-right">
                        {activeBid ? (
                          <div>
                            <div>{formatINR(activeBid.amountPaise)}</div>
                            <div className="text-[11px] font-semibold text-[#3e608b]">
                              {activeBid.advancePercent ?? 15}% Adv ·{' '}
                              {100 - (activeBid.advancePercent ?? 15)}% POD
                            </div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </dd>
                    </div>
                  </dl>
                )}

                {booking ? (
                  <div className="p-4 rounded bg-[#e6f4ec] border border-[#a7dec0] space-y-3">
                    <div>
                      <div className="text-sm font-bold text-[#218653]">
                        Locked into Booking {booking.code}
                      </div>
                      <div className="text-xs text-[#191c1e] tabular-nums mt-0.5">
                        Agreed: {formatINR(booking.agreedPaise)} · {getAdvancePercent(booking)}%
                        Advance: {formatINR(booking.advancePaise)}
                      </div>
                    </div>
                    <UnlockedContactsCard booking={booking} compact />
                    {user?.role === 'CONSIGNOR' && !booking.advancePaid && (
                      <button
                        type="button"
                        onClick={() => navigate(`/bookings/${booking.id}/checkout`)}
                        className="w-full h-10 rounded bg-[#001633] text-white text-xs font-semibold cursor-pointer no-print"
                      >
                        Proceed to Escrow Checkout
                      </button>
                    )}
                  </div>
                ) : canTransporterPlaceInitialBid ? (
                  <div className="no-print">
                    <FreightBidForm
                      load={load}
                      fleetVehicles={fleetVehicles}
                      submitLabel="Place Initial Bid"
                      onSubmitted={() => void fetchDetail()}
                    />
                  </div>
                ) : (
                  activeBid &&
                  (load.status === 'OPEN' || load.status === 'NEGOTIATING') && (
                    <div className="space-y-3 pt-2 border-t border-[#e0e3e6] no-print">
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                          Counteroffer Amount (INR)
                        </label>
                        <div className="flex">
                          <span className="inline-flex items-center px-3 h-10 rounded-l border border-r-0 border-[#c4c6cf] bg-[#f2f4f7] text-sm font-bold">
                            ₹
                          </span>
                          <input
                            type="number"
                            value={counterAmountRupees}
                            onChange={(e) => setCounterAmountRupees(e.target.value)}
                            className="flex-1 h-10 px-3 rounded-r border border-[#c4c6cf] text-sm font-semibold tabular-nums"
                          />
                        </div>
                      </div>

                      <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#001633]">
                            Escrow Advance %
                          </label>
                          <div className="flex items-center gap-1">
                            {[10, 15, 25, 50].map((pct) => (
                              <button
                                key={pct}
                                type="button"
                                onClick={() => setCounterAdvancePercent(String(pct))}
                                className={`px-2 py-0.5 rounded text-[11px] font-semibold border cursor-pointer ${
                                  Number(counterAdvancePercent) === pct
                                    ? 'bg-[#001633] text-white border-[#001633]'
                                    : 'bg-white text-[#44474e] border-[#c4c6cf] hover:border-[#001633]'
                                }`}
                              >
                                {pct}%
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min={1}
                            max={100}
                            step={1}
                            value={counterAdvancePercent}
                            onChange={(e) => setCounterAdvancePercent(e.target.value)}
                            className="w-20 h-9 px-2.5 rounded border border-[#c4c6cf] bg-white text-sm font-bold tabular-nums"
                          />
                          <span className="text-[11px] text-[#44474e] tabular-nums">
                            % before dispatch ·{' '}
                            {Math.max(
                              0,
                              100 - Math.min(100, Math.max(0, Number(counterAdvancePercent) || 0))
                            )}
                            % on POD
                          </span>
                        </div>
                        {Number(counterAmountRupees) > 0 &&
                          Number(counterAdvancePercent) >= 1 &&
                          Number(counterAdvancePercent) <= 100 && (
                            <div className="text-[11px] text-[#44474e] flex justify-between pt-1 border-t border-[#e0e3e6] tabular-nums">
                              <span>
                                Advance:{' '}
                                <strong className="text-[#001633]">
                                  {formatINR(
                                    Math.round(
                                      (Number(counterAmountRupees) *
                                        100 *
                                        Number(counterAdvancePercent)) /
                                        100
                                    )
                                  )}
                                </strong>
                              </span>
                              <span>
                                POD:{' '}
                                <strong className="text-[#001633]">
                                  {formatINR(
                                    Math.round(Number(counterAmountRupees) * 100) -
                                      Math.round(
                                        (Number(counterAmountRupees) *
                                          100 *
                                          Number(counterAdvancePercent)) /
                                          100
                                      )
                                  )}
                                </strong>
                              </span>
                            </div>
                          )}
                      </div>

                      {user?.role === 'TRANSPORTER' && fleetVehicles.length > 0 && (
                        <div>
                          <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                            Offered Fleet Truck
                          </label>
                          <select
                            value={counterVehicleId}
                            onChange={(e) => setCounterVehicleId(e.target.value)}
                            className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] bg-white text-xs text-[#001633]"
                          >
                            <option value="">Keep current / assign later</option>
                            {fleetVehicles.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.regNo} · {v.capacityMt} MT · {v.category}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                          Terms &amp; Conditions Stand
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          {TERMS_STAND_OPTIONS.map((term) => {
                            const checked = counterTerms.includes(term);
                            return (
                              <button
                                key={term}
                                type="button"
                                onClick={() =>
                                  setCounterTerms((prev) =>
                                    prev.includes(term)
                                      ? prev.filter((x) => x !== term)
                                      : [...prev, term]
                                  )
                                }
                                className={`text-left px-2 py-1.5 rounded border text-[11px] flex items-center gap-1.5 cursor-pointer ${
                                  checked
                                    ? 'bg-[#f4f8ff] border-[#001633] text-[#001633] font-semibold'
                                    : 'bg-white border-[#e0e3e6] text-[#44474e]'
                                }`}
                              >
                                <span
                                  className={`w-3.5 h-3.5 rounded-xs border flex items-center justify-center shrink-0 ${
                                    checked
                                      ? 'bg-[#001633] border-[#001633] text-white'
                                      : 'border-[#c4c6cf]'
                                  }`}
                                >
                                  {checked && <Check className="w-2.5 h-2.5" />}
                                </span>
                                <span className="truncate">{term}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                          Terms / Note
                        </label>
                        <input
                          type="text"
                          value={counterNote}
                          onChange={(e) => setCounterNote(e.target.value)}
                          placeholder="e.g. Including weighbridge & tarpaulin"
                          className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm"
                        />
                      </div>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleCounter()}
                        className="w-full h-10 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>Send Counteroffer</span>
                      </button>

                      {user?.role === 'CONSIGNOR' && activeBid.status === 'PENDING' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleAccept(activeBid.id)}
                          className="w-full h-10 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer"
                        >
                          Accept {formatINR(activeBid.amountPaise)} &amp; Lock Quote
                        </button>
                      )}
                    </div>
                  )
                )}
              </div>

              {benchmark && (
                <div className="print-avoid-break">
                  <MarketRateReferencePanel
                    load={load}
                    benchmark={benchmark}
                    selectedOfferPaise={activeBid?.amountPaise}
                    canApplyBenchmark={Boolean(
                      !booking &&
                        activeBid &&
                        (load.status === 'OPEN' || load.status === 'NEGOTIATING')
                    )}
                    onApplyBenchmark={(paise) => {
                      setCounterAmountRupees(String(Math.round(paise / 100)));
                      pushToast(
                        `Counteroffer updated to industry median (${formatINR(paise)}).`,
                        'info'
                      );
                    }}
                  />
                </div>
              )}
            </aside>
          </div>

          {/* Print-Only Commercial Record Footer */}
          <div className="print-only pt-4 border-t border-[#c4c6cf] flex items-center justify-between text-xs text-[#44474e]">
            <span>Golden Wheels Roadlines · A4 Freight Bid &amp; Commercial Benchmark Schedule</span>
            <span className="font-mono">{load.code}</span>
          </div>
        </div>
      ) : (
        <div className="p-8 bg-white border border-[#e0e3e6] rounded-lg text-sm text-[#44474e]">
          Load negotiation thread not found.
        </div>
      )}

      {load && (
        <LoadQrModal
          open={qrOpen}
          onClose={() => setQrOpen(false)}
          loadCode={load.code}
          loadId={load.id}
          tripId={load.tripId}
          originCity={load.originCity}
          destCity={load.destCity}
        />
      )}

      {hasMobileStickyBar && load && (
        <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-16 px-4 bg-white border-t border-[#e0e3e6] flex items-center justify-between gap-3 no-print">
          {booking && user?.role === 'CONSIGNOR' && !booking.advancePaid ? (
            <>
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                  {getAdvancePercent(booking)}% Escrow Due
                </div>
                <div className="font-display font-bold text-sm text-[#001633] tabular-nums truncate">
                  {formatINR(booking.advancePaise)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate(`/bookings/${booking.id}/checkout`)}
                className="px-4 h-11 rounded-lg bg-[#001633] text-white text-xs font-semibold shrink-0"
              >
                Escrow Checkout
              </button>
            </>
          ) : canTransporterPlaceInitialBid ? (
            <>
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                  Consignor Budget
                </div>
                <div className="font-display font-bold text-sm text-[#001633] tabular-nums truncate">
                  {formatINR(load.budgetPaise)}
                </div>
              </div>
              <button
                type="button"
                onClick={scrollToOfferControls}
                className="px-4 h-11 rounded-lg bg-[#001633] text-white text-xs font-semibold shrink-0"
              >
                Place Bid &amp; Quote
              </button>
            </>
          ) : (
            activeBid && (
              <>
                <div className="min-w-0">
                  <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                    Selected Offer
                  </div>
                  <div className="font-display font-bold text-sm text-[#001633] tabular-nums truncate">
                    {formatINR(activeBid.amountPaise)}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCounter()}
                    className="px-3 h-11 rounded-lg border border-[#001633] text-[#001633] text-xs font-semibold"
                  >
                    Counter
                  </button>
                  {user?.role === 'CONSIGNOR' && activeBid.status === 'PENDING' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleAccept(activeBid.id)}
                      className="px-3.5 h-11 rounded-lg bg-[#218653] text-white text-xs font-semibold"
                    >
                      Accept
                    </button>
                  )}
                </div>
              </>
            )
          )}
        </div>
      )}
    </DashboardShell>
  );
}
