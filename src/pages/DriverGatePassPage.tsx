import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Camera,
  CheckCircle2,
  FileCheck2,
  MapPin,
  MessageCircle,
  Phone,
  ShieldCheck,
  Truck,
  Upload,
} from 'lucide-react';
import { PublicHeader } from '../components/AppShell';
import { DocumentScanOverlay, type ScannedDocumentResult } from '../components/DocumentScanOverlay';
import { useToast } from '../components/ToastContext';
import { api } from '../lib/api';
import { buildTelHref, buildWhatsAppHref } from '../lib/whatsapp';
import type { BookingDispatchDossier, TripMilestone } from '../types';
import { formatDateTimeIN } from '../types';

interface DriverPassTripView {
  id: string;
  bookingId: string;
  startedAt?: string;
  deliveredAt?: string;
  reachedLoadingAt?: string;
  etaText: string;
  challanUploadedAt?: string;
  challanNo?: string;
  podFileKey?: string;
  milestones: TripMilestone[];
}

export function DriverGatePassPage({ token }: { token: string }) {
  const { pushToast } = useToast();

  const [dossier, setDossier] = useState<BookingDispatchDossier | null>(null);
  const [trip, setTrip] = useState<DriverPassTripView | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [challanScanOpen, setChallanScanOpen] = useState(false);
  const [challanNo, setChallanNo] = useState('');
  const [factoryName, setFactoryName] = useState('');
  const [loadedMt, setLoadedMt] = useState('');

  const [podScanOpen, setPodScanOpen] = useState(false);
  const [receiverName, setReceiverName] = useState('');
  const [podPayload, setPodPayload] = useState<{
    fileName: string;
    mimeType: string;
    previewDataUrl: string;
  } | null>(null);

  const loadPass = useCallback(async () => {
    try {
      const res = await api<{ dossier: BookingDispatchDossier; trip: DriverPassTripView }>(
        `/driver-pass/${encodeURIComponent(token)}`
      );
      setDossier(res.dossier);
      setTrip(res.trip);
      setErrorMsg(null);
      if (res.dossier.route.factoryName) {
        setFactoryName((prev) => prev || res.dossier.route.factoryName || '');
      }
      if (res.dossier.route.weightMt) {
        setLoadedMt((prev) => prev || String(res.dossier.route.weightMt));
      }
    } catch (err) {
      setErrorMsg((err as Error).message || 'Invalid or expired Driver Gate Pass.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadPass();
  }, [loadPass]);

  const handleMarkArrived = async () => {
    setBusy('arrival');
    try {
      await api(`/driver-pass/${encodeURIComponent(token)}/loading-arrival`, {
        method: 'POST',
      });
      pushToast('Checked in at Factory Loading Point!', 'success');
      await loadPass();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  };

  const uploadChallan = async (payload: {
    fileName: string;
    mimeType: string;
    previewDataUrl: string;
  }) => {
    setBusy('challan');
    try {
      await api(`/driver-pass/${encodeURIComponent(token)}/challan`, {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          challanNo: challanNo.trim() || undefined,
          factoryName: factoryName.trim() || dossier?.route.factoryName || undefined,
          loadedMt: loadedMt ? Number(loadedMt) : undefined,
        }),
      });
      pushToast('Factory Loading Challan uploaded! Admin & Consignor notified.', 'success');
      await loadPass();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleChallanScan = (scan: ScannedDocumentResult) => {
    setChallanScanOpen(false);
    void uploadChallan({
      fileName: scan.fileName,
      mimeType: scan.mimeType,
      previewDataUrl: scan.previewDataUrl,
    });
  };

  const handleChallanFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4.5 * 1024 * 1024) {
      pushToast('Challan file must be under 4.5 MB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        void uploadChallan({
          fileName: file.name,
          mimeType: file.type || 'image/jpeg',
          previewDataUrl: reader.result,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handlePodSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!receiverName.trim()) {
      pushToast('Enter Consignee receiver name.', 'error');
      return;
    }
    setBusy('pod');
    try {
      await api(`/driver-pass/${encodeURIComponent(token)}/deliver`, {
        method: 'POST',
        body: JSON.stringify({
          receiverName: receiverName.trim(),
          podFileKey: podPayload?.fileName || `pod-${Date.now()}.jpg`,
          podPreviewDataUrl: podPayload?.previewDataUrl,
          podMimeType: podPayload?.mimeType,
        }),
      });
      pushToast('Delivery POD submitted successfully!', 'success');
      await loadPass();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#f7f9fc]">
      <PublicHeader />

      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-6 space-y-5">
        {loading ? (
          <div className="bg-white border border-[#e0e3e6] rounded-xl p-6 text-sm text-[#44474e]">
            Verifying Driver Gate Pass...
          </div>
        ) : errorMsg || !dossier ? (
          <div className="bg-white border border-[#f2b8b5] rounded-xl p-6 space-y-2">
            <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#ba1a1a]">
              Gate Pass Unavailable
            </div>
            <h1 className="font-display text-lg font-bold text-[#001633]">
              {errorMsg || 'This Driver Gate Pass is invalid or has been cancelled.'}
            </h1>
            <p className="text-xs text-[#44474e]">
              Contact your Fleet Owner or Golden Wheels Admin desk for an updated trip link.
            </p>
          </div>
        ) : (
          <>
            {/* Driver Header Card (No Pricing Shown) */}
            <div className="bg-[#001633] text-white rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-[#afc7f3]">
                  Driver Gate Pass · {dossier.bookingCode}
                </span>
                <span className="px-2.5 py-0.5 rounded bg-white/10 text-xs font-mono font-bold">
                  {dossier.truck.regNo || 'Assigned Truck'}
                </span>
              </div>
              <h1 className="font-display text-xl font-bold">
                {dossier.route.originCity} → {dossier.route.destCity}
              </h1>
              <div className="text-xs text-[#d5e3ff] flex flex-wrap gap-3">
                <span>Cargo: {dossier.route.material}</span>
                <span>Weight: {dossier.route.weightMt} MT</span>
                <span>Body: {dossier.route.vehicleType}</span>
              </div>
            </div>

            {/* Factory Loading Point & Destination Card */}
            <div className="bg-white border border-[#e0e3e6] rounded-xl p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#3e608b] flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Factory Loading Point</span>
                  </div>
                  <div className="text-sm font-bold text-[#001633]">
                    {dossier.route.factoryName || dossier.parties.consignor.name}
                  </div>
                  <div className="text-[#44474e]">{dossier.route.originAddress}</div>
                </div>
                <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#218653] flex items-center gap-1">
                    <Truck className="w-3.5 h-3.5" />
                    <span>Destination &amp; Consignee</span>
                  </div>
                  <div className="text-sm font-bold text-[#001633]">
                    {dossier.parties.consignee.name || dossier.route.destCity}
                  </div>
                  <div className="text-[#44474e]">{dossier.route.destAddress}</div>
                </div>
              </div>

              {/* Contacts Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                {[
                  {
                    label: 'Consignor',
                    name: dossier.parties.consignor.name,
                    phone: dossier.parties.consignor.mobile,
                  },
                  {
                    label: 'Consignee',
                    name: dossier.parties.consignee.name || 'Receiver Desk',
                    phone: dossier.parties.consignee.mobile,
                  },
                  {
                    label: 'Truck Owner / Dispatcher',
                    name: dossier.parties.truckOwner.name || 'Fleet Owner',
                    phone: dossier.parties.truckOwner.mobile,
                  },
                  {
                    label: 'Golden Wheels Admin Support',
                    name: dossier.parties.admin.companyName,
                    phone: dossier.parties.admin.whatsapp,
                  },
                ].map((c) => {
                  const tel = buildTelHref(c.phone);
                  const wa = buildWhatsAppHref(
                    c.phone,
                    `Hello, this is Driver ${dossier.parties.driver.name || ''} (${dossier.truck.regNo || ''}) for Booking ${dossier.bookingCode} (${dossier.route.originCity} → ${dossier.route.destCity}).`
                  );
                  return (
                    <div
                      key={c.label}
                      className="p-3 rounded-lg border border-[#e0e3e6] bg-white flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold uppercase text-[#74777f]">{c.label}</div>
                        <div className="font-semibold text-[#001633] truncate">{c.name}</div>
                        <div className="font-mono text-[#44474e]">{c.phone || '—'}</div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {tel && (
                          <a
                            href={tel}
                            className="w-9 h-9 rounded-lg border border-[#c4c6cf] flex items-center justify-center text-[#001633]"
                            aria-label={`Call ${c.label}`}
                          >
                            <Phone className="w-4 h-4" />
                          </a>
                        )}
                        {wa && (
                          <a
                            href={wa}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-9 h-9 rounded-lg bg-[#218653] text-white flex items-center justify-center"
                            aria-label={`WhatsApp ${c.label}`}
                          >
                            <MessageCircle className="w-4 h-4" />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Step 1: Loading Gate Arrival + Step 2: Factory Loading Challan Upload */}
            <div className="bg-white border border-[#e0e3e6] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#001633]">
                  Loading Gate &amp; Factory Challan Upload
                </h2>
                {dossier.challan.uploaded ? (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[#218653]">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Challan Uploaded</span>
                  </span>
                ) : null}
              </div>

              {/* Check-in button */}
              <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs">
                  <div className="font-bold text-[#001633]">Step 1 · Confirm Arrival at Factory</div>
                  <div className="text-[#44474e]">
                    {dossier.truckReachedLoadingAt
                      ? `Arrived at ${formatDateTimeIN(dossier.truckReachedLoadingAt)}`
                      : 'Tap when your truck reaches the factory gate for loading.'}
                  </div>
                </div>
                {!dossier.truckReachedLoadingAt && (
                  <button
                    type="button"
                    disabled={busy === 'arrival'}
                    onClick={() => void handleMarkArrived()}
                    className="h-11 px-4 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer shrink-0"
                  >
                    {busy === 'arrival' ? 'Checking in...' : 'Reached Loading Point'}
                  </button>
                )}
              </div>

              {/* Challan Camera / File Upload */}
              <div className="space-y-3">
                <div className="text-xs font-bold text-[#001633]">
                  Step 2 · Scan &amp; Upload Factory Loading Challan
                </div>

                {dossier.challan.uploaded && (
                  <div className="p-3.5 rounded-lg bg-[#e6f4ec] border border-[#a7dec0] text-xs space-y-2">
                    <div className="font-bold text-[#218653] flex items-center gap-1.5">
                      <FileCheck2 className="w-4 h-4" />
                      <span>
                        Challan {dossier.challan.challanNo} uploaded at{' '}
                        {formatDateTimeIN(dossier.challan.uploadedAt)}
                      </span>
                    </div>
                    {buildWhatsAppHref(
                      dossier.parties.admin.whatsapp,
                      `Factory Loading Challan ${dossier.challan.challanNo} uploaded by Driver for ${dossier.bookingCode} (${dossier.truck.regNo || ''}) at ${dossier.challan.factoryName || dossier.route.factoryName || ''}.`
                    ) && (
                      <a
                        href={
                          buildWhatsAppHref(
                            dossier.parties.admin.whatsapp,
                            `Factory Loading Challan ${dossier.challan.challanNo} uploaded by Driver for ${dossier.bookingCode} (${dossier.truck.regNo || ''}) at ${dossier.challan.factoryName || dossier.route.factoryName || ''}.`
                          )!
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[#218653] text-white font-semibold"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>Confirm Challan on Admin WhatsApp</span>
                      </a>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    value={challanNo}
                    onChange={(e) => setChallanNo(e.target.value)}
                    placeholder="Challan No. (e.g. CH-8824)"
                    className="h-10 px-3 rounded-lg border border-[#c4c6cf] text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={factoryName}
                    onChange={(e) => setFactoryName(e.target.value)}
                    placeholder="Factory Gate Name"
                    className="h-10 px-3 rounded-lg border border-[#c4c6cf] text-xs"
                  />
                  <input
                    type="number"
                    step="0.1"
                    value={loadedMt}
                    onChange={(e) => setLoadedMt(e.target.value)}
                    placeholder="Loaded MT"
                    className="h-10 px-3 rounded-lg border border-[#c4c6cf] text-xs tabular-nums"
                  />
                </div>

                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    disabled={busy === 'challan'}
                    onClick={() => setChallanScanOpen(true)}
                    className="h-11 px-4 rounded-lg bg-[#001633] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    <span>{dossier.challan.uploaded ? 'Re-Scan Challan' : 'Scan Factory Challan'}</span>
                  </button>
                  <label className="h-11 px-4 rounded-lg border border-[#c4c6cf] bg-white text-[#001633] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer">
                    <Upload className="w-4 h-4" />
                    <span>Choose Photo / PDF</span>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      onChange={handleChallanFile}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </div>

            {/* Step 3: Delivery POD Capture */}
            {trip && !trip.deliveredAt && (
              <form
                onSubmit={handlePodSubmit}
                className="bg-white border border-[#e0e3e6] rounded-xl p-5 space-y-3"
              >
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#218653]" />
                  <h2 className="font-display text-base font-bold text-[#001633]">
                    Step 3 · Upload Signed Delivery POD (At Unloading)
                  </h2>
                </div>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="text"
                    required
                    value={receiverName}
                    onChange={(e) => setReceiverName(e.target.value)}
                    placeholder="Consignee Receiver Full Name"
                    className="flex-1 h-11 px-3 rounded-lg border border-[#c4c6cf] text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setPodScanOpen(true)}
                    className="h-11 px-3.5 rounded-lg border border-[#001633] text-[#001633] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    <span>{podPayload ? 'POD Scanned' : 'Scan POD'}</span>
                  </button>
                  <button
                    type="submit"
                    disabled={busy === 'pod'}
                    className="h-11 px-4 rounded-lg bg-[#218653] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {busy === 'pod' ? 'Submitting...' : 'Confirm Delivery'}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </main>

      <DocumentScanOverlay
        open={challanScanOpen}
        docType="LOADING_CHALLAN"
        subjectLabel={dossier?.bookingCode}
        onClose={() => setChallanScanOpen(false)}
        onCaptured={handleChallanScan}
      />

      <DocumentScanOverlay
        open={podScanOpen}
        docType="POD"
        subjectLabel={dossier?.bookingCode}
        onClose={() => setPodScanOpen(false)}
        onCaptured={(res) => {
          setPodScanOpen(false);
          setPodPayload({
            fileName: res.fileName,
            mimeType: res.mimeType,
            previewDataUrl: res.previewDataUrl,
          });
          pushToast('POD photo scanned. Tap Confirm Delivery to submit.', 'success');
        }}
      />
    </div>
  );
}
