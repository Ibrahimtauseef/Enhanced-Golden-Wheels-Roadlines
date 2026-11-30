import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  FileText,
  RefreshCw,
  ScanLine,
  Search,
  ShieldCheck,
  Truck,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { AdminQuickScanModal } from '../components/AdminQuickScanModal';
import { DashboardShell } from '../components/AppShell';
import { PaginationBar } from '../components/PaginationBar';
import { KpiStripSkeleton, TableSkeleton } from '../components/Skeleton';
import { StatCard } from '../components/StatCard';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';
import { exportToCsv } from '../lib/csv';
import { Link } from '../lib/router';
import { formatDateTimeIN, type DocType, type DocumentRecord } from '../types';

type EnrichedDocument = DocumentRecord & {
  entityKind: 'DRIVER' | 'VEHICLE' | 'OTHER';
};

interface AdminDocumentsResponse {
  items: EnrichedDocument[];
  total: number;
  page: number;
  pageSize: number;
  summary: {
    total: number;
    pendingReview: number;
    approved: number;
    rejected: number;
    driverPending: number;
    vehiclePending: number;
  };
}

type StatusFilter = 'PENDING_GROUP' | 'ALL' | 'APPROVED' | 'REJECTED';
type EntityFilter = 'ALL' | 'DRIVER' | 'VEHICLE' | 'OTHER';

const PRESET_REJECTION_REASONS = [
  'Blurry or unreadable document scan',
  'Owner / driver name mismatch with official registry',
  'Document validity or permit date has expired',
  'Incomplete page or missing official endorsement stamp',
];

