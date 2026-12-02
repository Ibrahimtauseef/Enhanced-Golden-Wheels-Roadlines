import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CreditCard,
  Crosshair,
  ExternalLink,
  FileCheck2,
  FileText,
  MapPin,
  Package,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Upload,
  Video,
  Wrench,
  X,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { DocumentScanOverlay, type ScannedDocumentResult } from '../components/DocumentScanOverlay';
import { RepairWhatsAppHub } from '../components/RepairWhatsAppHub';
import { ShopKycMediaModal } from '../components/ShopKycMediaModal';
import { WorkshopLocationMap, type PassingFleetTruck } from '../components/WorkshopLocationMap';
import { useToast } from '../components/ToastContext';
import { api, getAuthToken } from '../lib/api';
import {
  formatDateIN,
  formatDateTimeIN,
  formatINR,
  type ComponentCatalogItem,
  type DocumentRecord,
  type ProviderPartPrice,
  type ProviderSubscription,
  type RepairEstimateType,
  type RepairRequest,
  type ServiceProviderCategory,
  type ServiceProviderProfile,
  type SubscriptionPlanCode,
} from '../types';

type ProviderTab = 'JOBS' | 'PRICING' | 'SUBSCRIPTION' | 'PROFILE';

interface PlanOption {
  code: SubscriptionPlanCode;
  label: string;
  amountPaise: number;
  durationDays: number;
  features: string[];
}

interface DraftLineItem {
  catalogItemId?: string;
  sku?: string;
  partName: string;
  itemType: 'PART' | 'LABOUR' | 'TOWING' | 'CALLOUT';
  qty: number;
  unitPriceRupees: number;
  labourRupees: number;
  gstPercent: number;
  warrantyDays: number;
}

