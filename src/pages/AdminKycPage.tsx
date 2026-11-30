import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileText, IdCard, Lock, ScanLine, XCircle } from 'lucide-react';
import { AdminKycDocumentVault } from '../components/AdminKycDocumentVault';
import { AdminQuickScanModal } from '../components/AdminQuickScanModal';
import { DashboardShell } from '../components/AppShell';
import { PaginationBar } from '../components/PaginationBar';
import { ListRowsSkeleton, SkeletonBlock } from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';
import { exportToCsv } from '../lib/csv';
import { Link, useRouter } from '../lib/router';
import {
  daysUntil,
  formatDateIN,
  formatDateTimeIN,
  type Company,
  type DocumentRecord,
  type Driver,
  type Vehicle,
} from '../types';

export function AdminKycPage() {
  const { navigate } = useRouter();
  const { pushToast } = useToast();
  const { t } = useI18n();

  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'ALL' | 'PENDING'>('PENDING');
  const [selectedDoc, setSelectedDoc] = useState<DocumentRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [quickScanOpen, setQuickScanOpen] = useState(false);

  const [docPage, setDocPage] = useState(1);
  const [docPageSize, setDocPageSize] = useState(5);
  const [vehPage, setVehPage] = useState(1);
  const [vehPageSize, setVehPageSize] = useState(5);
  const [drvPage, setDrvPage] = useState(1);
  const [drvPageSize, setDrvPageSize] = useState(5);

  const loadQueue = useCallback(async () => {
    try {
      const res = await api<{
        documents: DocumentRecord[];
        vehicles: Vehicle[];
        companies: Company[];
        drivers?: Driver[];
      }>('/admin/kyc/queue');
      setDocuments(res.documents);
      setVehicles(res.vehicles);
      setCompanies(res.companies);
      setDrivers(res.drivers ?? []);
      const docs = res.documents;
      const firstPending =
        docs.find((d) => d.status === 'PENDING' || d.status === 'IN_REVIEW') || docs[0] || null;
      setSelectedDoc((prev) => (prev ? docs.find((d) => d.id === prev.id) ?? firstPending : firstPending));
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const handleApproveDoc = async (docId: string) => {
    setBusy(true);
    try {
      await api(`/admin/documents/${docId}/approve`, { method: 'POST' });
      pushToast('Document approved and logged.', 'success');
      void loadQueue();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRejectDoc = async (docId: string, fallbackReason?: string) => {
    const reasonToUse = rejectReason.trim() || fallbackReason;
    if (!reasonToUse) {
      pushToast('Enter a rejection reason before rejecting.', 'error');
      return;
    }
    setBusy(true);
    try {
      await api(`/admin/documents/${docId}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: reasonToUse }),
      });
      setRejectReason('');
      pushToast('Document rejected with reason.', 'info');
      void loadQueue();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePermitAdjudicate = async (vehId: string, action: 'EXTEND_30' | 'RESOLVE_NAME') => {
    setBusy(true);
    try {
      await api(`/admin/vehicles/${vehId}/permit-adjudicate`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          note:
            action === 'EXTEND_30'
              ? 'Approved 30-day transitional permit extension.'
              : 'Verified HUF-to-Fleet entity linkage via PAN & GST.',
        }),
      });
      pushToast(
        action === 'EXTEND_30'
          ? 'Permit extended by 30 days.'
          : 'Entity name mismatch adjudicated & matched.',
        'success'
      );
      void loadQueue();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDriverReview = async (driverId: string, decision: 'VERIFIED' | 'REJECTED') => {
    setBusy(true);
    try {
      await api(`/admin/drivers/${driverId}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          note:
            decision === 'VERIFIED'
              ? 'Sarathi DL validity & class endorsements verified by governance officer.'
              : rejectReason.trim() || 'Rejected by governance officer; valid Sarathi DL upload required.',
        }),
      });
      pushToast(
        decision === 'VERIFIED' ? 'Driver DL verified and cleared for dispatch.' : 'Driver DL rejected.',
        decision === 'VERIFIED' ? 'success' : 'info'
      );
      void loadQueue();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const visibleDocs = useMemo(
    () =>
      filter === 'PENDING'
        ? documents.filter((d) => d.status === 'PENDING' || d.status === 'IN_REVIEW')
        : documents,
    [documents, filter]
  );

  const flaggedVehicles = useMemo(
    () =>
      vehicles.filter(
        (v) =>
          v.vahanStatus === 'NAME_MISMATCH' ||
          v.vahanStatus === 'PENDING_CHECK' ||
          daysUntil(v.permitUntil) <= 30
      ),
    [vehicles]
  );

  const visibleDrivers = useMemo(
    () =>
      filter === 'PENDING'
        ? drivers.filter((d) =>
            ['MANUAL_REVIEW', 'MISMATCH', 'EXPIRED', 'PENDING', 'CONSENT_REQUIRED'].includes(d.status)
          )
        : drivers,
    [drivers, filter]
  );

  const pagedDocs = useMemo(
    () => visibleDocs.slice((docPage - 1) * docPageSize, docPage * docPageSize),
    [visibleDocs, docPage, docPageSize]
  );
  const pagedVehicles = useMemo(
    () => flaggedVehicles.slice((vehPage - 1) * vehPageSize, vehPage * vehPageSize),
    [flaggedVehicles, vehPage, vehPageSize]
  );
  const pagedDrivers = useMemo(
    () => visibleDrivers.slice((drvPage - 1) * drvPageSize, drvPage * drvPageSize),
    [visibleDrivers, drvPage, drvPageSize]
  );

  return (
    <DashboardShell
      title={t('adminKyc.title')}
      subtitle={t('adminKyc.subtitle')}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#eceef1] rounded-lg">
            <Link
              to="/admin/kyc"
              className="px-3 py-1.5 rounded text-xs font-semibold bg-white text-[#001633] shadow-sm whitespace-nowrap"
            >
              KYC & Permits
            </Link>
            <Link
              to="/admin/documents"
              className="px-3 py-1.5 rounded text-xs font-semibold text-[#44474e] hover:text-[#001633] whitespace-nowrap"
            >
              Document Management
            </Link>
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#eceef1] rounded-lg">
            {(['PENDING', 'ALL'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => {
                  setFilter(f);
                  setDocPage(1);
                  setDrvPage(1);
                }}
                className={`px-3 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                  filter === f ? 'bg-white text-[#001633] shadow-sm' : 'text-[#44474e]'
                }`}
              >
                {f === 'PENDING' ? 'Pending / In Review' : 'All Documents'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setQuickScanOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <ScanLine className="w-3.5 h-3.5 text-[#a7dec0]" />
            <span>Document Scan</span>
          </button>
          <button
            type="button"
            disabled={visibleDocs.length === 0}
            onClick={() => {
              exportToCsv(
                'golden-wheels-kyc-queue',
                ['Doc ID', 'Type', 'Title', 'Entity / Vehicle', 'File Key', 'Status', 'Review Note'],
                visibleDocs.map((d) => [
                  d.id,
                  d.type,
                  d.title,
                  d.vehicle?.regNo || d.company?.name || 'Marketplace Record',
                  d.fileKey,
                  d.status,
                  d.reviewNote || '',
                ])
              );
              pushToast(`Exported ${visibleDocs.length} KYC document(s) to CSV.`, 'success');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export to CSV</span>
          </button>
        </div>
      }
    >
      <div className="mb-6">
        <AdminKycDocumentVault
          vehicles={vehicles}
          drivers={drivers}
          documents={documents}
          onUploaded={() => void loadQueue()}
          onApproveDoc={(id) => void handleApproveDoc(id)}
          onRejectDoc={(id) => void handleRejectDoc(id, 'Flagged for re-upload during Admin KYC Vault audit.')}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Queue Table */}
        <div className="lg:col-span-6 space-y-6">
          <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
            <div className="px-4 py-3 bg-[#f2f4f7] border-b border-[#e0e3e6] flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              <span>Document Verification Queue ({visibleDocs.length})</span>
            </div>
            <div className="divide-y divide-[#e0e3e6]">
              {loading ? (
                <ListRowsSkeleton rows={4} />
              ) : visibleDocs.length === 0 ? (
                <div className="p-6 text-sm text-[#44474e]">No pending documents in queue.</div>
              ) : (
                pagedDocs.map((doc) => (
                  <div
                    key={doc.id}
                    onClick={() => setSelectedDoc(doc)}
                    className={`p-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 cursor-pointer ${
                      selectedDoc?.id === doc.id ? 'bg-[#d5e3ff]/30' : 'hover:bg-[#f7f9fc]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-[#001633] truncate">
                        {doc.title}
                      </div>
                      <div className="text-xs text-[#44474e] break-all">
                        {doc.vehicle?.regNo || doc.company?.name || 'Marketplace Record'} ·{' '}
                        <span className="font-mono">{doc.fileKey}</span>
                      </div>
                    </div>
                    <StatusBadge status={doc.status} />
                  </div>
                ))
              )}
            </div>
            {visibleDocs.length > 0 && (
              <PaginationBar
                compact
                totalItems={visibleDocs.length}
                page={docPage}
                pageSize={docPageSize}
                onPageChange={setDocPage}
                onPageSizeChange={(next) => {
                  setDocPageSize(next);
                  setDocPage(1);
                }}
                pageSizeOptions={[5, 10, 20]}
                itemLabel="documents"
              />
            )}
          </div>

          {/* Permit & Entity Adjudication Queue */}
          <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
            <div className="px-4 py-3 bg-[#f2f4f7] border-b border-[#e0e3e6] text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              Permit & Entity Adjudication ({flaggedVehicles.length})
            </div>
            <div className="divide-y divide-[#e0e3e6]">
              {loading ? (
                <ListRowsSkeleton rows={3} />
              ) : flaggedVehicles.length === 0 ? (
                <div className="p-6 text-sm text-[#44474e]">No flagged vehicles requiring adjudication.</div>
              ) : (
                pagedVehicles.map((v) => {
                  const days = daysUntil(v.permitUntil);
                  return (
                    <div key={v.id} className="p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-bold text-sm text-[#001633]">{v.regNo}</span>
                          <span className="ml-2 text-xs text-[#44474e]">{v.category}</span>
                        </div>
                        <StatusBadge status={v.vahanStatus} />
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-[#44474e] tabular-nums">
                        <Lock className="w-3 h-3 text-[#3e608b] shrink-0" />
                        <span>
                          {v.vahanConsentAt
                            ? `Vahan consent logged ${formatDateTimeIN(v.vahanConsentAt)}${
                                v.vahanConsentVersion ? ` (${v.vahanConsentVersion})` : ''
                              }`
                            : 'Awaiting fleet owner Vahan RC consent check'}
                        </span>
                      </div>
                      {v.vahanStatus === 'NAME_MISMATCH' && (
                        <div className="text-xs text-[#b55f06] bg-[#fff3e6] p-2 rounded border border-[#ffb77d]">
                          Entity Name Variance: Vahan RC shows "{v.vahanOwnerName}" vs Account "
                          {v.ownerName}".
                        </div>
                      )}
                      {days <= 30 && (
                        <div className="text-xs text-[#b55f06] flex items-center gap-1.5 tabular-nums">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>
                            Permit expires {formatDateIN(v.permitUntil)} ({days} days remaining)
                          </span>
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2 pt-1">
                        {v.vahanStatus === 'NAME_MISMATCH' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handlePermitAdjudicate(v.id, 'RESOLVE_NAME')}
                            className="h-11 sm:h-9 px-3 rounded bg-[#001633] text-white text-xs font-semibold cursor-pointer"
                          >
                            Adjudicate Name Match
                          </button>
                        )}
                        {days <= 30 && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handlePermitAdjudicate(v.id, 'EXTEND_30')}
                            className="h-11 sm:h-9 px-3 rounded bg-[#218653] text-white text-xs font-semibold cursor-pointer"
                          >
                            Approve + 30-Day Extension
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => navigate(`/admin/vehicles/${v.id}`)}
                          className="h-11 sm:h-9 px-3 rounded border border-[#c4c6cf] text-xs font-semibold text-[#001633] cursor-pointer"
                        >
                          Chassis Audit
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            {flaggedVehicles.length > 0 && (
              <PaginationBar
                compact
                totalItems={flaggedVehicles.length}
                page={vehPage}
                pageSize={vehPageSize}
                onPageChange={setVehPage}
                onPageSizeChange={(next) => {
                  setVehPageSize(next);
                  setVehPage(1);
                }}
                pageSizeOptions={[5, 10, 20]}
                itemLabel="vehicles"
              />
            )}
          </div>

          {/* Driver Licence (Sarathi) Verification Queue */}
          <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
            <div className="px-4 py-3 bg-[#f2f4f7] border-b border-[#e0e3e6] flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              <span className="inline-flex items-center gap-1.5">
                <IdCard className="w-3.5 h-3.5 text-[#3e608b]" />
                Driver Licence (Sarathi) Queue ({visibleDrivers.length})
              </span>
            </div>
            <div className="divide-y divide-[#e0e3e6]">
              {loading ? (
                <ListRowsSkeleton rows={3} />
              ) : visibleDrivers.length === 0 ? (
                <div className="p-6 text-sm text-[#44474e]">
                  No driver licences awaiting review.
                </div>
              ) : (
                pagedDrivers.map((drv) => (
                  <div key={drv.id} className="p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-[#001633]">{drv.name}</div>
                        <div className="text-xs text-[#44474e]">
                          {drv.companyName} · <span className="font-mono">{drv.dlNumberMasked}</span>
                        </div>
                      </div>
                      <StatusBadge status={drv.status} />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#44474e]">
                      <span>Classes:</span>
                      {drv.authorizedClasses.map((cls) => (
                        <StatusBadge key={cls} status={cls} />
                      ))}
                      <span className="ml-auto tabular-nums">
                        Valid until {formatDateIN(drv.dlValidUntil)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-[#44474e] tabular-nums">
                      <Lock className="w-3 h-3 text-[#3e608b] shrink-0" />
                      <span>
                        {drv.consentAccepted && drv.consentAt
                          ? `Driver consent logged ${formatDateTimeIN(drv.consentAt)}${
                              drv.consentVersion ? ` (${drv.consentVersion})` : ''
                            }`
                          : 'Explicit driver consent not yet recorded'}
                      </span>
                    </div>
                    {drv.reviewNote && (
                      <div className="text-xs text-[#44474e] bg-[#f7f9fc] border border-[#e0e3e6] rounded p-2">
                        {drv.reviewNote}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busy || drv.status === 'VERIFIED'}
                        onClick={() => void handleDriverReview(drv.id, 'VERIFIED')}
                        className="inline-flex items-center gap-1 h-11 sm:h-9 px-3 rounded bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve DL</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy || drv.status === 'REJECTED'}
                        onClick={() => void handleDriverReview(drv.id, 'REJECTED')}
                        className="inline-flex items-center gap-1 h-11 sm:h-9 px-3 rounded border border-[#ba1a1a] text-[#ba1a1a] hover:bg-[#ffdad6]/40 text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
            {visibleDrivers.length > 0 && (
              <PaginationBar
                compact
                totalItems={visibleDrivers.length}
                page={drvPage}
                pageSize={drvPageSize}
                onPageChange={setDrvPage}
                onPageSizeChange={(next) => {
                  setDrvPageSize(next);
                  setDrvPage(1);
                }}
                pageSizeOptions={[5, 10, 20]}
                itemLabel="drivers"
              />
            )}
          </div>
        </div>

        {/* Right: Side-by-Side Document Viewer */}
        <div className="lg:col-span-6 bg-white border border-[#e0e3e6] rounded-lg p-6 space-y-5">
          {loading ? (
            <div className="space-y-5" aria-busy="true" aria-label="Loading KYC document viewer">
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#e0e3e6]">
                <div className="space-y-1.5">
                  <SkeletonBlock className="h-3.5 w-32" />
                  <SkeletonBlock className="h-6 w-56" />
                </div>
                <SkeletonBlock className="h-6 w-20 rounded-md" />
              </div>
              <SkeletonBlock className="h-28 w-full rounded-lg" />
              <div className="space-y-3">
                <SkeletonBlock className="h-3.5 w-48" />
                <SkeletonBlock className="h-10 w-full rounded" />
                <div className="flex gap-3">
                  <SkeletonBlock className="h-10 w-40 rounded-lg" />
                  <SkeletonBlock className="h-10 w-24 rounded-lg" />
                </div>
              </div>
            </div>
          ) : selectedDoc ? (
            <>
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#e0e3e6]">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                    {selectedDoc.type} Document Review
                  </div>
                  <h2 className="font-display text-lg font-bold text-[#001633] mt-0.5">
                    {selectedDoc.title}
                  </h2>
                </div>
                <StatusBadge status={selectedDoc.status} />
              </div>

              <div className="p-5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2 text-sm">
                <div className="flex items-center gap-2 font-mono text-xs text-[#001633]">
                  <FileText className="w-4 h-4 text-[#3e608b]" />
                  <span>{selectedDoc.fileKey}</span>
                </div>
                {selectedDoc.vehicle && (
                  <div className="text-xs text-[#44474e]">
                    Vehicle: <strong className="font-mono">{selectedDoc.vehicle.regNo}</strong> ·
                    Vahan Registered: {selectedDoc.vehicle.vahanOwnerName}
                  </div>
                )}
                {selectedDoc.company && (
                  <div className="text-xs text-[#44474e]">
                    Entity: <strong>{selectedDoc.company.name}</strong> · GSTIN{' '}
                    <span className="font-mono">{selectedDoc.company.gstin}</span>
                    {selectedDoc.company.entityMismatchNote && (
                      <div className="mt-1 text-[#b55f06]">
                        {selectedDoc.company.entityMismatchNote}
                      </div>
                    )}
                  </div>
                )}
                {selectedDoc.reviewNote && (
                  <div className="text-xs text-[#44474e] pt-1">
                    Prior Review Note: {selectedDoc.reviewNote}
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                  Rejection Reason (Required if rejecting)
                </label>
                <input
                  type="text"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="e.g. Blurry scan or mismatched owner PAN"
                  className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm"
                />
                <div className="flex flex-wrap gap-3 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleApproveDoc(selectedDoc.id)}
                    className="inline-flex items-center gap-1.5 px-4 h-10 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-sm font-semibold cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Approve Document</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRejectDoc(selectedDoc.id)}
                    className="inline-flex items-center gap-1.5 px-4 h-10 rounded-lg bg-[#ba1a1a] hover:bg-[#9c1515] text-white text-sm font-semibold cursor-pointer"
                  >
                    <XCircle className="w-4 h-4" />
                    <span>Reject</span>
                  </button>
                </div>
              </div>

              <div className="pt-4 border-t border-[#e0e3e6] text-xs text-[#74777f]">
                Companies monitored: {companies.length} · All approvals write an immutable AuditLog
                record.
              </div>
            </>
          ) : (
            <div className="text-sm text-[#44474e]">Select a document from the queue to review.</div>
          )}
        </div>
      </div>

      <AdminQuickScanModal
        open={quickScanOpen}
        vehicles={vehicles}
        drivers={drivers}
        onClose={() => setQuickScanOpen(false)}
        onUploaded={() => void loadQueue()}
      />
    </DashboardShell>
  );
}
