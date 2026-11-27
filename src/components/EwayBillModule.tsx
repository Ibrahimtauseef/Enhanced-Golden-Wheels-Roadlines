import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Link2Off,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  formatDateIN,
  formatDateTimeIN,
  type EwayBillStatus,
  type Load,
} from '../types';
import { StatusBadge } from './StatusBadge';
import { useToast } from './ToastContext';

function formatEbnDisplay(ebn?: string): string {
  if (!ebn) return '—';
  const clean = ebn.replace(/\s+/g, '');
  if (/^\d{12}$/.test(clean)) {
    return `${clean.slice(0, 4)} ${clean.slice(4, 8)} ${clean.slice(8, 12)}`;
  }
  return clean;
}

function getEffectiveStatus(load: Load): EwayBillStatus {
  if (!load.ewayBillNumber) return 'NOT_LINKED';
  return load.ewayBillStatus ?? 'PENDING_VALIDATION';
}

export function EwayBillModule({
  load,
  canEdit,
  onUpdated,
  compact = false,
}: {
  load: Load;
  canEdit: boolean;
  onUpdated: (updated: Load) => void;
  compact?: boolean;
}) {
  const { pushToast } = useToast();
  const [ebnInput, setEbnInput] = useState(load.ewayBillNumber || '');
  const [validUntilInput, setValidUntilInput] = useState(
    load.ewayBillValidUntil ? load.ewayBillValidUntil.slice(0, 10) : ''
  );
  const [busyAction, setBusyAction] = useState<'validate' | 'pending' | 'revalidate' | 'unlink' | null>(
    null
  );

  useEffect(() => {
    setEbnInput(load.ewayBillNumber || '');
    setValidUntilInput(load.ewayBillValidUntil ? load.ewayBillValidUntil.slice(0, 10) : '');
  }, [load.id, load.ewayBillNumber, load.ewayBillValidUntil]);

  const status = getEffectiveStatus(load);

  const handleLink = async (e: React.FormEvent, validateNow: boolean) => {
    e.preventDefault();
    const trimmed = ebnInput.replace(/[\s-]+/g, '').trim();
    if (!trimmed) {
      pushToast('Enter a 12-digit E-Way Bill number to link.', 'error');
      return;
    }
    setBusyAction(validateNow ? 'validate' : 'pending');
    try {
      const res = await api<{ load: Load }>(`/loads/${load.id}/eway-bill`, {
        method: 'PATCH',
        body: JSON.stringify({
          ewayBillNumber: trimmed,
          validUntil: validUntilInput || undefined,
          validateNow,
        }),
      });
      onUpdated(res.load);
      if (res.load.ewayBillStatus === 'VALIDATED') {
        pushToast(`E-Way Bill ${formatEbnDisplay(res.load.ewayBillNumber)} linked & validated.`, 'success');
      } else if (res.load.ewayBillStatus === 'INVALID') {
        pushToast(res.load.ewayBillNote || 'E-Way Bill format invalid.', 'error');
      } else if (res.load.ewayBillStatus === 'EXPIRED') {
        pushToast('E-Way Bill linked, but validity period is expired.', 'error');
      } else {
        pushToast('E-Way Bill saved as pending validation.', 'info');
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevalidate = async () => {
    setBusyAction('revalidate');
    try {
      const res = await api<{ load: Load }>(`/loads/${load.id}/eway-bill/validate`, {
        method: 'POST',
      });
      onUpdated(res.load);
      if (res.load.ewayBillStatus === 'VALIDATED') {
        pushToast(`E-Way Bill ${formatEbnDisplay(res.load.ewayBillNumber)} validated.`, 'success');
      } else {
        pushToast(res.load.ewayBillNote || 'Validation completed with warnings.', 'error');
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUnlink = async () => {
    setBusyAction('unlink');
    try {
      const res = await api<{ load: Load }>(`/loads/${load.id}/eway-bill`, {
        method: 'PATCH',
        body: JSON.stringify({ unlink: true }),
      });
      setEbnInput('');
      setValidUntilInput('');
      onUpdated(res.load);
      pushToast('E-Way Bill unlinked from load.', 'info');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const statusToneBox =
    status === 'VALIDATED'
      ? 'bg-[#e6f4ec]/60 border-[#a7dec0]'
      : status === 'INVALID' || status === 'EXPIRED'
      ? 'bg-[#ffdad6]/40 border-[#f2b8b5]'
      : status === 'PENDING_VALIDATION'
      ? 'bg-[#fff3e6]/60 border-[#ffb77d]'
      : 'bg-[#f7f9fc] border-[#e0e3e6]';

  const statusHelperIcon =
    status === 'VALIDATED' ? (
      <CheckCircle2 className="w-4 h-4 text-[#218653] shrink-0 mt-0.5" aria-hidden="true" />
    ) : status === 'INVALID' || status === 'EXPIRED' ? (
      <XCircle className="w-4 h-4 text-[#ba1a1a] shrink-0 mt-0.5" aria-hidden="true" />
    ) : status === 'PENDING_VALIDATION' ? (
      <AlertTriangle className="w-4 h-4 text-[#b55f06] shrink-0 mt-0.5" aria-hidden="true" />
    ) : (
      <Clock className="w-4 h-4 text-[#74777f] shrink-0 mt-0.5" aria-hidden="true" />
    );

  return (
    <div
      className={`bg-white border border-[#e0e3e6] rounded-lg ${
        compact ? 'p-4 space-y-3' : 'p-5 space-y-4'
      } print-avoid-break`}
    >
      {/* Header + Status Indicator */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#e0e3e6]">
        <div className="min-w-0">
          <h3 className="font-display text-sm sm:text-base font-bold text-[#001633] flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-[#3e608b] shrink-0" aria-hidden="true" />
            <span>GST E-Way Bill Compliance</span>
          </h3>
          <p className="text-xs text-[#44474e] mt-0.5">
            Link 12-digit NIC E-Way Bill reference for {load.code} ({load.originCity} → {load.destCity}).
          </p>
        </div>
        <StatusBadge status={status} />
      </div>

      {/* Current Linked Summary & Validation Indicator */}
      <div className={`p-3 rounded-lg border ${statusToneBox} space-y-2`}>
        <div className="flex items-start gap-2.5">
          {statusHelperIcon}
          <div className="flex-1 min-w-0 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#001633]">
                {load.ewayBillNumber ? (
                  <span className="font-mono text-sm font-bold tracking-wide tabular-nums">
                    EBN {formatEbnDisplay(load.ewayBillNumber)}
                  </span>
                ) : (
                  'No E-Way Bill linked yet'
                )}
              </span>
              {load.ewayBillValidUntil && (
                <span className="text-xs text-[#44474e] tabular-nums">
                  Valid until <strong className="text-[#001633]">{formatDateIN(load.ewayBillValidUntil)}</strong>
                </span>
              )}
            </div>

            <p className="text-xs text-[#44474e]">
              {load.ewayBillNote ||
                (status === 'NOT_LINKED'
                  ? 'Consignor can link an existing 12-digit GST NIC E-Way Bill now or before vehicle dispatch.'
                  : 'Validation status recorded on load compliance ledger.')}
            </p>

            {(load.ewayBillCheckedAt || load.ewayBillSource) && (
              <div className="text-[11px] text-[#74777f] flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                {load.ewayBillSource && <span>{load.ewayBillSource}</span>}
                {load.ewayBillCheckedAt && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Checked {formatDateTimeIN(load.ewayBillCheckedAt)}</span>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Consignor Input & Validation Controls */}
      {canEdit && (
        <form onSubmit={(e) => void handleLink(e, true)} className="space-y-3 no-print">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-7">
              <label
                htmlFor={`ebn-input-${load.id}`}
                className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1"
              >
                E-Way Bill Number (12-digit GST EBN)
              </label>
              <input
                id={`ebn-input-${load.id}`}
                type="text"
                inputMode="numeric"
                maxLength={20}
                value={ebnInput}
                onChange={(e) => setEbnInput(e.target.value)}
                placeholder="e.g. 341008472915"
                className="w-full h-11 sm:h-10 px-3 rounded border border-[#c4c6cf] bg-white text-sm font-mono tabular-nums text-[#001633]"
              />
            </div>

            <div className="sm:col-span-5">
              <label
                htmlFor={`ebn-valid-${load.id}`}
                className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1"
              >
                Valid Until (Optional)
              </label>
              <input
                id={`ebn-valid-${load.id}`}
                type="date"
                value={validUntilInput}
                onChange={(e) => setValidUntilInput(e.target.value)}
                className="w-full h-11 sm:h-10 px-3 rounded border border-[#c4c6cf] bg-white text-xs tabular-nums text-[#191c1e]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={busyAction !== null}
              className="inline-flex items-center justify-center gap-1.5 h-11 sm:h-9 px-4 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#ffb77d]" aria-hidden="true" />
              <span>
                {busyAction === 'validate'
                  ? 'Validating...'
                  : load.ewayBillNumber
                  ? 'Update & Validate'
                  : 'Link & Validate E-Way Bill'}
              </span>
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={(e) => void handleLink(e, false)}
              className="inline-flex items-center justify-center gap-1.5 h-11 sm:h-9 px-3.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <Clock className="w-3.5 h-3.5 text-[#44474e]" aria-hidden="true" />
              <span>{busyAction === 'pending' ? 'Saving...' : 'Save as Pending'}</span>
            </button>

            {load.ewayBillNumber && (
              <>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleRevalidate()}
                  className="inline-flex items-center justify-center gap-1.5 h-11 sm:h-9 px-3 rounded-lg border border-[#afc7f3] bg-[#f7f9fc] hover:bg-[#d5e3ff]/40 text-[#001633] text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-[#3e608b]" aria-hidden="true" />
                  <span>{busyAction === 'revalidate' ? 'Checking...' : 'Re-validate'}</span>
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleUnlink()}
                  className="inline-flex items-center justify-center gap-1.5 h-11 sm:h-9 px-3 rounded-lg border border-[#f2b8b5] text-[#ba1a1a] hover:bg-[#ffdad6]/40 text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                >
                  <Link2Off className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{busyAction === 'unlink' ? 'Removing...' : 'Unlink'}</span>
                </button>
              </>
            )}
          </div>

          <div className="text-[11px] text-[#74777f]">
            Sandbox validation checks 12-digit GST NIC format &amp; Rule 138 corridor validity ({load.distanceKm} km); ready for live NIC GSP API integration.
          </div>
        </form>
      )}
    </div>
  );
}
