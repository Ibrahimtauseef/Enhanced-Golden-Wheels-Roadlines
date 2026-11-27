import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  BadgeCheck,
  ChevronUp,
  FileCheck2,
  FileText,
  Gavel,
  LayoutDashboard,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { useRouter } from '../lib/router';

interface AdminCounts {
  kycQueue: number;
  disputesOpen: number;
}

export function AdminQuickMenu() {
  const { user } = useAuth();
  const { path, navigate } = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState<AdminCounts | null>(null);

  const isAdmin = user?.role === 'ADMIN';

  const loadCounts = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await api<{ kpis: AdminCounts }>('/admin/overview');
      setCounts({
        kycQueue: res.kpis.kycQueue ?? 0,
        disputesOpen: res.kpis.disputesOpen ?? 0,
      });
    } catch {
      // ignore transient background fetch errors
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) {
      setCounts(null);
      setOpen(false);
      return;
    }
    void loadCounts();
    const es = new EventSource('/api/events');
    es.addEventListener('notification:new', () => void loadCounts());
    es.addEventListener('booking:updated', () => void loadCounts());
    return () => es.close();
  }, [isAdmin, loadCounts]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!isAdmin) return null;

  const totalAlerts = (counts?.kycQueue ?? 0) + (counts?.disputesOpen ?? 0);

  const primaryActions = [
    {
      label: 'Admin Overview',
      sub: 'Command desk & governance audit trail',
      to: '/admin',
      icon: <LayoutDashboard className="w-4 h-4 shrink-0" />,
      badge: null as number | null,
      badgeTone: 'neutral' as const,
    },
    {
      label: 'KYC Audits',
      sub: 'Documents, Vahan RC & Sarathi DL queue',
      to: '/admin/kyc',
      icon: <ShieldCheck className="w-4 h-4 shrink-0" />,
      badge: counts?.kycQueue ?? null,
      badgeTone: 'amber' as const,
    },
    {
      label: 'Dispute Management',
      sub: 'Mediation rulings & escrow holds',
      to: '/admin/disputes',
      icon: <Gavel className="w-4 h-4 shrink-0" />,
      badge: counts?.disputesOpen ?? null,
      badgeTone: 'red' as const,
    },
  ];

  const secondaryActions = [
    {
      label: 'Document Mgmt',
      to: '/admin/documents',
      icon: <FileCheck2 className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      label: 'Bulk Fleet',
      to: '/admin/fleet',
      icon: <BadgeCheck className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      label: 'Escrow Ledger',
      to: '/admin/escrow',
      icon: <Wallet className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      label: 'Archive ZIP',
      to: '/admin/archive',
      icon: <Archive className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      label: 'Clearance Cert',
      to: '/admin/certificates/GW-BATCH-2026-11',
      icon: <FileText className="w-3.5 h-3.5 shrink-0" />,
    },
  ];

  const goTo = (to: string) => {
    setOpen(false);
    navigate(to);
  };

  return (
    <div
      ref={containerRef}
      className="fixed right-4 sm:right-6 bottom-20 lg:bottom-6 z-40 flex flex-col items-end gap-2.5 no-print"
    >
      {open && (
        <div
          role="dialog"
          aria-label="Admin quick navigation menu"
          className="w-[calc(100vw-2rem)] sm:w-80 bg-white border border-[#e0e3e6] rounded-xl shadow-2xl overflow-hidden"
        >
          <div className="px-4 py-3 bg-[#001633] text-white flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck className="w-4 h-4 text-[#a7dec0] shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-xs font-bold tracking-tight truncate">
                  Admin Quick Switcher
                </div>
                <div className="text-[11px] text-[#afc7f3] truncate">
                  Authorized Governance Shortcuts
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close admin quick switcher"
              className="p-1 rounded text-[#d5e3ff] hover:text-white hover:bg-[#102b4e] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-2.5 space-y-1.5">
            {primaryActions.map((item) => {
              const active =
                item.to === '/admin'
                  ? path === '/admin'
                  : path === item.to || path.startsWith(`${item.to}/`);
              return (
                <button
                  key={item.to}
                  type="button"
                  onClick={() => goTo(item.to)}
                  className={`w-full px-3 py-2.5 rounded-lg text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#d5e3ff] text-[#001633]'
                      : 'hover:bg-[#f7f9fc] text-[#191c1e]'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="mt-0.5 text-[#001633]">{item.icon}</span>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#001633] truncate">{item.label}</div>
                      <div className="text-[11px] text-[#44474e] truncate">{item.sub}</div>
                    </div>
                  </div>
                  {item.badge !== null && item.badge > 0 && (
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-bold tabular-nums shrink-0 ${
                        item.badgeTone === 'red'
                          ? 'bg-[#ffdad6] text-[#ba1a1a]'
                          : 'bg-[#fff3e6] text-[#b55f06]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="px-3 py-2.5 border-t border-[#e0e3e6] bg-[#f7f9fc]">
            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f] mb-2">
              More Governance Tools
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {secondaryActions.map((item) => {
                const active = path === item.to || path.startsWith(`${item.to}/`);
                return (
                  <button
                    key={item.to}
                    type="button"
                    onClick={() => goTo(item.to)}
                    className={`px-2.5 py-2 rounded-lg border text-left flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#d5e3ff] border-[#3e608b] text-[#001633]'
                        : 'bg-white border-[#e0e3e6] text-[#191c1e] hover:border-[#001633]'
                    }`}
                  >
                    <span className="text-[#3e608b]">{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void loadCounts();
        }}
        aria-expanded={open}
        aria-label="Toggle Admin quick navigation menu"
        className="inline-flex items-center gap-2 h-11 px-4 rounded-xl bg-[#001633] hover:bg-[#102b4e] text-white border border-[#3e608b] shadow-lg text-xs font-semibold cursor-pointer transition-colors"
      >
        <ShieldCheck className="w-4 h-4 text-[#a7dec0] shrink-0" aria-hidden="true" />
        <span>Admin Menu</span>
        {totalAlerts > 0 && (
          <span className="px-1.5 py-0.5 rounded bg-[#da7912] text-white text-[10px] font-bold tabular-nums">
            {totalAlerts}
          </span>
        )}
        <ChevronUp
          className={`w-3.5 h-3.5 text-[#afc7f3] transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>
    </div>
  );
}
