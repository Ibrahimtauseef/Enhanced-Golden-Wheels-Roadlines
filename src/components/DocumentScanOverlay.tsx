import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  Crop,
  FileCheck2,
  FlipHorizontal2,
  FolderOpen,
  IdCard,
  Maximize2,
  RefreshCw,
  RotateCw,
  ScanLine,
  SlidersHorizontal,
  Truck,
  X,
  Zap,
  ZapOff,
} from 'lucide-react';

export type ScanDocType =
  | 'RC'
  | 'DL'
  | 'INSURANCE'
  | 'PERMIT'
  | 'PUC'
  | 'CHASSIS_RUB'
  | 'DRIVER_PHOTO'
  | 'TRUCK_PHOTO'
  | 'POD'
  | 'LOADING_CHALLAN'
  | 'EWAY_BILL'
  | 'WORKSHOP_LICENSE'
  | 'GST'
  | 'PAN'
  | 'REPAIR_BEFORE_PHOTO'
  | 'REPAIR_PROGRESS_PHOTO'
  | 'REPAIR_INVOICE'
  | 'REPAIR_RECEIPT';

export type ScanEnhancement = 'ORIGINAL' | 'DOCUMENT_CRISP' | 'GRAYSCALE_HIGH';
export type GuideFrameMode = 'ID_CARD' | 'FULL_SHEET';

export interface ScannedDocumentResult {
  docType: ScanDocType;
  fileName: string;
  mimeType: 'image/jpeg';
  previewDataUrl: string;
  sizeLabel: string;
  width: number;
  height: number;
  enhancement: ScanEnhancement;
}

interface DocumentScanOverlayProps {
  open: boolean;
  docType: ScanDocType;
  allowSwitchDocType?: boolean;
  subjectLabel?: string;
  onClose: () => void;
  onCaptured: (result: ScannedDocumentResult) => void;
}

