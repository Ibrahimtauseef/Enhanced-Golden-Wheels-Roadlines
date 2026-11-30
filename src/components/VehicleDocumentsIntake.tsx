import React, { useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  FileCheck2,
  FileText,
  Image as ImageIcon,
  ScanLine,
  ShieldCheck,
  Trash2,
  Truck,
  Upload,
  UserCheck,
} from 'lucide-react';
import { DocumentScanOverlay, type ScannedDocumentResult } from './DocumentScanOverlay';
import { useToast } from './ToastContext';

export type IntakeDocType = 'RC' | 'INSURANCE' | 'DL' | 'DRIVER_PHOTO' | 'TRUCK_PHOTO';

export interface StagedVehicleDocument {
  type: IntakeDocType;
  title: string;
  fileName: string;
  mimeType: string;
  previewDataUrl: string;
  sizeLabel: string;
  expiresAt?: string;
}

const ALLOWED_DOC_MIMES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
const ALLOWED_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_RAW_PDF_BYTES = 5 * 1024 * 1024;
const MAX_RAW_IMAGE_BYTES = 18 * 1024 * 1024;

function formatBytesShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Unable to read selected file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

function downscaleImageIfNeeded(dataUrl: string, mimeType: string, rawBytes: number): Promise<{
  mimeType: string;
  previewDataUrl: string;
}> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1400;
      const needsResize = img.width > maxDim || img.height > maxDim || rawBytes > 450 * 1024;
      if (!needsResize) {
        resolve({ mimeType, previewDataUrl: dataUrl });
        return;
      }
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const targetW = Math.max(1, Math.round(img.width * scale));
      const targetH = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ mimeType, previewDataUrl: dataUrl });
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const outUrl = canvas.toDataURL('image/jpeg', 0.82);
      resolve({ mimeType: 'image/jpeg', previewDataUrl: outUrl });
    };
    img.onerror = () => reject(new Error('Invalid image file selected.'));
    img.src = dataUrl;
  });
}

export async function processComplianceFile(
  file: File,
  options: { imageOnly?: boolean } = {}
): Promise<{ fileName: string; mimeType: string; previewDataUrl: string; sizeLabel: string }> {
  const mime = (file.type || '').toLowerCase();
  const allowed = options.imageOnly ? ALLOWED_IMAGE_MIMES : ALLOWED_DOC_MIMES;
  if (!allowed.includes(mime)) {
    throw new Error(
      options.imageOnly
        ? 'Please select or capture a PNG, JPEG, or WebP photo.'
        : 'Only PDF, PNG, JPEG, or WebP files are accepted.'
    );
  }
  if (mime === 'application/pdf') {
    if (file.size > MAX_RAW_PDF_BYTES) {
      throw new Error('PDF exceeds the 5 MB limit.');
    }
    const previewDataUrl = await readAsDataUrl(file);
    return {
      fileName: file.name,
      mimeType: mime,
      previewDataUrl,
      sizeLabel: formatBytesShort(file.size),
    };
  }

  if (file.size > MAX_RAW_IMAGE_BYTES) {
    throw new Error('Photo exceeds 18 MB raw limit.');
  }
  const rawUrl = await readAsDataUrl(file);
  const compressed = await downscaleImageIfNeeded(rawUrl, mime, file.size);
  if (compressed.previewDataUrl.length > 6_800_000) {
    throw new Error('Processed photo still exceeds 5 MB upload limit.');
  }
  const approxBytes = Math.round((compressed.previewDataUrl.length * 3) / 4);
  return {
    fileName: file.name || `photo-${Date.now()}.jpg`,
    mimeType: compressed.mimeType,
    previewDataUrl: compressed.previewDataUrl,
    sizeLabel: formatBytesShort(approxBytes),
  };
}

