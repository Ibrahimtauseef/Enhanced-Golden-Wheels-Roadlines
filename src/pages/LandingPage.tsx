import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Gavel,
  IdCard,
  Lock,
  MapPin,
  Package,
  Send,
  ShieldCheck,
  TrendingUp,
  Truck,
  UserPlus,
  Wrench,
} from 'lucide-react';
import { CitySelect } from '../components/CitySelect';
import { PublicHeader } from '../components/AppShell';
import { OtpAuthCard } from '../components/OtpAuthCard';
import { useToast } from '../components/ToastContext';
import { defaultHomeForRole, useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';
import { Link, useRouter } from '../lib/router';
import { formatINR, type Role } from '../types';

interface MarketRateResult {
  origin: string;
  dest: string;
  weightMt: number;
  distanceKm: number;
  lowPaise: number;
  midPaise: number;
  highPaise: number;
  perMtMidPaise: number;
  trend: Array<{ month: string; ratePerMt: number }>;
  marketplaceStats: {
    activeLoads: number;
    verifiedVehicles: number;
    escrowProtectedTrips: number;
  };
}

const ROLE_TABS = [
  {
    key: 'consignors',
    label: 'Consignors & Factories',
    icon: <Building2 className="w-4 h-4" />,
    headline: 'Direct shipper control from quote comparison to POD',
    summary:
      'Publish detailed cargo loads with HSN codes, browse Vahan-verified available trucks, negotiate freight & escrow advance %, and lock funds safely in escrow.',
    bullets: [
      'Access 40+ Vahan & chassis-verified commercial vehicles across major corridors',
      'Compare live transporter quotes alongside corridor market rate benchmarks',
      'Freeze the remaining POD balance automatically if cargo shortages or delays occur',
    ],
    ctaLabel: 'Open Consignor Desk',
    role: 'CONSIGNOR' as const,
    dest: '/consignor/dashboard',
  },
  {
    key: 'transporters',
    label: 'Truck Owners & Fleets',
    icon: <Truck className="w-4 h-4" />,
    headline: 'Keep fleets loaded with bid-agreed escrow advance before dispatch',
    summary:
      'Publish spare truck availability by city and corridor, bid on verified industrial freight with your preferred advance %, verify driver Sarathi DLs, and get paid without broker deductions.',
    bullets: [
      'Assured escrow advance (agreed during bidding, default 15%) deposited before dispatch',
      'One-click driver DL class matching (TRANS, HMV, TRAILER) to prevent gate rejections',
      'Bulk convoy onboarding and QR-verifiable clearance certificates',
    ],
    ctaLabel: 'Explore Live Load Board',
    secondaryCtaLabel: 'Dispatch Fleet',
    secondaryDest: '/transporter/dispatch',
    role: 'TRANSPORTER' as const,
    dest: '/transporter/loads',
  },
  {
    key: 'goods',
    label: 'Personal & Business Goods',
    icon: <Package className="w-4 h-4" />,
    headline: 'Structured movement for palletized commercial & household stock',
    summary:
      'Book closed containers or open-body carriers with verified drivers, highway GPS pings, and tamper-evident Proof of Delivery receipts.',
    bullets: [
      'Watertight 22ft & 32ft closed container options for moisture-sensitive goods',
      'Real-time border crossing milestones and consignee receiver POD logs',
      'Admin governance dispute mediation backed by weighbridge & photo evidence',
    ],
    ctaLabel: 'Find Available Trucks',
    role: 'CONSIGNOR' as const,
    dest: '/consignor/trucks',
  },
  {
    key: 'service_partners',
    label: 'Garages, Mechanics & Parts',
    icon: <Wrench className="w-4 h-4" />,
    headline: 'Inspect breakdowns, quote repairs & invoice fleets directly',
    summary:
      'Truck garages, highway mechanics, tyre & spare parts shops join GWR Service Connect to receive nearby breakdown alerts, submit itemised part + labour quotes, and settle GST invoices cleanly.',
    bullets: [
      'Live breakdown & scheduled maintenance job cards from verified fleet owners',
      'Digital inspection report, repair estimate quotes & component warranty tracking',
      'Direct GST invoice submission & admin-verified payout release on completion',
    ],
    ctaLabel: 'Open Workshop Portal',
    secondaryCtaLabel: 'Register as Service Partner',
    secondaryRegister: true,
    role: 'SERVICE_PROVIDER' as const,
    dest: '/service-provider/dashboard',
  },
];

const FAQS = [
  {
    q: 'How does the custom Escrow advance / POD balance split protect both sides?',
    a: 'During bidding and counteroffers, parties agree on the exact escrow advance percentage (1%–100%, default 15%). Once accepted, that advance is deposited into escrow via Razorpay (verified by HMAC webhook) before dispatch begins, and the remaining balance is released only after signed Proof of Delivery.',
  },
  {
    q: 'How are trucks and drivers verified before dispatch?',
    a: 'Every truck undergoes explicit-consent Vahan RC checks, National Permit expiry tracking, and a physical chassis pencil-rub audit. Drivers undergo consent-based Sarathi DL verification to match authorized vehicle classes (TRANS, HMV, TRAILER).',
  },
  {
    q: 'What happens if there is a transit delay or cargo damage dispute?',
    a: 'Either party can file a dispute with evidence from the live trip screen. Raising a dispute immediately freezes the remaining escrow balance release until an Admin Governance officer arbitrates a Release, Refund, or Split settlement.',
  },
  {
    q: 'Can fleet operators onboard an entire convoy of trucks at once?',
    a: 'Yes. Operators and governance officers manage convoy batches (e.g., GW-BATCH-2026-11), export signed compliance ZIP archives, and print QR-verifiable Fleet Clearance Certificates.',
  },
];

export function LandingPage() {
  const { user, company, logout } = useAuth();
  const { navigate } = useRouter();
  const { pushToast } = useToast();
  const { t } = useI18n();

  const [origin, setOrigin] = useState('Mumbai');
  const [dest, setDest] = useState('Pune');
  const [material, setMaterial] = useState('Hot Rolled Steel Coils');
  const [weightMtInput, setWeightMtInput] = useState('22');
  const [rateData, setRateData] = useState<MarketRateResult | null>(null);
  const [loading, setLoading] = useState(false);

  const [activeRoleTab, setActiveRoleTab] = useState(ROLE_TABS[0].key);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  // Support Inquiry form state
  const [inqName, setInqName] = useState('');
  const [inqContact, setInqContact] = useState('');
  const [inqRole, setInqRole] = useState('Consignor / Shipper');
  const [inqTopic, setInqTopic] = useState('Enterprise Fleet Onboarding');
  const [inqMessage, setInqMessage] = useState('');
  const [inqBusy, setInqBusy] = useState(false);
  const [inqSubmittedId, setInqSubmittedId] = useState<string | null>(null);

  const fetchRate = async (o = origin, d = dest, w = Number(weightMtInput)) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        origin: o,
        dest: d,
        weightMt: String(w),
      });
      const res = await api<MarketRateResult>(`/market-rate?${qs.toString()}`);
      setRateData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchRate('Mumbai', 'Pune', 22);
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedWeight = Number(weightMtInput);
    if (!weightMtInput.trim() || !Number.isFinite(parsedWeight) || parsedWeight < 1 || parsedWeight > 100) {
      pushToast('Enter a valid payload weight between 1 and 100 MT.', 'error');
      return;
    }
    void fetchRate(origin, dest, parsedWeight);
  };

  const goToProtectedAction = (
    requiredRole: Role,
    targetPath: string,
    reason: string,
    preferRegister = false
  ) => {
    const allowedForTrucks =
      targetPath === '/consignor/trucks' &&
      (user?.role === 'CONSIGNOR' || user?.role === 'ADMIN');
    const allowedForServiceProvider =
      requiredRole === 'SERVICE_PROVIDER' &&
      (user?.role === 'SERVICE_PROVIDER' || user?.role === 'ADMIN');
    if (user && (user.role === requiredRole || allowedForTrucks || allowedForServiceProvider)) {
      navigate(targetPath);
      return;
    }
    const mode = preferRegister ? 'register' : 'login';
    navigate(
      `/login?mode=${mode}&role=${requiredRole}&redirect=${encodeURIComponent(
        targetPath
      )}&reason=${encodeURIComponent(reason)}`
    );
  };

  const handlePostLoadCta = () => {
    goToProtectedAction('CONSIGNOR', '/consignor/post-load', 'post-load');
  };

  const handleJoinConsignorCta = () => {
    goToProtectedAction('CONSIGNOR', '/consignor/dashboard', 'post-load', true);
  };

  const handlePostTruckCta = () => {
    goToProtectedAction('TRANSPORTER', '/transporter/vehicles?action=add', 'post-truck');
  };

  const handleTransporterCta = () => {
    goToProtectedAction('TRANSPORTER', '/transporter/dashboard', 'join-transporter', true);
  };

  const handleTransporterBidLoadsCta = () => {
    goToProtectedAction('TRANSPORTER', '/transporter/loads', 'bid-loads');
  };

  const handleTransporterDispatchCta = () => {
    goToProtectedAction('TRANSPORTER', '/transporter/dispatch', 'dispatch');
  };

  const handleJoinServicePartnerCta = () => {
    goToProtectedAction('SERVICE_PROVIDER', '/service-provider/dashboard', 'service-partner', true);
  };

  const handleServicePartnerPortalCta = () => {
    goToProtectedAction('SERVICE_PROVIDER', '/service-provider/dashboard', 'service-partner', false);
  };

  const handleSupportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inqName.trim().length < 2 || inqContact.trim().length < 5 || inqMessage.trim().length < 10) {
      pushToast('Please complete name, valid phone/email, and at least 10 characters in message.', 'error');
      return;
    }
    setInqBusy(true);
    try {
      const res = await api<{ ok: boolean; id: string }>('/support/inquiries', {
        method: 'POST',
        body: JSON.stringify({
          name: inqName,
          contact: inqContact,
          roleInterest: inqRole,
          topic: inqTopic,
          message: inqMessage,
        }),
      });
      setInqSubmittedId(res.id);
      setInqName('');
      setInqContact('');
      setInqMessage('');
      pushToast('Support inquiry sent to Golden Wheels Operations Desk.', 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setInqBusy(false);
    }
  };

  const trend = rateData?.trend ?? [];
  const minVal = trend.length ? Math.min(...trend.map((t) => t.ratePerMt)) * 0.95 : 0;
  const maxVal = trend.length ? Math.max(...trend.map((t) => t.ratePerMt)) * 1.04 : 1;
  const currentTab = ROLE_TABS.find((t) => t.key === activeRoleTab) ?? ROLE_TABS[0];

  return (
    <div className="min-h-screen flex flex-col bg-[#f7f9fc]">
      <PublicHeader />

      {/* Hero + Quick Market Rate Card */}
      <section className="bg-[#102b4e] text-white border-b border-[#001633]">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-8 py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-6 space-y-6">
            <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#afc7f3]">
              {t('landing.badge')}
            </p>
            <h1 className="font-display text-3xl sm:text-[42px] sm:leading-[48px] font-extrabold tracking-tight text-white [text-wrap:balance]">
              {t('landing.heroTitle')}
            </h1>
            <p className="text-base text-[#d5e3ff] leading-relaxed max-w-xl">
              {t('landing.heroSubtitle')}
            </p>

            <div className="space-y-4 pt-2">
              {/* Consignor (Factory) Primary Actions */}
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#ffb77d]">
                  Consignor (Factory / Shipper)
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handlePostLoadCta}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-[#da7912] hover:bg-[#c36b0e] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Building2 className="w-4 h-4" />
                    <span>{t('landing.ctaPostLoad')}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleJoinConsignorCta}
                    className="inline-flex items-center gap-2 px-4 py-3 rounded-lg bg-[#001633] hover:bg-[#0b2347] border border-[#ffb77d]/60 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <UserPlus className="w-4 h-4 text-[#ffb77d]" />
                    <span>{t('landing.ctaJoinConsignor')}</span>
                  </button>
                </div>
              </div>

              {/* Transporter (Fleet) Actions */}
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#afc7f3]">
                  Transporter (Truck Owner / Fleet)
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleTransporterCta}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-white text-[#001633] hover:bg-[#d5e3ff] text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Truck className="w-4 h-4 text-[#3e608b]" />
                    <span>{t('landing.ctaFindLoads')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePostTruckCta}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#001633] hover:bg-[#0b2347] border border-[#da7912] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Truck className="w-4 h-4 text-[#ffb77d]" />
                    <span>{t('landing.ctaPostTruck', 'Post a Truck')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleTransporterBidLoadsCta}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#001633] hover:bg-[#0b2347] border border-[#3e608b] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Gavel className="w-4 h-4 text-[#ffb77d]" />
                    <span>{t('landing.ctaBidLoads')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleTransporterDispatchCta}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#001633] hover:bg-[#0b2347] border border-[#3e608b] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Send className="w-4 h-4 text-[#afc7f3]" />
                    <span>{t('landing.ctaDispatchFleet')}</span>
                  </button>
                </div>
              </div>

              {/* Service Connect Partner (Garage / Mechanic / Parts) Actions */}
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#ffd599]">
                  {t(
                    'landing.groupServicePartner',
                    'Service Connect Partner (Garage / Mechanic / Parts)'
                  )}
                </div>
                <p className="text-xs text-[#d5e3ff] leading-snug">
                  {t(
                    'landing.servicePartnerSub',
                    'Truck garages, mechanics, tyre & spare parts shops · Inspect, quote & invoice fleets'
                  )}
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleJoinServicePartnerCta}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#fff3e6] hover:bg-[#ffe3c2] border border-[#ffb77d] text-[#001633] text-sm font-semibold transition-colors max-w-full text-left cursor-pointer"
                  >
                    <Wrench className="w-4 h-4 text-[#9e5305] shrink-0" />
                    <span>
                      {t('landing.ctaJoinServicePartner', 'Join as Service Connect Partner')}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleServicePartnerPortalCta}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#001633] hover:bg-[#0b2347] border border-[#ffb77d]/70 text-white text-sm font-semibold transition-colors max-w-full text-left cursor-pointer"
                  >
                    <ClipboardCheck className="w-4 h-4 text-[#ffb77d] shrink-0" />
                    <span>
                      {t(
                        'landing.ctaServicePartnerPortal',
                        'Sign In: Inspect, Quote & Invoice Fleets'
                      )}
                    </span>
                  </button>
                </div>
              </div>

              {/* Secondary Links & Admin */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => goToProtectedAction('CONSIGNOR', '/consignor/trucks', 'find-trucks')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#afc7f3] hover:text-white underline underline-offset-4 cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5 text-[#da7912]" />
                  <span>{t('landing.ctaFindTrucks')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    goToProtectedAction('TRANSPORTER', '/service-connect', 'service-connect-fleet')
                  }
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#ffd599] hover:text-white underline underline-offset-4 cursor-pointer"
                >
                  <Wrench className="w-3.5 h-3.5 text-[#ffb77d]" />
                  <span>
                    {t('landing.ctaServiceConnectHub', 'Service Connect (Live GPS & Repairs)')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => goToProtectedAction('ADMIN', '/admin', 'admin')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#d5e3ff] hover:text-white underline underline-offset-4 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-[#7fe3ad]" />
                  <span>{t('landing.ctaAdmin')}</span>
                </button>
                <a
                  href="#home-auth"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#ffb77d] hover:text-white underline underline-offset-4"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Login / Register via Mobile OTP</span>
                </a>
              </div>
            </div>
          </div>

          {/* Quick Market Rate Search Card */}
          <div className="lg:col-span-6 bg-white text-[#191c1e] rounded-xl border border-[#e0e3e6] p-6">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-[#e0e3e6]">
              <div>
                <h2 className="font-display text-lg font-bold text-[#001633]">
                  Quick Search & Market Rate Index
                </h2>
                <p className="text-xs text-[#44474e] mt-0.5">
                  Indicative corridor freight benchmark in INR
                </p>
              </div>
              <TrendingUp className="w-5 h-5 text-[#3e608b]" aria-hidden="true" />
            </div>

            <form onSubmit={handleSubmit} className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <CitySelect
                id="landing-origin-city"
                label="Origin City"
                value={origin}
                onChange={setOrigin}
                allowCustom
                customPlaceholder="Enter origin city"
              />

              <CitySelect
                id="landing-dest-city"
                label="Destination City"
                value={dest}
                onChange={setDest}
                allowCustom
                customPlaceholder="Enter destination city"
              />

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                  Cargo Material
                </label>
                <input
                  type="text"
                  value={material}
                  onChange={(e) => setMaterial(e.target.value)}
                  placeholder="e.g. Steel Coils, Cement"
                  className="w-full h-11 px-3 rounded border border-[#c4c6cf] bg-white text-sm text-[#191c1e] focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                  Payload Weight (MT)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={1}
                  max={100}
                  step="any"
                  placeholder="e.g. 15 or 35"
                  value={weightMtInput}
                  onChange={(e) => setWeightMtInput(e.target.value)}
                  className="w-full h-11 px-3 rounded border border-[#c4c6cf] bg-white text-sm text-[#191c1e] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
                />
              </div>

              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
                >
                  {loading ? 'Calculating Corridor Rate...' : 'Get Market Rate'}
                </button>
              </div>
            </form>

            {rateData && (
              <div className="mt-5 pt-4 border-t border-[#e0e3e6] space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                  <div className="sm:col-span-7 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                      {rateData.origin} → {rateData.dest} · {rateData.distanceKm} km
                    </div>
                    <div className="font-display text-2xl font-bold text-[#001633] tabular-nums">
                      {formatINR(rateData.lowPaise)} – {formatINR(rateData.highPaise)}
                    </div>
                    <div className="text-xs text-[#44474e] tabular-nums">
                      Indicative benchmark: {formatINR(rateData.perMtMidPaise)} / MT · Est. trip mid{' '}
                      {formatINR(rateData.midPaise)}
                    </div>
                  </div>

                  {/* 6-month trend sparkline */}
                  <div className="sm:col-span-5 bg-[#f7f9fc] border border-[#e0e3e6] rounded-lg p-3">
                    <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f] mb-1">
                      6-Month Rate / MT
                    </div>
                    <svg viewBox="0 0 180 48" className="w-full h-12" aria-label="6-month rate trend">
                      <polyline
                        fill="none"
                        stroke="#3e608b"
                        strokeWidth="2"
                        points={trend
                          .map((pt, idx) => {
                            const x = 8 + (idx / Math.max(1, trend.length - 1)) * 164;
                            const y = 40 - ((pt.ratePerMt - minVal) / Math.max(1, maxVal - minVal)) * 32;
                            return `${x},${y}`;
                          })
                          .join(' ')}
                      />
                      {trend.map((pt, idx) => {
                        const x = 8 + (idx / Math.max(1, trend.length - 1)) * 164;
                        const y = 40 - ((pt.ratePerMt - minVal) / Math.max(1, maxVal - minVal)) * 32;
                        return <circle key={pt.month} cx={x} cy={y} r="2.5" fill="#001633" />;
                      })}
                    </svg>
                    <div className="flex justify-between text-[10px] text-[#74777f] mt-1">
                      <span>{trend[0]?.month}</span>
                      <span>{trend[trend.length - 1]?.month}</span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#e0e3e6] space-y-2.5">
                  <div className="text-xs text-[#44474e]">
                    Ready to dispatch this {weightMtInput || 22} MT load or find loads on{' '}
                    {rateData.origin} → {rateData.dest}?
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        const qs = new URLSearchParams({
                          origin: rateData.origin,
                          dest: rateData.dest,
                          weightMt: String(rateData.weightMt),
                          material: material.trim() || 'Industrial Cargo',
                          budgetRupees: String(Math.round(rateData.midPaise / 100)),
                        });
                        goToProtectedAction(
                          'CONSIGNOR',
                          `/consignor/post-load?${qs.toString()}`,
                          'post-load'
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#da7912] hover:bg-[#c36b0e] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>Post This Load as Consignor (Factory)</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const qs = new URLSearchParams({
                          origin: rateData.origin,
                          dest: rateData.dest,
                        });
                        goToProtectedAction(
                          'TRANSPORTER',
                          `/transporter/loads?${qs.toString()}`,
                          'join-transporter',
                          true
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Truck className="w-3.5 h-3.5 text-[#ffb77d]" />
                      <span>Join as a Transporter</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Marketplace Stats Strip */}
      <section className="bg-white border-b border-[#e0e3e6]">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-8 py-6 grid grid-cols-1 sm:grid-cols-3 gap-6">
          <div className="flex items-center justify-between sm:block">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              Live Marketplace Loads
            </div>
            <div className="text-2xl font-display font-bold text-[#001633] tabular-nums mt-1">
              {rateData?.marketplaceStats.activeLoads ?? 3} Active
            </div>
          </div>
          <div className="flex items-center justify-between sm:block">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              KYC & Vahan Verified Fleet
            </div>
            <div className="text-2xl font-display font-bold text-[#218653] tabular-nums mt-1">
              {rateData?.marketplaceStats.verifiedVehicles ?? 41} Trucks
            </div>
          </div>
          <div className="flex items-center justify-between sm:block">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              Escrow Settlement Split
            </div>
            <div className="text-2xl font-display font-bold text-[#001633] tabular-nums mt-1">
              Bid-Agreed % / POD
            </div>
          </div>
        </div>
      </section>

      {/* Sign In or Register via Mobile OTP (Homepage) */}
      <section id="home-auth" className="max-w-[1280px] mx-auto px-4 sm:px-8 pt-12 pb-2 w-full">
        {user ? (
          <div className="bg-white border border-[#e0e3e6] rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#218653]">
                Authenticated Session Active
              </div>
              <h2 className="font-display text-xl font-bold text-[#001633] mt-0.5">
                Signed in as {user.name} ({user.role})
              </h2>
              <p className="text-sm text-[#44474e] mt-0.5">
                {company?.name || 'Marketplace Partner'} · {user.phone}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Link
                to={defaultHomeForRole(user.role)}
                className="inline-flex items-center gap-2 px-4 h-11 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold"
              >
                <span>Open My Workspace</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <button
                type="button"
                onClick={logout}
                className="px-4 h-11 rounded-lg border border-[#c4c6cf] text-sm font-semibold text-[#191c1e] hover:bg-[#f2f4f7] cursor-pointer"
              >
                Sign Out / Switch Account
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-7">
              <OtpAuthCard initialMode="login" initialRole="CONSIGNOR" />
            </div>
            <div className="lg:col-span-5 bg-white border border-[#e0e3e6] rounded-xl p-6 space-y-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                  New to Golden Wheels?
                </p>
                <h3 className="font-display text-lg font-bold text-[#001633] mt-1">
                  Register by Mobile OTP in 30 seconds
                </h3>
                <p className="text-xs text-[#44474e] mt-1 leading-relaxed">
                  Choose your role based on whether you ship freight or own/operate commercial trucks.
                  All marketplace features unlock immediately after OTP verification.
                </p>
              </div>

              <div className="space-y-3">
                <Link
                  to="/login?mode=register&role=CONSIGNOR&redirect=%2Fconsignor%2Fpost-load&reason=post-load"
                  className="p-4 rounded-lg border border-[#e0e3e6] hover:border-[#001633] hover:bg-[#f7f9fc] flex items-center justify-between gap-3 transition-colors"
                >
                  <div className="flex items-start gap-3">
                    <Building2 className="w-5 h-5 text-[#001633] shrink-0 mt-0.5" />
                    <div>
                      <div className="text-sm font-bold text-[#001633]">
                        Register as Consignor (Factory / Shipper)
                      </div>
                      <div className="text-xs text-[#44474e] mt-0.5">
                        Post spot loads, compare transporter quotes, find 10 km GPS trucks &amp; fund bid-agreed escrow.
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#3e608b] shrink-0" />
                </Link>

                <Link
                  to="/login?mode=register&role=TRANSPORTER&redirect=%2Ftransporter%2Floads&reason=join-transporter"
                  className="p-4 rounded-lg border border-[#e0e3e6] hover:border-[#001633] hover:bg-[#f7f9fc] flex items-center justify-between gap-3 transition-colors"
                >
                  <div className="flex items-start gap-3">
                    <Truck className="w-5 h-5 text-[#3e608b] shrink-0 mt-0.5" />
                    <div>
                      <div className="text-sm font-bold text-[#001633]">
                        Register as Transporter (Truck Owner / Fleet)
                      </div>
                      <div className="text-xs text-[#44474e] mt-0.5">
                        Individual truck owners &amp; fleets: find loads, bid live, post trucks &amp; dispatch drivers.
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#3e608b] shrink-0" />
                </Link>

                <Link
                  to="/login?mode=register&role=SERVICE_PROVIDER&redirect=%2Fservice-provider%2Fdashboard&reason=service-partner"
                  className="p-4 rounded-lg border border-[#ffb77d] bg-[#fff3e6]/55 hover:border-[#9e5305] hover:bg-[#fff3e6]/85 flex items-center justify-between gap-3 transition-colors"
                >
                  <div className="flex items-start gap-3">
                    <Wrench className="w-5 h-5 text-[#9e5305] shrink-0 mt-0.5" />
                    <div>
                      <div className="text-sm font-bold text-[#001633]">
                        Service Connect Partner (Garage / Mechanic / Parts)
                      </div>
                      <div className="text-xs text-[#44474e] mt-0.5">
                        Truck garages, mechanics, tyre &amp; spare parts shops · Inspect, quote &amp; invoice fleets.
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#9e5305] shrink-0" />
                </Link>

                <Link
                  to="/login?mode=login&role=ADMIN&redirect=%2Fadmin&reason=admin"
                  className="p-4 rounded-lg border border-[#a7dec0] bg-[#e6f4ec]/40 hover:border-[#218653] hover:bg-[#e6f4ec]/70 flex items-center justify-between gap-3 transition-colors"
                >
                  <div className="flex items-start gap-3">
                    <ShieldCheck className="w-5 h-5 text-[#218653] shrink-0 mt-0.5" />
                    <div>
                      <div className="text-sm font-bold text-[#001633]">
                        Admin Governance Desk Sign-In
                      </div>
                      <div className="text-xs text-[#44474e] mt-0.5">
                        Add trucks for owners, post loads for transporters &amp; manage all approvals.
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#218653] shrink-0" />
                </Link>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* How It Works */}
      <section id="how-it-works" className="max-w-[1280px] mx-auto px-4 sm:px-8 py-14 w-full">
        <div className="max-w-2xl mb-8">
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#001633]">
            How Golden Wheels operates
          </h2>
          <p className="mt-2 text-sm text-[#44474e]">
            A structured commercial workflow from load specification to verified Proof of Delivery.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white border border-[#e0e3e6] rounded-lg p-6">
            <div className="text-xs font-mono font-semibold text-[#3e608b]">01. POST & BID</div>
            <h3 className="mt-2 font-display text-lg font-bold text-[#001633]">
              Publish loads & compare live bids
            </h3>
            <p className="mt-2 text-sm text-[#44474e] leading-relaxed">
              Consignors specify origin, HSN material, tonnage, and target budget. Only
              KYC-approved transporters can bid or counteroffer in the real-time negotiation desk.
            </p>
          </div>

          <div className="bg-white border border-[#e0e3e6] rounded-lg p-6">
            <div className="text-xs font-mono font-semibold text-[#3e608b]">02. ESCROW LOCK</div>
            <h3 className="mt-2 font-display text-lg font-bold text-[#001633]">
              Bid-agreed advance secured before dispatch
            </h3>
            <p className="mt-2 text-sm text-[#44474e] leading-relaxed">
              Accepting a quote atomically locks the freight rate and negotiated advance % (1%–100%).
              The consignor deposits the agreed advance via Razorpay, verified via HMAC webhook before trip start.
            </p>
          </div>

          <div className="bg-white border border-[#e0e3e6] rounded-lg p-6">
            <div className="text-xs font-mono font-semibold text-[#3e608b]">03. TRACK & RELEASE</div>
            <h3 className="mt-2 font-display text-lg font-bold text-[#001633]">
              Live GPS checkpoints & POD settlement
            </h3>
            <p className="mt-2 text-sm text-[#44474e] leading-relaxed">
              Both parties monitor highway GPS pings and border milestones. Once signed POD is
              uploaded, the remaining escrow balance is released—or held automatically if disputed.
            </p>
          </div>
        </div>
      </section>

      {/* Role Value Proposition Tabs */}
      <section id="roles" className="bg-white border-y border-[#e0e3e6] py-14">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                Built For Every Freight Stakeholder
              </p>
              <h2 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-[#001633]">
                Role-tailored operations
              </h2>
            </div>

            <div className="flex flex-wrap gap-2">
              {ROLE_TABS.map((tab) => {
                const active = tab.key === activeRoleTab;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setActiveRoleTab(tab.key)}
                    className={`inline-flex items-center gap-2 px-4 h-10 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#001633] text-white'
                        : 'bg-[#f2f4f7] text-[#44474e] hover:text-[#001633]'
                    }`}
                  >
                    {tab.icon}
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="bg-[#f7f9fc] border border-[#e0e3e6] rounded-xl p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-7 space-y-4">
              <h3 className="font-display text-xl sm:text-2xl font-bold text-[#001633]">
                {currentTab.headline}
              </h3>
              <p className="text-sm text-[#44474e] leading-relaxed">{currentTab.summary}</p>
              <ul className="space-y-2.5 text-sm text-[#191c1e]">
                {currentTab.bullets.map((b) => (
                  <li key={b} className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-[#218653] shrink-0 mt-0.5" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="lg:col-span-5 bg-white border border-[#e0e3e6] rounded-lg p-6 space-y-4">
              <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
                Instant Workspace Sandbox
              </div>
              <div className="text-sm text-[#44474e]">
                Launch the <strong className="text-[#001633]">{currentTab.label}</strong> workflow
                immediately with live seeded loads, trucks, and ledger entries.
              </div>
              <button
                type="button"
                onClick={() =>
                  goToProtectedAction(
                    currentTab.role,
                    currentTab.dest,
                    currentTab.key === 'goods'
                      ? 'find-trucks'
                      : currentTab.role === 'CONSIGNOR'
                      ? 'post-load'
                      : currentTab.role === 'SERVICE_PROVIDER'
                      ? 'service-partner'
                      : 'bid-loads'
                  )
                }
                className="w-full h-11 rounded-lg bg-[#da7912] hover:bg-[#c36b0e] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>{currentTab.ctaLabel}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              {'secondaryRegister' in currentTab && currentTab.secondaryRegister && (
                <button
                  type="button"
                  onClick={handleJoinServicePartnerCta}
                  className="w-full h-10 rounded-lg border border-[#ffb77d] bg-[#fff3e6]/55 hover:bg-[#fff3e6] text-[#001633] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Wrench className="w-4 h-4 text-[#9e5305]" />
                  <span>{currentTab.secondaryCtaLabel}</span>
                </button>
              )}
              {'secondaryDest' in currentTab && currentTab.secondaryDest && (
                <button
                  type="button"
                  onClick={() =>
                    goToProtectedAction(currentTab.role, currentTab.secondaryDest!, 'dispatch')
                  }
                  className="w-full h-10 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f7f9fc] text-[#001633] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Send className="w-4 h-4 text-[#3e608b]" />
                  <span>{currentTab.secondaryCtaLabel}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Safety, Compliance & Trust Architecture */}
      <section id="why-golden-wheels" className="max-w-[1280px] mx-auto px-4 sm:px-8 py-14 w-full">
        <div className="max-w-2xl mb-8">
          <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
            Safety & Verification Layer
          </p>
          <h2 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-[#001633]">
            Consent-first vehicle, driver, and escrow governance
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-2">
            <ShieldCheck className="w-6 h-6 text-[#218653]" />
            <h3 className="font-display text-base font-bold text-[#001633]">
              Explicit-Consent Vahan RC
            </h3>
            <p className="text-sm text-[#44474e]">
              Fleet owners authorize RC registry lookups with recorded timestamps and National
              Permit expiry monitoring.
            </p>
          </div>
          <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-2">
            <IdCard className="w-6 h-6 text-[#3e608b]" />
            <h3 className="font-display text-base font-bold text-[#001633]">
              Sarathi DL Class Matching
            </h3>
            <p className="text-sm text-[#44474e]">
              Driver licences are verified via consent and checked for TRANS, HMV, or TRAILER class
              compatibility before dispatch.
            </p>
          </div>
          <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-2">
            <Lock className="w-6 h-6 text-[#001633]" />
            <h3 className="font-display text-base font-bold text-[#001633]">
              Idempotent Escrow Ledger
            </h3>
            <p className="text-sm text-[#44474e]">
              All freight amounts are tracked in integer paise. Raising a dispute immediately pauses
              the remaining escrow balance payout until admin mediation.
            </p>
          </div>
          <div className="bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-2">
            <MapPin className="w-6 h-6 text-[#da7912]" />
            <h3 className="font-display text-base font-bold text-[#001633]">
              Chassis & Convoy Audits
            </h3>
            <p className="text-sm text-[#44474e]">
              Physical chassis pencil-rub impressions, bulk convoy approvals, signed ZIP archives,
              and QR clearance certificates.
            </p>
          </div>
        </div>
      </section>

      {/* FAQs & Support Inquiry */}
      <section id="contact-support" className="bg-white border-t border-[#e0e3e6] py-14">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          {/* FAQs Accordion */}
          <div className="lg:col-span-6 space-y-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                Frequently Asked Questions
              </p>
              <h2 className="mt-1 font-display text-2xl font-bold text-[#001633]">
                Escrow, KYC & dispatch answers
              </h2>
            </div>

            <div className="divide-y divide-[#e0e3e6] border border-[#e0e3e6] rounded-lg overflow-hidden bg-[#f7f9fc]">
              {FAQS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={item.q} className="bg-white">
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      aria-expanded={isOpen}
                      className="w-full px-5 py-4 text-left flex items-center justify-between gap-3 cursor-pointer hover:bg-[#f7f9fc]"
                    >
                      <span className="text-sm font-semibold text-[#001633]">{item.q}</span>
                      <ChevronDown
                        className={`w-4 h-4 text-[#44474e] shrink-0 transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-4 text-sm text-[#44474e] leading-relaxed">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Validated Contact & Operations Support Form */}
          <div className="lg:col-span-6 bg-[#f7f9fc] border border-[#e0e3e6] rounded-xl p-6 sm:p-7 space-y-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                Operations & Enterprise Support
              </p>
              <h2 className="mt-1 font-display text-xl font-bold text-[#001633]">
                Speak with our freight desk
              </h2>
              <p className="text-xs text-[#44474e] mt-1">
                Inquiries are routed directly to the Golden Wheels Governance & Onboarding queue.
              </p>
            </div>

            {inqSubmittedId && (
              <div className="p-3.5 rounded-lg bg-[#e6f4ec] border border-[#a7dec0] text-xs text-[#218653] font-medium">
                Request logged (<span className="font-mono font-bold">{inqSubmittedId}</span>). Our
                operations officer has been notified.
              </div>
            )}

            <form onSubmit={handleSupportSubmit} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                    Your Name
                  </label>
                  <input
                    type="text"
                    required
                    value={inqName}
                    onChange={(e) => setInqName(e.target.value)}
                    placeholder="e.g. Rajesh Nair"
                    className="w-full h-11 px-3 rounded border border-[#c4c6cf] bg-white text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                    Mobile or Work Email
                  </label>
                  <input
                    type="text"
                    required
                    value={inqContact}
                    onChange={(e) => setInqContact(e.target.value)}
                    placeholder="+91 98200 11223 or email"
                    className="w-full h-11 px-3 rounded border border-[#c4c6cf] bg-white text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                    Stakeholder Role
                  </label>
                  <select
                    value={inqRole}
                    onChange={(e) => setInqRole(e.target.value)}
                    className="w-full h-11 px-3 rounded border border-[#c4c6cf] bg-white text-sm"
                  >
                    <option value="Consignor / Shipper">Consignor / Shipper</option>
                    <option value="Fleet / Truck Owner">Fleet / Truck Owner</option>
                    <option value="Service Connect Partner (Garage / Mechanic / Parts)">
                      Service Connect Partner (Garage / Mechanic / Parts)
                    </option>
                    <option value="Logistics Compliance Partner">Logistics Compliance Partner</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                    Topic
                  </label>
                  <select
                    value={inqTopic}
                    onChange={(e) => setInqTopic(e.target.value)}
                    className="w-full h-11 px-3 rounded border border-[#c4c6cf] bg-white text-sm"
                  >
                    <option value="Enterprise Fleet Onboarding">Enterprise Fleet Onboarding</option>
                    <option value="Vahan & Sarathi Compliance">Vahan & Sarathi Compliance</option>
                    <option value="Escrow & GST Billing">Escrow & GST Billing</option>
                    <option value="Corridor Contract Rates">Corridor Contract Rates</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                  Requirement Details
                </label>
                <textarea
                  rows={3}
                  required
                  value={inqMessage}
                  onChange={(e) => setInqMessage(e.target.value)}
                  placeholder="Share corridor, fleet size, or compliance question..."
                  className="w-full p-3 rounded border border-[#c4c6cf] bg-white text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={inqBusy}
                className="w-full h-11 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Send className="w-4 h-4" />
                <span>{inqBusy ? 'Sending Inquiry...' : 'Submit Support Inquiry'}</span>
              </button>
            </form>
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="mt-auto bg-[#001633] text-[#afc7f3] py-6 px-4 sm:px-8 border-t border-[#102b4e]">
        <div className="max-w-[1280px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs">
          <span>© 2026 Golden Wheels Roadlines · Pan-India B2B Freight Network</span>
          <span>Payments, Vahan RC & Sarathi DL checks run in sandbox/test mode for evaluation.</span>
        </div>
      </footer>
    </div>
  );
}

