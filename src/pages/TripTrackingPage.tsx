import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileDown,
  FileText,
  Navigation,
  Printer,
  QrCode,
  Receipt,
  Smartphone,
  Star,
  Truck,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { BrandMark } from '../components/BrandMark';
import { EscrowSummaryPanel } from '../components/EscrowSummaryPanel';
import { EwayBillModule } from '../components/EwayBillModule';
import { IndiaCorridorMap } from '../components/IndiaCorridorMap';
import { LiveTripGoogleMap, type LiveEtaSummary } from '../components/LiveTripGoogleMap';
import { LoadQrModal } from '../components/LoadQrModal';
import { RatingStars, StarRatingInput } from '../components/RatingStars';
import { SplitDetailSkeleton } from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { TripInvoiceModal } from '../components/TripInvoiceModal';
import { TripProgressBar } from '../components/TripProgressBar';
import { UnlockedContactsCard } from '../components/UnlockedContactsCard';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { api, downloadFile } from '../lib/api';
import {
  formatDateIN,
  formatDateTimeIN,
  formatINR,
  getAdvancePercent,
  type Booking,
  type Dispute,
  type DocumentRecord,
  type Load,
  type Review,
  type Trip,
  type TripInvoiceData,
  type Vehicle,
} from '../types';

const REVIEW_TAGS = ['On-Time Delivery', 'Clean POD', 'Safe Driving', 'Prompt Updates', 'Zero Damage'];