export function AdminDocumentsPage() {
  const { pushToast } = useToast();
  const { t } = useI18n();

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('PENDING_GROUP');
  const [entityFilter, setEntityFilter] = useState<EntityFilter>('ALL');
  const [docTypeFilter, setDocTypeFilter] = useState<'ALL' | DocType>('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const scrollToDocsPanel = () => {
    requestAnimationFrame(() => {
      document.getElementById('admin-documents-filter')?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    });
  };

  const [data, setData] = useState<AdminDocumentsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [inspectDoc, setInspectDoc] = useState<EnrichedDocument | null>(null);
  const [rejectTarget, setRejectTarget] = useState<EnrichedDocument | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [scanModalOpen, setScanModalOpen] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setPage(1);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const fetchDocuments = useCallback(async () => {
    setError(null);
    try {
      const qs = new URLSearchParams({
        status: statusFilter,
        entityType: entityFilter,
        docType: docTypeFilter,
        q: searchQuery,
        page: String(page),
        pageSize: String(pageSize),
      });
      const res = await api<AdminDocumentsResponse>(`/admin/documents?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, entityFilter, docTypeFilter, searchQuery, page, pageSize]);

  useEffect(() => {
    void fetchDocuments();
  }, [fetchDocuments]);

  useEffect(() => {
    const es = new EventSource('/api/events');
    const onKycUpdated = () => {
      void fetchDocuments();
    };
    es.addEventListener('kyc:updated', onKycUpdated);
    return () => {
      es.removeEventListener('kyc:updated', onKycUpdated);
      es.close();
    };
  }, [fetchDocuments]);

  const handleQuickApprove = async (doc: EnrichedDocument) => {
    setBusyId(doc.id);
    try {
      await api(`/admin/documents/${doc.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ note: 'Approved via Admin Document Management desk.' }),
      });
      pushToast(`Approved ${doc.type} document (${doc.title}).`, 'success');
      if (inspectDoc?.id === doc.id) {
        setInspectDoc(null);
      }
      await fetchDocuments();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const openRejectDialog = (doc: EnrichedDocument) => {
    setRejectTarget(doc);
    setRejectReason('');
  };

  const handleConfirmReject = async () => {
    if (!rejectTarget) return;
    const trimmed = rejectReason.trim();
    if (!trimmed) {
      pushToast('Please select or enter a rejection reason.', 'error');
      return;
    }
    setBusyId(rejectTarget.id);
    try {
      await api(`/admin/documents/${rejectTarget.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: trimmed }),
      });
      pushToast(`Rejected ${rejectTarget.type} document with audit note.`, 'info');
      if (inspectDoc?.id === rejectTarget.id) {
        setInspectDoc(null);
      }
      setRejectTarget(null);
      setRejectReason('');
      await fetchDocuments();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleResetFilters = () => {
    setStatusFilter('ALL');
    setEntityFilter('ALL');
    setDocTypeFilter('ALL');
    setSearchInput('');
    setSearchQuery('');
    setPage(1);
  };

  const items = data?.items ?? [];
  const summary = data?.summary;
  const total = data?.total ?? 0;

  const renderEntitySubject = (doc: EnrichedDocument) => {
    if (doc.driver) {
      return (
        <div>
          <div className="font-semibold text-[#001633] flex items-center gap-1.5">
            <UserCheck className="w-3.5 h-3.5 text-[#3e608b] shrink-0" aria-hidden="true" />
            <span>{doc.driver.name}</span>
          </div>
          <div className="text-xs text-[#44474e] font-mono">
            Driver · {doc.driver.dlNumberMasked}
            {doc.company ? ` · ${doc.company.name}` : ''}
          </div>
        </div>
      );
    }
    if (doc.vehicle) {
      return (
        <div>
          <div className="font-semibold text-[#001633] flex items-center gap-1.5 font-mono">
            <Truck className="w-3.5 h-3.5 text-[#3e608b] shrink-0" aria-hidden="true" />
            <span>{doc.vehicle.regNo}</span>
          </div>
          <div className="text-xs text-[#44474e]">
            Vehicle · {doc.vehicle.category} · {doc.vehicle.ownerName}
          </div>
        </div>
      );
    }
    return (
      <div>
        <div className="font-semibold text-[#001633]">
          {doc.company?.name || 'Marketplace Entity'}
        </div>
        <div className="text-xs text-[#44474e] font-mono">
          {doc.company?.gstin ? `GSTIN ${doc.company.gstin}` : doc.tripId ? `Trip ${doc.tripId}` : 'Compliance Record'}
        </div>
      </div>
    );
  };

  return (
    <DashboardShell
      title={t('adminDocs.title', 'Admin Document Management')}
      subtitle={t(
        'adminDocs.subtitle',
        'Centralized KYC document review queue for driver licences, Vahan RC, permits, and vehicle compliance.'
      )}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#eceef1] rounded-lg">
            <Link
              to="/admin/kyc"
              className="px-3 py-1.5 rounded text-xs font-semibold text-[#44474e] hover:text-[#001633] whitespace-nowrap"
            >
              KYC & Permits
            </Link>
            <Link
              to="/admin/documents"
              className="px-3 py-1.5 rounded text-xs font-semibold bg-white text-[#001633] shadow-sm whitespace-nowrap"
            >
              Document Management
            </Link>
          </div>

          <button
            type="button"
            onClick={() => setScanModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            <ScanLine className="w-3.5 h-3.5 text-[#a7dec0]" />
            <span>Document Scan</span>
          </button>

          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => {
              exportToCsv(
                'golden-wheels-document-management',
                ['Document ID', 'Category', 'Type', 'Title', 'Entity', 'File Key', 'Status', 'Uploaded At', 'Review Note'],
                items.map((d) => [
                  d.id,
                  d.entityKind,
                  d.type,
                  d.title,
                  d.driver?.name || d.vehicle?.regNo || d.company?.name || 'Marketplace',
                  d.fileKey,
                  d.status,
                  d.uploadedAt,
                  d.reviewNote || '',
                ])
              );
              pushToast(`Exported ${items.length} document row(s) on this page to CSV.`, 'success');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      }
    >
      {/* KPI Summary Strip */}
      {loading && !data ? (
        <div className="mb-6">
          <KpiStripSkeleton count={4} />
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <StatCard
            label="Pending / In Review"
            value={summary?.pendingReview ?? 0}
            subtext={`${summary?.total ?? 0} total KYC records`}
            tone={(summary?.pendingReview ?? 0) > 0 ? 'amber' : 'default'}
            active={statusFilter === 'PENDING_GROUP' && entityFilter === 'ALL'}
            actionLabel="Filter"
            onClick={() => {
              setStatusFilter('PENDING_GROUP');
              setEntityFilter('ALL');
              setPage(1);
              scrollToDocsPanel();
            }}
          />
          <StatCard
            label="Driver Docs Pending"
            value={summary?.driverPending ?? 0}
            subtext="Sarathi DL & driver uploads"
            tone={(summary?.driverPending ?? 0) > 0 ? 'amber' : 'default'}
            active={statusFilter === 'PENDING_GROUP' && entityFilter === 'DRIVER'}
            actionLabel="Filter"
            onClick={() => {
              setStatusFilter('PENDING_GROUP');
              setEntityFilter('DRIVER');
              setPage(1);
              scrollToDocsPanel();
            }}
          />
          <StatCard
            label="Vehicle Docs Pending"
            value={summary?.vehiclePending ?? 0}
            subtext="Vahan RC, Permits & Chassis"
            active={statusFilter === 'PENDING_GROUP' && entityFilter === 'VEHICLE'}
            actionLabel="Filter"
            onClick={() => {
              setStatusFilter('PENDING_GROUP');
              setEntityFilter('VEHICLE');
              setPage(1);
              scrollToDocsPanel();
            }}
          />
          <StatCard
            label="Approved Documents"
            value={summary?.approved ?? 0}
            subtext={`${summary?.rejected ?? 0} rejected for re-upload`}
            tone="green"
            active={statusFilter === 'APPROVED' && entityFilter === 'ALL'}
            actionLabel="Filter"
            onClick={() => {
              setStatusFilter('APPROVED');
              setEntityFilter('ALL');
              setPage(1);
              scrollToDocsPanel();
            }}
          />
        </div>
      )}

      {/* Filter & Search Bar */}
      <section
        id="admin-documents-filter"
        className="scroll-mt-20 bg-white border border-[#e0e3e6] rounded-lg p-4 mb-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Status Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#eceef1] rounded-lg">
            {[
              { id: 'PENDING_GROUP' as const, label: `Pending & Review (${summary?.pendingReview ?? 0})` },
              { id: 'ALL' as const, label: `All (${summary?.total ?? 0})` },
              { id: 'APPROVED' as const, label: `Approved (${summary?.approved ?? 0})` },
              { id: 'REJECTED' as const, label: `Rejected (${summary?.rejected ?? 0})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.id);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  statusFilter === tab.id
                    ? 'bg-white text-[#001633] shadow-sm'
                    : 'text-[#44474e] hover:text-[#001633]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Entity Scope Filter */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#eceef1] rounded-lg">
            {[
              { id: 'ALL' as const, label: 'All Entities' },
              { id: 'DRIVER' as const, label: 'Drivers' },
              { id: 'VEHICLE' as const, label: 'Vehicles' },
              { id: 'OTHER' as const, label: 'Company / POD' },
            ].map((ent) => (
              <button
                key={ent.id}
                type="button"
                onClick={() => {
                  setEntityFilter(ent.id);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  entityFilter === ent.id
                    ? 'bg-white text-[#001633] shadow-sm'
                    : 'text-[#44474e] hover:text-[#001633]'
                }`}
              >
                {ent.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1 border-t border-[#e0e3e6]">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-[#74777f] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by vehicle reg no, driver name, DL, company, or file key..."
              aria-label="Search KYC documents"
              className="w-full h-10 pl-9 pr-8 rounded-lg border border-[#c4c6cf] bg-white text-sm text-[#001633] focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="Clear search query"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#74777f] hover:text-[#001633] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              value={docTypeFilter}
              onChange={(e) => {
                setDocTypeFilter(e.target.value as 'ALL' | DocType);
                setPage(1);
              }}
              aria-label="Filter by document type"
              className="h-10 px-3 rounded-lg border border-[#c4c6cf] bg-white text-xs font-semibold text-[#001633]"
            >
              <option value="ALL">All Document Types</option>
              <option value="DL">Sarathi DL (Driver)</option>
              <option value="DRIVER_PHOTO">Driver Photo Intake</option>
              <option value="RC">Vahan RC (Vehicle)</option>
              <option value="INSURANCE">Motor Insurance</option>
              <option value="TRUCK_PHOTO">Truck Photo Intake</option>
              <option value="PERMIT">National Permit</option>
              <option value="PUC">Emission PUC</option>
              <option value="CHASSIS_RUB">Chassis Pencil-Rub</option>
              <option value="GST">GST Certificate</option>
              <option value="PAN">PAN Card</option>
              <option value="POD">Signed POD</option>
            </select>

            <button
              type="button"
              onClick={() => void fetchDocuments()}
              aria-label="Refresh document queue"
              className="h-10 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#3e608b]" />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </section>

      {/* Centralized Paginated Document Review Table */}
      <section className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#e0e3e6] bg-[#f7f9fc] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#001633]" aria-hidden="true" />
            <h2 className="font-display text-sm font-bold text-[#001633]">
              KYC Document Review Queue
            </h2>
            <span className="text-xs text-[#44474e] tabular-nums">
              · {total} matching record{total === 1 ? '' : 's'}
            </span>
          </div>
          <span className="text-[11px] text-[#74777f]">
            Every quick decision records an immutable AuditLog entry.
          </span>
        </div>

        {loading && !data ? (
          <TableSkeleton columns={5} rows={6} />
        ) : error ? (
          <div className="p-10 text-center space-y-3">
            <div className="text-sm font-medium text-[#ba1a1a]">{error}</div>
            <button
              type="button"
              onClick={() => void fetchDocuments()}
              className="px-4 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <div className="text-sm font-semibold text-[#001633]">
              No documents match the selected filters.
            </div>
            <p className="text-xs text-[#44474e]">
              Switch to All Statuses or reset your entity and document type filters to review historical records.
            </p>
            <button
              type="button"
              onClick={handleResetFilters}
              className="px-4 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
            >
              Show All Documents
            </button>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#f2f4f7] border-b border-[#e0e3e6] text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                    <th className="py-3 px-5">Document & File Key</th>
                    <th className="py-3 px-4">Driver / Vehicle Entity</th>
                    <th className="py-3 px-4">Uploaded</th>
                    <th className="py-3 px-4">Status & Notes</th>
                    <th className="py-3 px-5 text-right">Quick Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e0e3e6] text-sm">
                  {items.map((doc) => {
                    const isBusy = busyId === doc.id;
                    return (
                      <tr key={doc.id} className="hover:bg-[#f7f9fc] transition-colors">
                        <td className="py-3.5 px-5 align-top max-w-[300px]">
                          <div className="text-xs font-mono font-bold text-[#3e608b]">
                            {doc.type} · {doc.id}
                          </div>
                          <div className="font-semibold text-[#001633] mt-0.5">{doc.title}</div>
                          <div className="text-xs font-mono text-[#74777f] truncate mt-0.5">
                            {doc.fileKey}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 align-top">{renderEntitySubject(doc)}</td>

                        <td className="py-3.5 px-4 align-top text-xs text-[#44474e] tabular-nums whitespace-nowrap">
                          {formatDateTimeIN(doc.uploadedAt)}
                        </td>

                        <td className="py-3.5 px-4 align-top max-w-[260px]">
                          <StatusBadge status={doc.status} />
                          {doc.reviewNote && (
                            <div className="text-xs text-[#44474e] mt-1 line-clamp-2">
                              {doc.reviewNote}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-5 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setInspectDoc(doc)}
                              className="inline-flex items-center gap-1 h-9 px-2.5 rounded border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Eye className="w-3.5 h-3.5 text-[#3e608b]" />
                              <span>Review</span>
                            </button>
                            {doc.status !== 'APPROVED' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleQuickApprove(doc)}
                                className="inline-flex items-center gap-1 h-9 px-3 rounded bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Approve</span>
                              </button>
                            )}
                            {doc.status !== 'REJECTED' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openRejectDialog(doc)}
                                className="inline-flex items-center gap-1 h-9 px-3 rounded border border-[#ba1a1a] text-[#ba1a1a] hover:bg-[#ffdad6]/40 text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Reject</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-[#e0e3e6]">
              {items.map((doc) => {
                const isBusy = busyId === doc.id;
                return (
                  <div key={doc.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-mono font-bold text-[#3e608b]">
                          {doc.type} · {doc.id}
                        </div>
                        <div className="text-sm font-semibold text-[#001633] mt-0.5">
                          {doc.title}
                        </div>
                      </div>
                      <StatusBadge status={doc.status} />
                    </div>

                    {renderEntitySubject(doc)}

                    <div className="text-xs text-[#74777f] font-mono break-all">
                      {doc.fileKey} · <span className="tabular-nums">{formatDateTimeIN(doc.uploadedAt)}</span>
                    </div>

                    {doc.reviewNote && (
                      <div className="text-xs text-[#44474e] bg-[#f7f9fc] border border-[#e0e3e6] rounded p-2">
                        {doc.reviewNote}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setInspectDoc(doc)}
                        className="inline-flex items-center justify-center gap-1 h-10 px-3 rounded border border-[#c4c6cf] bg-white text-xs font-semibold text-[#001633] cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5 text-[#3e608b]" />
                        <span>Review</span>
                      </button>
                      {doc.status !== 'APPROVED' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleQuickApprove(doc)}
                          className="flex-1 inline-flex items-center justify-center gap-1 h-10 px-3 rounded bg-[#218653] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </button>
                      )}
                      {doc.status !== 'REJECTED' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openRejectDialog(doc)}
                          className="flex-1 inline-flex items-center justify-center gap-1 h-10 px-3 rounded border border-[#ba1a1a] text-[#ba1a1a] text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <PaginationBar
              totalItems={total}
              page={data?.page ?? page}
              pageSize={data?.pageSize ?? pageSize}
              onPageChange={setPage}
              onPageSizeChange={(next) => {
                setPageSize(next);
                setPage(1);
              }}
              pageSizeOptions={[5, 10, 20, 50]}
              itemLabel="documents"
            />
          </>
        )}
      </section>

      {/* Document Inspection Modal */}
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
                aria-label="Close document preview"
                className="p-1.5 rounded hover:bg-[#eceef1] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-[#f7f9fc] border border-[#e0e3e6] rounded-lg p-3.5">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#74777f]">
                    Document Metadata
                  </div>
                  <div className="mt-1 font-mono text-[#001633]">{inspectDoc.fileKey}</div>
                  <div className="mt-0.5 text-[#44474e] tabular-nums">
                    Type: {inspectDoc.type} · Uploaded {formatDateTimeIN(inspectDoc.uploadedAt)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#74777f]">
                    Linked Subject
                  </div>
                  <div className="mt-1">{renderEntitySubject(inspectDoc)}</div>
                </div>
              </div>

              {inspectDoc.previewDataUrl ? (
                inspectDoc.mimeType === 'application/pdf' ? (
                  <iframe
                    src={inspectDoc.previewDataUrl}
                    title={inspectDoc.title}
                    className="w-full h-[360px] border border-[#e0e3e6] rounded-lg"
                  />
                ) : (
                  <img
                    src={inspectDoc.previewDataUrl}
                    alt={inspectDoc.title}
                    className="w-full max-h-[360px] object-contain border border-[#e0e3e6] rounded-lg bg-[#f7f9fc]"
                  />
                )
              ) : (
                <div className="p-5 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] text-xs text-[#44474e] space-y-1.5">
                  <div className="font-semibold text-[#001633]">
                    Registry Object Stored: <span className="font-mono">{inspectDoc.fileKey}</span>
                  </div>
                  <p>
                    This KYC artifact is verified against the linked{' '}
                    {inspectDoc.driver
                      ? `Sarathi driver record (${inspectDoc.driver.name}, ${inspectDoc.driver.dlNumberMasked})`
                      : inspectDoc.vehicle
                      ? `Vahan vehicle record (${inspectDoc.vehicle.regNo}, ${inspectDoc.vehicle.vahanOwnerName})`
                      : 'company compliance profile'}
                    .
                  </p>
                </div>
              )}

              {inspectDoc.reviewNote && (
                <div className="text-xs text-[#44474e] bg-[#fffaf0] border border-[#e0e3e6] rounded-lg p-3">
                  <strong className="text-[#001633]">Review Note:</strong> {inspectDoc.reviewNote}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-[#e0e3e6]">
                <button
                  type="button"
                  onClick={() => setInspectDoc(null)}
                  className="px-3.5 py-2 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#44474e] cursor-pointer"
                >
                  Close
                </button>
                {inspectDoc.status !== 'REJECTED' && (
                  <button
                    type="button"
                    disabled={busyId === inspectDoc.id}
                    onClick={() => openRejectDialog(inspectDoc)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#ba1a1a] hover:bg-[#9c1515] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Reject Document</span>
                  </button>
                )}
                {inspectDoc.status !== 'APPROVED' && (
                  <button
                    type="button"
                    disabled={busyId === inspectDoc.id}
                    onClick={() => void handleQuickApprove(inspectDoc)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Approve & Sync KYC</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Quick Reject Reason Modal */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-50 bg-[#001633]/65 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Reject KYC document"
        >
          <div className="bg-white border border-[#e0e3e6] rounded-xl max-w-md w-full overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-bold text-[#001633]">
                  Reject Document Upload
                </h3>
                <p className="text-xs text-[#44474e] truncate max-w-[320px]">
                  {rejectTarget.type} · {rejectTarget.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                aria-label="Close reject dialog"
                className="p-1.5 rounded hover:bg-[#eceef1] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e]">
                Quick Audit Reason
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PRESET_REJECTION_REASONS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRejectReason(preset)}
                    className={`px-2.5 py-1.5 rounded border text-left text-xs cursor-pointer transition-colors ${
                      rejectReason === preset
                        ? 'border-[#ba1a1a] bg-[#ffdad6]/40 text-[#ba1a1a] font-semibold'
                        : 'border-[#c4c6cf] bg-white text-[#44474e] hover:border-[#001633]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                  Rejection Reason (Logged to Audit Trail)
                </label>
                <textarea
                  rows={3}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Specify why the transporter needs to re-upload this document..."
                  className="w-full p-2.5 rounded-lg border border-[#c4c6cf] text-sm focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#e0e3e6]">
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="px-3.5 py-2 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#44474e] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busyId === rejectTarget.id || !rejectReason.trim()}
                  onClick={() => void handleConfirmReject()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#ba1a1a] hover:bg-[#9c1515] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Confirm Reject</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <AdminQuickScanModal
        open={scanModalOpen}
        onClose={() => setScanModalOpen(false)}
        onUploaded={() => void fetchDocuments()}
      />
    </DashboardShell>
  );
}
