import { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  CreditCard,
  Landmark,
  Printer,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { BookingWhatsAppDispatchHub } from '../components/BookingWhatsAppDispatchHub';
import { BrandMark } from '../components/BrandMark';
import { EscrowSummaryPanel } from '../components/EscrowSummaryPanel';
import { PaymentAccountModal } from '../components/PaymentAccountModal';
import { SplitDetailSkeleton } from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { UnlockedContactsCard } from '../components/UnlockedContactsCard';
import { api } from '../lib/api';
import { Link, useRouter } from '../lib/router';
import {
  formatDateIN,
  formatDateTimeIN,
  formatINR,
  getAdvancePercent,
  type Booking,
  type Load,
  type PayoutAccount,
  type PlatformSettlementConfig,
  type Trip,
  type Vehicle,
} from '../types';

export function CheckoutPage({ bookingId }: { bookingId: string }) {
  const { navigate } = useRouter();
  const { pushToast } = useToast();

  const [booking, setBooking] = useState<Booking | null>(null);
  const [load, setLoad] = useState<Load | null>(null);
  const [vehicle, setVehicle] = useState<Vehicle | undefined>(undefined);
  const [trip, setTrip] = useState<Trip | undefined>(undefined);
  const [collectionConfig, setCollectionConfig] = useState<PlatformSettlementConfig | null>(null);
  const [myPayoutAccount, setMyPayoutAccount] = useState<PayoutAccount | null>(null);
  const [payoutModalOpen, setPayoutModalOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [method, setMethod] = useState<'upi' | 'card' | 'netbanking'>('upi');
  const [paying, setPaying] = useState(false);

  const fetchBooking = useCallback(async () => {
    try {
      const [res, cfgRes, acctRes] = await Promise.all([
        api<{
          booking: Booking;
          load: Load;
          vehicle?: Vehicle;
          trip?: Trip;
        }>(`/bookings/${bookingId}`),
        api<{ config: PlatformSettlementConfig }>('/settlement-config/collection').catch(
          () => null
        ),
        api<{ account: PayoutAccount | null }>('/payout-accounts/me').catch(() => null),
      ]);
      setBooking(res.booking);
      setLoad(res.load);
      setVehicle(res.vehicle);
      setTrip(res.trip);
      if (cfgRes?.config) setCollectionConfig(cfgRes.config);
      if (acctRes) setMyPayoutAccount(acctRes.account);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [bookingId, pushToast]);

  useEffect(() => {
    void fetchBooking();
  }, [fetchBooking]);

  const advPct = booking ? getAdvancePercent(booking) : 15;

  const handlePayAdvance = async () => {
    if (!booking) return;
    setPaying(true);
    try {
      await api(`/bookings/${booking.id}/pay`, { method: 'POST' });
      await api(`/bookings/${booking.id}/test-capture`, {
        method: 'POST',
        body: JSON.stringify({ method }),
      });
      pushToast(`${advPct}% advance captured via verified Razorpay webhook.`, 'success');
      void fetchBooking();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setPaying(false);
    }
  };

  return (
    <DashboardShell
      title={booking ? `Escrow Checkout · ${booking.code}` : 'Escrow Checkout'}
      subtitle={`Deposit ${advPct}% advance (agreed during bidding) to unlock vehicle dispatch and live trip tracking.`}
      hideMobileBottomNav={Boolean(booking && !booking.advancePaid)}
      actions={
        booking && load ? (
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Receipt</span>
          </button>
        ) : undefined
      }
    >
      {loading ? (
        <SplitDetailSkeleton />
      ) : booking && load ? (
        <div className="print-sheet space-y-6">
          {/* Print-Only Locked Quote & Escrow Receipt Header */}
          <div className="print-only pb-4 border-b-2 border-[#001633] flex items-start justify-between gap-4">
            <div className="space-y-1">
              <BrandMark />
              <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#3e608b]">
                Locked Freight Quote & Escrow Deposit Summary
              </div>
              <h2 className="font-display text-xl font-extrabold text-[#001633]">
                {booking.code} · {load.code}
              </h2>
            </div>
            <div className="text-right text-xs text-[#44474e] tabular-nums space-y-0.5">
              <div className="font-semibold text-[#001633]">
                Escrow Status:{' '}
                {booking.advancePaid ? `${advPct}% Advance Paid` : `Awaiting ${advPct}% Deposit`}
              </div>
              {booking.razorpayOrderId && (
                <div className="font-mono">Order Ref: {booking.razorpayOrderId}</div>
              )}
              <div>Printed: {formatDateTimeIN(new Date().toISOString())}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 space-y-6">
              {/* Locked Quote Card */}
              <div className="bg-white border border-[#e0e3e6] rounded-lg p-6 space-y-4 print-avoid-break">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#e0e3e6]">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                    Locked Quote · {load.code}
                  </div>
                  <h2 className="font-display text-lg font-bold text-[#001633] mt-0.5">
                    {load.originCity} → {load.destCity} ({load.distanceKm} km)
                  </h2>
                </div>
                <StatusBadge status={booking.advancePaid ? 'DEPOSIT' : 'BOOKED'} />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div>
                  <div className="text-xs text-[#74777f]">Cargo & Weight</div>
                  <div className="font-semibold text-[#191c1e]">
                    {load.material} · {load.weightMt} MT
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#74777f]">Loading Date</div>
                  <div className="font-semibold text-[#191c1e]">{formatDateIN(load.loadingAt)}</div>
                </div>
                <div>
                  <div className="text-xs text-[#74777f]">Assigned Vehicle</div>
                  <div className="font-semibold text-[#191c1e] font-mono">
                    {vehicle ? `${vehicle.regNo} (${vehicle.category})` : 'Pending Transporter Assignment'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#74777f]">Assigned Driver</div>
                  <div className="font-semibold text-[#191c1e]">
                    {booking.driverName || 'Assigned upon dispatch'}
                  </div>
                  {booking.advancePaid && booking.driverPhone && (
                    <div className="font-mono text-xs font-semibold text-[#218653] tabular-nums mt-0.5">
                      {booking.driverPhone}
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-xs text-[#74777f]">Agreed Free Stand Time</div>
                  <div className="font-semibold text-[#191c1e] tabular-nums">
                    {booking.freeLoadingHours ?? 24} hrs Loading / Unloading
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#74777f]">Detention Clause</div>
                  <div className="font-semibold text-[#191c1e] tabular-nums">
                    {formatINR(booking.detentionRatePerDayPaise ?? 250000)} / day beyond stand
                  </div>
                </div>
              </div>
              {booking.termsChecklist && booking.termsChecklist.length > 0 && (
                <div className="pt-2 border-t border-[#e0e3e6] text-xs text-[#3e608b]">
                  <span className="font-semibold text-[#001633]">Agreed Clauses:</span>{' '}
                  {booking.termsChecklist.join(' · ')}
                </div>
              )}
            </div>

            {/* Payment Selector or Confirmation */}
            {booking.advancePaid ? (
              <div className="bg-white border border-[#a7dec0] rounded-lg p-6 space-y-4">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="w-6 h-6 text-[#218653] shrink-0 mt-0.5" />
                  <div>
                    <h3 className="font-display text-lg font-bold text-[#001633]">
                      {advPct}% Escrow Deposit Confirmed
                    </h3>
                    <p className="text-sm text-[#44474e] mt-1">
                      Payment reference <span className="font-mono">{booking.razorpayOrderId}</span>{' '}
                      has been verified by the server webhook. Dispatch and direct Fleet Owner
                      &amp; Driver contacts are now unlocked.
                    </p>
                  </div>
                </div>

                <UnlockedContactsCard booking={booking} vehicle={vehicle} />

                <div className="flex flex-wrap gap-3 pt-2 no-print">
                  {trip ? (
                    <button
                      type="button"
                      onClick={() => navigate(`/trips/${trip.id}`)}
                      className="px-4 py-2.5 rounded-lg bg-[#001633] text-white text-sm font-semibold cursor-pointer"
                    >
                      Open Live Trip Tracking
                    </button>
                  ) : (
                    <Link
                      to="/consignor/dashboard"
                      className="px-4 py-2.5 rounded-lg bg-[#001633] text-white text-sm font-semibold"
                    >
                      Return to Consignor Dashboard
                    </Link>
                  )}
                </div>
              </div>
            ) : (
              <div className="bg-white border border-[#e0e3e6] rounded-lg p-6 space-y-5 no-print">
                <h3 className="font-display text-base font-bold text-[#001633]">
                  Select Payment Method (Razorpay Test Mode)
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    { id: 'upi', label: 'Corporate UPI', icon: <Smartphone className="w-4 h-4" /> },
                    { id: 'card', label: 'Credit / Debit Card', icon: <CreditCard className="w-4 h-4" /> },
                    { id: 'netbanking', label: 'NEFT / Net Banking', icon: <Building2 className="w-4 h-4" /> },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMethod(opt.id as 'upi' | 'card' | 'netbanking')}
                      className={`p-3.5 rounded-lg border text-left flex items-center gap-2.5 cursor-pointer ${
                        method === opt.id
                          ? 'border-[#001633] bg-[#d5e3ff]/40 text-[#001633] font-semibold'
                          : 'border-[#c4c6cf] bg-white text-[#44474e]'
                      }`}
                    >
                      {opt.icon}
                      <span className="text-sm">{opt.label}</span>
                    </button>
                  ))}
                </div>

                  <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] text-xs text-[#44474e] space-y-2">
                    <div className="flex items-start gap-2.5">
                      <ShieldCheck className="w-4 h-4 text-[#218653] shrink-0 mt-0.5" />
                      <span>
                        <strong>Pay Advance Strictly to Admin Escrow:</strong> Consignor advance is
                        deposited with{' '}
                        <strong>
                          {collectionConfig?.adminCompanyName || 'Golden Wheels Roadlines'}
                        </strong>{' '}
                        and held safely in Admin Escrow. Funds are released to the Transporter only
                        after the truck reaches your factory, loads cargo, and uploads the{' '}
                        <strong>Factory Loading Challan</strong>.
                      </span>
                    </div>
                    {collectionConfig && (
                      <div className="p-2.5 rounded border border-[#e0e3e6] bg-white grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        <div>
                          <div className="text-[#74777f]">Admin Escrow UPI ID</div>
                          <div className="font-mono font-bold text-[#001633]">
                            {collectionConfig.adminUpiId}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#74777f]">Admin Nodal Bank</div>
                          <div className="font-mono font-semibold text-[#001633]">
                            {collectionConfig.adminBankName} · {collectionConfig.adminAccountMasked}{' '}
                            ({collectionConfig.adminIfsc})
                          </div>
                        </div>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#e0e3e6]">
                      <span>
                        Refund Account:{' '}
                        {myPayoutAccount ? (
                          <strong className="text-[#218653] font-mono">
                            {myPayoutAccount.upiId || myPayoutAccount.accountNumberMasked}
                          </strong>
                        ) : (
                          <span className="text-[#b55f06] font-semibold">
                            Not linked yet (required for breakdown refunds)
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPayoutModalOpen(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#001633] bg-white hover:bg-[#f2f4f7] text-[#001633] text-[11px] font-semibold cursor-pointer"
                      >
                        <Landmark className="w-3 h-3" />
                        <span>
                          {myPayoutAccount
                            ? 'Update Refund Bank / UPI'
                            : 'Link Consignor Refund Bank / UPI'}
                        </span>
                      </button>
                    </div>
                  </div>

                  <UnlockedContactsCard booking={booking} vehicle={vehicle} compact />

                  <button
                    type="button"
                    disabled={paying}
                    onClick={() => void handlePayAdvance()}
                    className="w-full h-12 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold tabular-nums cursor-pointer disabled:opacity-60"
                  >
                    {paying
                      ? 'Processing Razorpay Test Capture...'
                      : `Pay ${formatINR(booking.advancePaise)} Escrow Advance to Admin (${advPct}%)`}
                  </button>
                </div>
              )}

              {/* Multi-Party WhatsApp Dispatch, Challan Verification & Pre-Loading Breakdown Hub */}
              <div className="no-print">
                <BookingWhatsAppDispatchHub
                  bookingId={booking.id}
                  viewerRole="CONSIGNOR"
                  onUpdated={() => void fetchBooking()}
                />
              </div>
            </div>

            <aside className="lg:col-span-5 space-y-4 print-avoid-break">
              <EscrowSummaryPanel
                agreedPaise={booking.agreedPaise}
                advancePaise={booking.advancePaise}
                balancePaise={booking.balancePaise}
                advancePaid={booking.advancePaid}
                balanceReleased={booking.balanceReleased}
                advancePercent={advPct}
                advanceHeldByAdmin={booking.advanceHeldByAdmin}
                advanceReleased={booking.advanceReleased}
                challanUploaded={Boolean(booking.challanUploadedAt)}
                commissionPaise={booking.adminCommissionPaise}
                refundStatus={booking.refundStatus}
              />

              <div className="bg-white border border-[#e0e3e6] rounded-lg p-4 space-y-2 text-xs no-print">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#001633] flex items-center gap-1.5">
                    <Landmark className="w-3.5 h-3.5 text-[#3e608b]" />
                    <span>Consignor Refund Bank / UPI</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setPayoutModalOpen(true)}
                    className="text-[11px] font-semibold text-[#3e608b] hover:underline cursor-pointer"
                  >
                    {myPayoutAccount ? 'Edit' : 'Link Now'}
                  </button>
                </div>
                {myPayoutAccount ? (
                  <div className="text-[#44474e] font-mono">
                    {myPayoutAccount.upiId && <div>UPI: {myPayoutAccount.upiId}</div>}
                    {myPayoutAccount.accountNumberMasked && (
                      <div>
                        Bank: {myPayoutAccount.bankName || 'Linked'} ·{' '}
                        {myPayoutAccount.accountNumberMasked} ({myPayoutAccount.ifsc})
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-[#74777f]">
                    Link your Bank Account or UPI so Admin can issue an instant 100% refund if a
                    truck breaks down before factory loading.
                  </p>
                )}
              </div>
            </aside>
          </div>
        </div>
      ) : (
        <div className="p-10 bg-white border border-[#e0e3e6] rounded-lg text-sm text-[#44474e]">
          Booking checkout record not found.
        </div>
      )}

      <PaymentAccountModal
        open={payoutModalOpen}
        onClose={() => setPayoutModalOpen(false)}
        title="Link Consignor Bank Account / UPI"
        subtitle="Used by Admin to refund advance 100% if a booked truck cannot reach the factory loading point."
        initialAccount={myPayoutAccount}
        onSaved={(acc) => setMyPayoutAccount(acc)}
      />

      {booking && !booking.advancePaid && (
        <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-16 px-4 bg-white border-t border-[#e0e3e6] flex items-center justify-between gap-3 no-print">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
              {advPct}% Escrow Advance
            </div>
            <div className="font-display font-bold text-base text-[#001633] tabular-nums">
              {formatINR(booking.advancePaise)}
            </div>
          </div>
          <button
            type="button"
            disabled={paying}
            onClick={() => void handlePayAdvance()}
            className="px-4 h-11 rounded-lg bg-[#001633] text-white text-xs font-semibold shrink-0 disabled:opacity-60"
          >
            {paying ? 'Processing...' : 'Pay Advance'}
          </button>
        </div>
      )}
    </DashboardShell>
  );
}