export function TripTrackingPage({ tripId }: { tripId: string }) {
  const { user } = useAuth();
  const { t } = useI18n();
  const { pushToast } = useToast();

  const isMobileView =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('view') === 'mobile';

  const [trip, setTrip] = useState<Trip | null>(null);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [load, setLoad] = useState<Load | null>(null);
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [transporterRating, setTransporterRating] = useState<number>(4.8);
  const [transporterReviewCount, setTransporterReviewCount] = useState<number>(0);
  const [driverRating, setDriverRating] = useState<number>(4.8);
  const [driverReviewCount, setDriverReviewCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);

  const [disputeModalOpen, setDisputeModalOpen] = useState(false);
  const [disputeReason, setDisputeReason] = useState('Transit delay & SLA breach');
  const [disputeDesc, setDisputeDesc] = useState('');
  const [submittingDispute, setSubmittingDispute] = useState(false);
  const [liveEta, setLiveEta] = useState<LiveEtaSummary | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [invoice, setInvoice] = useState<TripInvoiceData | null>(null);
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [downloadingInvoice, setDownloadingInvoice] = useState(false);

  const [myTransporterStars, setMyTransporterStars] = useState(5);
  const [myDriverStars, setMyDriverStars] = useState(5);
  const [myComment, setMyComment] = useState('');
  const [myTags, setMyTags] = useState<string[]>(['On-Time Delivery', 'Clean POD']);
  const [submittingReview, setSubmittingReview] = useState(false);

  const fetchTrip = useCallback(async () => {
    try {
      const res = await api<{
        trip: Trip;
        booking: Booking;
        load: Load;
        vehicle: Vehicle;
        documents: DocumentRecord[];
        disputes: Dispute[];
        reviews?: Review[];
        transporterRating?: number;
        transporterReviewCount?: number;
        driverRating?: number;
        driverReviewCount?: number;
      }>(`/trips/${tripId}`);
      setTrip(res.trip);
      setBooking(res.booking);
      setLoad(res.load);
      setVehicle(res.vehicle);
      setDocuments(res.documents);
      setDisputes(res.disputes);
      setReviews(res.reviews ?? []);
      setTransporterRating(res.transporterRating ?? 4.8);
      setTransporterReviewCount(res.transporterReviewCount ?? 0);
      setDriverRating(res.driverRating ?? 4.8);
      setDriverReviewCount(res.driverReviewCount ?? 0);

      if (res.trip?.deliveredAt || res.load?.status === 'DELIVERED') {
        try {
          const inv = await api<TripInvoiceData>(`/trips/${tripId}/invoice`);
          setInvoice(inv);
        } catch {
          setInvoice(null);
        }
      } else {
        setInvoice(null);
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [tripId, pushToast]);

  useEffect(() => {
    void fetchTrip();
    const es = new EventSource('/api/events');
    es.addEventListener('trip:ping', () => void fetchTrip());
    es.addEventListener('booking:updated', () => void fetchTrip());
    return () => es.close();
  }, [fetchTrip]);

  const simulatePing = async () => {
    if (!trip) return;
    const checkpoints = [
      { lat: 13.841, lng: 76.912, label: 'Hiriyur Toll Plaza, NH-48', ms: 'IN_TRANSIT' },
      { lat: 13.341, lng: 77.101, label: 'Tumakuru Industrial Bypass', ms: 'AT_DESTINATION' },
      { lat: 12.818, lng: 77.692, label: 'Bommasandra Gate 2', ms: 'AT_DESTINATION' },
    ];
    const next = checkpoints[trip.pings.length % checkpoints.length];
    try {
      await api(`/trips/${trip.id}/ping`, {
        method: 'POST',
        body: JSON.stringify({
          lat: next.lat,
          lng: next.lng,
          locationLabel: next.label,
          speedKmph: 59,
          milestoneKey: next.ms,
        }),
      });
      pushToast(`GPS checkpoint logged: ${next.label}`, 'success');
      void fetchTrip();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleRaiseDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!booking) return;
    setSubmittingDispute(true);
    try {
      await api(`/bookings/${booking.id}/disputes`, {
        method: 'POST',
        body: JSON.stringify({
          reason: disputeReason,
          description: disputeDesc,
          evidenceKeys: ['gate-inspection-photo.jpg'],
        }),
      });
      setDisputeModalOpen(false);
      setDisputeDesc('');
      const balPct = 100 - getAdvancePercent(booking);
      pushToast(`Dispute filed. Remaining ${balPct}% escrow release is paused.`, 'info');
      void fetchTrip();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSubmittingDispute(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trip) return;
    setSubmittingReview(true);
    try {
      await api(`/trips/${trip.id}/review`, {
        method: 'POST',
        body: JSON.stringify({
          transporterRating: myTransporterStars,
          driverRating: myDriverStars,
          comment: myComment.trim() || 'Clean corridor dispatch and timely delivery.',
          tags: myTags,
        }),
      });
      setMyComment('');
      pushToast('Thank you! Transporter & Driver ratings updated.', 'success');
      void fetchTrip();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleDownloadInvoicePdf = async () => {
    if (!trip) return;
    setDownloadingInvoice(true);
    try {
      const filename = `${invoice?.invoiceNumber || `INV-${booking?.code || trip.id}`}.pdf`;
      await downloadFile(`/trips/${trip.id}/invoice.pdf`, filename);
      pushToast(`Downloaded ${filename}`, 'success');
    } catch (err) {
      pushToast((err as Error).message || 'Could not download invoice PDF.', 'error');
    } finally {
      setDownloadingInvoice(false);
    }
  };

  const hasOpenDispute = disputes.some((d) => d.status !== 'RESOLVED');
  const isTripCompleted = Boolean(trip?.deliveredAt || load?.status === 'DELIVERED');
  const alreadyReviewedByMe = Boolean(user && reviews.some((r) => r.reviewerId === user.id));

  return (
    <DashboardShell
      title={load ? `Live Trip · ${load.code}` : 'Live Trip Tracking'}
      subtitle={
        load && trip
          ? `${load.originCity} → ${load.destCity} · ETA: ${
              liveEta && !trip.deliveredAt
                ? `${liveEta.durationFormatted} (${liveEta.arrivalTimeFormatted} IST)`
                : trip.etaText
            }`
          : 'Real-time corridor telemetry and delivery milestones'
      }
      hideMobileBottomNav={isMobileView}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {trip && load && booking && (
            <>
              {isTripCompleted && (
                <>
                  <button
                    type="button"
                    disabled={downloadingInvoice}
                    onClick={() => void handleDownloadInvoicePdf()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#218653] hover:bg-[#196b42] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    <span>
                      {downloadingInvoice
                        ? 'Generating PDF...'
                        : t('invoice.downloadPdf', 'Download PDF Invoice')}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setInvoiceModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Receipt className="w-3.5 h-3.5 text-[#3e608b]" />
                    <span>{t('invoice.previewBtn', 'View Tax Invoice')}</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setQrOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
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
          {(user?.role === 'TRANSPORTER' || user?.role === 'ADMIN') && trip && !trip.deliveredAt && (
            <button
              type="button"
              onClick={() => void simulatePing()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#da7912] hover:bg-[#b55f06] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>Simulate GPS Ping</span>
            </button>
          )}
          {booking && !booking.balanceReleased && !hasOpenDispute && user?.role !== 'ADMIN' && (
            <button
              type="button"
              onClick={() => setDisputeModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#ba1a1a] text-[#ba1a1a] bg-white hover:bg-[#ffdad6]/40 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Raise a Dispute</span>
            </button>
          )}
        </div>
      }
    >
      {loading ? (
        <SplitDetailSkeleton mapHeight />
      ) : trip && load && booking ? (
        <div className="print-sheet space-y-6">
          {/* Mobile Driver Scan Inspection View Banner */}
          {isMobileView && (
            <div className="no-print bg-[#001633] text-white rounded-xl p-4 space-y-2.5 shadow-md">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#ffb77d]">
                  <Smartphone className="w-4 h-4" />
                  Driver Mobile Trip Console
                </span>
                <StatusBadge status={load.status} />
              </div>
              <div className="font-display text-lg font-bold">
                {load.code}: {load.originCity} → {load.destCity}
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs text-[#d5e3ff] bg-[#102b4e] rounded-lg p-3">
                <div>
                  <div className="text-[10px] uppercase text-[#afc7f3]">Vehicle & Driver</div>
                  <div className="font-mono font-bold text-white">
                    {vehicle?.regNo} · {booking.driverName}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-[#afc7f3]">Unloading Gate</div>
                  <div className="font-semibold text-white">{load.destAddress}</div>
                </div>
              </div>
            </div>
          )}

          {/* Print-Only Physical A4 Consignment & Trip Summary Header */}
          <div className="print-only pb-3 border-b-2 border-[#001633] space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <BrandMark />
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#3e608b]">
                  A4 Physical Trip Summary & Consignment Waybill
                </div>
                <h2 className="font-display text-lg font-extrabold text-[#001633]">
                  {load.code} · {load.originCity} → {load.destCity}
                </h2>
              </div>
              <div className="text-right text-xs text-[#44474e] tabular-nums space-y-1">
                <div className="font-mono font-bold text-[#001633]">Booking {booking.code}</div>
                <div>
                  <span className="print-badge">{load.status}</span>
                </div>
                <div>Printed: {formatDateTimeIN(new Date().toISOString())}</div>
              </div>
            </div>

            <table className="print-table">
              <thead>
                <tr>
                  <th>Consignor</th>
                  <th>Cargo & Weight</th>
                  <th>Vehicle & Driver</th>
                  <th>Distance / Loading</th>
                  <th>Escrow Agreed</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>{load.consignorName}</td>
                  <td>
                    {load.material} · {load.weightMt} MT
                  </td>
                  <td>
                    <span className="font-mono font-bold">{vehicle?.regNo || '—'}</span>
                    <br />
                    Driver: {booking.driverName || '—'} ({booking.driverPhone || 'Protected'})
                    {booking.ownerPhone && (
                      <>
                        <br />
                        Owner: {booking.ownerContactName || 'Fleet Owner'} ({booking.ownerPhone})
                      </>
                    )}
                  </td>
                  <td>
                    {formatDateIN(load.loadingAt)} · {load.distanceKm} km
                  </td>
                  <td className="font-mono font-bold">
                    {formatINR(booking.agreedPaise)}
                    <br />
                    <span className="text-[10px] font-normal">
                      Adv {getAdvancePercent(booking)}%: {booking.advancePaid ? 'Paid' : 'Due'}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <TripProgressBar trip={trip} load={load} variant="full" />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start print-grid-2">
            <div className="lg:col-span-7 space-y-6">
              <div className="no-print">
                <LiveTripGoogleMap
                  load={load}
                  trip={trip}
                  vehicle={vehicle ?? undefined}
                  booking={booking}
                  onEtaChange={setLiveEta}
                />
              </div>
              <div className="print-only print-map-box">
                <IndiaCorridorMap
                  originCity={load.originCity}
                  destCity={load.destCity}
                  pings={trip.pings}
                />
              </div>

              {hasOpenDispute && (
                <div className="bg-[#ffdad6]/50 border border-[#ba1a1a] rounded-lg p-4 flex items-start gap-3 print-avoid-break">
                  <AlertTriangle className="w-5 h-5 text-[#ba1a1a] shrink-0 mt-0.5" />
                  <div className="text-sm">
                    <div className="font-bold text-[#ba1a1a]">
                      Escrow Balance Release Paused — Open Dispute
                    </div>
                    <p className="text-[#191c1e] mt-0.5">
                      {disputes[0]?.reason}: {disputes[0]?.description}
                    </p>
                  </div>
                </div>
              )}

              {/* Documents */}
              <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-3 print-avoid-break">
                <h2 className="font-display text-base font-bold text-[#001633]">
                  Trip Documents &amp; POD
                </h2>
                <EwayBillModule
                  load={load}
                  compact
                  canEdit={Boolean(
                    user &&
                      (user.role === 'ADMIN' ||
                        (user.role === 'CONSIGNOR' && load.consignorId === user.companyId))
                  )}
                  onUpdated={(nextLoad) => setLoad(nextLoad)}
                />
                <div className="space-y-2.5 text-sm">
                  {trip.podFileKey ? (
                    <div className="flex items-center justify-between p-3 rounded bg-[#e6f4ec]/50 border border-[#a7dec0]">
                      <div className="flex items-center gap-2.5">
                        <FileText className="w-4 h-4 text-[#218653]" />
                        <span>
                          Signed POD ({trip.podFileKey}) · Receiver: {trip.receiverName}
                        </span>
                      </div>
                      <StatusBadge status="APPROVED" />
                    </div>
                  ) : (
                    documents.length === 0 && (
                      <div className="text-xs text-[#74777f] pt-1">
                        Proof of Delivery (POD) will appear here once uploaded by the transporter at
                        destination.
                      </div>
                    )
                  )}
                </div>
              </div>

              {/* Automated GST Tax Invoice Generator Card */}
              <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-3 no-print">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-bold text-[#001633] flex items-center gap-2">
                      <Receipt className="w-4 h-4 text-[#3e608b]" />
                      <span>{t('invoice.sectionTitle', 'Automated GST Tax Invoice')}</span>
                    </h2>
                    <p className="text-xs text-[#44474e] mt-0.5">
                      {isTripCompleted
                        ? t(
                            'invoice.unlockedSub',
                            'Compiled automatically from locked freight rate, GSTINs, and verified POD.'
                          )
                        : t(
                            'invoice.lockedSub',
                            'Unlocks automatically once delivery and signed POD are completed.'
                          )}
                    </p>
                  </div>
                  {isTripCompleted && invoice && (
                    <span className="font-mono text-xs font-bold text-[#218653] bg-[#e6f4ec] border border-[#a7dec0] px-2.5 py-1 rounded">
                      {invoice.invoiceNumber}
                    </span>
                  )}
                </div>

                {isTripCompleted && invoice ? (
                  <div className="space-y-3 pt-1">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] text-xs">
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                          Base Freight
                        </div>
                        <div className="font-semibold text-[#001633] tabular-nums mt-0.5">
                          {formatINR(invoice.financials.baseFreightPaise)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                          GST (SAC {invoice.sacCode})
                        </div>
                        <div className="font-semibold text-[#001633] tabular-nums mt-0.5">
                          {formatINR(invoice.financials.totalTaxPaise)} (
                          {invoice.supplyType === 'INTRA_STATE' ? 'CGST+SGST 5%' : 'IGST 5%'})
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                          Total Incl. GST
                        </div>
                        <div className="font-bold text-[#001633] tabular-nums mt-0.5">
                          {formatINR(invoice.financials.grandTotalPaise)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                          Recipient GSTIN
                        </div>
                        <div className="font-mono font-semibold text-[#3e608b] mt-0.5 truncate">
                          {invoice.recipient.gstin}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={downloadingInvoice}
                        onClick={() => void handleDownloadInvoicePdf()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                      >
                        <FileDown className="w-3.5 h-3.5 text-[#ffb77d]" />
                        <span>
                          {downloadingInvoice
                            ? 'Generating PDF...'
                            : t('invoice.downloadPdf', 'Download PDF Invoice')}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setInvoiceModalOpen(true)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <Receipt className="w-3.5 h-3.5 text-[#3e608b]" />
                        <span>{t('invoice.previewBtn', 'View Tax Invoice')}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6] text-xs text-[#44474e]">
                    Invoice generation activates automatically as soon as the transporter records destination delivery and signed Proof of Delivery (POD).
                  </div>
                )}
              </div>

              {/* Print-Only GPS Checkpoint Telemetry Log */}
              {trip.pings.length > 0 && (
                <div className="print-only bg-white border border-[#c4c6cf] rounded-lg p-3 print-avoid-break">
                  <h2 className="font-display text-sm font-bold text-[#001633] mb-2">
                    GPS Corridor Telemetry Checkpoints ({trip.pings.length})
                  </h2>
                  <table className="print-table">
                    <thead>
                      <tr>
                        <th>Checkpoint</th>
                        <th>Coordinates</th>
                        <th>Speed</th>
                        <th>Timestamp</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trip.pings.map((p, i) => (
                        <tr key={p.id || `${p.at}-${i}`}>
                          <td className="font-medium text-[#001633]">{p.locationLabel}</td>
                          <td className="font-mono tabular-nums text-[#44474e]">
                            {p.lat.toFixed(3)}, {p.lng.toFixed(3)}
                          </td>
                          <td className="tabular-nums">{p.speedKmph} km/h</td>
                          <td className="tabular-nums text-[#44474e]">
                            {formatDateTimeIN(p.at)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Transporter & Driver Rating & Review Section */}
              <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4 print-avoid-break">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-base font-bold text-[#001633] flex items-center gap-2">
                      <Star className="w-4 h-4 text-[#da7912] fill-[#da7912]" />
                      <span>Transporter & Driver Trust Ratings</span>
                    </h2>
                    <p className="text-xs text-[#44474e]">
                      Verified delivery scores shown across bidding & truck matching results.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-4">
                    <RatingStars
                      label="Fleet"
                      rating={transporterRating}
                      reviewCount={transporterReviewCount}
                      size="sm"
                    />
                    <RatingStars
                      label="Driver"
                      rating={driverRating}
                      reviewCount={driverReviewCount}
                      size="sm"
                    />
                  </div>
                </div>

                {user?.role === 'CONSIGNOR' && !alreadyReviewedByMe && (
                  <form
                    onSubmit={handleSubmitReview}
                    className="p-4 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] space-y-3 no-print"
                  >
                    <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
                      Rate This Dispatch ({vehicle?.ownerName || 'Transporter'} & {booking.driverName || 'Driver'})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <StarRatingInput
                        label="Transporter Service Rating"
                        value={myTransporterStars}
                        onChange={setMyTransporterStars}
                      />
                      <StarRatingInput
                        label="Driver Behaviour & Safety"
                        value={myDriverStars}
                        onChange={setMyDriverStars}
                      />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {REVIEW_TAGS.map((tag) => {
                        const active = myTags.includes(tag);
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() =>
                              setMyTags((prev) =>
                                prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]
                              )
                            }
                            className={`px-2.5 py-1 rounded border text-[11px] font-semibold cursor-pointer ${
                              active
                                ? 'bg-[#001633] border-[#001633] text-white'
                                : 'bg-white border-[#c4c6cf] text-[#44474e]'
                            }`}
                          >
                            {tag}
                          </button>
                        );
                      })}
                    </div>
                    <textarea
                      rows={2}
                      value={myComment}
                      onChange={(e) => setMyComment(e.target.value)}
                      placeholder="Share punctuality, tarpaulin safety, or POD handover feedback..."
                      className="w-full p-2.5 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                    />
                    <button
                      type="submit"
                      disabled={submittingReview}
                      className="px-4 py-2 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {submittingReview ? 'Submitting Rating...' : 'Submit Verified Rating'}
                    </button>
                  </form>
                )}

                {reviews.length > 0 && (
                  <div className="space-y-2.5">
                    {reviews.map((rev) => (
                      <div
                        key={rev.id}
                        className="p-3 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#001633]">
                            {rev.reviewerName} · {rev.route}
                          </span>
                          <span className="text-[11px] text-[#74777f] tabular-nums">
                            {formatDateIN(rev.createdAt)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-4 text-xs">
                          <RatingStars label="Fleet:" rating={rev.transporterRating} size="xs" />
                          <RatingStars label="Driver:" rating={rev.driverRating} size="xs" />
                        </div>
                        <p className="text-xs text-[#44474e]">{rev.comment}</p>
                        {rev.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {rev.tags.map((tag) => (
                              <span
                                key={tag}
                                className="px-2 py-0.5 rounded bg-white border border-[#e0e3e6] text-[10px] font-semibold text-[#3e608b]"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Side Panel: Vehicle, Driver, Milestones, Escrow */}
            <aside className="lg:col-span-5 space-y-6">
              <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-3 print-avoid-break">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-[#001633]">
                    Vehicle & Driver
                  </h2>
                  <StatusBadge status={load.status} />
                </div>
                <div className="flex items-center gap-3 pt-1">
                  <div className="w-10 h-10 rounded-lg bg-[#f2f4f7] flex items-center justify-center text-[#001633]">
                    <Truck className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-mono font-bold text-[#001633]">
                      {vehicle?.regNo || 'Pending Assignment'}
                    </div>
                    <div className="text-xs text-[#44474e]">{vehicle?.category}</div>
                  </div>
                </div>
                <div className="pt-2 border-t border-[#e0e3e6]">
                  <UnlockedContactsCard booking={booking} vehicle={vehicle} compact />
                </div>
                <div className="pt-2 border-t border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <RatingStars
                    label="Fleet"
                    rating={transporterRating}
                    reviewCount={transporterReviewCount}
                    size="xs"
                  />
                  <RatingStars
                    label="Driver"
                    rating={driverRating}
                    reviewCount={driverReviewCount}
                    size="xs"
                  />
                </div>
                <div className="pt-2 border-t border-[#e0e3e6] grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                      Expected Arrival (ETA)
                    </div>
                    <div className="font-semibold text-[#001633] mt-0.5 tabular-nums flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-[#3e608b] shrink-0" />
                      <span>
                        {trip.deliveredAt
                          ? 'Delivered'
                          : liveEta
                          ? `${liveEta.durationFormatted} · ${liveEta.arrivalTimeFormatted}`
                          : trip.etaText}
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                      Latest GPS Position
                    </div>
                    <div className="font-mono text-[#001633] mt-0.5 tabular-nums">
                      {trip.pings.length > 0
                        ? `${trip.pings[trip.pings.length - 1].lat.toFixed(4)}°, ${trip.pings[
                            trip.pings.length - 1
                          ].lng.toFixed(4)}°`
                        : 'Awaiting Ping'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Vertical Milestone Timeline */}
              <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 print-avoid-break">
                <h2 className="font-display text-base font-bold text-[#001633] mb-4">
                  Trip Milestones
                </h2>
                <ol className="space-y-4">
                  {trip.milestones.map((ms, idx) => {
                    const done = Boolean(ms.completedAt);
                    const isCurrent =
                      !done && (idx === 0 || Boolean(trip.milestones[idx - 1]?.completedAt));
                    return (
                      <li key={ms.key} className="flex items-start gap-3">
                        <div className="mt-0.5">
                          {done ? (
                            <CheckCircle2 className="w-5 h-5 text-[#218653]" />
                          ) : isCurrent ? (
                            <span className="w-5 h-5 rounded-full border-2 border-[#001633] bg-[#d5e3ff] flex items-center justify-center">
                              <span className="w-2 h-2 rounded-full bg-[#001633]" />
                            </span>
                          ) : (
                            <span className="w-5 h-5 rounded-full border-2 border-[#c4c6cf] block" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div
                            className={`text-sm font-semibold ${
                              done || isCurrent ? 'text-[#001633]' : 'text-[#74777f]'
                            }`}
                          >
                            {ms.label}
                          </div>
                          <div className="text-xs text-[#44474e]">
                            {ms.location}
                            {ms.completedAt && ` · ${formatDateTimeIN(ms.completedAt)}`}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>

              <div className="print-avoid-break">
                <EscrowSummaryPanel
                  agreedPaise={booking.agreedPaise}
                  advancePaise={booking.advancePaise}
                  balancePaise={booking.balancePaise}
                  advancePaid={booking.advancePaid}
                  balanceReleased={booking.balanceReleased}
                  advancePercent={getAdvancePercent(booking)}
                  disputed={hasOpenDispute}
                />
              </div>
            </aside>
          </div>

          {/* Print-Only Physical Signatory Footer */}
          <div className="print-only pt-5 border-t border-[#c4c6cf] print-grid-3 text-xs text-[#44474e] print-avoid-break">
            <div>
              <div className="h-10 border-b border-dashed border-[#c4c6cf]" />
              <div className="mt-1.5 font-semibold text-[#001633]">Consignor Gate / Store Sign-Off</div>
              <div>{load.consignorName}</div>
            </div>
            <div>
              <div className="h-10 border-b border-dashed border-[#c4c6cf]" />
              <div className="mt-1.5 font-semibold text-[#001633]">Driver / Carrier Acknowledgement</div>
              <div>
                {booking.driverName || 'Assigned Driver'} · {vehicle?.regNo || 'Fleet Unit'}
              </div>
            </div>
            <div className="text-right">
              <div className="h-10 border-b border-dashed border-[#c4c6cf]" />
              <div className="mt-1.5 font-semibold text-[#001633]">Golden Wheels Digital Audit Ref</div>
              <div className="font-mono">{trip.id} · {booking.code}</div>
            </div>
          </div>
        </div>
      ) : (
        <div className="p-10 bg-white border border-[#e0e3e6] rounded-lg text-sm text-[#44474e]">
          Trip telemetry record not found.
        </div>
      )}

      {trip && load && (
        <LoadQrModal
          open={qrOpen}
          onClose={() => setQrOpen(false)}
          loadCode={load.code}
          loadId={load.id}
          tripId={trip.id}
          originCity={load.originCity}
          destCity={load.destCity}
          vehicleRegNo={vehicle?.regNo}
        />
      )}

      <TripInvoiceModal
        open={invoiceModalOpen}
        onClose={() => setInvoiceModalOpen(false)}
        invoice={invoice}
        downloading={downloadingInvoice}
        onDownloadPdf={() => void handleDownloadInvoicePdf()}
      />

      {/* B7: Raise Dispute Modal / Mobile Bottom Sheet */}
      <BottomSheetModal
        open={disputeModalOpen}
        onClose={() => setDisputeModalOpen(false)}
        title="Raise a Dispute"
        subtitle={booking?.code}
      >
        <form onSubmit={handleRaiseDispute} className="space-y-4">
          <div className="p-3 rounded bg-[#fff3e6] border border-[#ffb77d] text-xs text-[#191c1e]">
            Submitting a dispute immediately pauses release of the{' '}
            {booking ? `${100 - getAdvancePercent(booking)}%` : 'remaining'} escrow balance until an
            Admin reviews evidence and issues a settlement ruling.
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
              Dispute Reason
            </label>
            <select
              value={disputeReason}
              onChange={(e) => setDisputeReason(e.target.value)}
              className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm"
            >
              <option>Transit delay & SLA breach</option>
              <option>Cargo damage / moisture staining</option>
              <option>Weight shortage at weighbridge</option>
              <option>Detention / unloading fee disagreement</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
              Detailed Claim Description
            </label>
            <textarea
              required
              rows={4}
              value={disputeDesc}
              onChange={(e) => setDisputeDesc(e.target.value)}
              placeholder="Describe the issue, weighbridge variance, or supporting gate notes..."
              className="w-full p-3 rounded border border-[#c4c6cf] text-sm"
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setDisputeModalOpen(false)}
              className="w-full sm:w-auto px-4 h-11 sm:h-10 rounded-lg border border-[#c4c6cf] text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submittingDispute}
              className="w-full sm:w-auto px-4 h-11 sm:h-10 rounded-lg bg-[#ba1a1a] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {submittingDispute ? 'Submitting...' : 'Submit Dispute & Pause Escrow'}
            </button>
          </div>
        </form>
      </BottomSheetModal>
    </DashboardShell>
  );
}

