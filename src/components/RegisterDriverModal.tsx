import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  PlusCircle,
  ScanLine,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { api } from '../lib/api';
import { daysUntil, type Driver, type VehicleClassCode } from '../types';
import { BottomSheetModal } from './BottomSheetModal';
import { DocumentScanOverlay, type ScannedDocumentResult } from './DocumentScanOverlay';
import { useToast } from './ToastContext';

const ALL_CLASSES: VehicleClassCode[] = ['LMV', 'MGV', 'HMV', 'TRANS', 'TRAILER'];

const CLASS_PRESETS: Array<{
  id: string;
  label: string;
  sub: string;
  classes: VehicleClassCode[];
}> = [
  {
    id: 'heavy',
    label: 'Heavy Truck / Multi-Axle',
    sub: 'TRANS + HMV (10–18 Wheeler)',
    classes: ['TRANS', 'HMV'],
  },
  {
    id: 'trailer',
    label: 'Trailer & Puller',
    sub: 'TRAILER + HMV + TRANS (32–40ft)',
    classes: ['TRAILER', 'HMV', 'TRANS'],
  },
  {
    id: 'light',
    label: 'LCV & Medium Commercial',
    sub: 'LMV + MGV (14–19ft)',
    classes: ['LMV', 'MGV'],
  },
];

const INDIAN_STATE_RTO_PREFIX: Record<string, string> = {
  AN: 'Andaman & Nicobar',
  AP: 'Andhra Pradesh',
  AR: 'Arunachal Pradesh',
  AS: 'Assam',
  BR: 'Bihar',
  CG: 'Chhattisgarh',
  CH: 'Chandigarh',
  DD: 'Dadra & Nagar Haveli and Daman & Diu',
  DL: 'Delhi NCT',
  GA: 'Goa',
  GJ: 'Gujarat',
  HP: 'Himachal Pradesh',
  HR: 'Haryana',
  JH: 'Jharkhand',
  JK: 'Jammu & Kashmir',
  KA: 'Karnataka',
  KL: 'Kerala',
  LA: 'Ladakh',
  MH: 'Maharashtra',
  ML: 'Meghalaya',
  MN: 'Manipur',
  MP: 'Madhya Pradesh',
  MZ: 'Mizoram',
  NL: 'Nagaland',
  OD: 'Odisha',
  OR: 'Odisha',
  PB: 'Punjab',
  PY: 'Puducherry',
  RJ: 'Rajasthan',
  SK: 'Sikkim',
  TN: 'Tamil Nadu',
  TR: 'Tripura',
  TS: 'Telangana',
  UK: 'Uttarakhand',
  UP: 'Uttar Pradesh',
  WB: 'West Bengal',
};

function parseIndianDlPrefix(rawDl: string): {
  normalized: string;
  stateCode?: string;
  stateName?: string;
  rtoCode?: string;
  looksValid: boolean;
} {
  const normalized = rawDl.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const stateCode = normalized.slice(0, 2);
  const stateName = INDIAN_STATE_RTO_PREFIX[stateCode];
  const rtoMatch = /^([A-Z]{2})([0-9]{2})/.exec(normalized);
  return {
    normalized,
    stateCode: stateName ? stateCode : undefined,
    stateName,
    rtoCode: rtoMatch ? `${rtoMatch[1]}-${rtoMatch[2]}` : undefined,
    looksValid: normalized.length >= 10 && Boolean(stateName),
  };
}

