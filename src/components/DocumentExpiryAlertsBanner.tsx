import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  BellRing,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../lib/api';
import { Link } from '../lib/router';
import { formatDateIN, type ExpiryAlertItem, type ExpiryAlertsResponse } from '../types';
import { useToast } from './ToastContext';

export function DocumentExpiryAlertsBanner({
  scope = 'ALL',
  compact = false,
  refreshKey,
}: {
  scope?: 'ALL' | 'VEHICLE' | 'DRIVER';
  compact?: boolean;
  refreshKey?: string | number;
}) {
  const { pushToast } = useToast();
  const [data, setData] = useState<ExpiryAlertsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const loadAlerts = useCallback(async () => {
    try {
      const res = await api<ExpiryAlertsResponse>('/compliance/expiry-alerts?windowDays=30');
      setData(res);
    } catch {
      // Non-blocking compliance banner
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts, refreshKey]);

  const scopedAlerts = useMemo(() => {
    if (!data) return [];
    if (scope === 'DRIVER') {
      return data.alerts.filter((a) => a.entityKind === 'DRIVER' || a.docType === 'DL');
    }
    if (scope === 'VEHICLE') {
      return data.alerts.filter((a) => a.entityKind !== 'DRIVER' && a.docType !== 'DL');
    }
    return data.alerts;
  }, [data, scope]);

  const counts = useMemo(() => {
    return {
      total: scopedAlerts.length,
      expired: scopedAlerts.filter((a) => a.severity === 'EXPIRED').length,
      critical: scopedAlerts.filter((a) => a.severity === 'CRITICAL').length,
      warning: scopedAlerts.filter((a) => a.severity === 'WARNING').length,
    };
  }, [scopedAlerts]);

  const handleSyncNotifications = async () => {
    setSyncing(true);
    try {
      const out = await api<{ createdCount: number; totalAlerts: number }>(
        '/compliance/expiry-alerts/notify',
        { method: 'POST', body: JSON.stringify({ windowDays: 30 }) }
      );
      pushToast(
        out.createdCount > 0
          ? `Sent ${out.createdCount} compliance expiry notification(s) to alerts inbox.`
          : 'All expiring documents already synced to notifications today.',
        'success'
      );
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSyncing(false);
    }
  };

  if (loading || !data) return null;

  if (counts.total === 0) {
    if (compact) return null;
    return (
      <div className="mb-6 bg-[#e6f4ec]/55 border border-[#a7dec0] rounded-lg px-4 py-3 flex items-center gap-2.5 text-xs text-[#218653]">
        <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="font-semibold">
          All National Permits, Driver DLs, Insurance, and PUC certificates are valid beyond 30 days.
        </span>
      </div>
    );
  }

  const hasExpired = counts.expired > 0;
  const visibleRows: ExpiryAlertItem[] = expanded ? scopedAlerts.slice(0, compact ? 4 : 8) : [];

  return (
    <section
      className={`mb-6 rounded-lg border overflow-hidden ${
        hasExpired
          ? 'bg-[#fff7f6] border-[#f2b8b5]'
          : 'bg-[#fff9f2] border-[#ffb77d]'
      }`}
      aria-label="Document expiry alerts"
    >
      <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          {hasExpired ? (
            <AlertOctagon className="w-5 h-5 text-[#ba1a1a] shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-[#da7912] shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-sm font-bold text-[#001633]">
                {scope === 'DRIVER'
                  ? 'Driver DL Expiry Alerts'
                  : 'Compliance Document Expiry Alerts'}
              </h2>
              <span className="text-xs text-[#44474e] tabular-nums">
                {counts.expired > 0 && (
                  <strong className="text-[#ba1a1a]">{counts.expired} expired</strong>
                )}
                {counts.expired > 0 && (counts.critical > 0 || counts.warning > 0) && ' · '}
                {counts.critical > 0 && (
                  <strong className="text-[#b55f06]">{counts.critical} within 7d</strong>
                )}
                {counts.critical > 0 && counts.warning > 0 && ' · '}
                {counts.warning > 0 && (
                  <span className="font-semibold text-[#44474e]">{counts.warning} within 30d</span>
                )}
              </span>
            </div>
            <p className="text-xs text-[#44474e] mt-0.5">
              Renew expiring Permits, Sarathi DLs, Insurance, and PUC certificates to avoid dispatch blocks.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSyncNotifications()}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <BellRing className="w-3.5 h-3.5 text-[#3e608b]" aria-hidden="true" />
            <span>{syncing ? 'Syncing...' : 'Notify Desk'}</span>
          </button>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
          >
            <span>{expanded ? 'Hide' : `View (${counts.total})`}</span>
            {expanded ? (
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {expanded && visibleRows.length > 0 && (
        <div className="bg-white border-t border-[#e0e3e6] divide-y divide-[#e0e3e6]">
          {visibleRows.map((alert) => {
            const isExpired = alert.severity === 'EXPIRED';
            const isCritical = alert.severity === 'CRITICAL';
            const countdownLabel = isExpired
              ? `Expired ${Math.abs(alert.daysRemaining)}d ago`
              : alert.daysRemaining === 0
              ? 'Expires today'
              : `${alert.daysRemaining}d left`;

            return (
              <div
                key={alert.id}
                className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-[#f7f9fc]"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`inline-flex items-center gap-1 font-bold uppercase tracking-wide text-[11px] ${
                        isExpired
                          ? 'text-[#ba1a1a]'
                          : isCritical
                          ? 'text-[#b55f06]'
                          : 'text-[#3e608b]'
                      }`}
                    >
                      {isExpired ? (
                        <AlertOctagon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span>{alert.severity}</span>
                    </span>
                    <span className="text-[#c4c6cf]" aria-hidden="true">·</span>
                    <span className="font-semibold text-[#001633]">{alert.title}</span>
                    <span className="text-[#c4c6cf]" aria-hidden="true">·</span>
                    <span className="font-mono text-[11px] text-[#44474e]">{alert.docType}</span>
                  </div>
                  <div className="text-[11px] text-[#44474e] tabular-nums">
                    {alert.subjectLabel} · {alert.companyName} · Valid until{' '}
                    <strong className="text-[#001633]">{formatDateIN(alert.expiresAt)}</strong> (
                    <span className={isExpired ? 'font-bold text-[#ba1a1a]' : 'font-semibold text-[#b55f06]'}>
                      {countdownLabel}
                    </span>
                    )
                  </div>
                </div>

                <Link
                  to={alert.actionUrl}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#001633] text-[#001633] hover:bg-[#f2f4f7] text-xs font-semibold whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  <span>Renew / Review</span>
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </Link>
              </div>
            );
          })}
          {scopedAlerts.length > visibleRows.length && (
            <div className="px-4 py-2 text-[11px] text-[#44474e] bg-[#f7f9fc] tabular-nums">
              Showing {visibleRows.length} of {scopedAlerts.length} compliance expiry items.
            </div>
          )}
        </div>
      )}
    </section>
  );
}
