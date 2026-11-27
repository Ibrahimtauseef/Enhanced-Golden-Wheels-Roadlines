import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, CheckCircle2, Download } from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { PaginationBar } from '../components/PaginationBar';
import {
  ListRowsSkeleton,
  SkeletonBlock,
  TableSkeleton,
} from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { api, downloadFile } from '../lib/api';
import { exportToCsv } from '../lib/csv';
import {
  formatDateTimeIN,
  formatINR,
  getAdvancePercent,
  type Bid,
  type Booking,
  type EscrowEntry,
  type EscrowType,
} from '../types';

interface BidAuditItem {
  loadId: string;
  loadCode: string;
  route: string;
  budgetPaise: number;
  status: string;
  bids: Bid[];
}

type EscrowSortField = 'createdAt' | 'amountPaise' | 'type';

export function AdminEscrowPage() {
  const { pushToast } = useToast();

  const [tab, setTab] = useState<'ledger' | 'bids'>('ledger');
  const [entries, setEntries] = useState<EscrowEntry[]>([]);
  const [bidAudit, setBidAudit] = useState<BidAuditItem[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [typeFilter, setTypeFilter] = useState<'ALL' | EscrowType>('ALL');
  const [sortField, setSortField] = useState<EscrowSortField>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [ledgerPage, setLedgerPage] = useState(1);
  const [ledgerPageSize, setLedgerPageSize] = useState(10);
  const [bidsPage, setBidsPage] = useState(1);
  const [bidsPageSize, setBidsPageSize] = useState(10);

  const loadEscrow = useCallback(async () => {
    try {
      const res = await api<{
        entries: EscrowEntry[];
        bidAudit: BidAuditItem[];
        bookings: Booking[];
      }>('/admin/escrow');
      setEntries(res.entries);
      setBidAudit(res.bidAudit);
      setBookings(res.bookings);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadEscrow();
  }, [loadEscrow]);

  const handleRelease = async (bookingId: string) => {
    setBusyId(bookingId);
    try {
      await api(`/bookings/${bookingId}/release`, { method: 'POST' });
      pushToast('Remaining escrow balance released to transporter.', 'success');
      void loadEscrow();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleExportCsv = async () => {
    try {
      if (tab === 'bids') {
        const rows: Array<Array<unknown>> = [];
        for (const item of bidAudit) {
          if (item.bids.length === 0) {
            rows.push([
              item.loadCode,
              item.route,
              (item.budgetPaise / 100).toFixed(2),
              item.status,
              '',
              '',
              '',
              '',
              '',
            ]);
          } else {
            for (const b of item.bids) {
              rows.push([
                item.loadCode,
                item.route,
                (item.budgetPaise / 100).toFixed(2),
                item.status,
                b.proposedByRole,
                b.transporterName,
                (b.amountPaise / 100).toFixed(2),
                b.status,
                b.note || '',
              ]);
            }
          }
        }
        exportToCsv(
          'golden-wheels-bid-audit-trail',
          [
            'Load Code',
            'Route',
            'Budget (INR)',
            'Load Status',
            'Proposed By',
            'Transporter',
            'Bid Amount (INR)',
            'Bid Status',
            'Note',
          ],
          rows
        );
        pushToast('Bid audit trail CSV downloaded.', 'success');
        return;
      }
      await downloadFile('/admin/escrow/export', 'golden-wheels-escrow-ledger.csv');
      pushToast('Escrow ledger CSV downloaded.', 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const toggleSort = (field: EscrowSortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
    setLedgerPage(1);
  };

  const filteredEntries = useMemo(() => {
    const base = typeFilter === 'ALL' ? entries : entries.filter((e) => e.type === typeFilter);
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...base].sort((a, b) => {
      if (sortField === 'amountPaise') return (a.amountPaise - b.amountPaise) * dir;
      if (sortField === 'type') return a.type.localeCompare(b.type) * dir;
      return a.createdAt.localeCompare(b.createdAt) * dir;
    });
  }, [entries, typeFilter, sortField, sortDir]);

  const paginatedEntries = useMemo(() => {
    const start = (ledgerPage - 1) * ledgerPageSize;
    return filteredEntries.slice(start, start + ledgerPageSize);
  }, [filteredEntries, ledgerPage, ledgerPageSize]);

  const paginatedBids = useMemo(() => {
    const start = (bidsPage - 1) * bidsPageSize;
    return bidAudit.slice(start, start + bidsPageSize);
  }, [bidAudit, bidsPage, bidsPageSize]);

  const releasableBookings = bookings.filter((b) => b.advancePaid && !b.balanceReleased);

  return (
    <DashboardShell
      title="Escrow Ledger & Bid Audit"
      subtitle="Immutable financial ledger (integer paise) and complete load negotiation trails."
      actions={
        <button
          type="button"
          onClick={() => void handleExportCsv()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
        >
          <Download className="w-4 h-4" />
          <span>Export to CSV</span>
        </button>
      }
    >
      {/* Pending Balance Releases */}
      {loading ? (
        <div className="mb-6 bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-3">
          <SkeletonBlock className="h-3.5 w-52" />
          <div className="-mx-3">
            <ListRowsSkeleton rows={2} />
          </div>
        </div>
      ) : releasableBookings.length > 0 && (
        <div className="mb-6 bg-white border border-[#e0e3e6] rounded-lg p-5">
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-3">
            Bookings Holding Escrow Balance
          </div>
          <div className="divide-y divide-[#e0e3e6]">
            {releasableBookings.map((bk) => {
              const advPct = getAdvancePercent(bk);
              const balPct = Math.max(0, 100 - advPct);
              return (
              <div
                key={bk.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-0.5 text-sm">
                  <div className="font-mono font-bold text-[#001633]">{bk.code}</div>
                  <div className="text-xs sm:text-sm text-[#44474e] tabular-nums">
                    Balance ({balPct}%): {formatINR(bk.balancePaise)} · Advance ({advPct}%):{' '}
                    {formatINR(bk.advancePaise)} paid
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyId === bk.id}
                  onClick={() => void handleRelease(bk.id)}
                  className="w-full sm:w-auto h-11 sm:h-9 inline-flex items-center justify-center gap-1.5 px-3.5 rounded bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Release {balPct}% Balance</span>
                </button>
              </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tabs & Filter Bar */}
      <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
        <div className="px-4 pt-3 border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('ledger')}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer ${
                tab === 'ledger'
                  ? 'border-[#001633] text-[#001633]'
                  : 'border-transparent text-[#74777f]'
              }`}
            >
              Escrow Ledger ({entries.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('bids')}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer ${
                tab === 'bids'
                  ? 'border-[#001633] text-[#001633]'
                  : 'border-transparent text-[#74777f]'
              }`}
            >
              Bid Audit Trail ({bidAudit.length})
            </button>
          </div>

          {tab === 'ledger' && (
            <div className="flex flex-wrap items-center gap-1.5 pb-2">
              {(['ALL', 'DEPOSIT', 'RELEASE', 'REFUND'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setTypeFilter(t);
                    setLedgerPage(1);
                  }}
                  className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                    typeFilter === t
                      ? 'bg-[#001633] text-white'
                      : 'bg-[#f2f4f7] text-[#44474e] hover:text-[#001633]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          )}
        </div>

        {loading ? (
          tab === 'ledger' ? (
            <TableSkeleton columns={6} rows={6} />
          ) : (
            <ListRowsSkeleton rows={5} />
          )
        ) : tab === 'ledger' ? (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#f2f4f7] border-b border-[#e0e3e6] text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                    <th className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => toggleSort('createdAt')}
                        className="inline-flex items-center gap-1 hover:text-[#001633] cursor-pointer"
                      >
                        <span>Timestamp</span>
                        <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-3 px-3">Booking Ref</th>
                    <th className="py-3 px-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('type')}
                        className="inline-flex items-center gap-1 hover:text-[#001633] cursor-pointer"
                      >
                        <span>Type</span>
                        <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-3 px-3">Payment Ref</th>
                    <th className="py-3 px-3">Audit Note</th>
                    <th className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('amountPaise')}
                        className="inline-flex items-center gap-1 hover:text-[#001633] cursor-pointer ml-auto"
                      >
                        <span>Amount</span>
                        <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e0e3e6] text-sm">
                  {paginatedEntries.map((e) => (
                    <tr key={e.id} className="hover:bg-[#f7f9fc]">
                      <td className="py-3 px-4 text-xs text-[#44474e] tabular-nums whitespace-nowrap">
                        {formatDateTimeIN(e.createdAt)}
                      </td>
                      <td className="py-3 px-3 font-mono font-bold text-[#001633]">
                        {e.bookingCode}
                      </td>
                      <td className="py-3 px-3">
                        <StatusBadge status={e.type} />
                      </td>
                      <td className="py-3 px-3 font-mono text-xs text-[#44474e]">{e.paymentRef}</td>
                      <td className="py-3 px-3 text-xs text-[#191c1e]">{e.note}</td>
                      <td className="py-3 px-4 text-right font-semibold tabular-nums text-[#001633]">
                        {formatINR(e.amountPaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards */}
            <div className="md:hidden divide-y divide-[#e0e3e6]">
              {paginatedEntries.map((e) => (
                <div key={e.id} className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-sm text-[#001633]">
                      {e.bookingCode}
                    </span>
                    <StatusBadge status={e.type} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs text-[#44474e]">{e.paymentRef}</span>
                    <span className="font-display font-bold text-sm text-[#001633] tabular-nums">
                      {formatINR(e.amountPaise)}
                    </span>
                  </div>
                  <div className="text-xs text-[#44474e]">{e.note}</div>
                  <div className="text-[11px] text-[#74777f] tabular-nums">
                    {formatDateTimeIN(e.createdAt)}
                  </div>
                </div>
              ))}
            </div>

            <PaginationBar
              totalItems={filteredEntries.length}
              page={ledgerPage}
              pageSize={ledgerPageSize}
              onPageChange={setLedgerPage}
              onPageSizeChange={(next) => {
                setLedgerPageSize(next);
                setLedgerPage(1);
              }}
              itemLabel="ledger entries"
            />
          </>
        ) : (
          <>
            <div className="divide-y divide-[#e0e3e6]">
              {paginatedBids.map((item) => (
                <div key={item.loadId} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-xs font-bold text-[#3e608b]">
                        {item.loadCode}
                      </span>
                      <span className="ml-3 font-semibold text-[#001633]">{item.route}</span>
                    </div>
                    <div className="flex items-center gap-3 text-xs">
                      <span className="tabular-nums text-[#44474e]">
                        Budget {formatINR(item.budgetPaise)}
                      </span>
                      <StatusBadge status={item.status} />
                    </div>
                  </div>
                  {item.bids.length === 0 ? (
                    <div className="text-xs text-[#74777f]">No bids recorded on this load.</div>
                  ) : (
                    <div className="bg-[#f7f9fc] border border-[#e0e3e6] rounded divide-y divide-[#e0e3e6] text-xs">
                      {item.bids.map((b) => (
                        <div
                          key={b.id}
                          className="px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-[#001633]">{b.proposedByRole}</span>
                            <span className="text-[#44474e]"> · {b.transporterName}</span>
                            {b.note && (
                              <div className="text-[#44474e] mt-0.5 break-words">“{b.note}”</div>
                            )}
                          </div>
                          <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                            <span className="px-1.5 py-0.5 rounded bg-white border border-[#e0e3e6] text-[10px] font-bold text-[#3e608b] tabular-nums">
                              {b.advancePercent ?? 15}% Adv
                            </span>
                            <span className="font-mono font-bold tabular-nums text-[#001633]">
                              {formatINR(b.amountPaise)}
                            </span>
                            <StatusBadge status={b.status} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <PaginationBar
              totalItems={bidAudit.length}
              page={bidsPage}
              pageSize={bidsPageSize}
              onPageChange={setBidsPage}
              onPageSizeChange={(next) => {
                setBidsPageSize(next);
                setBidsPage(1);
              }}
              itemLabel="load trails"
            />
          </>
        )}
      </div>
    </DashboardShell>
  );
}

