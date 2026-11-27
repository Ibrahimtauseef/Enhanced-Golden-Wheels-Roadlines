import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileCheck2,
  IdCard,
  Lock,
  RefreshCw,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  evaluateDriverEligibility,
  evaluateVehicleEligibility,
  formatDateIN,
  formatDateTimeIN,
  maskIdentifier,
  type Driver,
  type Vehicle,
  type VehicleClassCode,
} from '../types';
import { StatusBadge, VerifiedStamp } from './StatusBadge';
import { useToast } from './ToastContext';

export type ConsentVerificationModalProps =
  | {
      mode: 'SARATHI_DL';
      driver: Driver;
      vehicleContext?: Vehicle;
      requiredClass?: VehicleClassCode;
      onClose: () => void;
      onCompleted: (updatedDriver: Driver) => void;
    }
  | {
      mode: 'VAHAN_RC';
      vehicle: Vehicle;
      onClose: () => void;
      onCompleted: (updatedVehicle: Vehicle) => void;
    };

type StepNumber = 1 | 2 | 3;

const STEPS: Array<{ step: StepNumber; label: string }> = [
  { step: 1, label: 'Purpose & Consent' },
  { step: 2, label: 'Registry Lookup' },
  { step: 3, label: 'Eligibility Result' },
];

