import React, { useEffect, useState } from 'react';
import { Camera, CheckCircle2, FileCheck2, ScanLine, Trash2, X } from 'lucide-react';
import { api } from '../lib/api';
import type { DocType, DocumentRecord, Driver, Vehicle } from '../types';
import { DocumentScanOverlay, type ScanDocType, type ScannedDocumentResult } from './DocumentScanOverlay';
import { useToast } from './ToastContext';

interface AdminQuickScanModalProps {
  open: boolean;
  initialDocType?: 'RC' | 'DL';
  vehicles?: Vehicle[];
  drivers?: Driver[];
  onClose: () => void;
  onUploaded: (created: DocumentRecord) => void;
}

export function AdminQuickScanModal({
  open,
  initialDocType = 'RC',
  vehicles: propVehicles,
  drivers: propDrivers,
  onClose,
  onUploaded,
}: AdminQuickScanModalProps) {
  const { pushToast } = useToast();

  const [vehicles, setVehicles] = useState<Vehicle[]>(propVehicles ?? []);
  const [drivers, setDrivers] = useState<Driver[]>(propDrivers ?? []);
  const [loadingEntities, setLoadingEntities] = useState(false);

  const [docType, setDocType] = useState<ScanDocType>(initialDocType);
  const [vehicleId, setVehicleId] = useState('');
  const [driverId, setDriverId] = useState('');
  const [title, setTitle] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [autoApprove, setAutoApprove] = useState(true);
  const [scanned, setScanned] = useState<ScannedDocumentResult | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (propVehicles) setVehicles(propVehicles);
    if (propDrivers) setDrivers(propDrivers);
  }, [propVehicles, propDrivers]);

  useEffect(() => {
    if (!open) return;
    setDocType(initialDocType);
    setScanned(null);
    setTitle('');
    setExpiresAt('');
    setScannerOpen(true);

    if ((!propVehicles || propVehicles.length === 0) && (!propDrivers || propDrivers.length === 0)) {
      setLoadingEntities(true);
      api<{ vehicles: Vehicle[]; drivers?: Driver[] }>('/admin/kyc/queue')
        .then((res) => {
          setVehicles(res.vehicles ?? []);
          setDrivers(res.drivers ?? []);
        })
        .catch(() => undefined)
        .finally(() => setLoadingEntities(false));
    }
  }, [open, initialDocType, propVehicles, propDrivers]);

  useEffect(() => {
    if (!vehicleId && vehicles.length > 0) setVehicleId(vehicles[0].id);
  }, [vehicles, vehicleId]);

  useEffect(() => {
    if (!driverId && drivers.length > 0) setDriverId(drivers[0].id);
  }, [drivers, driverId]);

  if (!open) return null;

  const isDriverDoc = docType === 'DL' || docType === 'DRIVER_PHOTO';

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scanned) {
      setScannerOpen(true);
      return;
    }
    setSubmitting(true);
    try {
      const targetVehicle = vehicles.find((v) => v.id === vehicleId);
      const targetDriver = drivers.find((d) => d.id === driverId);
      const defaultTitle =
        docType === 'RC'
          ? `Vahan RC Scan${targetVehicle ? ` · ${targetVehicle.regNo}` : ''}`
          : docType === 'DL'
          ? `Sarathi DL Scan${targetDriver ? ` · ${targetDriver.name}` : ''}`
          : `${docType.replace(/_/g, ' ')} Scan`;

      const created = await api<DocumentRecord>('/admin/documents/upload', {
        method: 'POST',
        body: JSON.stringify({
          type: docType as DocType,
          title: title.trim() || defaultTitle,
          fileName: scanned.fileName,
          mimeType: scanned.mimeType,
          previewDataUrl: scanned.previewDataUrl,
          expiresAt: expiresAt || undefined,
          vehicleId: isDriverDoc ? undefined : vehicleId || undefined,
          driverId: isDriverDoc ? driverId || undefined : undefined,
          autoApprove,
        }),
      });
      pushToast(`Scanned ${docType} vaulted in Admin KYC registry.`, 'success');
      onUploaded(created);
      onClose();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 bg-[#001633]/65 flex items-end sm:items-center justify-center sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Scan and vault KYC document"
        onClick={(e) => {
          if (e.target === e.currentTarget && !scannerOpen) onClose();
        }}
      >
        <div className="bg-white border border-[#e0e3e6] rounded-t-2xl sm:rounded-xl max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-2xl">
          <div className="px-5 py-3.5 border-b border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ScanLine className="w-4 h-4 text-[#001633] shrink-0" />
              <h3 className="font-display text-sm sm:text-base font-bold text-[#001633] truncate">
                Document Scan · KYC Capture &amp; Vault
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close scan dialog"
              className="p-1.5 rounded hover:bg-[#eceef1] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSave} className="p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                  Document Type
                </label>
                <select
                  value={docType}
                  onChange={(e) => setDocType(e.target.value as ScanDocType)}
                  className="w-full h-10 px-3 rounded-lg border border-[#c4c6cf] bg-white text-xs font-semibold text-[#001633]"
                >
                  <option value="RC">Vehicle RC (Vahan)</option>
                  <option value="DL">Driver Licence (Sarathi DL)</option>
                  <option value="INSURANCE">Motor Insurance</option>
                  <option value="PERMIT">National Permit</option>
                  <option value="PUC">Emission PUC</option>
                  <option value="CHASSIS_RUB">Chassis Pencil-Rub</option>
                  <option value="TRUCK_PHOTO">Truck Photo</option>
                  <option value="DRIVER_PHOTO">Driver Photo</option>
                </select>
              </div>

              {isDriverDoc ? (
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                    Linked Driver
                  </label>
                  <select
                    value={driverId}
                    disabled={loadingEntities}
                    onChange={(e) => setDriverId(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-[#c4c6cf] bg-white text-xs text-[#001633]"
                  >
                    {drivers.length === 0 ? (
                      <option value="">No drivers loaded</option>
                    ) : (
                      drivers.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.dlNumberMasked})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                    Linked Vehicle
                  </label>
                  <select
                    value={vehicleId}
                    disabled={loadingEntities}
                    onChange={(e) => setVehicleId(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-[#c4c6cf] bg-white text-xs text-[#001633]"
                  >
                    {vehicles.length === 0 ? (
                      <option value="">No vehicles loaded</option>
                    ) : (
                      vehicles.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.regNo} · {v.ownerName}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}
            </div>

            {scanned ? (
              <div className="rounded-lg border border-[#a7dec0] bg-[#e6f4ec]/35 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#218653]">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Captured Camera Scan Ready ({scanned.sizeLabel})</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setScannerOpen(true)}
                      className="h-8 px-2.5 rounded border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[11px] font-semibold text-[#001633] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Camera className="w-3 h-3" />
                      <span>Rescan</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setScanned(null)}
                      aria-label="Discard captured scan"
                      className="p-1.5 rounded text-[#74777f] hover:text-[#ba1a1a] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <img
                  src={scanned.previewDataUrl}
                  alt={`Captured ${docType} scan`}
                  className="w-full max-h-56 object-contain rounded-lg border border-[#a7dec0] bg-white"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="w-full py-7 px-4 rounded-lg border border-dashed border-[#3e608b] bg-[#f7f9fc] hover:bg-[#e8f0fe]/50 flex flex-col items-center justify-center gap-2 text-center cursor-pointer"
              >
                <div className="w-10 h-10 rounded-full bg-[#001633] text-white flex items-center justify-center">
                  <Camera className="w-5 h-5" />
                </div>
                <div className="text-xs font-bold text-[#001633]">
                  Open Camera Document Scan Overlay
                </div>
                <div className="text-[11px] text-[#44474e]">
                  Capture Vehicle RC or Driver Driving Licence with live alignment guides
                </div>
              </button>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                  Title / Reference (Optional)
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={docType === 'RC' ? 'e.g. Vahan RC · MH12PQ2101' : 'e.g. Sarathi DL Scan'}
                  className="w-full h-10 px-3 rounded-lg border border-[#c4c6cf] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                  Validity / Expiry (Optional)
                </label>
                <input
                  type="date"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-[#c4c6cf] text-xs tabular-nums"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-[#191c1e] cursor-pointer">
              <input
                type="checkbox"
                checked={autoApprove}
                onChange={(e) => setAutoApprove(e.target.checked)}
                className="rounded border-[#c4c6cf]"
              />
              <span>Approve immediately &amp; sync KYC verification status</span>
            </label>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-2 border-t border-[#e0e3e6]">
              <button
                type="button"
                onClick={onClose}
                className="w-full sm:w-auto h-11 sm:h-10 px-4 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#191c1e] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !scanned}
                className="w-full sm:w-auto h-11 sm:h-10 px-5 rounded-lg bg-[#001633] hover:bg-[#102b4e] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <FileCheck2 className="w-4 h-4" />
                <span>{submitting ? 'Vaulting...' : 'Save Scan to KYC Queue'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>

      <DocumentScanOverlay
        open={scannerOpen}
        docType={docType}
        allowSwitchDocType
        onClose={() => setScannerOpen(false)}
        onCaptured={(result) => {
          setDocType(result.docType);
          setScanned(result);
        }}
      />
    </>
  );
}
