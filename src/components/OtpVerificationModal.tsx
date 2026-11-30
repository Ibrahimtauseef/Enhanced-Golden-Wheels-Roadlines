import React, { useEffect, useId, useState } from 'react';
import { CheckCircle2, KeyRound, RefreshCw, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { formatDateTimeIN } from '../types';
import { BottomSheetModal } from './BottomSheetModal';
import { useToast } from './ToastContext';

interface OtpVerificationModalProps {
  open: boolean;
  onClose: () => void;
  purpose?: string;
  onVerified?: (verifiedAt: string) => void;
}

export function OtpVerificationModal({
  open,
  onClose,
  purpose = 'Account & Session Security Verification',
  onVerified,
}: OtpVerificationModalProps) {
  const { user, markOtpVerified } = useAuth();
  const { pushToast } = useToast();
  const uid = useId();

  const [step, setStep] = useState<'IDLE' | 'OTP'>('IDLE');
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [sandboxHint, setSandboxHint] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setStep('IDLE');
      setDigits(['', '', '', '', '', '']);
      setSandboxHint(null);
      setCountdown(0);
    }
  }, [open]);

  useEffect(() => {
    if (countdown <= 0) return;
    const t = setTimeout(() => setCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [countdown]);

  useEffect(() => {
    if (open && step === 'OTP') {
      const raf = requestAnimationFrame(() => {
        document.getElementById(`${uid}-slot-0`)?.focus();
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [open, step, uid]);

  if (!user) return null;

  const requestSessionOtp = async () => {
    setBusy(true);
    try {
      const res = await api<{
        sent: boolean;
        phone: string;
        sandboxHint?: string;
      }>('/auth/otp/session-request', {
        method: 'POST',
        body: JSON.stringify({ purpose }),
      });
      setSandboxHint(res.sandboxHint ?? null);
      setDigits(['', '', '', '', '', '']);
      setStep('OTP');
      setCountdown(30);
      pushToast(`6-digit OTP sent to ${res.phone}`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDigitChange = (index: number, val: string) => {
    const cleanAll = val.replace(/\D/g, '');
    if (cleanAll.length > 1) {
      const next = [...digits];
      for (let i = 0; i < 6; i++) next[i] = cleanAll[i] ?? next[i];
      setDigits(next);
      document.getElementById(`${uid}-slot-${Math.min(5, cleanAll.length - 1)}`)?.focus();
      return;
    }
    const clean = cleanAll.slice(-1);
    const next = [...digits];
    next[index] = clean;
    setDigits(next);
    if (clean && index < 5) {
      document.getElementById(`${uid}-slot-${index + 1}`)?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      e.preventDefault();
      const next = [...digits];
      next[index - 1] = '';
      setDigits(next);
      document.getElementById(`${uid}-slot-${index - 1}`)?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      document.getElementById(`${uid}-slot-${index - 1}`)?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      e.preventDefault();
      document.getElementById(`${uid}-slot-${index + 1}`)?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    const next = ['', '', '', '', '', ''];
    for (let i = 0; i < pasted.length; i++) next[i] = pasted[i];
    setDigits(next);
    document.getElementById(`${uid}-slot-${Math.min(5, Math.max(0, pasted.length - 1))}`)?.focus();
  };

  const verifySessionOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = digits.join('');
    if (code.length !== 6) {
      pushToast('Enter all 6 digits of the OTP.', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ verified: boolean; verifiedAt: string; phone: string }>(
        '/auth/otp/session-verify',
        {
          method: 'POST',
          body: JSON.stringify({ code, purpose }),
        }
      );
      markOtpVerified(res.verifiedAt);
      pushToast(`Mobile number ${res.phone} verified via OTP.`, 'success');
      onVerified?.(res.verifiedAt);
      onClose();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheetModal
      open={open}
      onClose={onClose}
      title="Mobile OTP Verification"
      maxWidthClass="sm:max-w-md"
    >
      <div className="space-y-4">
        <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              Registered Session Mobile
            </span>
            {user.otpVerifiedAt ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#e6f4ec] text-[#218653] text-[11px] font-semibold">
                <CheckCircle2 className="w-3 h-3" />
                Verified
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#fff3e6] text-[#b55f06] text-[11px] font-semibold">
                <KeyRound className="w-3 h-3" />
                Unverified Sandbox
              </span>
            )}
          </div>
          <div className="font-mono text-sm font-bold text-[#001633]">{user.phone}</div>
          <div className="text-xs text-[#44474e]">
            {user.name} · {user.role}
          </div>
          {user.otpVerifiedAt && (
            <div className="text-[11px] text-[#218653]">
              Last verified: {formatDateTimeIN(user.otpVerifiedAt)}
            </div>
          )}
        </div>

        <div className="text-xs text-[#44474e] leading-relaxed">
          <strong className="text-[#001633]">Purpose:</strong> {purpose}
        </div>

        {step === 'IDLE' ? (
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 h-10 rounded-lg border border-[#c4c6cf] text-sm font-semibold text-[#191c1e] cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void requestSessionOtp()}
              className="inline-flex items-center gap-2 px-4 h-10 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              <ShieldCheck className="w-4 h-4 text-[#a7dec0]" />
              <span>{busy ? 'Sending OTP...' : 'Send 6-Digit OTP'}</span>
            </button>
          </div>
        ) : (
          <form onSubmit={verifySessionOtp} className="space-y-4">
            {sandboxHint && (
              <div className="p-2.5 rounded bg-[#f2f4f7] border border-[#c4c6cf] text-xs text-[#001633] flex items-center justify-between gap-2">
                <span>
                  Sandbox OTP:{' '}
                  <strong className="font-mono tracking-widest">{sandboxHint}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setDigits(sandboxHint.split(''))}
                  className="text-[#3e608b] font-semibold hover:underline cursor-pointer"
                >
                  Auto-fill
                </button>
              </div>
            )}

            <div className="grid grid-cols-6 gap-2 max-w-[320px] mx-auto">
              {digits.map((digit, i) => (
                <input
                  key={i}
                  id={`${uid}-slot-${i}`}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete={i === 0 ? 'one-time-code' : 'off'}
                  maxLength={i === 0 ? 6 : 1}
                  value={digit}
                  onChange={(e) => handleDigitChange(i, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(i, e)}
                  onPaste={handlePaste}
                  aria-label={`Session OTP digit ${i + 1}`}
                  placeholder="·"
                  className="w-full h-12 text-center font-mono text-lg font-bold border border-[#9fa3ab] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#3e608b] focus:border-[#001633]"
                />
              ))}
            </div>

            <div className="flex items-center justify-between text-xs text-[#44474e]">
              <span>5-minute validity</span>
              {countdown > 0 ? (
                <span>Resend in {countdown}s</span>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void requestSessionOtp()}
                  className="inline-flex items-center gap-1 text-[#3e608b] font-semibold hover:underline cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Resend OTP</span>
                </button>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 h-10 rounded-lg border border-[#c4c6cf] text-sm font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-5 h-10 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Verifying...' : 'Verify OTP'}
              </button>
            </div>
          </form>
        )}
      </div>
    </BottomSheetModal>
  );
}
