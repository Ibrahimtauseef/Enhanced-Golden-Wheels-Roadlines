import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Gavel,
  Package,
  RefreshCw,
  Satellite,
  ShieldCheck,
  Wrench,
  XCircle,
} from 'lucide-react';
import { DashboardShell } from '../components/AppShell';
import { useToast } from '../components/ToastContext';
import { api } from '../lib/api';
import {
  formatDateIN,
  formatDateTimeIN,
  formatINR,
  type AuditLog,
  type ComponentCatalogItem,
  type ComponentCategory,
  type GpsProviderConfigDto,
  type RepairRequest,
  type ServiceDispute,
  type ServiceProviderProfile,
} from '../types';

type AdminScTab = 'PROVIDERS' | 'REPAIRS_DISPUTES' | 'CATALOG' | 'GPS_HEALTH' | 'AUDIT';

interface OverviewResponse {
  summary: {
    totalProviders: number;
    approvedActiveProviders: number;
    pendingApprovalProviders: number;
    expiredSubscriptionProviders: number;
    activeRepairsCount: number;
    openDisputesCount: number;
    gpsProvidersCount: number;
  };
  providers: ServiceProviderProfile[];
  repairs: RepairRequest[];
  disputes: ServiceDispute[];
  gpsProviders: GpsProviderConfigDto[];
  catalog: ComponentCatalogItem[];
  auditLogs: AuditLog[];
}