export function ServiceProviderDashboard() {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<ProviderTab>('JOBS');
  const [loading, setLoading] = useState(true);

  const [provider, setProvider] = useState<ServiceProviderProfile | null>(null);
  const [subscriptions, setSubscriptions] = useState<ProviderSubscription[]>([]);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [pricing, setPricing] = useState<ProviderPartPrice[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [catalog, setCatalog] = useState<ComponentCatalogItem[]>([]);
  const [repairs, setRepairs] = useState<RepairRequest[]>([]);
  const [passingTrucks, setPassingTrucks] = useState<PassingFleetTruck[]>([]);
  const [selectedRepairId, setSelectedRepairId] = useState('');

  // Profile edit
  const [bizName, setBizName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [corridorsText, setCorridorsText] = useState('');
  const [gstin, setGstin] = useState('');
  const [is24x7, setIs24x7] = useState(true);
  const [categories, setCategories] = useState<ServiceProviderCategory[]>(['GARAGE']);
  const [profileLat, setProfileLat] = useState('19.2760');
  const [profileLng, setProfileLng] = useState('73.0450');
  const [serviceRadiusKm, setServiceRadiusKm] = useState('80');

  // KYC Upload Overlay & Geo-Tagged Shop Photo/Video Modal
  const [scanOpen, setScanOpen] = useState(false);
  const [kycDocType, setKycDocType] = useState<'WORKSHOP_LICENSE' | 'GST' | 'PAN'>('WORKSHOP_LICENSE');
  const [scanTarget, setScanTarget] = useState<'WORKSHOP_LICENSE' | 'GST' | 'PAN' | 'REPAIR_PROGRESS_PHOTO'>('WORKSHOP_LICENSE');
  const [shopMediaOpen, setShopMediaOpen] = useState(false);
  const [shopMediaMode, setShopMediaMode] = useState<'PHOTO' | 'VIDEO'>('PHOTO');
  const [mapsApiConnected, setMapsApiConnected] = useState(false);
  const [resolvingLocation, setResolvingLocation] = useState(false);

  // Inspection & Estimate form
  const [inspFindings, setInspFindings] = useState('');
  const [inspSeverity, setInspSeverity] = useState<'MINOR' | 'MODERATE' | 'CRITICAL'>('MODERATE');
  const [inspHours, setInspHours] = useState('4');
  const [inspOdo, setInspOdo] = useState('');
  const [inspPhotos, setInspPhotos] = useState<string[]>([]);

  const [estType, setEstType] = useState<RepairEstimateType>('INITIAL');
  const [estTitle, setEstTitle] = useState('');
  const [estReason, setEstReason] = useState('');
  const [estLines, setEstLines] = useState<DraftLineItem[]>([
    {
      partName: 'Air Brake Chamber Kit',
      itemType: 'PART',
      qty: 1,
      unitPriceRupees: 3200,
      labourRupees: 850,
      gstPercent: 18,
      warrantyDays: 180,
    },
  ]);

  const [progressStage, setProgressStage] = useState<'IN_REPAIR' | 'READY'>('IN_REPAIR');
  const [progressNote, setProgressNote] = useState('');
  const [progressPhotos, setProgressPhotos] = useState<string[]>([]);
  const [invoiceHtml, setInvoiceHtml] = useState<string | null>(null);

  // Own part pricing editor state
  const [selectedCatalogId, setSelectedCatalogId] = useState('');
  const [partRateRupees, setPartRateRupees] = useState('3200');
  const [partLabourRupees, setPartLabourRupees] = useState('800');
  const [partStockQty, setPartStockQty] = useState('6');
  const [partWarrantyDays, setPartWarrantyDays] = useState('180');

  const loadWorkspace = useCallback(async () => {
    try {
      const [meRes, catRes, repRes, passingRes] = await Promise.all([
        api<{
          provider: ServiceProviderProfile;
          subscriptions: ProviderSubscription[];
          pricing: ProviderPartPrice[];
          documents: DocumentRecord[];
          plans: PlanOption[];
          mapsApiConnected?: boolean;
        }>('/service-connect/providers/me'),
        api<{ catalog: ComponentCatalogItem[] }>('/service-connect/catalog'),
        api<{ repairs: RepairRequest[] }>('/service-connect/repairs'),
        api<{ trucks: PassingFleetTruck[] }>('/service-connect/fleet/passing-trucks').catch(() => ({
          trucks: [],
        })),
      ]);

      setProvider(meRes.provider);
      setMapsApiConnected(Boolean(meRes.mapsApiConnected));
      setSubscriptions(meRes.subscriptions);
      setPricing(meRes.pricing);
      setDocuments(meRes.documents);
      setPlans(meRes.plans);
      setCatalog(catRes.catalog);
      setRepairs(repRes.repairs);
      setPassingTrucks(passingRes.trucks ?? []);

      setBizName(meRes.provider.businessName);
      setOwnerName(meRes.provider.ownerName);
      setPhone(meRes.provider.phone);
      setWhatsapp(meRes.provider.whatsappPhone);
      setCity(meRes.provider.city);
      setAddress(meRes.provider.address);
      setCorridorsText(meRes.provider.highwayCorridors.join(', '));
      setGstin(meRes.provider.gstin || '');
      setIs24x7(meRes.provider.is24x7);
      setCategories(meRes.provider.categories);
      setProfileLat(String(meRes.provider.lat));
      setProfileLng(String(meRes.provider.lng));
      setServiceRadiusKm(String(meRes.provider.serviceRadiusKm));

      if (catRes.catalog.length > 0 && !selectedCatalogId) {
        setSelectedCatalogId(catRes.catalog[0].id);
      }
      if (repRes.repairs.length > 0 && !selectedRepairId) {
        setSelectedRepairId(repRes.repairs[0].id);
      }
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Unable to load workshop dashboard',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [pushToast, selectedCatalogId, selectedRepairId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    const es = new EventSource('/api/events');
    const refresh = () => void loadWorkspace();
    es.addEventListener('service:repair-updated', refresh);
    es.addEventListener('service:provider-status', refresh);
    es.addEventListener('service:gps-ping', refresh);
    es.addEventListener('service:nearby-workshop', refresh);
    return () => es.close();
  }, [loadWorkspace]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedLat = Number(profileLat);
    const parsedLng = Number(profileLng);
    const parsedRadius = Math.max(5, Math.min(300, Number(serviceRadiusKm || 80)));
    try {
      await api('/service-connect/providers/me', {
        method: 'PUT',
        body: JSON.stringify({
          businessName: bizName,
          ownerName,
          phone,
          whatsappPhone: whatsapp,
          city,
          address,
          highwayCorridors: corridorsText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          gstin,
          is24x7,
          categories: categories.length > 0 ? categories : ['GARAGE'],
          lat: Number.isFinite(parsedLat) ? parsedLat : undefined,
          lng: Number.isFinite(parsedLng) ? parsedLng : undefined,
          serviceRadiusKm: parsedRadius,
        }),
      });
      pushToast('Workshop profile & Google Maps pin updated', 'success');
      await loadWorkspace();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Profile save failed', 'error');
    }
  };

  const handleConnectGoogleMapsLocation = async () => {
    setResolvingLocation(true);
    const applyCoords = async (lat: number, lng: number) => {
      try {
        const resolved = await api<{
          lat: number;
          lng: number;
          formattedAddress: string;
          city?: string;
          googlePlaceId?: string;
          googleMapsUrl: string;
          mapsApiConnected: boolean;
        }>('/service-connect/maps/resolve-location', {
          method: 'POST',
          body: JSON.stringify({ lat, lng }),
        });
        setProfileLat(String(resolved.lat));
        setProfileLng(String(resolved.lng));
        if (resolved.formattedAddress) setAddress(resolved.formattedAddress);
        if (resolved.city) setCity(resolved.city);
        setMapsApiConnected(Boolean(resolved.mapsApiConnected));

        await api('/service-connect/providers/me', {
          method: 'PUT',
          body: JSON.stringify({
            lat: resolved.lat,
            lng: resolved.lng,
            address: resolved.formattedAddress,
            city: resolved.city || city,
            googlePlaceId: resolved.googlePlaceId,
            googleMapsUrl: resolved.googleMapsUrl,
            locationVerifiedAt: new Date().toISOString(),
          }),
        });
        pushToast(
          `Connected live shop location (${resolved.lat.toFixed(4)}° N, ${resolved.lng.toFixed(4)}° E)`,
          'success'
        );
        await loadWorkspace();
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Unable to lock Google Maps pin', 'error');
      } finally {
        setResolvingLocation(false);
      }
    };

    if (!navigator.geolocation) {
      await applyCoords(Number(profileLat) || 19.276, Number(profileLng) || 73.045);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void applyCoords(
          Number(pos.coords.latitude.toFixed(5)),
          Number(pos.coords.longitude.toFixed(5))
        );
      },
      () => {
        void applyCoords(Number(profileLat) || 19.276, Number(profileLng) || 73.045);
      },
      { enableHighAccuracy: true, timeout: 6000 }
    );
  };

  const handleSubscribePlan = async (planCode: SubscriptionPlanCode) => {
    try {
      const checkout = await api<{
        subscription: ProviderSubscription;
        razorpayOrderId: string;
      }>('/service-connect/providers/me/subscription/checkout', {
        method: 'POST',
        body: JSON.stringify({ planCode }),
      });

      await api('/service-connect/providers/me/subscription/confirm', {
        method: 'POST',
        body: JSON.stringify({
          subscriptionId: checkout.subscription.id,
          razorpayOrderId: checkout.razorpayOrderId,
          paymentRef: `pay_sc_demo_${Date.now()}`,
        }),
      });
      pushToast(`Subscription ${planCode} activated!`, 'success');
      await loadWorkspace();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Subscription payment failed', 'error');
    }
  };

  const handleSavePartPricing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCatalogId) return;
    try {
      await api('/service-connect/providers/me/pricing', {
        method: 'PUT',
        body: JSON.stringify({
          catalogItemId: selectedCatalogId,
          unitPricePaise: Math.round(Number(partRateRupees || 0) * 100),
          labourChargePaise: Math.round(Number(partLabourRupees || 0) * 100),
          stockQty: Math.round(Number(partStockQty || 0)),
          inStock: Number(partStockQty || 0) > 0,
          warrantyDays: Math.round(Number(partWarrantyDays || 90)),
        }),
      });
      pushToast('Workshop spare part tariff updated', 'success');
      await loadWorkspace();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to update part pricing', 'error');
    }
  };

  const handleProviderResponse = async (repairId: string, action: 'ACCEPT' | 'DECLINE') => {
    try {
      await api(`/service-connect/repairs/${repairId}/provider-response`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      pushToast(
        action === 'ACCEPT' ? 'Job accepted — inspection active' : 'Dispatch declined',
        action === 'ACCEPT' ? 'success' : 'info'
      );
      await loadWorkspace();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Response failed', 'error');
    }
  };

  const handleSubmitInspection = async (e: React.FormEvent, repairId: string) => {
    e.preventDefault();
    if (!inspFindings.trim()) return;
    try {
      await api(`/service-connect/repairs/${repairId}/inspection`, {
        method: 'POST',
        body: JSON.stringify({
          findings: inspFindings.trim(),
          severity: inspSeverity,
          estimatedCompletionHours: Number(inspHours || 4),
          odometerKm: inspOdo ? Number(inspOdo) : undefined,
          photoPreviewDataUrls: inspPhotos,
        }),
      });
      setInspFindings('');
      setInspPhotos([]);
      pushToast('Inspection report & photos submitted', 'success');
      await loadWorkspace();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Inspection submit failed', 'error');
    }
  };

  const handleSubmitEstimate = async (e: React.FormEvent, repairId: string) => {
    e.preventDefault();
    const payloadItems = estLines
      .filter((l) => l.partName.trim())
      .map((l) => ({
        catalogItemId: l.catalogItemId,
        sku: l.sku,
        partName: l.partName.trim(),
        itemType: l.itemType,
        qty: l.qty,
        unitPricePaise: Math.round(l.unitPriceRupees * 100),
        labourPaise: Math.round(l.labourRupees * 100),
        gstPercent: l.gstPercent,
        warrantyDays: l.warrantyDays,
      }));
    if (payloadItems.length === 0) return;

    try {
      await api(`/service-connect/repairs/${repairId}/estimates`, {
        method: 'POST',
        body: JSON.stringify({
          type: estType,
          title:
            estTitle.trim() ||
            (estType === 'ADDITIONAL_EXPENSE'
              ? 'Supplemental Additional Expense'
              : 'Initial Repair Estimate'),
          reasonNote: estReason.trim() || undefined,
          items: payloadItems,
        }),
      });
      setEstTitle('');
      setEstReason('');
      pushToast(
        estType === 'ADDITIONAL_EXPENSE'
          ? 'Additional expense approval sent to Fleet Owner'
          : 'Itemized estimate submitted for Owner approval',
        'success'
      );
      await loadWorkspace();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Estimate submission failed', 'error');
    }
  };

  const handleLogProgress = async (e: React.FormEvent, repairId: string) => {
    e.preventDefault();
    if (!progressNote.trim()) return;
    try {
      await api(`/service-connect/repairs/${repairId}/progress`, {
        method: 'POST',
        body: JSON.stringify({
          stage: progressStage,
          note: progressNote.trim(),
          photoPreviewDataUrls: progressPhotos,
        }),
      });
      setProgressNote('');
      setProgressPhotos([]);
      pushToast('Progress update & photos logged', 'success');
      await loadWorkspace();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Progress update failed', 'error');
    }
  };

  const handleIssueInvoice = async (repairId: string) => {
    try {
      await api(`/service-connect/repairs/${repairId}/invoice`, { method: 'POST' });
      pushToast('GST Tax Invoice generated & sent to Fleet Owner', 'success');
      await loadWorkspace();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not issue invoice', 'error');
    }
  };

  const handleOpenInvoice = async (repairId: string) => {
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/service-connect/repairs/${repairId}/invoice.pdf`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Unable to load invoice');
      setInvoiceHtml(await res.text());
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Invoice view failed', 'error');
    }
  };

  const handleScannedResult = async (res: ScannedDocumentResult) => {
    if (scanTarget !== 'REPAIR_PROGRESS_PHOTO') {
      try {
        await api('/service-connect/providers/me/documents', {
          method: 'POST',
          body: JSON.stringify({
            type: scanTarget,
            title: res.fileName,
            previewDataUrl: res.previewDataUrl,
            mimeType: res.mimeType,
          }),
        });
        pushToast(`${scanTarget.replace(/_/g, ' ')} uploaded to GWR Admin KYC Queue`, 'success');
        await loadWorkspace();
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Document upload failed', 'error');
      }
    } else {
      setProgressPhotos((prev) => [...prev.slice(-4), res.previewDataUrl]);
      setInspPhotos((prev) => [...prev.slice(-4), res.previewDataUrl]);
      pushToast('Repair photo captured and attached', 'success');
    }
  };

  const activeRepair = repairs.find((r) => r.id === selectedRepairId) ?? repairs[0] ?? null;
  const isMapListed = Boolean(provider?.mapListed);
  const isPaidActive = Boolean(provider?.paymentCompleted ?? provider?.subscriptionActive);
  const isKycApproved = Boolean(provider?.kycApproved ?? provider?.approvalStatus === 'APPROVED');

  return (
    <DashboardShell
      title={provider?.businessName || 'Workshop Service Provider Desk'}
      subtitle="Manage highway repair dispatches, itemized estimates, spare parts stock, KYC subscription & live Google Maps pin."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setShopMediaMode('PHOTO');
              setShopMediaOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#001633] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Shop Photo &amp; Video</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setScanTarget(kycDocType);
              setScanOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Scan Workshop KYC</span>
          </button>
          <button
            type="button"
            onClick={() => void loadWorkspace()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sync</span>
          </button>
        </div>
      }
    >
      {/* 2-Gate Google Maps Visibility Checklist Banner */}
      {provider && (
        <div
          className={`mb-5 p-4 rounded-xl border space-y-2.5 ${
            isMapListed
              ? 'bg-[#e6f4ec] border-[#a7dec0] text-[#17643d]'
              : 'bg-[#fff3e6] border-[#f4c790] text-[#7a3e00]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              {isMapListed ? (
                <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5" />
              ) : (
                <ShieldOff className="w-5 h-5 shrink-0 mt-0.5" />
              )}
              <div className="text-xs space-y-0.5">
                <div className="font-bold">
                  {isMapListed
                    ? `LIVE ON GOOGLE MAPS · Visible to Passing Trucks until ${formatDateIN(
                        provider.subscriptionValidUntil
                      )}`
                    : 'HIDDEN FROM GOOGLE MAPS — Complete Subscription Payment + Admin KYC Approval to Go Live'}
                </div>
                <div>
                  Both gates must pass so trucks approaching {provider.city} see your helpline ({provider.phone}) &amp; spare parts stock.
                </div>
              </div>
            </div>
            {!isPaidActive && (
              <button
                type="button"
                onClick={() => setTab('SUBSCRIPTION')}
                className="px-3.5 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
              >
                Pay Plan Now
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div
              className={`px-3 py-2 rounded-lg border flex items-center justify-between ${
                isPaidActive
                  ? 'bg-white/80 border-[#a7dec0] text-[#17643d]'
                  : 'bg-white/80 border-[#f4c790] text-[#93000a]'
              }`}
            >
              <span>Gate 1: Subscription Payment ({provider.subscriptionPlan})</span>
              <span className="font-bold">
                {isPaidActive ? 'PAID ACTIVE' : provider.subscriptionStatus}
              </span>
            </div>
            <div
              className={`px-3 py-2 rounded-lg border flex items-center justify-between ${
                isKycApproved
                  ? 'bg-white/80 border-[#a7dec0] text-[#17643d]'
                  : 'bg-white/80 border-[#f4c790] text-[#9e5305]'
              }`}
            >
              <span>Gate 2: Admin KYC Verification</span>
              <span className="font-bold">{provider.approvalStatus}</span>
            </div>
          </div>
        </div>
      )}

      {/* GWR KYC Onboarding Steps: Live Google Maps Location + Clickable Shop Photo & Video */}
      {provider && (
        <div className="mb-5 bg-white border border-[#e0e3e6] rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                GWR KYC Onboarding · Google Maps Pin + Shop Photo &amp; Video
              </div>
              <div className="text-xs text-[#44474e]">
                Click your Shop Photo slot to capture geo-tagged photos and walkthrough videos linked to your live Google Maps location.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={resolvingLocation}
                onClick={() => void handleConnectGoogleMapsLocation()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <Crosshair className="w-3.5 h-3.5 text-[#a7dec0]" />
                <span>
                  {resolvingLocation
                    ? 'Connecting Location...'
                    : mapsApiConnected
                    ? 'Fetch Live Google Maps Pin'
                    : 'Connect Google Maps Location'}
                </span>
              </button>
              <a
                href={
                  provider.googleMapsUrl ||
                  `https://www.google.com/maps/search/?api=1&query=${provider.lat},${provider.lng}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#c4c6cf] bg-white text-[#001633] text-xs font-semibold"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Maps Pin</span>
              </a>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            {/* Step 1: Clickable Shop Photo */}
            <button
              type="button"
              onClick={() => {
                setShopMediaMode('PHOTO');
                setShopMediaOpen(true);
              }}
              className="p-3 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] hover:border-[#001633] text-left flex items-center gap-3 cursor-pointer"
            >
              <div className="w-16 h-16 rounded-lg bg-white border border-[#c4c6cf] overflow-hidden shrink-0 flex items-center justify-center">
                {provider.shopPhotoDataUrl ? (
                  <img
                    src={provider.shopPhotoDataUrl}
                    alt={`${provider.businessName} Shop`}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Camera className="w-6 h-6 text-[#3e608b]" />
                )}
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="font-bold text-[#001633]">
                  1. Shop Photo {provider.kycOnboardingSteps?.shopPhotoUploaded ? '✓' : ''}
                </div>
                <div className="text-[11px] text-[#44474e]">
                  {provider.shopPhotoDataUrl
                    ? 'Tap photo to retake with live GPS or add video'
                    : 'Tap here to capture shopfront photo + live GPS'}
                </div>
              </div>
            </button>

            {/* Step 2: Clickable Shop Video */}
            <button
              type="button"
              onClick={() => {
                setShopMediaMode('VIDEO');
                setShopMediaOpen(true);
              }}
              className="p-3 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] hover:border-[#001633] text-left flex items-center gap-3 cursor-pointer"
            >
              <div className="w-16 h-16 rounded-lg bg-[#001633] text-white shrink-0 flex items-center justify-center">
                <Video className="w-6 h-6 text-[#ffb77d]" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="font-bold text-[#001633]">
                  2. Shop Video {provider.kycOnboardingSteps?.shopVideoUploaded ? '✓' : ''}
                </div>
                <div className="text-[11px] text-[#44474e]">
                  {provider.shopVideoDataUrl
                    ? 'Geo-tagged shop video linked · Tap to re-record'
                    : 'Record 15s shop & service bay video with GPS'}
                </div>
              </div>
            </button>

            {/* Step 3: Live Location + Business KYC */}
            <div className="p-3 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] space-y-1 flex flex-col justify-between">
              <div>
                <div className="font-bold text-[#001633]">
                  3. Live Pin &amp; KYC Docs {provider.kycOnboardingSteps?.businessDocUploaded ? '✓' : ''}
                </div>
                <div className="font-mono text-[11px] text-[#218653]">
                  {provider.lat.toFixed(4)}° N, {provider.lng.toFixed(4)}° E
                </div>
                <div className="text-[11px] text-[#44474e] truncate">{provider.address}</div>
              </div>
              <button
                type="button"
                onClick={() => setTab('SUBSCRIPTION')}
                className="text-left text-[11px] font-semibold text-[#001633] underline cursor-pointer"
              >
                Upload Licence / GST / PAN ({documents.length} files)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Embedded Live Google Maps Workshop & Corridor View */}
      {provider && (
        <div className="mb-5">
          <WorkshopLocationMap
            provider={provider}
            overrideLat={tab === 'PROFILE' ? Number(profileLat) : undefined}
            overrideLng={tab === 'PROFILE' ? Number(profileLng) : undefined}
            repairs={repairs}
            passingTrucks={passingTrucks}
            interactivePinPicker={tab === 'PROFILE'}
            onPickCoordinates={(newLat, newLng) => {
              setProfileLat(String(newLat));
              setProfileLng(String(newLng));
              pushToast(
                `Pin moved to ${newLat.toFixed(4)}° N, ${newLng.toFixed(4)}° E — tap Save Workshop Profile`,
                'info'
              );
            }}
            onCaptureShopMedia={(m) => {
              setShopMediaMode(m || 'PHOTO');
              setShopMediaOpen(true);
            }}
            onConnectLiveLocation={() => void handleConnectGoogleMapsLocation()}
          />
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 mb-6 border-b border-[#e0e3e6] pb-3">
        {(
          [
            { id: 'JOBS', label: `Assigned Repair Jobs (${repairs.length})`, icon: <Wrench className="w-4 h-4" /> },
            { id: 'PRICING', label: 'Parts Tariff & Stock', icon: <Package className="w-4 h-4" /> },
            { id: 'SUBSCRIPTION', label: 'Subscription & KYC', icon: <CreditCard className="w-4 h-4" /> },
            { id: 'PROFILE', label: 'Workshop Profile', icon: <FileCheck2 className="w-4 h-4" /> },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              tab === item.id
                ? 'bg-[#001633] text-white'
                : 'bg-white border border-[#e0e3e6] text-[#44474e] hover:bg-[#f2f4f7]'
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="bg-white border border-[#e0e3e6] rounded-xl p-8 text-center text-sm text-[#44474e]">
          Loading Workshop Portal...
        </div>
      ) : tab === 'JOBS' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Job Queue */}
          <div className="bg-white border border-[#e0e3e6] rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-[#f7f9fc] border-b border-[#e0e3e6] text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
              Dispatched Jobs ({repairs.length})
            </div>
            <div className="divide-y divide-[#e0e3e6] max-h-[680px] overflow-y-auto">
              {repairs.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedRepairId(r.id)}
                  className={`w-full text-left p-3.5 cursor-pointer ${
                    activeRepair?.id === r.id ? 'bg-[#f2f4f7]' : 'hover:bg-[#f7f9fc]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-[#001633]">
                      {r.code} · {r.vehicleRegNo}
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#eef2f6] text-[#001633]">
                      {r.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="text-xs text-[#44474e] mt-1 line-clamp-2">{r.issueSummary}</div>
                  <div className="text-[11px] text-[#74777f] mt-1">{r.breakdownLocationLabel}</div>
                </button>
              ))}
              {repairs.length === 0 && (
                <div className="p-8 text-center text-xs text-[#74777f]">
                  No repair jobs assigned yet. Ensure KYC is approved and subscription is active.
                </div>
              )}
            </div>
          </div>

          {/* Active Job Operations */}
          <div className="lg:col-span-2 space-y-4">
            {activeRepair ? (
              <>
                <div className="bg-white border border-[#e0e3e6] rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="font-mono text-xs font-bold text-[#3e608b]">
                        {activeRepair.code} · {activeRepair.status.replace(/_/g, ' ')}
                      </div>
                      <h2 className="font-display text-lg font-bold text-[#001633]">
                        {activeRepair.vehicleRegNo} ({activeRepair.vehicleCategory})
                      </h2>
                      <p className="text-xs text-[#44474e] mt-0.5">
                        Owner: <strong>{activeRepair.ownerName}</strong> · Location:{' '}
                        <strong>{activeRepair.breakdownLocationLabel}</strong>
                      </p>
                      <p className="text-xs text-[#191c1e] mt-1">{activeRepair.issueSummary}</p>
                    </div>

                    {activeRepair.status === 'DISPATCHED' && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleProviderResponse(activeRepair.id, 'DECLINE')}
                          className="px-3 py-1.5 rounded-lg border border-[#f2b8b5] text-[#ba1a1a] text-xs font-semibold cursor-pointer"
                        >
                          Decline
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleProviderResponse(activeRepair.id, 'ACCEPT')}
                          className="px-4 py-1.5 rounded-lg bg-[#218653] text-white text-xs font-semibold cursor-pointer"
                        >
                          Accept Job
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Step 1: Inspection Form */}
                  <form
                    onSubmit={(e) => void handleSubmitInspection(e, activeRepair.id)}
                    className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2.5"
                  >
                    <div className="text-xs font-bold uppercase tracking-[0.06em] text-[#001633]">
                      1. Log Vehicle Inspection &amp; Severity
                    </div>
                    <textarea
                      rows={2}
                      value={inspFindings}
                      onChange={(e) => setInspFindings(e.target.value)}
                      placeholder="Diagnostic findings (e.g., diaphragm ruptured on rear left brake chamber, hub seal leaking)..."
                      className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                      required
                    />
                    <div className="grid grid-cols-3 gap-2">
                      <select
                        value={inspSeverity}
                        onChange={(e) =>
                          setInspSeverity(e.target.value as 'MINOR' | 'MODERATE' | 'CRITICAL')
                        }
                        className="px-2.5 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                      >
                        <option value="MINOR">Minor</option>
                        <option value="MODERATE">Moderate</option>
                        <option value="CRITICAL">Critical</option>
                      </select>
                      <input
                        type="number"
                        value={inspHours}
                        onChange={(e) => setInspHours(e.target.value)}
                        placeholder="Est. hours"
                        className="px-2.5 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                      />
                      <input
                        type="number"
                        value={inspOdo}
                        onChange={(e) => setInspOdo(e.target.value)}
                        placeholder="Odometer km"
                        className="px-2.5 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setScanTarget('REPAIR_PROGRESS_PHOTO');
                          setScanOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#c4c6cf] bg-white text-xs font-semibold cursor-pointer"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Capture Photo ({inspPhotos.length})</span>
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-1.5 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
                      >
                        Submit Inspection
                      </button>
                    </div>
                  </form>

                  {/* Step 2: Submit Initial Estimate OR Additional Expense */}
                  <form
                    onSubmit={(e) => void handleSubmitEstimate(e, activeRepair.id)}
                    className="p-3.5 rounded-lg border border-[#e0e3e6] space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-bold uppercase tracking-[0.06em] text-[#001633]">
                        2. Build Itemized Estimate / Additional Expense
                      </div>
                      <select
                        value={estType}
                        onChange={(e) => setEstType(e.target.value as RepairEstimateType)}
                        className="px-2.5 py-1.5 rounded border border-[#c4c6cf] bg-white text-xs font-semibold"
                      >
                        <option value="INITIAL">Initial Repair Estimate</option>
                        <option value="ADDITIONAL_EXPENSE">Supplemental Additional Expense</option>
                      </select>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={estTitle}
                        onChange={(e) => setEstTitle(e.target.value)}
                        placeholder={
                          estType === 'ADDITIONAL_EXPENSE'
                            ? 'Title (e.g., Hub Bearing Replacement)'
                            : 'Title (e.g., Brake Overhaul Estimate)'
                        }
                        className="px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs"
                      />
                      {estType === 'ADDITIONAL_EXPENSE' && (
                        <input
                          type="text"
                          value={estReason}
                          onChange={(e) => setEstReason(e.target.value)}
                          placeholder="Reason for mid-repair extra expense..."
                          className="px-3 py-2 rounded-lg border border-[#da7912] text-xs"
                        />
                      )}
                    </div>

                    {/* Quick add from Standard Catalog */}
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        onChange={(e) => {
                          const cat = catalog.find((c) => c.id === e.target.value);
                          if (!cat) return;
                          const own = pricing.find((p) => p.catalogItemId === cat.id);
                          setEstLines((prev) => [
                            ...prev,
                            {
                              catalogItemId: cat.id,
                              sku: cat.sku,
                              partName: cat.name,
                              itemType: 'PART',
                              qty: 1,
                              unitPriceRupees: Math.round(
                                (own?.unitPricePaise ?? cat.standardRateMinPaise) / 100
                              ),
                              labourRupees: Math.round(
                                (own?.labourChargePaise ?? cat.standardLabourPaise) / 100
                              ),
                              gstPercent: cat.gstRatePercent,
                              warrantyDays: own?.warrantyDays ?? cat.defaultWarrantyDays,
                            },
                          ]);
                          e.target.value = '';
                        }}
                        defaultValue=""
                        className="px-2.5 py-1.5 rounded border border-[#c4c6cf] bg-[#f7f9fc] text-xs"
                      >
                        <option value="">+ Add Part from GWR Catalog...</option>
                        {catalog.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.sku} · {c.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setEstLines((prev) => [
                            ...prev,
                            {
                              partName: 'Highway Callout / Towing',
                              itemType: 'CALLOUT',
                              qty: 1,
                              unitPriceRupees: 0,
                              labourRupees: 1500,
                              gstPercent: 18,
                              warrantyDays: 0,
                            },
                          ])
                        }
                        className="px-2.5 py-1.5 rounded border border-[#c4c6cf] text-xs font-semibold cursor-pointer"
                      >
                        + Add Labour / Callout
                      </button>
                    </div>

                    <div className="space-y-2">
                      {estLines.map((line, idx) => (
                        <div
                          key={idx}
                          className="grid grid-cols-12 gap-1.5 items-center text-xs bg-[#f7f9fc] p-2 rounded border border-[#e0e3e6]"
                        >
                          <input
                            type="text"
                            value={line.partName}
                            onChange={(e) => {
                              const next = [...estLines];
                              next[idx].partName = e.target.value;
                              setEstLines(next);
                            }}
                            className="col-span-5 px-2 py-1.5 rounded border border-[#c4c6cf] bg-white"
                            placeholder="Part / Service"
                          />
                          <input
                            type="number"
                            min={1}
                            value={line.qty}
                            onChange={(e) => {
                              const next = [...estLines];
                              next[idx].qty = Math.max(1, Number(e.target.value || 1));
                              setEstLines(next);
                            }}
                            className="col-span-2 px-2 py-1.5 rounded border border-[#c4c6cf] bg-white font-mono"
                            title="Qty"
                          />
                          <input
                            type="number"
                            min={0}
                            value={line.unitPriceRupees}
                            onChange={(e) => {
                              const next = [...estLines];
                              next[idx].unitPriceRupees = Number(e.target.value || 0);
                              setEstLines(next);
                            }}
                            className="col-span-2 px-2 py-1.5 rounded border border-[#c4c6cf] bg-white font-mono"
                            title="Part ₹"
                          />
                          <input
                            type="number"
                            min={0}
                            value={line.labourRupees}
                            onChange={(e) => {
                              const next = [...estLines];
                              next[idx].labourRupees = Number(e.target.value || 0);
                              setEstLines(next);
                            }}
                            className="col-span-2 px-2 py-1.5 rounded border border-[#c4c6cf] bg-white font-mono"
                            title="Labour ₹"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setEstLines((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="col-span-1 flex justify-center text-[#ba1a1a] cursor-pointer"
                            aria-label="Remove line"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-lg bg-[#218653] text-white text-xs font-semibold cursor-pointer"
                      >
                        {estType === 'ADDITIONAL_EXPENSE'
                          ? 'Request Owner Additional Expense Approval'
                          : 'Submit Initial Estimate'}
                      </button>
                    </div>
                  </form>

                  {/* Step 3: Repair Progress & Final Tax Invoice */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <form
                      onSubmit={(e) => void handleLogProgress(e, activeRepair.id)}
                      className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2"
                    >
                      <div className="text-xs font-bold uppercase tracking-[0.06em] text-[#001633]">
                        3. Update Progress &amp; Photos
                      </div>
                      <select
                        value={progressStage}
                        onChange={(e) =>
                          setProgressStage(e.target.value as 'IN_REPAIR' | 'READY')
                        }
                        className="w-full px-2.5 py-1.5 rounded border border-[#c4c6cf] bg-white text-xs"
                      >
                        <option value="IN_REPAIR">In Repair (Bay Active)</option>
                        <option value="READY">Ready for Dispatch / Road Test OK</option>
                      </select>
                      <input
                        type="text"
                        value={progressNote}
                        onChange={(e) => setProgressNote(e.target.value)}
                        placeholder="Installed new brake chamber & tested pressure..."
                        className="w-full px-2.5 py-1.5 rounded border border-[#c4c6cf] bg-white text-xs"
                        required
                      />
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => {
                            setScanTarget('REPAIR_PROGRESS_PHOTO');
                            setScanOpen(true);
                          }}
                          className="text-xs font-semibold text-[#001633] underline cursor-pointer"
                        >
                          + Camera Photo ({progressPhotos.length})
                        </button>
                        <button
                          type="submit"
                          className="px-3 py-1.5 rounded bg-[#001633] text-white text-xs font-semibold cursor-pointer"
                        >
                          Save Update
                        </button>
                      </div>
                    </form>

                    <div className="p-3.5 rounded-lg border border-[#e0e3e6] flex flex-col justify-between space-y-2">
                      <div>
                        <div className="text-xs font-bold uppercase tracking-[0.06em] text-[#001633]">
                          4. Final GST Tax Invoice
                        </div>
                        <p className="text-xs text-[#44474e] mt-1">
                          {activeRepair.invoice
                            ? `${activeRepair.invoice.invoiceNumber} · ${formatINR(
                                activeRepair.invoice.grandTotalPaise
                              )} (${activeRepair.invoice.paymentStatus})`
                            : 'Consolidates all Owner-approved estimates into a GST tax invoice.'}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {!activeRepair.invoice ? (
                          <button
                            type="button"
                            onClick={() => void handleIssueInvoice(activeRepair.id)}
                            className="px-4 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
                          >
                            Generate Final GST Invoice
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleOpenInvoice(activeRepair.id)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs font-semibold text-[#001633] cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>View Printable Invoice</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <RepairWhatsAppHub repair={activeRepair} />
              </>
            ) : (
              <div className="bg-white border border-[#e0e3e6] rounded-xl p-8 text-center text-xs text-[#74777f]">
                Select a repair job on the left to inspect, quote estimates, log photos, or bill.
              </div>
            )}
          </div>
        </div>
      ) : tab === 'PRICING' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form
            onSubmit={handleSavePartPricing}
            className="bg-white border border-[#e0e3e6] rounded-xl p-5 space-y-3"
          >
            <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
              Set Your Workshop Tariff &amp; Stock
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Standard GWR Spare Part SKU
              </label>
              <select
                value={selectedCatalogId}
                onChange={(e) => {
                  setSelectedCatalogId(e.target.value);
                  const cat = catalog.find((c) => c.id === e.target.value);
                  if (cat) {
                    setPartRateRupees(String(Math.round(cat.standardRateMinPaise / 100)));
                    setPartLabourRupees(String(Math.round(cat.standardLabourPaise / 100)));
                    setPartWarrantyDays(String(cat.defaultWarrantyDays));
                  }
                }}
                className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
              >
                {catalog.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.sku} · {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Part Rate (₹)
                </label>
                <input
                  type="number"
                  value={partRateRupees}
                  onChange={(e) => setPartRateRupees(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Labour (₹)
                </label>
                <input
                  type="number"
                  value={partLabourRupees}
                  onChange={(e) => setPartLabourRupees(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Stock Qty
                </label>
                <input
                  type="number"
                  value={partStockQty}
                  onChange={(e) => setPartStockQty(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                  Warranty (Days)
                </label>
                <input
                  type="number"
                  value={partWarrantyDays}
                  onChange={(e) => setPartWarrantyDays(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
                />
              </div>
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-lg bg-[#218653] text-white text-xs font-semibold cursor-pointer"
            >
              Save SKU Rate &amp; Stock
            </button>
          </form>

          <div className="lg:col-span-2 bg-white border border-[#e0e3e6] rounded-xl p-4 space-y-3">
            <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
              Active Workshop Pricing Matrix ({pricing.length} SKUs)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[10px] uppercase text-[#74777f] border-b border-[#e0e3e6]">
                    <th className="py-2">SKU</th>
                    <th className="py-2">Component</th>
                    <th className="py-2">Part Rate</th>
                    <th className="py-2">Labour</th>
                    <th className="py-2">Stock</th>
                    <th className="py-2">Warranty</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e0e3e6]">
                  {pricing.map((pp) => (
                    <tr key={pp.id}>
                      <td className="py-2 font-mono text-[11px]">{pp.sku}</td>
                      <td className="py-2 font-semibold text-[#001633]">{pp.partName}</td>
                      <td className="py-2 font-mono">{formatINR(pp.unitPricePaise)}</td>
                      <td className="py-2 font-mono">{formatINR(pp.labourChargePaise)}</td>
                      <td className="py-2">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            pp.inStock
                              ? 'bg-[#e6f4ec] text-[#17643d]'
                              : 'bg-[#ffdad6] text-[#93000a]'
                          }`}
                        >
                          {pp.inStock ? `${pp.stockQty} units` : 'Out'}
                        </span>
                      </td>
                      <td className="py-2">{pp.warrantyDays}d</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {pricing.length === 0 && (
                <div className="py-6 text-center text-xs text-[#74777f]">
                  No custom SKU tariffs saved yet. Fleet Owners will see GWR standard benchmark bands.
                </div>
              )}
            </div>
          </div>
        </div>
      ) : tab === 'SUBSCRIPTION' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {plans.map((pl) => (
              <div
                key={pl.code}
                className="bg-white border border-[#e0e3e6] rounded-xl p-5 flex flex-col justify-between space-y-4"
              >
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#3e608b]">
                    {pl.code}
                  </div>
                  <h3 className="font-display text-base font-bold text-[#001633] mt-1">
                    {pl.label}
                  </h3>
                  <div className="font-mono text-2xl font-extrabold text-[#001633] mt-2">
                    {formatINR(pl.amountPaise)}
                  </div>
                  <ul className="mt-3 space-y-1.5 text-xs text-[#44474e]">
                    {pl.features.map((f, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#218653] shrink-0 mt-0.5" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSubscribePlan(pl.code)}
                  className="w-full py-2.5 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold cursor-pointer"
                >
                  Pay {formatINR(pl.amountPaise)} &amp; Activate
                </button>
              </div>
            ))}
          </div>

          <div className="bg-white border border-[#e0e3e6] rounded-xl p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
                  KYC Documents ({documents.length})
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    value={kycDocType}
                    onChange={(e) =>
                      setKycDocType(e.target.value as 'WORKSHOP_LICENSE' | 'GST' | 'PAN')
                    }
                    className="px-2 py-1 rounded border border-[#c4c6cf] bg-white text-[11px]"
                  >
                    <option value="WORKSHOP_LICENSE">Workshop Licence</option>
                    <option value="GST">GST Certificate</option>
                    <option value="PAN">PAN Card</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      setScanTarget(kycDocType);
                      setScanOpen(true);
                    }}
                    className="px-2.5 py-1 rounded bg-[#001633] text-white text-[11px] font-semibold cursor-pointer"
                  >
                    Upload KYC
                  </button>
                </div>
              </div>
              <div className="space-y-2.5">
                {documents.map((d) => (
                  <div
                    key={d.id}
                    className="p-2.5 rounded-lg border border-[#e0e3e6] space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-[#001633]">{d.title}</div>
                        <div className="text-[11px] text-[#74777f]">
                          {d.type} · {formatDateTimeIN(d.uploadedAt)}
                        </div>
                        {d.capturedLat != null && d.capturedLng != null && (
                          <div className="font-mono text-[10px] text-[#218653] mt-0.5">
                            GPS: {d.capturedLat.toFixed(4)}° N, {d.capturedLng.toFixed(4)}° E
                            {d.capturedAddress ? ` · ${d.capturedAddress}` : ''}
                          </div>
                        )}
                      </div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#eef2f6] text-[#001633] shrink-0">
                        {d.status}
                      </span>
                    </div>
                    {d.previewDataUrl && (d.type === 'SHOP_VIDEO' || d.mimeType?.startsWith('video/')) && (
                      <video
                        src={d.previewDataUrl}
                        controls
                        playsInline
                        className="w-full max-h-48 rounded-lg bg-black"
                      />
                    )}
                    {d.previewDataUrl && d.type !== 'SHOP_VIDEO' && !d.mimeType?.startsWith('video/') && (
                      <img
                        src={d.previewDataUrl}
                        alt={d.title}
                        className="w-full max-h-40 object-cover rounded-lg border border-[#e0e3e6]"
                      />
                    )}
                    {d.googleMapsUrl && (
                      <a
                        href={d.googleMapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#001633] underline"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>View Geo-Tagged Pin on Google Maps</span>
                      </a>
                    )}
                  </div>
                ))}
                {documents.length === 0 && (
                  <div className="p-3 rounded-lg border border-dashed border-[#c4c6cf] text-xs text-[#74777f]">
                    Capture your Geo-Tagged Shop Photo &amp; Video and upload Workshop Licence / GST / PAN so Admin can approve your KYC for Google Maps listing.
                  </div>
                )}
              </div>
            </div>
            <div>
              <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633] mb-2">
                Subscription History ({subscriptions.length})
              </div>
              <div className="space-y-2">
                {subscriptions.map((s) => (
                  <div
                    key={s.id}
                    className="p-2.5 rounded-lg border border-[#e0e3e6] flex items-center justify-between text-xs"
                  >
                    <div>
                      <div className="font-semibold text-[#001633]">{s.planLabel}</div>
                      <div className="text-[11px] text-[#74777f]">
                        Valid until {formatDateIN(s.endsAt)} · {s.paymentRef || s.razorpayOrderId}
                      </div>
                    </div>
                    <span className="font-mono font-bold text-[#218653]">
                      {formatINR(s.amountPaise)}
                    </span>
                  </div>
                ))}
                {subscriptions.length === 0 && (
                  <div className="p-3 rounded-lg border border-dashed border-[#c4c6cf] text-xs text-[#74777f]">
                    No paid plan recorded yet. Pay any plan above to complete Gate 1 of Google Maps listing.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* PROFILE Tab */
        <form
          onSubmit={handleSaveProfile}
          className="bg-white border border-[#e0e3e6] rounded-xl p-5 max-w-3xl space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
              Workshop Profile, Categories &amp; Google Maps Pin
            </div>
            <button
              type="button"
              disabled={resolvingLocation}
              onClick={() => void handleConnectGoogleMapsLocation()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#001633] bg-[#f7f9fc] text-[#001633] text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              <Crosshair className="w-3.5 h-3.5 text-[#218653]" />
              <span>{resolvingLocation ? 'Resolving Pin...' : 'Connect Live GPS & Google Maps'}</span>
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Business / Workshop Name
              </label>
              <input
                type="text"
                value={bizName}
                onChange={(e) => setBizName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Owner / Manager Name
              </label>
              <input
                type="text"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Helpline Phone
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                WhatsApp Phone
              </label>
              <input
                type="text"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">City</label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                GSTIN (Optional)
              </label>
              <input
                type="text"
                value={gstin}
                onChange={(e) => setGstin(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
              />
            </div>
          </div>

          {/* Coordinates + Coverage Radius */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6]">
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Map Latitude
              </label>
              <input
                type="number"
                step="0.00001"
                value={profileLat}
                onChange={(e) => setProfileLat(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Map Longitude
              </label>
              <input
                type="number"
                step="0.00001"
                value={profileLng}
                onChange={(e) => setProfileLng(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
                Truck Alert Radius (km)
              </label>
              <input
                type="number"
                min={5}
                max={300}
                value={serviceRadiusKm}
                onChange={(e) => setServiceRadiusKm(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs font-mono"
              />
            </div>
          </div>

          {/* Service Categories */}
          <div>
            <div className="text-[11px] font-semibold text-[#44474e] mb-1.5">
              Workshop Service Categories
            </div>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'GARAGE', label: 'Highway Garage' },
                  { id: 'MECHANIC', label: 'Mobile Mechanic' },
                  { id: 'TYRE_SHOP', label: 'Tyre & Puncture Shop' },
                  { id: 'PARTS_SUPPLIER', label: 'Spare Parts Supplier' },
                ] as const
              ).map((cat) => {
                const checked = categories.includes(cat.id);
                return (
                  <label
                    key={cat.id}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                      checked
                        ? 'bg-[#001633] border-[#001633] text-white'
                        : 'bg-white border-[#c4c6cf] text-[#44474e]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setCategories((prev) =>
                          prev.includes(cat.id)
                            ? prev.filter((c) => c !== cat.id)
                            : [...prev, cat.id]
                        )
                      }
                      className="sr-only"
                    />
                    <span>{cat.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
              Workshop Address
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#44474e] mb-1">
              Highway Corridors (comma-separated)
            </label>
            <input
              type="text"
              value={corridorsText}
              onChange={(e) => setCorridorsText(e.target.value)}
              placeholder="NH-48 Mumbai-Pune, JNPT Bypass"
              className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs"
            />
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-[#001633] cursor-pointer">
            <input
              type="checkbox"
              checked={is24x7}
              onChange={(e) => setIs24x7(e.target.checked)}
              className="rounded border-[#c4c6cf]"
            />
            <span>24×7 Emergency Highway Support Available</span>
          </label>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
          >
            <MapPin className="w-3.5 h-3.5" />
            <span>Save Workshop Profile &amp; Sync Map</span>
          </button>
        </form>
      )}

      {/* Invoice Modal */}
      {invoiceHtml && (
        <div className="fixed inset-0 z-50 bg-[#001633]/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-[#e0e3e6] max-w-4xl w-full h-[85vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 bg-[#f7f9fc] border-b border-[#e0e3e6] flex items-center justify-between">
              <span className="font-mono text-xs font-bold text-[#001633]">
                GWR Service Connect Tax Invoice
              </span>
              <button
                type="button"
                onClick={() => setInvoiceHtml(null)}
                className="p-1 text-[#44474e] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <iframe title="Workshop Tax Invoice" srcDoc={invoiceHtml} className="flex-1 w-full bg-white" />
          </div>
        </div>
      )}

      <DocumentScanOverlay
        open={scanOpen}
        docType={scanTarget}
        subjectLabel={provider?.businessName || 'Workshop'}
        onClose={() => setScanOpen(false)}
        onCaptured={(r) => void handleScannedResult(r)}
      />

      {provider && (
        <ShopKycMediaModal
          open={shopMediaOpen}
          initialMode={shopMediaMode}
          shopName={provider.businessName}
          defaultLat={Number(profileLat) || provider.lat}
          defaultLng={Number(profileLng) || provider.lng}
          defaultAddress={address || provider.address}
          onClose={() => setShopMediaOpen(false)}
          onUploaded={loadWorkspace}
        />
      )}
    </DashboardShell>
  );
}
