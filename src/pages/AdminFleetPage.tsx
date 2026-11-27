import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, Award, CheckCircle2, Download } from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { PaginationBar } from '../components/PaginationBar';
import { SkeletonBlock, TableSkeleton } from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { api } from '../lib/api';
import { exportToCsv } from '../lib/csv';
import { Link } from '../lib/router';
import { formatDateIN, type FleetBatch, type Vehicle } from '../types';

type FleetSortField = 'regNo' | 'capacityMt' | 'permitUntil' | 'kyc';

export function AdminFleetPage() {
  const { pushToast } = useToast();

  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [batches, setBatches] = useState<FleetBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [approving, setApproving] = useState(false);

  const [kycFilter, setKycFilter] = useState<'ALL' | 'PENDING' | 'IN_REVIEW' | 'APPROVED'>('ALL');
  const [sortField, setSortField] = useState<FleetSortField>('kyc');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const loadFleet = useCallback(async () => {
    try {
      const res = await api<{ vehicles: Vehicle[]; batches: FleetBatch[] }>('/admin/fleet');
      setVehicles(res.vehicles);
      setBatches(res.batches);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadFleet();
  }, [loadFleet]);

  const activeBatch = batches[0];
  const pendingVehicles = vehicles.filter((v) => v.kyc !== 'APPROVED');

  const toggleSort = (field: FleetSortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'capacityMt' ? 'desc' : 'asc');
    }
    setPage(1);
  };

  const filteredAndSorted = useMemo(() => {
    const filtered =
      kycFilter === 'ALL' ? vehicles : vehicles.filter((v) => v.kyc === kycFilter);
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortField === 'capacityMt') return (a.capacityMt - b.capacityMt) * dir;
      if (sortField === 'permitUntil') return a.permitUntil.localeCompare(b.permitUntil) * dir;
      if (sortField === 'kyc') return a.kyc.localeCompare(b.kyc) * dir;
      return a.regNo.localeCompare(b.regNo) * dir;
    });
  }, [vehicles, kycFilter, sortField, sortDir]);

  const paginatedVehicles = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredAndSorted.slice(start, start + pageSize);
  }, [filteredAndSorted, page, pageSize]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleBulkApprove = async () => {
    setApproving(true);
    try {
      const res = await api<{ approvedCount: number; batches: FleetBatch[] }>(
        '/admin/vehicles/bulk-approve',
        {
          method: 'POST',
          body: JSON.stringify({ vehicleIds: selectedIds }),
        }
      );
      setConfirmOpen(false);
      setSelectedIds([]);
      pushToast(`Bulk approved ${res.approvedCount} vehicle(s).`, 'success');
      void loadFleet();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setApproving(false);
    }
  };

  const batchComplete =
    activeBatch && activeBatch.approvedCount === activeBatch.totalCount;

  return (
    <DashboardShell
      title="Bulk Fleet Approval"
      subtitle="Audit convoy Vahan status, clear pending vehicles in bulk, and finalize batch certificates."
      actions={
        activeBatch && (
          <Link
            to={`/admin/certificates/${activeBatch.code}`}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#001633] text-white text-sm font-semibold"
          >
            <Award className="w-4 h-4" />
            <span>View Clearance Certificate</span>
          </Link>
        )
      }
    >
      {/* Batch Progress Banner */}
      {loading ? (
        <div className="mb-6 bg-white border border-[#e0e3e6] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-2">
            <SkeletonBlock className="h-3.5 w-32" />
            <SkeletonBlock className="h-6 w-56" />
            <SkeletonBlock className="h-3.5 w-44" />
          </div>
          <SkeletonBlock className="h-10 w-52 rounded-lg" />
        </div>
      ) : activeBatch && (
        <div
          className={`mb-6 rounded-lg border p-5 flex flex-wrap items-center justify-between gap-4 ${
            batchComplete
              ? 'bg-[#e6f4ec] border-[#a7dec0]'
              : 'bg-white border-[#e0e3e6]'
          }`}
        >
          <div className="space-y-1">
            <div className="font-mono text-xs font-bold text-[#3e608b]">{activeBatch.code}</div>
            <div className="font-display text-lg font-bold text-[#001633] tabular-nums">
              {batchComplete
                ? `${activeBatch.approvedCount} of ${activeBatch.totalCount} approved — Batch Finalized`
                : `${activeBatch.approvedCount} of ${activeBatch.totalCount} approved`}
            </div>
            <div className="text-xs text-[#44474e]">{activeBatch.corridor}</div>
          </div>

          <div className="flex items-center gap-3">
            {!batchComplete && pendingVehicles.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedIds(pendingVehicles.map((v) => v.id));
                  setConfirmOpen(true);
                }}
                className="px-4 py-2.5 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-sm font-semibold cursor-pointer"
              >
                Select Pending & Finalize Batch
              </button>
            )}
            {batchComplete && (
              <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#218653]">
                <CheckCircle2 className="w-5 h-5" />
                Clearance Issued
              </span>
            )}
          </div>
        </div>
      )}

      {/* Bulk Action Bar when rows checked */}
      {selectedIds.length > 0 && (
        <div className="mb-4 px-4 py-3 rounded-lg bg-[#001633] text-white flex items-center justify-between gap-4">
          <span className="text-sm font-semibold tabular-nums">
            {selectedIds.length} vehicle(s) selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-3 py-1.5 rounded border border-[#3e608b] text-xs font-medium cursor-pointer"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              className="px-4 py-1.5 rounded bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer"
            >
              Approve Selected
            </button>
          </div>
        </div>
      )}

      {/* Fleet Filter + Table */}
      <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['ALL', 'PENDING', 'IN_REVIEW', 'APPROVED'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => {
                  setKycFilter(status);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                  kycFilter === status
                    ? 'bg-[#001633] text-white'
                    : 'bg-[#f2f4f7] text-[#44474e] hover:text-[#001633]'
                }`}
              >
                {status.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-[#44474e] tabular-nums">
              {filteredAndSorted.length} vehicle(s)
            </span>
            <button
              type="button"
              disabled={filteredAndSorted.length === 0}
              onClick={() => {
                exportToCsv(
                  'golden-wheels-admin-fleet',
                  [
                    'Registration',
                    'Category',
                    'Capacity (MT)',
                    'Owner',
                    'Vahan Status',
                    'Chassis Status',
                    'Permit Until',
                    'KYC Status',
                  ],
                  filteredAndSorted.map((v) => [
                    v.regNo,
                    v.category,
                    v.capacityMt,
                    v.ownerName,
                    v.vahanStatus,
                    v.chassisStatus,
                    v.permitUntil,
                    v.kyc,
                  ])
                );
                pushToast(`Exported ${filteredAndSorted.length} vehicle(s) to CSV.`, 'success');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export to CSV</span>
            </button>
          </div>
        </div>

        {loading ? (
          <TableSkeleton columns={7} rows={6} />
        ) : (
        <>
        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#f2f4f7] border-b border-[#e0e3e6] text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                <th className="py-3 px-4 w-10">
                  <input
                    type="checkbox"
                    aria-label="Select all pending vehicles"
                    checked={
                      pendingVehicles.length > 0 &&
                      pendingVehicles.every((v) => selectedIds.includes(v.id))
                    }
                    onChange={(e) =>
                      setSelectedIds(e.target.checked ? pendingVehicles.map((v) => v.id) : [])
                    }
                  />
                </th>
                <th className="py-3 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('regNo')}
                    className="inline-flex items-center gap-1 hover:text-[#001633] cursor-pointer"
                  >
                    <span>Registration</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('capacityMt')}
                    className="inline-flex items-center gap-1 hover:text-[#001633] cursor-pointer"
                  >
                    <span>Category & Payload</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-3">Vahan Check</th>
                <th className="py-3 px-3">Chassis</th>
                <th className="py-3 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('permitUntil')}
                    className="inline-flex items-center gap-1 hover:text-[#001633] cursor-pointer"
                  >
                    <span>Permit Until</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-4">
                  <button
                    type="button"
                    onClick={() => toggleSort('kyc')}
                    className="inline-flex items-center gap-1 hover:text-[#001633] cursor-pointer"
                  >
                    <span>KYC Status</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e0e3e6] text-sm">
              {paginatedVehicles.map((v) => (
                <tr key={v.id} className="hover:bg-[#f7f9fc]">
                  <td className="py-3 px-4">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(v.id)}
                      onChange={() => toggleSelect(v.id)}
                      aria-label={`Select ${v.regNo}`}
                    />
                  </td>
                  <td className="py-3 px-3 font-mono font-bold text-[#001633]">{v.regNo}</td>
                  <td className="py-3 px-3 text-[#191c1e]">
                    {v.category} · <span className="tabular-nums">{v.capacityMt} MT</span>
                  </td>
                  <td className="py-3 px-3">
                    <StatusBadge status={v.vahanStatus} />
                  </td>
                  <td className="py-3 px-3">
                    <StatusBadge status={v.chassisStatus} />
                  </td>
                  <td className="py-3 px-3 tabular-nums text-xs text-[#44474e]">
                    {formatDateIN(v.permitUntil)}
                  </td>
                  <td className="py-3 px-4">
                    <StatusBadge status={v.kyc} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile Stacked Cards */}
        <div className="md:hidden divide-y divide-[#e0e3e6]">
          {paginatedVehicles.map((v) => (
            <div key={v.id} className="p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(v.id)}
                    onChange={() => toggleSelect(v.id)}
                    aria-label={`Select ${v.regNo}`}
                  />
                  <div>
                    <div className="font-mono font-bold text-sm text-[#001633]">{v.regNo}</div>
                    <div className="text-xs text-[#44474e] tabular-nums">
                      {v.category} · {v.capacityMt} MT
                    </div>
                  </div>
                </label>
                <StatusBadge status={v.kyc} />
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <StatusBadge status={v.vahanStatus} />
                <StatusBadge status={v.chassisStatus} />
                <span className="ml-auto text-[#44474e] tabular-nums">
                  Permit {formatDateIN(v.permitUntil)}
                </span>
              </div>
            </div>
          ))}
        </div>

        <PaginationBar
          totalItems={filteredAndSorted.length}
          page={page}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next);
            setPage(1);
          }}
          itemLabel="vehicles"
        />
        </>
        )}
      </div>

      {/* Bulk Approve Confirmation Modal / Mobile Bottom Sheet */}
      <BottomSheetModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirm Bulk Fleet Approval"
        subtitle={activeBatch?.code}
        maxWidthClass="sm:max-w-md"
      >
        <div className="space-y-4">
          <p className="text-sm text-[#44474e]">
            You are about to approve <strong className="text-[#001633]">{selectedIds.length}</strong>{' '}
            vehicle(s) in a single atomic transaction and update Batch{' '}
            <span className="font-mono font-semibold">{activeBatch?.code}</span>.
          </p>
          <div className="max-h-40 overflow-y-auto bg-[#f7f9fc] border border-[#e0e3e6] rounded p-3 space-y-1 text-xs font-mono">
            {vehicles
              .filter((v) => selectedIds.includes(v.id))
              .map((v) => (
                <div key={v.id}>
                  {v.regNo} — {v.category}
                </div>
              ))}
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setConfirmOpen(false)}
              className="w-full sm:w-auto px-4 h-11 sm:h-10 rounded-lg border border-[#c4c6cf] text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={approving}
              onClick={() => void handleBulkApprove()}
              className="w-full sm:w-auto px-5 h-11 sm:h-10 rounded-lg bg-[#218653] text-white text-sm font-semibold cursor-pointer"
            >
              {approving ? 'Approving...' : 'Confirm & Approve'}
            </button>
          </div>
        </div>
      </BottomSheetModal>
    </DashboardShell>
  );
}
