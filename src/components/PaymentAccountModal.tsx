import { useEffect, useState, type FormEvent } from 'react';
import { Building2, CheckCircle2, Landmark, Smartphone, X } from 'lucide-react';
import { api } from '../lib/api';
import type { PayoutAccount, PayoutMethodType } from '../types';
import { useToast } from './ToastContext';

interface PaymentAccountModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  /** When provided by Admin, saves directly to /api/admin/payout-accounts/:companyId */
  targetCompanyId?: string;
  targetCompanyName?: string;
  initialAccount?: PayoutAccount | null;
  onSaved?: (account: PayoutAccount) => void;
}

export function PaymentAccountModal({
  open,
  onClose,
  title,
  subtitle,
  targetCompanyId,
  targetCompanyName,
  initialAccount,
  onSaved,
}: PaymentAccountModalProps) {
  const { pushToast } = useToast();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [accountHolderName, setAccountHolderName] = useState('');
  const [preferredMethod, setPreferredMethod] = useState<PayoutMethodType>('BOTH');
  const [upiId, setUpiId] = useState('');
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [existingMasked, setExistingMasked] = useState<string | undefined>(undefined);
  const [ifsc, setIfsc] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');

  useEffect(() => {
    if (!open) return;
    const hydrate = (acc: PayoutAccount | null) => {
      setAccountHolderName(acc?.accountHolderName || targetCompanyName || '');
      setPreferredMethod(acc?.preferredMethod || 'BOTH');
      setUpiId(acc?.upiId || '');
      setBankName(acc?.bankName || '');
      setAccountNumber('');
      setExistingMasked(acc?.accountNumberMasked);
      setIfsc(acc?.ifsc || '');
      setWhatsappNumber(acc?.whatsappNumber || '');
      setMobileNumber(acc?.mobileNumber || '');
    };

    if (initialAccount !== undefined) {
      hydrate(initialAccount);
      return;
    }

    if (!targetCompanyId) {
      setLoading(true);
      api<{ account: PayoutAccount | null }>('/payout-accounts/me')
        .then((res) => hydrate(res.account))
        .catch((err) => pushToast((err as Error).message, 'error'))
        .finally(() => setLoading(false));
    } else {
      hydrate(null);
    }
  }, [open, initialAccount, targetCompanyId, targetCompanyName, pushToast]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const endpoint = targetCompanyId
        ? `/admin/payout-accounts/${targetCompanyId}`
        : '/payout-accounts/me';
      const method = targetCompanyId ? 'POST' : 'PUT';
      const res = await api<{ account: PayoutAccount }>(endpoint, {
        method,
        body: JSON.stringify({
          accountHolderName,
          preferredMethod,
          upiId,
          bankName,
          accountNumber: accountNumber.trim() || undefined,
          ifsc: ifsc.trim().toUpperCase(),
          whatsappNumber: whatsappNumber.trim() || undefined,
          mobileNumber: mobileNumber.trim() || undefined,
          verifiedByAdmin: Boolean(targetCompanyId),
        }),
      });
      pushToast(
        targetCompanyId
          ? `Linked & verified payout account for ${targetCompanyName || res.account.companyName}.`
          : 'Bank & UPI payout details saved.',
        'success'
      );
      onSaved?.(res.account);
      onClose();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#001633]/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white border border-[#e0e3e6] rounded-xl shadow-2xl w-full max-w-lg overflow-hidden">
        <div className="px-5 py-4 bg-[#001633] text-white flex items-start justify-between gap-3">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#afc7f3]">
              Golden Wheels Escrow · Payout &amp; Refund Linking
            </div>
            <h3 className="font-display text-base font-bold mt-0.5">
              {title || (targetCompanyName ? `Link Bank / UPI · ${targetCompanyName}` : 'Link Bank Account & UPI ID')}
            </h3>
            {subtitle && <p className="text-xs text-[#d5e3ff] mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer shrink-0"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {loading ? (
            <div className="py-8 text-center text-sm text-[#44474e]">Loading saved account details...</div>
          ) : (
            <>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                  Account Holder / Registered Entity Name
                </label>
                <input
                  type="text"
                  required
                  value={accountHolderName}
                  onChange={(e) => setAccountHolderName(e.target.value)}
                  placeholder="e.g., Mahadev Roadways & Fleet"
                  className="w-full h-10 px-3 rounded-lg border border-[#c4c6cf] text-sm focus:border-[#001633] focus:outline-none"
                />
              </div>

              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1.5">
                  Preferred Settlement Rail
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'UPI', label: 'UPI Only', icon: Smartphone },
                      { id: 'BANK', label: 'Bank NEFT/IMPS', icon: Landmark },
                      { id: 'BOTH', label: 'UPI + Bank', icon: Building2 },
                    ] as const
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const active = preferredMethod === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPreferredMethod(opt.id)}
                        className={`h-10 px-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                          active
                            ? 'bg-[#001633] text-white border-[#001633]'
                            : 'bg-[#f7f9fc] text-[#44474e] border-[#c4c6cf] hover:text-[#001633]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {(preferredMethod === 'UPI' || preferredMethod === 'BOTH') && (
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                    Verified UPI ID (VPA)
                  </label>
                  <input
                    type="text"
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                    placeholder="e.g., fleetname@okaxis"
                    className="w-full h-10 px-3 rounded-lg border border-[#c4c6cf] font-mono text-sm focus:border-[#001633] focus:outline-none"
                  />
                </div>
              )}

              {(preferredMethod === 'BANK' || preferredMethod === 'BOTH') && (
                <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                        Bank Name
                      </label>
                      <input
                        type="text"
                        value={bankName}
                        onChange={(e) => setBankName(e.target.value)}
                        placeholder="e.g., HDFC Bank"
                        className="w-full h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                        IFSC Code
                      </label>
                      <input
                        type="text"
                        value={ifsc}
                        onChange={(e) => setIfsc(e.target.value.toUpperCase())}
                        placeholder="HDFC0000240"
                        maxLength={11}
                        className="w-full h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white font-mono text-sm uppercase"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                      Account Number {existingMasked ? `(Current: ${existingMasked})` : ''}
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={accountNumber}
                      onChange={(e) => setAccountNumber(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder={
                        existingMasked
                          ? 'Leave blank to keep existing masked account'
                          : 'Enter 9–18 digit bank account number'
                      }
                      className="w-full h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white font-mono text-sm"
                    />
                    <p className="text-[11px] text-[#74777f] mt-1">
                      Stored masked as last 4 digits (••••XXXX) for security across dashboards.
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                    WhatsApp Number (Receipts &amp; Challan)
                  </label>
                  <input
                    type="tel"
                    value={whatsappNumber}
                    onChange={(e) => setWhatsappNumber(e.target.value)}
                    placeholder="+919821144556"
                    className="w-full h-10 px-3 rounded-lg border border-[#c4c6cf] font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1">
                    Calling Mobile Number
                  </label>
                  <input
                    type="tel"
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value)}
                    placeholder="+919821144556"
                    className="w-full h-10 px-3 rounded-lg border border-[#c4c6cf] font-mono text-sm"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#e0e3e6]">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-10 px-4 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#44474e] hover:text-[#001633] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-10 px-5 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{saving ? 'Saving...' : 'Save Linked Account'}</span>
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
