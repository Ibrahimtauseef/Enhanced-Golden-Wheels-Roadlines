import { useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, Download, QrCode, Smartphone, X } from 'lucide-react';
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

  return (
    <div
      className="fixed inset-0 z-50 bg-[#001633]/60 flex items-center justify-center p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-label={`Driver QR Code for ${loadCode}`}
    >
      <div className="bg-white border border-[#e0e3e6] rounded-xl max-w-md w-full overflow-hidden shadow-xl">
        <div className="px-5 py-4 border-b border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode className="w-4 h-4 text-[#001633]" />
            <h2 className="font-display text-base font-bold text-[#001633]">
              Driver Dispatch QR · {loadCode}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-[#eceef1] text-[#44474e] cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="text-xs text-[#44474e] bg-[#f2f4f7] border border-[#e0e3e6] rounded-lg p-3 flex items-start gap-2.5">
            <Smartphone className="w-4 h-4 text-[#001633] shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-[#001633]">
                {originCity} → {destCity}
                {vehicleRegNo ? ` · ${vehicleRegNo}` : ''}
              </div>
              <div className="mt-0.5">
                {tripId
                  ? 'Scanning opens the live mobile Trip Details & checkpoint ping screen for the driver.'
                  : 'Trip not started yet — scanning opens the mobile Load Summary screen.'}
              </div>
            </div>
          </div>

          <div
            ref={svgContainerRef}
            className="flex flex-col items-center justify-center p-5 bg-white border border-[#e0e3e6] rounded-lg"
          >
            <QRCodeSVG
              value={mobileUrl}
              size={208}
              level="M"
              includeMargin
              bgColor="#ffffff"
              fgColor="#001633"
            />
            <div className="mt-2 font-mono text-xs font-bold text-[#001633]">
              {loadCode}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              Driver Mobile Link
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={mobileUrl}
                className="flex-1 px-2.5 py-2 rounded-lg border border-[#c4c6cf] bg-[#f7f9fc] font-mono text-xs text-[#191c1e]"
              />
              <button
                type="button"
                onClick={copyLink}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#218653]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#e0e3e6]">
            <button
              type="button"
              onClick={downloadSvg}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download QR (SVG)</span>
            </button>
            <Link
              to={relativeMobilePath}
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Open Mobile View</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
