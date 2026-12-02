import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCheck2,
  Lock,
  MessageCircle,
  Phone,
  RotateCcw,
  ShieldCheck,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { buildPartyWhatsAppMessage, buildTelHref, buildWhatsAppHref } from '../lib/whatsapp';
import type { BookingDispatchDossier, Role } from '../types';
import { formatDateTimeIN, formatINR } from '../types';
import { DocumentScanOverlay, type ScannedDocumentResult } from './DocumentScanOverlay';
import { useToast } from './ToastContext';

interface BookingWhatsAppDispatchHubProps {
  bookingId: string;
  viewerRole: Role;
  onUpdated?: () => void;
}

const PRE_LOADING_REASONS = [
  { value: 'TRUCK_BREAKDOWN', label: 'Truck Breakdown / Mechanical Fault' },
  { value: 'DRIVER_UNAVAILABLE', label: 'Assigned Driver Unavailable / Delay' },
  { value: 'ROUTE_BLOCKAGE', label: 'Route Blockage / Cannot Reach Factory Gate' },
  { value: 'MUTUAL_REBID', label: 'Mutual Cancellation & Re-Bid Requested' },
];

export function BookingWhatsAppDispatchHub({
  bookingId,
  viewerRole,
  onUpdated,
}: BookingWhatsAppDispatchHubProps) {
  const { pushToast } = useToast();

  const [dossier, setDossier] = useState<BookingDispatchDossier | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [scanOpen, setScanOpen] = useState(false);
  const [challanNo, setChallanNo] = useState('');
  const [factoryName, setFactoryName] = useState('');
  const [loadedMt, setLoadedMt] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('TRUCK_BREAKDOWN');
  const [cancelNote, setCancelNote] = useState('');

  const loadDossier = useCallback(async () => {
    try {
      const res = await api<{ dossier: BookingDispatchDossier }>(`/bookings/${bookingId}/dossier`);
      setDossier(res.dossier);
      if (!factoryName && res.dossier.route.factoryName) {
        setFactoryName(res.dossier.route.factoryName);
      }
      if (!loadedMt && res.dossier.route.weightMt) {
        setLoadedMt(String(res.dossier.route.weightMt));
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [bookingId, factoryName, loadedMt, pushToast]);

  useEffect(() => {
    void loadDossier();
  }, [loadDossier]);

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      pushToast(`${label} copied to clipboard.`, 'success');
    } catch {
      pushToast(`Could not copy ${label}.`, 'error');
    }
  };

  const handleMarkLoadingArrival = async () => {
    if (!dossier?.tripId) {
      pushToast('Assign a verified truck & driver first.', 'error');
      return;
    }
    setBusyAction('arrival');
    try {
      await api(`/trips/${dossier.tripId}/loading-arrival`, { method: 'POST' });
      pushToast('Truck marked as arrived at factory loading gate.', 'success');
      await loadDossier();
      onUpdated?.();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const submitChallanPayload = async (payload: {
    fileName: string;
    mimeType: string;
    previewDataUrl: string;
  }) => {
    if (!dossier?.tripId) {
      pushToast('Assign a truck & driver to generate trip record before uploading Challan.', 'error');
      return;
    }
    setBusyAction('challan');
    try {
      await api(`/trips/${dossier.tripId}/challan`, {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          challanNo: challanNo.trim() || undefined,
          factoryName: factoryName.trim() || dossier.route.factoryName || undefined,
          loadedMt: loadedMt ? Number(loadedMt) : undefined,
        }),
      });
      pushToast('Factory Loading Challan uploaded. Admin & Consignor notified!', 'success');
      await loadDossier();
      onUpdated?.();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleChallanScanCaptured = (scan: ScannedDocumentResult) => {
    setScanOpen(false);
    void submitChallanPayload({
      fileName: scan.fileName,
      mimeType: scan.mimeType,
      previewDataUrl: scan.previewDataUrl,
    });
  };

  const handleChallanFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4.5 * 1024 * 1024) {
      pushToast('Challan file must be under 4.5 MB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        void submitChallanPayload({
          fileName: file.name,
          mimeType: file.type || 'image/jpeg',
          previewDataUrl: reader.result,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleEnsureDriverPass = async () => {
    if (!dossier) return;
    setBusyAction('pass');
    try {
      const res = await api<{ driverPassPath: string }>(`/bookings/${dossier.bookingId}/driver-pass`, {
        method: 'POST',
      });
      const fullUrl = `${window.location.origin}${res.driverPassPath}`;
      await handleCopyText(fullUrl, 'Driver Gate Pass Link');
      await loadDossier();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelPreLoading = async () => {
    if (!dossier) return;
    setBusyAction('cancel');
    try {
      const res = await api<{ alertedFleetCount: number }>(
        `/bookings/${dossier.bookingId}/cancel-pre-loading`,
        {
          method: 'POST',
          body: JSON.stringify({
            reason: cancelReason,
            note: cancelNote.trim() || undefined,
          }),
        }
      );
      pushToast(
        `Booking cancelled pre-loading & load reopened for bidding (${res.alertedFleetCount} standby fleets alerted).`,
        'success'
      );
      setCancelOpen(false);
      await loadDossier();
      onUpdated?.();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  if (loading || !dossier) {
    return (
      <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 text-sm text-[#44474e]">
        Loading WhatsApp dispatch &amp; challan workspace...
      </div>
    );
  }

  const canUploadChallan =
    (viewerRole === 'TRANSPORTER' || viewerRole === 'ADMIN') &&
    !dossier.cancellation &&
    Boolean(dossier.tripId);
  const canShareDriverPass =
    (viewerRole === 'TRANSPORTER' || viewerRole === 'ADMIN') && !dossier.cancellation;
  const canCancelPreLoading =
    !dossier.cancellation &&
    !dossier.financials?.advanceReleased &&
    dossier.paymentState !== 'ADVANCE_RELEASED' &&
    dossier.paymentState !== 'ADVANCE_REFUNDED';

  const partyCards = [
    {
      roleKey: 'ADMIN' as const,
      title: 'Golden Wheels Admin',
      name: dossier.parties.admin.companyName,
      phone: dossier.parties.admin.whatsapp,
      meta: `UPI ${dossier.parties.admin.collectionUpiId}`,
    },
    {
      roleKey: 'TRUCK_OWNER' as const,
      title: 'Transporter / Truck Owner',
      name: dossier.parties.truckOwner.name || dossier.parties.transporter.name || 'Fleet Owner',
      phone: dossier.parties.truckOwner.whatsapp || dossier.parties.transporter.whatsapp,
      meta: dossier.parties.transporter.hasLinkedPayoutAccount
        ? `Payout: ${dossier.parties.transporter.payoutMasked}`
        : 'Payout account pending link',
    },
    {
      roleKey: 'DRIVER' as const,
      title: 'Assigned Driver',
      name: dossier.parties.driver.name || 'Driver pending assignment',
      phone: dossier.parties.driver.whatsapp,
      meta: dossier.truck.regNo ? `Truck ${dossier.truck.regNo}` : 'Assign truck in Dispatch',
    },
    {
      roleKey: 'CONSIGNOR' as const,
      title: 'Consignor / Factory',
      name: dossier.parties.consignor.name,
      phone: dossier.parties.consignor.whatsapp,
      meta: dossier.route.factoryName || dossier.route.originCity,
    },
  ];

  const driverPassFullUrl = dossier.parties.driver.gatePassPath
    ? `${window.location.origin}${dossier.parties.driver.gatePassPath}`
    : null;

  return (
    <div className="space-y-5 no-print">
      {/* Escrow Hold & Curtailed Dispatch Summary */}
      <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#e0e3e6]">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
              WhatsApp Connect &amp; Escrow Governance · {dossier.bookingCode}
            </div>
            <h3 className="font-display text-base font-bold text-[#001633] mt-0.5">
              {dossier.statusSummary}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyText(dossier.curtailedMessageText, `${dossier.viewerRole} brief`)}
            className="h-9 px-3 rounded-lg border border-[#c4c6cf] bg-[#f7f9fc] hover:bg-[#e6eef8] text-[#001633] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copy Role Brief</span>
          </button>
        </div>

        {/* Route, Factory & Consignee Info Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs bg-[#f7f9fc] border border-[#e0e3e6] rounded-lg p-3.5">
          <div>
            <div className="text-[#74777f] font-semibold">Factory Loading Point</div>
            <div className="font-bold text-[#001633] mt-0.5">
              {dossier.route.factoryName || `${dossier.parties.consignor.name} Gate`}
            </div>
            <div className="text-[#44474e]">{dossier.route.originAddress}</div>
          </div>
          <div>
            <div className="text-[#74777f] font-semibold">Destination &amp; Consignee</div>
            <div className="font-bold text-[#001633] mt-0.5">
              {dossier.parties.consignee.name || dossier.route.destCity}
              {dossier.parties.consignee.mobile ? ` · ${dossier.parties.consignee.mobile}` : ''}
            </div>
            <div className="text-[#44474e]">{dossier.route.destAddress}</div>
          </div>
          <div>
            <div className="text-[#74777f] font-semibold">Truck &amp; Cargo Specs</div>
            <div className="font-bold text-[#001633] font-mono mt-0.5">
              {dossier.truck.regNo || 'Truck assignment pending'}
            </div>
            <div className="text-[#44474e]">
              {dossier.route.material} · {dossier.route.weightMt} MT · {dossier.route.vehicleType}
            </div>
          </div>
        </div>

        {/* Commission & Escrow Release Breakdown */}
        {dossier.financials && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-lg border border-[#e0e3e6] bg-white">
              <div className="text-[#74777f]">Advance Paid to Admin</div>
              <div className="font-display font-bold text-sm text-[#001633] tabular-nums mt-0.5">
                {formatINR(dossier.financials.advancePaise)} ({dossier.financials.advancePercent}%)
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#e0e3e6] bg-white">
              <div className="text-[#74777f]">Golden Wheels Fee ({dossier.financials.commissionRuleLabel})</div>
              <div className="font-display font-bold text-sm text-[#001633] tabular-nums mt-0.5">
                {formatINR(dossier.financials.commissionPaise)}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#a7dec0] bg-[#e6f4ec]/50">
              <div className="text-[#218653] font-semibold">Net Advance After Challan</div>
              <div className="font-display font-bold text-sm text-[#218653] tabular-nums mt-0.5">
                {formatINR(dossier.financials.netAdvancePayablePaise)}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#e0e3e6] bg-white">
              <div className="text-[#74777f]">Escrow Custody Status</div>
              <div className="font-bold text-[#001633] mt-0.5">
                {dossier.financials.refundStatus === 'REFUNDED'
                  ? '100% Refunded'
                  : dossier.financials.refundStatus === 'REFUND_PENDING'
                  ? 'Refund Queued'
                  : dossier.financials.advanceReleased
                  ? 'Advance Released'
                  : dossier.financials.advanceHeldByAdmin
                  ? 'Held by Admin'
                  : 'Awaiting Payment'}
              </div>
            </div>
          </div>
        )}

        {/* Multi-Party WhatsApp & Call Directory */}
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-2">
            Direct WhatsApp &amp; Phone Connect (4 Parties)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {partyCards.map((party) => {
              const msg = buildPartyWhatsAppMessage(dossier, party.roleKey);
              const waHref = buildWhatsAppHref(party.phone, msg);
              const telHref = buildTelHref(party.phone);
              return (
                <div
                  key={party.roleKey}
                  className="p-3 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] flex flex-col justify-between gap-2.5"
                >
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                      {party.title}
                    </div>
                    <div className="text-sm font-bold text-[#001633] mt-0.5">{party.name}</div>
                    <div className="text-xs text-[#44474e] mt-0.5">{party.meta}</div>
                    <div className="font-mono text-xs font-semibold text-[#001633] tabular-nums mt-1">
                      {party.phone || (
                        <span className="inline-flex items-center gap-1 text-[#74777f] font-sans font-normal">
                          <Lock className="w-3 h-3" /> Unlocks after advance payment
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {waHref ? (
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-9 px-3 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>WhatsApp</span>
                      </a>
                    ) : (
                      <span className="h-9 px-3 rounded-lg bg-[#eceef1] text-[#74777f] text-xs font-semibold inline-flex items-center gap-1.5">
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>WhatsApp Locked</span>
                      </span>
                    )}
                    {telHref && (
                      <a
                        href={telHref}
                        className="h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#eceef1] text-[#001633] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>Call</span>
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Driver Gate Pass Link Sharing (Transporter & Admin) */}
        {canShareDriverPass && dossier.tripId && (
          <div className="p-3.5 rounded-lg bg-[#e8f0fe]/60 border border-[#afc7f3] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs space-y-0.5">
              <div className="font-bold text-[#001633] flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-[#3e608b]" />
                <span>Driver Gate Pass (No Pricing Shown · Direct Challan Camera Upload)</span>
              </div>
              <div className="text-[#44474e]">
                Share this secure pass with {dossier.parties.driver.name || 'the assigned driver'} so
                they can confirm loading arrival &amp; scan the Factory Loading Challan directly.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={busyAction === 'pass'}
                onClick={() => void handleEnsureDriverPass()}
                className="h-9 px-3 rounded-lg bg-[#001633] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Driver Pass</span>
              </button>
              {driverPassFullUrl && (
                <a
                  href={driverPassFullUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 px-3 rounded-lg border border-[#001633] bg-white text-[#001633] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open Driver View</span>
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Factory Loading Challan Card (Visible to Consignor, Transporter, Admin) */}
      <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              Factory Loading Challan &amp; Advance Release Gate
            </div>
            <h4 className="font-display text-base font-bold text-[#001633] mt-0.5">
              {dossier.challan.uploaded
                ? `Challan ${dossier.challan.challanNo} Uploaded`
                : 'Awaiting Factory Loading Challan'}
            </h4>
            <p className="text-xs text-[#44474e] mt-0.5">
              {dossier.challan.uploaded
                ? `Uploaded by ${dossier.challan.uploadedByName} (${dossier.challan.uploadedByRole}) at ${formatDateTimeIN(dossier.challan.uploadedAt)}. Visible to Consignor, Transporter & Admin.`
                : 'Advance remains locked in Golden Wheels Admin Escrow until the truck loads at factory and Driver, Transporter, or Admin uploads the Factory Loading Challan.'}
            </p>
          </div>
          {dossier.challan.uploaded ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#e6f4ec] border border-[#a7dec0] text-[#218653] text-xs font-bold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Challan Verified Ready</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#fff3e6] border border-[#ffb77d] text-[#b55f06] text-xs font-bold">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                {dossier.truckReachedLoadingAt ? 'At Loading Gate' : 'En Route to Loading Point'}
              </span>
            </span>
          )}
        </div>

        {dossier.challan.uploaded && (
          <div className="p-4 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs space-y-1">
              <div className="font-mono font-bold text-sm text-[#001633]">
                {dossier.challan.challanNo} · {dossier.challan.factoryName}
              </div>
              <div className="text-[#44474e]">
                File: {dossier.challan.fileKey}
                {dossier.challan.loadedMt ? ` · Loaded Weight: ${dossier.challan.loadedMt} MT` : ''}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {dossier.challan.previewDataUrl && (
                <>
                  <button
                    type="button"
                    onClick={() => setPreviewOpen(true)}
                    className="h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#eceef1] text-xs font-semibold text-[#001633] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    <span>View Challan</span>
                  </button>
                  <a
                    href={dossier.challan.previewDataUrl}
                    download={dossier.challan.fileKey || 'loading-challan.jpg'}
                    className="h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#eceef1] text-xs font-semibold text-[#001633] inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </a>
                </>
              )}
              {buildWhatsAppHref(
                dossier.parties.admin.whatsapp,
                `Factory Loading Challan ${dossier.challan.challanNo} uploaded for ${dossier.bookingCode} (${dossier.truck.regNo || ''}) at ${dossier.challan.factoryName}. Please verify & release net advance.`
              ) && (
                <a
                  href={
                    buildWhatsAppHref(
                      dossier.parties.admin.whatsapp,
                      `Factory Loading Challan ${dossier.challan.challanNo} uploaded for ${dossier.bookingCode} (${dossier.truck.regNo || ''}) at ${dossier.challan.factoryName}. Please verify & release net advance.`
                    )!
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 px-3 rounded-lg bg-[#218653] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Send Challan Alert to Admin</span>
                </a>
              )}
            </div>
          </div>
        )}

        {canUploadChallan && (
          <div className="p-4 rounded-lg border border-dashed border-[#afc7f3] bg-[#f7f9fc] space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                  Factory Challan / Gate Pass No.
                </label>
                <input
                  type="text"
                  value={challanNo}
                  onChange={(e) => setChallanNo(e.target.value)}
                  placeholder="e.g., FAC-CH-8824"
                  className="w-full h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                  Factory / Plant Name
                </label>
                <input
                  type="text"
                  value={factoryName}
                  onChange={(e) => setFactoryName(e.target.value)}
                  placeholder="e.g., Chakan Steel Mill Gate 2"
                  className="w-full h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                  Loaded Weight (MT)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={loadedMt}
                  onChange={(e) => setLoadedMt(e.target.value)}
                  placeholder="e.g., 18"
                  className="w-full h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white text-xs tabular-nums"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {!dossier.truckReachedLoadingAt && (
                <button
                  type="button"
                  disabled={busyAction === 'arrival'}
                  onClick={() => void handleMarkLoadingArrival()}
                  className="h-10 px-3.5 rounded-lg border border-[#001633] bg-white hover:bg-[#e6eef8] text-[#001633] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Truck className="w-3.5 h-3.5" />
                  <span>{busyAction === 'arrival' ? 'Marking...' : 'Mark Truck Reached Loading Gate'}</span>
                </button>
              )}
              <button
                type="button"
                disabled={busyAction === 'challan'}
                onClick={() => setScanOpen(true)}
                className="h-10 px-4 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>{dossier.challan.uploaded ? 'Re-Scan Factory Challan' : 'Scan Factory Loading Challan'}</span>
              </button>
              <label className="h-10 px-3.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#eceef1] text-[#001633] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Photo / PDF</span>
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  onChange={(e) => void handleChallanFileChange(e)}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        )}

        {/* Pre-loading Breakdown / Cancel & Re-Open Bidding */}
        {canCancelPreLoading && (
          <div className="pt-3 border-t border-[#e0e3e6] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-[#44474e]">
              <span className="font-semibold text-[#001633]">Truck Breakdown or Unable to Reach Loading Point?</span>{' '}
              Cancel truck assignment to reopen bidding and let Admin refund 100% of the Consignor advance.
            </div>
            <button
              type="button"
              onClick={() => setCancelOpen(true)}
              className="h-9 px-3.5 rounded-lg border border-[#f2b8b5] bg-[#ffdad6]/50 hover:bg-[#ffdad6] text-[#ba1a1a] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Cancel Truck &amp; Reopen Bidding</span>
            </button>
          </div>
        )}
      </div>

      {/* Automatic Server Dispatch Log */}
      {dossier.dispatches.length > 0 && (
        <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-3">
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
            Multi-Party Dispatch &amp; Payment Receipt History
          </div>
          <div className="divide-y divide-[#e0e3e6]">
            {dossier.dispatches.slice(0, 6).map((item) => (
              <div key={item.id} className="py-2.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2 text-xs">
                <div className="space-y-0.5">
                  <div className="font-bold text-[#001633]">
                    [{item.recipientRole}] {item.summaryTitle}
                  </div>
                  <div className="text-[#44474e]">{item.messagePreview}</div>
                </div>
                <div className="text-[11px] text-[#74777f] tabular-nums shrink-0">
                  {formatDateTimeIN(item.createdAt)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Document Scan Overlay for Factory Loading Challan */}
      <DocumentScanOverlay
        open={scanOpen}
        docType="LOADING_CHALLAN"
        subjectLabel={dossier.bookingCode}
        onClose={() => setScanOpen(false)}
        onCaptured={handleChallanScanCaptured}
      />

      {/* Challan Full Preview Modal */}
      {previewOpen && dossier.challan.previewDataUrl && (
        <div
          className="fixed inset-0 z-50 bg-[#001633]/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-xl max-w-2xl w-full overflow-hidden shadow-2xl">
            <div className="px-4 py-3 bg-[#001633] text-white flex items-center justify-between">
              <div className="text-sm font-bold">
                Factory Loading Challan · {dossier.challan.challanNo}
              </div>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="w-8 h-8 rounded bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 bg-[#f7f9fc] flex items-center justify-center max-h-[75vh] overflow-auto">
              {dossier.challan.mimeType === 'application/pdf' ? (
                <iframe
                  src={dossier.challan.previewDataUrl}
                  title="Factory Loading Challan PDF"
                  className="w-full h-[65vh] border border-[#e0e3e6] rounded"
                />
              ) : (
                <img
                  src={dossier.challan.previewDataUrl}
                  alt="Factory Loading Challan"
                  className="max-h-[68vh] w-auto rounded border border-[#e0e3e6]"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Pre-Loading Cancellation Modal */}
      {cancelOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#001633]/65 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#e0e3e6] rounded-xl max-w-md w-full overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 bg-[#ba1a1a] text-white flex items-center justify-between">
              <div className="flex items-center gap-2 font-display font-bold text-sm">
                <AlertTriangle className="w-4 h-4" />
                <span>Cancel Truck &amp; Reopen Bidding</span>
              </div>
              <button
                type="button"
                onClick={() => setCancelOpen(false)}
                className="w-8 h-8 rounded bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-sm">
              <p className="text-xs text-[#44474e]">
                Use this if the assigned truck broke down or cannot reach the factory loading gate.
                Load <span className="font-mono font-bold text-[#001633]">{dossier.loadCode}</span>{' '}
                will immediately reopen for fresh bids, and any Consignor advance held by Admin will
                be queued for a <strong>100% zero-fee refund</strong>.
              </p>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                  Cancellation Reason
                </label>
                <select
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-[#c4c6cf] bg-white text-sm"
                >
                  {PRE_LOADING_REASONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                  Operational Note
                </label>
                <textarea
                  rows={2}
                  value={cancelNote}
                  onChange={(e) => setCancelNote(e.target.value)}
                  placeholder="Describe breakdown location or urgent replacement requirement..."
                  className="w-full p-2.5 rounded-lg border border-[#c4c6cf] text-sm"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#e0e3e6]">
                <button
                  type="button"
                  onClick={() => setCancelOpen(false)}
                  className="h-10 px-4 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#44474e] cursor-pointer"
                >
                  Keep Assignment
                </button>
                <button
                  type="button"
                  disabled={busyAction === 'cancel'}
                  onClick={() => void handleCancelPreLoading()}
                  className="h-10 px-4 rounded-lg bg-[#ba1a1a] hover:bg-[#93000a] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {busyAction === 'cancel' ? 'Reopening Bidding...' : 'Confirm Cancel & Reopen'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
