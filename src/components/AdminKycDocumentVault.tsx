import React, { useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FileCheck2,
  FileText,
  ScanLine,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatDateTimeIN, type DocType, type DocumentRecord, type Driver, type Vehicle } from '../types';
import { DocumentScanOverlay, type ScanDocType } from './DocumentScanOverlay';
import { StatusBadge } from './StatusBadge';
import { useToast } from './ToastContext';

const ALLOWED_MIMES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
const MAX_BYTES = 5 * 1024 * 1024;

export function AdminKycDocumentVault({
  vehicles,
  drivers,
  documents,
  onUploaded,
  onApproveDoc,
  onRejectDoc,
}: {
  vehicles: Vehicle[];
  drivers: Driver[];
  documents: DocumentRecord[];
  onUploaded: () => void;
  onApproveDoc: (id: string) => void;
  onRejectDoc: (id: string) => void;
}) {
  const { pushToast } = useToast();
  const [docType, setDocType] = useState<DocType>('RC');
  const [vehicleId, setVehicleId] = useState<string>(vehicles[0]?.id ?? '');
  const [driverId, setDriverId] = useState<string>(drivers[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [fileName, setFileName] = useState('');
  const [mimeType, setMimeType] = useState('application/pdf');
  const [previewDataUrl, setPreviewDataUrl] = useState<string | undefined>(undefined);
  const [autoApprove, setAutoApprove] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [inspectDoc, setInspectDoc] = useState<DocumentRecord | null>(null);
  const [scanOpen, setScanOpen] = useState(false);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ALLOWED_MIMES.includes(file.type)) {
      pushToast('Only PDF, PNG, JPEG, or WebP compliance files are accepted.', 'error');
      return;
    }
    if (file.size > MAX_BYTES) {
      pushToast('File exceeds 5 MB limit.', 'error');
      return;
    }

    setFileName(file.name);
    setMimeType(file.type);
    if (!title) {
      setTitle(
        docType === 'RC'
          ? `Vahan RC · ${file.name}`
          : docType === 'DL'
          ? `Sarathi DL · ${file.name}`
          : file.name
      );
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPreviewDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fileName) {
      pushToast('Select a Vahan RC or Sarathi DL file (PDF/JPG/PNG) first.', 'error');
      return;
    }
    setUploading(true);
    try {
      await api<DocumentRecord>('/admin/documents/upload', {
        method: 'POST',
        body: JSON.stringify({
          type: docType,
          title:
            title.trim() ||
            (docType === 'RC'
              ? 'Vahan Registration Certificate (RC)'
              : 'Sarathi Driving Licence (DL)'),
          fileName,
          mimeType,
          previewDataUrl,
          vehicleId: docType === 'DL' ? undefined : vehicleId || undefined,
          driverId: docType === 'DL' ? driverId || undefined : undefined,
          autoApprove,
        }),
      });
      pushToast('Document securely vaulted in Admin KYC registry.', 'success');
      setTitle('');
      setFileName('');
      setPreviewDataUrl(undefined);
      onUploaded();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const kycVaultDocs = documents.filter((d) =>
    ['RC', 'DL', 'PERMIT', 'INSURANCE', 'DRIVER_PHOTO', 'TRUCK_PHOTO'].includes(d.type)
  );

  return (
    <section className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
      <div className="px-5 py-3.5 border-b border-[#e0e3e6] bg-[#f7f9fc] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#001633]" />
          <h2 className="font-display text-sm font-bold text-[#001633]">
            Secure Vahan RC & Sarathi DL Document Upload & Audit Vault
          </h2>
        </div>
        <span className="text-[11px] font-semibold text-[#44474e]">
          PDF / PNG / JPG / WebP · Max 5 MB · Audit Logged
        </span>
      </div>

      <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Upload Form */}
        <form onSubmit={handleUpload} className="lg:col-span-5 space-y-3 border border-[#e0e3e6] rounded-lg p-4 bg-[#f7f9fc]">
          <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
            Upload Verified Document
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Document Category
              </label>
              <select
                value={docType}
                onChange={(e) => setDocType(e.target.value as DocType)}
                className="w-full px-2.5 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs font-semibold text-[#001633]"
              >
                <option value="RC">Vahan RC (Vehicle)</option>
                <option value="DL">Sarathi DL (Driver)</option>
                <option value="INSURANCE">Motor Insurance</option>
                <option value="PERMIT">National Permit</option>
                <option value="DRIVER_PHOTO">Driver Photo Intake</option>
                <option value="TRUCK_PHOTO">Truck Photo Intake</option>
              </select>
            </div>

            {docType === 'DL' ? (
              <div>
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Target Driver
                </label>
                <select
                  value={driverId}
                  onChange={(e) => setDriverId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs text-[#001633]"
                >
                  {drivers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.dlNumberMasked})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Target Vehicle
                </label>
                <select
                  value={vehicleId}
                  onChange={(e) => setVehicleId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs text-[#001633]"
                >
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.regNo} · {v.ownerName}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
              Document Title / Reference
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                docType === 'RC'
                  ? 'e.g. Vahan RC Copy · MH12TR8841'
                  : 'e.g. Sarathi DL Extract · Ramesh Yadav'
              }
              className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
              Scan via Camera or Select File (PDF, JPG, PNG, WebP)
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border border-dashed border-[#3e608b] bg-white hover:bg-[#d5e3ff]/20 cursor-pointer text-xs font-semibold text-[#001633] min-w-0">
                <Upload className="w-4 h-4 text-[#3e608b] shrink-0" />
                <span className="truncate">{fileName || 'Choose RC / DL file'}</span>
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={() => setScanOpen(true)}
                className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <ScanLine className="w-4 h-4 text-[#a7dec0] shrink-0" />
                <span>Document Scan</span>
              </button>
            </div>
            {previewDataUrl && mimeType.startsWith('image/') && (
              <div className="mt-2 p-2 rounded-lg bg-white border border-[#a7dec0] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={previewDataUrl}
                    alt={fileName || 'Scanned document'}
                    className="w-12 h-9 rounded object-cover border border-[#e0e3e6] shrink-0"
                  />
                  <span className="text-[11px] font-mono text-[#218653] truncate">
                    {fileName} · Ready
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setFileName('');
                    setPreviewDataUrl(undefined);
                  }}
                  aria-label="Clear selected scan"
                  className="p-1 rounded text-[#74777f] hover:text-[#ba1a1a] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          <label className="flex items-center gap-2 text-xs text-[#191c1e] cursor-pointer">
            <input
              type="checkbox"
              checked={autoApprove}
              onChange={(e) => setAutoApprove(e.target.checked)}
              className="rounded border-[#c4c6cf]"
            />
            <span>Approve immediately & mark registry status Verified</span>
          </label>

          <button
            type="submit"
            disabled={uploading || !fileName}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#001633] hover:bg-[#102b4e] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
          >
            <FileCheck2 className="w-4 h-4" />
            <span>{uploading ? 'Uploading securely...' : 'Upload to KYC Audit Vault'}</span>
          </button>
        </form>

        {/* Uploaded Vahan RC & Sarathi DL Audit Queue */}
        <div className="lg:col-span-7 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#44474e]">
              Vahan RC & Sarathi DL Audit Records ({kycVaultDocs.length})
            </div>
          </div>

          <div className="max-h-[320px] overflow-y-auto divide-y divide-[#e0e3e6] border border-[#e0e3e6] rounded-lg">
            {kycVaultDocs.slice(0, 12).map((doc) => (
              <div
                key={doc.id}
                className="p-3 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-[#f2f4f7] border border-[#c4c6cf] font-mono text-[10px] font-bold text-[#001633]">
                      {doc.type}
                    </span>
                    <span className="text-xs font-bold text-[#001633] truncate">{doc.title}</span>
                    <StatusBadge status={doc.status} />
                  </div>
                  <div className="text-[11px] text-[#74777f] font-mono truncate">
                    {doc.fileKey} · {formatDateTimeIN(doc.uploadedAt)}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setInspectDoc(doc)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[11px] font-semibold text-[#001633] cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Preview</span>
                  </button>
                  {doc.status !== 'APPROVED' && (
                    <button
                      type="button"
                      onClick={() => onApproveDoc(doc.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#218653] hover:bg-[#196b42] text-white text-[11px] font-semibold cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                  )}
                  {doc.status !== 'REJECTED' && (
                    <button
                      type="button"
                      onClick={() => onRejectDoc(doc.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#ba1a1a] hover:bg-[#931212] text-white text-[11px] font-semibold cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Secure Document Preview Modal */}
      {inspectDoc && (
        <div
          className="fixed inset-0 z-50 bg-[#001633]/65 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Inspect ${inspectDoc.title}`}
        >
          <div className="bg-white border border-[#e0e3e6] rounded-xl max-w-2xl w-full overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-[#001633] shrink-0" />
                <span className="font-display text-sm font-bold text-[#001633] truncate">
                  {inspectDoc.title}
                </span>
                <StatusBadge status={inspectDoc.status} />
              </div>
              <button
                type="button"
                onClick={() => setInspectDoc(null)}
                className="p-1.5 rounded hover:bg-[#eceef1] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <div className="text-xs text-[#44474e] flex flex-wrap gap-3 font-mono">
                <span>Key: {inspectDoc.fileKey}</span>
                <span>Type: {inspectDoc.type}</span>
                {inspectDoc.uploadedBy && <span>Uploaded by: {inspectDoc.uploadedBy}</span>}
              </div>

              {inspectDoc.previewDataUrl ? (
                inspectDoc.mimeType === 'application/pdf' ? (
                  <iframe
                    src={inspectDoc.previewDataUrl}
                    title={inspectDoc.title}
                    className="w-full h-[380px] border border-[#e0e3e6] rounded-lg"
                  />
                ) : (
                  <img
                    src={inspectDoc.previewDataUrl}
                    alt={inspectDoc.title}
                    className="w-full max-h-[380px] object-contain border border-[#e0e3e6] rounded-lg bg-[#f7f9fc]"
                  />
                )
              ) : (
                <div className="p-6 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] text-xs text-[#44474e] space-y-1">
                  <div className="font-semibold text-[#001633]">
                    Pre-signed Registry Document Placeholder
                  </div>
                  <p>
                    This seeded KYC document is stored under object key{' '}
                    <code className="font-mono">{inspectDoc.fileKey}</code>. Upload a live PDF or image via the Admin Vault form to inspect inline previews.
                  </p>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#e0e3e6]">
                {inspectDoc.status !== 'REJECTED' && (
                  <button
                    type="button"
                    onClick={() => {
                      onRejectDoc(inspectDoc.id);
                      setInspectDoc(null);
                    }}
                    className="px-3.5 py-2 rounded-lg bg-[#ba1a1a] text-white text-xs font-semibold cursor-pointer"
                  >
                    Reject Document
                  </button>
                )}
                {inspectDoc.status !== 'APPROVED' && (
                  <button
                    type="button"
                    onClick={() => {
                      onApproveDoc(inspectDoc.id);
                      setInspectDoc(null);
                    }}
                    className="px-4 py-2 rounded-lg bg-[#218653] text-white text-xs font-semibold cursor-pointer"
                  >
                    Approve & Clear
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <DocumentScanOverlay
        open={scanOpen}
        docType={(docType as ScanDocType) || 'RC'}
        allowSwitchDocType={docType === 'RC' || docType === 'DL'}
        onClose={() => setScanOpen(false)}
        onCaptured={(result) => {
          setDocType(result.docType as DocType);
          setFileName(result.fileName);
          setMimeType(result.mimeType);
          setPreviewDataUrl(result.previewDataUrl);
          if (!title.trim()) {
            setTitle(
              result.docType === 'RC'
                ? `Vahan RC Scan · ${result.fileName}`
                : result.docType === 'DL'
                ? `Sarathi DL Scan · ${result.fileName}`
                : result.fileName
            );
          }
          pushToast(`${result.docType} scan ready (${result.sizeLabel}).`, 'success');
        }}
      />
    </section>
  );
}
