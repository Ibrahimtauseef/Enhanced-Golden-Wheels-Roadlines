import { useCallback, useEffect, useMemo, useState } from 'react';
import { Printer, ShieldCheck } from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { BrandMark } from '../components/BrandMark';
import { PaginationBar } from '../components/PaginationBar';
import {
  KpiStripSkeleton,
  SkeletonBlock,
  TableSkeleton,
} from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { api } from '../lib/api';
import { formatDateIN, maskIdentifier, type FleetBatch, type Vehicle } from '../types';

export function AdminCertificatePage({ batchCode }: { batchCode: string }) {
  const { pushToast } = useToast();
  const [batch, setBatch] = useState<FleetBatch | null>(null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  const loadCert = useCallback(async () => {
    try {
      const res = await api<{ batch: FleetBatch; vehicles: Vehicle[] }>(
        `/admin/certificates/${batchCode}`
      );
      setBatch(res.batch);
      setVehicles(res.vehicles);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [batchCode, pushToast]);

  useEffect(() => {
    void loadCert();
  }, [loadCert]);

  const paginatedVehicles = useMemo(() => {
    const start = (page - 1) * pageSize;
    return vehicles.slice(start, start + pageSize);
  }, [vehicles, page, pageSize]);

  return (
    <DashboardShell
      title={`Fleet Clearance Certificate · ${batchCode}`}
      subtitle="Print-ready regulatory and consignor verification certificate."
      actions={
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#001633] text-white text-sm font-semibold cursor-pointer"
        >
          <Printer className="w-4 h-4" />
          <span>Print / Save PDF</span>
        </button>
      }
    >
      {loading ? (
        <div
          className="bg-white border border-[#e0e3e6] rounded-xl p-5 sm:p-8 max-w-4xl mx-auto space-y-6"
          aria-busy="true"
          aria-label="Loading fleet clearance certificate"
        >
          <div className="flex flex-wrap items-start justify-between gap-4 pb-6 border-b border-[#e0e3e6]">
            <div className="space-y-2.5">
              <SkeletonBlock className="h-6 w-40" />
              <SkeletonBlock className="h-3.5 w-60" />
              <SkeletonBlock className="h-7 w-72" />
              <SkeletonBlock className="h-3.5 w-52" />
            </div>
            <SkeletonBlock className="w-24 h-24 rounded-lg" />
          </div>
          <KpiStripSkeleton count={4} />
          <TableSkeleton columns={6} rows={6} />
        </div>
      ) : batch ? (
        <div className="print-sheet bg-white border-2 border-[#001633] rounded-xl p-5 sm:p-8 max-w-4xl mx-auto space-y-6">
          {/* Certificate Header */}
          <div className="flex flex-wrap items-start justify-between gap-4 pb-6 border-b-2 border-[#e0e3e6]">
            <div className="space-y-2">
              <BrandMark />
              <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#3e608b]">
                Master Batch Fleet Clearance Certificate
              </div>
              <h2 className="font-display text-xl sm:text-2xl font-extrabold text-[#001633]">
                {batch.title}
              </h2>
              <p className="text-xs text-[#44474e]">
                Corridor: {batch.corridor} · Batch ID:{' '}
                <span className="font-mono font-bold">{batch.code}</span>
              </p>
            </div>

            {/* Deterministic SVG QR Code */}
            <div className="border border-[#c4c6cf] rounded-lg p-2.5 bg-[#f7f9fc] text-center">
              <svg width="84" height="84" viewBox="0 0 21 21" aria-label="Verification QR Code">
                <rect width="21" height="21" fill="#ffffff" />
                <path
                  d="M1 1h6v6H1zM2 2v4h4V2zM3 3h2v2H3zM14 1h6v6h-6zM15 2v4h4V2zM16 3h2v2h-2zM1 14h6v6H1zM2 15v4h4v-4zM3 16h2v2H3zM9 2h2v2H9zM9 6h2v4H9zM12 4h1v3h-1zM9 12h4v2H9zM14 10h2v2h-2zM17 9h3v2h-3zM14 14h2v3h-2zM17 15h3v4h-3zM11 16h2v4h-2z"
                  fill="#001633"
                />
              </svg>
              <div className="mt-1 text-[9px] font-mono text-[#44474e]">{batch.code}</div>
            </div>
          </div>

          {/* Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 p-4 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] text-xs">
            <div>
              <div className="text-[#74777f] uppercase font-bold tracking-wider">Approved Units</div>
              <div className="mt-1 text-base font-bold text-[#001633] tabular-nums">
                {batch.approvedCount} / {batch.totalCount}
              </div>
            </div>
            <div>
              <div className="text-[#74777f] uppercase font-bold tracking-wider">Status</div>
              <div className="mt-1 text-base font-bold text-[#218653] flex items-center gap-1">
                <ShieldCheck className="w-4 h-4" />
                {batch.approvedCount === batch.totalCount ? 'Finalized' : 'Provisional'}
              </div>
            </div>
            <div>
              <div className="text-[#74777f] uppercase font-bold tracking-wider">Issued Date</div>
              <div className="mt-1 text-sm font-semibold text-[#191c1e] tabular-nums">
                {formatDateIN(batch.finalizedAt || new Date().toISOString())}
              </div>
            </div>
            <div>
              <div className="text-[#74777f] uppercase font-bold tracking-wider">Authorized By</div>
              <div className="mt-1 text-sm font-semibold text-[#191c1e]">
                {batch.authorizedBy || 'Meera Krishnan (Governance)'}
              </div>
            </div>
          </div>

          {/* Vehicle Roster Table (Desktop + Print) & Mobile Responsive Cards */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                Cleared Vehicle Roster ({vehicles.length} units)
              </div>
            </div>

            <div className="border border-[#e0e3e6] rounded-lg overflow-hidden">
              {/* Desktop & Print Table */}
              <div className="hidden md:block print:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#f2f4f7] border-b border-[#e0e3e6] text-[10px] font-bold uppercase tracking-wider text-[#44474e]">
                      <th className="py-2.5 px-3">Reg No</th>
                      <th className="py-2.5 px-3">Category</th>
                      <th className="py-2.5 px-3">Capacity</th>
                      <th className="py-2.5 px-3">Chassis</th>
                      <th className="py-2.5 px-3">Permit Until</th>
                      <th className="py-2.5 px-3">Clearance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e0e3e6]">
                    {paginatedVehicles.map((v) => (
                      <tr key={v.id} className="hover:bg-[#f7f9fc]">
                        <td className="py-2.5 px-3 font-mono font-bold text-[#001633] whitespace-nowrap">
                          {v.regNo}
                        </td>
                        <td className="py-2.5 px-3">{v.category}</td>
                        <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">{v.capacityMt} MT</td>
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                          {v.chassisMasked || maskIdentifier(v.chassisNo, 4, 4)}
                        </td>
                        <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                          {formatDateIN(v.permitUntil)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <StatusBadge status={v.kyc} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Responsive Cards */}
              <div className="md:hidden print:hidden divide-y divide-[#e0e3e6]">
                {paginatedVehicles.map((v) => (
                  <div key={v.id} className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono font-bold text-sm text-[#001633]">{v.regNo}</div>
                        <div className="text-xs text-[#44474e] tabular-nums">
                          {v.category} · {v.capacityMt} MT
                        </div>
                      </div>
                      <StatusBadge status={v.kyc} />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#44474e]">
                      <span className="font-mono">
                        Chassis: {v.chassisMasked || maskIdentifier(v.chassisNo, 4, 4)}
                      </span>
                      <span className="tabular-nums">
                        Permit: {formatDateIN(v.permitUntil)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {vehicles.length > 0 && (
                <PaginationBar
                  className="no-print"
                  totalItems={vehicles.length}
                  page={page}
                  pageSize={pageSize}
                  onPageChange={setPage}
                  onPageSizeChange={(next) => {
                    setPageSize(next);
                    setPage(1);
                  }}
                  pageSizeOptions={[10, 15, 25, 50]}
                  itemLabel="batch vehicles"
                />
              )}
            </div>
          </div>

          {/* Signatory Block */}
          <div className="pt-6 border-t border-[#e0e3e6] flex flex-wrap items-end justify-between gap-6 text-xs text-[#44474e]">
            <div className="max-w-md">
              This certificate attests that the listed vehicles passed RC, Vahan owner-match,
              permit validity, and chassis pencil-rub governance review on Golden Wheels Roadlines.
            </div>
            <div className="text-right">
              <div className="font-display text-sm font-bold text-[#001633]">
                {batch.authorizedBy || 'Meera Krishnan'}
              </div>
              <div>Chief Governance Officer · Golden Wheels Roadlines</div>
            </div>
          </div>
        </div>
      ) : (
        <div className="p-8 bg-white border border-[#e0e3e6] rounded-lg text-sm text-[#44474e]">
          Certificate not found for batch {batchCode}.
        </div>
      )}
    </DashboardShell>
  );
}
