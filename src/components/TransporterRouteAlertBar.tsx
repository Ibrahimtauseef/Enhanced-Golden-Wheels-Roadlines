import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Bell,
  BellOff,
  BellRing,
  Check,
  MapPin,
  Navigation,
  Plus,
  Route,
  Send,
  SlidersHorizontal,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';
import {
  BROWSER_PUSH_STATUS_EVENT,
  FLEET_LOAD_MATCHED_EVENT,
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  type BrowserPushPermission,
} from '../lib/browserNotifications';
import { Link } from '../lib/router';
import {
  VEHICLE_TYPES,
  formatINR,
  type FleetAlertCoverageResponse,
  type FleetLoadMatchedEventPayload,
  type MatchedFleetVehicleSummary,
  type NotificationItem,
  type RoutePreference,
  type SavedFrequentRoute,
} from '../types';
import { LocationPicker } from './LocationPicker';
import { useToast } from './ToastContext';
import { BODY_FAMILY_FILTER_OPTIONS } from './TransporterLoadFinder';

interface MatchedBanner {
  id: string;
  loadId: string;
  code: string;
  originCity: string;
  destCity: string;
  material: string;
  weightMt: number;
  budgetPaise: number;
  reasons: string[];
  matchSource?: 'FLEET_AVAILABILITY' | 'SAVED_ROUTE' | 'BOTH';
  matchedRouteLabel?: string;
  matchedVehicles?: MatchedFleetVehicleSummary[];
  registeredSourceCity?: string;
}

export const ROUTE_PREFS_UPDATED_EVENT = 'gw:route-preferences-updated';

export function emitRoutePrefsUpdated(pref: RoutePreference) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ROUTE_PREFS_UPDATED_EVENT, { detail: pref }));
  }
}

