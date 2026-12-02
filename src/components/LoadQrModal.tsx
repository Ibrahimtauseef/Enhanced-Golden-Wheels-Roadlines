import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { QRCodeSVG } from 'qrcode.react';
import { ArrowLeft, Check, Copy, Download, QrCode, Smartphone, X } from 'lucide-react';
import { Link } from '../lib/router';

export function LoadQrModal({
  open,
  onClose,
  loadCode,
  loadId,
  tripId,
  originCity,
  destCity,
  vehicleRegNo,
}: {
  open: boolean;
  onClose: () => void;
  loadCode: string;
  loadId: string;
  tripId?: string;
  originCity: string;
  destCity: string;
  vehicleRegNo?: string;
}) {
  const [copied, setCopied] = useState(false);
  const svgContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const relativeMobilePath = tripId
    ? `/trips/${tripId}?view=mobile`
    : `/loads/${loadId}/negotiate?view=mobile`;
  const mobileUrl = `${window.location.origin}${relativeMobilePath}`;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(mobileUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const downloadSvg = () => {
    const svgEl = svgContainerRef.current?.querySelector('svg');
    if (!svgEl) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svgEl);
    const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${loadCode}-driver-qr.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const pageContent = (
    <div
      className="fixed inset-0 z-[120] bg-[#f7f9fc] flex flex-col min-h-[100dvh] h-[100dvh] w-full overflow-y-auto no-print"
      role="dialog"
      aria-modal="true"
      aria-label={`Driver QR Code for ${loadCode}`}
    >
      {/* Sticky Full-Screen Header */}
      <header className="sticky top-0 z-10 bg-[#001633] text-white border-b border-[#102b4e] shrink-0">
        <div className="max-w-2xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer transition-colors shrink-0"
            aria-label="Back"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <QrCode className="w-4 h-4 text-[#f59e0b] shrink-0" />
            <h2 className="font-display text-sm sm:text-base font-bold text-white truncate">
              Driver Dispatch QR · {loadCode}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-white/15 text-white/90 hover:text-white cursor-pointer transition-colors shrink-0"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Main Whole-Page Scrollable Content */}
      <main className="flex-1 w-full max-w-2xl mx-auto px-4 sm:px-6 py-5 sm:py-8 pb-10 flex flex-col gap-5">
        {/* Route & Context Banner */}
        <div className="bg-white border border-[#e0e3e6] rounded-xl p-4 shadow-xs flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#001633]/5 border border-[#e0e3e6] flex items-center justify-center shrink-0">
            <Smartphone className="w-4.5 h-4.5 text-[#001633]" />
          </div>
          <div className="min-w-0">
            <div className="text-sm sm:text-base font-bold text-[#001633] leading-snug">
              {originCity} → {destCity}
              {vehicleRegNo ? ` · ${vehicleRegNo}` : ''}
            </div>
            <p className="text-xs sm:text-sm text-[#44474e] mt-1 leading-relaxed">
              {tripId
                ? 'Scanning this QR code opens the live mobile Trip Details & checkpoint ping screen for the driver.'
                : 'Trip not started yet — scanning this QR code opens the mobile Load Summary screen.'}
            </p>
          </div>
        </div>

        {/* High-Contrast Scannable QR Card */}
        <div
          ref={svgContainerRef}
          className="flex flex-col items-center justify-center p-6 sm:p-8 bg-white border border-[#e0e3e6] rounded-2xl shadow-sm"
        >
          <div className="p-3 sm:p-4 bg-white rounded-xl border border-[#e6e9ef]">
            <QRCodeSVG
              value={mobileUrl}
              size={260}
              level="M"
              includeMargin
              bgColor="#ffffff"
              fgColor="#001633"
              className="w-56 h-56 sm:w-64 sm:h-64 block"
            />
          </div>
          <div className="mt-4 text-center">
            <div className="font-mono text-base sm:text-lg font-bold tracking-wide text-[#001633]">
              {loadCode}
            </div>
            <div className="text-xs text-[#64748b] mt-0.5 font-medium">
              Golden Wheels Roadlines · Point phone camera to scan
            </div>
          </div>
        </div>

        {/* Full Readable Mobile Link */}
        <div className="bg-white border border-[#e0e3e6] rounded-xl p-4 space-y-2.5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              Driver Mobile Link
            </span>
            <button
              type="button"
              onClick={copyLink}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#c4c6cf] bg-[#f7f9fc] hover:bg-[#eceef1] text-xs font-semibold text-[#001633] cursor-pointer transition-colors"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-[#218653]" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copied ? 'Copied' : 'Copy Link'}</span>
            </button>
          </div>
          <div className="px-3 py-2.5 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] font-mono text-xs text-[#191c1e] break-all select-all leading-relaxed">
            {mobileUrl}
          </div>
        </div>

        {/* Full-Width Readable Action Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            onClick={downloadSvg}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-sm font-semibold text-[#001633] cursor-pointer transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>Download QR (SVG)</span>
          </button>
          <Link
            to={relativeMobilePath}
            onClick={onClose}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold transition-colors"
          >
            <Smartphone className="w-4 h-4" />
            <span>Open Mobile View</span>
          </Link>
        </div>
      </main>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(pageContent, document.body);
  }
  return pageContent;
}
