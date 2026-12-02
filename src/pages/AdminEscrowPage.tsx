import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  Download,
  FileCheck2,
  Landmark,
  Lock,
  MessageCircle,
  Percent,
  RotateCcw,
  Settings,
  X,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { BookingWhatsAppDispatchHub } from '../components/BookingWhatsAppDispatchHub';
import { PaginationBar } from '../components/PaginationBar';
import { PaymentAccountModal } from '../components/PaymentAccountModal';
import {
  ListRowsSkeleton,
  SkeletonBlock,
  TableSkeleton,
} from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { api, downloadFile } from '../lib/api';
import { exportToCsv } from '../lib/csv';
import { buildWhatsAppHref } from '../lib/whatsapp';
import {
  formatDateTimeIN,
  formatINR,
  getAdvancePercent,
  type Bid,
  type Booking,
  type CommissionApplyBase,
  type CommissionMode,
  type EscrowEntry,
  type EscrowType,
  type PayoutAccount,
  type PlatformSettlementConfig,
  type Role,
} from '../types';

interface BidAuditItem {
  loadId: string;
  loadCode: string;
  route: string;
  budgetPaise: number;
  status: string;
  bids: Bid[];
}

interface AdminPayoutRow {
  companyId: string;
  companyName: string;
  city: string;
  kyc: string;
  role: Role;
  account: PayoutAccount | null;
}

type EscrowSortField = 'createdAt' | 'amountPaise' | 'type';

function computeCommissionPreview(
  config: PlatformSettlementConfig | null,
  bk: Booking
): { commissionPaise: number; netAdvancePaise: number; ruleLabel: string } {
  if (!config) {
    const commissionPaise = Math.round(bk.agreedPaise * 0.05);
    return {
      commissionPaise,
      netAdvancePaise: Math.max(0, bk.advancePaise - commissionPaise),
      ruleLabel: '5% of Agreed Freight',
    };
  }
  const base =
    config.commissionApplyBase === 'ADVANCE_AMOUNT' ? bk.advancePaise : bk.agreedPaise;
  const raw =
    config.commissionMode === 'FLAT'
      ? config.commissionFlatPaise
      : Math.round((base * config.commissionPercent) / 100);
  const commissionPaise = Math.max(0, Math.min(bk.advancePaise, raw));
  const netAdvancePaise = Math.max(0, bk.advancePaise - commissionPaise);
  const ruleLabel =
    config.commissionMode === 'FLAT'
      ? `Flat ${formatINR(config.commissionFlatPaise)}`
      : `${config.commissionPercent}% of ${
          config.commissionApplyBase === 'ADVANCE_AMOUNT' ? 'Advance' : 'Agreed Freight'
        }`;
  return { commissionPaise, netAdvancePaise, ruleLabel };
}