export function TransporterRouteAlertBar() {
  const { user } = useAuth();
  const { lang } = useI18n();
  const { pushToast } = useToast();

  const [alert, setAlert] = useState<MatchedBanner | null>(null);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [prefs, setPrefs] = useState<RoutePreference | null>(null);

  const [primaryOriginCity, setPrimaryOriginCity] = useState('');
  const [primaryDestCity, setPrimaryDestCity] = useState('');
  const [selectedVehicles, setSelectedVehicles] = useState<string[]>([]);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [inAppAlertsEnabled, setInAppAlertsEnabled] = useState(true);
  const [fleetAlertsEnabled, setFleetAlertsEnabled] = useState(true);
  const [fleetPushEnabled, setFleetPushEnabled] = useState(true);
  const [fleetCoverage, setFleetCoverage] = useState<FleetAlertCoverageResponse | null>(null);
  const [testingFleetAlert, setTestingFleetAlert] = useState(false);
  const [browserPerm, setBrowserPerm] = useState<BrowserPushPermission>(() =>
    getBrowserNotificationPermission()
  );

  // Add new saved frequent route form state
  const [newOrigin, setNewOrigin] = useState('');
  const [newDest, setNewDest] = useState('');
  const [newBodyType, setNewBodyType] = useState('all');
  const [newMinWeight, setNewMinWeight] = useState('');
  const [newIncludeReturn, setNewIncludeReturn] = useState(true);
  const [newPushEnabled, setNewPushEnabled] = useState(true);

  const [addingRoute, setAddingRoute] = useState(false);
  const [mutatingRouteId, setMutatingRouteId] = useState<string | null>(null);
  const [testingAlert, setTestingAlert] = useState(false);
  const [saving, setSaving] = useState(false);

  const syncFromPref = useCallback((p: RoutePreference) => {
    setPrefs(p);
    setPrimaryOriginCity(p.primaryOriginCity || p.originCities[0] || '');
    setPrimaryDestCity(p.primaryDestCity || p.destCities[0] || '');
    setSelectedVehicles(p.vehicleTypes || []);
    setPushEnabled(Boolean(p.browserPushEnabled));
    setInAppAlertsEnabled(p.inAppAlertsEnabled !== false);
    setFleetAlertsEnabled(p.fleetAvailabilityAlertsEnabled !== false);
    setFleetPushEnabled(p.fleetAvailabilityPushEnabled !== false);
  }, []);

  const loadPreferences = useCallback(async () => {
    if (!user || user.role !== 'TRANSPORTER') return;
    try {
      const [p, cov] = await Promise.all([
        api<RoutePreference>('/transporter/route-preferences'),
        api<FleetAlertCoverageResponse>('/transporter/fleet-alert-coverage').catch(() => null),
      ]);
      syncFromPref(p);
      if (cov) setFleetCoverage(cov);
    } catch {
      // ignore initial error
    }
  }, [syncFromPref, user]);

  const loadFleetCoverage = useCallback(async () => {
    if (!user || user.role !== 'TRANSPORTER') return;
    try {
      const cov = await api<FleetAlertCoverageResponse>('/transporter/fleet-alert-coverage');
      setFleetCoverage(cov);
    } catch {
      // ignore
    }
  }, [user]);

  const checkRecentMatchNotification = useCallback(async () => {
    if (!user || user.role !== 'TRANSPORTER') return;
    try {
      const res = await api<{ items: NotificationItem[] }>('/notifications');
      const unreadMatch = res.items.find((n) => !n.read && n.category === 'MATCH');
      if (unreadMatch && unreadMatch.targetUrl.includes('/loads/')) {
        const loadId = unreadMatch.targetUrl.split('/loads/')[1]?.split('/')[0];
        if (loadId) {
          const isFleet = unreadMatch.title.toLowerCase().startsWith('fleet match');
          const titleClean = unreadMatch.title
            .replace(/^Fleet Match\s+/i, '')
            .replace(/^Matched Load\s+/i, '')
            .replace(/^Route Match:\s+/i, '');
          const [codePart, routePart] = titleClean.split(':').map((s) => s.trim());
          const [oCity, dCity] = (routePart || '').split('→').map((s) => s.trim());
          setAlert({
            id: unreadMatch.id,
            loadId,
            code: codePart || unreadMatch.title,
            originCity: oCity || 'Matched Origin',
            destCity: dCity || 'Corridor',
            material: unreadMatch.body,
            weightMt: 0,
            budgetPaise: 0,
            matchSource: isFleet ? 'FLEET_AVAILABILITY' : 'SAVED_ROUTE',
            reasons: [
              isFleet
                ? 'Matches your available fleet at registered source city'
                : 'Matches your saved frequent route',
            ],
          });
        }
      }
    } catch {
      // ignore
    }
  }, [user]);

  useEffect(() => {
    if (!user || user.role !== 'TRANSPORTER') return;
    void loadPreferences();
    void checkRecentMatchNotification();

    const onExternalUpdate = (evt: Event) => {
      const custom = evt as CustomEvent<RoutePreference | undefined>;
      if (custom.detail) {
        syncFromPref(custom.detail);
      } else {
        void loadPreferences();
      }
      void loadFleetCoverage();
    };

    const onPermissionChange = (evt: Event) => {
      const custom = evt as CustomEvent<BrowserPushPermission | undefined>;
      setBrowserPerm(custom.detail ?? getBrowserNotificationPermission());
    };

    const onFleetOrRouteMatched = (evt: Event) => {
      const payload = (evt as CustomEvent<FleetLoadMatchedEventPayload>).detail;
      if (!payload || payload.companyId !== user.companyId) return;
      const ld = payload.load;
      setAlert({
        id: payload.notificationId || `match-${ld.id}-${Date.now()}`,
        loadId: ld.id,
        code: ld.code,
        originCity: ld.originCity,
        destCity: ld.destCity,
        material: ld.material,
        weightMt: ld.weightMt,
        budgetPaise: ld.budgetPaise,
        reasons: payload.reasons || [],
        matchSource: payload.matchSource,
        matchedRouteLabel: payload.matchedRouteLabel,
        matchedVehicles: payload.matchedVehicles,
        registeredSourceCity: payload.registeredSourceCity,
      });
    };

    window.addEventListener(ROUTE_PREFS_UPDATED_EVENT, onExternalUpdate);
    window.addEventListener(BROWSER_PUSH_STATUS_EVENT, onPermissionChange);
    window.addEventListener(FLEET_LOAD_MATCHED_EVENT, onFleetOrRouteMatched);
    return () => {
      window.removeEventListener(ROUTE_PREFS_UPDATED_EVENT, onExternalUpdate);
      window.removeEventListener(BROWSER_PUSH_STATUS_EVENT, onPermissionChange);
      window.removeEventListener(FLEET_LOAD_MATCHED_EVENT, onFleetOrRouteMatched);
    };
  }, [user, loadPreferences, loadFleetCoverage, checkRecentMatchNotification, syncFromPref]);

  if (!user || user.role !== 'TRANSPORTER') return null;

  const savedRoutes: SavedFrequentRoute[] = prefs?.savedRoutes ?? [];
  const activeSavedRoutes = savedRoutes.filter((r) => r.alertsEnabled);
  const pushRoutesCount = activeSavedRoutes.filter((r) => r.pushEnabled).length;
  const eligibleFleetCount = fleetCoverage?.eligibleVehiclesCount ?? 0;
  const monitoredSourceCities = fleetCoverage?.monitoredSourceCities ?? [];

  const toggleVehicleItem = (value: string) => {
    setSelectedVehicles((prev) =>
      prev.includes(value) ? prev.filter((x) => x !== value) : [...prev, value]
    );
  };

  const enableBrowserPush = async () => {
    const state = getBrowserNotificationPermission();
    setBrowserPerm(state);
    if (state === 'unsupported') {
      pushToast('Browser notifications are unavailable in this preview frame; live top-bar alerts stay active.', 'info');
      return;
    }
    const perm = await requestBrowserNotificationPermission();
    setBrowserPerm(perm);
    if (perm === 'granted') {
      setPushEnabled(true);
      setFleetPushEnabled(true);
      try {
        const updated = await api<RoutePreference>('/transporter/route-preferences', {
          method: 'PUT',
          body: JSON.stringify({
            primaryOriginCity: primaryOriginCity.trim(),
            primaryDestCity: primaryDestCity.trim(),
            originCities: prefs?.originCities ?? [],
            destCities: prefs?.destCities ?? [],
            vehicleTypes: selectedVehicles,
            browserPushEnabled: true,
            inAppAlertsEnabled,
            fleetAvailabilityAlertsEnabled: fleetAlertsEnabled,
            fleetAvailabilityPushEnabled: true,
            savedRoutes,
          }),
        });
        syncFromPref(updated);
        emitRoutePrefsUpdated(updated);
        pushToast('Browser push notifications enabled for fleet availability and saved routes.', 'success');
      } catch {
        pushToast('Browser push permission granted.', 'success');
      }
    } else if (perm === 'denied') {
      setPushEnabled(false);
      pushToast('Browser notification permission blocked in browser settings; in-app alerts remain active.', 'info');
    } else {
      pushToast('Browser notification permission dismissed; click Allow Browser Push when ready.', 'info');
    }
  };

  const handleAddSavedRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    const o = newOrigin.trim();
    const d = newDest.trim();
    if (!o || !d) {
      pushToast('Select both source and destination cities for the frequent route.', 'error');
      return;
    }
    if (o.toLowerCase() === d.toLowerCase()) {
      pushToast('Source and destination must be different cities.', 'error');
      return;
    }
    setAddingRoute(true);
    try {
      const res = await api<{ pref: RoutePreference; route: SavedFrequentRoute }>(
        '/transporter/saved-routes',
        {
          method: 'POST',
          body: JSON.stringify({
            originCity: o,
            destCity: d,
            alertsEnabled: true,
            pushEnabled: newPushEnabled,
            includeReturnRoute: newIncludeReturn,
            vehicleTypes: newBodyType !== 'all' ? [newBodyType] : [],
            minWeightMt: Number(newMinWeight) > 0 ? Number(newMinWeight) : undefined,
          }),
        }
      );
      syncFromPref(res.pref);
      emitRoutePrefsUpdated(res.pref);
      setNewOrigin('');
      setNewDest('');
      setNewBodyType('all');
      setNewMinWeight('');
      pushToast(`Saved alert for ${o} → ${d}.`, 'success');

      if (newPushEnabled && getBrowserNotificationPermission() === 'default') {
        void requestBrowserNotificationPermission().then((perm) => setBrowserPerm(perm));
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setAddingRoute(false);
    }
  };

  const handlePatchSavedRoute = async (
    routeId: string,
    patch: Partial<Pick<SavedFrequentRoute, 'alertsEnabled' | 'pushEnabled' | 'includeReturnRoute'>>
  ) => {
    setMutatingRouteId(routeId);
    try {
      const res = await api<{ pref: RoutePreference; route: SavedFrequentRoute }>(
        `/transporter/saved-routes/${routeId}`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }
      );
      syncFromPref(res.pref);
      emitRoutePrefsUpdated(res.pref);
      if (patch.pushEnabled && getBrowserNotificationPermission() === 'default') {
        void requestBrowserNotificationPermission().then((perm) => setBrowserPerm(perm));
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setMutatingRouteId(null);
    }
  };

  const handleDeleteSavedRoute = async (route: SavedFrequentRoute) => {
    setMutatingRouteId(route.id);
    try {
      const updated = await api<RoutePreference>(`/transporter/saved-routes/${route.id}`, {
        method: 'DELETE',
      });
      syncFromPref(updated);
      emitRoutePrefsUpdated(updated);
      pushToast(`Removed ${route.originCity} → ${route.destCity} route alert.`, 'info');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setMutatingRouteId(null);
    }
  };

  const handleSendTestAlert = async (routeId?: string) => {
    setTestingAlert(true);
    try {
      await api('/transporter/route-alerts/test', {
        method: 'POST',
        body: JSON.stringify({ routeId }),
      });
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setTestingAlert(false);
    }
  };

  const handleSendTestFleetAlert = async (vehicleId?: string) => {
    setTestingFleetAlert(true);
    try {
      await api('/transporter/fleet-alerts/test', {
        method: 'POST',
        body: JSON.stringify({ vehicleId }),
      });
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setTestingFleetAlert(false);
    }
  };

  const savePrefs = async (overrides?: {
    fleetAvailabilityAlertsEnabled?: boolean;
    fleetAvailabilityPushEnabled?: boolean;
    closeModal?: boolean;
  }) => {
    setSaving(true);
    const nextFleetAlerts = overrides?.fleetAvailabilityAlertsEnabled ?? fleetAlertsEnabled;
    const nextFleetPush = overrides?.fleetAvailabilityPushEnabled ?? fleetPushEnabled;
    try {
      const updated = await api<RoutePreference>('/transporter/route-preferences', {
        method: 'PUT',
        body: JSON.stringify({
          primaryOriginCity: primaryOriginCity.trim(),
          primaryDestCity: primaryDestCity.trim(),
          originCities: prefs?.originCities ?? [],
          destCities: prefs?.destCities ?? [],
          vehicleTypes: selectedVehicles,
          browserPushEnabled: pushEnabled,
          inAppAlertsEnabled,
          fleetAvailabilityAlertsEnabled: nextFleetAlerts,
          fleetAvailabilityPushEnabled: nextFleetPush,
          savedRoutes,
        }),
      });
      syncFromPref(updated);
      emitRoutePrefsUpdated(updated);
      void loadFleetCoverage();
      if (overrides?.closeModal !== false) {
        setPrefsOpen(false);
      }
      pushToast('Fleet availability & route alert preferences saved.', 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const quickVehicles = VEHICLE_TYPES.slice(-6);
  const routeSummaryText =
    activeSavedRoutes.length > 0
      ? activeSavedRoutes
          .slice(0, 3)
          .map((r) => `${r.originCity} → ${r.destCity}`)
          .join(' · ') +
        (activeSavedRoutes.length > 3 ? ` +${activeSavedRoutes.length - 3} more` : '')
      : prefs?.primaryOriginCity && prefs?.primaryDestCity
      ? `${prefs.primaryOriginCity} → ${prefs.primaryDestCity}`
      : 'No frequent routes saved yet';

  return (
    <div className="no-print space-y-2 mb-5">
      {/* Persistent compact Fleet & Saved Route Alerts Strip */}
      <div className="bg-[#f2f4f7] border border-[#c4c6cf] rounded-lg px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[#001633] min-w-0">
          <BellRing className="w-4 h-4 text-[#da7912] shrink-0" aria-hidden="true" />
          <span className="font-semibold whitespace-nowrap">
            {lang === 'hi'
              ? `फ्रीक्वेंट रूट (${activeSavedRoutes.length}) · फ्लीट पुश (${eligibleFleetCount}):`
              : `Fleet & Route Alerts (${eligibleFleetCount} truck${eligibleFleetCount === 1 ? '' : 's'} · ${activeSavedRoutes.length} route${activeSavedRoutes.length === 1 ? '' : 's'}):`}
          </span>
          <span className="text-[#44474e] truncate">
            {monitoredSourceCities.length > 0
              ? `Source hubs: ${monitoredSourceCities.slice(0, 3).join(', ')}${monitoredSourceCities.length > 3 ? ` +${monitoredSourceCities.length - 3}` : ''}`
              : routeSummaryText}
          </span>
          <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
          <span
            className={`font-medium whitespace-nowrap ${
              browserPerm === 'granted' && (fleetPushEnabled || pushRoutesCount > 0)
                ? 'text-[#218653]'
                : 'text-[#3e608b]'
            }`}
          >
            {browserPerm === 'granted' && (fleetPushEnabled || pushRoutesCount > 0)
              ? `Browser Push Active`
              : fleetAlertsEnabled || pushRoutesCount > 0
              ? 'In-App Alerts Active'
              : 'Alerts Paused'}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {browserPerm === 'default' && (
            <button
              type="button"
              onClick={() => void enableBrowserPush()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#fff3e6] border border-[#da7912]/40 hover:bg-[#ffe8cf] text-[11px] font-semibold text-[#9b5000] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Bell className="w-3 h-3" />
              <span>Enable Push</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setBrowserPerm(getBrowserNotificationPermission());
              void loadFleetCoverage();
              setPrefsOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white border border-[#c4c6cf] hover:bg-[#e6e8eb] text-[11px] font-semibold text-[#001633] cursor-pointer whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>
              {lang === 'hi' ? 'फ्लीट व रूट अलर्ट' : 'Manage Alerts'}
            </span>
          </button>
        </div>
      </div>

      {/* Live Matched Load Top-Bar Alert Banner */}
      {alert && inAppAlertsEnabled && (
        <div
          role="status"
          className="bg-[#001633] text-white border border-[#3e608b] rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-md"
        >
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#ffb77d]">
                {alert.matchedVehicles && alert.matchedVehicles.length > 0
                  ? lang === 'hi'
                    ? 'फ्लीट उपलब्धता मैच'
                    : `Fleet Match · ${alert.registeredSourceCity || alert.originCity}`
                  : lang === 'hi'
                  ? 'नया रूट मैच लोड'
                  : 'New Route Match'}
              </span>
              <span aria-hidden="true" className="text-[#3e608b]">·</span>
              <span className="font-mono text-xs font-bold text-[#afc7f3]">{alert.code}</span>
              <span aria-hidden="true" className="text-[#3e608b]">·</span>
              <span className="text-sm font-bold inline-flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-[#ffb77d] shrink-0" />
                {alert.originCity} → {alert.destCity}
              </span>
            </div>
            <div className="text-xs text-[#d5e3ff] flex flex-wrap items-center gap-x-2 gap-y-0.5">
              {alert.matchedVehicles && alert.matchedVehicles.length > 0 && (
                <span className="inline-flex items-center gap-1 font-mono font-bold text-[#a7dec0]">
                  <Truck className="w-3.5 h-3.5 shrink-0" />
                  {alert.matchedVehicles.map((v) => v.regNo).slice(0, 2).join(', ')}
                  {alert.matchedVehicles.length > 2 ? ` +${alert.matchedVehicles.length - 2}` : ''}
                </span>
              )}
              <span>{alert.material}</span>
              {alert.weightMt > 0 && <span className="tabular-nums">· {alert.weightMt} MT</span>}
              {alert.budgetPaise > 0 && (
                <span className="font-mono font-semibold text-white tabular-nums">
                  · Est. {formatINR(alert.budgetPaise)}
                </span>
              )}
              {alert.reasons[0] && (
                <span className="text-[#afc7f3]">· {alert.reasons[0]}</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              to={`/loads/${alert.loadId}/negotiate`}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#da7912] hover:bg-[#b55f06] text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>{lang === 'hi' ? 'बोली लगाएं' : 'View & Bid Now'}</span>
            </Link>
            <button
              type="button"
              onClick={() => setAlert(null)}
              aria-label="Dismiss route alert"
              className="p-2 rounded-lg bg-[#102b4e] hover:bg-[#1a3a66] text-[#d5e3ff] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Saved Frequent Routes & Fleet Push Alerts Modal */}
      {prefsOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#001633]/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Fleet Availability and Frequent Route Push Alerts"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPrefsOpen(false);
          }}
        >
          <div className="bg-white border border-[#e0e3e6] rounded-xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#001633]">
                  {lang === 'hi'
                    ? 'फ्लीट उपलब्धता व रूट पुश अलर्ट'
                    : 'Fleet Availability & Route Push Alerts'}
                </h3>
                <p className="text-xs text-[#44474e]">
                  Receive instant browser push notifications when newly posted loads match your available trucks at their registered source city or saved freight routes.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPrefsOpen(false)}
                aria-label="Close route alerts modal"
                className="p-2 rounded-lg hover:bg-[#eceef1] text-[#44474e] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-6 text-xs">
              {/* 1. Notification Channels & Browser Push Status */}
              <div className="pb-5 border-b border-[#e0e3e6] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-[#001633] text-sm">
                      Push &amp; Real-Time Alert Delivery
                    </div>
                    <div className="text-xs text-[#44474e] mt-0.5">
                      Browser Permission:{' '}
                      <strong className="text-[#001633]">
                        {browserPerm === 'granted'
                          ? 'Granted (OS Push Active)'
                          : browserPerm === 'denied'
                          ? 'Blocked in Browser / Frame'
                          : browserPerm === 'unsupported'
                          ? 'Not Supported in Frame'
                          : 'Not Requested Yet'}
                      </strong>
                      <span aria-hidden="true"> · </span>
                      <span>Top-Bar &amp; Notification Bell always active</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void enableBrowserPush()}
                      className={`h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                        browserPerm === 'granted' && (pushEnabled || fleetPushEnabled)
                          ? 'bg-[#e6f4ec] border border-[#218653]/30 text-[#218653]'
                          : 'bg-[#001633] text-white hover:bg-[#102b4e]'
                      }`}
                    >
                      <Bell className="w-3.5 h-3.5" />
                      <span>
                        {browserPerm === 'granted' && (pushEnabled || fleetPushEnabled)
                          ? 'Browser Push Ready'
                          : 'Allow Browser Push'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleSendTestFleetAlert()}
                      disabled={testingFleetAlert}
                      className="h-9 px-3 rounded-lg border border-[#3e608b] bg-[#f7f9fc] hover:bg-[#eceef1] text-xs font-semibold text-[#001633] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                    >
                      <Truck className="w-3.5 h-3.5 text-[#da7912]" />
                      <span>{testingFleetAlert ? 'Sending...' : 'Test Fleet Push'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleSendTestAlert()}
                      disabled={testingAlert}
                      className="h-9 px-3 rounded-lg border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-xs font-semibold text-[#001633] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                    >
                      <Send className="w-3.5 h-3.5 text-[#3e608b]" />
                      <span>{testingAlert ? 'Sending...' : 'Test Route Alert'}</span>
                    </button>
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-[#191c1e] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={inAppAlertsEnabled}
                    onChange={(e) => setInAppAlertsEnabled(e.target.checked)}
                    className="w-4 h-4 rounded border-[#c4c6cf] accent-[#001633]"
                  />
                  <span>Show live top-bar load match banner when a fleet truck or saved route matches</span>
                </label>
              </div>

              {/* 1B. Fleet Availability at Registered Source Location */}
              <div className="pb-5 border-b border-[#e0e3e6] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-[#001633] text-sm flex items-center gap-1.5">
                      <Truck className="w-4 h-4 text-[#3e608b]" />
                      <span>Fleet Availability Source-Location Push</span>
                    </div>
                    <p className="text-[11px] text-[#44474e] mt-0.5">
                      Automatically matches newly published loads to your KYC-approved, available trucks registered at that origin city.
                    </p>
                  </div>
                  <span className="text-[11px] font-semibold text-[#001633] tabular-nums">
                    {eligibleFleetCount} of {fleetCoverage?.totalVehiclesCount ?? 0} trucks monitored
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <label className="inline-flex items-center gap-2 text-xs text-[#191c1e] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fleetAlertsEnabled}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setFleetAlertsEnabled(checked);
                        void savePrefs({ fleetAvailabilityAlertsEnabled: checked, closeModal: false });
                      }}
                      className="w-4 h-4 rounded border-[#c4c6cf] accent-[#001633]"
                    />
                    <span>Alert for available trucks at source city</span>
                  </label>

                  <label className="inline-flex items-center gap-2 text-xs text-[#191c1e] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fleetPushEnabled}
                      disabled={!fleetAlertsEnabled}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setFleetPushEnabled(checked);
                        if (checked && getBrowserNotificationPermission() === 'default') {
                          void requestBrowserNotificationPermission().then((perm) => setBrowserPerm(perm));
                        }
                        void savePrefs({ fleetAvailabilityPushEnabled: checked, closeModal: false });
                      }}
                      className="w-4 h-4 rounded border-[#c4c6cf] accent-[#001633]"
                    />
                    <span>Push browser notification on fleet match</span>
                  </label>
                </div>

                {fleetCoverage && fleetCoverage.items.length > 0 && (
                  <div className="border border-[#e0e3e6] rounded-lg divide-y divide-[#e0e3e6] max-h-48 overflow-y-auto">
                    {fleetCoverage.items.map((item) => (
                      <div
                        key={item.vehicleId}
                        className="px-3 py-2.5 bg-white flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-[#001633]">{item.regNo}</span>
                            <span className="text-[11px] text-[#44474e]">
                              {item.category} · {item.capacityMt} MT
                            </span>
                          </div>
                          <div className="text-[11px] text-[#44474e] mt-0.5">
                            Source:{' '}
                            <strong className="text-[#001633]">{item.registeredSourceCity}</strong>
                            {item.preferredDest ? ` → Prefers ${item.preferredDest}` : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {item.eligibleForAlerts ? (
                            <>
                              <span className="text-[11px] font-semibold text-[#218653] tabular-nums">
                                Active · {item.matchingOpenLoadsCount} open load{item.matchingOpenLoadsCount === 1 ? '' : 's'}
                              </span>
                              <button
                                type="button"
                                disabled={testingFleetAlert}
                                onClick={() => void handleSendTestFleetAlert(item.vehicleId)}
                                className="px-2 py-1 rounded border border-[#c4c6cf] hover:bg-[#f2f4f7] text-[11px] font-semibold text-[#001633] cursor-pointer"
                              >
                                Test
                              </button>
                            </>
                          ) : (
                            <span className="text-[11px] font-medium text-[#74777f]">
                              Paused ({item.ineligibleReason})
                            </span>
                          )}
                          <Link
                            to={`/transporter/vehicles/${item.vehicleId}`}
                            onClick={() => setPrefsOpen(false)}
                            className="text-[11px] font-semibold text-[#3e608b] hover:underline"
                          >
                            Edit
                          </Link>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 2. Add New Frequent Route Alert */}
              <form onSubmit={handleAddSavedRoute} className="pb-5 border-b border-[#e0e3e6] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-[#001633] text-sm">
                    Add a Frequent Route Alert
                  </div>
                  <span className="text-[11px] text-[#44474e]">
                    Pan-India states, districts &amp; HQs supported
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-5">
                    <LocationPicker
                      id="new-saved-route-origin"
                      label="Source City / District"
                      value={newOrigin}
                      onChange={setNewOrigin}
                      placeholder="Search origin city or district..."
                      compact
                    />
                  </div>
                  <div className="hidden sm:flex sm:col-span-2 justify-center pb-1">
                    <button
                      type="button"
                      onClick={() => {
                        setNewOrigin(newDest);
                        setNewDest(newOrigin);
                      }}
                      title="Swap source and destination"
                      aria-label="Swap source and destination"
                      className="h-9 w-9 rounded-lg border border-[#c4c6cf] bg-[#f7f9fc] hover:border-[#001633] flex items-center justify-center text-[#3e608b] cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="sm:col-span-5">
                    <LocationPicker
                      id="new-saved-route-dest"
                      label="Destination City / District"
                      value={newDest}
                      onChange={setNewDest}
                      placeholder="Search destination city or district..."
                      compact
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-6">
                    <label
                      htmlFor="new-saved-route-body"
                      className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1"
                    >
                      Truck Body Filter (Optional)
                    </label>
                    <select
                      id="new-saved-route-body"
                      value={newBodyType}
                      onChange={(e) => setNewBodyType(e.target.value)}
                      className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] bg-white text-xs text-[#191c1e]"
                    >
                      {BODY_FAMILY_FILTER_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="new-saved-route-weight"
                      className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#44474e] mb-1"
                    >
                      Min Weight (MT)
                    </label>
                    <input
                      id="new-saved-route-weight"
                      type="number"
                      min={0}
                      max={60}
                      value={newMinWeight}
                      onChange={(e) => setNewMinWeight(e.target.value)}
                      placeholder="Any"
                      className="w-full h-9 px-2.5 rounded border border-[#c4c6cf] bg-white text-xs text-[#191c1e] tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <button
                      type="submit"
                      disabled={addingRoute}
                      className="w-full h-9 px-3 rounded-lg bg-[#001633] hover:bg-[#102b4e] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{addingRoute ? 'Saving...' : 'Add Route Alert'}</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs text-[#191c1e] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newIncludeReturn}
                      onChange={(e) => setNewIncludeReturn(e.target.checked)}
                      className="w-4 h-4 rounded border-[#c4c6cf] accent-[#001633]"
                    />
                    <span>Also alert on return loads (Destination → Source)</span>
                  </label>

                  <label className="inline-flex items-center gap-2 text-xs text-[#191c1e] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newPushEnabled}
                      onChange={(e) => setNewPushEnabled(e.target.checked)}
                      className="w-4 h-4 rounded border-[#c4c6cf] accent-[#001633]"
                    />
                    <span>Enable browser push alert for this route</span>
                  </label>
                </div>
              </form>

              {/* 3. Saved Frequent Routes List */}
              <div className="pb-5 border-b border-[#e0e3e6] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-[#001633] text-sm">
                    Your Saved Frequent Routes ({savedRoutes.length})
                  </div>
                  <span className="text-[11px] text-[#44474e] tabular-nums">
                    {activeSavedRoutes.length} active · {pushRoutesCount} with OS push
                  </span>
                </div>

                {savedRoutes.length === 0 ? (
                  <div className="py-6 text-center text-xs text-[#44474e]">
                    No frequent routes saved yet. Add a corridor above or click &ldquo;Save Route Alert&rdquo; while searching loads.
                  </div>
                ) : (
                  <div className="divide-y divide-[#e0e3e6] border border-[#e0e3e6] rounded-lg overflow-hidden">
                    {savedRoutes.map((route) => {
                      const busy = mutatingRouteId === route.id;
                      const bodyLabel =
                        route.vehicleTypes && route.vehicleTypes.length > 0
                          ? BODY_FAMILY_FILTER_OPTIONS.find(
                              (o) => o.value === route.vehicleTypes?.[0]
                            )?.label || route.vehicleTypes.join(', ')
                          : 'All body types';
                      return (
                        <div
                          key={route.id}
                          className="p-3.5 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-semibold text-sm text-[#001633]">
                                {route.originCity} → {route.destCity}
                              </span>
                              <span aria-hidden="true" className="text-[#9fa3ab]">·</span>
                              <span
                                className={`text-[11px] font-semibold ${
                                  route.alertsEnabled ? 'text-[#218653]' : 'text-[#74777f]'
                                }`}
                              >
                                {route.alertsEnabled ? 'Alerts Active' : 'Alerts Paused'}
                              </span>
                            </div>
                            <div className="text-[11px] text-[#44474e] flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                              <span>{bodyLabel}</span>
                              {route.minWeightMt && route.minWeightMt > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>Min {route.minWeightMt} MT</span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span>
                                {route.includeReturnRoute
                                  ? 'Includes return corridor'
                                  : 'One-way only'}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handlePatchSavedRoute(route.id, {
                                  alertsEnabled: !route.alertsEnabled,
                                })
                              }
                              className={`h-8 px-2.5 rounded border text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                                route.alertsEnabled
                                  ? 'border-[#218653]/40 bg-[#e6f4ec] text-[#218653]'
                                  : 'border-[#c4c6cf] bg-[#f2f4f7] text-[#44474e]'
                              }`}
                            >
                              {route.alertsEnabled ? 'Alerts: On' : 'Alerts: Paused'}
                            </button>

                            <button
                              type="button"
                              disabled={busy || !route.alertsEnabled}
                              onClick={() =>
                                void handlePatchSavedRoute(route.id, {
                                  pushEnabled: !route.pushEnabled,
                                })
                              }
                              className={`h-8 px-2.5 rounded border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                                route.pushEnabled && route.alertsEnabled
                                  ? 'border-[#001633] bg-[#001633] text-white'
                                  : 'border-[#c4c6cf] bg-white text-[#44474e]'
                              }`}
                            >
                              {route.pushEnabled ? (
                                <Bell className="w-3 h-3" />
                              ) : (
                                <BellOff className="w-3 h-3" />
                              )}
                              <span>{route.pushEnabled ? 'Push: On' : 'Push: Off'}</span>
                            </button>

                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handlePatchSavedRoute(route.id, {
                                  includeReturnRoute: !route.includeReturnRoute,
                                })
                              }
                              className={`h-8 px-2.5 rounded border text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                                route.includeReturnRoute
                                  ? 'border-[#3e608b] bg-[#f7f9fc] text-[#001633]'
                                  : 'border-[#c4c6cf] bg-white text-[#74777f]'
                              }`}
                            >
                              {route.includeReturnRoute ? 'Return: On' : 'Return: Off'}
                            </button>

                            <Link
                              to={`/transporter/loads?origin=${encodeURIComponent(
                                route.originCity
                              )}&dest=${encodeURIComponent(route.destCity)}`}
                              onClick={() => setPrefsOpen(false)}
                              className="h-8 px-2.5 rounded border border-[#c4c6cf] bg-white hover:bg-[#f2f4f7] text-[11px] font-semibold text-[#001633] inline-flex items-center whitespace-nowrap"
                            >
                              View Loads
                            </Link>

                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDeleteSavedRoute(route)}
                              aria-label={`Remove ${route.originCity} to ${route.destCity} alert`}
                              className="h-8 w-8 rounded border border-[#c4c6cf] bg-white hover:bg-[#ffdad6]/40 text-[#74777f] hover:text-[#ba1a1a] inline-flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 4. Primary Operating Route & Preferred Fleet Body Types */}
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 font-bold text-[#001633] text-sm">
                    <Route className="w-4 h-4 text-[#3e608b]" />
                    <span>Primary Operating Corridor</span>
                  </div>
                  <p className="text-[11px] text-[#44474e]">
                    Default corridor used to rank load recommendations when opening your dashboard.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <LocationPicker
                      id="pref-primary-origin"
                      label="Main Source City (From)"
                      value={primaryOriginCity}
                      onChange={setPrimaryOriginCity}
                      compact
                    />
                    <LocationPicker
                      id="pref-primary-dest"
                      label="Main Destination City (To)"
                      value={primaryDestCity}
                      onChange={setPrimaryDestCity}
                      compact
                    />
                  </div>
                </div>

                <div>
                  <div className="font-bold uppercase tracking-[0.06em] text-[#44474e] mb-2">
                    Preferred Fleet Body Types
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {quickVehicles.map((vt) => {
                      const active = selectedVehicles.includes(vt);
                      return (
                        <button
                          key={vt}
                          type="button"
                          onClick={() => toggleVehicleItem(vt)}
                          className={`px-2.5 py-1.5 rounded border text-xs font-medium cursor-pointer ${
                            active
                              ? 'bg-[#001633] border-[#001633] text-white'
                              : 'bg-white border-[#c4c6cf] text-[#44474e]'
                          }`}
                        >
                          {vt}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPrefsOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#44474e] cursor-pointer whitespace-nowrap"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => void savePrefs()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : 'Save Preferences'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