const DOC_SCAN_META: Record<
  ScanDocType,
  {
    label: string;
    shortLabel: string;
    guideTitle: string;
    guideHint: string;
    defaultFrame: GuideFrameMode;
    defaultFacing: 'environment' | 'user';
    defaultEnhancement: ScanEnhancement;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  RC: {
    label: 'Vehicle Registration Certificate (RC)',
    shortLabel: 'Vehicle RC',
    guideTitle: 'Vehicle RC Frame',
    guideHint: 'Align RC card or paper inside the corner guides. Ensure Reg No. & Chassis No. are sharp.',
    defaultFrame: 'ID_CARD',
    defaultFacing: 'environment',
    defaultEnhancement: 'DOCUMENT_CRISP',
    icon: Truck,
  },
  DL: {
    label: 'Driver Driving Licence (DL)',
    shortLabel: 'Driver Licence (DL)',
    guideTitle: 'Driving Licence Frame',
    guideHint: 'Fit the Sarathi DL card within the frame. Keep DL No., Holder Name & Valid Until readable.',
    defaultFrame: 'ID_CARD',
    defaultFacing: 'environment',
    defaultEnhancement: 'DOCUMENT_CRISP',
    icon: IdCard,
  },
  INSURANCE: {
    label: 'Commercial Motor Insurance',
    shortLabel: 'Insurance',
    guideTitle: 'Insurance Policy Frame',
    guideHint: 'Center the policy schedule page showing policy number and expiry date.',
    defaultFrame: 'FULL_SHEET',
    defaultFacing: 'environment',
    defaultEnhancement: 'DOCUMENT_CRISP',
    icon: ScanLine,
  },
  PERMIT: {
    label: 'National Permit (Form 47)',
    shortLabel: 'Permit',
    guideTitle: 'Permit Document Frame',
    guideHint: 'Align the permit certificate evenly under steady lighting.',
    defaultFrame: 'FULL_SHEET',
    defaultFacing: 'environment',
    defaultEnhancement: 'DOCUMENT_CRISP',
    icon: ScanLine,
  },
  PUC: {
    label: 'Emission PUC Certificate',
    shortLabel: 'PUC',
    guideTitle: 'PUC Certificate Frame',
    guideHint: 'Align the PUC slip inside the guides with test date and validity clear.',
    defaultFrame: 'FULL_SHEET',
    defaultFacing: 'environment',
    defaultEnhancement: 'DOCUMENT_CRISP',
    icon: ScanLine,
  },
  CHASSIS_RUB: {
    label: 'Chassis Pencil-Rub Impression',
    shortLabel: 'Chassis Rub',
    guideTitle: 'Chassis Impression Frame',
    guideHint: 'Capture all 17 stamped characters straight-on without glare.',
    defaultFrame: 'ID_CARD',
    defaultFacing: 'environment',
    defaultEnhancement: 'GRAYSCALE_HIGH',
    icon: ScanLine,
  },
  DRIVER_PHOTO: {
    label: 'Driver Live Portrait',
    shortLabel: 'Driver Photo',
    guideTitle: 'Driver Portrait Frame',
    guideHint: 'Center the driver face clearly with even front lighting.',
    defaultFrame: 'FULL_SHEET',
    defaultFacing: 'user',
    defaultEnhancement: 'ORIGINAL',
    icon: IdCard,
  },
  TRUCK_PHOTO: {
    label: 'Truck Number Plate & Body',
    shortLabel: 'Truck Photo',
    guideTitle: 'Truck Front / Side Frame',
    guideHint: 'Frame the truck cab and front registration plate clearly.',
    defaultFrame: 'FULL_SHEET',
    defaultFacing: 'environment',
    defaultEnhancement: 'ORIGINAL',
    icon: Truck,
  },
  POD: {
    label: 'Signed Proof of Delivery (POD)',
    shortLabel: 'Signed POD',
    guideTitle: 'Signed POD Slip Frame',
    guideHint: 'Align the consignee-signed gate receipt or LR copy clearly inside the guides with stamp & signature sharp.',
    defaultFrame: 'FULL_SHEET',
    defaultFacing: 'environment',
    defaultEnhancement: 'DOCUMENT_CRISP',
    icon: FileCheck2,
  },
  LOADING_CHALLAN: {
    label: 'Factory Loading Challan / Gate Pass',
    shortLabel: 'Loading Challan',
    guideTitle: 'Factory Loading Challan Frame',
    guideHint: 'Align the factory gate challan / weight slip / LR showing vehicle reg, tonnage, and factory stamp clearly.',
    defaultFrame: 'FULL_SHEET',
    defaultFacing: 'environment',
    defaultEnhancement: 'DOCUMENT_CRISP',
    icon: FileCheck2,
  },
  EWAY_BILL: {
    label: 'GST E-Way Bill (Form EWB-01)',
    shortLabel: 'E-Way Bill',
    guideTitle: 'E-Way Bill Frame',
    guideHint: 'Center the 12-digit EWB barcode & validity date cleanly inside the guides.',
    defaultFrame: 'FULL_SHEET',
    defaultFacing: 'environment',
    defaultEnhancement: 'DOCUMENT_CRISP',
    icon: ScanLine,
  },
  WORKSHOP_LICENSE: {
    label: 'Workshop Trade Licence / Garage KYC',
    shortLabel: 'Workshop Licence',
    guideTitle: 'Workshop Licence Frame',
    guideHint: 'Align municipal trade licence, GSTIN, or Udhyam certificate cleanly inside the frame.',
    defaultFrame: 'FULL_SHEET',
    defaultFacing: 'environment',
    defaultEnhancement: 'DOCUMENT_CRISP',
    icon: FileCheck2,
  },
  GST: {
    label: 'GST Registration Certificate (REG-06)',
    shortLabel: 'GST Certificate',
    guideTitle: 'GST Certificate Frame',
    guideHint: 'Align the GST registration certificate showing 15-digit GSTIN and trade name clearly.',
    defaultFrame: 'FULL_SHEET',
    defaultFacing: 'environment',
    defaultEnhancement: 'DOCUMENT_CRISP',
    icon: FileCheck2,
  },
  PAN: {
    label: 'Business / Proprietor PAN Card',
    shortLabel: 'PAN Card',
    guideTitle: 'PAN Card Frame',
    guideHint: 'Center the PAN card inside the corner guides with 10-character PAN and name crisp.',
    defaultFrame: 'ID_CARD',
    defaultFacing: 'environment',
    defaultEnhancement: 'DOCUMENT_CRISP',
    icon: IdCard,
  },
  REPAIR_BEFORE_PHOTO: {
    label: 'Pre-Repair Breakdown Inspection Photo',
    shortLabel: 'Before Photo',
    guideTitle: 'Breakdown Damage Frame',
    guideHint: 'Capture damaged axle, tyre, engine bay, or warning light clearly with truck reg visible.',
    defaultFrame: 'FULL_SHEET',
    defaultFacing: 'environment',
    defaultEnhancement: 'ORIGINAL',
    icon: Camera,
  },
  REPAIR_PROGRESS_PHOTO: {
    label: 'Repair Progress & Installed Part Photo',
    shortLabel: 'Repair Progress',
    guideTitle: 'Workshop Bay Progress Frame',
    guideHint: 'Capture replaced spare parts, serial markings, or wheel-bay work clearly.',
    defaultFrame: 'FULL_SHEET',
    defaultFacing: 'environment',
    defaultEnhancement: 'ORIGINAL',
    icon: Camera,
  },
  REPAIR_INVOICE: {
    label: 'Workshop Tax Invoice Scan',
    shortLabel: 'Repair Invoice',
    guideTitle: 'GST Repair Invoice Frame',
    guideHint: 'Align itemized repair bill showing GSTIN, HSN/SKU lines, and workshop stamp.',
    defaultFrame: 'FULL_SHEET',
    defaultFacing: 'environment',
    defaultEnhancement: 'DOCUMENT_CRISP',
    icon: FileCheck2,
  },
  REPAIR_RECEIPT: {
    label: 'Repair Settlement Receipt',
    shortLabel: 'Repair Receipt',
    guideTitle: 'Payment Receipt Frame',
    guideHint: 'Center UPI/UTR confirmation or signed workshop payment voucher.',
    defaultFrame: 'FULL_SHEET',
    defaultFacing: 'environment',
    defaultEnhancement: 'DOCUMENT_CRISP',
    icon: FileCheck2,
  },
};

function formatBytesShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getCameraErrorText(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Camera permission was blocked by your browser. Allow camera access or use Device Camera / Upload below.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No live camera was detected on this device. You can capture or select an image using Device Camera / Upload below.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Camera is currently in use by another application. Close the other app and retry, or upload a photo below.';
  }
  if (!window.isSecureContext) {
    return 'Live camera requires a secure HTTPS context. Use Device Camera / Upload below.';
  }
  return 'Unable to start live camera feed. Retry camera access or select a photo below.';
}

function readBlobAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read selected image.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Unable to decode captured image.'));
    img.src = src;
  });
}

async function processScannedCanvas(options: {
  sourceDataUrl: string;
  cropBoxNorm?: { x: number; y: number; w: number; h: number } | null;
  useCrop: boolean;
  rotationDeg: number;
  enhancement: ScanEnhancement;
}): Promise<{
  previewDataUrl: string;
  width: number;
  height: number;
  sizeLabel: string;
}> {
  const img = await loadImageElement(options.sourceDataUrl);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  const crop = options.useCrop && options.cropBoxNorm ? options.cropBoxNorm : { x: 0, y: 0, w: 1, h: 1 };
  const sx = Math.max(0, Math.round(crop.x * srcW));
  const sy = Math.max(0, Math.round(crop.y * srcH));
  const sw = Math.max(16, Math.min(srcW - sx, Math.round(crop.w * srcW)));
  const sh = Math.max(16, Math.min(srcH - sy, Math.round(crop.h * srcH)));

  const normalizedRot = ((options.rotationDeg % 360) + 360) % 360;
  const swapAxes = normalizedRot === 90 || normalizedRot === 270;
  const rotW = swapAxes ? sh : sw;
  const rotH = swapAxes ? sw : sh;

  const maxDim = 1400;
  const scale = Math.min(1, maxDim / Math.max(rotW, rotH));
  const outW = Math.max(1, Math.round(rotW * scale));
  const outH = Math.max(1, Math.round(rotH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      previewDataUrl: options.sourceDataUrl,
      width: srcW,
      height: srcH,
      sizeLabel: formatBytesShort(Math.round((options.sourceDataUrl.length * 3) / 4)),
    };
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);

  ctx.save();
  if (options.enhancement === 'DOCUMENT_CRISP') {
    ctx.filter = 'contrast(1.18) brightness(1.04) saturate(1.05)';
  } else if (options.enhancement === 'GRAYSCALE_HIGH') {
    ctx.filter = 'grayscale(1) contrast(1.42) brightness(1.06)';
  } else {
    ctx.filter = 'none';
  }

  ctx.translate(outW / 2, outH / 2);
  ctx.rotate((normalizedRot * Math.PI) / 180);

  const drawW = swapAxes ? outH : outW;
  const drawH = swapAxes ? outW : outH;
  ctx.drawImage(img, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  const outUrl = canvas.toDataURL('image/jpeg', 0.86);
  const approxBytes = Math.round((outUrl.length * 3) / 4);
  return {
    previewDataUrl: outUrl,
    width: outW,
    height: outH,
    sizeLabel: formatBytesShort(approxBytes),
  };
}

export function DocumentScanOverlay({
  open,
  docType: initialDocType,
  allowSwitchDocType = false,
  subjectLabel,
  onClose,
  onCaptured,
}: DocumentScanOverlayProps) {
  const [activeDocType, setActiveDocType] = useState<ScanDocType>(initialDocType);
  const meta = DOC_SCAN_META[activeDocType] ?? DOC_SCAN_META.RC;

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>(meta.defaultFacing);
  const [frameMode, setFrameMode] = useState<GuideFrameMode>(meta.defaultFrame);
  const [enhancement, setEnhancement] = useState<ScanEnhancement>(meta.defaultEnhancement);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [cameraState, setCameraState] = useState<'STARTING' | 'LIVE' | 'ERROR'>('STARTING');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  // Captured review state
  const [rawCaptureUrl, setRawCaptureUrl] = useState<string | null>(null);
  const [rawCropNorm, setRawCropNorm] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null
  );
  const [useCropToGuide, setUseCropToGuide] = useState(true);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [processedPreview, setProcessedPreview] = useState<{
    previewDataUrl: string;
    width: number;
    height: number;
    sizeLabel: string;
  } | null>(null);
  const [processingFrame, setProcessingFrame] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const guideRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore cleanup failure
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  // Reset state whenever opened or initialDocType changes
  useEffect(() => {
    if (!open) {
      stopStream();
      setRawCaptureUrl(null);
      setProcessedPreview(null);
      setRawCropNorm(null);
      setRotationDeg(0);
      return;
    }
    const nextMeta = DOC_SCAN_META[initialDocType] ?? DOC_SCAN_META.RC;
    setActiveDocType(initialDocType);
    setFacingMode(nextMeta.defaultFacing);
    setFrameMode(nextMeta.defaultFrame);
    setEnhancement(nextMeta.defaultEnhancement);
    setRawCaptureUrl(null);
    setProcessedPreview(null);
    setRawCropNorm(null);
    setRotationDeg(0);
    setUseCropToGuide(true);
  }, [open, initialDocType, stopStream]);

  // Update guide presets when user switches RC <-> DL inside overlay
  const handleSelectDocType = (next: ScanDocType) => {
    const nextMeta = DOC_SCAN_META[next];
    setActiveDocType(next);
    setFrameMode(nextMeta.defaultFrame);
    setEnhancement(nextMeta.defaultEnhancement);
    setFacingMode(nextMeta.defaultFacing);
  };

  // Start / manage live WebRTC camera stream when in viewfinder mode
  useEffect(() => {
    if (!open || rawCaptureUrl) {
      stopStream();
      return;
    }

    let cancelled = false;
    setCameraState('STARTING');
    setCameraError(null);

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) {
          setCameraState('ERROR');
          setCameraError(
            'Live browser camera API is unavailable here. Use Device Camera / Upload below to capture your RC or DL.'
          );
        }
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            audio: false,
          });
        } catch {
          // Fallback to generic video constraint if ideal facingMode fails on desktop webcam
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          await videoEl.play().catch(() => undefined);
        }

        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          setTorchSupported(Boolean(caps?.torch));
        }
        setCameraState('LIVE');
      } catch (err) {
        if (!cancelled) {
          setCameraState('ERROR');
          setCameraError(getCameraErrorText(err));
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [open, rawCaptureUrl, facingMode, retryNonce, stopStream]);

  // Escape key handler
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        stopStream();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, stopStream]);

  // Re-render processed preview whenever crop/rotation/enhancement changes
  useEffect(() => {
    if (!rawCaptureUrl) {
      setProcessedPreview(null);
      return;
    }
    let cancelled = false;
    setProcessingFrame(true);
    void processScannedCanvas({
      sourceDataUrl: rawCaptureUrl,
      cropBoxNorm: rawCropNorm,
      useCrop: useCropToGuide && Boolean(rawCropNorm),
      rotationDeg,
      enhancement,
    })
      .then((res) => {
        if (!cancelled) setProcessedPreview(res);
      })
      .catch(() => {
        if (!cancelled) {
          setProcessedPreview({
            previewDataUrl: rawCaptureUrl,
            width: 0,
            height: 0,
            sizeLabel: 'Ready',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setProcessingFrame(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rawCaptureUrl, rawCropNorm, useCropToGuide, rotationDeg, enhancement]);

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleCaptureFrame = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = vw;
    fullCanvas.height = vh;
    const ctx = fullCanvas.getContext('2d');
    if (!ctx) return;

    if (facingMode === 'user') {
      ctx.translate(vw, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, vw, vh);
    const dataUrl = fullCanvas.toDataURL('image/jpeg', 0.92);

    // Compute normalized crop rect matching the guide box within the object-cover video
    let cropNorm: { x: number; y: number; w: number; h: number } | null = null;
    const vpEl = viewportRef.current;
    const gdEl = guideRef.current;
    if (vpEl && gdEl) {
      const vpRect = vpEl.getBoundingClientRect();
      const gdRect = gdEl.getBoundingClientRect();
      if (vpRect.width > 0 && vpRect.height > 0 && gdRect.width > 0 && gdRect.height > 0) {
        const videoRatio = vw / vh;
        const containerRatio = vpRect.width / vpRect.height;
        let drawnW = vpRect.width;
        let drawnH = vpRect.height;
        let offsetX = 0;
        let offsetY = 0;
        if (videoRatio > containerRatio) {
          drawnH = vpRect.height;
          drawnW = drawnH * videoRatio;
          offsetX = (vpRect.width - drawnW) / 2;
        } else {
          drawnW = vpRect.width;
          drawnH = drawnW / videoRatio;
          offsetY = (vpRect.height - drawnH) / 2;
        }
        const relLeft = (gdRect.left - vpRect.left - offsetX) / drawnW;
        const relTop = (gdRect.top - vpRect.top - offsetY) / drawnH;
        const relW = gdRect.width / drawnW;
        const relH = gdRect.height / drawnH;
        cropNorm = {
          x: Math.max(0, Math.min(0.9, relLeft)),
          y: Math.max(0, Math.min(0.9, relTop)),
          w: Math.max(0.1, Math.min(1, relW)),
          h: Math.max(0.1, Math.min(1, relH)),
        };
      }
    }

    stopStream();
    setRawCropNorm(cropNorm);
    setUseCropToGuide(Boolean(cropNorm));
    setRotationDeg(0);
    setRawCaptureUrl(dataUrl);
  };

  const handleFallbackFilePick = async (file: File | undefined) => {
    if (!file) return;
    try {
      const dataUrl = await readBlobAsDataUrl(file);
      stopStream();
      setRawCropNorm(null);
      setUseCropToGuide(false);
      setRotationDeg(0);
      setRawCaptureUrl(dataUrl);
    } catch {
      setCameraError('Could not read the selected image file. Please try another photo.');
    }
  };

  const handleRetake = () => {
    setRawCaptureUrl(null);
    setProcessedPreview(null);
    setRawCropNorm(null);
    setRotationDeg(0);
    setRetryNonce((n) => n + 1);
  };

  const handleConfirmUseScan = () => {
    if (!processedPreview) return;
    const prefix = activeDocType.toLowerCase().replace(/_/g, '-');
    onCaptured({
      docType: activeDocType,
      fileName: `${prefix}-scan-${Date.now()}.jpg`,
      mimeType: 'image/jpeg',
      previewDataUrl: processedPreview.previewDataUrl,
      sizeLabel: processedPreview.sizeLabel,
      width: processedPreview.width,
      height: processedPreview.height,
      enhancement,
    });
    stopStream();
    onClose();
  };

  const DocIcon = useMemo(() => meta.icon, [meta.icon]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] bg-[#07111f] text-white flex flex-col select-none"
      role="dialog"
      aria-modal="true"
      aria-label={`Document Scan: ${meta.label}`}
    >
      {/* Hidden native camera / gallery fallback input */}
      <input
        ref={fallbackInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/*"
        capture={facingMode}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          void handleFallbackFilePick(f);
          e.target.value = '';
        }}
      />

      {/* Top Overlay Header */}
      <header className="px-4 sm:px-6 py-3 bg-[#0a182c] border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#142a4a] border border-white/15 flex items-center justify-center shrink-0">
            <DocIcon className="w-4 h-4 text-[#a7dec0]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#a7dec0]">
                Document Scan
              </span>
              {subjectLabel && (
                <span className="text-[11px] text-white/70 font-mono truncate hidden sm:inline">
                  · {subjectLabel}
                </span>
              )}
            </div>
            <h2 className="font-display text-sm sm:text-base font-bold text-white truncate">
              {meta.label}
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {allowSwitchDocType && !rawCaptureUrl && (
            <div className="hidden md:flex items-center gap-1 p-1 rounded-lg bg-white/10">
              {(['RC', 'DL'] as const).map((dt) => (
                <button
                  key={dt}
                  type="button"
                  onClick={() => handleSelectDocType(dt)}
                  className={`px-3 py-1.5 rounded text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                    activeDocType === dt
                      ? 'bg-white text-[#001633]'
                      : 'text-white/80 hover:text-white'
                  }`}
                >
                  {dt === 'RC' ? 'Vehicle RC' : 'Driver Licence (DL)'}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              stopStream();
              onClose();
            }}
            aria-label="Close Document Scan"
            className="h-10 w-10 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Mobile Doc Switcher Strip (when allowSwitchDocType) */}
      {allowSwitchDocType && !rawCaptureUrl && (
        <div className="md:hidden px-4 py-2 bg-[#0a182c] border-b border-white/10 flex items-center gap-2">
          {(['RC', 'DL'] as const).map((dt) => (
            <button
              key={dt}
              type="button"
              onClick={() => handleSelectDocType(dt)}
              className={`flex-1 h-9 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                activeDocType === dt
                  ? 'bg-white text-[#001633]'
                  : 'bg-white/10 text-white/80'
              }`}
            >
              {dt === 'RC' ? 'Scan Vehicle RC' : 'Scan Driver DL'}
            </button>
          ))}
        </div>
      )}

      {/* Main Viewport / Capture Review */}
      <div className="flex-1 min-h-0 relative flex flex-col">
        {!rawCaptureUrl ? (
          <>
            {/* Live Camera Viewfinder */}
            <div
              ref={viewportRef}
              className="relative flex-1 min-h-0 overflow-hidden bg-[#050c17] flex items-center justify-center"
            >
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover ${
                  facingMode === 'user' ? 'scale-x-[-1]' : ''
                } ${cameraState === 'LIVE' ? 'opacity-100' : 'opacity-0'}`}
              />

              {/* Starting Spinner */}
              {cameraState === 'STARTING' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
                  <RefreshCw className="w-7 h-7 text-[#a7dec0] animate-spin" />
                  <div className="text-sm font-semibold text-white">
                    Starting camera for {meta.shortLabel}...
                  </div>
                  <p className="text-xs text-white/70 max-w-xs">
                    Approve browser camera access if prompted, or choose a photo directly below.
                  </p>
                </div>
              )}

              {/* Camera Error / Permission Fallback */}
              {cameraState === 'ERROR' && (
                <div className="absolute inset-0 flex items-center justify-center p-5 bg-[#07111f]">
                  <div className="max-w-md w-full rounded-xl bg-[#0e1f38] border border-white/15 p-6 text-center space-y-4">
                    <div className="w-12 h-12 rounded-full bg-[#fff3e6]/15 border border-[#ffb77d]/40 flex items-center justify-center mx-auto">
                      <AlertTriangle className="w-6 h-6 text-[#ffb77d]" />
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="font-display text-base font-bold text-white">
                        Camera Access Unavailable
                      </h3>
                      <p className="text-xs text-white/80 leading-relaxed">{cameraError}</p>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setRetryNonce((n) => n + 1)}
                        className="flex-1 h-11 px-4 rounded-lg border border-white/25 bg-white/10 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Retry Camera</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => fallbackInputRef.current?.click()}
                        className="flex-1 h-11 px-4 rounded-lg bg-[#218653] hover:bg-[#1a6e43] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <FolderOpen className="w-4 h-4" />
                        <span>Device Camera / Upload</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Document Alignment Frame Overlay (visible when live) */}
              {cameraState === 'LIVE' && (
                <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center p-5 sm:p-10">
                  <div
                    ref={guideRef}
                    className={`relative w-full transition-all duration-200 shadow-[0_0_0_9999px_rgba(4,10,20,0.58)] rounded-xl border border-white/30 ${
                      frameMode === 'ID_CARD'
                        ? 'max-w-[520px] aspect-[1.586/1]'
                        : 'max-w-[460px] aspect-[4/3] sm:aspect-[1.414/1]'
                    }`}
                  >
                    {/* Crisp Corner Brackets */}
                    <span className="absolute -top-0.5 -left-0.5 w-7 h-7 border-t-[3px] border-l-[3px] border-[#a7dec0] rounded-tl-lg" />
                    <span className="absolute -top-0.5 -right-0.5 w-7 h-7 border-t-[3px] border-r-[3px] border-[#a7dec0] rounded-tr-lg" />
                    <span className="absolute -bottom-0.5 -left-0.5 w-7 h-7 border-b-[3px] border-l-[3px] border-[#a7dec0] rounded-bl-lg" />
                    <span className="absolute -bottom-0.5 -right-0.5 w-7 h-7 border-b-[3px] border-r-[3px] border-[#a7dec0] rounded-br-lg" />

                    {/* Top Alignment Label */}
                    <div className="absolute top-3 inset-x-3 flex items-center justify-between gap-2 text-[11px] font-semibold text-white/95">
                      <span className="px-2 py-0.5 rounded bg-black/60 backdrop-blur-sm">
                        {meta.guideTitle}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-black/60 backdrop-blur-sm font-mono tabular-nums">
                        {frameMode === 'ID_CARD' ? 'ID-1 Card' : 'Full Page'}
                      </span>
                    </div>

                    {/* Subtle center crosshair */}
                    <div
                      className="absolute inset-x-6 top-1/2 border-t border-dashed border-white/20"
                      aria-hidden="true"
                    />
                  </div>

                  {/* Measured Contrast Caption */}
                  <div className="mt-4 max-w-md px-3.5 py-2 rounded-lg bg-black/75 border border-white/15 text-center text-xs text-white/95">
                    {meta.guideHint}
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Camera Controls */}
            <footer className="px-4 sm:px-6 py-4 bg-[#0a182c] border-t border-white/10 shrink-0">
              <div className="max-w-2xl mx-auto flex flex-col gap-3">
                {/* Frame / Torch / Flip Quick Bar */}
                <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setFrameMode((m) => (m === 'ID_CARD' ? 'FULL_SHEET' : 'ID_CARD'))
                    }
                    className="h-9 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Maximize2 className="w-3.5 h-3.5 text-[#a7dec0]" />
                    <span>
                      Frame: {frameMode === 'ID_CARD' ? 'Smart Card (RC/DL)' : 'Full Sheet'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFacingMode((f) => (f === 'environment' ? 'user' : 'environment'))}
                    className="h-9 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <FlipHorizontal2 className="w-3.5 h-3.5 text-[#a7dec0]" />
                    <span>{facingMode === 'environment' ? 'Rear Camera' : 'Front Camera'}</span>
                  </button>

                  {torchSupported && (
                    <button
                      type="button"
                      onClick={() => void handleToggleTorch()}
                      className={`h-9 px-3 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                        torchOn
                          ? 'bg-[#ffb77d] text-[#001633] font-semibold'
                          : 'bg-white/10 hover:bg-white/15 text-white'
                      }`}
                    >
                      {torchOn ? <Zap className="w-3.5 h-3.5" /> : <ZapOff className="w-3.5 h-3.5" />}
                      <span>{torchOn ? 'Flash On' : 'Flash'}</span>
                    </button>
                  )}
                </div>

                {/* Shutter & Fallback Row */}
                <div className="flex items-center justify-between gap-4">
                  <button
                    type="button"
                    onClick={() => fallbackInputRef.current?.click()}
                    className="h-11 px-3.5 rounded-lg border border-white/20 bg-white/5 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <FolderOpen className="w-4 h-4 text-[#a7dec0]" />
                    <span>Upload / Native Cam</span>
                  </button>

                  <button
                    type="button"
                    disabled={cameraState !== 'LIVE'}
                    onClick={handleCaptureFrame}
                    aria-label={`Capture ${meta.shortLabel}`}
                    className="w-16 h-16 rounded-full border-4 border-white bg-white/15 hover:bg-white/25 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer transition-transform active:scale-95 shrink-0"
                  >
                    <span className="w-12 h-12 rounded-full bg-white flex items-center justify-center text-[#001633]">
                      <Camera className="w-6 h-6" />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      stopStream();
                      onClose();
                    }}
                    className="h-11 px-4 rounded-lg border border-white/20 bg-white/5 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </footer>
          </>
        ) : (
          /* Post-Capture Review, Rotate & Enhance */
          <>
            <div className="flex-1 min-h-0 overflow-auto bg-[#050c17] flex items-center justify-center p-4 sm:p-6">
              {processedPreview ? (
                <div className="max-w-2xl w-full flex flex-col items-center gap-3">
                  <div className="relative rounded-xl overflow-hidden border border-white/20 bg-black shadow-2xl max-h-[58vh] flex items-center justify-center">
                    <img
                      src={processedPreview.previewDataUrl}
                      alt={`Scanned ${meta.label}`}
                      className="max-h-[58vh] w-auto object-contain"
                    />
                    {processingFrame && (
                      <div className="absolute inset-0 bg-black/50 flex items-center justify-center text-xs font-semibold">
                        Applying scan filter...
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-white/80 font-mono tabular-nums">
                    <span>{meta.shortLabel}</span>
                    {processedPreview.width > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {processedPreview.width} × {processedPreview.height} px
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="text-[#a7dec0] font-semibold">{processedPreview.sizeLabel}</span>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-sm text-white/80">
                  <RefreshCw className="w-5 h-5 animate-spin text-[#a7dec0]" />
                  <span>Preparing scan preview...</span>
                </div>
              )}
            </div>

            <footer className="px-4 sm:px-6 py-4 bg-[#0a182c] border-t border-white/10 shrink-0">
              <div className="max-w-2xl mx-auto space-y-3">
                {/* Enhancement & Rotate Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-[11px] text-white/70 mr-1">
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Scan Mode:</span>
                    </span>
                    {(
                      [
                        { id: 'DOCUMENT_CRISP', label: 'Crisp Doc' },
                        { id: 'GRAYSCALE_HIGH', label: 'B&W Scan' },
                        { id: 'ORIGINAL', label: 'Original' },
                      ] as const
                    ).map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setEnhancement(mode.id)}
                        className={`h-9 px-3 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                          enhancement === mode.id
                            ? 'bg-white text-[#001633]'
                            : 'bg-white/10 text-white/85 hover:bg-white/15'
                        }`}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {rawCropNorm && (
                      <button
                        type="button"
                        onClick={() => setUseCropToGuide((c) => !c)}
                        className={`h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                          useCropToGuide
                            ? 'bg-[#218653] text-white'
                            : 'bg-white/10 text-white/85 hover:bg-white/15'
                        }`}
                      >
                        <Crop className="w-3.5 h-3.5" />
                        <span>{useCropToGuide ? 'Framed Crop' : 'Full View'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setRotationDeg((r) => (r + 90) % 360)}
                      className="h-9 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <RotateCw className="w-3.5 h-3.5 text-[#a7dec0]" />
                      <span>Rotate 90°</span>
                    </button>
                  </div>
                </div>

                {/* Confirm / Retake Row */}
                <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-2 border-t border-white/10">
                  <button
                    type="button"
                    onClick={handleRetake}
                    className="w-full sm:w-auto h-11 px-4 rounded-lg border border-white/25 bg-white/5 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retake Scan</span>
                  </button>
                  <button
                    type="button"
                    disabled={!processedPreview || processingFrame}
                    onClick={handleConfirmUseScan}
                    className="w-full sm:w-auto h-11 px-5 rounded-lg bg-[#218653] hover:bg-[#196b41] disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>Use Scanned {meta.shortLabel}</span>
                  </button>
                </div>
              </div>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
