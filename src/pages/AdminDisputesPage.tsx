import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, FileText, Gavel, Lock } from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { PaginationBar } from '../components/PaginationBar';
import { ListRowsSkeleton, SkeletonBlock } from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { api } from '../lib/api';
import { exportToCsv } from '../lib/csv';
import { formatDateTimeIN, formatINR, type Dispute } from '../types';

export function AdminDisputesPage() {
  const { pushToast } = useToast();

  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Dispute | null>(null);
  const [decision, setDecision] = useState<'RELEASE' | 'REFUND' | 'SPLIT'>('SPLIT');
  const [splitTransporterRupees, setSplitTransporterRupees] = useState('');
  const [resolutionNote, setResolutionNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);

  const loadDisputes = useCallback(async () => {
    try {
      const data = await api<Dispute[]>('/disputes');
      setDisputes(data);
      const first = data.find((d) => d.status !== 'RESOLVED') || data[0];
      if (first) {
        setSelected((prev) => (prev ? data.find((x) => x.id === prev.id) || first : first));
        if (first.booking) {
          setSplitTransporterRupees(
            String(Math.round((first.booking.balancePaise * 0.85) / 100))
          );
        }
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadDisputes();
  }, [loadDisputes]);

  const handleResolve = async () => {
    if (!selected || !selected.booking) return;
    if (!resolutionNote.trim()) {
      pushToast('Enter a mandatory resolution note.', 'error');
      return;
    }
    const splitTransporterPaise = Math.round(Number(splitTransporterRupees) * 100);
    setBusy(true);
    try {
      await api(`/disputes/${selected.id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          resolution: resolutionNote,
          splitTransporterPaise: decision === 'SPLIT' ? splitTransporterPaise : undefined,
        }),
      });
      setResolutionNote('');
      pushToast('Dispute resolved and escrow ledger entries recorded.', 'success');
      void loadDisputes();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const pagedDisputes = useMemo(
    () => disputes.slice((page - 1) * pageSize, page * pageSize),
    [disputes, page, pageSize]
  );

  return (
    <DashboardShell
      title="Dispute Resolution Desk"
      subtitle="Inspect claims, POD evidence, and release, refund, or split held escrow balances."
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left List */}
        <div className="lg:col-span-5 bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-[#f2f4f7] border-b border-[#e0e3e6] flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              Dispute Cases ({disputes.length})
            </span>
            <button
              type="button"
              disabled={disputes.length === 0}
              onClick={() => {
                exportToCsv(
                  'golden-wheels-disputes',
                  [
                    'Booking Ref',
                    'Route',
                    'Reason',
                    'Claimant',
                    'Role',
                    'Status',
                    'Decision',
                    'Balance Held (INR)',
                    'Created At',
                  ],
                  disputes.map((d) => [
                    d.bookingCode,
                    d.load ? `${d.load.originCity} -> ${d.load.destCity}` : '',
                    d.reason,
                    d.raisedByName,
                    d.raisedByRole,
                    d.status,
                    d.decision || '',
                    d.booking ? (d.booking.balancePaise / 100).toFixed(2) : '',
                    d.createdAt,
                  ])
                );
                pushToast(`Exported ${disputes.length} dispute(s) to CSV.`, 'success');
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[11px] font-semibold text-[#001633] cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export to CSV</span>
            </button>
          </div>
          {loading ? (
            <ListRowsSkeleton rows={5} />
          ) : disputes.length === 0 ? (
            <div className="p-6 text-sm text-[#44474e]">No disputes logged.</div>
          ) : (
            <>
              <div className="divide-y divide-[#e0e3e6]">
                {pagedDisputes.map((d) => (
                  <div
                    key={d.id}
                    onClick={() => {
                      setSelected(d);
                      if (d.booking) {
                        setSplitTransporterRupees(
                          String(Math.round((d.booking.balancePaise * 0.85) / 100))
                        );
                      }
                    }}
                    className={`p-4 cursor-pointer space-y-1.5 ${
                      selected?.id === d.id ? 'bg-[#d5e3ff]/30' : 'hover:bg-[#f7f9fc]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-[#001633]">{d.bookingCode}</span>
                      <StatusBadge status={d.status} />
                    </div>
                    <div className="text-sm font-semibold text-[#191c1e]">{d.reason}</div>
                    <div className="text-xs text-[#44474e]">
                      Raised by {d.raisedByName} · {formatDateTimeIN(d.createdAt)}
                    </div>
                  </div>
                ))}
              </div>
              <PaginationBar
                compact
                totalItems={disputes.length}
                page={page}
                pageSize={pageSize}
                onPageChange={setPage}
                onPageSizeChange={(next) => {
                  setPageSize(next);
                  setPage(1);
                }}
                pageSizeOptions={[5, 10, 20]}
                itemLabel="disputes"
              />
            </>
          )}
        </div>

        {/* Right Detail & Mediation */}
        <div className="lg:col-span-7 bg-white border border-[#e0e3e6] rounded-lg p-6 space-y-5">
          {loading ? (
            <div className="space-y-5" aria-busy="true" aria-label="Loading dispute case details">
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#e0e3e6]">
                <div className="space-y-2">
                  <SkeletonBlock className="h-3.5 w-44" />
                  <SkeletonBlock className="h-6 w-64" />
                </div>
                <SkeletonBlock className="h-6 w-24 rounded-md" />
              </div>
              <SkeletonBlock className="h-28 w-full rounded" />
              <SkeletonBlock className="h-14 w-full rounded" />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <SkeletonBlock className="h-11 w-full rounded-lg" />
                <SkeletonBlock className="h-11 w-full rounded-lg" />
                <SkeletonBlock className="h-11 w-full rounded-lg" />
              </div>
              <SkeletonBlock className="h-24 w-full rounded" />
            </div>
          ) : selected ? (
            <>
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#e0e3e6]">
                <div>
                  <div className="font-mono text-xs text-[#3e608b]">
                    {selected.bookingCode} · {selected.load?.originCity} → {selected.load?.destCity}
                  </div>
                  <h2 className="font-display text-lg font-bold text-[#001633] mt-0.5">
                    {selected.reason}
                  </h2>
                </div>
                <StatusBadge status={selected.status} />
              </div>

              <div className="p-4 rounded bg-[#f7f9fc] border border-[#e0e3e6] space-y-2 text-sm">
                <div className="font-semibold text-[#001633]">
                  Claimant: {selected.raisedByName} ({selected.raisedByRole})
                </div>
                <p className="text-[#44474e] leading-relaxed">{selected.description}</p>
                <div className="flex flex-wrap gap-2 pt-2">
                  {selected.evidenceKeys.map((key) => (
                    <span
                      key={key}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white border border-[#c4c6cf] font-mono text-xs text-[#191c1e]"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#3e608b]" />
                      {key}
                    </span>
                  ))}
                </div>
              </div>

              {selected.booking && (
                <div className="p-4 rounded bg-[#f2f4f7] flex flex-wrap items-center justify-between gap-4 text-sm">
                  <div className="flex items-center gap-2 font-semibold text-[#001633]">
                    <Lock className="w-4 h-4 text-[#da7912]" />
                    <span>Escrow Balance Held:</span>
                  </div>
                  <span className="font-display text-lg font-bold text-[#001633] tabular-nums">
                    {formatINR(selected.booking.balancePaise)} (Advance{' '}
                    {formatINR(selected.booking.advancePaise)})
                  </span>
                </div>
              )}

              {selected.status === 'RESOLVED' ? (
                <div className="p-4 rounded bg-[#e6f4ec] border border-[#a7dec0] space-y-1 text-sm">
                  <div className="font-bold text-[#218653]">
                    Resolved via {selected.decision}
                  </div>
                  <div className="text-[#191c1e]">{selected.resolution}</div>
                </div>
              ) : (
                <div className="space-y-4 pt-2 border-t border-[#e0e3e6]">
                  <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                    Mediation Decision
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {[
                      { id: 'RELEASE', label: 'Release to Transporter' },
                      { id: 'REFUND', label: 'Refund to Consignor' },
                      { id: 'SPLIT', label: 'Split Settlement' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDecision(opt.id as 'RELEASE' | 'REFUND' | 'SPLIT')}
                        className={`p-3 rounded-lg border text-xs font-semibold cursor-pointer ${
                          decision === opt.id
                            ? 'border-[#001633] bg-[#d5e3ff]/40 text-[#001633]'
                            : 'border-[#c4c6cf] bg-white text-[#44474e]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {decision === 'SPLIT' && selected.booking && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6]">
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                          Release to Transporter (INR)
                        </label>
                        <input
                          type="number"
                          value={splitTransporterRupees}
                          onChange={(e) => setSplitTransporterRupees(e.target.value)}
                          className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm font-semibold tabular-nums bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                          Credit to Consignor (Auto Balance)
                        </label>
                        <div className="h-10 px-3 rounded border border-[#e0e3e6] bg-[#eceef1] flex items-center text-sm font-semibold tabular-nums">
                          {formatINR(
                            Math.max(
                              0,
                              selected.booking.balancePaise -
                                Math.round(Number(splitTransporterRupees || 0) * 100)
                            )
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                      Mandatory Resolution Note
                    </label>
                    <textarea
                      rows={3}
                      value={resolutionNote}
                      onChange={(e) => setResolutionNote(e.target.value)}
                      placeholder="Document evidence review and settlement rationale..."
                      className="w-full p-3 rounded border border-[#c4c6cf] text-sm"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleResolve()}
                    className="inline-flex items-center gap-2 px-5 h-11 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold cursor-pointer"
                  >
                    <Gavel className="w-4 h-4" />
                    <span>{busy ? 'Executing Settlement...' : 'Record Ruling & Update Ledger'}</span>
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="text-sm text-[#44474e]">Select a dispute case to inspect.</div>
          )}
        </div>
      </div>
    </DashboardShell>
  );
}
