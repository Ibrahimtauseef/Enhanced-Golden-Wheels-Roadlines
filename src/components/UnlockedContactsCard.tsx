import { useState } from 'react';
import { Check, Copy, Lock, Phone, ShieldCheck, User } from 'lucide-react';
import { useToast } from './ToastContext';
import { getAdvancePercent, type Booking, type Vehicle } from '../types';

function sanitizeTelHref(phone: string): string {
  const cleaned = phone.replace(/[^\d+]/g, '');
  return `tel:${cleaned}`;
}

interface UnlockedContactsCardProps {
  booking: Booking;
  vehicle?: Vehicle | null;
  compact?: boolean;
}

export function UnlockedContactsCard({
  booking,
  vehicle,
  compact = false,
}: UnlockedContactsCardProps) {
  const { pushToast } = useToast();
  const [copiedKey, setCopiedKey] = useState<'owner' | 'driver' | null>(null);

  const advPct = getAdvancePercent(booking);
  const isUnlocked = Boolean(
    booking.advancePaid && (booking.contactsUnlocked || booking.ownerPhone || booking.driverPhone)
  );

  const ownerName = booking.ownerContactName || vehicle?.ownerContactName || 'Fleet Owner';
  const ownerPhone = isUnlocked ? booking.ownerPhone || vehicle?.ownerPhone : undefined;
  const driverName = booking.driverName || vehicle?.driverName;
  const driverPhone = isUnlocked ? booking.driverPhone || vehicle?.driverPhone : undefined;

  const handleCopy = async (key: 'owner' | 'driver', label: string, phone: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(phone);
      }
      setCopiedKey(key);
      pushToast(`${label} number copied: ${phone}`, 'success');
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      pushToast(`Could not copy automatically. Number: ${phone}`, 'info');
    }
  };

  if (!isUnlocked) {
    return (
      <div
        className={`rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] flex items-start gap-2.5 ${
          compact ? 'p-3' : 'p-3.5'
        }`}
      >
        <Lock className="w-4 h-4 text-[#44474e] shrink-0 mt-0.5" aria-hidden="true" />
        <div className="min-w-0 text-xs text-[#44474e] space-y-0.5">
          <div className="font-semibold text-[#001633]">
            Fleet Owner &amp; Driver Contacts Protected
          </div>
          <p className="leading-relaxed">
            {booking.contactsLockReason ||
              `Fleet Owner and Driver mobile numbers unlock automatically as soon as the ${advPct}% escrow advance payment is completed.`}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`rounded-lg border border-[#a7dec0] bg-[#f4fbf7] space-y-3 ${
        compact ? 'p-3.5' : 'p-4'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#218653] shrink-0" aria-hidden="true" />
          <span className="text-xs font-bold uppercase tracking-[0.07em] text-[#001633]">
            Direct Dispatch Contacts Unlocked
          </span>
        </div>
        <span className="text-[11px] font-semibold text-[#218653]">
          {advPct}% Escrow Verified
        </span>
      </div>

      <div className="space-y-2.5">
        {/* Fleet Owner Contact */}
        <div className="bg-white border border-[#d7eadd] rounded-lg p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
              Fleet Owner
            </div>
            <div className="flex items-center gap-1.5 mt-0.5">
              <User className="w-3.5 h-3.5 text-[#3e608b] shrink-0" aria-hidden="true" />
              <span className="text-sm font-semibold text-[#001633] truncate">{ownerName}</span>
            </div>
            <div className="font-mono text-sm font-bold text-[#001633] tabular-nums mt-0.5">
              {ownerPhone || 'Number unavailable'}
            </div>
          </div>

          {ownerPhone && (
            <div className="flex items-center gap-2 shrink-0 no-print">
              <a
                href={sanitizeTelHref(ownerPhone)}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold transition-colors"
              >
                <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Call Owner</span>
              </a>
              <button
                type="button"
                onClick={() => void handleCopy('owner', 'Fleet Owner', ownerPhone)}
                aria-label={`Copy Fleet Owner phone ${ownerPhone}`}
                className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] px-2.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold cursor-pointer"
              >
                {copiedKey === 'owner' ? (
                  <Check className="w-3.5 h-3.5 text-[#218653]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          )}
        </div>

        {/* Driver Contact */}
        <div className="bg-white border border-[#d7eadd] rounded-lg p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
              Assigned Driver
            </div>
            <div className="flex items-center gap-1.5 mt-0.5">
              <User className="w-3.5 h-3.5 text-[#218653] shrink-0" aria-hidden="true" />
              <span className="text-sm font-semibold text-[#001633] truncate">
                {driverName || 'Pending Transporter Assignment'}
              </span>
            </div>
            {driverPhone ? (
              <div className="font-mono text-sm font-bold text-[#001633] tabular-nums mt-0.5">
                {driverPhone}
              </div>
            ) : (
              <div className="text-xs text-[#44474e] mt-0.5">
                Driver mobile appears as soon as the transporter assigns a truck &amp; driver in
                Dispatch. Call the Fleet Owner above to coordinate immediately.
              </div>
            )}
          </div>

          {driverPhone && (
            <div className="flex items-center gap-2 shrink-0 no-print">
              <a
                href={sanitizeTelHref(driverPhone)}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 rounded-lg bg-[#218653] hover:bg-[#196b42] text-white text-xs font-semibold transition-colors"
              >
                <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Call Driver</span>
              </a>
              <button
                type="button"
                onClick={() => void handleCopy('driver', 'Driver', driverPhone)}
                aria-label={`Copy Driver phone ${driverPhone}`}
                className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] px-2.5 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold cursor-pointer"
              >
                {copiedKey === 'driver' ? (
                  <Check className="w-3.5 h-3.5 text-[#218653]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