export function RegisterDriverModal({
  open,
  onClose,
  onRegistered,
  onVerifyNow,
}: {
  open: boolean;
  onClose: () => void;
  onRegistered?: (driver: Driver) => void;
  onVerifyNow?: (driver: Driver) => void;
}) {
  const { pushToast } = useToast();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [dlNumber, setDlNumber] = useState('');
  const [dlValidUntil, setDlValidUntil] = useState('2028-06-30');
  const [selectedClasses, setSelectedClasses] = useState<VehicleClassCode[]>(['TRANS', 'HMV']);
  const [addConsent, setAddConsent] = useState(true);
  const [dlScan, setDlScan] = useState<ScannedDocumentResult | null>(null);
  const [photoScan, setPhotoScan] = useState<ScannedDocumentResult | null>(null);
  const [scanMode, setScanMode] = useState<'DL' | 'DRIVER_PHOTO' | null>(null);
  const [saving, setSaving] = useState(false);

  const dlInfo = useMemo(() => parseIndianDlPrefix(dlNumber), [dlNumber]);
  const phoneDigits = useMemo(() => phone.replace(/\D/g, ''), [phone]);
  const phoneValid =
    phoneDigits.length === 10 || (phoneDigits.length === 12 && phoneDigits.startsWith('91'));
  const validityDays = useMemo(
    () => (dlValidUntil ? daysUntil(dlValidUntil) : 0),
    [dlValidUntil]
  );

  const step1Valid = name.trim().length >= 2 && phoneValid;
  const step2Valid =
    dlInfo.normalized.length >= 10 && Boolean(dlValidUntil) && selectedClasses.length > 0;

  const toggleClass = (code: VehicleClassCode) => {
    setSelectedClasses((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const resetForm = () => {
    setStep(1);
    setName('');
    setPhone('');
    setDlNumber('');
    setDlValidUntil('2028-06-30');
    setSelectedClasses(['TRANS', 'HMV']);
    setAddConsent(true);
    setDlScan(null);
    setPhotoScan(null);
    setScanMode(null);
  };

  const submitDriver = async (opts: { addAnother: boolean }) => {
    if (!step1Valid) {
      setStep(1);
      pushToast('Enter valid driver name and 10-digit Indian mobile number.', 'error');
      return;
    }
    if (!step2Valid) {
      setStep(2);
      pushToast('Enter a valid DL number (min 10 chars), validity date, and class.', 'error');
      return;
    }

    setSaving(true);
    try {
      const created = await api<Driver>('/drivers', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim(),
          dlNumber: dlNumber.trim(),
          dlValidUntil,
          authorizedClasses: selectedClasses,
          consentAccepted: addConsent,
          dlDocument: dlScan
            ? {
                title: `Sarathi DL · ${name.trim() || dlNumber}`,
                fileName: dlScan.fileName,
                mimeType: dlScan.mimeType,
                previewDataUrl: dlScan.previewDataUrl,
                expiresAt: dlValidUntil || undefined,
              }
            : undefined,
          driverPhotoDocument: photoScan
            ? {
                title: `Driver Photo · ${name.trim()}`,
                fileName: photoScan.fileName,
                mimeType: photoScan.mimeType,
                previewDataUrl: photoScan.previewDataUrl,
              }
            : undefined,
        }),
      });

      const wasUnconsented = !addConsent;
      pushToast(
        addConsent
          ? `Driver ${created.name} onboarded & Sarathi DL verified.`
          : `Driver ${created.name} added. Complete Sarathi consent check to unlock dispatch.`,
        'success'
      );
      onRegistered?.(created);
      resetForm();

      if (!opts.addAnother) {
        onClose();
        if (wasUnconsented && onVerifyNow) {
          onVerifyNow(created);
        }
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitDriver({ addAnother: false });
  };

  const handleNextStep = () => {
    if (step === 1) {
      if (!step1Valid) {
        pushToast('Enter driver full name and a valid 10-digit mobile number.', 'error');
        return;
      }
      setStep(2);
    } else if (step === 2) {
      if (!step2Valid) {
        pushToast('Enter driving licence number (min 10 chars) and select vehicle class.', 'error');
        return;
      }
      setStep(3);
    }
  };

  const stepsMeta = [
    { id: 1 as const, label: 'Identity & Photo', done: step > 1 && step1Valid },
    { id: 2 as const, label: 'DL & Classes', done: step > 2 && step2Valid },
    { id: 3 as const, label: 'Scan & Consent', done: Boolean(dlScan && addConsent) },
  ];

  return (
    <BottomSheetModal
      open={open}
      onClose={onClose}
      title="Guided Driver Onboarding"
      subtitle="3-step Sarathi DL compliance, live photo capture & vehicle class readiness"
      maxWidthClass="sm:max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* 3-Step Onboarding Progress Stepper */}
        <div
          role="tablist"
          aria-label="Driver onboarding steps"
          className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-[#f2f4f7] border border-[#e0e3e6]"
        >
          {stepsMeta.map((s) => {
            const active = step === s.id;
            const reachable = s.id === 1 || (s.id === 2 && step1Valid) || (s.id === 3 && step1Valid && step2Valid);
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={!reachable}
                onClick={() => reachable && setStep(s.id)}
                className={`px-2 py-2 rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  active
                    ? 'bg-[#001633] text-white'
                    : s.done
                    ? 'bg-white text-[#218653] border border-[#a7dec0]'
                    : 'text-[#44474e] hover:text-[#001633]'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-white text-[#001633]'
                      : s.done
                      ? 'bg-[#218653] text-white'
                      : 'bg-[#d5d8de] text-[#44474e]'
                  }`}
                >
                  {s.done && !active ? <Check className="w-2.5 h-2.5" /> : s.id}
                </span>
                <span className="truncate">{s.label}</span>
              </button>
            );
          })}
        </div>

        {/* Step 1: Identity & Optional Driver Photo */}
        {step === 1 && (
          <div className="space-y-3.5">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                Driver Full Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Balwinder Singh"
                className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                  Mobile Number (+91) *
                </label>
                {phone.trim() && (
                  <span
                    className={`text-[11px] font-semibold tabular-nums ${
                      phoneValid ? 'text-[#218653]' : 'text-[#b55f06]'
                    }`}
                  >
                    {phoneValid ? 'Valid 10-digit mobile' : `${phoneDigits.length}/10 digits`}
                  </span>
                )}
              </div>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="9822011990"
                className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm tabular-nums"
              />
            </div>

            {/* Optional Live Driver Photo Scan */}
            <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#001633]">
                    Driver Portrait Photo <span className="font-normal text-[#74777f]">(Optional)</span>
                  </div>
                  <div className="text-[11px] text-[#44474e]">
                    Snap driver headshot for gate pass &amp; consignor KYC verification.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setScanMode('DRIVER_PHOTO')}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#001633] bg-white hover:bg-[#f2f4f7] text-[#001633] text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Camera className="w-3.5 h-3.5 text-[#3e608b]" />
                  <span>{photoScan ? 'Retake Photo' : 'Capture Photo'}</span>
                </button>
              </div>

              {photoScan && (
                <div className="p-2.5 rounded-lg bg-[#e6f4ec]/60 border border-[#a7dec0] flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={photoScan.previewDataUrl}
                      alt="Captured Driver Portrait"
                      className="w-11 h-11 rounded-full object-cover border border-[#a7dec0] bg-white shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-1 text-xs font-bold text-[#218653]">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Driver Photo Ready</span>
                      </div>
                      <div className="text-[11px] font-mono text-[#44474e] truncate">
                        {photoScan.fileName} · {photoScan.sizeLabel}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPhotoScan(null)}
                    aria-label="Remove driver photo"
                    className="p-1.5 rounded text-[#74777f] hover:text-[#ba1a1a] cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Step 2: DL Number Parser + Transport Validity + Vehicle Class Presets */}
        {step === 2 && (
          <div className="space-y-3.5">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                  Driving Licence Number *
                </label>
                {dlNumber.trim() && (
                  <span
                    className={`text-[11px] font-semibold ${
                      dlInfo.looksValid ? 'text-[#218653]' : 'text-[#44474e]'
                    }`}
                  >
                    {dlInfo.stateName
                      ? `${dlInfo.rtoCode || dlInfo.stateCode} · ${dlInfo.stateName}`
                      : `${dlInfo.normalized.length}/15 chars`}
                  </span>
                )}
              </div>
              <input
                type="text"
                required
                value={dlNumber}
                onChange={(e) => setDlNumber(e.target.value.toUpperCase())}
                placeholder="MH12 2018 0041920"
                className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm font-mono uppercase"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                  Transport Valid Until *
                </label>
                {dlValidUntil && (
                  <span
                    className={`text-[11px] font-semibold tabular-nums ${
                      validityDays <= 0
                        ? 'text-[#ba1a1a]'
                        : validityDays <= 30
                        ? 'text-[#b55f06]'
                        : 'text-[#218653]'
                    }`}
                  >
                    {validityDays <= 0
                      ? 'Expired date selected'
                      : `${Math.floor(validityDays / 365) >= 1 ? `${Math.floor(validityDays / 365)}y ` : ''}${validityDays % 365}d remaining`}
                  </span>
                )}
              </div>
              <input
                type="date"
                required
                value={dlValidUntil}
                onChange={(e) => setDlValidUntil(e.target.value)}
                className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm tabular-nums"
              />
            </div>

            {/* Quick Vehicle Class Presets */}
            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                Quick Fleet Class Presets
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {CLASS_PRESETS.map((preset) => {
                  const isActive =
                    preset.classes.length === selectedClasses.length &&
                    preset.classes.every((c) => selectedClasses.includes(c));
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setSelectedClasses([...preset.classes])}
                      className={`p-2.5 rounded-lg border text-left cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[#f4f8ff] border-[#001633] text-[#001633]'
                          : 'bg-white border-[#e0e3e6] hover:border-[#c4c6cf] text-[#191c1e]'
                      }`}
                    >
                      <div className="text-xs font-bold">{preset.label}</div>
                      <div className="text-[10px] text-[#44474e] mt-0.5">{preset.sub}</div>
                    </button>
                  );
                })}
              </div>

              <div className="pt-1 flex flex-wrap gap-1.5">
                {ALL_CLASSES.map((code) => {
                  const checked = selectedClasses.includes(code);
                  return (
                    <button
                      key={code}
                      type="button"
                      onClick={() => toggleClass(code)}
                      className={`px-3 py-1.5 rounded border text-xs font-semibold cursor-pointer ${
                        checked
                          ? 'bg-[#001633] text-white border-[#001633]'
                          : 'bg-white text-[#44474e] border-[#c4c6cf]'
                      }`}
                    >
                      {code}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Step 3: DL Camera Scan + Sarathi Consent + Summary */}
        {step === 3 && (
          <div className="space-y-3.5">
            {/* Compact Driver Summary */}
            <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] flex items-center justify-between gap-3 text-xs">
              <div className="min-w-0">
                <div className="font-bold text-[#001633] truncate">
                  {name} · <span className="font-mono">{dlInfo.normalized}</span>
                </div>
                <div className="text-[#44474e] tabular-nums mt-0.5">
                  {phone} · Classes: {selectedClasses.join(', ')} · Valid {dlValidUntil}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setStep(2)}
                className="text-[#3e608b] font-semibold hover:underline shrink-0 cursor-pointer"
              >
                Edit
              </button>
            </div>

            {/* DL Camera Scan */}
            <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#001633]">
                    Driving Licence (DL) Camera Scan
                  </div>
                  <div className="text-[11px] text-[#44474e]">
                    Capture front of Sarathi DL for instant Admin KYC vault verification.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setScanMode('DL')}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ScanLine className="w-3.5 h-3.5 text-[#a7dec0]" />
                  <span>{dlScan ? 'Rescan DL' : 'Document Scan'}</span>
                </button>
              </div>

              {dlScan && (
                <div className="p-2.5 rounded-lg bg-[#e6f4ec]/60 border border-[#a7dec0] flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={dlScan.previewDataUrl}
                      alt="Scanned Driver Licence"
                      className="w-14 h-10 rounded object-cover border border-[#a7dec0] bg-white shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-1 text-xs font-bold text-[#218653]">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>DL Scan Attached</span>
                      </div>
                      <div className="text-[11px] font-mono text-[#44474e] truncate">
                        {dlScan.fileName} · {dlScan.sizeLabel}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDlScan(null)}
                    aria-label="Remove scanned DL"
                    className="p-1.5 rounded text-[#74777f] hover:text-[#ba1a1a] cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>

            {/* Sarathi Explicit Consent */}
            <label className="flex items-start gap-2.5 p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] text-xs text-[#191c1e] cursor-pointer">
              <input
                type="checkbox"
                checked={addConsent}
                onChange={(e) => setAddConsent(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#001633]"
              />
              <div>
                <div className="font-semibold text-[#001633] inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#218653]" />
                  <span>Capture Driver Consent &amp; Verify via Sarathi Now</span>
                </div>
                <p className="text-[11px] text-[#44474e] mt-0.5">
                  Authorizes instant Sarathi Parivahan DL holder match, transport validity check, and
                  dispatch readiness.
                </p>
              </div>
            </label>

            {!addConsent && (
              <div className="p-2.5 rounded bg-[#fff3e6] border border-[#ffb77d] text-[11px] text-[#8a4500] flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Without consent, driver will be saved as <strong>Consent Required</strong> and
                  cannot be dispatched until verified.
                </span>
              </div>
            )}
          </div>
        )}

        {/* Footer Stepper Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#e0e3e6]">
          {step > 1 ? (
            <button
              type="button"
              onClick={() => setStep((prev) => (prev === 3 ? 2 : 1))}
              className="h-10 px-3.5 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#001633] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#44474e] cursor-pointer"
            >
              Cancel
            </button>
          )}

          {step < 3 ? (
            <button
              type="button"
              onClick={handleNextStep}
              className="h-10 px-5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ml-auto"
            >
              <span>{step === 1 ? 'Next: DL & Classes' : 'Next: Scan & Consent'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 ml-auto">
              <button
                type="button"
                disabled={saving}
                onClick={() => void submitDriver({ addAnother: true })}
                className="h-10 px-3.5 rounded-lg border border-[#001633] bg-white hover:bg-[#f7f9fc] text-[#001633] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                <span>Save &amp; Add Another</span>
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-10 px-5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <UserCheck className="w-3.5 h-3.5 text-[#a7dec0]" />
                <span>
                  {saving
                    ? 'Onboarding...'
                    : addConsent
                    ? 'Onboard & Verify'
                    : 'Save Driver'}
                </span>
              </button>
            </div>
          )}
        </div>
      </form>

      <DocumentScanOverlay
        open={Boolean(scanMode)}
        docType={scanMode || 'DL'}
        subjectLabel={name.trim() || dlNumber.trim() || undefined}
        onClose={() => setScanMode(null)}
        onCaptured={(result) => {
          if (scanMode === 'DRIVER_PHOTO') {
            setPhotoScan(result);
            pushToast(`Driver photo captured (${result.sizeLabel}).`, 'success');
          } else {
            setDlScan(result);
            pushToast(`Driver DL scan ready (${result.sizeLabel}).`, 'success');
          }
        }}
      />
    </BottomSheetModal>
  );
}
