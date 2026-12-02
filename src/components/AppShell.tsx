import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  BadgeCheck,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  FileText,
  Gavel,
  HelpCircle,
  IdCard,
  KeyRound,
  Languages,
  LayoutDashboard,
  LogOut,
  Menu,
  PackagePlus,
  Route,
  Scale,
  Search,
  ShieldCheck,
  Truck,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { Link, useRouter } from '../lib/router';
import type { NotificationItem, Role } from '../types';
import { BrandMark } from './BrandMark';
import { GlobalSearch } from './GlobalSearch';
import { HelpCenterModal } from './HelpCenterModal';
import { NotificationBell } from './NotificationBell';
import { OtpVerificationModal } from './OtpVerificationModal';
import { RoleSwitcher } from './RoleSwitcher';
import { useToast } from './ToastContext';
import { TransporterRouteAlertBar } from './TransporterRouteAlertBar';

interface NavItem {
  label: string;
  to: string;
  icon: React.ReactNode;
}

function getNavForRole(
  role: Role,
  t: (k: string, fb?: string) => string
): NavItem[] {
  if (role === 'CONSIGNOR') {
    return [
      { label: t('nav.consignor.dashboard', 'Dashboard'), to: '/consignor/dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
      { label: t('nav.consignor.postLoad', 'Post a Load'), to: '/consignor/post-load', icon: <PackagePlus className="w-4 h-4" /> },
      { label: t('nav.bids', 'Bid Desk'), to: '/bids', icon: <Gavel className="w-4 h-4" /> },
      { label: t('nav.consignor.findTrucks', 'Find Trucks'), to: '/consignor/trucks', icon: <Search className="w-4 h-4" /> },
      { label: t('nav.consignor.liveTrips', 'Live Trips'), to: '/trips/trip-1', icon: <Route className="w-4 h-4" /> },
    ];
  }
  if (role === 'TRANSPORTER') {
    return [
      { label: t('nav.transporter.operations', 'Operations'), to: '/transporter/dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
      { label: t('nav.transporter.loadBoard', 'Load Board'), to: '/transporter/loads', icon: <ClipboardCheck className="w-4 h-4" /> },
      { label: t('nav.bids', 'Bid Desk'), to: '/bids', icon: <Gavel className="w-4 h-4" /> },
      { label: t('nav.consignor.findTrucks', 'Find Trucks'), to: '/consignor/trucks', icon: <Search className="w-4 h-4" /> },
      { label: t('nav.transporter.dispatch', 'Dispatch & Sync'), to: '/transporter/dispatch', icon: <Route className="w-4 h-4" /> },
      { label: t('nav.transporter.fleet', 'Fleet & Docs'), to: '/transporter/vehicles', icon: <Truck className="w-4 h-4" /> },
      { label: t('nav.transporter.drivers', 'Drivers & DL'), to: '/transporter/drivers', icon: <IdCard className="w-4 h-4" /> },
      { label: t('nav.transporter.serviceConnect', 'Service Connect'), to: '/service-connect', icon: <Wrench className="w-4 h-4" /> },
    ];
  }
  if (role === 'SERVICE_PROVIDER') {
    return [
      { label: 'Workshop Desk', to: '/service-provider/dashboard', icon: <Wrench className="w-4 h-4" /> },
    ];
  }
  return [
    { label: t('nav.admin.commandDesk', 'Command Desk'), to: '/admin', icon: <LayoutDashboard className="w-4 h-4" /> },
    { label: t('nav.admin.serviceConnect', 'Service Connect'), to: '/admin/service-connect', icon: <Wrench className="w-4 h-4" /> },
    { label: t('nav.admin.kyc', 'KYC & Permits'), to: '/admin/kyc', icon: <ShieldCheck className="w-4 h-4" /> },
    { label: t('nav.admin.documents', 'Document Management'), to: '/admin/documents', icon: <FileCheck2 className="w-4 h-4" /> },
    { label: t('nav.admin.bulkFleet', 'Bulk Fleet'), to: '/admin/fleet', icon: <BadgeCheck className="w-4 h-4" /> },
    { label: t('nav.admin.disputes', 'Disputes'), to: '/admin/disputes', icon: <Gavel className="w-4 h-4" /> },
    { label: t('nav.admin.escrow', 'Escrow Ledger'), to: '/admin/escrow', icon: <Wallet className="w-4 h-4" /> },
    { label: t('nav.admin.archive', 'Archive Export'), to: '/admin/archive', icon: <Archive className="w-4 h-4" /> },
    { label: t('nav.admin.certificate', 'Certificate'), to: '/admin/certificates/GW-BATCH-2026-11', icon: <FileText className="w-4 h-4" /> },
  ];
}

function LanguageToggleButton() {
  const { lang, toggleLang } = useI18n();
  return (
    <button
      type="button"
      onClick={toggleLang}
      aria-label="Toggle English or Hindi language"
      title={lang === 'en' ? 'Switch to Hindi (हिन्दी)' : 'Switch to English'}
      className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg bg-[#102b4e] hover:bg-[#1a3a66] text-[11px] sm:text-xs font-bold text-[#d5e3ff] hover:text-white border border-[#3e608b] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
    >
      <Languages className="hidden sm:inline w-3.5 h-3.5 text-[#afc7f3]" />
      <span>{lang === 'en' ? 'EN|हिं' : 'हिं|EN'}</span>
    </button>
  );
}

export function PublicHeader() {
  const { user, logout } = useAuth();
  const { path } = useRouter();
  const { t } = useI18n();
  const [helpOpen, setHelpOpen] = useState(false);

  return (
    <>
      <header className="sticky top-0 z-40 bg-[#001633] text-white border-b border-[#102b4e] no-print">
        <div className="max-w-[1280px] mx-auto px-3 sm:px-8 h-16 flex items-center justify-between gap-2 sm:gap-5">
          <Link to="/" className="min-w-0 flex items-center">
            <BrandMark inverted />
          </Link>

          <nav className="hidden lg:flex items-center gap-4 text-sm font-medium text-[#d5e3ff]">
            <Link
              to="/"
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                path === '/' ? 'text-white underline underline-offset-4' : ''
              }`}
            >
              {t('nav.marketRates', 'Market Rates')}
            </Link>
            <a
              href="/#how-it-works"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              {t('nav.howItWorks', 'How It Works')}
            </a>
            <a
              href="/#roles"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              {t('nav.roles', 'Roles')}
            </a>
            <a
              href="/#why-golden-wheels"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              {t('nav.safetyKyc', 'Safety & KYC')}
            </a>
            <a
              href="/#contact-support"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              {t('nav.contact', 'Contact')}
            </a>
            {user && (
              <Link
                to={
                  user.role === 'CONSIGNOR'
                    ? '/consignor/dashboard'
                    : user.role === 'TRANSPORTER'
                    ? '/transporter/dashboard'
                    : user.role === 'SERVICE_PROVIDER'
                    ? '/service-provider/dashboard'
                    : '/admin'
                }
                className="hover:text-white transition-colors whitespace-nowrap shrink-0 font-semibold text-white"
              >
                {t('nav.workspace', 'Workspace')}
              </Link>
            )}
          </nav>

          {user && <GlobalSearch />}

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <LanguageToggleButton />
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label={t('nav.helpCenter', 'Help Center')}
              className="inline-flex items-center gap-1.5 p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg bg-[#102b4e] hover:bg-[#1a3a66] text-xs font-semibold text-[#d5e3ff] hover:text-white border border-[#3e608b] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('nav.helpCenter', 'Help Center')}</span>
            </button>
            {user && <NotificationBell />}
            {user && <RoleSwitcher compact />}
            {user ? (
              <button
                type="button"
                onClick={logout}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold rounded-lg bg-[#102b4e] hover:bg-[#1a3a66] text-white border border-[#3e608b] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('nav.signOut', 'Sign Out')}</span>
              </button>
            ) : (
              <Link
                to="/login"
                className="inline-flex items-center px-2.5 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-semibold rounded-lg bg-white text-[#001633] hover:bg-[#d5e3ff] transition-colors whitespace-nowrap shrink-0"
              >
                {t('nav.signInOtp', 'Sign In / OTP')}
              </Link>
            )}
          </div>
        </div>
      </header>
      <HelpCenterModal open={helpOpen} onClose={() => setHelpOpen(false)} />
    </>
  );
}

export function DashboardShell({
  title,
  subtitle,
  actions,
  hideMobileBottomNav = false,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  hideMobileBottomNav?: boolean;
  children: React.ReactNode;
}) {
  const { user, logout } = useAuth();
  const { path } = useRouter();
  const { t } = useI18n();
  const { pushToast } = useToast();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [otpVerifyOpen, setOtpVerifyOpen] = useState(false);
  const seenNotifIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!user) return;
    const es = new EventSource('/api/events');
    es.addEventListener('notification:new', (evt) => {
      try {
        const notif = JSON.parse((evt as MessageEvent).data) as NotificationItem;
        if (!notif || !notif.id) return;
        if (notif.role !== user.role) return;
        if (notif.companyId && user.companyId && notif.companyId !== user.companyId) return;
        // Skip MATCH here because TransporterRouteAlertBar displays real-time route match banners directly
        if (notif.category === 'MATCH') return;
        if (seenNotifIdsRef.current.has(notif.id)) return;
        seenNotifIdsRef.current.add(notif.id);
        if (seenNotifIdsRef.current.size > 120) {
          const oldest = seenNotifIdsRef.current.values().next().value;
          if (oldest) seenNotifIdsRef.current.delete(oldest);
        }
        const tone = notif.category === 'ESCROW' ? 'success' : 'info';
        pushToast(`${notif.title} — ${notif.body}`, tone);
      } catch {
        // Ignore malformed notification events
      }
    });
    return () => es.close();
  }, [user, pushToast]);

  if (!user) return <>{children}</>;
  const navItems = getNavForRole(user.role, t);

  return (
    <div className="min-h-screen flex flex-col bg-[#f7f9fc]">
      {/* Sticky Navy Top Bar */}
      <header className="sticky top-0 z-40 h-16 bg-[#001633] text-white border-b border-[#102b4e] no-print">
        <div className="h-full px-2.5 sm:px-6 flex items-center justify-between gap-1.5 sm:gap-4">
          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden p-1.5 sm:p-2 rounded-md text-[#d5e3ff] hover:bg-[#102b4e] shrink-0"
              aria-label="Toggle navigation menu"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <Link to="/" className="min-w-0 flex items-center shrink-0">
              <BrandMark inverted hideLabelOnMobile />
            </Link>
          </div>

          <GlobalSearch />

          <div className="flex items-center gap-1 sm:gap-2.5 shrink-0">
            <RoleSwitcher compact />
            <LanguageToggleButton />
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label={t('nav.helpCenter', 'Help Center')}
              className="inline-flex items-center gap-1.5 p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg bg-[#102b4e] hover:bg-[#1a3a66] text-xs font-semibold text-[#d5e3ff] hover:text-white border border-[#3e608b] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{t('nav.helpCenter', 'Help Center')}</span>
            </button>
            <NotificationBell />
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1.5 p-1.5 sm:px-3 sm:py-1.5 rounded-lg bg-[#102b4e] hover:bg-[#1a3a66] text-xs font-medium text-white border border-[#3e608b] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('nav.signOut', 'Sign Out')}</span>
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 flex">
        {/* Left Sidebar (Desktop 240px) */}
        <aside className="hidden lg:flex lg:w-60 shrink-0 flex-col bg-white border-r border-[#e0e3e6] no-print">
          <div className="p-4 border-b border-[#e0e3e6]">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
              {t('nav.activeRole', 'Active Role')}
            </div>
            <div className="mt-1 text-sm font-semibold text-[#001633] flex items-center gap-2">
              <Scale className="w-4 h-4 text-[#3e608b]" />
              <span>
                {user.role === 'CONSIGNOR'
                  ? t('role.consignorDesk', 'Consignor Desk')
                  : user.role === 'TRANSPORTER'
                  ? t('role.transporterPortal', 'Transporter Portal')
                  : user.role === 'SERVICE_PROVIDER'
                  ? 'Workshop Partner Portal'
                  : t('role.adminGovernance', 'Admin Governance')}
              </span>
            </div>
          </div>

          <nav className="flex-1 p-3 space-y-1">
            {navItems.map((item) => {
              const active = path === item.to || (item.to !== '/admin' && path.startsWith(item.to + '/'));
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#d5e3ff] text-[#001633] font-semibold'
                      : 'text-[#44474e] hover:bg-[#f2f4f7] hover:text-[#001633]'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="p-4 border-t border-[#e0e3e6] text-xs text-[#44474e] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-[#191c1e] truncate">{user.name}</div>
              {user.otpVerifiedAt ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#e6f4ec] text-[#218653] text-[10px] font-bold shrink-0">
                  <CheckCircle2 className="w-3 h-3" />
                  OTP
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setOtpVerifyOpen(true)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#fff3e6] text-[#b55f06] text-[10px] font-bold shrink-0 cursor-pointer"
                >
                  <KeyRound className="w-3 h-3" />
                  Verify
                </button>
              )}
            </div>
            <div className="tabular-nums text-[#74777f]">{user.phone}</div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <Link to="/login" className="text-[#3e608b] hover:underline font-medium">
                {t('nav.switchRole', 'Switch Role / Account')}
              </Link>
              <button
                type="button"
                onClick={() => setOtpVerifyOpen(true)}
                className="text-[#218653] hover:underline font-medium cursor-pointer"
              >
                OTP Check
              </button>
            </div>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex no-print">
            <div
              className="fixed inset-0 bg-[#001633]/50"
              onClick={() => setMobileMenuOpen(false)}
            />
            <aside className="relative w-64 max-w-[80vw] bg-white h-full flex flex-col border-r border-[#e0e3e6] z-10">
              <div className="p-4 border-b border-[#e0e3e6] flex items-center justify-between">
                <BrandMark compact />
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1.5 text-[#44474e]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
                {navItems.map((item) => {
                  const active = path === item.to;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={() => setMobileMenuOpen(false)}
                      className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${
                        active ? 'bg-[#d5e3ff] text-[#001633] font-semibold' : 'text-[#44474e]'
                      }`}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </nav>
              <div className="p-4 border-t border-[#e0e3e6] text-xs space-y-2 bg-[#f7f9fc]">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[#001633]">{user.name}</div>
                    <div className="font-mono text-[11px] text-[#44474e]">{user.phone}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setOtpVerifyOpen(true);
                    }}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-bold cursor-pointer ${
                      user.otpVerifiedAt
                        ? 'bg-[#e6f4ec] text-[#218653]'
                        : 'bg-[#fff3e6] text-[#b55f06]'
                    }`}
                  >
                    {user.otpVerifiedAt ? (
                      <>
                        <CheckCircle2 className="w-3 h-3" />
                        <span>OTP Verified</span>
                      </>
                    ) : (
                      <>
                        <KeyRound className="w-3 h-3" />
                        <span>Verify OTP</span>
                      </>
                    )}
                  </button>
                </div>
                <Link
                  to="/login"
                  onClick={() => setMobileMenuOpen(false)}
                  className="inline-block text-[#3e608b] font-semibold hover:underline"
                >
                  Switch Role / Mobile Login →
                </Link>
              </div>
            </aside>
          </div>
        )}

        {/* Main Content Canvas */}
        <main className="flex-1 min-w-0 pb-24 lg:pb-10">
          <div className="max-w-[1280px] mx-auto px-4 sm:px-8 py-6 sm:py-8">
            <TransporterRouteAlertBar />
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6 no-print">
              <div>
                <h1 className="font-display text-2xl sm:text-[32px] sm:leading-[40px] font-bold tracking-tight text-[#001633]">
                  {title}
                </h1>
                {subtitle && <p className="mt-1 text-sm text-[#44474e]">{subtitle}</p>}
              </div>
              {actions && <div className="flex items-center gap-3 shrink-0 flex-wrap">{actions}</div>}
            </div>
            {children}
          </div>
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (<= 4 items, compact height) */}
      {!hideMobileBottomNav && (
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-[#e0e3e6] h-14 flex items-center justify-around px-1 no-print">
          {navItems.slice(0, 4).map((item) => {
            const active = path === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`flex flex-col items-center justify-center gap-0.5 px-2 py-1 min-w-[60px] text-[11px] font-medium ${
                  active ? 'text-[#001633] font-semibold' : 'text-[#74777f]'
                }`}
              >
                {item.icon}
                <span className="truncate max-w-[72px]">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      )}

      <HelpCenterModal open={helpOpen} onClose={() => setHelpOpen(false)} />
      <OtpVerificationModal
        open={otpVerifyOpen}
        onClose={() => setOtpVerifyOpen(false)}
        purpose={`Verify registered mobile ${user.phone} for ${user.role} workspace`}
      />
    </div>
  );
}


