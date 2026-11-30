import React, { useCallback, useEffect, useState } from 'react';
import { Check, Clock, Gavel, MessageSquare, Send, ShieldCheck, Truck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import {
  formatDateTimeIN,
  formatINR,
  type Load,
  type LoadRecommendedTruck,
  type PartnerTruckBid,
  type PartnerTruckBidMessage,
  type TruckDirectoryItem,
} from '../types';
import { BottomSheetModal } from './BottomSheetModal';
import {
  DETENTION_RUPEES_PRESETS,
  FREE_HOURS_PRESETS,
  TERMS_STAND_OPTIONS,
  VALIDITY_PRESETS,
} from './FreightBidPanel';
import { useToast } from './ToastContext';

export interface PartnerTruckTarget {
  id: string;
  regNo: string;
  category: string;
  capacityMt: number;
  ownerId: string;
  ownerName: string;
  availableCity?: string;
  preferredDest?: string;
  indicativeRatePaise?: number;
  wheelsLabel?: string;
  operationalStatus?: string;
}

export function truckToPartnerTarget(
  truck: LoadRecommendedTruck | TruckDirectoryItem
): PartnerTruckTarget {
  return {
    id: truck.id,
    regNo: truck.regNo,
    category: truck.category,
    capacityMt: truck.capacityMt,
    ownerId: truck.ownerId,
    ownerName: truck.ownerName,
    availableCity: truck.availableCity,
    preferredDest: truck.preferredDest,
    indicativeRatePaise: truck.indicativeRatePaise,
    wheelsLabel: truck.wheelsLabel,
    operationalStatus: truck.operationalStatus,
  };
}

interface ThreadPayload {
  vehicle: PartnerTruckTarget;
  latestBid: PartnerTruckBid | null;
  bids: PartnerTruckBid[];
  messages: PartnerTruckBidMessage[];
}

export function PartnerTruckBidModal({
  open,
  truck,
  load,
  requesterCompanyId,
  onClose,
  onUpdated,
}: {
  open: boolean;
  truck: PartnerTruckTarget | null;
  load?: Load | null;
  requesterCompanyId?: string;
  onClose: () => void;
  onUpdated?: (bid?: PartnerTruckBid) => void;
}) {
  const { user } = useAuth();
  const { pushToast } = useToast();

  const [loadingThread, setLoadingThread] = useState(false);
  const [thread, setThread] = useState<ThreadPayload | null>(null);

  const [amountRupees, setAmountRupees] = useState('');
  const [advancePercent, setAdvancePercent] = useState('15');
  const [freeLoadingHours, setFreeLoadingHours] = useState('24');
  const [detentionRupees, setDetentionRupees] = useState('2500');
  const [validityHours, setValidityHours] = useState('6');
  const [termsChecklist, setTermsChecklist] = useState<string[]>([
    'GPS Live Tracking Mandatory',
  ]);
  const [note, setNote] = useState('');
  const [chatText, setChatText] = useState('');

  const [submittingOffer, setSubmittingOffer] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [sendingChat, setSendingChat] = useState(false);

  const hydrateFromBid = useCallback(
    (latest: PartnerTruckBid | null, fallbackTruck: PartnerTruckTarget | null) => {
      const basePaise =
        latest?.amountPaise ??
        load?.budgetPaise ??
        fallbackTruck?.indicativeRatePaise ??
        4800000;
      setAmountRupees(String(Math.round(basePaise / 100)));
      setAdvancePercent(String(latest?.advancePercent ?? 15));
      setFreeLoadingHours(String(latest?.freeLoadingHours ?? 24));
      setDetentionRupees(
        String(Math.round((latest?.detentionRatePerDayPaise ?? 250000) / 100))
      );
      setValidityHours(String(latest?.validityHours ?? 6));
      setTermsChecklist(
        latest?.termsChecklist?.length
          ? [...latest.termsChecklist]
          : ['GPS Live Tracking Mandatory']
      );
      setNote('');
    },
    [load?.budgetPaise]
  );

  const fetchThread = useCallback(async () => {
    if (!open || !truck) return;
    setLoadingThread(true);
    try {
      const qs = new URLSearchParams({ vehicleId: truck.id });
      if (load?.id) qs.set('loadId', load.id);
      if (requesterCompanyId) qs.set('requesterCompanyId', requesterCompanyId);
      const data = await api<ThreadPayload>(`/partner-truck-bids/thread?${qs.toString()}`);
      setThread(data);
      hydrateFromBid(data.latestBid, truck);
    } catch {
      hydrateFromBid(null, truck);
    } finally {
      setLoadingThread(false);
    }
  }, [open, truck, load?.id, requesterCompanyId, hydrateFromBid]);

  useEffect(() => {
    if (!open || !truck) return;
    void fetchThread();
    const es = new EventSource('/api/events');
    const onLive = () => {
      void fetchThread();
    };
    es.addEventListener('truck-bid:new', onLive);
    es.addEventListener('truck-bid:accepted', onLive);
    es.addEventListener('truck-bid:message', onLive);
    return () => es.close();
  }, [open, truck, fetchThread]);

  const latestBid = thread?.latestBid ?? null;
  const isMyCompanyLastProposer = Boolean(
    latestBid && user?.companyId && latestBid.proposedByCompanyId === user.companyId
  );
  const canAcceptCurrent = Boolean(
    latestBid &&
      (latestBid.status === 'PENDING' || latestBid.status === 'COUNTERED') &&
      !isMyCompanyLastProposer
  );
  const isFinalized = latestBid?.status === 'ACCEPTED';

  const toggleTerm = (term: string) => {
    setTermsChecklist((prev) =>
      prev.includes(term) ? prev.filter((t) => t !== term) : [...prev, term]
    );
  };

  const handleSubmitOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!truck) return;
    const paise = Math.round(Number(amountRupees) * 100);
    if (!Number.isInteger(paise) || paise <= 0) {
      pushToast('Enter a valid INR rate.', 'error');
      return;
    }
    const advPct = Number(advancePercent);
    const freeHrs = Number(freeLoadingHours);
    const detPaise = Math.round(Number(detentionRupees) * 100);
    const valHrs = Number(validityHours);

    setSubmittingOffer(true);
    try {
      let resBid: PartnerTruckBid;
      if (latestBid && latestBid.status !== 'ACCEPTED' && latestBid.status !== 'REJECTED') {
        const res = await api<{ bid: PartnerTruckBid }>(
          `/partner-truck-bids/${latestBid.id}/counter`,
          {
            method: 'POST',
            body: JSON.stringify({
              amountPaise: paise,
              advancePercent: advPct,
              freeLoadingHours: freeHrs,
              detentionRatePerDayPaise: detPaise,
              validityHours: valHrs,
              termsChecklist,
              note: note.trim() || undefined,
            }),
          }
        );
        resBid = res.bid;
        pushToast(
          `Counteroffer ${formatINR(paise)} sent on ${truck.regNo}.`,
          'success'
        );
      } else {
        const res = await api<{ bid: PartnerTruckBid }>('/partner-truck-bids', {
          method: 'POST',
          body: JSON.stringify({
            vehicleId: truck.id,
            loadId: load?.id,
            originCity: load?.originCity || truck.availableCity,
            destCity: load?.destCity || truck.preferredDest,
            amountPaise: paise,
            advancePercent: advPct,
            freeLoadingHours: freeHrs,
            detentionRatePerDayPaise: detPaise,
            validityHours: valHrs,
            termsChecklist,
            note: note.trim() || undefined,
          }),
        });
        resBid = res.bid;
        pushToast(
          `2-way partner truck bid ${formatINR(paise)} sent to ${truck.ownerName}.`,
          'success'
        );
      }
      await fetchThread();
      onUpdated?.(resBid);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSubmittingOffer(false);
    }
  };

  const handleAccept = async () => {
    if (!latestBid) return;
    setAccepting(true);
    try {
      const res = await api<{ bid: PartnerTruckBid }>(
        `/partner-truck-bids/${latestBid.id}/accept`,
        { method: 'POST' }
      );
      pushToast(
        `Partner truck agreement confirmed for ${latestBid.vehicleRegNo} at ${formatINR(latestBid.amountPaise)}.`,
        'success'
      );
      await fetchThread();
      onUpdated?.(res.bid);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setAccepting(false);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!latestBid || !chatText.trim()) return;
    setSendingChat(true);
    try {
      await api(`/partner-truck-bids/${latestBid.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ text: chatText.trim() }),
      });
      setChatText('');
      await fetchThread();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSendingChat(false);
    }
  };

  const messages = thread?.messages ?? [];

  return (
    <BottomSheetModal
      open={open && Boolean(truck)}
      onClose={onClose}
      title="2-Way Partner Truck Bidding & Live Chat"
      subtitle={truck ? `${truck.regNo} · ${truck.ownerName}` : undefined}
      maxWidthClass="sm:max-w-2xl"
    >
      {truck && (
        <div className="space-y-4">
          {/* Truck + Optional Load Header */}
          <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-1.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-[#001633] inline-flex items-center gap-1.5">
                <Truck className="w-3.5 h-3.5 text-[#3e608b]" />
                <span className="font-mono">{truck.regNo}</span>
                <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
                <span>{truck.category}</span>
              </div>
              <span className="font-semibold text-[#218653]">
                Ready at Source ({truck.operationalStatus || 'AVAILABLE'})
              </span>
            </div>
            <div className="text-[#44474e] flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
              <span>{truck.capacityMt} MT</span>
              {truck.wheelsLabel && (
                <>
                  <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
                  <span>{truck.wheelsLabel}</span>
                </>
              )}
              <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
              <span>
                {load ? `${load.originCity} → ${load.destCity} (${load.code})` : `${truck.availableCity || 'Origin'} → ${truck.preferredDest || 'Any Corridor'}`}
              </span>
              {truck.indicativeRatePaise && (
                <>
                  <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
                  <span>Indicative: {formatINR(truck.indicativeRatePaise)}</span>
                </>
              )}
            </div>
          </div>

          {/* Active Offer Summary Banner */}
          {latestBid && (
            <div className="p-3.5 rounded-lg border border-[#c4c6cf] bg-white space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-semibold text-[#001633]">
                  Current Offer ·{' '}
                  <span className="tabular-nums font-bold">
                    {formatINR(latestBid.amountPaise)}
                  </span>{' '}
                  <span className="text-[#44474e] font-normal">
                    ({latestBid.advancePercent}% adv · {latestBid.freeLoadingHours}h free ·{' '}
                    {formatINR(latestBid.detentionRatePerDayPaise)}/day det)
                  </span>
                </div>
                <span
                  className={`font-semibold ${
                    latestBid.status === 'ACCEPTED'
                      ? 'text-[#218653]'
                      : latestBid.status === 'EXPIRED'
                      ? 'text-[#ba1a1a]'
                      : 'text-[#3e608b]'
                  }`}
                >
                  {latestBid.status === 'ACCEPTED'
                    ? 'Agreement Confirmed'
                    : isMyCompanyLastProposer
                    ? 'Awaiting Counterparty Reply'
                    : 'Action Needed: Counter or Accept'}
                </span>
              </div>

              {latestBid.termsChecklist && latestBid.termsChecklist.length > 0 && (
                <div className="text-[11px] text-[#44474e]">
                  Stand: {latestBid.termsChecklist.join(' · ')}
                </div>
              )}

              {canAcceptCurrent && (
                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    disabled={accepting}
                    onClick={() => void handleAccept()}
                    className="h-9 px-4 rounded-lg bg-[#218653] hover:bg-[#196b41] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>
                      {accepting
                        ? 'Confirming...'
                        : `Accept Offer (${formatINR(latestBid.amountPaise)})`}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 2-Way Live Chat & Timeline */}
          <div className="border border-[#e0e3e6] rounded-lg overflow-hidden">
            <div className="px-3.5 py-2.5 bg-[#f7f9fc] border-b border-[#e0e3e6] flex items-center justify-between text-xs font-semibold text-[#001633]">
              <span className="inline-flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-[#3e608b]" />
                <span>2-Way Live Negotiation Stream</span>
              </span>
              <span className="text-[11px] font-normal text-[#44474e] tabular-nums">
                {loadingThread ? 'Syncing...' : `${messages.length} message(s)`}
              </span>
            </div>

            <div className="max-h-52 overflow-y-auto divide-y divide-[#eef0f3] px-3.5 bg-white">
              {messages.length === 0 ? (
                <div className="py-5 text-center text-xs text-[#44474e]">
                  Send an initial rate &amp; commercial stand below to open 2-way negotiation with{' '}
                  <strong className="text-[#001633]">{truck.ownerName}</strong>.
                </div>
              ) : (
                messages.map((m) => {
                  const mine = m.senderCompanyId === user?.companyId;
                  return (
                    <div key={m.id} className="py-2.5 text-xs space-y-0.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#44474e]">
                        <span className={`font-semibold ${mine ? 'text-[#001633]' : 'text-[#3e608b]'}`}>
                          {m.senderName} {mine ? '(You)' : '(Partner)'}
                          {m.kind === 'OFFER_EVENT' ? ' · Rate & Terms Update' : ''}
                        </span>
                        <span className="tabular-nums">{formatDateTimeIN(m.createdAt)}</span>
                      </div>
                      <div className="text-[#191c1e] leading-snug">{m.text}</div>
                    </div>
                  );
                })
              )}
            </div>

            {latestBid && (
              <form
                onSubmit={handleSendChat}
                className="p-2.5 border-t border-[#e0e3e6] bg-[#f7f9fc] flex items-center gap-2"
              >
                <input
                  type="text"
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  placeholder="Message partner transporter about loading slot, route, or stand..."
                  className="flex-1 h-9 px-3 rounded border border-[#c4c6cf] bg-white text-xs text-[#191c1e]"
                />
                <button
                  type="submit"
                  disabled={sendingChat || !chatText.trim()}
                  className="h-9 px-3 rounded-lg bg-[#001633] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send</span>
                </button>
              </form>
            )}
          </div>

          {/* Offer / Counteroffer Editor */}
          {!isFinalized && (
            <form onSubmit={handleSubmitOffer} className="space-y-3.5 pt-1 border-t border-[#e0e3e6]">
              <div className="text-xs font-semibold text-[#001633]">
                {latestBid ? 'Send Counteroffer / Update Commercial Terms' : 'Propose Partner Truck Bid & Terms'}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1">
                    Rate Offer (INR)
                  </label>
                  <div className="flex">
                    <span className="inline-flex items-center px-3 h-10 rounded-l border border-r-0 border-[#c4c6cf] bg-[#f2f4f7] text-xs font-bold">
                      ₹
                    </span>
                    <input
                      type="number"
                      min={1000}
                      required
                      value={amountRupees}
                      onChange={(e) => setAmountRupees(e.target.value)}
                      className="flex-1 h-10 px-3 rounded-r border border-[#c4c6cf] text-sm font-semibold tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
                      Advance %
                    </label>
                    <div className="flex items-center gap-1">
                      {[10, 15, 25, 50].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => setAdvancePercent(String(pct))}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border cursor-pointer tabular-nums ${
                            Number(advancePercent) === pct
                              ? 'bg-[#001633] text-white border-[#001633]'
                              : 'bg-white text-[#44474e] border-[#c4c6cf]'
                          }`}
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    required
                    value={advancePercent}
                    onChange={(e) => setAdvancePercent(e.target.value)}
                    className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-sm font-semibold tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-semibold text-[#44474e]">
                      Free Loading/Unloading (hrs)
                    </label>
                    <div className="flex items-center gap-1">
                      {FREE_HOURS_PRESETS.map((hrs) => (
                        <button
                          key={hrs}
                          type="button"
                          onClick={() => setFreeLoadingHours(String(hrs))}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border cursor-pointer tabular-nums ${
                            Number(freeLoadingHours) === hrs
                              ? 'bg-[#001633] text-white border-[#001633]'
                              : 'bg-white text-[#44474e] border-[#c4c6cf]'
                          }`}
                        >
                          {hrs}h
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="number"
                    min={2}
                    max={168}
                    required
                    value={freeLoadingHours}
                    onChange={(e) => setFreeLoadingHours(e.target.value)}
                    className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] text-xs font-semibold tabular-nums"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-semibold text-[#44474e]">
                      Detention (₹/day)
                    </label>
                    <div className="flex items-center gap-1">
                      {DETENTION_RUPEES_PRESETS.map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setDetentionRupees(String(amt))}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border cursor-pointer tabular-nums ${
                            Number(detentionRupees) === amt
                              ? 'bg-[#001633] text-white border-[#001633]'
                              : 'bg-white text-[#44474e] border-[#c4c6cf]'
                          }`}
                        >
                          ₹{(amt / 1000).toFixed(1)}k
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={25000}
                    step={100}
                    required
                    value={detentionRupees}
                    onChange={(e) => setDetentionRupees(e.target.value)}
                    className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] text-xs font-semibold tabular-nums"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#44474e]">
                  <Clock className="w-3.5 h-3.5 text-[#3e608b]" />
                  <span>Quote Validity</span>
                </span>
                <div className="flex items-center gap-1">
                  {VALIDITY_PRESETS.map((hrs) => (
                    <button
                      key={hrs}
                      type="button"
                      onClick={() => setValidityHours(String(hrs))}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold border cursor-pointer tabular-nums ${
                        Number(validityHours) === hrs
                          ? 'bg-[#001633] text-white border-[#001633]'
                          : 'bg-white text-[#44474e] border-[#c4c6cf]'
                      }`}
                    >
                      {hrs}h
                    </button>
                  ))}
                </div>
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
                      className={`text-left px-2.5 py-2 rounded border text-xs flex items-center gap-2 cursor-pointer ${
                        active
                          ? 'bg-[#f4f8ff] border-[#001633] text-[#001633] font-semibold'
                          : 'bg-white border-[#e0e3e6] text-[#44474e]'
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

              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional note on reporting time, loading gate, or commercial stand..."
                className="w-full h-10 px-3 rounded border border-[#c4c6cf] text-xs"
              />

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-10 px-4 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#001633] cursor-pointer whitespace-nowrap"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={submittingOffer}
                  className="h-10 px-4 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <Gavel className="w-3.5 h-3.5" />
                  <span>
                    {submittingOffer
                      ? 'Sending...'
                      : latestBid
                      ? 'Send Counteroffer'
                      : 'Send Partner Truck Bid'}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </BottomSheetModal>
  );
}
