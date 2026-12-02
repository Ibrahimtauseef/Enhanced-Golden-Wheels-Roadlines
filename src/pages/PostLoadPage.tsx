import React, { useEffect, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Lightbulb,
  MapPin,
  Phone,
  Send,
  Sparkles,
  TrendingUp,
  Truck,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { CitySelect } from '../components/CitySelect';
import { RatingStars } from '../components/RatingStars';
import { useToast } from '../components/ToastContext';
import {
  getDefaultPassingMt,
  VehicleCategorySelect,
} from '../components/VehicleCategorySelect';
import { api } from '../lib/api';
import { Link, useRouter } from '../lib/router';
import { formatINR, type Load, type TruckDirectoryItem } from '../types';

interface CorridorSuggestion {
  label: string;
  originCity: string;
  originAddress: string;
  destCity: string;
  destAddress: string;
  distanceHint: string;
}

const CORRIDOR_SUGGESTIONS: CorridorSuggestion[] = [
  {
    label: 'Mumbai → Pune',
    originCity: 'Mumbai',
    originAddress: 'Taloja MIDC Phase II, Plot G-14',
    destCity: 'Pune',
    destAddress: 'Chakan Industrial Area Phase III, Gate 4',
    distanceHint: '152 km · Steel & Auto',
  },
  {
    label: 'Ahmedabad → Delhi',
    originCity: 'Ahmedabad',
    originAddress: 'Sanand GIDC Gate 2, Plot 88',
    destCity: 'Delhi',
    destAddress: 'Okhla Industrial Phase II, Block C',
    distanceHint: '940 km · Polymer & FMCG',
  },
  {
    label: 'Chennai → Bengaluru',
    originCity: 'Chennai',
    originAddress: 'Sriperumbudur SIPCOT Park, Bay 7',
    destCity: 'Bengaluru',
    destAddress: 'Peenya Industrial Area Phase II',
    distanceHint: '345 km · Auto Forgings',
  },
  {
    label: 'Pune → Bengaluru',
    originCity: 'Pune',
    originAddress: 'Ranjangaon MIDC, Sector B',
    destCity: 'Bengaluru',
    destAddress: 'Bommasandra Industrial Area',
    distanceHint: '840 km · Machinery',
  },
  {
    label: 'Surat → Hyderabad',
    originCity: 'Surat',
    originAddress: 'Hazira Industrial Belt, Unit 9',
    destCity: 'Hyderabad',
    destAddress: 'Jeedimetla Industrial Estate',
    distanceHint: '990 km · Textile & Yarn',
  },
];

interface CargoSuggestion {
  label: string;
  material: string;
  hsn: string;
  weightMt: number;
  vehicleType: string;
  handlingNotes: string;
}

const CARGO_SUGGESTIONS: CargoSuggestion[] = [
  {
    label: 'Steel Coils · HSN 7208',
    material: 'Hot Rolled Steel Coils',
    hsn: '7208',
    weightMt: 22,
    vehicleType: '12-Wheeler Open / Dala Body (25 Ton Passing)',
    handlingNotes: 'Requires 4 wooden cradles, heavy-duty tarpaulin cover, and lashing chains.',
  },
  {
    label: 'Polymer Granules · HSN 3901',
    material: 'Industrial Polymer Granules',
    hsn: '3901',
    weightMt: 18,
    vehicleType: '32ft MXL Multi-Axle Closed Container (18 Ton Passing)',
    handlingNotes: 'Moisture sensitive. Watertight container seal & dry floor mandatory.',
  },
  {
    label: 'Auto Forgings · HSN 8708',
    material: 'Precision Auto Forgings',
    hsn: '8708',
    weightMt: 14,
    vehicleType: '22ft Closed Container (16 Ton Passing)',
    handlingNotes: 'Palletized crates. Forklift loading at origin bay; strap pallets.',
  },
  {
    label: 'OPC Cement Bags · HSN 2523',
    material: 'OPC 53 Grade Cement Bags',
    hsn: '2523',
    weightMt: 25,
    vehicleType: '12-Wheeler Open / Dala Body (25 Ton Passing)',
    handlingNotes: 'Double waterproof tarpaulin sheet mandatory during transit.',
  },
  {
    label: 'Heavy Machinery · HSN 8479',
    material: 'CNC & Industrial Machinery Skids',
    hsn: '8479',
    weightMt: 28,
    vehicleType: '32ft Flatbed Trailer (28 Ton Passing)',
    handlingNotes: 'Crane loading at factory yard; heavy chain tensioners required.',
  },
];

function recommendVehicleForWeight(weightMt: number): string {
  if (weightMt <= 9) return '6-Wheeler Open / Dala Body (9 Ton Passing)';
  if (weightMt <= 12) return '6-Wheeler Taurus Open / Dala Body (12 Ton Passing)';
  if (weightMt <= 16) return '22ft Closed Container (16 Ton Passing)';
  if (weightMt <= 19) return '10-Wheeler Open / Dala Body (19 Ton Passing)';
  if (weightMt <= 25) return '12-Wheeler Open / Dala Body (25 Ton Passing)';
  if (weightMt <= 30) return '14-Wheeler Open / Dala Body (30 Ton Passing)';
  if (weightMt <= 35) return '16-Wheeler Open / Dala Body (35 Ton Passing)';
  return '40ft Flatbed Trailer (40 Ton Passing)';
}

interface MarketRateSuggestion {
  distanceKm: number;
  lowPaise: number;
  midPaise: number;
  highPaise: number;
  perMtMidPaise: number;
  perKmMidPaise: number;
  vehicleMultiplierLabel?: string;
}

export function PostLoadPage() {
  const { navigate } = useRouter();
  const { pushToast } = useToast();

  const [initialParams] = useState(() => new URLSearchParams(window.location.search));
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [originCity, setOriginCity] = useState(() => {
    const q = initialParams.get('origin')?.trim();
    return q || 'Mumbai';
  });
  const [originAddress, setOriginAddress] = useState('Taloja MIDC Phase II, Plot G-14');
  const [factoryName, setFactoryName] = useState('');
  const [destCity, setDestCity] = useState(() => {
    const q = initialParams.get('dest')?.trim();
    return q || 'Pune';
  });
  const [destAddress, setDestAddress] = useState('Chakan Industrial Area Phase III');
  const [consigneeName, setConsigneeName] = useState('');
  const [consigneePhone, setConsigneePhone] = useState('');
  const [loadingDate, setLoadingDate] = useState(() => {
    const d = new Date(Date.now() + 86400000);
    return d.toISOString().slice(0, 16);
  });

  const [material, setMaterial] = useState(() => {
    const m = initialParams.get('material')?.trim();
    return m || 'Hot Rolled Steel Coils';
  });
  const [hsn, setHsn] = useState('7208');
  const [weightMtInput, setWeightMtInput] = useState(() => {
    const w = Number(initialParams.get('weightMt'));
    return Number.isFinite(w) && w >= 1 && w <= 100 ? String(w) : '20';
  });
  const [vehicleType, setVehicleType] = useState(() => {
    const vt = initialParams.get('vehicleType')?.trim();
    return vt || '12-Wheeler Open / Dala Body (25 Ton Passing)';
  });
  const [handlingNotes, setHandlingNotes] = useState('Tarpaulin cover and wooden cradles required.');
  const [ewayBillNumber, setEwayBillNumber] = useState('');
  const [ewayBillValidUntil, setEwayBillValidUntil] = useState('');

  const [budgetRupeesInput, setBudgetRupeesInput] = useState(() => {
    const b = Number(initialParams.get('budgetRupees'));
    return Number.isFinite(b) && b >= 500 ? String(Math.round(b)) : '52000';
  });
  const [submitting, setSubmitting] = useState(false);

  const [publishedLoad, setPublishedLoad] = useState<Load | null>(null);
  const [matchedTrucks, setMatchedTrucks] = useState<TruckDirectoryItem[]>([]);
  const [fallbackUsed, setFallbackUsed] = useState(false);
  const [quotedIds, setQuotedIds] = useState<string[]>([]);
  const [quotingId, setQuotingId] = useState<string | null>(null);
  const [rateSuggestion, setRateSuggestion] = useState<MarketRateSuggestion | null>(null);
  const [loadingRateSuggestion, setLoadingRateSuggestion] = useState(false);

  const parsedWeightMt = Number(weightMtInput);
  const weightMt = Number.isFinite(parsedWeightMt) && parsedWeightMt > 0 ? parsedWeightMt : 0;
  const parsedBudgetRupees = Number(budgetRupeesInput);
  const budgetRupees =
    Number.isFinite(parsedBudgetRupees) && parsedBudgetRupees > 0 ? parsedBudgetRupees : 0;
  const budgetPaise = Math.max(1000, Math.round(budgetRupees * 100));

  const selectedVehiclePassingMt = getDefaultPassingMt(vehicleType);
  const recommendedVehicle = recommendVehicleForWeight(weightMt || 20);
  const weightExceedsVehicle =
    selectedVehiclePassingMt !== null && weightMt > selectedVehiclePassingMt;

  useEffect(() => {
    if (!originCity.trim() || !destCity.trim() || weightMt < 1) return;
    let cancelled = false;
    setLoadingRateSuggestion(true);
    const qs = new URLSearchParams({
      origin: originCity.trim(),
      dest: destCity.trim(),
      weightMt: String(weightMt),
      vehicleType,
    });
    api<MarketRateSuggestion>(`/market-rate?${qs.toString()}`)
      .then((res) => {
        if (!cancelled) setRateSuggestion(res);
      })
      .catch(() => {
        if (!cancelled) setRateSuggestion(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingRateSuggestion(false);
      });
    return () => {
      cancelled = true;
    };
  }, [originCity, destCity, weightMt, vehicleType]);

  const submitLoad = async (publishNow: boolean) => {
    if (!Number.isFinite(parsedWeightMt) || parsedWeightMt < 1 || parsedWeightMt > 100) {
      pushToast('Enter a valid payload weight between 1 and 100 MT.', 'error');
      return;
    }
    if (!Number.isFinite(parsedBudgetRupees) || parsedBudgetRupees < 500) {
      pushToast('Enter a valid target freight budget (minimum ₹500).', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const created = await api<Load>('/loads', {
        method: 'POST',
        body: JSON.stringify({
          originCity,
          originAddress,
          factoryName: factoryName.trim() || undefined,
          destCity,
          destAddress,
          consigneeName: consigneeName.trim() || undefined,
          consigneePhone: consigneePhone.trim() || undefined,
          loadingAt: new Date(loadingDate).toISOString(),
          material,
          hsn,
          weightMt,
          vehicleType,
          handlingNotes,
          budgetPaise,
          publishNow,
          ewayBillNumber: ewayBillNumber.trim() || undefined,
          ewayBillValidUntil: ewayBillValidUntil || undefined,
        }),
      });
      pushToast(
        publishNow
          ? `Load ${created.code} published to Live Spot Board.`
          : `Load ${created.code} saved as draft.`,
        'success'
      );
      if (!publishNow) {
        navigate('/consignor/dashboard');
        return;
      }

      setPublishedLoad(created);
      try {
        const nearRes = await api<{ trucks: TruckDirectoryItem[]; fallbackUsed: boolean }>(
          `/trucks/nearby?originCity=${encodeURIComponent(created.originCity)}&destCity=${encodeURIComponent(
            created.destCity
          )}&vehicleType=${encodeURIComponent(created.vehicleType)}&radiusKm=10`
        );
        setMatchedTrucks(nearRes.trucks);
        setFallbackUsed(nearRes.fallbackUsed);
      } catch {
        setMatchedTrucks([]);
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const sendDirectQuote = async (truck: TruckDirectoryItem) => {
    if (!publishedLoad) return;
    setQuotingId(truck.id);
    try {
      await api(`/loads/${publishedLoad.id}/quote-truck`, {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: truck.id,
          amountPaise: publishedLoad.budgetPaise,
          note: `Post-load 10 km GPS match quotation (${truck.distanceFromSourceKm?.toFixed(1) ?? '≤10'} km from ${publishedLoad.originCity})`,
        }),
      });
      setQuotedIds((prev) => [...prev, truck.id]);
      pushToast(
        `Bid quotation sent to ${truck.ownerContactName || truck.ownerName} (${truck.regNo}).`,
        'success'
      );
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setQuotingId(null);
    }
  };

  if (publishedLoad) {
    return (
      <DashboardShell
        title={`${publishedLoad.code} Published · 10 km GPS Truck Match`}
        subtitle={`${publishedLoad.originCity} → ${publishedLoad.destCity} · ${publishedLoad.material} (${publishedLoad.weightMt} MT)`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              to={`/loads/${publishedLoad.id}/negotiate`}
              className="px-4 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold"
            >
              Open Load Negotiation
            </Link>
            <Link
              to="/consignor/dashboard"
              className="px-4 py-2 rounded-lg border border-[#c4c6cf] bg-white text-[#001633] text-xs font-semibold"
            >
              Go to Dashboard
            </Link>
          </div>
        }
      >
        <div className="bg-white border border-[#e0e3e6] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#e0e3e6] bg-[#e6f4ec] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[#218653]">
              <MapPin className="w-4 h-4" />
              <span>
                {fallbackUsed
                  ? `Load Published! Closest Registered Corridor Trucks Near ${publishedLoad.originCity}`
                  : `Load Published! Found ${matchedTrucks.length} Registered Truck(s) Within 10 km GPS of ${publishedLoad.originCity}`}
              </span>
            </div>
            <span className="text-xs font-mono font-bold text-[#001633]">
              Target Budget: {formatINR(publishedLoad.budgetPaise)}
            </span>
          </div>

          {matchedTrucks.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#44474e]">
              No registered trucks currently active in this radius. Your load is live on the Spot Load Board for incoming bids.
            </div>
          ) : (
            <div className="divide-y divide-[#e0e3e6]">
              {matchedTrucks.map((trk) => {
                const alreadyQuoted = quotedIds.includes(trk.id);
                return (
                  <div
                    key={trk.id}
                    className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#f7f9fc]"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <Truck className="w-4 h-4 text-[#001633]" />
                        <span className="font-mono text-sm font-bold text-[#001633]">
                          {trk.regNo}
                        </span>
                        {typeof trk.distanceFromSourceKm === 'number' && (
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              trk.within10Km
                                ? 'bg-[#e6f4ec] text-[#218653] border border-[#a7dec0]'
                                : 'bg-[#f2f4f7] text-[#44474e] border border-[#c4c6cf]'
                            }`}
                          >
                            {trk.distanceFromSourceKm.toFixed(1)} km away
                          </span>
                        )}
                        <RatingStars
                          rating={trk.ownerRating}
                          reviewCount={trk.ownerReviewCount}
                          size="xs"
                        />
                      </div>

                      <div className="text-xs text-[#191c1e] font-medium">
                        {trk.category} · {trk.capacityMt} MT · GPS: {trk.currentLocationLabel || trk.availableCity}
                      </div>

                      <div className="text-xs text-[#44474e] flex flex-wrap gap-4">
                        <span className="inline-flex items-center gap-1">
                          <Phone className="w-3.5 h-3.5 text-[#3e608b]" />
                          Owner: <strong>{trk.ownerContactName || trk.ownerName}</strong> ({trk.ownerPhone})
                        </span>
                        {trk.driverName && (
                          <span>
                            Driver: <strong>{trk.driverName}</strong> ({trk.driverPhone || '—'})
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={alreadyQuoted || quotingId === trk.id}
                        onClick={() => void sendDirectQuote(trk)}
                        className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-semibold cursor-pointer ${
                          alreadyQuoted
                            ? 'bg-[#e6f4ec] text-[#218653] border border-[#a7dec0]'
                            : 'bg-[#001633] hover:bg-[#102b4e] text-white'
                        }`}
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>
                          {alreadyQuoted
                            ? 'Quotation Sent'
                            : quotingId === trk.id
                            ? 'Sending...'
                            : `Send Bid Quotation (${formatINR(publishedLoad.budgetPaise)})`}
                        </span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell
      title="Post a Load as Consignor (Factory)"
      subtitle="Specify route, cargo compliance, and target freight budget in 3 steps with live corridor suggestions."
    >
      {/* 3-Step Horizontal Stepper */}
      <div className="bg-white border border-[#e0e3e6] rounded-lg p-4 mb-6">
        <div className="grid grid-cols-3 gap-2 sm:gap-4">
          {[
            { id: 1, title: '1. Route & Schedule' },
            { id: 2, title: '2. Cargo & Vehicle' },
            { id: 3, title: '3. Budget & Review' },
          ].map((item) => {
            const done = step > item.id;
            const current = step === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setStep(item.id as 1 | 2 | 3)}
                className={`flex items-center gap-2.5 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                  current
                    ? 'border-[#001633] bg-[#d5e3ff]/40 text-[#001633]'
                    : done
                    ? 'border-[#a7dec0] bg-[#e6f4ec]/60 text-[#218653]'
                    : 'border-[#e0e3e6] bg-[#f7f9fc] text-[#74777f]'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                    done
                      ? 'bg-[#218653] text-white'
                      : current
                      ? 'bg-[#001633] text-white'
                      : 'bg-[#e0e3e6] text-[#44474e]'
                  }`}
                >
                  {done ? <Check className="w-3.5 h-3.5" /> : item.id}
                </span>
                <span className="text-xs sm:text-sm font-semibold truncate">{item.title}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Form Area */}
        <div className="lg:col-span-8 bg-white border border-[#e0e3e6] rounded-lg p-6">
          {step === 1 && (
            <div className="space-y-5">
              <h2 className="font-display text-lg font-bold text-[#001633]">
                Step 1: Route & Loading Schedule
              </h2>

              {/* Popular Factory Corridor Suggestions */}
              <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                  <Sparkles className="w-3.5 h-3.5 text-[#da7912]" />
                  <span>Suggested Industrial Corridors (Quick Fill)</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {CORRIDOR_SUGGESTIONS.map((c) => {
                    const active = originCity === c.originCity && destCity === c.destCity;
                    return (
                      <button
                        key={c.label}
                        type="button"
                        onClick={() => {
                          setOriginCity(c.originCity);
                          setOriginAddress(c.originAddress);
                          setDestCity(c.destCity);
                          setDestAddress(c.destAddress);
                          pushToast(`Applied corridor ${c.label} (${c.distanceHint})`, 'info');
                        }}
                        className={`px-2.5 py-1.5 rounded-md border text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#001633] text-white border-[#001633]'
                            : 'bg-white hover:border-[#001633] text-[#191c1e] border-[#c4c6cf]'
                        }`}
                      >
                        <div className="text-xs font-semibold leading-tight">{c.label}</div>
                        <div
                          className={`text-[10px] ${
                            active ? 'text-[#afc7f3]' : 'text-[#74777f]'
                          }`}
                        >
                          {c.distanceHint}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <CitySelect
                    id="post-origin-city"
                    label="Origin City"
                    value={originCity}
                    onChange={setOriginCity}
                    allowCustom
                    customPlaceholder="Enter origin city or MIDC hub (e.g. Dahej, Tarapur)"
                  />
                  <CitySelect
                    id="post-dest-city"
                    label="Destination City"
                    value={destCity}
                    onChange={setDestCity}
                    allowCustom
                    customPlaceholder="Enter destination city or industrial hub"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      const prevOrigin = originCity;
                      setOriginCity(destCity);
                      setDestCity(prevOrigin);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3e608b] hover:text-[#001633] cursor-pointer py-1"
                  >
                    <ArrowUpDown className="w-3.5 h-3.5" />
                    <span>Swap Origin & Destination</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                    Factory / Loading Gate Name (Optional)
                  </label>
                  <input
                    type="text"
                    value={factoryName}
                    onChange={(e) => setFactoryName(e.target.value)}
                    placeholder="e.g. Taloja Plant Gate 2"
                    className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                    Origin Pickup Gate / Industrial Area
                  </label>
                  <input
                    type="text"
                    value={originAddress}
                    onChange={(e) => setOriginAddress(e.target.value)}
                    className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                  Destination Unloading Address
                </label>
                <input
                  type="text"
                  value={destAddress}
                  onChange={(e) => setDestAddress(e.target.value)}
                  className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                    Consignee / Receiver Name (Optional)
                  </label>
                  <input
                    type="text"
                    value={consigneeName}
                    onChange={(e) => setConsigneeName(e.target.value)}
                    placeholder="e.g. Chakan Assembly Plant Stores"
                    className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                    Consignee Mobile / WhatsApp (Optional)
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    value={consigneePhone}
                    onChange={(e) => setConsigneePhone(e.target.value)}
                    placeholder="10-digit receiver mobile"
                    className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                  Scheduled Loading Date & Time
                </label>
                <input
                  type="datetime-local"
                  value={loadingDate}
                  onChange={(e) => setLoadingDate(e.target.value)}
                  className="w-full sm:w-72 h-11 px-3 rounded border border-[#c4c6cf] text-sm"
                />
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    if (!originCity.trim() || !destCity.trim()) {
                      pushToast('Please select or enter both Origin City and Destination City.', 'error');
                      return;
                    }
                    setStep(2);
                  }}
                  className="inline-flex items-center gap-2 px-5 h-11 rounded-lg bg-[#001633] text-white text-sm font-semibold cursor-pointer"
                >
                  <span>Next: Cargo & Vehicle</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <h2 className="font-display text-lg font-bold text-[#001633]">
                Step 2: Cargo & Vehicle Requirements
              </h2>

              {/* Cargo, HSN & Vehicle Preset Suggestions */}
              <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                  <Lightbulb className="w-3.5 h-3.5 text-[#da7912]" />
                  <span>Suggested Cargo & HSN Presets</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {CARGO_SUGGESTIONS.map((preset) => {
                    const active = material === preset.material && hsn === preset.hsn;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setMaterial(preset.material);
                          setHsn(preset.hsn);
                          setWeightMtInput(String(preset.weightMt));
                          setVehicleType(preset.vehicleType);
                          setHandlingNotes(preset.handlingNotes);
                          pushToast(
                            `Loaded ${preset.material} (${preset.weightMt} MT · ${preset.vehicleType})`,
                            'info'
                          );
                        }}
                        className={`px-2.5 py-1.5 rounded-md border text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#001633] text-white border-[#001633]'
                            : 'bg-white hover:border-[#001633] text-[#191c1e] border-[#c4c6cf]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                    Cargo Material Description
                  </label>
                  <input
                    type="text"
                    value={material}
                    onChange={(e) => setMaterial(e.target.value)}
                    className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                    HSN Code
                  </label>
                  <input
                    type="text"
                    value={hsn}
                    onChange={(e) => setHsn(e.target.value)}
                    className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                    Payload Weight (MT)
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    min={1}
                    max={100}
                    step="any"
                    placeholder="e.g. 15 or 35"
                    value={weightMtInput}
                    onChange={(e) => setWeightMtInput(e.target.value)}
                    className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm tabular-nums"
                  />
                </div>
                <div>
                  <VehicleCategorySelect
                    id="post-vehicle-type"
                    label="Required Vehicle Type"
                    value={vehicleType}
                    onChange={(nextVt) => {
                      setVehicleType(nextVt);
                      const defMt = getDefaultPassingMt(nextVt);
                      if (defMt !== null && !initialParams.get('weightMt')) {
                        setWeightMtInput(String(defMt));
                      }
                    }}
                    allowCustom
                  />
                </div>
              </div>

              {weightExceedsVehicle && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                  <div>
                    <strong>Capacity Suggestion:</strong> Payload ({weightMt} MT) exceeds{' '}
                    <span className="font-semibold">{vehicleType}</span> passing limit (
                    {selectedVehiclePassingMt} MT). Recommended:{' '}
                    <span className="font-semibold">{recommendedVehicle}</span>.
                  </div>
                  <button
                    type="button"
                    onClick={() => setVehicleType(recommendedVehicle)}
                    className="px-3 py-1.5 rounded bg-[#001633] text-white font-semibold cursor-pointer shrink-0"
                  >
                    Apply Suggested Vehicle
                  </button>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                  Special Handling / Loading Instructions
                </label>
                <textarea
                  rows={3}
                  value={handlingNotes}
                  onChange={(e) => setHandlingNotes(e.target.value)}
                  className="w-full p-3 rounded border border-[#c4c6cf] text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#e0e3e6]">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                    GST E-Way Bill Number (Optional)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={20}
                    placeholder="12-digit EBN (e.g. 341008472915)"
                    value={ewayBillNumber}
                    onChange={(e) => setEwayBillNumber(e.target.value)}
                    className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                    E-Way Bill Valid Until (Optional)
                  </label>
                  <input
                    type="date"
                    value={ewayBillValidUntil}
                    onChange={(e) => setEwayBillValidUntil(e.target.value)}
                    className="w-full h-11 px-3 rounded border border-[#c4c6cf] text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-1.5 px-4 h-11 rounded-lg border border-[#c4c6cf] text-sm font-semibold text-[#191c1e] cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!Number.isFinite(parsedWeightMt) || parsedWeightMt < 1 || parsedWeightMt > 100) {
                      pushToast('Enter a valid payload weight between 1 and 100 MT.', 'error');
                      return;
                    }
                    setStep(3);
                  }}
                  className="inline-flex items-center gap-2 px-5 h-11 rounded-lg bg-[#001633] text-white text-sm font-semibold cursor-pointer"
                >
                  <span>Next: Budget & Review</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <h2 className="font-display text-lg font-bold text-[#001633]">
                Step 3: Target Freight Budget & Publish
              </h2>

              {/* Live Corridor Market Rate Suggestions */}
              <div className="p-4 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                    <TrendingUp className="w-3.5 h-3.5 text-[#da7912]" />
                    <span>
                      Live Corridor Rate Suggestions ({originCity} → {destCity})
                    </span>
                  </div>
                  {rateSuggestion && (
                    <span className="text-[11px] font-mono text-[#44474e] tabular-nums">
                      {rateSuggestion.distanceKm} km · {formatINR(rateSuggestion.perMtMidPaise)}/MT
                    </span>
                  )}
                </div>

                {loadingRateSuggestion ? (
                  <div className="text-xs text-[#44474e]">Calculating corridor benchmark...</div>
                ) : rateSuggestion ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {[
                      {
                        key: 'low',
                        title: 'Competitive Low',
                        subtitle: 'Flexible pickup window',
                        paise: rateSuggestion.lowPaise,
                        recommended: false,
                      },
                      {
                        key: 'mid',
                        title: 'Recommended Mid',
                        subtitle: 'Best acceptance rate',
                        paise: rateSuggestion.midPaise,
                        recommended: true,
                      },
                      {
                        key: 'high',
                        title: 'Priority Fast-Match',
                        subtitle: 'Urgent placement SLA',
                        paise: rateSuggestion.highPaise,
                        recommended: false,
                      },
                    ].map((tier) => {
                      const tierRupees = String(Math.round(tier.paise / 100));
                      const isSelected = budgetRupeesInput === tierRupees;
                      return (
                        <button
                          key={tier.key}
                          type="button"
                          onClick={() => setBudgetRupeesInput(tierRupees)}
                          className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-[#001633] text-white border-[#001633]'
                              : tier.recommended
                              ? 'bg-white border-[#da7912] hover:bg-[#fff8f0]'
                              : 'bg-white border-[#c4c6cf] hover:border-[#001633]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={`text-[10px] font-bold uppercase tracking-[0.06em] ${
                                isSelected
                                  ? 'text-[#ffb77d]'
                                  : tier.recommended
                                  ? 'text-[#da7912]'
                                  : 'text-[#44474e]'
                              }`}
                            >
                              {tier.title}
                            </span>
                            {tier.recommended && !isSelected && (
                              <span className="px-1.5 py-0.5 rounded bg-[#fff2e2] text-[#da7912] text-[9px] font-bold uppercase">
                                Best
                              </span>
                            )}
                          </div>
                          <div
                            className={`font-display text-base font-bold tabular-nums mt-1 ${
                              isSelected ? 'text-white' : 'text-[#001633]'
                            }`}
                          >
                            {formatINR(tier.paise)}
                          </div>
                          <div
                            className={`text-[10px] mt-0.5 ${
                              isSelected ? 'text-[#afc7f3]' : 'text-[#74777f]'
                            }`}
                          >
                            {tier.subtitle}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-xs text-[#74777f]">
                    Enter custom freight budget below (corridor index unavailable for custom hub).
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e] mb-1.5">
                  Target Trip Budget (INR)
                </label>
                <div className="flex max-w-sm">
                  <span className="inline-flex items-center px-3.5 h-11 rounded-l border border-r-0 border-[#c4c6cf] bg-[#f2f4f7] text-sm font-bold text-[#001633]">
                    ₹
                  </span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={500}
                    step={500}
                    placeholder="e.g. 52000"
                    value={budgetRupeesInput}
                    onChange={(e) => setBudgetRupeesInput(e.target.value)}
                    className="flex-1 h-11 px-3 rounded-r border border-[#c4c6cf] text-sm font-semibold tabular-nums"
                  />
                </div>
                <p className="mt-1.5 text-xs text-[#44474e] tabular-nums">
                  Default 15% advance estimate: {formatINR(Math.round(budgetPaise * 0.15))} ·
                  Balance on POD: {formatINR(budgetPaise - Math.round(budgetPaise * 0.15))} (exact
                  escrow % is decided during bidding)
                </p>
              </div>

              <div className="p-4 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2 text-sm">
                <div className="font-semibold text-[#001633]">Confirm Load Specification</div>
                <div className="text-[#44474e]">
                  {originCity} ({originAddress}) → {destCity} ({destAddress})
                </div>
                <div className="text-[#44474e]">
                  {material} (HSN {hsn}) · {weightMt} MT · {vehicleType}
                </div>
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex items-center gap-1.5 px-4 h-11 rounded-lg border border-[#c4c6cf] text-sm font-semibold text-[#191c1e] cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Back</span>
                </button>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void submitLoad(false)}
                    className="px-4 h-11 rounded-lg border border-[#001633] text-[#001633] text-sm font-semibold hover:bg-[#f2f4f7] cursor-pointer disabled:opacity-60"
                  >
                    Save Draft
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void submitLoad(true)}
                    className="px-5 h-11 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? 'Publishing...' : 'Publish Load'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Persistent Live Summary Panel */}
        <aside className="lg:col-span-4 bg-white border border-[#e0e3e6] rounded-lg p-5 space-y-4">
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#44474e]">
            Live Load Summary
          </div>
          <div className="pb-3 border-b border-[#e0e3e6]">
            <div className="font-display text-lg font-bold text-[#001633]">
              {originCity} → {destCity}
            </div>
            <div className="text-xs text-[#44474e] mt-0.5">{originAddress}</div>
          </div>

          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-[#44474e]">Material</dt>
              <dd className="font-medium text-[#191c1e] text-right">{material}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#44474e]">HSN / Weight</dt>
              <dd className="font-medium tabular-nums text-[#191c1e]">
                {hsn} · {weightMt} MT
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#44474e]">Vehicle</dt>
              <dd className="font-medium text-[#191c1e] text-right">{vehicleType}</dd>
            </div>
            {ewayBillNumber.trim() && (
              <div className="flex justify-between">
                <dt className="text-[#44474e]">E-Way Bill</dt>
                <dd className="font-mono font-semibold text-[#001633] tabular-nums text-right">
                  {ewayBillNumber.trim()}
                </dd>
              </div>
            )}
            <div className="flex justify-between pt-2 border-t border-[#e0e3e6]">
              <dt className="text-[#44474e]">Target Budget</dt>
              <dd className="font-display font-bold text-[#001633] tabular-nums">
                {formatINR(budgetPaise)}
              </dd>
            </div>
          </dl>
        </aside>
      </div>
    </DashboardShell>
  );
}