export function ConsentVerificationModal(props: ConsentVerificationModalProps) {
  const { pushToast } = useToast();
  const isDriverMode = props.mode === 'SARATHI_DL';

  const [step, setStep] = useState<StepNumber>(1);
  // Explicit consent always starts unchecked per session so authorization is actively affirmed
  const [consentChecked, setConsentChecked] = useState(false);

  // Sarathi DL inputs
  const [dob, setDob] = useState('1991-05-14');
  const [dlScenario, setDlScenario] = useState<
    'VERIFIED' | 'EXPIRED' | 'MISMATCH' | 'MANUAL_REVIEW' | 'UNAVAILABLE'
  >('VERIFIED');

  // Vahan RC inputs
  const [vahanScenario, setVahanScenario] = useState<'AUTO' | 'MATCHED' | 'NAME_MISMATCH'>('AUTO');

  const [running, setRunning] = useState(false);
  const [driverResult, setDriverResult] = useState<Driver | null>(null);
  const [vehicleResult, setVehicleResult] = useState<Vehicle | null>(null);

  const activeDriver = isDriverMode ? driverResult ?? props.driver : null;
  const activeVehicle = !isDriverMode ? vehicleResult ?? props.vehicle : null;

  const handleRunLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consentChecked) {
      pushToast('Explicit consent must be confirmed before executing registry verification.', 'error');
      setStep(1);
      return;
    }

    setRunning(true);
    try {
      if (props.mode === 'SARATHI_DL') {
        const updated = await api<Driver>(`/drivers/${props.driver.id}/dl-verify`, {
          method: 'POST',
          body: JSON.stringify({
            consentAccepted: true,
            dob,
            sandboxScenario: dlScenario,
            consentPurpose:
              'Sarathi Parivahan DL holder match, transport validity expiry, and authorized vehicle class verification',
          }),
        });
        setDriverResult(updated);
        setStep(3);
        props.onCompleted(updated);
        pushToast(
          `Sarathi DL check completed: ${updated.status.replace(/_/g, ' ')}.`,
          updated.status === 'VERIFIED' ? 'success' : 'error'
        );
      } else {
        const updated = await api<Vehicle>(`/vehicles/${props.vehicle.id}/vahan-verify`, {
          method: 'POST',
          body: JSON.stringify({
            consentAccepted: true,
            sandboxScenario: vahanScenario,
            consentPurpose:
              'MoRTH Parivahan Vahan 4.0 RC ownership parity, permit validity, and dispatch compliance check',
          }),
        });
        setVehicleResult(updated);
        setStep(3);
        props.onCompleted(updated);
        pushToast(
          `Vahan RC lookup completed: ${updated.vahanStatus.replace(/_/g, ' ')}.`,
          updated.vahanStatus === 'MATCHED' ? 'success' : 'error'
        );
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setRunning(false);
    }
  };

  const resetToConsent = () => {
    setConsentChecked(false);
    setStep(1);
  };

  // Compute Step 3 Eligibility Summary
  const driverElig =
    isDriverMode && driverResult
      ? props.vehicleContext
        ? evaluateDriverEligibility(driverResult, props.vehicleContext)
        : evaluateDriverEligibility(driverResult, {
            category: 'Standard',
            capacityMt: 16,
            requiredDriverClass: props.requiredClass ?? 'TRANS',
          })
      : null;

  const vehicleElig =
    !isDriverMode && vehicleResult ? evaluateVehicleEligibility(vehicleResult) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#001633]/55 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="consent-verify-title"
    >
      <div className="bg-white rounded-t-2xl sm:rounded-xl border border-[#e0e3e6] sm:max-w-xl w-full shadow-xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-[#f7f9fc]">
          <span className="w-10 h-1 rounded-full bg-[#c4c6cf]" aria-hidden="true" />
        </div>
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[#e0e3e6] flex items-start justify-between gap-4 bg-[#f7f9fc]">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
              {isDriverMode ? (
                <>
                  <IdCard className="w-3.5 h-3.5 shrink-0" />
                  <span>Sarathi Parivahan DL Consent Flow</span>
                </>
              ) : (
                <>
                  <Truck className="w-3.5 h-3.5 shrink-0" />
                  <span>Parivahan Vahan 4.0 RC Consent Flow</span>
                </>
              )}
            </div>
            <h3
              id="consent-verify-title"
              className="font-display text-lg font-bold text-[#001633] mt-0.5 truncate"
            >
              {isDriverMode && activeDriver
                ? `${activeDriver.name} · ${activeDriver.dlNumberMasked}`
                : activeVehicle
                ? `${activeVehicle.regNo} · ${activeVehicle.category}`
                : 'Consent Verification'}
            </h3>
          </div>
          <button
            type="button"
            onClick={props.onClose}
            aria-label="Close verification dialog"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#74777f] hover:text-[#001633] hover:bg-[#eceef1] cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 3-Step Horizontal Stepper */}
        <div className="px-6 py-3.5 border-b border-[#e0e3e6] bg-white">
          <ol className="grid grid-cols-3 gap-2">
            {STEPS.map((item) => {
              const isDone = step > item.step;
              const isCurrent = step === item.step;
              return (
                <li
                  key={item.step}
                  className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs ${
                    isCurrent
                      ? 'bg-[#e8f0fe]/60 border-[#afc7f3] text-[#001633] font-bold'
                      : isDone
                      ? 'bg-[#e6f4ec]/60 border-[#a7dec0] text-[#218653] font-semibold'
                      : 'bg-[#f7f9fc] border-[#e0e3e6] text-[#74777f] font-medium'
                  }`}
                >
                  <span
                    className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[11px] font-bold tabular-nums shrink-0 ${
                      isDone
                        ? 'bg-[#218653] text-white'
                        : isCurrent
                        ? 'bg-[#001633] text-white'
                        : 'bg-[#eceef1] text-[#44474e]'
                    }`}
                  >
                    {isDone ? '✓' : item.step}
                  </span>
                  <span className="truncate">{item.label}</span>
                </li>
              );
            })}
          </ol>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* STEP 1: Purpose Notice & Explicit Consent */}
          {step === 1 && (
            <div className="space-y-4">
              {/* Current Entity Snapshot */}
              <div className="p-4 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#44474e] font-medium">Current Verification State</span>
                  {isDriverMode && activeDriver ? (
                    <StatusBadge status={activeDriver.status} />
                  ) : activeVehicle ? (
                    <StatusBadge status={activeVehicle.vahanStatus} />
                  ) : null}
                </div>
                {isDriverMode && activeDriver ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#44474e]">Masked DL / Mobile</span>
                      <span className="font-mono font-semibold text-[#001633] tabular-nums">
                        {activeDriver.dlNumberMasked} · {activeDriver.phone}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#44474e]">Prior Consent Logged</span>
                      <span className="tabular-nums text-[#001633]">
                        {activeDriver.consentAt
                          ? formatDateTimeIN(activeDriver.consentAt)
                          : 'Not yet captured'}
                      </span>
                    </div>
                  </>
                ) : activeVehicle ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#44474e]">Fleet Entity / Chassis</span>
                      <span className="font-mono font-semibold text-[#001633]">
                        {activeVehicle.chassisMasked || maskIdentifier(activeVehicle.chassisNo, 4, 4)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#44474e]">Prior Vahan Consent</span>
                      <span className="tabular-nums text-[#001633]">
                        {activeVehicle.vahanConsentAt
                          ? formatDateTimeIN(activeVehicle.vahanConsentAt)
                          : 'Not yet captured'}
                      </span>
                    </div>
                  </>
                ) : null}
              </div>

              {/* Purpose & Data Scope Box */}
              <div className="p-4 rounded-lg border border-[#afc7f3] bg-[#e8f0fe]/35 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
                  <Lock className="w-3.5 h-3.5 text-[#3e608b]" />
                  <span>Step 1 · Registry Data Access Scope</span>
                </div>
                <p className="text-xs text-[#44474e] leading-relaxed">
                  {isDriverMode
                    ? 'Before querying MoRTH Sarathi Parivahan, explicit driver authorization is required to verify the following dispatch compliance attributes:'
                    : 'Before querying MoRTH Parivahan Vahan 4.0, explicit fleet owner authorization is required to verify the following RC compliance attributes:'}
                </p>
                <ul className="space-y-1.5 text-xs text-[#191c1e] pt-1">
                  {isDriverMode ? (
                    <>
                      <li className="flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#218653] shrink-0" />
                        <span>DL holder identity match & active commercial transport endorsement</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#218653] shrink-0" />
                        <span>Authorized vehicle classes (LMV, MGV, HMV, TRANS, TRAILER)</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#218653] shrink-0" />
                        <span>Masked audit trail logging under SARATHI-DL-CONSENT-v1.0</span>
                      </li>
                    </>
                  ) : (
                    <>
                      <li className="flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#218653] shrink-0" />
                        <span>Registered owner name parity against KYC fleet company</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#218653] shrink-0" />
                        <span>RC active status, chassis linkage & National Permit validity</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#218653] shrink-0" />
                        <span>Timestamped audit record under VAHAN-RC-CONSENT-v1.0</span>
                      </li>
                    </>
                  )}
                </ul>
              </div>

              {/* Explicit Unchecked Consent Capture */}
              <label className="flex items-start gap-3 p-4 rounded-lg bg-[#fff3e6]/60 border border-[#ffb77d] text-xs text-[#191c1e] cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-[#c4c6cf]"
                />
                <span className="leading-relaxed">
                  {isDriverMode && activeDriver ? (
                    <>
                      I confirm that driver <strong>{activeDriver.name}</strong> (
                      <span className="font-mono">{activeDriver.dlNumberMasked}</span>) has granted
                      explicit informed consent to run a Sarathi Parivahan DL verification for
                      dispatch clearance.
                    </>
                  ) : activeVehicle ? (
                    <>
                      I confirm explicit fleet owner authorization for{' '}
                      <strong>{activeVehicle.ownerName}</strong> to query the Parivahan Vahan 4.0
                      RC registry for vehicle{' '}
                      <strong className="font-mono">{activeVehicle.regNo}</strong>.
                    </>
                  ) : null}
                </span>
              </label>

              <div className="flex justify-end gap-2.5 pt-2 border-t border-[#e0e3e6]">
                <button
                  type="button"
                  onClick={props.onClose}
                  className="h-11 px-4 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#191c1e] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!consentChecked}
                  onClick={() => setStep(2)}
                  className="h-11 px-5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:bg-[#e0e3e6] disabled:text-[#74777f] disabled:cursor-not-allowed"
                >
                  <span>Proceed to Registry Lookup</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: Registry Query Inputs & Execution */}
          {step === 2 && (
            <form onSubmit={handleRunLookup} className="space-y-4">
              <div className="p-3 rounded-lg bg-[#e6f4ec]/70 border border-[#a7dec0] flex items-center justify-between gap-2 text-xs text-[#218653]">
                <span className="inline-flex items-center gap-2 font-semibold">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>
                    Explicit consent affirmed · Ready for{' '}
                    {isDriverMode ? 'Sarathi DL' : 'Vahan RC'} query
                  </span>
                </span>
                <span className="font-mono text-[11px]">
                  {isDriverMode ? 'SARATHI-DL-v1.0' : 'VAHAN-RC-v1.0'}
                </span>
              </div>

              {isDriverMode && activeDriver ? (
                <div className="space-y-4">
                  <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] text-xs space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-[#44474e]">Driver Name</span>
                      <span className="font-semibold text-[#001633]">{activeDriver.name}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#44474e]">DL Identifier (Masked)</span>
                      <span className="font-mono font-semibold text-[#001633]">
                        {activeDriver.dlNumberMasked}
                      </span>
                    </div>
                    {props.requiredClass && (
                      <div className="flex justify-between items-center">
                        <span className="text-[#44474e]">Target Dispatch Class</span>
                        <StatusBadge status={props.requiredClass} />
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                        Driver Date of Birth (DOB)
                      </label>
                      <input
                        type="date"
                        required
                        value={dob}
                        onChange={(e) => setDob(e.target.value)}
                        className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                        Sandbox Registry Scenario
                      </label>
                      <select
                        value={dlScenario}
                        onChange={(e) =>
                          setDlScenario(e.target.value as typeof dlScenario)
                        }
                        className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm bg-white"
                      >
                        <option value="VERIFIED">Verified Active Transport DL</option>
                        <option value="EXPIRED">Simulate Expired Validity</option>
                        <option value="MISMATCH">Simulate Holder Name Mismatch</option>
                        <option value="MANUAL_REVIEW">Escalate to Manual KYC Review</option>
                        <option value="UNAVAILABLE">Simulate RTO Gateway Timeout</option>
                      </select>
                    </div>
                  </div>
                </div>
              ) : activeVehicle ? (
                <div className="space-y-4">
                  <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] text-xs space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-[#44474e]">Registration Number</span>
                      <span className="font-mono font-bold text-[#001633]">
                        {activeVehicle.regNo}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#44474e]">Chassis Number</span>
                      <span className="font-mono font-semibold text-[#001633]">
                        {activeVehicle.chassisMasked || maskIdentifier(activeVehicle.chassisNo, 4, 4)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#44474e]">Fleet KYC Owner</span>
                      <span className="font-semibold text-[#001633]">
                        {activeVehicle.ownerName}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#44474e]">Chassis Verification</span>
                      <StatusBadge status={activeVehicle.chassisStatus} />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                      Sandbox Vahan RC Outcome
                    </label>
                    <select
                      value={vahanScenario}
                      onChange={(e) =>
                        setVahanScenario(e.target.value as typeof vahanScenario)
                      }
                      className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm bg-white"
                    >
                      <option value="AUTO">Standard RC Owner Parity Check</option>
                      <option value="MATCHED">Verified RC Owner Match (MATCHED)</option>
                      <option value="NAME_MISMATCH">Simulate RC Owner Name Variance</option>
                    </select>
                    <p className="mt-1.5 text-[11px] text-[#74777f]">
                      Sandbox lookup records timestamped owner consent and evaluates RC registration
                      parity against company KYC records.
                    </p>
                  </div>
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-2.5 pt-2 border-t border-[#e0e3e6]">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  disabled={running}
                  className="h-11 px-4 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#191c1e] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Consent</span>
                </button>
                <button
                  type="submit"
                  disabled={running}
                  className="h-11 px-5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <FileCheck2 className="w-4 h-4" />
                  <span>
                    {running
                      ? isDriverMode
                        ? 'Querying Sarathi...'
                        : 'Querying Vahan...'
                      : isDriverMode
                      ? 'Run Sarathi DL Check'
                      : 'Run Vahan RC Lookup'}
                  </span>
                </button>
              </div>
            </form>
          )}

          {/* STEP 3: Registry Response & Dispatch Eligibility Clearance */}
          {step === 3 && (
            <div className="space-y-4">
              {isDriverMode && driverResult ? (
                <>
                  <div className="p-4 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[#44474e]">Sarathi DL Outcome</span>
                      <StatusBadge status={driverResult.status} />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#44474e]">Registry Source</span>
                      <VerifiedStamp
                        label={driverResult.sourceLabel || 'Sarathi Parivahan DL Registry (Sandbox)'}
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#44474e]">Consent Logged</span>
                      <span className="tabular-nums font-medium text-[#001633]">
                        {formatDateTimeIN(driverResult.consentAt)} (
                        {driverResult.consentVersion || 'SARATHI-DL-CONSENT-v1.0'})
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#44474e]">Transport Validity</span>
                      <span className="tabular-nums font-semibold text-[#001633]">
                        {formatDateIN(driverResult.dlValidUntil)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#44474e]">Authorized Classes</span>
                      <div className="flex flex-wrap gap-1 justify-end">
                        {driverResult.authorizedClasses.map((cls) => (
                          <StatusBadge key={cls} status={cls} />
                        ))}
                      </div>
                    </div>
                    {driverResult.reviewNote && (
                      <div className="pt-2 border-t border-[#e0e3e6] text-[#44474e]">
                        {driverResult.reviewNote}
                      </div>
                    )}
                  </div>

                  {driverElig && (
                    <div
                      className={`p-4 rounded-lg border flex items-start gap-3 ${
                        driverElig.eligible
                          ? 'bg-[#e6f4ec] border-[#a7dec0] text-[#218653]'
                          : 'bg-[#ffdad6]/50 border-[#ba1a1a] text-[#ba1a1a]'
                      }`}
                    >
                      {driverElig.eligible ? (
                        <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                      )}
                      <div className="text-xs space-y-1">
                        <div className="font-bold text-sm">
                          {driverElig.eligible
                            ? 'Dispatch Eligibility Granted for Driver'
                            : 'Dispatch Eligibility Blocked'}
                        </div>
                        <p>{driverElig.reason}</p>
                      </div>
                    </div>
                  )}
                </>
              ) : vehicleResult && vehicleElig ? (
                <>
                  <div className="p-4 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[#44474e]">Vahan RC Outcome</span>
                      <StatusBadge status={vehicleResult.vahanStatus} />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#44474e]">Chassis Match</span>
                      <StatusBadge status={vehicleResult.chassisStatus} />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#44474e]">Vehicle KYC Status</span>
                      <StatusBadge status={vehicleResult.kyc} />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#44474e]">Vahan Registered Owner</span>
                      <span className="font-semibold text-[#001633] text-right">
                        {vehicleResult.vahanOwnerName}
                      </span>
                    </div>
                    {vehicleResult.parivahanRto && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#44474e]">RTO Office</span>
                        <span className="font-medium text-[#001633] text-right">
                          {vehicleResult.parivahanRto}
                        </span>
                      </div>
                    )}
                    {vehicleResult.parivahanRef && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#44474e]">Parivahan Ref</span>
                        <span className="font-mono text-[11px] text-[#001633] text-right">
                          {vehicleResult.parivahanRef}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between">
                      <span className="text-[#44474e]">Registry Source</span>
                      <VerifiedStamp
                        label={vehicleResult.vahanSource || 'Parivahan Vahan 4.0 API Gateway'}
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#44474e]">Consent Logged</span>
                      <span className="tabular-nums font-medium text-[#001633]">
                        {formatDateTimeIN(vehicleResult.vahanConsentAt)} (
                        {vehicleResult.vahanConsentVersion || 'VAHAN-RC-CONSENT-v1.0'})
                      </span>
                    </div>
                  </div>

                  <div
                    className={`p-4 rounded-lg border flex items-start gap-3 ${
                      vehicleElig.eligible
                        ? 'bg-[#e6f4ec] border-[#a7dec0] text-[#218653]'
                        : 'bg-[#fff3e6] border-[#ffb77d] text-[#b55f06]'
                    }`}
                  >
                    {vehicleElig.eligible ? (
                      <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                    )}
                    <div className="text-xs space-y-1">
                      <div className="font-bold text-sm">
                        {vehicleElig.eligible
                          ? 'Dispatch Eligibility Granted for Vehicle'
                          : 'Additional Gate Pending Before Dispatch'}
                      </div>
                      <p>{vehicleElig.reason}</p>
                    </div>
                  </div>
                </>
              ) : null}

              <div className="flex items-center justify-between gap-2.5 pt-2 border-t border-[#e0e3e6]">
                <button
                  type="button"
                  onClick={resetToConsent}
                  className="h-11 px-4 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#191c1e] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Re-run Consent Check</span>
                </button>
                <button
                  type="button"
                  onClick={props.onClose}
                  className="h-11 px-5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer"
                >
                  Done & Continue
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
