import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  KeyRound,
  LogIn,
  LogOut,
  ShieldCheck,
  Truck,
  Wrench,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRouter } from '../lib/router';
import type { Role } from '../types';
import { OtpVerificationModal } from './OtpVerificationModal';
import { useToast } from './ToastContext';

const ROLE_OPTIONS: Array<{
  role: Role;
  label: string;
  shortLabel: string;
  sub: string;
  accent: string;
  dotColor: string;
  icon: typeof Building2;
}> = [
  {
    role: 'CONSIGNOR',
    label: 'Consignor (Factory)',
    shortLabel: 'Consignor',
    sub: 'Post loads, compare quotes & track trips',
    accent: 'text-[#b55f06]',
    dotColor: 'bg-[#da7912]',
    icon: Building2,
  },
  {
    role: 'TRANSPORTER',
    label: 'Transporter (Fleet)',
    shortLabel: 'Transporter',
    sub: 'Bid on loads, manage trucks & dispatch',
    accent: 'text-[#3e608b]',
    dotColor: 'bg-[#3e608b]',
    icon: Truck,
  },
  {
    role: 'SERVICE_PROVIDER',
    label: 'Workshop / Garage',
    shortLabel: 'Workshop',
    sub: 'Highway repair bays, quotes, parts & GST billing',
    accent: 'text-[#9e5305]',
    dotColor: 'bg-[#9e5305]',
    icon: Wrench,
  },
  {
    role: 'ADMIN',
    label: 'Admin Governance',
    shortLabel: 'Admin',
    sub: 'Add trucks/loads, KYC approvals & escrow',
    accent: 'text-[#218653]',
    dotColor: 'bg-[#218653]',
    icon: ShieldCheck,
  },
];

export function RoleSwitcher({ compact = false }: { compact?: boolean }) {
  const { user, company, loginDemo, logout } = useAuth();
  const { navigate } = useRouter();
  const { pushToast } = useToast();

  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState<Role | null>(null);
  const [otpModalOpen, setOtpModalOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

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

  if (!user) return null;

  const activeMeta = ROLE_OPTIONS.find((r) => r.role === user.role) ?? ROLE_OPTIONS[0];
  const ActiveIcon = activeMeta.icon;

  const handleSwitchRole = async (targetRole: Role) => {
    if (targetRole === user.role) {
      setOpen(false);
      return;
    }
    setSwitching(targetRole);
    try {
      await loginDemo(targetRole);
      setOpen(false);
      pushToast(`Switched workspace role to ${targetRole}`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSwitching(null);
    }
  };

  return (
    <>
      <div ref={containerRef} className="relative">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label="Switch workspace role"
          className="inline-flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-1.5 rounded-lg bg-[#102b4e] hover:bg-[#1a3a66] text-xs font-semibold text-white border border-[#3e608b] transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <span className={`w-2 h-2 rounded-full ${activeMeta.dotColor} shrink-0`} aria-hidden="true" />
          <ActiveIcon className="w-3.5 h-3.5 text-[#afc7f3] shrink-0" aria-hidden="true" />
          <span className={compact ? 'hidden sm:inline' : ''}>{activeMeta.shortLabel}</span>
          {!compact && company?.name && (
            <span className="hidden xl:inline text-[#afc7f3] font-normal max-w-[130px] truncate">
              · {company.name}
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-[#afc7f3] transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </button>

        {open && (
          <>
            <div
              className="fixed inset-0 bg-[#001633]/40 z-40 sm:hidden"
              onClick={() => setOpen(false)}
              aria-hidden="true"
            />
            <div
              role="menu"
              aria-label="Workspace role switcher"
              className="fixed inset-x-3 top-[68px] max-h-[calc(100dvh-84px)] overflow-y-auto sm:overflow-hidden sm:max-h-none sm:inset-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80 bg-white text-[#191c1e] border border-[#e0e3e6] rounded-xl shadow-2xl z-50"
            >
              <div className="px-4 py-3 bg-[#f7f9fc] border-b border-[#e0e3e6]">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#001633] truncate">{user.name}</div>
                    <div className="text-[11px] font-mono text-[#44474e] truncate">{user.phone}</div>
                  </div>
                  {user.otpVerifiedAt ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#e6f4ec] text-[#218653] text-[10px] font-bold shrink-0">
                      <CheckCircle2 className="w-3 h-3" />
                      OTP Verified
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        setOtpModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#fff3e6] hover:bg-[#ffe4c4] text-[#b55f06] text-[10px] font-bold shrink-0 cursor-pointer"
                    >
                      <KeyRound className="w-3 h-3" />
                      Verify OTP
                    </button>
                  )}
                </div>
              </div>

              <div className="p-2 space-y-1">
                <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f] flex items-center gap-1.5">
                  <ArrowLeftRight className="w-3 h-3" />
                  <span>Switch Role Workspace</span>
                </div>

                {ROLE_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const isActive = opt.role === user.role;
                  const isBusy = switching === opt.role;
                  return (
                    <button
                      key={opt.role}
                      type="button"
                      disabled={switching !== null}
                      onClick={() => void handleSwitchRole(opt.role)}
                      className={`w-full px-3 py-2.5 rounded-lg text-left flex items-center justify-between gap-2.5 transition-colors cursor-pointer disabled:opacity-60 ${
                        isActive
                          ? 'bg-[#d5e3ff]/65 text-[#001633]'
                          : 'hover:bg-[#f7f9fc] text-[#191c1e]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${opt.accent}`} />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#001633] truncate">{opt.label}</div>
                          <div className="text-[11px] text-[#44474e] line-clamp-2 sm:truncate">{opt.sub}</div>
                        </div>
                      </div>
                      {isBusy ? (
                        <span className="text-[10px] font-semibold text-[#3e608b]">Switching...</span>
                      ) : isActive ? (
                        <Check className="w-4 h-4 text-[#001633] shrink-0" />
                      ) : null}
                    </button>
                  );
                })}
              </div>

            <div className="p-2 border-t border-[#e0e3e6] bg-[#f7f9fc] space-y-1">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setOtpModalOpen(true);
                }}
                className="w-full px-3 py-2 rounded-lg text-left text-xs font-semibold text-[#001633] hover:bg-white flex items-center gap-2 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-[#218653]" />
                <span>
                  {user.otpVerifiedAt ? 'Re-verify Mobile OTP' : 'Verify Mobile Number with OTP'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  navigate('/login');
                }}
                className="w-full px-3 py-2 rounded-lg text-left text-xs font-semibold text-[#3e608b] hover:bg-white flex items-center gap-2 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign In / Register Another Mobile</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  logout();
                }}
                className="w-full px-3 py-2 rounded-lg text-left text-xs font-semibold text-[#ba1a1a] hover:bg-[#ffdad6]/40 flex items-center gap-2 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
          </>
        )}
      </div>

      <OtpVerificationModal
        open={otpModalOpen}
        onClose={() => setOtpModalOpen(false)}
        purpose={`Verify mobile ${user.phone} for ${user.role} workspace`}
      />
    </>
  );
}