export function AdminEscrowPage() {
  const { pushToast } = useToast();

  const [tab, setTab] = useState<'ledger' | 'bids' | 'accounts'>('ledger');
  const [entries, setEntries] = useState<EscrowEntry[]>([]);
  const [bidAudit, setBidAudit] = useState<BidAuditItem[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [payoutRows, setPayoutRows] = useState<AdminPayoutRow[]>([]);
  const [config, setConfig] = useState<PlatformSettlementConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [typeFilter, setTypeFilter] = useState<'ALL' | EscrowType>('ALL');
  const [sortField, setSortField] = useState<EscrowSortField>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [ledgerPage, setLedgerPage] = useState(1);
  const [ledgerPageSize, setLedgerPageSize] = useState(10);
  const [bidsPage, setBidsPage] = useState(1);
  const [bidsPageSize, setBidsPageSize] = useState(10);

  // Commission & Collection Settings panel
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [commissionMode, setCommissionMode] = useState<CommissionMode>('PERCENT');
  const [commissionPercent, setCommissionPercent] = useState('5');
  const [commissionFlatRupees, setCommissionFlatRupees] = useState('1500');
  const [commissionApplyBase, setCommissionApplyBase] =
    useState<CommissionApplyBase>('AGREED_FREIGHT');
  const [adminUpiId, setAdminUpiId] = useState('');
  const [adminBankName, setAdminBankName] = useState('');
  const [adminAccountHolder, setAdminAccountHolder] = useState('');
  const [adminAccountNumber, setAdminAccountNumber] = useState('');
  const [adminIfsc, setAdminIfsc] = useState('');
  const [adminWhatsappPhone, setAdminWhatsappPhone] = useState('');
  const [adminSupportPhone, setAdminSupportPhone] = useState('');

  // Account linking modal & Booking Challan/Dispatch drawer
  const [editingCompany, setEditingCompany] = useState<{
    companyId: string;
    companyName: string;
    account: PayoutAccount | null;
  } | null>(null);
  const [dossierBooking, setDossierBooking] = useState<Booking | null>(null);

  const hydrateSettingsForm = useCallback((cfg: PlatformSettlementConfig) => {
    setCommissionMode(cfg.commissionMode);
    setCommissionPercent(String(cfg.commissionPercent));
    setCommissionFlatRupees(String(Math.round(cfg.commissionFlatPaise / 100)));
    setCommissionApplyBase(cfg.commissionApplyBase);
    setAdminUpiId(cfg.adminUpiId);
    setAdminBankName(cfg.adminBankName);
    setAdminAccountHolder(cfg.adminAccountHolder);
    setAdminAccountNumber('');
    setAdminIfsc(cfg.adminIfsc);
    setAdminWhatsappPhone(cfg.adminWhatsappPhone);
    setAdminSupportPhone(cfg.adminSupportPhone);
  }, []);

  const loadEscrow = useCallback(async () => {
    try {
      const [res, acctRes] = await Promise.all([
        api<{
          entries: EscrowEntry[];
          bidAudit: BidAuditItem[];
          bookings: Booking[];
          platformSettlementConfig?: PlatformSettlementConfig;
        }>('/admin/escrow'),
        api<{ items: AdminPayoutRow[] }>('/admin/payout-accounts').catch(() => null),
      ]);
      setEntries(res.entries);
      setBidAudit(res.bidAudit);
      setBookings(res.bookings);
      if (res.platformSettlementConfig) {
        setConfig(res.platformSettlementConfig);
        hydrateSettingsForm(res.platformSettlementConfig);
      }
      if (acctRes?.items) {
        setPayoutRows(acctRes.items);
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [hydrateSettingsForm, pushToast]);

  useEffect(() => {
    void loadEscrow();
  }, [loadEscrow]);

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await api<{ config: PlatformSettlementConfig }>('/admin/settlement-config', {
        method: 'PUT',
        body: JSON.stringify({
          commissionMode,
          commissionPercent: Number(commissionPercent),
          commissionFlatPaise: Math.max(0, Math.round(Number(commissionFlatRupees || '0') * 100)),
          commissionApplyBase,
          adminUpiId,
          adminBankName,
          adminAccountHolder,
          adminAccountNumber: adminAccountNumber.trim() || undefined,
          adminIfsc,
          adminWhatsappPhone,
          adminSupportPhone,
        }),
      });
      setConfig(res.config);
      hydrateSettingsForm(res.config);
      setSettingsOpen(false);
      pushToast('Golden Wheels commission & collection settings updated.', 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleReleaseAdvance = async (bookingId: string) => {
    setBusyId(`adv-${bookingId}`);
    try {
      await api(`/bookings/${bookingId}/release-advance`, { method: 'POST' });
      pushToast(
        'Factory Loading Challan verified — net advance released & Golden Wheels commission recorded.',
        'success'
      );
      void loadEscrow();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleRefundAdvance = async (bookingId: string) => {
    setBusyId(`ref-${bookingId}`);
    try {
      await api(`/bookings/${bookingId}/refund-advance`, { method: 'POST' });
      pushToast('100% Consignor advance refunded and logged in ledger.', 'success');
      void loadEscrow();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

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

  const payoutByCompanyId = useMemo(
    () => new Map(payoutRows.map((r) => [r.companyId, r])),
    [payoutRows]
  );

  const advanceHeldBookings = useMemo(
    () =>
      bookings.filter(
        (b) => b.advancePaid && !b.advanceReleased && !b.preLoadingCancelledAt
      ),
    [bookings]
  );

  const refundQueueBookings = useMemo(
    () =>
      bookings.filter(
        (b) => b.preLoadingCancelledAt && b.advancePaid && b.refundStatus !== 'REFUNDED'
      ),
    [bookings]
  );

  const releasableBookings = useMemo(
    () =>
      bookings.filter(
        (b) => b.advancePaid && !b.balanceReleased && !b.preLoadingCancelledAt
      ),
    [bookings]
  );

  return (
    <DashboardShell
      title="Admin Escrow, Commission & Payout Control"
      subtitle="Hold consignor advances until Factory Loading Challan upload, deduct Golden Wheels commission, link Bank/UPI accounts, and settle breakdown refunds."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSettingsOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#001633] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Commission &amp; Admin UPI</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Export to CSV</span>
          </button>
        </div>
      }
    >
      {/* Golden Wheels Commission & Collection Config Summary / Editor */}
      {config && (
        <div className="mb-6 bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b] flex items-center gap-1.5">
                <Percent className="w-3.5 h-3.5" />
                <span>Golden Wheels Escrow Collection &amp; Commission Rule</span>
              </div>
              <div className="text-sm font-semibold text-[#001633]">
                {config.commissionMode === 'FLAT'
                  ? `Flat ${formatINR(config.commissionFlatPaise)} per trip`
                  : `${config.commissionPercent}% of ${
                      config.commissionApplyBase === 'ADVANCE_AMOUNT'
                        ? 'Advance Escrow'
                        : 'Agreed Freight'
                    }`}{' '}
                · Admin UPI: <span className="font-mono">{config.adminUpiId}</span> ·{' '}
                {config.adminBankName} ({config.adminAccountMasked})
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSettingsOpen((prev) => !prev)}
              className="text-xs font-semibold text-[#3e608b] hover:text-[#001633] underline cursor-pointer"
            >
              {settingsOpen ? 'Hide Settings' : 'Edit Commission & Bank/UPI'}
            </button>
          </div>

          {settingsOpen && (
            <form
              onSubmit={handleSaveSettings}
              className="pt-4 border-t border-[#e0e3e6] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs"
            >
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Commission Mode
                </label>
                <select
                  value={commissionMode}
                  onChange={(e) => setCommissionMode(e.target.value as CommissionMode)}
                  className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] bg-white"
                >
                  <option value="PERCENT">Percentage (%)</option>
                  <option value="FLAT">Flat Fee (₹)</option>
                </select>
              </div>
              {commissionMode === 'PERCENT' ? (
                <>
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                      Commission % (0 – 30%)
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      max={30}
                      value={commissionPercent}
                      onChange={(e) => setCommissionPercent(e.target.value)}
                      className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                      Apply % On
                    </label>
                    <select
                      value={commissionApplyBase}
                      onChange={(e) =>
                        setCommissionApplyBase(e.target.value as CommissionApplyBase)
                      }
                      className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] bg-white"
                    >
                      <option value="AGREED_FREIGHT">Agreed Freight Value</option>
                      <option value="ADVANCE_AMOUNT">Advance Amount Only</option>
                    </select>
                  </div>
                </>
              ) : (
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                    Flat Commission (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={commissionFlatRupees}
                    onChange={(e) => setCommissionFlatRupees(e.target.value)}
                    className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] tabular-nums"
                  />
                </div>
              )}

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Admin Collection UPI ID
                </label>
                <input
                  type="text"
                  required
                  value={adminUpiId}
                  onChange={(e) => setAdminUpiId(e.target.value)}
                  className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] font-mono"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Admin Bank Name
                </label>
                <input
                  type="text"
                  required
                  value={adminBankName}
                  onChange={(e) => setAdminBankName(e.target.value)}
                  className="w-full h-10 px-2.5 rounded border border-[#c4c6cf]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Account Number (optional update, kept {config.adminAccountMasked})
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={adminAccountNumber}
                  onChange={(e) => setAdminAccountNumber(e.target.value)}
                  placeholder={`Leave blank to keep ${config.adminAccountMasked}`}
                  className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] font-mono"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Admin IFSC
                </label>
                <input
                  type="text"
                  required
                  value={adminIfsc}
                  onChange={(e) => setAdminIfsc(e.target.value.toUpperCase())}
                  className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] font-mono uppercase"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Admin WhatsApp Mobile
                </label>
                <input
                  type="tel"
                  required
                  value={adminWhatsappPhone}
                  onChange={(e) => setAdminWhatsappPhone(e.target.value)}
                  className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] font-mono"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Admin Support Phone
                </label>
                <input
                  type="tel"
                  required
                  value={adminSupportPhone}
                  onChange={(e) => setAdminSupportPhone(e.target.value)}
                  className="w-full h-10 px-2.5 rounded border border-[#c4c6cf] font-mono"
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-3 flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  className="h-9 px-3 rounded border border-[#c4c6cf] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="h-9 px-4 rounded bg-[#001633] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingSettings ? 'Saving...' : 'Save Settlement Rules'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Pre-Loading Breakdown / Cancellation Refunds Queue */}
      {!loading && refundQueueBookings.length > 0 && (
        <div className="mb-6 bg-[#fff8ed] border border-[#ffb77d] rounded-lg p-5 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.08em] text-[#9b5000]">
            <RotateCcw className="w-4 h-4" />
            <span>
              Pre-Loading Truck Breakdown Refunds Queue ({refundQueueBookings.length}) — 100% Consignor Refund
            </span>
          </div>
          <div className="divide-y divide-[#f3d4aa]">
            {refundQueueBookings.map((bk) => {
              const consignorRow = bk.load?.consignorId
                ? payoutByCompanyId.get(bk.load.consignorId)
                : undefined;
              const consignorAcct = consignorRow?.account ?? null;
              return (
                <div
                  key={`refund-${bk.id}`}
                  className="py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-[#001633]">{bk.code}</span>
                      <StatusBadge status="CANCELLED" labelOverride={bk.preLoadingCancelReason || 'CANCELLED'} />
                      <span className="font-semibold text-[#001633]">
                        {bk.load?.consignorName || 'Consignor'} ·{' '}
                        {bk.load ? `${bk.load.originCity} → ${bk.load.destCity}` : ''}
                      </span>
                    </div>
                    {bk.preLoadingCancelNote && (
                      <div className="text-[#44474e]">Note: {bk.preLoadingCancelNote}</div>
                    )}
                    <div className="text-[#44474e] tabular-nums">
                      Refund 100% Advance: <strong className="text-[#ba1a1a]">{formatINR(bk.advancePaise)}</strong> ·
                      Destination:{' '}
                      {consignorAcct ? (
                        <span className="font-mono font-semibold text-[#218653]">
                          {consignorAcct.upiId || consignorAcct.accountNumberMasked}
                        </span>
                      ) : (
                        <span className="text-[#b55f06] font-semibold">
                          No Bank/UPI linked yet
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {bk.load?.consignorId && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingCompany({
                            companyId: bk.load!.consignorId,
                            companyName: bk.load!.consignorName,
                            account: consignorAcct,
                          })
                        }
                        className="h-9 px-3 rounded border border-[#001633] bg-white text-[#001633] text-xs font-semibold cursor-pointer"
                      >
                        {consignorAcct ? 'Edit Consignor Bank/UPI' : 'Link Consignor Bank/UPI'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === `ref-${bk.id}`}
                      onClick={() => void handleRefundAdvance(bk.id)}
                      className="h-9 px-3.5 rounded bg-[#ba1a1a] hover:bg-[#93000a] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>
                        {busyId === `ref-${bk.id}`
                          ? 'Refunding...'
                          : `Refund ${formatINR(bk.advancePaise)} to Consignor`}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Advance Held by Admin (Strictly Gated on Factory Loading Challan) */}
      {!loading && advanceHeldBookings.length > 0 && (
        <div className="mb-6 bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#001633] flex items-center gap-1.5">
              <FileCheck2 className="w-4 h-4 text-[#218653]" />
              <span>
                Admin-Held Advances Waiting on Factory Loading Challan ({advanceHeldBookings.length})
              </span>
            </div>
            <span className="text-[11px] text-[#74777f]">
              Admin releases Net Advance to Transporter only after Factory Challan upload
            </span>
          </div>

          <div className="divide-y divide-[#e0e3e6]">
            {advanceHeldBookings.map((bk) => {
              const { commissionPaise, netAdvancePaise, ruleLabel } = computeCommissionPreview(
                config,
                bk
              );
              const challanUploaded = Boolean(bk.challanUploadedAt);
              const transporterRow = bk.transporterCompanyId
                ? payoutByCompanyId.get(bk.transporterCompanyId)
                : undefined;
              const transporterAcct = transporterRow?.account ?? null;
              const waHref = buildWhatsAppHref(
                transporterAcct?.whatsappNumber || bk.ownerPhone,
                `Golden Wheels Escrow (${bk.code}): ${
                  challanUploaded
                    ? `Factory Challan ${bk.challanNo || ''} received. Net advance ${formatINR(netAdvancePaise)} ready for release.`
                    : `Please ensure driver/transporter uploads the Factory Loading Challan for ${bk.code} so Admin can release ${formatINR(netAdvancePaise)} net advance.`
                }`
              );
              return (
                <div
                  key={`adv-${bk.id}`}
                  className="py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-[#001633] text-sm">{bk.code}</span>
                      {challanUploaded ? (
                        <StatusBadge
                          status="APPROVED"
                          labelOverride={`Challan ${bk.challanNo || 'Uploaded'} · Ready`}
                        />
                      ) : (
                        <StatusBadge status="PENDING" labelOverride="Waiting for Factory Challan" />
                      )}
                      {bk.load && (
                        <span className="font-semibold text-[#001633]">
                          {bk.load.originCity} → {bk.load.destCity}
                        </span>
                      )}
                    </div>
                    <div className="text-[#44474e] tabular-nums">
                      Gross Advance ({getAdvancePercent(bk)}%): <strong>{formatINR(bk.advancePaise)}</strong> ·
                      Commission ({ruleLabel}): <strong className="text-[#b55f06]">-{formatINR(commissionPaise)}</strong> ·
                      Net Release: <strong className="text-[#218653]">{formatINR(netAdvancePaise)}</strong>
                    </div>
                    <div className="text-[#44474e]">
                      Transporter Payout:{' '}
                      {transporterAcct ? (
                        <span className="font-mono font-semibold text-[#001633]">
                          {transporterAcct.companyName} ·{' '}
                          {transporterAcct.upiId || transporterAcct.accountNumberMasked}
                        </span>
                      ) : (
                        <span className="text-[#b55f06] font-semibold">
                          Transporter Bank/UPI not linked yet
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {waHref && (
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-9 px-3 rounded border border-[#a7dec0] bg-[#e6f4ec] hover:bg-[#d2eedf] text-[#218653] text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>WhatsApp</span>
                      </a>
                    )}
                    {bk.transporterCompanyId && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingCompany({
                            companyId: bk.transporterCompanyId!,
                            companyName: transporterRow?.companyName || bk.ownerContactName || 'Transporter',
                            account: transporterAcct,
                          })
                        }
                        className="h-9 px-3 rounded border border-[#c4c6cf] bg-white text-[#001633] text-xs font-semibold cursor-pointer"
                      >
                        {transporterAcct ? 'Edit Payout' : 'Link Payout'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDossierBooking(bk)}
                      className="h-9 px-3 rounded border border-[#001633] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold cursor-pointer"
                    >
                      {challanUploaded ? 'Inspect Challan & Hub' : 'Upload Challan / Hub'}
                    </button>
                    <button
                      type="button"
                      disabled={!challanUploaded || busyId === `adv-${bk.id}`}
                      onClick={() => void handleReleaseAdvance(bk.id)}
                      className={`h-9 px-3.5 rounded text-xs font-semibold inline-flex items-center gap-1.5 ${
                        challanUploaded
                          ? 'bg-[#218653] hover:bg-[#196b41] text-white cursor-pointer'
                          : 'bg-[#e0e3e6] text-[#74777f] cursor-not-allowed'
                      }`}
                    >
                      {challanUploaded ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <Lock className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {busyId === `adv-${bk.id}`
                          ? 'Releasing...'
                          : challanUploaded
                          ? `Release ${formatINR(netAdvancePaise)} Net Advance`
                          : 'Challan Required to Release'}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Pending Balance Releases (Post-POD) */}
      {loading ? (
        <div className="mb-6 bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-3">
          <SkeletonBlock className="h-3.5 w-52" />
          <div className="-mx-3">
            <ListRowsSkeleton rows={2} />
          </div>
        </div>
      ) : (
        releasableBookings.length > 0 && (
          <div className="mb-6 bg-white border border-[#e0e3e6] rounded-lg p-5">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-3">
              Bookings Holding Final POD Balance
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
                        {formatINR(bk.advancePaise)}{' '}
                        {bk.advanceReleased ? 'released' : 'held in Admin Escrow'}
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
        )
      )}

      {/* Tabs & Filter Bar */}
      <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
        <div className="px-4 pt-3 border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 overflow-x-auto">
            <button
              type="button"
              onClick={() => setTab('ledger')}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer whitespace-nowrap ${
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
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer whitespace-nowrap ${
                tab === 'bids'
                  ? 'border-[#001633] text-[#001633]'
                  : 'border-transparent text-[#74777f]'
              }`}
            >
              Bid Audit Trail ({bidAudit.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('accounts')}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 cursor-pointer whitespace-nowrap ${
                tab === 'accounts'
                  ? 'border-[#001633] text-[#001633]'
                  : 'border-transparent text-[#74777f]'
              }`}
            >
              Bank &amp; UPI Accounts ({payoutRows.length})
            </button>
          </div>

          {tab === 'ledger' && (
            <div className="flex flex-wrap items-center gap-1.5 pb-2">
              {(['ALL', 'DEPOSIT', 'RELEASE', 'FEE', 'REFUND'] as const).map((t) => (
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
        ) : tab === 'bids' ? (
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
        ) : (
          <div className="divide-y divide-[#e0e3e6]">
            {payoutRows.map((row) => (
              <div
                key={row.companyId}
                className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#f7f9fc]"
              >
                <div className="space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm text-[#001633]">
                      {row.companyName}
                    </span>
                    <StatusBadge status={row.role} />
                    <StatusBadge status={row.kyc} />
                  </div>
                  <div className="text-[#44474e]">{row.city}</div>
                  {row.account ? (
                    <div className="font-mono text-[#001633] flex flex-wrap gap-3">
                      {row.account.upiId && <span>UPI: {row.account.upiId}</span>}
                      {row.account.accountNumberMasked && (
                        <span>
                          Bank: {row.account.bankName || 'Linked'} ·{' '}
                          {row.account.accountNumberMasked} ({row.account.ifsc})
                        </span>
                      )}
                      {row.account.whatsappNumber && (
                        <span>WA: {row.account.whatsappNumber}</span>
                      )}
                    </div>
                  ) : (
                    <div className="text-[#b55f06] font-medium flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>No Bank Account or UPI linked yet</span>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setEditingCompany({
                      companyId: row.companyId,
                      companyName: row.companyName,
                      account: row.account,
                    })
                  }
                  className="h-10 px-3.5 rounded-lg border border-[#001633] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Landmark className="w-3.5 h-3.5" />
                  <span>{row.account ? 'Edit Bank / UPI' : 'Link Bank / UPI'}</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Admin Link/Edit Company Bank & UPI Modal */}
      {editingCompany && (
        <PaymentAccountModal
          open={Boolean(editingCompany)}
          onClose={() => setEditingCompany(null)}
          title={`Link Bank / UPI · ${editingCompany.companyName}`}
          subtitle="Verified directly by Golden Wheels Admin for escrow payouts or pre-loading refunds."
          targetCompanyId={editingCompany.companyId}
          targetCompanyName={editingCompany.companyName}
          initialAccount={editingCompany.account}
          onSaved={() => {
            setEditingCompany(null);
            void loadEscrow();
          }}
        />
      )}

      {/* Admin Booking Challan & Multi-Party Dispatch Modal */}
      {dossierBooking && (
        <div
          className="fixed inset-0 z-50 bg-[#001633]/65 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#e0e3e6] rounded-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="sticky top-0 z-10 px-5 py-3.5 border-b border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-between">
              <div className="font-display text-base font-bold text-[#001633]">
                Challan &amp; Dispatch Dossier · {dossierBooking.code}
              </div>
              <button
                type="button"
                onClick={() => setDossierBooking(null)}
                aria-label="Close booking dossier"
                className="p-1.5 rounded hover:bg-[#e0e3e6] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5">
              <BookingWhatsAppDispatchHub
                bookingId={dossierBooking.id}
                viewerRole="ADMIN"
                onUpdated={() => void loadEscrow()}
              />
            </div>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}
