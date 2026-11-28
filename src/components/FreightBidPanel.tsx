import React, { useEffect, useMemo, useState } from 'react';
import { Check, MessageSquare, Truck } from 'lucide-react';
import { api } from '../lib/api';
import { useRouter } from '../lib/router';
import { formatINR, type Bid, type Load, type Vehicle } from '../types';
import { BottomSheetModal } from './BottomSheetModal';
import { useToast } from './ToastContext';

export const TERMS_STAND_OPTIONS = [
  'Tarpaulin & Lashing Included',
  'Toll & Weighbridge Inclusive',
  '24-Hr Free Detention at Gate',
  '48-Hr Express Transit SLA',
  'Watertight Seal / Lock',
  'GPS Live Tracking Mandatory',
] as const;

interface FreightBidFormProps {
  load: Load;
  fleetVehicles?: Vehicle[];
  defaultVehicleId?: string;
  submitLabel?: string;
  onCancel?: () => void;
  onOpenLiveRoom?: () => void;
  onSubmitted?: (bid: Bid) => void;
}

export function FreightBidForm({
  load,
  fleetVehicles,
  defaultVehicleId,
  submitLabel,
  onCancel,
  onOpenLiveRoom,
  onSubmitted,
}: FreightBidFormProps) {
  const { pushToast } = useToast();

  const [fetchedVehicles, setFetchedVehicles] = useState<Vehicle[]>([]);
  const [bidRupees, setBidRupees] = useState(() =>
    String(Math.round((load.myLatestBid?.amountPaise ?? load.budgetPaise) / 100))
  );
  const [bidAdvancePercent, setBidAdvancePercent] = useState(() =>
    String(load.myLatestBid?.advancePercent ?? 15)
  );
  const [selectedVehicleId, setSelectedVehicleId] = useState(() =>
    defaultVehicleId || load.myLatestBid?.proposedVehicleId || ''
  );
  const [termsChecklist, setTermsChecklist] = useState<string[]>(() =>
    load.myLatestBid?.termsChecklist ? [...load.myLatestBid.termsChecklist] : ['GPS Live Tracking Mandatory']
  );
  const [bidNote, setBidNote] = useState(() => load.myLatestBid?.note || '');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setBidRupees(String(Math.round((load.myLatestBid?.amountPaise ?? load.budgetPaise) / 100)));
    setBidAdvancePercent(String(load.myLatestBid?.advancePercent ?? 15));
    setSelectedVehicleId(defaultVehicleId || load.myLatestBid?.proposedVehicleId || '');
    setTermsChecklist(
      load.myLatestBid?.termsChecklist
        ? [...load.myLatestBid.termsChecklist]
        : ['GPS Live Tracking Mandatory']
    );
    setBidNote(load.myLatestBid?.note || '');
  }, [load, defaultVehicleId]);

  useEffect(() => {
    if (fleetVehicles) return;
    let active = true;
    api<Vehicle[]>('/vehicles')
      .then((list) => {
        if (active) setFetchedVehicles(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [fleetVehicles]);

  const eligibleTrucks = useMemo(() => {
    const source = fleetVehicles ?? fetchedVehicles;
    return source.filter((v) => v.kyc === 'APPROVED' && !v.engagedBookingId);
  }, [fleetVehicles, fetchedVehicles]);

  const toggleTerm = (term: string) => {
    setTermsChecklist((prev) =>
      prev.includes(term) ? prev.filter((item) => item !== term) : [...prev, term]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const paise = Math.round(Number(bidRupees) * 100);
    if (!paise || paise <= 0) {
      pushToast('Enter a valid bid amount in INR.', 'error');
      return;
    }
    const advPct = Number(bidAdvancePercent);
    if (!Number.isInteger(advPct) || advPct < 1 || advPct > 100) {
      pushToast('Escrow advance percentage must be a whole number between 1% and 100%.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const created = await api<Bid>(`/loads/${load.id}/bids`, {
        method: 'POST',
        body: JSON.stringify({
          amountPaise: paise,
          advancePercent: advPct,
          vehicleId: selectedVehicleId || undefined,
          termsChecklist,
          note: bidNote.trim() || undefined,
        }),
      });
      pushToast(
        `Bid of ${formatINR(paise)} (${advPct}% advance) placed on ${load.code}.`,
        'success'
      );
      onSubmitted?.(created);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const numRupees = Number(bidRupees) || 0;
  const numAdv = Number(bidAdvancePercent) || 0;
  const advValid = numRupees > 0 && numAdv >= 1 && numAdv <= 100;
  const advancePaise = advValid ? Math.round((numRupees * 100 * numAdv) / 100) : 0;
  const podPaise = advValid ? Math.round(numRupees * 100) - advancePaise : 0;

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="p-3 rounded bg-[#f7f9fc] border border-[#e0e3e6] text-xs space-y-1">
        <div className="font-semibold text-[#001633]">
          {load.originCity} → {load.destCity} ({load.weightMt} MT · {load.vehicleType})
        </div>
        <div className="text-[#44474e] tabular-nums">
          Consignor Budget: {formatINR(load.budgetPaise)} · Indicative Market:{' '}
          {formatINR(Math.round(load.budgetPaise * 0.96))} –{' '}
          {formatINR(Math.round(load.budgetPaise * 1.06))}
        </div>
      </div>

      <div>
        <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
          Your Quote Amount (INR)
        </label>
        <div className="flex">
          <span className="inline-flex items-center px-3 h-11 rounded-l border border-r-0 border-[#c4c6cf] bg-[#f2f4f7] text-sm font-bold">
            ₹
          </span>
          <input
            type="number"
            required
            min={1000}
            value={bidRupees}
            onChange={(e) => setBidRupees(e.target.value)}
            className="flex-1 h-11 px-3 rounded-r border border-[#c4c6cf] text-sm font-semibold tabular-nums"
          />
        </div>
      </div>

      <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#001633]">
            Escrow Advance % (Decided at Bidding)
          </label>
          <div className="flex items-center gap-1">
            {[10, 15, 25, 50].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => setBidAdvancePercent(String(pct))}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold border cursor-pointer ${
                  Number(bidAdvancePercent) === pct
                    ? 'bg-[#001633] text-white border-[#001633]'
                    : 'bg-white text-[#44474e] border-[#c4c6cf] hover:border-[#001633]'
                }`}
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="number"
            required
            min={1}
            max={100}
            step={1}
            value={bidAdvancePercent}
            onChange={(e) => setBidAdvancePercent(e.target.value)}
            className="w-24 h-10 px-3 rounded border border-[#c4c6cf] bg-white text-sm font-bold tabular-nums"
          />
          <span className="text-xs font-semibold text-[#44474e]">
            % upfront before dispatch ·{' '}
            {Math.max(0, 100 - Math.min(100, Math.max(0, numAdv)))}% on POD
          </span>
        </div>
        {advValid && (
          <div className="text-[11px] text-[#44474e] flex justify-between pt-1 border-t border-[#e0e3e6] tabular-nums">
            <span>
              Advance: <strong className="text-[#001633]">{formatINR(advancePaise)}</strong>
            </span>
            <span>
              POD Balance: <strong className="text-[#001633]">{formatINR(podPaise)}</strong>
            </span>
          </div>
        )}
      </div>

      {eligibleTrucks.length > 0 && (
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
            <span className="inline-flex items-center gap-1.5">
              <Truck className="w-3.5 h-3.5 text-[#3e608b]" />
              <span>Offer Truck from Your Fleet (Engaged on Payment)</span>
            </span>
          </label>
          <select
            value={selectedVehicleId}
            onChange={(e) => setSelectedVehicleId(e.target.value)}
            className="w-full h-10 px-3 rounded border border-[#c4c6cf] bg-white text-xs font-medium text-[#001633]"
          >
            <option value="">Assign truck later upon confirmation (Optional)</option>
            {eligibleTrucks.map((v) => (
              <option key={v.id} value={v.id}>
                {v.regNo} · {v.capacityMt} MT · {v.category}
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
            Terms &amp; Conditions / Commercial Stand
          </label>
          <span className="text-[11px] text-[#74777f] tabular-nums">
            {termsChecklist.length} selected
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {TERMS_STAND_OPTIONS.map((term) => {
            const active = termsChecklist.includes(term);
            return (
              <button
                key={term}
                type="button"
                onClick={() => toggleTerm(term)}
                aria-pressed={active}
                className={`text-left px-2.5 py-2 rounded border text-xs flex items-center gap-2 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#f4f8ff] border-[#001633] text-[#001633] font-semibold'
                    : 'bg-white border-[#e0e3e6] text-[#44474e] hover:border-[#3e608b]'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-xs border flex items-center justify-center shrink-0 ${
                    active ? 'bg-[#001633] border-[#001633] text-white' : 'border-[#c4c6cf]'
                  }`}
                >
                  {active && <Check className="w-3 h-3" />}
                </span>
                <span className="leading-snug">{term}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
          Operational Note
        </label>
        <textarea
          rows={2}
          value={bidNote}
          onChange={(e) => setBidNote(e.target.value)}
          placeholder="Vehicle placement timing, detention stand, tarpaulin or loading inclusions..."
          className="w-full p-2.5 rounded border border-[#c4c6cf] text-sm"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        {onOpenLiveRoom ? (
          <button
            type="button"
            onClick={onOpenLiveRoom}
            className="inline-flex items-center gap-1.5 px-3 h-10 rounded-lg border border-[#3e608b] text-xs font-semibold text-[#3e608b] hover:bg-[#f4f8ff] cursor-pointer whitespace-nowrap"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Open Live Room</span>
          </button>
        ) : (
          <span />
        )}

        <div className="flex items-center gap-2 ml-auto">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="px-4 h-10 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
            >
              Cancel
            </button>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="px-5 h-10 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            {submitting ? 'Submitting...' : submitLabel || 'Submit Bid'}
          </button>
        </div>
      </div>
    </form>
  );
}

export function PlaceBidModal({
  load,
  open,
  onClose,
  fleetVehicles,
  defaultVehicleId,
  onSubmitted,
}: {
  load: Load | null;
  open: boolean;
  onClose: () => void;
  fleetVehicles?: Vehicle[];
  defaultVehicleId?: string;
  onSubmitted?: (bid: Bid) => void;
}) {
  const { navigate } = useRouter();

  return (
    <BottomSheetModal
      open={open && Boolean(load)}
      onClose={onClose}
      title="Submit Freight Quote"
      subtitle={load?.code}
      maxWidthClass="sm:max-w-lg"
    >
      {load && (
        <FreightBidForm
          load={load}
          fleetVehicles={fleetVehicles}
          defaultVehicleId={defaultVehicleId}
          onCancel={onClose}
          onOpenLiveRoom={() => {
            onClose();
            navigate(`/loads/${load.id}/negotiate`);
          }}
          onSubmitted={(bid) => {
            onSubmitted?.(bid);
            onClose();
          }}
        />
      )}
    </BottomSheetModal>
  );
}
