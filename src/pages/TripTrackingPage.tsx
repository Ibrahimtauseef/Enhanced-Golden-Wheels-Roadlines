import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  FileCheck,
  FileDown,
  FileText,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  Printer,
  QrCode,
  Receipt,
  ScanLine,
  ShieldCheck,
  Smartphone,
  Star,
  Trash2,
  Truck,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { BookingWhatsAppDispatchHub } from '../components/BookingWhatsAppDispatchHub';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { BrandMark } from '../components/BrandMark';
import { DocumentScanOverlay } from '../components/DocumentScanOverlay';
import { EscrowSummaryPanel } from '../components/EscrowSummaryPanel';
import { EwayBillModule } from '../components/EwayBillModule';
import { IndiaCorridorMap } from '../components/IndiaCorridorMap';
import { LiveTripGoogleMap, type LiveEtaSummary } from '../components/LiveTripGoogleMap';
import { LoadQrModal } from '../components/LoadQrModal';
import { RatingStars, StarRatingInput } from '../components/RatingStars';
import { SplitDetailSkeleton } from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { TripAiEtaCard } from '../components/TripAiEtaCard';
import { TripInvoiceModal } from '../components/TripInvoiceModal';
import { TripProgressBar } from '../components/TripProgressBar';
import { UnlockedContactsCard } from '../components/UnlockedContactsCard';
import { processComplianceFile } from '../components/VehicleDocumentsIntake';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { api, downloadFile } from '../lib/api';
import { Link } from '../lib/router';
import { buildTelHref, buildWhatsAppHref } from '../lib/whatsapp';
import {
  formatDateIN,
  formatDateTimeIN,
  formatINR,
  getAdvancePercent,
  type Booking,
  type Dispute,
  type DocumentRecord,
  type Load,
  type NearbyWorkshopSummary,
  type RepairRequest,
  type Review,
  type Trip,
  type TripAiEtaPrediction,
  type TripInvoiceData,
  type TripRouteSegmentEta,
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
  const [activeRepair, setActiveRepair] = useState<RepairRequest | null>(null);
  const [nearbyWorkshops, setNearbyWorkshops] = useState<NearbyWorkshopSummary[]>([]);
  const [loading, setLoading] = useState(true);

  const [disputeModalOpen, setDisputeModalOpen] = useState(false);
  const [disputeReason, setDisputeReason] = useState('Transit delay & SLA breach');
  const [disputeDesc, setDisputeDesc] = useState('');
  const [submittingDispute, setSubmittingDispute] = useState(false);
  const [liveEta, setLiveEta] = useState<LiveEtaSummary | null>(null);
  const [aiPrediction, setAiPrediction] = useState<TripAiEtaPrediction | null>(null);
  const [loadingAiEta, setLoadingAiEta] = useState(false);
  const [aiEtaError, setAiEtaError] = useState<string | null>(null);
  const [telemetrySegments, setTelemetrySegments] = useState<TripRouteSegmentEta[]>([]);
  const [historicalBaselineMinutes, setHistoricalBaselineMinutes] = useState<number | null>(null);
  const [historicalSamplesCount, setHistoricalSamplesCount] = useState(0);
  const lastAiTriggerKeyRef = useRef<string>('');
  const [qrOpen, setQrOpen] = useState(false);
  const [invoice, setInvoice] = useState<TripInvoiceData | null>(null);
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [downloadingInvoice, setDownloadingInvoice] = useState(false);

  const [myTransporterStars, setMyTransporterStars] = useState(5);
  const [myDriverStars, setMyDriverStars] = useState(5);
  const [myComment, setMyComment] = useState('');
  const [myTags, setMyTags] = useState<string[]>(['On-Time Delivery', 'Clean POD']);
  const [submittingReview, setSubmittingReview] = useState(false);

  const [podModalOpen, setPodModalOpen] = useState(false);
  const [podReceiverName, setPodReceiverName] = useState('');
  const [podFileKey, setPodFileKey] = useState('pod-signed-gate-receipt.jpg');
  const [podScanPayload, setPodScanPayload] = useState<{
    fileName: string;
    mimeType: string;
    previewDataUrl: string;
    sizeLabel: string;
  } | null>(null);
  const [podScanOpen, setPodScanOpen] = useState(false);
  const [processingPodFile, setProcessingPodFile] = useState(false);
  const [submittingPod, setSubmittingPod] = useState(false);
  const [podPreviewOpen, setPodPreviewOpen] = useState(false);
  const podFileInputRef = useRef<HTMLInputElement | null>(null);

  const fetchEtaTelemetry = useCallback(async () => {
    try {
      const data = await api<{
        segments: TripRouteSegmentEta[];
        historicalBaselineRemainingMinutes: number;
        historicalSamplesCount: number;
      }>(`/trips/${tripId}/eta-telemetry`);
      setTelemetrySegments(data.segments ?? []);
      setHistoricalBaselineMinutes(data.historicalBaselineRemainingMinutes ?? null);
      setHistoricalSamplesCount(data.historicalSamplesCount ?? 0);
    } catch {
      // Non-fatal: segment baseline will also come from AI ETA response
    }
  }, [tripId]);

  const fetchAiEta = useCallback(
    async (clientEtaOverride?: LiveEtaSummary | null) => {
      setLoadingAiEta(true);
      setAiEtaError(null);
      const effectiveEta = clientEtaOverride !== undefined ? clientEtaOverride : liveEta;
      try {
        const res = await api<TripAiEtaPrediction>(`/trips/${tripId}/ai-eta`, {
          method: 'POST',
          body: JSON.stringify({
            clientLiveEta: effectiveEta
              ? {
                  distanceKm: effectiveEta.distanceKm,
                  durationMillis: effectiveEta.durationMillis,
                  staticDurationMillis: effectiveEta.staticDurationMillis,
                  trafficDelayMinutes: effectiveEta.trafficDelayMinutes,
                  trafficAware: effectiveEta.trafficAware,
                }
              : null,
          }),
        });
        setAiPrediction(res);
        setTelemetrySegments(res.segments ?? []);
        setHistoricalBaselineMinutes(res.historicalBaselineRemainingMinutes);
        setHistoricalSamplesCount(res.historicalSamplesCount);
      } catch (err) {
        setAiEtaError((err as Error).message || 'Could not compute AI ETA prediction.');
      } finally {
        setLoadingAiEta(false);
      }
    },
    [tripId, liveEta]
  );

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
        activeRepair?: RepairRequest | null;
        nearbyWorkshops?: NearbyWorkshopSummary[];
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
      setActiveRepair(res.activeRepair ?? null);
      setNearbyWorkshops(res.nearbyWorkshops ?? []);

      if (res.trip?.deliveredAt || res.load?.status === 'DELIVERED') {
        try {
          const inv = await api<TripInvoiceData>(`/trips/${tripId}/invoice`);
          setInvoice(inv);
        } catch {
          setInvoice(null);
        }
      } else {
        setInvoice(null);
        void fetchEtaTelemetry();
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [tripId, pushToast, fetchEtaTelemetry]);

  useEffect(() => {
    lastAiTriggerKeyRef.current = '';
    setAiPrediction(null);
    setAiEtaError(null);
    void fetchTrip();
    const es = new EventSource('/api/events');
    const refresh = () => void fetchTrip();
    es.addEventListener('trip:ping', refresh);
    es.addEventListener('booking:updated', refresh);
    es.addEventListener('service:repair-updated', refresh);
    es.addEventListener('service:provider-status', refresh);
    es.addEventListener('service:nearby-workshop', refresh);
    es.addEventListener('service:gps-ping', refresh);
    return () => es.close();
  }, [fetchTrip]);

  // Automatically trigger AI ETA prediction on active trips (and refresh if new GPS pings or traffic summary arrives)
  useEffect(() => {
    if (!trip || !load || trip.deliveredAt || load.status === 'DELIVERED') return;
    const pingCount = trip.pings.length;
    const etaKey = `${trip.id}:${pingCount}:${liveEta ? Math.round(liveEta.durationMillis / 60000) : 'none'}`;
    if (lastAiTriggerKeyRef.current === etaKey) return;
    const timer = window.setTimeout(() => {
      lastAiTriggerKeyRef.current = etaKey;
      void fetchAiEta(liveEta);
    }, liveEta ? 150 : 650);
    return () => window.clearTimeout(timer);
  }, [trip, load, liveEta, fetchAiEta]);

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

  const handlePickPodFile = async (file: File | undefined) => {
    if (!file) return;
    setProcessingPodFile(true);
    try {
      const processed = await processComplianceFile(file);
      setPodScanPayload(processed);
      setPodFileKey(processed.fileName);
      pushToast(`POD file ready (${processed.sizeLabel}).`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setProcessingPodFile(false);
    }
  };

  const handleSubmitPod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trip) return;
    setSubmittingPod(true);
    try {
      await api(`/trips/${trip.id}/deliver`, {
        method: 'POST',
        body: JSON.stringify({
          receiverName: podReceiverName,
          podFileKey: podScanPayload?.fileName || podFileKey,
          podPreviewDataUrl: podScanPayload?.previewDataUrl,
          podMimeType: podScanPayload?.mimeType,
        }),
      });
      setPodModalOpen(false);
      setPodReceiverName('');
      setPodScanPayload(null);
      pushToast('Signed POD uploaded and delivery confirmed!', 'success');
      void fetchTrip();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSubmittingPod(false);
    }
  };

  const hasOpenDispute = disputes.some((d) => d.status !== 'RESOLVED');
  const isTripCompleted = Boolean(trip?.deliveredAt || load?.status === 'DELIVERED');
  const alreadyReviewedByMe = Boolean(user && reviews.some((r) => r.reviewerId === user.id));
  const podDoc = documents.find((d) => d.type === 'POD');
  const podPreviewUrl = trip?.podPreviewDataUrl || podDoc?.previewDataUrl;
  const podMime = trip?.podMimeType || podDoc?.mimeType || 'image/jpeg';

  return (
    <DashboardShell
      title={load ? `Live Trip · ${load.code}` : 'Live Trip Tracking'}
      subtitle={
        load && trip
          ? `${load.originCity} → ${load.destCity} · ETA: ${
              aiPrediction && !trip.deliveredAt
                ? `${aiPrediction.predictedRemainingLabel} (${aiPrediction.predictedArrivalIst})`
                : liveEta && !trip.deliveredAt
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
                <span>Print Bill of Lading</span>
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
        <div className="space-y-6">
          {/* Print-Only A4 Bill of Lading / Consignment Note (Lorry Receipt) */}
          <article
            aria-label="Printable Bill of Lading Documentation"
            className="print-only space-y-3.5 text-[#191c1e]"
          >
            {/* BoL Masthead */}
            <div className="pb-3 border-b-2 border-[#001633] flex items-start justify-between gap-4 print-avoid-break">
              <div className="space-y-1">
                <BrandMark />
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#3e608b]">
                  Bill of Lading · Consignment Note &amp; Lorry Receipt (Non-Negotiable)
                </div>
                <h2 className="font-display text-lg font-extrabold text-[#001633]">
                  {load.code} · {load.originCity} → {load.destCity}
                </h2>
              </div>
              <div className="text-right text-[11px] text-[#44474e] tabular-nums space-y-1">
                <div className="font-mono font-bold text-[#001633]">
                  BoL / LR No: BOL-{booking.code}
                </div>
                <div className="font-mono">
                  Booking: {booking.code} · Trip: {trip.id}
                </div>
                <div>
                  <span className="print-badge">{load.status}</span>
                </div>
                <div>Issued / Printed: {formatDateTimeIN(new Date().toISOString())}</div>
              </div>
            </div>

            {/* Statutory & Document Control Table */}
            <div className="print-avoid-break">
              <table className="print-table">
                <thead>
                  <tr>
                    <th>Bill of Lading No.</th>
                    <th>E-Way Bill Number</th>
                    <th>E-Way Bill Status</th>
                    <th>EWB Valid Until</th>
                    <th>Dispatch Started</th>
                    <th>Delivery / POD</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="font-mono font-bold">BOL-{booking.code}</td>
                    <td className="font-mono">{load.ewayBillNumber || 'Not Linked'}</td>
                    <td>{load.ewayBillStatus || 'NOT_LINKED'}</td>
                    <td className="tabular-nums">
                      {load.ewayBillValidUntil ? formatDateIN(load.ewayBillValidUntil) : '—'}
                    </td>
                    <td className="tabular-nums">
                      {trip.startedAt ? formatDateTimeIN(trip.startedAt) : formatDateIN(load.loadingAt)}
                    </td>
                    <td className="tabular-nums">
                      {trip.deliveredAt
                        ? `Delivered ${formatDateTimeIN(trip.deliveredAt)}`
                        : `ETA: ${trip.etaText}`}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Shipper (Consignor) & Consignee (Receiver) Table */}
            <div className="print-avoid-break">
              <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#001633] mb-1">
                1. Shipper (Consignor) &amp; Consignee Routing Particulars
              </div>
              <table className="print-table">
                <thead>
                  <tr>
                    <th>Party Role</th>
                    <th>Organization / Receiver</th>
                    <th>City &amp; Gate Address</th>
                    <th>Schedule &amp; Custody</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="font-semibold text-[#001633]">Shipper / Consignor</td>
                    <td className="font-semibold">{load.consignorName}</td>
                    <td>
                      <strong>{load.originCity}</strong>
                      <br />
                      {load.originAddress}
                    </td>
                    <td className="tabular-nums">
                      Loading: {formatDateTimeIN(load.loadingAt)}
                      <br />
                      Origin Gate Dispatch
                    </td>
                  </tr>
                  <tr>
                    <td className="font-semibold text-[#001633]">Consignee / Unloading</td>
                    <td className="font-semibold">
                      {trip.receiverName || 'Authorized Consignee Gate Desk'}
                    </td>
                    <td>
                      <strong>{load.destCity}</strong>
                      <br />
                      {load.destAddress}
                    </td>
                    <td className="tabular-nums">
                      {trip.deliveredAt
                        ? `Delivered: ${formatDateTimeIN(trip.deliveredAt)}`
                        : `Expected: ${trip.etaText}`}
                      <br />
                      POD Ref: {trip.podFileKey || 'Awaiting POD Sign-Off'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Carrier, Vehicle & Driver Compliance Manifest */}
            <div className="print-avoid-break">
              <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#001633] mb-1">
                2. Carrier, Fleet Unit &amp; Driver Verification
              </div>
              <table className="print-table">
                <thead>
                  <tr>
                    <th>Carrier / Fleet Owner</th>
                    <th>Vehicle Reg. No.</th>
                    <th>Body Type &amp; Capacity</th>
                    <th>Vahan / Chassis &amp; Permit</th>
                    <th>Assigned Driver</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>
                      <strong>{vehicle?.ownerName || booking.ownerContactName || 'Verified Fleet Partner'}</strong>
                      {booking.ownerPhone && (
                        <>
                          <br />
                          <span className="font-mono">{booking.ownerPhone}</span>
                        </>
                      )}
                    </td>
                    <td className="font-mono font-bold">{vehicle?.regNo || 'Pending Assignment'}</td>
                    <td className="tabular-nums">
                      {vehicle?.category || load.vehicleType}
                      <br />
                      Passing: {vehicle?.capacityMt ?? load.weightMt} MT
                    </td>
                    <td className="tabular-nums">
                      Chassis: <span className="font-mono">{vehicle?.chassisMasked || 'Verified'}</span>
                      <br />
                      Vahan: {vehicle?.parivahanSyncStatus || vehicle?.vahanStatus || 'VERIFIED'}
                      {vehicle?.permitUntil && (
                        <>
                          <br />
                          Permit: {formatDateIN(vehicle.permitUntil)}
                        </>
                      )}
                    </td>
                    <td>
                      <strong>{booking.driverName || 'Assigned Driver'}</strong>
                      <br />
                      <span className="font-mono">{booking.driverPhone || 'Protected'}</span>
                      <br />
                      DL Class: {vehicle?.requiredDriverClass || 'HMV'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Cargo Manifest & Commercial Freight Terms */}
            <div className="print-avoid-break">
              <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#001633] mb-1">
                3. Cargo Manifest &amp; Freight Escrow Schedule
              </div>
              <table className="print-table">
                <thead>
                  <tr>
                    <th>Cargo / Material Description</th>
                    <th>HSN Code</th>
                    <th>Gross Weight</th>
                    <th>Route Distance</th>
                    <th>Agreed Freight</th>
                    <th>Escrow Settlement</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="font-semibold">{load.material}</td>
                    <td className="font-mono">{load.hsn || '—'}</td>
                    <td className="tabular-nums font-semibold">{load.weightMt} MT</td>
                    <td className="tabular-nums">{load.distanceKm} km</td>
                    <td className="font-mono font-bold tabular-nums">
                      {formatINR(booking.agreedPaise)}
                    </td>
                    <td className="tabular-nums">
                      Adv ({getAdvancePercent(booking)}%): {formatINR(booking.advancePaise)} (
                      {booking.advancePaid ? 'Paid' : 'Due'})
                      <br />
                      Bal ({100 - getAdvancePercent(booking)}%): {formatINR(booking.balancePaise)} (
                      {booking.balanceReleased
                        ? 'Released'
                        : hasOpenDispute
                        ? 'Dispute Hold'
                        : 'Held in Escrow'}
                      )
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={6}>
                      <strong>Handling &amp; Transit Instructions:</strong>{' '}
                      {load.handlingNotes ||
                        'Standard weatherproof tarpaulin cover, rope lashing, and weighbridge slip verification at unloading gate.'}
                      {hasOpenDispute && disputes[0] && (
                        <>
                          {' '}
                          · <strong className="text-[#ba1a1a]">Active Dispute Hold:</strong>{' '}
                          {disputes[0].reason} ({disputes[0].description})
                        </>
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Route Corridor Map & Transit Milestones */}
            <div className="print-grid-2 print-avoid-break">
              <div className="print-map-box">
                <IndiaCorridorMap
                  originCity={load.originCity}
                  destCity={load.destCity}
                  pings={trip.pings}
                />
              </div>

              <div>
                <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#001633] mb-1">
                  4. Transit Milestones &amp; Handover Log
                </div>
                <table className="print-table">
                  <thead>
                    <tr>
                      <th>Milestone</th>
                      <th>Location</th>
                      <th>Status / Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trip.milestones.map((ms) => (
                      <tr key={`bol-ms-${ms.key}`}>
                        <td className="font-semibold">{ms.label}</td>
                        <td>{ms.location}</td>
                        <td className="tabular-nums">
                          {ms.completedAt ? formatDateTimeIN(ms.completedAt) : 'Pending'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Attached Compliance & POD Records */}
            {(documents.length > 0 || trip.podFileKey) && (
              <div className="print-avoid-break">
                <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#001633] mb-1">
                  5. Attached Compliance &amp; Proof of Delivery Records
                </div>
                <table className="print-table">
                  <thead>
                    <tr>
                      <th>Doc Type</th>
                      <th>Document Title</th>
                      <th>File Reference</th>
                      <th>Verification Status</th>
                      <th>Recorded At</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trip.podFileKey && (
                      <tr>
                        <td className="font-mono font-bold">POD</td>
                        <td>Signed Proof of Delivery</td>
                        <td className="font-mono">{trip.podFileKey}</td>
                        <td>APPROVED · Receiver: {trip.receiverName || 'Verified'}</td>
                        <td className="tabular-nums">
                          {trip.deliveredAt ? formatDateTimeIN(trip.deliveredAt) : '—'}
                        </td>
                      </tr>
                    )}
                    {documents.map((doc) => (
                      <tr key={`bol-doc-${doc.id}`}>
                        <td className="font-mono font-bold">{doc.type}</td>
                        <td>{doc.title}</td>
                        <td className="font-mono">{doc.fileKey}</td>
                        <td>{doc.status}</td>
                        <td className="tabular-nums">{formatDateIN(doc.uploadedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* GPS Telemetry Checkpoints */}
            {trip.pings.length > 0 && (
              <div className="print-avoid-break">
                <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#001633] mb-1">
                  GPS Corridor Telemetry Checkpoints ({trip.pings.length})
                </div>
                <table className="print-table">
                  <thead>
                    <tr>
                      <th>Checkpoint Location</th>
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
                          {p.lat.toFixed(4)}, {p.lng.toFixed(4)}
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

            {/* Carriage Terms & Signatory Stamp Block */}
            <div className="pt-2 space-y-3 print-avoid-break">
              <div className="text-[9.5px] leading-snug text-[#44474e] border border-[#c4c6cf] bg-[#f7f9fc] p-2.5">
                <strong>Carriage Terms &amp; Statutory Declaration:</strong> Received above goods in
                apparent good order and condition unless otherwise noted for carriage from Origin
                Gate to Destination Unloading Gate. Carrier confirms active Vahan/Parivahan RC,
                National Permit, Commercial Insurance, and Sarathi DL validity. Final escrow balance
                settlement is governed by clean signed Proof of Delivery (POD) and GST E-Way Bill
                compliance.
              </div>

              <div className="pt-2 print-grid-3 text-[11px] text-[#44474e]">
                <div>
                  <div className="h-10 border-b border-dashed border-[#c4c6cf]" />
                  <div className="mt-1.5 font-semibold text-[#001633]">
                    Consignor / Shipper Gate Sign-Off
                  </div>
                  <div>{load.consignorName}</div>
                </div>
                <div>
                  <div className="h-10 border-b border-dashed border-[#c4c6cf]" />
                  <div className="mt-1.5 font-semibold text-[#001633]">
                    Driver / Carrier Receipt
                  </div>
                  <div>
                    {booking.driverName || 'Assigned Driver'} · {vehicle?.regNo || 'Fleet Unit'}
                  </div>
                </div>
                <div className="text-right">
                  <div className="h-10 border-b border-dashed border-[#c4c6cf]" />
                  <div className="mt-1.5 font-semibold text-[#001633]">
                    Consignee POD &amp; Audit Stamp
                  </div>
                  <div className="font-mono">
                    BOL-{booking.code} · {trip.id}
                  </div>
                </div>
              </div>
            </div>
          </article>

          {/* Interactive Screen View (Hidden When Printing Bill of Lading) */}
          <div className="no-print space-y-6">
            {/* Mobile Driver Scan Inspection View Banner */}
            {isMobileView && (
              <div className="bg-[#001633] text-white rounded-xl p-4 space-y-2.5 shadow-md">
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

            <TripProgressBar trip={trip} load={load} variant="full" />

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7 space-y-6">
                <LiveTripGoogleMap
                  load={load}
                  trip={trip}
                  vehicle={vehicle ?? undefined}
                  booking={booking}
                  nearbyWorkshops={nearbyWorkshops}
                  activeRepair={activeRepair}
                  onEtaChange={setLiveEta}
                />

                <TripAiEtaCard
                  trip={trip}
                  load={load}
                  liveEta={liveEta}
                  aiPrediction={aiPrediction}
                  telemetrySegments={telemetrySegments}
                  historicalBaselineMinutes={historicalBaselineMinutes}
                  historicalSamplesCount={historicalSamplesCount}
                  loadingAi={loadingAiEta}
                  aiError={aiEtaError}
                  onRefreshAi={() => void fetchAiEta()}
                />

                {/* Trip Telemetry & Unit Freight Economics Card */}
                {(() => {
                  const speedReadings = trip.pings
                    .map((p) => Number(p.speedKmph))
                    .filter((spd) => Number.isFinite(spd) && spd > 0);
                  const avgSpeed =
                    speedReadings.length > 0
                      ? Math.round(
                          speedReadings.reduce((a, b) => a + b, 0) / speedReadings.length
                        )
                      : null;
                  const peakSpeed = speedReadings.length > 0 ? Math.max(...speedReadings) : null;
                  const completedMilestones = trip.milestones.filter((m) =>
                    Boolean(m.completedAt)
                  ).length;
                  const progressPct = Math.round(
                    (completedMilestones / Math.max(1, trip.milestones.length)) * 100
                  );
                  const distKm = Math.max(1, load.distanceKm || 1);
                  const weightMt = Math.max(1, load.weightMt || 1);
                  const perKmPaise = Math.round(booking.agreedPaise / distKm);
                  const perMtKmPaise = Math.round(booking.agreedPaise / (distKm * weightMt));
                  const elapsedHours = trip.startedAt
                    ? Math.max(
                        0.1,
                        ((trip.deliveredAt ? new Date(trip.deliveredAt).getTime() : Date.now()) -
                          new Date(trip.startedAt).getTime()) /
                          3_600_000
                      )
                    : null;

                  return (
                    <section
                      aria-label="Trip Telemetry and Economics"
                      className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-3 print-avoid-break"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h2 className="font-display text-base font-bold text-[#001633] flex items-center gap-2">
                            <Activity className="w-4 h-4 text-[#3e608b]" />
                            <span>Trip Telemetry &amp; Unit Economics</span>
                          </h2>
                          <p className="text-xs text-[#44474e]">
                            Real-time GPS speed cadence, milestone completion, and contracted ₹/km efficiency.
                          </p>
                        </div>
                        <span className="text-xs font-bold text-[#001633] tabular-nums">
                          {progressPct}% Milestone Complete
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
                        <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6]">
                          <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                            Avg / Peak Speed
                          </div>
                          <div className="font-display text-base font-bold text-[#001633] mt-0.5">
                            {avgSpeed !== null ? `${avgSpeed} km/h` : '—'}
                          </div>
                          <div className="text-[11px] text-[#44474e]">
                            {peakSpeed !== null
                              ? `Peak ${peakSpeed} km/h · ${trip.pings.length} pings`
                              : 'Awaiting GPS pings'}
                          </div>
                        </div>

                        <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6]">
                          <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                            Rate / km
                          </div>
                          <div className="font-display text-base font-bold text-[#001633] mt-0.5">
                            {formatINR(perKmPaise)}/km
                          </div>
                          <div className="text-[11px] text-[#44474e]">
                            {load.distanceKm} km haul · ₹{(perMtKmPaise / 100).toFixed(2)}/MT-km
                          </div>
                        </div>

                        <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6]">
                          <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                            Transit Elapsed
                          </div>
                          <div className="font-display text-base font-bold text-[#001633] mt-0.5">
                            {elapsedHours !== null ? `${elapsedHours.toFixed(1)} hrs` : 'Scheduled'}
                          </div>
                          <div className="text-[11px] text-[#44474e]">
                            {trip.deliveredAt ? 'Total dispatch to POD' : 'Since origin gate'}
                          </div>
                        </div>

                        <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6]">
                          <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                            Payload Yield
                          </div>
                          <div className="font-display text-base font-bold text-[#001633] mt-0.5">
                            {formatINR(Math.round(booking.agreedPaise / weightMt))}/MT
                          </div>
                          <div className="text-[11px] text-[#44474e]">
                            {load.weightMt} MT · {load.material}
                          </div>
                        </div>
                      </div>
                    </section>
                  );
                })()}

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
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#001633]">
                    Trip Documents &amp; POD
                  </h2>
                  {!trip.podFileKey &&
                    trip.startedAt &&
                    !trip.deliveredAt &&
                    (user?.role === 'TRANSPORTER' || user?.role === 'ADMIN') && (
                      <button
                        type="button"
                        onClick={() => setPodModalOpen(true)}
                        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer whitespace-nowrap no-print"
                      >
                        <ScanLine className="w-3.5 h-3.5" />
                        <span>Scan &amp; Submit POD</span>
                      </button>
                    )}
                </div>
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
                    <div className="p-3 rounded-lg bg-[#e6f4ec]/50 border border-[#a7dec0] space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileText className="w-4 h-4 text-[#218653] shrink-0" />
                          <span className="text-xs sm:text-sm font-medium text-[#001633] truncate">
                            Signed POD ({trip.podFileKey}) · Receiver: {trip.receiverName}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {podPreviewUrl && (
                            <button
                              type="button"
                              onClick={() => setPodPreviewOpen(true)}
                              className="inline-flex items-center gap-1 h-8 px-2.5 rounded border border-[#a7dec0] bg-white hover:bg-[#f7f9fc] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap no-print"
                            >
                              <Eye className="w-3.5 h-3.5 text-[#218653]" />
                              <span>View POD Scan</span>
                            </button>
                          )}
                          <StatusBadge status="APPROVED" />
                        </div>
                      </div>
                      {podPreviewUrl && podMime.startsWith('image/') && (
                        <button
                          type="button"
                          onClick={() => setPodPreviewOpen(true)}
                          className="block w-full text-left rounded-lg overflow-hidden border border-[#a7dec0] bg-white hover:opacity-95 cursor-pointer"
                        >
                          <img
                            src={podPreviewUrl}
                            alt={`Signed POD for ${load.code}`}
                            className="w-full max-h-48 object-contain bg-[#f7f9fc]"
                          />
                        </button>
                      )}
                    </div>
                  ) : (
                    documents.length === 0 && (
                      <div className="text-xs text-[#74777f] pt-1">
                        Proof of Delivery (POD) will appear here once scanned or uploaded by the
                        transporter at destination.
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
                          : aiPrediction
                          ? `${aiPrediction.predictedRemainingLabel} · ${aiPrediction.predictedArrivalIst}`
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

              {/* Active Service Connect Repair Status Card (Synchronized 3-way: zero repair pricing shown to Consignor) */}
              {activeRepair && (
                <div className="bg-[#fff3e6]/80 border border-[#ffb77d] rounded-lg p-4 space-y-2.5 print-avoid-break">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#9b5000]">
                      <Wrench className="w-4 h-4 shrink-0" />
                      <span>Live Repair Sync · {activeRepair.code}</span>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-white border border-[#ffb77d] text-[10px] font-bold text-[#9b5000]">
                      {activeRepair.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="text-xs text-[#001633] font-medium">
                    {activeRepair.issueSummary}
                  </div>
                  <div className="text-[11px] text-[#44474e]">
                    Location: {activeRepair.breakdownLocationLabel}
                    {activeRepair.providerName ? ` · Workshop: ${activeRepair.providerName}` : ''}
                    {activeRepair.providerAddress ? ` (${activeRepair.providerAddress})` : ''}
                  </div>
                  {activeRepair.inspection && (
                    <div className="text-[11px] text-[#001633] bg-white/80 rounded p-2 border border-[#ffb77d]/60">
                      <span className="font-bold">Inspection ({activeRepair.inspection.severity}):</span>{' '}
                      {activeRepair.inspection.findings} · Est.{' '}
                      {activeRepair.inspection.estimatedCompletionHours}h
                    </div>
                  )}
                  {activeRepair.progressUpdates?.length > 0 && (
                    <div className="space-y-1 bg-white/80 rounded p-2 border border-[#ffb77d]/60">
                      <div className="text-[10px] font-bold uppercase text-[#9b5000]">
                        Repair Stage Timeline
                      </div>
                      {activeRepair.progressUpdates.slice(-3).map((pu) => (
                        <div key={pu.id} className="text-[11px] text-[#44474e]">
                          <strong className="text-[#001633]">{pu.stage.replace(/_/g, ' ')}:</strong>{' '}
                          {pu.note}
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-1 no-print">
                    {buildTelHref(activeRepair.providerPhone) && (
                      <a
                        href={buildTelHref(activeRepair.providerPhone)!}
                        className="inline-flex items-center gap-1 h-8 px-2.5 rounded bg-[#001633] text-white text-xs font-semibold"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>{activeRepair.providerPhone}</span>
                      </a>
                    )}
                    {buildWhatsAppHref(
                      activeRepair.providerWhatsapp || activeRepair.providerPhone,
                      `Hello ${activeRepair.providerName || 'Workshop'}, inquiring regarding live trip repair ${activeRepair.code} (${vehicle?.regNo || ''}).`
                    ) && (
                      <a
                        href={
                          buildWhatsAppHref(
                            activeRepair.providerWhatsapp || activeRepair.providerPhone,
                            `Hello ${activeRepair.providerName || 'Workshop'}, inquiring regarding live trip repair ${activeRepair.code} (${vehicle?.regNo || ''}).`
                          )!
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 h-8 px-2.5 rounded bg-[#218653] text-white text-xs font-semibold"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>WhatsApp Workshop</span>
                      </a>
                    )}
                    {(user?.role === 'TRANSPORTER' || user?.role === 'ADMIN') && (
                      <Link
                        to="/service-connect"
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded border border-[#001633] bg-white text-[#001633] text-xs font-semibold"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        <span>Service Connect Desk</span>
                      </Link>
                    )}
                  </div>
                </div>
              )}

              {/* Nearby Approved Garages & Tyre Shops along Corridor */}
              {nearbyWorkshops.length > 0 && (
                <div className="bg-white border border-[#e0e3e6] rounded-lg p-4 space-y-3 print-avoid-break no-print">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-sm font-bold text-[#001633] flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-[#218653]" />
                      <span>Nearby Verified Garages &amp; Tyre Shops</span>
                    </h2>
                    <span className="text-[10px] font-bold uppercase text-[#218653]">
                      Paid + KYC Approved
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {nearbyWorkshops.slice(0, 3).map((w) => {
                      const tel = buildTelHref(w.phone);
                      const wa = buildWhatsAppHref(
                        w.whatsappPhone || w.phone,
                        `Hello ${w.businessName}, truck ${vehicle?.regNo || ''} on trip ${load.code} is passing near ${w.city} (${w.distanceKm} km away).`
                      );
                      return (
                        <div
                          key={w.id}
                          className="p-3 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] space-y-1.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#001633] truncate">{w.businessName}</span>
                            <span className="font-mono text-[11px] font-bold text-[#218653] shrink-0">
                              {w.distanceKm} km
                            </span>
                          </div>
                          <div className="text-[11px] text-[#44474e] flex items-start gap-1">
                            <MapPin className="w-3 h-3 shrink-0 mt-0.5 text-[#3e608b]" />
                            <span>{w.address}</span>
                          </div>
                          <div className="text-[10px] text-[#44474e]">
                            {w.categories.map((c) => c.replace(/_/g, ' ')).join(' · ')}
                            {w.is24x7 ? ' · 24×7 Emergency' : ''}
                          </div>
                          {w.inStockParts?.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {w.inStockParts.slice(0, 2).map((part, idx) => (
                                <span
                                  key={idx}
                                  className="px-1.5 py-0.5 rounded bg-[#e6f4ec] text-[#17643d] text-[10px] font-medium"
                                >
                                  {part}
                                </span>
                              ))}
                            </div>
                          )}
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {tel && (
                              <a
                                href={tel}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#001633] text-white text-[11px] font-semibold"
                              >
                                <Phone className="w-3 h-3" />
                                <span>{w.phone}</span>
                              </a>
                            )}
                            {wa && (
                              <a
                                href={wa}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#218653] text-white text-[11px] font-semibold"
                              >
                                <MessageCircle className="w-3 h-3" />
                                <span>WhatsApp</span>
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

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
                  advanceHeldByAdmin={booking.advanceHeldByAdmin}
                  advanceReleased={booking.advanceReleased}
                  challanUploaded={Boolean(booking.challanUploadedAt || trip.challanUploadedAt)}
                  commissionPaise={booking.adminCommissionPaise}
                  refundStatus={booking.refundStatus}
                />
              </div>

              <div className="no-print">
                <BookingWhatsAppDispatchHub
                  bookingId={booking.id}
                  viewerRole={user?.role ?? 'CONSIGNOR'}
                  onUpdated={() => void fetchTrip()}
                />
              </div>
            </aside>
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

      {/* Inline Camera POD Scan & Delivery Modal */}
      <BottomSheetModal
        open={podModalOpen}
        onClose={() => {
          setPodModalOpen(false);
          setPodScanPayload(null);
        }}
        title="Scan & Submit Signed POD"
        subtitle={load ? `${load.code} · ${load.originCity} → ${load.destCity}` : undefined}
        maxWidthClass="sm:max-w-md"
      >
        <form onSubmit={handleSubmitPod} className="space-y-4">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
              Consignee Receiver Full Name
            </label>
            <input
              type="text"
              required
              value={podReceiverName}
              onChange={(e) => setPodReceiverName(e.target.value)}
              placeholder="e.g. R. Subramanian (Plant Store)"
              className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              Capture Signed POD Slip (Camera / Upload)
            </label>
            <input
              ref={podFileInputRef}
              type="file"
              accept="application/pdf,image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                void handlePickPodFile(file);
                e.target.value = '';
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={processingPodFile}
                onClick={() => setPodScanOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <ScanLine className="w-3.5 h-3.5 text-[#a7dec0]" />
                <span>Scan POD Camera</span>
              </button>
              <button
                type="button"
                disabled={processingPodFile}
                onClick={() => podFileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-lg border border-[#c4c6cf] bg-[#f7f9fc] hover:bg-[#eceef1] text-[#001633] text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 text-[#3e608b]" />
                <span>{processingPodFile ? 'Processing...' : 'Choose File'}</span>
              </button>
            </div>

            {podScanPayload && (
              <div className="p-2.5 rounded-lg bg-[#e6f4ec]/50 border border-[#a7dec0] flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  {podScanPayload.mimeType.startsWith('image/') ? (
                    <img
                      src={podScanPayload.previewDataUrl}
                      alt={podScanPayload.fileName}
                      className="w-11 h-11 rounded object-cover border border-[#a7dec0] shrink-0"
                    />
                  ) : (
                    <FileCheck className="w-5 h-5 text-[#218653] shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#001633] truncate">
                      {podScanPayload.fileName}
                    </div>
                    <div className="text-[11px] text-[#218653] font-mono tabular-nums">
                      {podScanPayload.sizeLabel} · Ready to submit
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPodScanPayload(null)}
                  aria-label="Clear captured POD"
                  className="p-1.5 rounded text-[#74777f] hover:text-[#ba1a1a] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
              Signed POD Filename
            </label>
            <input
              type="text"
              required
              value={podFileKey}
              onChange={(e) => setPodFileKey(e.target.value)}
              className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm font-mono"
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => {
                setPodModalOpen(false);
                setPodScanPayload(null);
              }}
              className="w-full sm:w-auto px-4 h-11 sm:h-10 rounded-lg border border-[#c4c6cf] text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submittingPod || processingPodFile}
              className="w-full sm:w-auto px-5 h-11 sm:h-10 rounded-lg bg-[#218653] text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {submittingPod ? 'Uploading...' : 'Confirm Delivery & Submit POD'}
            </button>
          </div>
        </form>
      </BottomSheetModal>

      <DocumentScanOverlay
        open={podScanOpen}
        docType="POD"
        subjectLabel={vehicle?.regNo || load?.code}
        onClose={() => setPodScanOpen(false)}
        onCaptured={(result) => {
          setPodScanPayload({
            fileName: result.fileName,
            mimeType: result.mimeType,
            previewDataUrl: result.previewDataUrl,
            sizeLabel: result.sizeLabel,
          });
          setPodFileKey(result.fileName);
          pushToast(`Signed POD scanned (${result.sizeLabel}). Ready to submit.`, 'success');
        }}
      />

      {podPreviewOpen && podPreviewUrl && (
        <div
          className="fixed inset-0 z-50 bg-[#001633]/65 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Signed POD Preview"
        >
          <div className="bg-white border border-[#e0e3e6] rounded-xl max-w-2xl w-full overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-2">
                <span className="font-display text-sm font-bold text-[#001633] truncate">
                  Signed POD · {trip?.podFileKey}
                </span>
                <StatusBadge status="APPROVED" />
              </div>
              <button
                type="button"
                onClick={() => setPodPreviewOpen(false)}
                aria-label="Close POD preview"
                className="p-1.5 rounded hover:bg-[#eceef1] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div className="text-xs text-[#44474e]">
                Receiver: <strong className="text-[#001633]">{trip?.receiverName}</strong>
              </div>
              {podMime === 'application/pdf' ? (
                <iframe
                  src={podPreviewUrl}
                  title="Signed POD"
                  className="w-full h-[420px] border border-[#e0e3e6] rounded-lg"
                />
              ) : (
                <img
                  src={podPreviewUrl}
                  alt="Signed POD Scan"
                  className="w-full max-h-[460px] object-contain border border-[#e0e3e6] rounded-lg bg-[#f7f9fc]"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}

