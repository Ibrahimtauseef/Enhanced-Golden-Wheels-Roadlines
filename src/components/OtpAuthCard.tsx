import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Building2,
  ChevronLeft,
  Route,
  ShieldCheck,
  Truck,
  UserPlus,
  Wrench,
} from 'lucide-react';
import { CitySelect } from './CitySelect';
import { useToast } from './ToastContext';
import { defaultHomeForRole, useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';
import { useRouter } from '../lib/router';
import type { Company, Role, User } from '../types';

export type AuthMode = 'login' | 'register';

export function isRedirectAllowedForRole(redirectTo: string | undefined, role: Role): boolean {
  if (!redirectTo) return false;
  const clean = redirectTo.split('?')[0];
  if (clean.startsWith('/admin')) return role === 'ADMIN';
  if (clean.startsWith('/service-provider')) return role === 'SERVICE_PROVIDER' || role === 'ADMIN';
  if (clean.startsWith('/service-connect')) return role === 'TRANSPORTER' || role === 'ADMIN';
  if (clean.startsWith('/transporter/drivers')) return role === 'TRANSPORTER' || role === 'ADMIN';
  if (clean.startsWith('/transporter/vehicles/')) return role === 'TRANSPORTER' || role === 'ADMIN';
  if (clean.startsWith('/transporter')) return role === 'TRANSPORTER';
  if (clean.startsWith('/consignor/trucks')) return role === 'CONSIGNOR' || role === 'TRANSPORTER' || role === 'ADMIN';
  if (clean.startsWith('/consignor') || clean.startsWith('/bookings/')) return role === 'CONSIGNOR';
  if (clean.startsWith('/loads/')) return role === 'CONSIGNOR' || role === 'TRANSPORTER';
  if (clean.startsWith('/trips/')) return true;
  return true;
}

interface OtpAuthCardProps {
  initialMode?: AuthMode;
  initialRole?: Role;
  redirectTo?: string;
  contextBanner?: string;
  titleOverride?: string;
  subtitleOverride?: string;
}

export function OtpAuthCard({
  initialMode = 'login',
  initialRole = 'CONSIGNOR',
  redirectTo,
  contextBanner,
  titleOverride,
  subtitleOverride,
}: OtpAuthCardProps) {
  const { setSession, loginDemo } = useAuth();
  const { navigate } = useRouter();
  const { pushToast } = useToast();
  const { t } = useI18n();
  const uid = useId();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const otpSectionRef = useRef<HTMLFormElement | null>(null);
  const otpInputsRef = useRef<HTMLDivElement | null>(null);
  const verifyBtnRef = useRef<HTMLButtonElement | null>(null);

  const [mode, setMode] = useState<AuthMode>(initialRole === 'ADMIN' ? 'login' : initialMode);
  const [step, setStep] = useState<'PHONE' | 'OTP'>('PHONE');
  const [phone, setPhone] = useState(() => {
    if (initialRole === 'ADMIN') return '9810099001';
    if (initialMode === 'register') return '';
    if (initialRole === 'SERVICE_PROVIDER') return '9833011223';
    return initialRole === 'TRANSPORTER' ? '9821144556' : '9820011223';
  });
  const [otpDigits, setOtpDigits] = useState(['', '', '', '', '', '']);
  const [role, setRole] = useState<Role>(initialRole);
  const [name, setName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [city, setCity] = useState('Mumbai');
  const [primaryDestCity, setPrimaryDestCity] = useState('Pune');
  const [gstin, setGstin] = useState('');
  const [termsAccepted, setTermsAccepted] = useState(true);
  const [sandboxHint, setSandboxHint] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(0);
  const [otpExpiresIn, setOtpExpiresIn] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [inlineSwitchHint, setInlineSwitchHint] = useState<{
    message: string;
    actionLabel: string;
    action: () => void;
  } | null>(null);

  useEffect(() => {
    const resolvedMode = initialRole === 'ADMIN' ? 'login' : initialMode;
    setMode(resolvedMode);
    setStep('PHONE');
    setInlineSwitchHint(null);
    if (initialRole === 'ADMIN') {
      setPhone('9810099001');
    } else if (
      resolvedMode === 'register' &&
      (phone === '9820011223' ||
        phone === '9821144556' ||
        phone === '9810099001' ||
        phone === '9833011223')
    ) {
      setPhone('');
    }
  }, [initialMode, initialRole]);

  useEffect(() => {
    setRole(initialRole);
  }, [initialRole]);

  const ensureOtpAboveKeyboard = useCallback(() => {
    const vv = window.visualViewport;
    const viewportHeight = vv ? vv.height : window.innerHeight;
    const inputsEl = otpInputsRef.current;
    const cardEl = cardRef.current;

    if (inputsEl) {
      const rect = inputsEl.getBoundingClientRect();
      // Keep the 6-digit OTP input boxes comfortably above the soft keyboard and below the sticky header (64px)
      if (rect.bottom > viewportHeight - 16) {
        const delta = rect.bottom - (viewportHeight - 24);
        window.scrollBy({ top: delta, behavior: 'smooth' });
        return;
      }
      if (rect.top < 72) {
        cardEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
    }
    cardEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  useEffect(() => {
    if (step !== 'OTP') return;
    const focusAndPosition = () => {
      cardRef.current?.scrollIntoView({ behavior: 'auto', block: 'start' });
      const firstBox = document.getElementById(`${uid}-otp-0`) as HTMLInputElement | null;
      firstBox?.focus({ preventScroll: true });
      ensureOtpAboveKeyboard();
    };

    const raf = requestAnimationFrame(focusAndPosition);
    const t1 = window.setTimeout(ensureOtpAboveKeyboard, 140);
    const t2 = window.setTimeout(ensureOtpAboveKeyboard, 360);

    const vv = window.visualViewport;
    vv?.addEventListener('resize', ensureOtpAboveKeyboard);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      vv?.removeEventListener('resize', ensureOtpAboveKeyboard);
    };
  }, [step, uid, ensureOtpAboveKeyboard]);

  useEffect(() => {
    if (countdown <= 0 && otpExpiresIn <= 0) return;
    const timer = setTimeout(() => {
      setCountdown((c) => (c > 0 ? c - 1 : 0));
      setOtpExpiresIn((e) => (e > 0 ? e - 1 : 0));
    }, 1000);
    return () => clearTimeout(timer);
  }, [countdown, otpExpiresIn]);

  const selectRole = (nextRole: Role) => {
    setRole(nextRole);
    setInlineSwitchHint(null);
    if (nextRole === 'ADMIN') {
      setMode('login');
      if (
        !phone.trim() ||
        phone === '9820011223' ||
        phone === '9821144556' ||
        phone === '9833011223'
      ) {
        setPhone('9810099001');
      }
      return;
    }
    if (mode === 'login') {
      if (
        !phone.trim() ||
        phone === '9810099001' ||
        phone === '9820011223' ||
        phone === '9821144556' ||
        phone === '9833011223'
      ) {
        setPhone(
          nextRole === 'TRANSPORTER'
            ? '9821144556'
            : nextRole === 'SERVICE_PROVIDER'
            ? '9833011223'
            : '9820011223'
        );
      }
    }
  };

  const switchMode = (nextMode: AuthMode) => {
    if (nextMode === 'register' && role === 'ADMIN') {
      setRole('TRANSPORTER');
    }
    setMode(nextMode);
    setStep('PHONE');
    setOtpDigits(['', '', '', '', '', '']);
    setSandboxHint(null);
    setInlineSwitchHint(null);
    if (
      nextMode === 'register' &&
      (phone === '9820011223' ||
        phone === '9821144556' ||
        phone === '9810099001' ||
        phone === '9833011223')
    ) {
      setPhone('');
    } else if (nextMode === 'login' && !phone.trim()) {
      setPhone(
        role === 'ADMIN'
          ? '9810099001'
          : role === 'TRANSPORTER'
          ? '9821144556'
          : role === 'SERVICE_PROVIDER'
          ? '9833011223'
          : '9820011223'
      );
    }
  };

  const requestOtp = async (overrideMode?: AuthMode, overrideRole?: Role) => {
    const activeMode = overrideMode ?? mode;
    const activeRole = overrideRole ?? role;
    setSubmitting(true);
    setInlineSwitchHint(null);
    try {
      const res = await api<{
        sent: boolean;
        phone: string;
        sandboxHint?: string;
        registeredRole?: Role;
      }>('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone, mode: activeMode, role: activeRole }),
      });
      setSandboxHint(res.sandboxHint ?? null);
      setOtpDigits(['', '', '', '', '', '']);
      setStep('OTP');
      setCountdown(30);
      setOtpExpiresIn(300);
      pushToast(`OTP sent to ${res.phone}`, 'success');
    } catch (err) {
      const msg = (err as Error).message;
      pushToast(msg, 'error');
      if (msg.includes('not registered yet')) {
        setInlineSwitchHint({
          message: msg,
          actionLabel: 'Switch to Register (New User) →',
          action: () => {
            setMode('register');
            if (role === 'ADMIN') setRole('TRANSPORTER');
            setInlineSwitchHint(null);
          },
        });
      } else if (msg.includes('already registered')) {
        const matchedRole: Role = msg.includes('TRANSPORTER')
          ? 'TRANSPORTER'
          : msg.includes('SERVICE_PROVIDER')
          ? 'SERVICE_PROVIDER'
          : msg.includes('ADMIN')
          ? 'ADMIN'
          : 'CONSIGNOR';
        setInlineSwitchHint({
          message: msg,
          actionLabel: `Switch to Sign In (${matchedRole}) →`,
          action: () => {
            setMode('login');
            setRole(matchedRole);
            setInlineSwitchHint(null);
          },
        });
      } else if (msg.includes('registered as')) {
        const matchedRole: Role = msg.includes('TRANSPORTER')
          ? 'TRANSPORTER'
          : msg.includes('SERVICE_PROVIDER')
          ? 'SERVICE_PROVIDER'
          : msg.includes('ADMIN')
          ? 'ADMIN'
          : 'CONSIGNOR';
        setInlineSwitchHint({
          message: msg,
          actionLabel: `Select ${matchedRole} & Send OTP →`,
          action: () => {
            setRole(matchedRole);
            void requestOtp('login', matchedRole);
          },
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    await requestOtp();
  };

  const handleDigitChange = (index: number, val: string) => {
    const digits = val.replace(/\D/g, '');
    if (digits.length > 1) {
      const next = [...otpDigits];
      for (let idx = 0; idx < 6; idx++) {
        next[idx] = digits[idx] ?? next[idx];
      }
      setOtpDigits(next);
      const focusIdx = Math.min(5, digits.length - 1);
      document.getElementById(`${uid}-otp-${focusIdx}`)?.focus();
      return;
    }
    const clean = digits.slice(-1);
    const next = [...otpDigits];
    next[index] = clean;
    setOtpDigits(next);
    if (clean && index < 5) {
      const el = document.getElementById(`${uid}-otp-${index + 1}`);
      el?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      e.preventDefault();
      const next = [...otpDigits];
      next[index - 1] = '';
      setOtpDigits(next);
      document.getElementById(`${uid}-otp-${index - 1}`)?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      document.getElementById(`${uid}-otp-${index - 1}`)?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      e.preventDefault();
      document.getElementById(`${uid}-otp-${index + 1}`)?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    const next = ['', '', '', '', '', ''];
    for (let idx = 0; idx < pasted.length; idx++) {
      next[idx] = pasted[idx];
    }
    setOtpDigits(next);
    document.getElementById(`${uid}-otp-${Math.min(5, Math.max(0, pasted.length - 1))}`)?.focus();
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = otpDigits.join('');
    if (code.length !== 6) {
      pushToast('Enter all 6 digits of the OTP.', 'error');
      return;
    }
    if (mode === 'register') {
      if (!name.trim() || !companyName.trim()) {
        pushToast('Please enter your Full Name and Company / Fleet Name to register.', 'error');
        return;
      }
      if (!city.trim()) {
        pushToast(
          role === 'TRANSPORTER'
            ? 'Please select or enter your Operating Source City.'
            : 'Please select or enter your Operating City.',
          'error'
        );
        return;
      }
      if (role === 'TRANSPORTER' && !primaryDestCity.trim()) {
        pushToast('Please select or enter the Primary Destination City your truck mainly runs to.', 'error');
        return;
      }
      if (!termsAccepted) {
        pushToast('Please confirm marketplace & KYC verification terms.', 'error');
        return;
      }
    }

    setSubmitting(true);
    try {
      const cleanOrigin = city.trim();
      const cleanDest = primaryDestCity.trim();
      const payload =
        mode === 'register'
          ? {
              phone,
              code,
              mode: 'register',
              role,
              name,
              companyName,
              city: cleanOrigin,
              primaryOriginCity: cleanOrigin,
              primaryDestCity: role === 'TRANSPORTER' ? cleanDest : undefined,
              gstin,
              termsAccepted,
            }
          : { phone, code, mode: 'login', role };

      const res = await api<{ token: string; user: User; company: Company; isNewUser?: boolean }>(
        '/auth/otp/verify',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      setSession(res.token, res.user, res.company);
      pushToast(
        res.isNewUser
          ? `Registered & signed in as ${res.user.name} (${res.user.role})`
          : `Signed in as ${res.user.name} (${res.user.role})`,
        'success'
      );
      const target = isRedirectAllowedForRole(redirectTo, res.user.role)
        ? redirectTo!
        : defaultHomeForRole(res.user.role);
      navigate(target);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminSandboxLogin = async () => {
    setSubmitting(true);
    try {
      const target = isRedirectAllowedForRole(redirectTo, 'ADMIN') ? redirectTo : '/admin';
      await loginDemo('ADMIN', target);
      pushToast('Signed in to Admin Governance Desk.', 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      ref={cardRef}
      id="otp-auth-card"
      className="scroll-mt-20 bg-white border border-[#e0e3e6] rounded-xl p-4 sm:p-8 text-[#191c1e]"
    >
      {contextBanner && (
        <div className="mb-4 p-3 rounded-lg bg-[#d5e3ff]/45 border border-[#afc7f3] text-xs font-medium text-[#001633]">
          {contextBanner}
        </div>
      )}

      {step === 'PHONE' ? (
        <>
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#001633] leading-tight">
              {titleOverride ||
                (mode === 'register'
                  ? t('login.registerTitle', 'Register on Golden Wheels Roadlines')
                  : t('login.title'))}
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-[#44474e]">
              {subtitleOverride ||
                (mode === 'register'
                  ? t(
                      'login.registerSubtitle',
                      'Create your Consignor (Factory), Transporter (Fleet), or Service Connect Partner (Garage / Mechanic / Parts) account via mobile OTP.'
                    )
                  : 'Select your role and enter your registered mobile number to sign in via OTP.')}
            </p>
          </div>

          {/* Sign In / Register Switch */}
          <div className="mt-4 sm:mt-5 grid grid-cols-2 p-1 rounded-lg bg-[#f2f4f7] border border-[#e0e3e6]">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`h-9 px-2 rounded-md text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer truncate ${
                mode === 'login'
                  ? 'bg-white text-[#001633] shadow-sm'
                  : 'text-[#44474e] hover:text-[#001633]'
              }`}
            >
              Sign In (Mobile OTP)
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`h-9 px-2 rounded-md text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer truncate ${
                mode === 'register'
                  ? 'bg-white text-[#001633] shadow-sm'
                  : 'text-[#44474e] hover:text-[#001633]'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Register (New User)</span>
            </button>
          </div>
        </>
      ) : (
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#e0e3e6]">
          <div className="min-w-0">
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#001633] leading-tight">
              {mode === 'register' ? 'Verify OTP & Complete Registration' : 'Enter 6-Digit OTP'}
            </h2>
            <p className="mt-0.5 text-xs text-[#44474e] tabular-nums">
              Sent to <strong className="text-[#001633]">+91 {phone}</strong> ·{' '}
              <span className="font-semibold text-[#3e608b]">{role}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => setStep('PHONE')}
            className="h-8 px-2.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] inline-flex items-center gap-1 shrink-0 cursor-pointer whitespace-nowrap"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Edit Number</span>
          </button>
        </div>
      )}

      {step === 'PHONE' ? (
        <form onSubmit={handleRequestOtp} className="mt-5 space-y-5">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-2">
              {mode === 'register'
                ? '1. Select Account Role (New Registration)'
                : '1. Select Role to Sign In'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => selectRole('CONSIGNOR')}
                className={`p-3.5 rounded-lg border text-left transition-colors cursor-pointer ${
                  role === 'CONSIGNOR'
                    ? 'border-[#001633] bg-[#d5e3ff]/40 text-[#001633]'
                    : 'border-[#c4c6cf] bg-white text-[#44474e] hover:border-[#001633]'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-sm text-[#001633]">
                  <Building2 className="w-4 h-4 text-[#001633] shrink-0" />
                  <span>Consignor (Factory)</span>
                </div>
                <div className="text-xs mt-1 text-[#44474e]">
                  Factories &amp; shippers · Post loads, find trucks &amp; track trips
                </div>
              </button>

              <button
                type="button"
                onClick={() => selectRole('TRANSPORTER')}
                className={`p-3.5 rounded-lg border text-left transition-colors cursor-pointer ${
                  role === 'TRANSPORTER'
                    ? 'border-[#001633] bg-[#d5e3ff]/40 text-[#001633]'
                    : 'border-[#c4c6cf] bg-white text-[#44474e] hover:border-[#001633]'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-sm text-[#001633]">
                  <Truck className="w-4 h-4 text-[#3e608b] shrink-0" />
                  <span>Transporter (Truck Owner)</span>
                </div>
                <div className="text-xs mt-1 text-[#44474e]">
                  Truck owners &amp; fleets · Find loads, bid, post trucks &amp; dispatch
                </div>
              </button>

              <button
                type="button"
                onClick={() => selectRole('SERVICE_PROVIDER')}
                className={`sm:col-span-2 p-3.5 rounded-lg border text-left transition-colors cursor-pointer ${
                  role === 'SERVICE_PROVIDER'
                    ? 'border-[#9e5305] bg-[#fff3e6]/70 text-[#001633]'
                    : 'border-[#c4c6cf] bg-white text-[#44474e] hover:border-[#9e5305]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-sm text-[#001633]">
                    <Wrench className="w-4 h-4 text-[#9e5305] shrink-0" />
                    <span>Service Connect Partner (Garage / Mechanic / Parts)</span>
                  </div>
                  {mode === 'login' && (
                    <span className="text-[11px] font-mono font-semibold text-[#9e5305]">
                      +91 9833011223
                    </span>
                  )}
                </div>
                <div className="text-xs mt-1 text-[#44474e]">
                  Truck garages, mechanics, tyre &amp; spare parts shops · Inspect, quote &amp; invoice fleets
                </div>
              </button>

              {mode === 'login' && (
                <button
                  type="button"
                  onClick={() => selectRole('ADMIN')}
                  className={`sm:col-span-2 p-3.5 rounded-lg border text-left transition-colors cursor-pointer ${
                    role === 'ADMIN'
                      ? 'border-[#218653] bg-[#e6f4ec]/70 text-[#001633]'
                      : 'border-[#c4c6cf] bg-white text-[#44474e] hover:border-[#218653]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-sm text-[#001633]">
                      <ShieldCheck className="w-4 h-4 text-[#218653] shrink-0" />
                      <span>Admin Governance</span>
                    </div>
                    <span className="text-[11px] font-mono font-semibold text-[#218653]">
                      +91 9810099001
                    </span>
                  </div>
                  <div className="text-xs mt-1 text-[#44474e]">
                    Add trucks for owners, add loads for transporters, and manage all approvals
                  </div>
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
              {mode === 'register'
                ? '2. Mobile Number (New User Registration)'
                : '2. Registered Mobile Number'}
            </label>
            <div className="flex">
              <span className="inline-flex items-center px-3.5 h-11 rounded-l border border-r-0 border-[#c4c6cf] bg-[#f2f4f7] text-sm font-semibold text-[#001633] tabular-nums">
                +91
              </span>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setInlineSwitchHint(null);
                }}
                placeholder={mode === 'register' ? 'Enter your 10-digit mobile number' : '9820011223'}
                className="flex-1 h-11 px-3.5 rounded-r border border-[#c4c6cf] bg-white text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3e608b]"
              />
            </div>

            {mode === 'login' ? (
              <p className="mt-1.5 text-xs text-[#74777f]">
                Registered test numbers:{' '}
                <button
                  type="button"
                  onClick={() => {
                    setRole('CONSIGNOR');
                    setPhone('9820011223');
                    setInlineSwitchHint(null);
                  }}
                  className="text-[#3e608b] font-semibold hover:underline cursor-pointer"
                >
                  9820011223 (Consignor)
                </button>
                {', '}
                <button
                  type="button"
                  onClick={() => {
                    setRole('TRANSPORTER');
                    setPhone('9821144556');
                    setInlineSwitchHint(null);
                  }}
                  className="text-[#3e608b] font-semibold hover:underline cursor-pointer"
                >
                  9821144556 (Transporter)
                </button>
                {', '}
                <button
                  type="button"
                  onClick={() => {
                    setRole('SERVICE_PROVIDER');
                    setPhone('9833011223');
                    setInlineSwitchHint(null);
                  }}
                  className="text-[#9e5305] font-semibold hover:underline cursor-pointer"
                >
                  9833011223 (Workshop)
                </button>
                {', '}
                <button
                  type="button"
                  onClick={() => {
                    setRole('ADMIN');
                    setPhone('9810099001');
                    setInlineSwitchHint(null);
                  }}
                  className="text-[#218653] font-semibold hover:underline cursor-pointer"
                >
                  9810099001 (Admin)
                </button>
                .
              </p>
            ) : (
              <p className="mt-1.5 text-xs text-[#74777f]">
                Enter a new 10-digit mobile number. You will fill your registration details after OTP
                verification.
              </p>
            )}
          </div>

          {inlineSwitchHint && (
            <div className="p-3 rounded-lg bg-[#fff3e6] border border-[#ffb77d] text-xs text-[#001633] space-y-2">
              <div>{inlineSwitchHint.message}</div>
              <button
                type="button"
                onClick={inlineSwitchHint.action}
                className="font-bold text-[#001633] underline underline-offset-2 cursor-pointer"
              >
                {inlineSwitchHint.actionLabel}
              </button>
            </div>
          )}

          <div className="space-y-2.5">
            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <span>
                {submitting
                  ? 'Sending OTP...'
                  : mode === 'register'
                  ? 'Send OTP to Register'
                  : role === 'ADMIN'
                  ? 'Send Admin OTP'
                  : 'Send OTP'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>

            {mode === 'login' && role === 'ADMIN' && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleAdminSandboxLogin()}
                className="w-full h-10 rounded-lg border border-[#218653] bg-[#e6f4ec]/60 hover:bg-[#e6f4ec] text-[#145c38] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Direct Admin Governance Desk Sign-In (Sandbox)</span>
              </button>
            )}
          </div>
        </form>
      ) : (
        <form
          ref={otpSectionRef}
          onSubmit={handleVerifyOtp}
          className="mt-3.5 sm:mt-4 space-y-3.5 sm:space-y-4"
        >
          {sandboxHint && (
            <div className="px-3 py-2 rounded-lg bg-[#f2f4f7] border border-[#c4c6cf] text-xs text-[#001633] flex items-center justify-between gap-2">
              <span>
                Sandbox OTP Code:{' '}
                <strong className="font-mono text-sm tracking-widest text-[#001633]">
                  {sandboxHint}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setOtpDigits(sandboxHint.split(''));
                  requestAnimationFrame(() => verifyBtnRef.current?.focus());
                }}
                className="px-2.5 py-1 rounded border border-[#3e608b] bg-white hover:bg-[#e8f0fe] text-[#001633] font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                Auto-fill
              </button>
            </div>
          )}

          <div ref={otpInputsRef} className="space-y-2 scroll-mt-24">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`${uid}-otp-0`}
                className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]"
              >
                Enter 6-Digit OTP *
              </label>
              <span
                className={`text-[11px] font-medium tabular-nums ${
                  otpExpiresIn > 0 ? 'text-[#218653]' : 'text-[#ba1a1a]'
                }`}
              >
                {otpExpiresIn > 0
                  ? `Valid for ${Math.floor(otpExpiresIn / 60)}:${String(otpExpiresIn % 60).padStart(2, '0')}`
                  : 'OTP expired — resend'}
              </span>
            </div>

            <div className="grid grid-cols-6 gap-2 sm:gap-2.5 w-full max-w-[360px]">
              {otpDigits.map((digit, i) => (
                <input
                  key={i}
                  id={`${uid}-otp-${i}`}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete={i === 0 ? 'one-time-code' : 'off'}
                  maxLength={i === 0 ? 6 : 1}
                  value={digit}
                  onFocus={() => window.setTimeout(ensureOtpAboveKeyboard, 120)}
                  onChange={(e) => handleDigitChange(i, e.target.value)}
                  onKeyDown={(e) => handleOtpKeyDown(i, e)}
                  onPaste={handleOtpPaste}
                  aria-label={`OTP digit ${i + 1}`}
                  placeholder="·"
                  className={`w-full h-12 text-center font-mono text-lg font-bold border rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-[#3e608b] focus:border-[#001633] ${
                    digit
                      ? 'border-[#001633] bg-[#f7f9fc] text-[#001633]'
                      : 'border-[#9fa3ab] bg-white text-[#001633]'
                  }`}
                />
              ))}
            </div>
          </div>

          {mode === 'register' && (
            <div className="space-y-4 pt-1 border-t border-[#e0e3e6]">
              <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b] pt-2">
                New{' '}
                {role === 'TRANSPORTER'
                  ? 'Transporter / Truck Owner'
                  : role === 'SERVICE_PROVIDER'
                  ? 'Workshop / Service Connect Partner'
                  : 'Consignor / Factory'}{' '}
                Registration Details
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Vikram Singh"
                    className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                    {role === 'TRANSPORTER'
                      ? 'Fleet / Owner Name *'
                      : role === 'SERVICE_PROVIDER'
                      ? 'Workshop / Garage Name *'
                      : 'Factory / Company Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder={
                      role === 'TRANSPORTER'
                        ? 'e.g. Mahadev Transport'
                        : role === 'SERVICE_PROVIDER'
                        ? 'e.g. Highway Diesel & Brake Works'
                        : 'e.g. Bharat Steel Works'
                    }
                    className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm"
                  />
                </div>
                {role === 'TRANSPORTER' ? (
                  <div className="sm:col-span-2 p-3.5 rounded-lg bg-[#f7f9fc] border border-[#c4c6cf] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#001633]">
                        <Route className="w-3.5 h-3.5 text-[#3e608b]" />
                        <span>Primary Operating Route (Source → Destination) *</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const prevOrigin = city;
                          setCity(primaryDestCity);
                          setPrimaryDestCity(prevOrigin);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#3e608b] hover:text-[#001633] cursor-pointer"
                      >
                        <ArrowLeftRight className="w-3 h-3" />
                        <span>Swap</span>
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <CitySelect
                        id={`${uid}-reg-source-city`}
                        label="Operating Source City (From) *"
                        value={city}
                        onChange={setCity}
                        allowCustom
                        customPlaceholder="e.g. Durgapur, Pune, Bhiwandi..."
                        compact
                      />
                      <CitySelect
                        id={`${uid}-reg-dest-city`}
                        label="Primary Destination City (To) *"
                        value={primaryDestCity}
                        onChange={setPrimaryDestCity}
                        allowCustom
                        customPlaceholder="e.g. Kolkata, Delhi, Mumbai..."
                        compact
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#d5e3ff]/60 border border-[#afc7f3] font-semibold text-[#001633]">
                        <span>Main Route:</span>
                        <span>
                          {city.trim() || 'Source'} → {primaryDestCity.trim() || 'Destination'}
                        </span>
                      </span>
                      <span className="text-[11px] text-[#44474e]">
                        Used to predict matching corridor &amp; return loads for your trucks.
                      </span>
                    </div>
                  </div>
                ) : (
                  <div>
                    <CitySelect
                      id={`${uid}-reg-operating-city`}
                      label="Operating City *"
                      value={city}
                      onChange={setCity}
                      allowCustom
                      customPlaceholder="e.g. Durgapur, Chakan MIDC..."
                      compact
                    />
                  </div>
                )}
                <div className={role === 'TRANSPORTER' ? 'sm:col-span-2' : ''}>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                    GSTIN (Optional)
                  </label>
                  <input
                    type="text"
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    placeholder="27AABCU9603R1ZM"
                    className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm font-mono uppercase"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6] text-xs text-[#44474e] cursor-pointer">
                <input
                  type="checkbox"
                  checked={termsAccepted}
                  onChange={(e) => setTermsAccepted(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I agree to the Golden Wheels Escrow Terms and authorize GST, Vahan RC, and Sarathi
                  DL verification checks where applicable.
                </span>
              </label>
            </div>
          )}

          <div className="flex items-center justify-between text-xs text-[#44474e]">
            <button
              type="button"
              onClick={() => setStep('PHONE')}
              className="text-[#3e608b] hover:underline font-medium cursor-pointer"
            >
              Change mobile number
            </button>
            {countdown > 0 ? (
              <span>Resend available in {countdown}s</span>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void requestOtp()}
                className="text-[#3e608b] hover:underline font-semibold cursor-pointer"
              >
                Resend OTP
              </button>
            )}
          </div>

          <button
            ref={verifyBtnRef}
            type="submit"
            disabled={submitting}
            className="w-full h-11 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            {submitting
              ? 'Verifying...'
              : mode === 'register'
              ? 'Verify & Complete Registration'
              : 'Verify & Sign In'}
          </button>
        </form>
      )}
    </div>
  );
}
