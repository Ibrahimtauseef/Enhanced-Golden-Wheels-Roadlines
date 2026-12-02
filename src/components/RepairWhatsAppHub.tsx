import React, { useState } from 'react';
import {
  Check,
  Copy,
  MessageCircle,
  Phone,
  Send,
  ShieldCheck,
  Truck,
  UserCheck,
  Wrench,
} from 'lucide-react';
import { api } from '../lib/api';
import { buildTelHref, buildWhatsAppHref, formatRupeesText } from '../lib/whatsapp';
import type { RepairRequest } from '../types';
import { useToast } from './ToastContext';

interface DispatchMessageEntry {
  role: 'OWNER' | 'DRIVER' | 'SERVICE_PROVIDER' | 'ADMIN';
  name: string;
  phone: string;
  message: string;
}

export function RepairWhatsAppHub({
  repair,
  canGenerateServerDispatch = true,
}: {
  repair: RepairRequest;
  canGenerateServerDispatch?: boolean;
}) {
  const { pushToast } = useToast();
  const [serverMessages, setServerMessages] = useState<Record<string, DispatchMessageEntry> | null>(
    null
  );
  const [loading, setLoading] = useState(false);
  const [copiedRole, setCopiedRole] = useState<string | null>(null);

  const fallbackMessages = buildFallbackMessages(repair);
  const messages = serverMessages ?? fallbackMessages;

  const handleGenerateDispatch = async () => {
    if (!canGenerateServerDispatch) return;
    setLoading(true);
    try {
      const res = await api<{
        messages: Record<string, DispatchMessageEntry>;
      }>(`/service-connect/repairs/${repair.id}/whatsapp-dispatch`, {
        method: 'POST',
      });
      setServerMessages(res.messages);
      pushToast(`WhatsApp & call dispatch brief logged for ${repair.code}`, 'success');
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Could not log WhatsApp dispatch brief',
        'error'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async (role: string, message: string) => {
    try {
      await navigator.clipboard.writeText(message);
      setCopiedRole(role);
      pushToast('Copied WhatsApp dispatch brief to clipboard', 'info');
      window.setTimeout(() => setCopiedRole(null), 1800);
    } catch {
      pushToast('Clipboard unavailable in this browser context', 'error');
    }
  };

  const partyMeta: Array<{
    key: 'owner' | 'driver' | 'provider' | 'admin';
    title: string;
    subtitle: string;
    badge: string;
    icon: React.ReactNode;
  }> = [
    {
      key: 'owner',
      title: 'Truck Owner / Fleet',
      subtitle: 'Full status, workshop details & commercial total',
      badge: 'Full Commercial',
      icon: <Truck className="w-4 h-4 text-[#001633]" />,
    },
    {
      key: 'driver',
      title: 'Assigned Driver',
      subtitle: 'Workshop address, map pin & helpline (zero pricing)',
      badge: 'Ops Only · No Cost',
      icon: <UserCheck className="w-4 h-4 text-[#218653]" />,
    },
    {
      key: 'provider',
      title: 'Workshop / Mechanic',
      subtitle: 'Breakdown GPS pin, truck reg & driver contact',
      badge: 'Dispatch Brief',
      icon: <Wrench className="w-4 h-4 text-[#9e5305]" />,
    },
    {
      key: 'admin',
      title: 'GWR Admin Control',
      subtitle: 'Escalation log, SLA monitoring & ticket ref',
      badge: 'Audit Desk',
      icon: <ShieldCheck className="w-4 h-4 text-[#3e608b]" />,
    },
  ];

  return (
    <div className="bg-white border border-[#e0e3e6] rounded-xl overflow-hidden">
      <div className="px-4 py-3 bg-[#f7f9fc] border-b border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
            WhatsApp &amp; Direct Call Dispatch Hub
          </div>
          <p className="text-xs text-[#44474e] mt-0.5">
            Role-curtailed repair coordination for {repair.vehicleRegNo} ({repair.code}).
          </p>
        </div>
        {canGenerateServerDispatch && (
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleGenerateDispatch()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#218653] hover:bg-[#196b41] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{loading ? 'Logging Dispatch...' : 'Log & Refresh Briefs'}</span>
          </button>
        )}
      </div>

      <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
        {partyMeta.map((party) => {
          const entry = messages[party.key];
          if (!entry) return null;
          const waHref = buildWhatsAppHref(entry.phone, entry.message);
          const telHref = buildTelHref(entry.phone);

          return (
            <div
              key={party.key}
              className="border border-[#e0e3e6] rounded-lg p-3 bg-[#fcfcfd] flex flex-col justify-between gap-2.5"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-7 h-7 rounded-md bg-[#eef2f6] flex items-center justify-center shrink-0">
                      {party.icon}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#001633] truncate">
                        {party.title} · {entry.name || 'Assigned'}
                      </div>
                      <div className="text-[11px] text-[#74777f] truncate">{party.subtitle}</div>
                    </div>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#f2f4f7] text-[#44474e] shrink-0">
                    {party.badge}
                  </span>
                </div>

                <div className="font-mono text-[11px] text-[#44474e] tabular-nums">
                  Mobile: {entry.phone || 'Not linked'}
                </div>

                <pre className="text-[11px] leading-relaxed text-[#191c1e] bg-white border border-[#e0e3e6] rounded-md p-2 whitespace-pre-wrap font-sans max-h-28 overflow-y-auto">
                  {entry.message}
                </pre>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {waHref ? (
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Send WhatsApp</span>
                  </a>
                ) : (
                  <span className="text-[11px] text-[#74777f]">No WhatsApp mobile on file</span>
                )}

                {telHref && (
                  <a
                    href={telHref}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>Call</span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => void handleCopy(party.key, entry.message)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#e0e3e6] bg-white hover:bg-[#f2f4f7] text-[#44474e] text-xs font-medium cursor-pointer ml-auto"
                >
                  {copiedRole === party.key ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#218653]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function buildFallbackMessages(repair: RepairRequest): Record<string, DispatchMessageEntry> {
  const workshopLoc = repair.providerAddress || repair.breakdownLocationLabel;
  const approvedTotalPaise = repair.estimates
    .filter((e) => e.status === 'APPROVED')
    .reduce((acc, e) => acc + e.totalPaise, 0);
  const commercialStr = repair.pricingHiddenForRole
    ? 'Restricted'
    : repair.invoice
    ? formatRupeesText(repair.invoice.grandTotalPaise)
    : approvedTotalPaise > 0
    ? formatRupeesText(approvedTotalPaise)
    : 'Estimate Pending';

  return {
    owner: {
      role: 'OWNER',
      name: repair.ownerName,
      phone: repair.ownerPhone || '',
      message: [
        `*GWR SERVICE CONNECT REPAIR BRIEF* (${repair.code})`,
        `Truck: ${repair.vehicleRegNo} (${repair.vehicleCategory})`,
        `Status: ${repair.status.replace(/_/g, ' ')} · Urgency: ${repair.urgency}`,
        `Breakdown Location: ${repair.breakdownLocationLabel}`,
        `Issue: ${repair.issueSummary}`,
        `Assigned Workshop: ${repair.providerName || 'Unassigned'}${
          repair.providerPhone ? ` (${repair.providerPhone})` : ''
        }`,
        `Commercial Total: ${commercialStr}`,
      ].join('\n'),
    },
    driver: {
      role: 'DRIVER',
      name: repair.driverName || 'Assigned Driver',
      phone: repair.driverPhone || '',
      message: [
        `*GWR ROAD ASSISTANCE ALERT* (${repair.code})`,
        `Truck: ${repair.vehicleRegNo}`,
        `Status: ${repair.status.replace(/_/g, ' ')}`,
        `Workshop: ${repair.providerName || 'Assigning nearest bay'}`,
        `Workshop Address: ${workshopLoc}`,
        repair.providerPhone ? `Workshop Helpline: ${repair.providerPhone}` : '',
        repair.providerLat != null && repair.providerLng != null
          ? `Maps Pin: https://maps.google.com/?q=${repair.providerLat},${repair.providerLng}`
          : '',
      ]
        .filter(Boolean)
        .join('\n'),
    },
    provider: {
      role: 'SERVICE_PROVIDER',
      name: repair.providerName || 'Workshop',
      phone: repair.providerWhatsapp || repair.providerPhone || '',
      message: [
        `*GWR SERVICE DISPATCH* (${repair.code})`,
        `Vehicle: ${repair.vehicleRegNo} (${repair.vehicleCategory})`,
        `Location: ${repair.breakdownLocationLabel}`,
        repair.breakdownLat != null && repair.breakdownLng != null
          ? `Breakdown GPS: https://maps.google.com/?q=${repair.breakdownLat},${repair.breakdownLng}`
          : '',
        `Driver: ${repair.driverName || 'Assigned Driver'}${
          repair.driverPhone ? ` (${repair.driverPhone})` : ''
        }`,
        `Reported Issue: ${repair.issueSummary}`,
      ]
        .filter(Boolean)
        .join('\n'),
    },
    admin: {
      role: 'ADMIN',
      name: 'GWR Admin Control',
      phone: '',
      message: `GWR Service Connect ${repair.code} · ${repair.vehicleRegNo} · ${repair.status} · ${repair.breakdownLocationLabel}`,
    },
  };
}
