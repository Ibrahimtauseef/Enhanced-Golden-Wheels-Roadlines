import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Crosshair, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';
import {
  formatDateIN,
  type ParivahanVehicleVerifyResult,
  type Vehicle,
} from '../types';
import { BottomSheetModal } from './BottomSheetModal';
import { CitySelect } from './CitySelect';
import { useToast } from './ToastContext';
import {
  getDefaultPassingMt,
  VehicleCategorySelect,
} from './VehicleCategorySelect';
import {
  type IntakeDocType,
  type StagedVehicleDocument,
  VehicleDocumentsIntake,
} from './VehicleDocumentsIntake';

export function RegisterVehicleModal({
  open,
  onClose,
  onRegistered,
}: {
  open: boolean;
  onClose: () => void;
  onRegistered: (vehicle: Vehicle) => void;
}) {
  const { pushToast } = useToast();
  const { company } = useAuth();
  const { t } = useI18n();

  const defaultOrigin = company?.primaryOriginCity || company?.city || 'Mumbai';
  const defaultDest = company?.primaryDestCity || 'Pune';

  const [regNo, setRegNo] = useState('');
  const [category, setCategory] = useState('12-Wheeler Open / Dala Body (25 Ton Passing)');
  const [capacityMtInput, setCapacityMtInput] = useState('25');
  const [chassisNo, setChassisNo] = useState('');
  const [ownerContactName, setOwnerContactName] = useState('');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [availableCity, setAvailableCity] = useState(defaultOrigin);
  const [preferredDest, setPreferredDest] = useState(defaultDest);
  const [currentLat, setCurrentLat] = useState<number | undefined>(undefined);
  const [currentLng, setCurrentLng] = useState<number | undefined>(undefined);
  const [currentLocationLabel, setCurrentLocationLabel] = useState('');

  useEffect(() => {
    if (open) {
      setAvailableCity(company?.primaryOriginCity || company?.city || 'Mumbai');
      setPreferredDest(company?.primaryDestCity || 'Pune');
    }
  }, [open, company?.primaryOriginCity, company?.primaryDestCity, company?.city]);
  const [detectingGps, setDetectingGps] = useState(false);
  const [verifyingParivahan, setVerifyingParivahan] = useState(false);
  const [parivahanResult, setParivahanResult] = useState<ParivahanVehicleVerifyResult | null>(null);
  const [parivahanError, setParivahanError] = useState<string | null>(null);
  const [stagedDocs, setStagedDocs] = useState<Partial<Record<IntakeDocType, StagedVehicleDocument>>>({});
  const [submitting, setSubmitting] = useState(false);

  const handleDetectGps = () => {
    if (!navigator.geolocation) {
      pushToast('Browser geolocation unavailable; city coordinates will be used.', 'info');
      return;
    }
    setDetectingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(5));
        const lng = Number(pos.coords.longitude.toFixed(5));
        setCurrentLat(lat);
        setCurrentLng(lng);
        if (!currentLocationLabel) {
          setCurrentLocationLabel(`${availableCity} Live GPS (${lat}, ${lng})`);
        }
        setDetectingGps(false);
        pushToast(`Live GPS locked: ${lat}, ${lng}`, 'success');
      },
      () => {
        setDetectingGps(false);
        pushToast('Unable to read live GPS; falling back to hub coordinates.', 'info');
      },
      { enableHighAccuracy: true, timeout: 6000 }
    );
  };

  const handleVerifyParivahan = async () => {
    if (!regNo.trim() || !chassisNo.trim()) {
      const msg = 'Enter both Registration Number and Chassis Number before verifying via Parivahan API.';
      setParivahanError(msg);
      pushToast(msg, 'error');
      return;
    }
    setVerifyingParivahan(true);
    setParivahanError(null);
    try {
      const res = await api<ParivahanVehicleVerifyResult>('/parivahan/verify-vehicle', {
        method: 'POST',
        body: JSON.stringify({
          regNo,
          chassisNo,
          ownerName: ownerContactName.trim() || undefined,
        }),
      });
      setParivahanResult(res);
      setRegNo(res.regNo);
      setChassisNo(res.chassisNo);
      if (
        !ownerContactName.trim() &&
        res.registeredOwner &&
        !res.registeredOwner.startsWith('Registered RC Holder')
      ) {
        setOwnerContactName(res.registeredOwner);
      }
      if (res.verified && res.chassisMatched) {
        pushToast(res.message, 'success');
      } else {
        setParivahanError(res.message);
        pushToast(res.message, 'error');
      }
    } catch (err) {
      const msg = (err as Error).message;
      setParivahanResult(null);
      setParivahanError(msg);
      pushToast(msg, 'error');
    } finally {
      setVerifyingParivahan(false);
    }
  };

  const handleAddVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regNo.trim() || !chassisNo.trim()) {
      pushToast('Registration Number and Chassis Number are required for Parivahan verification.', 'error');
      return;
    }
    if (!category.trim()) {
      pushToast('Select or enter a vehicle category.', 'error');
      return;
    }
    const capacityMt = Number(capacityMtInput);
    if (!Number.isFinite(capacityMt) || capacityMt < 1 || capacityMt > 100) {
      pushToast('Enter a valid vehicle capacity between 1 and 100 MT.', 'error');
      return;
    }
    if (!ownerContactName.trim() || !ownerPhone.trim()) {
      pushToast('Truck Owner Name and 10-digit Mobile Number are required.', 'error');
      return;
    }
    if (!driverName.trim() || !driverPhone.trim()) {
      pushToast('Driver Name and 10-digit Mobile Number are required.', 'error');
      return;
    }
    const initialDocuments = Object.values(stagedDocs)
      .filter((d): d is StagedVehicleDocument => Boolean(d))
      .map((d) => ({
        type: d.type,
        title: d.title,
        fileName: d.fileName,
        mimeType: d.mimeType,
        previewDataUrl: d.previewDataUrl,
        expiresAt: d.expiresAt,
      }));
    setSubmitting(true);
    try {
      const created = await api<Vehicle & { uploadedDocsCount?: number }>('/vehicles', {
        method: 'POST',
        body: JSON.stringify({
          regNo,
          category,
          capacityMt,
          chassisNo,
          ownerContactName,
          ownerPhone,
          driverName,
          driverPhone,
          availableCity,
          preferredDest,
          currentLat,
          currentLng,
          currentLocationLabel: currentLocationLabel || `${availableCity} Freight Hub`,
          verifyWithParivahan: true,
          initialDocuments: initialDocuments.length > 0 ? initialDocuments : undefined,
        }),
      });
      const docsSuffix =
        initialDocuments.length > 0 ? ` (${initialDocuments.length} doc/photo file(s) uploaded)` : '';
      pushToast(
        created.parivahanSyncStatus === 'SYNCED'
          ? `Vehicle ${created.regNo} verified via Parivahan (${created.parivahanRef || 'Vahan 4.0'}) & registered${docsSuffix}.`
          : `Vehicle ${created.regNo} registered with Parivahan & MoRTH check (${created.vahanStatus.replace(/_/g, ' ')})${docsSuffix}.`,
        'success'
      );
      onClose();
      setRegNo('');
      setChassisNo('');
      setParivahanResult(null);
      setParivahanError(null);
      setStagedDocs({});
      setOwnerContactName('');
      setOwnerPhone('');
      setDriverName('');
      setDriverPhone('');
      setCurrentLat(undefined);
      setCurrentLng(undefined);
      setCurrentLocationLabel('');
      onRegistered(created);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BottomSheetModal
      open={open}
      onClose={onClose}
      title="Register Fleet Truck (Parivahan & MoRTH)"
      maxWidthClass="sm:max-w-lg"
    >
      <form onSubmit={handleAddVehicle} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
              Registration Number *
            </label>
            <input
              type="text"
              required
              value={regNo}
              onChange={(e) => {
                setRegNo(e.target.value);
                setParivahanResult(null);
                setParivahanError(null);
              }}
              placeholder="MH 12 AB 4321"
              className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm font-mono uppercase"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
              Chassis Number *
            </label>
            <input
              type="text"
              required
              minLength={10}
              maxLength={17}
              value={chassisNo}
              onChange={(e) => {
                setChassisNo(e.target.value);
                setParivahanResult(null);
                setParivahanError(null);
              }}
              placeholder="MAT448204P1G12345"
              className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm font-mono uppercase"
            />
          </div>
        </div>

        {/* Parivahan RC + Chassis Live API Verification Strip */}
        <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="text-[11px] text-[#44474e]">
              <span className="font-bold uppercase tracking-[0.08em] text-[#001633]">
                Parivahan Vahan 4.0 RC & Chassis Check
              </span>
              <div className="text-[11px] text-[#74777f]">
                Verifies active RC status, RTO & chassis number match via Parivahan API.
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleVerifyParivahan()}
              disabled={verifyingParivahan || !regNo.trim() || !chassisNo.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-3 h-9 rounded-lg bg-[#001633] hover:bg-[#102b4e] disabled:bg-[#c4c6cf] text-white text-xs font-semibold cursor-pointer shrink-0 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${verifyingParivahan ? 'animate-spin' : ''}`} />
              <span>
                {verifyingParivahan ? 'Verifying Parivahan...' : 'Verify via Parivahan API'}
              </span>
            </button>
          </div>

          {parivahanError && (
            <div className="p-2.5 rounded bg-[#ffdad6]/55 border border-[#ba1a1a] text-xs text-[#ba1a1a] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{parivahanError}</span>
            </div>
          )}

          {parivahanResult && parivahanResult.verified && (
            <div className="p-3 rounded-lg bg-[#e6f4ec]/70 border border-[#a7dec0] text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-[#218653]">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>RC & Chassis Verified via Parivahan</span>
                </span>
                <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-[#a7dec0] text-[#001633]">
                  {parivahanResult.parivahanRef}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px] text-[#191c1e]">
                <div>
                  RTO: <strong className="text-[#001633]">{parivahanResult.rtoOffice}</strong>
                </div>
                <div>
                  Chassis:{' '}
                  <strong className="font-mono text-[#218653]">
                    {parivahanResult.chassisMasked} (MATCHED)
                  </strong>
                </div>
                <div>
                  Model: <span className="font-medium">{parivahanResult.makerModel}</span>
                </div>
                <div>
                  Permit Valid:{' '}
                  <strong className="tabular-nums">{formatDateIN(parivahanResult.permitUntil)}</strong>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <VehicleCategorySelect
              id="fleet-vehicle-category"
              label="Vehicle Category (Body & Passing)"
              value={category}
              onChange={(nextCat) => {
                setCategory(nextCat);
                const defMt = getDefaultPassingMt(nextCat);
                if (defMt !== null) {
                  setCapacityMtInput(String(defMt));
                }
              }}
              allowCustom
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
              Passing (MT)
            </label>
            <input
              type="number"
              inputMode="decimal"
              min={1}
              max={100}
              step="any"
              placeholder="25"
              value={capacityMtInput}
              onChange={(e) => setCapacityMtInput(e.target.value)}
              className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm tabular-nums"
            />
          </div>
        </div>

        <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-3">
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#001633]">
            Truck Owner & Driver Contact Details
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Truck Owner Name *
              </label>
              <input
                type="text"
                required
                value={ownerContactName}
                onChange={(e) => setOwnerContactName(e.target.value)}
                placeholder="e.g. Vikram Singh"
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] bg-white text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Truck Owner Mobile (+91) *
              </label>
              <input
                type="tel"
                required
                value={ownerPhone}
                onChange={(e) => setOwnerPhone(e.target.value)}
                placeholder="9821144556"
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] bg-white text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Driver Name *
              </label>
              <input
                type="text"
                required
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
                placeholder="e.g. Suresh Yadav"
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] bg-white text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Driver Mobile (+91) *
              </label>
              <input
                type="tel"
                required
                value={driverPhone}
                onChange={(e) => setDriverPhone(e.target.value)}
                placeholder="9811122334"
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] bg-white text-sm font-mono"
              />
            </div>
          </div>
        </div>

        <VehicleDocumentsIntake value={stagedDocs} onChange={setStagedDocs} />

        <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#001633]">
              Live Truck Location (10 km GPS Matching)
            </span>
            <button
              type="button"
              onClick={handleDetectGps}
              disabled={detectingGps}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#001633] text-white text-[11px] font-semibold cursor-pointer"
            >
              <Crosshair className="w-3 h-3" />
              <span>{detectingGps ? 'Detecting...' : t('common.detectGps')}</span>
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <CitySelect
              id="fleet-add-city"
              label="Current Operating Hub (Source)"
              value={availableCity}
              onChange={setAvailableCity}
              allowCustom
              compact
            />
            <CitySelect
              id="fleet-add-dest"
              label="Primary Destination City"
              value={preferredDest}
              onChange={setPreferredDest}
              allowCustom
              compact
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
              Yard / Landmark Label
            </label>
            <input
              type="text"
              value={currentLocationLabel}
              onChange={(e) => setCurrentLocationLabel(e.target.value)}
              placeholder="e.g. Kalamboli Steel Yard"
              className="w-full h-10 px-3 rounded border border-[#c4c6cf] bg-white text-xs"
            />
          </div>
          {currentLat !== undefined && currentLng !== undefined && (
            <div className="text-[11px] font-mono text-[#218653]">
              GPS Locked: {currentLat}, {currentLng}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 h-11 sm:h-10 rounded-lg border border-[#c4c6cf] text-sm font-semibold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 h-11 sm:h-10 rounded-lg bg-[#001633] text-white text-sm font-semibold cursor-pointer"
          >
            {submitting ? 'Saving...' : 'Register Vehicle'}
          </button>
        </div>
      </form>
    </BottomSheetModal>
  );
}