interface SlotConfig {
  type: IntakeDocType;
  label: string;
  helper: string;
  defaultTitle: string;
  imageOnly: boolean;
  cameraCapture: 'environment' | 'user';
  cameraLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

const INTAKE_SLOTS: SlotConfig[] = [
  {
    type: 'RC',
    label: 'Vehicle RC Upload',
    helper: 'Registration Certificate (PDF or camera scan)',
    defaultTitle: 'Vahan Registration Certificate (RC)',
    imageOnly: false,
    cameraCapture: 'environment',
    cameraLabel: 'Document Scan',
    icon: FileCheck2,
  },
  {
    type: 'INSURANCE',
    label: 'Insurance Upload',
    helper: 'Active Commercial Motor Policy (PDF or scan)',
    defaultTitle: 'Commercial Motor Insurance Policy',
    imageOnly: false,
    cameraCapture: 'environment',
    cameraLabel: 'Document Scan',
    icon: ShieldCheck,
  },
  {
    type: 'DL',
    label: 'Driver Driving Licence (DL)',
    helper: 'Valid HMV / TRANS Licence front & back (PDF or scan)',
    defaultTitle: 'Driver Driving Licence (DL)',
    imageOnly: false,
    cameraCapture: 'environment',
    cameraLabel: 'Document Scan',
    icon: FileText,
  },
  {
    type: 'DRIVER_PHOTO',
    label: 'Driver Photo Intake',
    helper: 'Clear portrait / live selfie of assigned driver',
    defaultTitle: 'Driver Live Photo / Portrait',
    imageOnly: true,
    cameraCapture: 'user',
    cameraLabel: 'Camera Intake',
    icon: UserCheck,
  },
  {
    type: 'TRUCK_PHOTO',
    label: 'Truck Photo Intake',
    helper: 'Front / side photo of truck showing number plate',
    defaultTitle: 'Truck Photo (Number Plate & Body)',
    imageOnly: true,
    cameraCapture: 'environment',
    cameraLabel: 'Camera Intake',
    icon: Truck,
  },
];

export function VehicleDocumentsIntake({
  value,
  onChange,
}: {
  value: Partial<Record<IntakeDocType, StagedVehicleDocument>>;
  onChange: (next: Partial<Record<IntakeDocType, StagedVehicleDocument>>) => void;
}) {
  const { pushToast } = useToast();
  const [processingType, setProcessingType] = useState<IntakeDocType | null>(null);
  const [scanSlot, setScanSlot] = useState<SlotConfig | null>(null);

  const fileInputRefs = useRef<Partial<Record<IntakeDocType, HTMLInputElement | null>>>({});

  const attachedCount = Object.values(value).filter(Boolean).length;

  const handlePickedFile = async (slot: SlotConfig, file: File | undefined) => {
    if (!file) return;
    setProcessingType(slot.type);
    try {
      const processed = await processComplianceFile(file, { imageOnly: slot.imageOnly });
      const existingExpiry = value[slot.type]?.expiresAt;
      onChange({
        ...value,
        [slot.type]: {
          type: slot.type,
          title: slot.defaultTitle,
          fileName: processed.fileName,
          mimeType: processed.mimeType,
          previewDataUrl: processed.previewDataUrl,
          sizeLabel: processed.sizeLabel,
          expiresAt: existingExpiry,
        },
      });
      pushToast(`${slot.label} attached (${processed.sizeLabel}).`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setProcessingType(null);
    }
  };

  const handleExpiryChange = (type: IntakeDocType, nextDate: string) => {
    const existing = value[type];
    if (!existing) return;
    onChange({
      ...value,
      [type]: {
        ...existing,
        expiresAt: nextDate || undefined,
      },
    });
  };

  const handleRemove = (type: IntakeDocType) => {
    const copy = { ...value };
    delete copy[type];
    onChange(copy);
  };

  const handleScanCaptured = (slot: SlotConfig, result: ScannedDocumentResult) => {
    const existingExpiry = value[slot.type]?.expiresAt;
    onChange({
      ...value,
      [slot.type]: {
        type: slot.type,
        title: slot.defaultTitle,
        fileName: result.fileName,
        mimeType: result.mimeType,
        previewDataUrl: result.previewDataUrl,
        sizeLabel: result.sizeLabel,
        expiresAt: existingExpiry,
      },
    });
    pushToast(`${slot.label} scanned via camera (${result.sizeLabel}).`, 'success');
  };

  return (
    <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#001633]">
            RC, Insurance, DL &amp; Live Photo Intake
          </div>
          <div className="text-[11px] text-[#74777f]">
            Upload files or capture photos directly from your mobile camera.
          </div>
        </div>
        <span
          className={`px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums border ${
            attachedCount > 0
              ? 'bg-[#e6f4ec] border-[#a7dec0] text-[#218653]'
              : 'bg-white border-[#c4c6cf] text-[#44474e]'
          }`}
        >
          {attachedCount} / {INTAKE_SLOTS.length} attached
        </span>
      </div>

      <div className="space-y-2.5">
        {INTAKE_SLOTS.map((slot) => {
          const Icon = slot.icon;
          const staged = value[slot.type];
          const isBusy = processingType === slot.type;
          const acceptAttr = slot.imageOnly
            ? 'image/png,image/jpeg,image/webp'
            : 'application/pdf,image/png,image/jpeg,image/webp';

          return (
            <div
              key={slot.type}
              className={`rounded-lg border p-2.5 transition-colors ${
                staged
                  ? 'bg-[#e6f4ec]/40 border-[#a7dec0]'
                  : 'bg-white border-[#e0e3e6]'
              }`}
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex items-start gap-2.5 min-w-0">
                  {staged ? (
                    staged.mimeType.startsWith('image/') ? (
                      <img
                        src={staged.previewDataUrl}
                        alt={slot.label}
                        className="w-11 h-11 rounded object-cover border border-[#a7dec0] shrink-0 bg-white"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded border border-[#a7dec0] bg-white flex items-center justify-center shrink-0">
                        <FileText className="w-5 h-5 text-[#218653]" />
                      </div>
                    )
                  ) : (
                    <div className="w-9 h-9 rounded-lg bg-[#f2f4f7] border border-[#e0e3e6] flex items-center justify-center shrink-0 mt-0.5">
                      <Icon className="w-4 h-4 text-[#3e608b]" />
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-[#001633]">{slot.label}</span>
                      {staged && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#218653]">
                          <CheckCircle2 className="w-3 h-3" />
                          Ready
                        </span>
                      )}
                    </div>
                    {staged ? (
                      <div className="text-[11px] text-[#44474e] font-mono truncate max-w-[210px] sm:max-w-[260px]">
                        {staged.fileName} · {staged.sizeLabel}
                      </div>
                    ) : (
                      <div className="text-[11px] text-[#74777f] leading-snug">{slot.helper}</div>
                    )}
                  </div>
                </div>

                {staged && (
                  <button
                    type="button"
                    onClick={() => handleRemove(slot.type)}
                    aria-label={`Remove ${slot.label}`}
                    className="p-1.5 rounded text-[#74777f] hover:text-[#ba1a1a] hover:bg-[#ffdad6]/40 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Hidden file input */}
              <input
                ref={(el) => {
                  fileInputRefs.current[slot.type] = el;
                }}
                type="file"
                accept={acceptAttr}
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  void handlePickedFile(slot, file);
                  e.target.value = '';
                }}
              />

              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => fileInputRefs.current[slot.type]?.click()}
                  className="flex-1 min-w-[115px] inline-flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[11px] font-semibold text-[#001633] cursor-pointer disabled:opacity-60"
                >
                  {slot.imageOnly ? (
                    <ImageIcon className="w-3.5 h-3.5 text-[#3e608b]" />
                  ) : (
                    <Upload className="w-3.5 h-3.5 text-[#3e608b]" />
                  )}
                  <span>
                    {isBusy
                      ? 'Processing...'
                      : staged
                      ? 'Replace File'
                      : slot.imageOnly
                      ? 'Upload Photo'
                      : 'Upload File'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setScanSlot(slot)}
                  className="flex-1 min-w-[115px] inline-flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                >
                  {slot.imageOnly ? (
                    <Camera className="w-3.5 h-3.5" />
                  ) : (
                    <ScanLine className="w-3.5 h-3.5 text-[#a7dec0]" />
                  )}
                  <span>{staged ? 'Rescan Camera' : slot.cameraLabel}</span>
                </button>
              </div>

              {staged && !slot.imageOnly && (
                <div className="mt-2 pt-2 border-t border-[#e0e3e6] flex items-center justify-between gap-2">
                  <label
                    htmlFor={`expiry-${slot.type}`}
                    className="text-[11px] font-semibold text-[#44474e] whitespace-nowrap"
                  >
                    Expiry Date (Optional):
                  </label>
                  <input
                    id={`expiry-${slot.type}`}
                    type="date"
                    value={staged.expiresAt || ''}
                    onChange={(e) => handleExpiryChange(slot.type, e.target.value)}
                    className="h-8 px-2 rounded border border-[#c4c6cf] bg-white text-[11px] tabular-nums"
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      <DocumentScanOverlay
        open={Boolean(scanSlot)}
        docType={scanSlot?.type ?? 'RC'}
        onClose={() => setScanSlot(null)}
        onCaptured={(result) => {
          if (scanSlot) handleScanCaptured(scanSlot, result);
        }}
      />
    </div>
  );
}