export function AdminServiceConnectPage() {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<AdminScTab>('PROVIDERS');
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [resolutionText, setResolutionText] = useState<Record<string, string>>({});
  const [refundRupees, setRefundRupees] = useState<Record<string, string>>({});

  // Catalog form
  const [sku, setSku] = useState('');
  const [partName, setPartName] = useState('');
  const [partCat, setPartCat] = useState<ComponentCategory>('BRAKES');
  const [minRate, setMinRate] = useState('2500');
  const [maxRate, setMaxRate] = useState('4500');
  const [labourRate, setLabourRate] = useState('800');
  const [warrantyDays, setWarrantyDays] = useState('180');

  const loadOverview = useCallback(async () => {
    try {
      const res = await api<OverviewResponse>('/admin/service-connect/overview');
      setData(res);
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Unable to load Admin Service Connect overview',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadOverview();
    const es = new EventSource('/api/events');
    const refresh = () => void loadOverview();
    es.addEventListener('service:provider-status', refresh);
    es.addEventListener('service:repair-updated', refresh);
    es.addEventListener('notification:new', refresh);
    return () => es.close();
  }, [loadOverview]);

  const handleReviewProvider = async (
    providerId: string,
    decision: 'APPROVED' | 'REJECTED'
  ) => {
    try {
      await api(`/admin/service-connect/providers/${providerId}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          grantTrial: false,
          reason: decision === 'REJECTED' ? 'KYC verification incomplete' : undefined,
        }),
      });
      pushToast(
        decision === 'APPROVED'
          ? 'KYC approved — workshop goes live on Google Maps if subscription payment is active'
          : 'Workshop KYC rejected — removed from Google Maps',
        'success'
      );
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Review failed', 'error');
    }
  };

  const handleSubscriptionAction = async (
    providerId: string,
    action: 'EXTEND' | 'EXPIRE' | 'SUSPEND',
    days = 90
  ) => {
    try {
      await api(`/admin/service-connect/providers/${providerId}/subscription`, {
        method: 'POST',
        body: JSON.stringify({ action, days }),
      });
      pushToast(`Subscription updated (${action})`, 'success');
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Subscription update failed', 'error');
    }
  };

  const handleResolveDispute = async (disputeId: string) => {
    const resolution = (resolutionText[disputeId] || '').trim();
    if (!resolution) {
      pushToast('Enter dispute resolution summary', 'error');
      return;
    }
    try {
      await api(`/admin/service-connect/disputes/${disputeId}/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          resolution,
          refundAmountPaise: Math.round(Number(refundRupees[disputeId] || 0) * 100),
        }),
      });
      pushToast('Service dispute resolved and logged', 'success');
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Dispute resolution failed', 'error');
    }
  };

  const handleSaveCatalogSku = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sku.trim() || !partName.trim()) return;
    try {
      await api('/service-connect/catalog', {
        method: 'POST',
        body: JSON.stringify({
          sku: sku.trim().toUpperCase(),
          name: partName.trim(),
          category: partCat,
          standardRateMinPaise: Math.round(Number(minRate || 0) * 100),
          standardRateMaxPaise: Math.round(Number(maxRate || 0) * 100),
          standardLabourPaise: Math.round(Number(labourRate || 0) * 100),
          defaultWarrantyDays: Math.round(Number(warrantyDays || 180)),
        }),
      });
      setSku('');
      setPartName('');
      pushToast('Standard component SKU saved', 'success');
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Catalog save failed', 'error');
    }
  };

  const summary = data?.summary;

  return (
    <DashboardShell
      title="Service Connect Governance"
      subtitle="Administer workshop KYC approvals, subscription renewals, repair disputes, spare parts SKUs & GPS adapter health."
      actions={
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Desk</span>
        </button>
      }
    >
      {/* KPI Cards */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
          <div className="bg-white border border-[#e0e3e6] rounded-xl p-4">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
              Approved Active Workshops
            </div>
            <div className="mt-1 font-display text-2xl font-bold text-[#218653] tabular-nums">
              {summary.approvedActiveProviders} / {summary.totalProviders}
            </div>
            <div className="text-xs text-[#44474e] mt-0.5">
              {summary.expiredSubscriptionProviders} expired subscriptions
            </div>
          </div>
          <div className="bg-white border border-[#e0e3e6] rounded-xl p-4">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
              Pending KYC Approvals
            </div>
            <div className="mt-1 font-display text-2xl font-bold text-[#9e5305] tabular-nums">
              {summary.pendingApprovalProviders}
            </div>
          </div>
          <div className="bg-white border border-[#e0e3e6] rounded-xl p-4">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
              Active Repairs / Disputes
            </div>
            <div className="mt-1 font-display text-2xl font-bold text-[#001633] tabular-nums">
              {summary.activeRepairsCount} / {summary.openDisputesCount}
            </div>
          </div>
          <div className="bg-white border border-[#e0e3e6] rounded-xl p-4">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#74777f]">
              GPS Adapters Registered
            </div>
            <div className="mt-1 font-display text-2xl font-bold text-[#001633] tabular-nums">
              {summary.gpsProvidersCount}
            </div>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 mb-6 border-b border-[#e0e3e6] pb-3">
        {(
          [
            { id: 'PROVIDERS', label: 'Providers & Subscriptions', icon: <ShieldCheck className="w-4 h-4" /> },
            { id: 'REPAIRS_DISPUTES', label: 'Active Repairs & Disputes', icon: <Gavel className="w-4 h-4" /> },
            { id: 'CATALOG', label: 'Standard Parts Catalog', icon: <Package className="w-4 h-4" /> },
            { id: 'GPS_HEALTH', label: 'GPS Adapter Health', icon: <Satellite className="w-4 h-4" /> },
            { id: 'AUDIT', label: 'Service Audit Log', icon: <Wrench className="w-4 h-4" /> },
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

      {loading || !data ? (
        <div className="bg-white border border-[#e0e3e6] rounded-xl p-8 text-center text-sm text-[#44474e]">
          Loading Service Connect governance queue...
        </div>
      ) : tab === 'PROVIDERS' ? (
        <div className="space-y-4">
          <div className="bg-[#eef5ff] border border-[#c4d8f8] rounded-xl p-3.5 text-xs text-[#001633] flex flex-wrap items-center justify-between gap-2">
            <div>
              <strong>2-Gate Google Maps Listing Policy:</strong> A workshop appears on Google Maps &amp; nearby truck proximity alerts{' '}
              <strong>only after</strong> both (1) Paid Active Subscription and (2) Admin KYC Approval are verified.
            </div>
          </div>

          <div className="space-y-3">
            {data.providers.map((p) => {
              const isListed = Boolean(p.mapListed);
              const isPaid = Boolean(p.paymentCompleted ?? p.subscriptionActive);
              const docCount = p.documents?.length ?? 0;
              return (
                <div
                  key={p.id}
                  className="bg-white border border-[#e0e3e6] rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-sm font-bold text-[#001633]">
                        {p.businessName}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                          isListed
                            ? 'bg-[#218653] text-white'
                            : 'bg-[#f2f4f7] text-[#44474e] border border-[#c4c6cf]'
                        }`}
                      >
                        {isListed ? 'LIVE ON GOOGLE MAPS' : 'HIDDEN FROM GOOGLE MAPS'}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                          p.approvalStatus === 'APPROVED'
                            ? 'bg-[#e6f4ec] text-[#17643d]'
                            : p.approvalStatus === 'REJECTED'
                            ? 'bg-[#ffdad6] text-[#93000a]'
                            : 'bg-[#fff3e6] text-[#9e5305]'
                        }`}
                      >
                        KYC: {p.approvalStatus}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                          isPaid
                            ? 'bg-[#d5e3ff] text-[#001633]'
                            : 'bg-[#ffdad6] text-[#93000a]'
                        }`}
                      >
                        {isPaid ? 'PAID ACTIVE' : 'UNPAID'} · {p.subscriptionPlan} ({p.subscriptionStatus})
                        {p.subscriptionValidUntil ? ` until ${formatDateIN(p.subscriptionValidUntil)}` : ''}
                      </span>
                    </div>
                    <div className="text-xs text-[#44474e]">
                      {p.ownerName} · {p.phone} · {p.city} ({p.categories.join(', ')})
                    </div>
                    <div className="text-[11px] text-[#74777f] flex flex-wrap gap-3">
                      <span className="font-mono">
                        Pin: {p.lat.toFixed(4)}° N, {p.lng.toFixed(4)}° E ({p.serviceRadiusKm} km)
                      </span>
                      <a
                        href={
                          p.googleMapsUrl ||
                          `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-[#001633] underline"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Verify on Google Maps</span>
                      </a>
                      <span>In-stock SKUs: {p.inStockCount ?? 0}</span>
                      <span>KYC Media &amp; Docs: {docCount}</span>
                    </div>
                    {(p.shopPhotoDataUrl || p.shopVideoDataUrl) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1.5">
                        {p.shopPhotoDataUrl && (
                          <img
                            src={p.shopPhotoDataUrl}
                            alt={`${p.businessName} Shop`}
                            className="w-24 h-16 object-cover rounded-lg border border-[#c4c6cf]"
                          />
                        )}
                        {p.shopVideoDataUrl && (
                          <video
                            src={p.shopVideoDataUrl}
                            controls
                            playsInline
                            className="w-40 h-20 rounded-lg bg-black border border-[#c4c6cf]"
                          />
                        )}
                      </div>
                    )}
                  </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {p.approvalStatus !== 'APPROVED' && (
                    <button
                      type="button"
                      onClick={() => void handleReviewProvider(p.id, 'APPROVED')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#218653] text-white text-xs font-semibold cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve KYC</span>
                    </button>
                  )}
                  {p.approvalStatus !== 'REJECTED' && (
                    <button
                      type="button"
                      onClick={() => void handleReviewProvider(p.id, 'REJECTED')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#f2b8b5] text-[#ba1a1a] text-xs font-semibold cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleSubscriptionAction(p.id, 'EXTEND', 90)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#c4c6cf] bg-white text-[#001633] text-xs font-semibold cursor-pointer"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    <span>+90d Active</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSubscriptionAction(p.id, 'EXPIRE')}
                    className="px-3 py-1.5 rounded-lg border border-[#e0e3e6] bg-[#f7f9fc] text-[#44474e] text-xs font-medium cursor-pointer"
                  >
                    Expire Plan
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        </div>
      ) : tab === 'REPAIRS_DISPUTES' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-[#e0e3e6] rounded-xl p-4 space-y-3">
            <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
              Repair Tickets ({data.repairs.length})
            </div>
            <div className="space-y-2 max-h-[540px] overflow-y-auto">
              {data.repairs.map((r) => (
                <div key={r.id} className="p-3 rounded-lg border border-[#e0e3e6] text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold text-[#001633]">
                      {r.code} · {r.vehicleRegNo}
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#f2f4f7]">
                      {r.status}
                    </span>
                  </div>
                  <div className="text-[#191c1e]">{r.issueSummary}</div>
                  <div className="text-[#74777f]">
                    Owner: {r.ownerName} · Workshop: {r.providerName || 'Unassigned'}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-[#e0e3e6] rounded-xl p-4 space-y-3">
            <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
              Service Connect Disputes ({data.disputes.length})
            </div>
            {data.disputes.map((d) => (
              <div key={d.id} className="p-3.5 rounded-lg border border-[#e0e3e6] space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-[#001633]">
                    {d.repairCode} · {d.vehicleRegNo}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                      d.status === 'RESOLVED'
                        ? 'bg-[#e6f4ec] text-[#17643d]'
                        : 'bg-[#ffdad6] text-[#93000a]'
                    }`}
                  >
                    {d.status}
                  </span>
                </div>
                <div className="font-semibold">{d.reason}</div>
                <p className="text-[#44474e]">{d.description}</p>
                {d.status !== 'RESOLVED' ? (
                  <div className="space-y-2 pt-2 border-t border-[#e0e3e6]">
                    <input
                      type="text"
                      value={resolutionText[d.id] || ''}
                      onChange={(e) =>
                        setResolutionText((p) => ({ ...p, [d.id]: e.target.value }))
                      }
                      placeholder="Adjudication resolution summary..."
                      className="w-full px-2.5 py-1.5 rounded border border-[#c4c6cf] text-xs"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        value={refundRupees[d.id] || ''}
                        onChange={(e) =>
                          setRefundRupees((p) => ({ ...p, [d.id]: e.target.value }))
                        }
                        placeholder="Refund ₹ (optional)"
                        className="w-36 px-2.5 py-1.5 rounded border border-[#c4c6cf] text-xs font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => void handleResolveDispute(d.id)}
                        className="px-3.5 py-1.5 rounded bg-[#001633] text-white text-xs font-semibold cursor-pointer"
                      >
                        Resolve Dispute
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="text-[#17643d] font-medium">
                    Resolved by {d.resolvedBy}: {d.resolution}
                    {d.refundAmountPaise ? ` (Refund ${formatINR(d.refundAmountPaise)})` : ''}
                  </div>
                )}
              </div>
            ))}
            {data.disputes.length === 0 && (
              <div className="py-8 text-center text-xs text-[#74777f]">
                No service disputes raised.
              </div>
            )}
          </div>
        </div>
      ) : tab === 'CATALOG' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form
            onSubmit={handleSaveCatalogSku}
            className="bg-white border border-[#e0e3e6] rounded-xl p-4 space-y-3"
          >
            <div className="text-xs font-bold uppercase tracking-[0.08em] text-[#001633]">
              Add / Update Standard Component SKU
            </div>
            <input
              type="text"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              placeholder="SKU (e.g., GWR-TYR-295)"
              className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
              required
            />
            <input
              type="text"
              value={partName}
              onChange={(e) => setPartName(e.target.value)}
              placeholder="Component Name"
              className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] text-xs"
              required
            />
            <select
              value={partCat}
              onChange={(e) => setPartCat(e.target.value as ComponentCategory)}
              className="w-full px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-xs"
            >
              <option value="BRAKES">BRAKES</option>
              <option value="ENGINE">ENGINE</option>
              <option value="CLUTCH_GEARBOX">CLUTCH_GEARBOX</option>
              <option value="TYRES_WHEELS">TYRES_WHEELS</option>
              <option value="SUSPENSION_AXLE">SUSPENSION_AXLE</option>
              <option value="ELECTRICAL">ELECTRICAL</option>
              <option value="COOLING_HVAC">COOLING_HVAC</option>
              <option value="BODY_HYDRAULIC">BODY_HYDRAULIC</option>
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                value={minRate}
                onChange={(e) => setMinRate(e.target.value)}
                placeholder="Min ₹"
                className="px-2.5 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
              />
              <input
                type="number"
                value={maxRate}
                onChange={(e) => setMaxRate(e.target.value)}
                placeholder="Max ₹"
                className="px-2.5 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
              />
              <input
                type="number"
                value={labourRate}
                onChange={(e) => setLabourRate(e.target.value)}
                placeholder="Std Labour ₹"
                className="px-2.5 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
              />
              <input
                type="number"
                value={warrantyDays}
                onChange={(e) => setWarrantyDays(e.target.value)}
                placeholder="Warranty Days"
                className="px-2.5 py-2 rounded-lg border border-[#c4c6cf] text-xs font-mono"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
            >
              Save Standard SKU
            </button>
          </form>

          <div className="lg:col-span-2 bg-white border border-[#e0e3e6] rounded-xl p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[10px] uppercase text-[#74777f] border-b border-[#e0e3e6]">
                  <th className="py-2">SKU</th>
                  <th className="py-2">Name</th>
                  <th className="py-2">Category</th>
                  <th className="py-2">Benchmark Band</th>
                  <th className="py-2">Std Labour</th>
                  <th className="py-2">Warranty</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e0e3e6]">
                {data.catalog.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2 font-mono">{c.sku}</td>
                    <td className="py-2 font-semibold text-[#001633]">{c.name}</td>
                    <td className="py-2">{c.category}</td>
                    <td className="py-2 font-mono">
                      {formatINR(c.standardRateMinPaise)} – {formatINR(c.standardRateMaxPaise)}
                    </td>
                    <td className="py-2 font-mono">{formatINR(c.standardLabourPaise)}</td>
                    <td className="py-2">{c.defaultWarrantyDays}d</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'GPS_HEALTH' ? (
        <div className="bg-white border border-[#e0e3e6] rounded-xl p-4 space-y-2">
          {data.gpsProviders.map((gp) => (
            <div
              key={gp.id}
              className="p-3 rounded-lg border border-[#e0e3e6] flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div>
                <div className="font-bold text-[#001633]">
                  {gp.companyName} · {gp.label} ({gp.providerType})
                </div>
                <div className="font-mono text-[11px] text-[#74777f]">
                  {gp.webhookEndpointPath} · Token: {gp.tokenHint || 'N/A'}
                </div>
                {gp.lastSyncStatus && <div className="text-[#44474e] mt-0.5">{gp.lastSyncStatus}</div>}
              </div>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#eef2f6] text-[#001633]">
                {gp.status}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-white border border-[#e0e3e6] rounded-xl p-4 space-y-2">
          {data.auditLogs.map((log) => (
            <div
              key={log.id}
              className="p-2.5 rounded-lg border border-[#e0e3e6] flex items-center justify-between text-xs"
            >
              <div>
                <span className="font-mono font-bold text-[#001633]">{log.action}</span> ·{' '}
                <span>{log.actorName}</span> ·{' '}
                <span className="text-[#74777f]">
                  {log.entity} ({log.entityId})
                </span>
              </div>
              <span className="text-[11px] text-[#74777f] tabular-nums">
                {formatDateTimeIN(log.createdAt)}
              </span>
            </div>
          ))}
        </div>
      )}
    </DashboardShell>
  );
}
