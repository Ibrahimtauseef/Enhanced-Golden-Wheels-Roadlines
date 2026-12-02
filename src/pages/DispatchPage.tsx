import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileCheck,
  Landmark,
  Lock,
  ScanLine,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { BookingWhatsAppDispatchHub } from '../components/BookingWhatsAppDispatchHub';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { ConsentVerificationModal } from '../components/ConsentVerificationModal';
import { DocumentScanOverlay } from '../components/DocumentScanOverlay';
import { PaginationBar } from '../components/PaginationBar';
import { PaymentAccountModal } from '../components/PaymentAccountModal';
import { RatingStars } from '../components/RatingStars';
import { ListRowsSkeleton, SkeletonBlock } from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContext';
import { TripProgressBar } from '../components/TripProgressBar';
import { processComplianceFile } from '../components/VehicleDocumentsIntake';
import { api } from '../lib/api';
import { Link, useRouter } from '../lib/router';
import {
  evaluateDriverEligibility,
  evaluateVehicleEligibility,
  formatDateIN,
  formatDateTimeIN,
  formatINR,
  getAdvancePercent,
  requiredClassForVehicle,
  type Booking,
  type Driver,
  type Trip,
  type Vehicle,
  type VehicleClassCode,
} from '../types';

export function DispatchPage() {
  const { navigate } = useRouter();
  const { pushToast } = useToast();

  const [bookings, setBookings] = useState<Booking[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [vehicleId, setVehicleId] = useState('');
  const [driverId, setDriverId] = useState('');

  // C6: Deliver & Upload POD modal state
  const [podTrip, setPodTrip] = useState<Trip | null>(null);
  const [receiverName, setReceiverName] = useState('');
  const [podFileKey, setPodFileKey] = useState('pod-signed-gate-receipt.pdf');
  const [podScanPayload, setPodScanPayload] = useState<{
    fileName: string;
    mimeType: string;
    previewDataUrl: string;
    sizeLabel: string;
  } | null>(null);
  const [podScanOpen, setPodScanOpen] = useState(false);
  const [processingPodFile, setProcessingPodFile] = useState(false);
  const podFileInputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [bookingPage, setBookingPage] = useState(1);
  const [bookingPageSize, setBookingPageSize] = useState(5);
  const [payoutModalOpen, setPayoutModalOpen] = useState(false);

  // Inline 3-step Consent Verification modal state
  const [consentFlow, setConsentFlow] = useState<
    | { type: 'VAHAN_RC'; vehicle: Vehicle }
    | {
        type: 'SARATHI_DL';
        driver: Driver;
        vehicleContext?: Vehicle;
        requiredClass?: VehicleClassCode;
      }
    | null
  >(null);

  const loadData = useCallback(async () => {
    try {
      const [b, v, t, d] = await Promise.all([
        api<Booking[]>('/bookings'),
        api<Vehicle[]>('/vehicles'),
        api<Trip[]>('/trips'),
        api<Driver[]>('/drivers'),
      ]);
      setBookings(b);
      setVehicles(v);
      setTrips(t);
      setDrivers(d);

      const firstUnassigned = b.find((x) => !x.balanceReleased) || b[0] || null;
      setSelectedBooking((prev) => {
        if (prev) {
          return b.find((x) => x.id === prev.id) ?? firstUnassigned;
        }
        if (firstUnassigned) {
          const defVehId =
            firstUnassigned.vehicleId ||
            v.find((x) => evaluateVehicleEligibility(x).eligible)?.id ||
            v[0]?.id ||
            '';
          setVehicleId(defVehId);
          const matchedDrv =
            (firstUnassigned.driverId && d.find((x) => x.id === firstUnassigned.driverId)) ||
            d.find((x) => x.status === 'VERIFIED') ||
            d[0];
          setDriverId(matchedDrv?.id || '');
        }
        return firstUnassigned;
      });
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectedVehicle = vehicles.find((v) => v.id === vehicleId);
  const selectedDriver = drivers.find((d) => d.id === driverId);
  const vehicleEligibility = selectedVehicle
    ? evaluateVehicleEligibility(selectedVehicle)
    : null;
  const eligibility =
    selectedDriver && selectedVehicle
      ? evaluateDriverEligibility(selectedDriver, selectedVehicle)
      : null;

  const canAssignSelection = Boolean(
    selectedVehicle &&
      selectedDriver &&
      vehicleEligibility?.eligible &&
      eligibility?.eligible
  );

  const submitAssignment = async () => {
    if (!selectedBooking) return;
    if (!selectedVehicle) {
      pushToast('Select a vehicle first.', 'error');
      return;
    }
    if (vehicleEligibility && !vehicleEligibility.eligible) {
      pushToast(vehicleEligibility.reason, 'error');
      return;
    }
    if (!selectedDriver) {
      pushToast('Select a registered driver first.', 'error');
      return;
    }
    if (eligibility && !eligibility.eligible) {
      pushToast(eligibility.reason, 'error');
      return;
    }
    setBusy(true);
    try {
      await api(`/bookings/${selectedBooking.id}/assign`, {
        method: 'PATCH',
        body: JSON.stringify({
          vehicleId,
          driverId,
        }),
      });
      pushToast('Vahan-verified vehicle & Sarathi-cleared driver assigned.', 'success');
      void loadData();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitAssignment();
  };

  const handleStartTrip = async (tripId: string) => {
    setBusy(true);
    try {
      await api(`/trips/${tripId}/start`, { method: 'POST' });
      pushToast('Trip started! GPS tracking is now live.', 'success');
      navigate(`/trips/${tripId}`);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePickPodFile = async (file: File | undefined) => {
    if (!file) return;
    setProcessingPodFile(true);
    try {
      const processed = await processComplianceFile(file);
      setPodScanPayload(processed);
      setPodFileKey(processed.fileName);
      pushToast(`POD file ready (${processed.sizeLabel}).`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setProcessingPodFile(false);
    }
  };

  const handleDeliverPod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!podTrip) return;
    setBusy(true);
    try {
      await api(`/trips/${podTrip.id}/deliver`, {
        method: 'POST',
        body: JSON.stringify({
          receiverName,
          podFileKey: podScanPayload?.fileName || podFileKey,
          podPreviewDataUrl: podScanPayload?.previewDataUrl,
          podMimeType: podScanPayload?.mimeType,
        }),
      });
      setPodTrip(null);
      setReceiverName('');
      setPodScanPayload(null);
      pushToast('POD uploaded and delivery confirmed!', 'success');
      void loadData();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const activeTripForSelected = selectedBooking
    ? trips.find((t) => t.bookingId === selectedBooking.id)
    : undefined;
  const assignedVehicle = vehicles.find(
    (v) => v.id === (selectedBooking?.vehicleId || vehicleId)
  );
  const assignedDriver = drivers.find(
    (d) => d.id === (selectedBooking?.driverId || driverId)
  );
  const assignedVehicleEligibility = assignedVehicle
    ? evaluateVehicleEligibility(assignedVehicle)
    : null;
  const assignedDriverEligibility =
    assignedDriver && assignedVehicle
      ? evaluateDriverEligibility(assignedDriver, assignedVehicle)
      : null;

  const vahanCleared = Boolean(
    assignedVehicleEligibility?.vahanConsentRecorded &&
      assignedVehicleEligibility?.vahanMatched
  );
  const docsValid = Boolean(assignedVehicleEligibility?.kycApproved);
  const permitValid = Boolean(assignedVehicleEligibility?.permitValid);
  const driverCleared = Boolean(assignedDriverEligibility?.eligible);
  const canStartTrip = Boolean(
    selectedBooking?.advancePaid &&
      selectedBooking?.vehicleId &&
      selectedBooking?.driverId &&
      assignedVehicleEligibility?.eligible &&
      assignedDriverEligibility?.eligible
  );

  const pagedBookings = useMemo(
    () => bookings.slice((bookingPage - 1) * bookingPageSize, bookingPage * bookingPageSize),
    [bookings, bookingPage, bookingPageSize]
  );

  return (
    <DashboardShell
      title="Dispatch & Trip Execution"
      subtitle="Assign KYC-approved vehicles, verify Sarathi driver class eligibility, start trips, and upload POD."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPayoutModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#001633] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
          >
            <Landmark className="w-3.5 h-3.5 text-[#3e608b]" />
            <span>Fleet Bank / UPI</span>
          </button>
          <Link
            to="/transporter/drivers"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs font-semibold text-[#001633] whitespace-nowrap"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-[#218653]" />
            <span>Manage Drivers &amp; DL</span>
          </Link>
        </div>
      }
    >
      {loading ? (
        <div
          className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
          aria-busy="true"
          aria-label="Loading dispatch workspace"
        >
          <div className="lg:col-span-5 bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 bg-[#f2f4f7] border-b border-[#e0e3e6]">
              <SkeletonBlock className="h-3.5 w-36" />
            </div>
            <ListRowsSkeleton rows={5} />
          </div>
          <div className="lg:col-span-7 bg-white border border-[#e0e3e6] rounded-lg p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-[#e0e3e6] pb-3">
              <div className="space-y-1.5">
                <SkeletonBlock className="h-3.5 w-24" />
                <SkeletonBlock className="h-6 w-56" />
              </div>
              <SkeletonBlock className="h-6 w-24 rounded-md" />
            </div>
            <div className="space-y-4">
              <SkeletonBlock className="h-11 w-full rounded" />
              <SkeletonBlock className="h-24 w-full rounded-lg" />
              <SkeletonBlock className="h-11 w-full rounded" />
              <SkeletonBlock className="h-24 w-full rounded-lg" />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                <SkeletonBlock className="h-10 w-full rounded" />
                <SkeletonBlock className="h-10 w-full rounded" />
                <SkeletonBlock className="h-10 w-full rounded" />
                <SkeletonBlock className="h-10 w-full rounded" />
              </div>
            </div>
          </div>
        </div>
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Bookings List */}
        <div className="lg:col-span-5 bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 bg-[#f2f4f7] border-b border-[#e0e3e6] text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
            Booked Shipments ({bookings.length})
          </div>
          <div className="divide-y divide-[#e0e3e6]">
            {pagedBookings.map((bk) => {
              const trip = trips.find((t) => t.bookingId === bk.id);
              const isSelected = selectedBooking?.id === bk.id;
              return (
                <div
                  key={bk.id}
                  onClick={() => {
                    setSelectedBooking(bk);
                    const eligibleFirst = vehicles.find((x) => evaluateVehicleEligibility(x).eligible);
                    setVehicleId(bk.vehicleId || eligibleFirst?.id || vehicles[0]?.id || '');
                    const matchedDrv =
                      (bk.driverId && drivers.find((x) => x.id === bk.driverId)) ||
                      drivers.find((x) => x.status === 'VERIFIED') ||
                      drivers[0];
                    setDriverId(matchedDrv?.id || '');
                  }}
                  className={`p-4 cursor-pointer transition-colors ${
                    isSelected ? 'bg-[#d5e3ff]/30' : 'hover:bg-[#f7f9fc]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-[#001633]">{bk.code}</span>
                    <StatusBadge
                      status={bk.advancePaid ? 'DEPOSIT' : 'PENDING'}
                      labelOverride={bk.advancePaid ? `${getAdvancePercent(bk)}% Advance Paid` : 'Advance Unpaid'}
                    />
                  </div>
                  <div className="mt-1 font-semibold text-sm text-[#191c1e]">
                    {bk.load?.originCity} → {bk.load?.destCity}
                  </div>
                  <div className="mt-1 text-xs text-[#44474e] tabular-nums">
                    {bk.load?.material} · Agreed {formatINR(bk.agreedPaise)}
                  </div>
                  {bk.driverName && (
                    <div className="mt-1 text-xs text-[#3e608b]">Driver: {bk.driverName}</div>
                  )}
                  {trip?.deliveredAt && (
                    <div className="mt-1.5 text-xs font-semibold text-[#218653]">
                      POD Submitted ({trip.receiverName})
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {bookings.length > 0 && (
            <PaginationBar
              compact
              totalItems={bookings.length}
              page={bookingPage}
              pageSize={bookingPageSize}
              onPageChange={setBookingPage}
              onPageSizeChange={(next) => {
                setBookingPageSize(next);
                setBookingPage(1);
              }}
              pageSizeOptions={[5, 10, 20]}
              itemLabel="bookings"
            />
          )}
        </div>

        {/* Right: Dispatch Assignment & Gate Checklist */}
        <div className="lg:col-span-7 space-y-6">
          {selectedBooking ? (
            <>
              <div className="bg-white border border-[#e0e3e6] rounded-lg p-6 space-y-5">
                <div className="flex items-center justify-between border-b border-[#e0e3e6] pb-3">
                  <div>
                    <div className="font-mono text-xs text-[#3e608b]">{selectedBooking.code}</div>
                    <h2 className="font-display text-lg font-bold text-[#001633]">
                      Vehicle & Driver Assignment
                    </h2>
                  </div>
                  <StatusBadge status={selectedBooking.load?.status || 'BOOKED'} />
                </div>

                <form onSubmit={handleAssign} className="space-y-4">
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                        Select Fleet Vehicle (Vahan RC & KYC Check)
                      </label>
                      {selectedVehicle && (
                        <Link
                          to={`/transporter/vehicles/${selectedVehicle.id}`}
                          className="text-xs font-semibold text-[#3e608b] hover:underline"
                        >
                          Inspect Vehicle Compliance
                        </Link>
                      )}
                    </div>
                    <select
                      value={vehicleId}
                      onChange={(e) => setVehicleId(e.target.value)}
                      className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm font-mono bg-white"
                    >
                      <option value="">-- Choose Fleet Vehicle --</option>
                      {vehicles.map((v) => {
                        const veg = evaluateVehicleEligibility(v);
                        return (
                          <option key={v.id} value={v.id}>
                            {v.regNo} · {v.category} ({v.capacityMt} MT) ·{' '}
                            {veg.eligible ? 'Dispatch Ready' : `Action Needed (${v.vahanStatus.replace(/_/g, ' ')})`}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {selectedVehicle && vehicleEligibility && (
                    <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-bold text-[#001633] text-sm">
                            {selectedVehicle.regNo}
                          </span>
                          <span className="ml-2 text-[#44474e]">
                            Required DL:{' '}
                            <strong>
                              {selectedVehicle.requiredDriverClass ||
                                requiredClassForVehicle(
                                  selectedVehicle.category,
                                  selectedVehicle.capacityMt
                                )}
                            </strong>
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <StatusBadge status={selectedVehicle.vahanStatus} />
                          <StatusBadge status={selectedVehicle.kyc} />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[#44474e] tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Lock className="w-3 h-3 text-[#3e608b]" />
                          {selectedVehicle.vahanConsentAt
                            ? `Vahan consent logged ${formatDateTimeIN(selectedVehicle.vahanConsentAt)}`
                            : 'Vahan owner consent not yet captured'}
                        </span>
                        <span>Permit until {formatDateIN(selectedVehicle.permitUntil)}</span>
                      </div>

                      <div
                        className={`p-2.5 rounded border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                          vehicleEligibility.eligible
                            ? 'bg-[#e6f4ec] border-[#a7dec0] text-[#218653]'
                            : 'bg-[#fff3e6] border-[#ffb77d] text-[#b55f06]'
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          {vehicleEligibility.eligible ? (
                            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          )}
                          <span className="font-medium">{vehicleEligibility.reason}</span>
                        </div>
                        {(!vehicleEligibility.vahanConsentRecorded ||
                          !vehicleEligibility.vahanMatched) && (
                          <button
                            type="button"
                            onClick={() =>
                              setConsentFlow({ type: 'VAHAN_RC', vehicle: selectedVehicle })
                            }
                            className="h-9 px-3 rounded-lg bg-[#001633] text-white text-[11px] font-semibold whitespace-nowrap cursor-pointer shrink-0"
                          >
                            Verify Vahan RC (Consent)
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                        Select Fleet Driver (Sarathi DL & Class Check)
                      </label>
                      <Link
                        to="/transporter/drivers"
                        className="text-xs font-semibold text-[#3e608b] hover:underline"
                      >
                        Manage Drivers
                      </Link>
                    </div>
                    <select
                      value={driverId}
                      onChange={(e) => setDriverId(e.target.value)}
                      className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm bg-white"
                    >
                      <option value="">-- Choose Fleet Driver --</option>
                      {drivers.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} · {d.dlNumberMasked} · [{d.authorizedClasses.join(', ') || 'Pending'}] ·{' '}
                          {d.status.replace(/_/g, ' ')}
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedDriver && (
                    <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-[#001633] text-sm">
                            {selectedDriver.name}
                          </span>
                          <span className="font-mono text-[#44474e]">
                            {selectedDriver.phone} · {selectedDriver.dlNumberMasked}
                          </span>
                          <RatingStars
                            label="Driver"
                            rating={selectedDriver.rating}
                            reviewCount={selectedDriver.reviewCount}
                            size="xs"
                          />
                        </div>
                        <StatusBadge status={selectedDriver.status} />
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[#44474e]">Authorized Classes:</span>
                        {selectedDriver.authorizedClasses.length === 0 ? (
                          <span className="text-[#74777f]">Pending Sarathi lookup</span>
                        ) : (
                          selectedDriver.authorizedClasses.map((cls) => (
                            <StatusBadge key={cls} status={cls} />
                          ))
                        )}
                        <span className="text-[#74777f] tabular-nums ml-auto">
                          Valid until {formatDateIN(selectedDriver.dlValidUntil)}
                        </span>
                      </div>

                      <div className="text-[11px] text-[#44474e] flex items-center gap-1 tabular-nums">
                        <Lock className="w-3 h-3 text-[#3e608b]" />
                        <span>
                          {selectedDriver.consentAccepted && selectedDriver.consentAt
                            ? `Sarathi consent recorded ${formatDateTimeIN(selectedDriver.consentAt)}`
                            : 'Driver consent required before Sarathi DL check'}
                        </span>
                      </div>

                      {eligibility && (
                        <div
                          className={`mt-2 p-2.5 rounded border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                            eligibility.eligible
                              ? 'bg-[#e6f4ec] border-[#a7dec0] text-[#218653]'
                              : 'bg-[#ffdad6]/50 border-[#ba1a1a] text-[#ba1a1a]'
                          }`}
                        >
                          <div className="flex items-start gap-2">
                            {eligibility.eligible ? (
                              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                            ) : (
                              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                            )}
                            <span className="font-medium">{eligibility.reason}</span>
                          </div>
                          {!eligibility.eligible && (
                            <button
                              type="button"
                              onClick={() =>
                                setConsentFlow({
                                  type: 'SARATHI_DL',
                                  driver: selectedDriver,
                                  vehicleContext: selectedVehicle,
                                  requiredClass: eligibility.requiredClass,
                                })
                              }
                              className="h-9 px-3 rounded-lg bg-[#001633] text-white text-[11px] font-semibold whitespace-nowrap cursor-pointer shrink-0"
                            >
                              Verify Sarathi DL (Consent)
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy || !canAssignSelection}
                    className="px-4 h-11 rounded-lg border border-[#001633] text-[#001633] text-xs font-semibold hover:bg-[#f2f4f7] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Save Vehicle & Driver Assignment
                  </button>
                </form>

                {/* Pre-Dispatch Checklist (5 Gates) */}
                <div className="pt-4 border-t border-[#e0e3e6] space-y-2.5">
                  <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                    Pre-Dispatch Gate Checklist
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2 p-2.5 rounded border border-[#e0e3e6] bg-[#f7f9fc]">
                      <div className="flex items-center gap-2 min-w-0">
                        {vahanCleared ? (
                          <CheckCircle2 className="w-4 h-4 text-[#218653] shrink-0" />
                        ) : (
                          <Clock className="w-4 h-4 text-[#da7912] shrink-0" />
                        )}
                        <span className="truncate">Vahan RC Consent & Owner Match</span>
                      </div>
                      {!vahanCleared && assignedVehicle && (
                        <button
                          type="button"
                          onClick={() =>
                            setConsentFlow({ type: 'VAHAN_RC', vehicle: assignedVehicle })
                          }
                          className="text-[11px] font-bold text-[#3e608b] hover:underline shrink-0 cursor-pointer"
                        >
                          Verify
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2 p-2.5 rounded border border-[#e0e3e6] bg-[#f7f9fc]">
                      {docsValid ? (
                        <CheckCircle2 className="w-4 h-4 text-[#218653] shrink-0" />
                      ) : (
                        <Clock className="w-4 h-4 text-[#da7912] shrink-0" />
                      )}
                      <span>Vehicle KYC & Chassis Approved</span>
                    </div>
                    <div className="flex items-center gap-2 p-2.5 rounded border border-[#e0e3e6] bg-[#f7f9fc]">
                      {permitValid ? (
                        <CheckCircle2 className="w-4 h-4 text-[#218653] shrink-0" />
                      ) : (
                        <Clock className="w-4 h-4 text-[#da7912] shrink-0" />
                      )}
                      <span>National Permit Valid</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 p-2.5 rounded border border-[#e0e3e6] bg-[#f7f9fc]">
                      <div className="flex items-center gap-2 min-w-0">
                        {driverCleared ? (
                          <CheckCircle2 className="w-4 h-4 text-[#218653] shrink-0" />
                        ) : (
                          <Clock className="w-4 h-4 text-[#da7912] shrink-0" />
                        )}
                        <span className="truncate">Sarathi DL Consent & Class Verified</span>
                      </div>
                      {!driverCleared && assignedDriver && (
                        <button
                          type="button"
                          onClick={() =>
                            setConsentFlow({
                              type: 'SARATHI_DL',
                              driver: assignedDriver,
                              vehicleContext: assignedVehicle,
                              requiredClass: assignedDriverEligibility?.requiredClass,
                            })
                          }
                          className="text-[11px] font-bold text-[#3e608b] hover:underline shrink-0 cursor-pointer"
                        >
                          Verify
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2 p-2.5 rounded border border-[#e0e3e6] bg-[#f7f9fc] sm:col-span-2">
                      {selectedBooking.advancePaid ? (
                        <CheckCircle2 className="w-4 h-4 text-[#218653] shrink-0" />
                      ) : (
                        <Clock className="w-4 h-4 text-[#da7912] shrink-0" />
                      )}
                      <span>{getAdvancePercent(selectedBooking)}% Advance Escrow Cleared</span>
                    </div>
                  </div>
                </div>

                {activeTripForSelected && (
                  <div className="pt-2">
                    <TripProgressBar trip={activeTripForSelected} variant="compact" />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  {activeTripForSelected && !activeTripForSelected.startedAt && (
                    <button
                      type="button"
                      disabled={busy || !canStartTrip}
                      onClick={() => void handleStartTrip(activeTripForSelected.id)}
                      className="px-5 h-11 rounded-lg bg-[#001633] text-white text-sm font-semibold cursor-pointer disabled:bg-[#e0e3e6] disabled:text-[#74777f] disabled:cursor-not-allowed"
                    >
                      {!selectedBooking.advancePaid
                        ? `Start Trip (Awaiting Consignor ${getAdvancePercent(selectedBooking)}% Advance)`
                        : !canStartTrip
                        ? 'Start Trip (Complete Vahan RC & Sarathi DL Gates)'
                        : 'Start Trip & Begin GPS'}
                    </button>
                  )}

                  {activeTripForSelected && activeTripForSelected.startedAt && !activeTripForSelected.deliveredAt && (
                    <>
                      <button
                        type="button"
                        onClick={() => navigate(`/trips/${activeTripForSelected.id}`)}
                        className="px-4 h-11 rounded-lg border border-[#001633] text-[#001633] text-sm font-semibold cursor-pointer"
                      >
                        Open Live Map
                      </button>
                      <button
                        type="button"
                        onClick={() => setPodTrip(activeTripForSelected)}
                        className="inline-flex items-center gap-2 px-5 h-11 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-sm font-semibold cursor-pointer"
                      >
                        <Upload className="w-4 h-4" />
                        <span>Deliver & Upload POD</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              <BookingWhatsAppDispatchHub
                bookingId={selectedBooking.id}
                viewerRole="TRANSPORTER"
                onUpdated={() => void loadData()}
              />
            </>
          ) : (
            <div className="bg-white border border-[#e0e3e6] rounded-lg p-8 text-sm text-[#44474e]">
              Select a booking from the left to assign a vehicle and manage dispatch.
            </div>
          )}
        </div>
      </div>
      )}

      {/* Mobile Inline Quick-Action Summary (keeps bottom navigation routes visible) */}
      {selectedBooking && (
        <div className="lg:hidden mt-4 p-4 rounded-lg bg-white border border-[#e0e3e6] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono text-xs font-bold text-[#001633] truncate">
              {selectedBooking.code}
            </div>
            <div className="text-[11px] text-[#44474e] truncate">
              {selectedVehicle?.regNo || 'No vehicle'} · {selectedDriver?.name || 'No driver'}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={busy || !canAssignSelection}
              onClick={() => void submitAssignment()}
              className="px-3 h-10 rounded-lg border border-[#001633] text-[#001633] text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
            >
              Save
            </button>
            {activeTripForSelected && !activeTripForSelected.startedAt && (
              <button
                type="button"
                disabled={busy || !canStartTrip}
                onClick={() => void handleStartTrip(activeTripForSelected.id)}
                className="px-3.5 h-10 rounded-lg bg-[#001633] text-white text-xs font-semibold disabled:bg-[#e0e3e6] disabled:text-[#74777f] whitespace-nowrap"
              >
                Start Trip
              </button>
            )}
            {activeTripForSelected && activeTripForSelected.startedAt && !activeTripForSelected.deliveredAt && (
              <button
                type="button"
                onClick={() => setPodTrip(activeTripForSelected)}
                className="px-3.5 h-10 rounded-lg bg-[#218653] text-white text-xs font-semibold whitespace-nowrap"
              >
                Upload POD
              </button>
            )}
          </div>
        </div>
      )}

      {/* C6: Deliver & Upload POD Modal / Mobile Bottom Sheet */}
      <BottomSheetModal
        open={Boolean(podTrip)}
        onClose={() => {
          setPodTrip(null);
          setPodScanPayload(null);
        }}
        title="Deliver & Upload POD"
        maxWidthClass="sm:max-w-md"
      >
        <form onSubmit={handleDeliverPod} className="space-y-4">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
              Consignee Receiver Full Name
            </label>
            <input
              type="text"
              required
              value={receiverName}
              onChange={(e) => setReceiverName(e.target.value)}
              placeholder="e.g. R. Subramanian (Plant Store)"
              className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
              Capture Signed POD Slip (Camera / Upload)
            </label>
            <input
              ref={podFileInputRef}
              type="file"
              accept="application/pdf,image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                void handlePickPodFile(file);
                e.target.value = '';
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={processingPodFile}
                onClick={() => setPodScanOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <ScanLine className="w-3.5 h-3.5 text-[#a7dec0]" />
                <span>Scan POD Camera</span>
              </button>
              <button
                type="button"
                disabled={processingPodFile}
                onClick={() => podFileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-lg border border-[#c4c6cf] bg-[#f7f9fc] hover:bg-[#eceef1] text-[#001633] text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 text-[#3e608b]" />
                <span>{processingPodFile ? 'Processing...' : 'Choose File'}</span>
              </button>
            </div>

            {podScanPayload && (
              <div className="p-2.5 rounded-lg bg-[#e6f4ec]/50 border border-[#a7dec0] flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  {podScanPayload.mimeType.startsWith('image/') ? (
                    <img
                      src={podScanPayload.previewDataUrl}
                      alt={podScanPayload.fileName}
                      className="w-11 h-11 rounded object-cover border border-[#a7dec0] shrink-0"
                    />
                  ) : (
                    <FileCheck className="w-5 h-5 text-[#218653] shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#001633] truncate">
                      {podScanPayload.fileName}
                    </div>
                    <div className="text-[11px] text-[#218653] font-mono tabular-nums">
                      {podScanPayload.sizeLabel} · Camera/Upload Ready
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPodScanPayload(null)}
                  aria-label="Clear captured POD"
                  className="p-1.5 rounded text-[#74777f] hover:text-[#ba1a1a] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
              Signed POD Scan / Photo Filename
            </label>
            <input
              type="text"
              required
              value={podFileKey}
              onChange={(e) => setPodFileKey(e.target.value)}
              className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm font-mono"
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => {
                setPodTrip(null);
                setPodScanPayload(null);
              }}
              className="w-full sm:w-auto px-4 h-11 sm:h-10 rounded-lg border border-[#c4c6cf] text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || processingPodFile}
              className="w-full sm:w-auto px-5 h-11 sm:h-10 rounded-lg bg-[#218653] text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Uploading...' : 'Confirm Delivery & Submit POD'}
            </button>
          </div>
        </form>
      </BottomSheetModal>

      <DocumentScanOverlay
        open={podScanOpen}
        docType="POD"
        subjectLabel={podTrip?.vehicle?.regNo || selectedBooking?.code}
        onClose={() => setPodScanOpen(false)}
        onCaptured={(result) => {
          setPodScanPayload({
            fileName: result.fileName,
            mimeType: result.mimeType,
            previewDataUrl: result.previewDataUrl,
            sizeLabel: result.sizeLabel,
          });
          setPodFileKey(result.fileName);
          pushToast(`Signed POD scanned (${result.sizeLabel}). Ready to submit.`, 'success');
        }}
      />
      {/* Inline 3-Step Consent Verification Workflow */}
      {consentFlow?.type === 'VAHAN_RC' && (
        <ConsentVerificationModal
          mode="VAHAN_RC"
          vehicle={consentFlow.vehicle}
          onClose={() => setConsentFlow(null)}
          onCompleted={(updatedVeh) => {
            setVehicles((prev) => prev.map((v) => (v.id === updatedVeh.id ? updatedVeh : v)));
            setConsentFlow({ type: 'VAHAN_RC', vehicle: updatedVeh });
            void loadData();
          }}
        />
      )}
      {consentFlow?.type === 'SARATHI_DL' && (
        <ConsentVerificationModal
          mode="SARATHI_DL"
          driver={consentFlow.driver}
          vehicleContext={consentFlow.vehicleContext}
          requiredClass={consentFlow.requiredClass}
          onClose={() => setConsentFlow(null)}
          onCompleted={(updatedDrv) => {
            setDrivers((prev) => prev.map((d) => (d.id === updatedDrv.id ? updatedDrv : d)));
            setConsentFlow({
              type: 'SARATHI_DL',
              driver: updatedDrv,
              vehicleContext: consentFlow.vehicleContext,
              requiredClass: consentFlow.requiredClass,
            });
            void loadData();
          }}
        />
      )}
      <PaymentAccountModal
        open={payoutModalOpen}
        onClose={() => setPayoutModalOpen(false)}
        title="Fleet Bank Account & UPI Payout Setup"
        subtitle="Admin releases your net booking advance (after Factory Loading Challan) and POD balance to this account."
      />
    </DashboardShell>
  );
}

