import { useCallback, useEffect, useState } from 'react';
import { BellRing, Check, MapPin, Navigation, Route, SlidersHorizontal, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { api } from '../lib/api';
import { Link } from '../lib/router';
import { INDIAN_CITIES, VEHICLE_TYPES, formatINR, type Load, type NotificationItem, type RoutePreference } from '../types';
import { CitySelect } from './CitySelect';
import { useToast } from './ToastContext';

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
  const [selectedOrigins, setSelectedOrigins] = useState<string[]>([]);
  const [selectedDests, setSelectedDests] = useState<string[]>([]);
  const [selectedVehicles, setSelectedVehicles] = useState<string[]>([]);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadPreferences = useCallback(async () => {
    if (!user || user.role !== 'TRANSPORTER') return;
    try {
      const p = await api<RoutePreference>('/transporter/route-preferences');
      setPrefs(p);
      setPrimaryOriginCity(p.primaryOriginCity || p.originCities[0] || '');
      setPrimaryDestCity(p.primaryDestCity || p.destCities[0] || '');
      setSelectedOrigins(p.originCities);
      setSelectedDests(p.destCities);
      setSelectedVehicles(p.vehicleTypes);
      setPushEnabled(p.browserPushEnabled);
    } catch {
      // ignore initial error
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
          setAlert({
            id: unreadMatch.id,
            loadId,
            code: unreadMatch.title.replace('Route Match: ', ''),
            originCity: unreadMatch.body.split('→')[0]?.trim() || 'Matched Origin',
            destCity: unreadMatch.body.split('→')[1]?.split('(')[0]?.trim() || 'Corridor',
            material: unreadMatch.body,
            weightMt: 0,
            budgetPaise: 0,
            reasons: ['Matches your saved route & fleet corridor'],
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

    const es = new EventSource('/api/events');
    const onMatched = (evt: MessageEvent) => {
      try {
        const payload = JSON.parse(evt.data) as {
          load: Load;
          companyId: string;
          reasons: string[];
        };
        if (payload.companyId !== user.companyId) return;
        const ld = payload.load;
        setAlert({
          id: `match-${ld.id}`,
          loadId: ld.id,
          code: ld.code,
          originCity: ld.originCity,
          destCity: ld.destCity,
          material: ld.material,
          weightMt: ld.weightMt,
          budgetPaise: ld.budgetPaise,
          reasons: payload.reasons || [],
        });

        if (
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          new Notification(`New Route Match: ${ld.code}`, {
            body: `${ld.originCity} → ${ld.destCity} · ${ld.material} (${ld.weightMt} MT)`,
          });
        }
      } catch {
        // ignore parse errors
      }
    };

    es.addEventListener('load:matched', onMatched as EventListener);
    return () => {
      es.removeEventListener('load:matched', onMatched as EventListener);
      es.close();
    };
  }, [user, loadPreferences, checkRecentMatchNotification]);

  if (!user || user.role !== 'TRANSPORTER') return null;

  const toggleItem = (list: string[], setter: (v: string[]) => void, value: string) => {
    setter(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
  };

  const enableBrowserPush = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      pushToast('Browser notifications are not supported in this frame.', 'error');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm === 'granted') {
        setPushEnabled(true);
        pushToast('Real-time browser push alerts enabled for matched routes.', 'success');
      } else {
        setPushEnabled(false);
        pushToast('Notification permission declined; top-bar alerts remain active.', 'info');
      }
    } catch {
      pushToast('Browser push permission blocked by browser settings.', 'info');
    }
  };

  const savePrefs = async () => {
    setSaving(true);
    try {
      const updated = await api<RoutePreference>('/transporter/route-preferences', {
        method: 'PUT',
        body: JSON.stringify({
          primaryOriginCity: primaryOriginCity.trim(),
          primaryDestCity: primaryDestCity.trim(),
          originCities: selectedOrigins,
          destCities: selectedDests,
          vehicleTypes: selectedVehicles,
          browserPushEnabled: pushEnabled,
        }),
      });
      setPrefs(updated);
      setPrimaryOriginCity(updated.primaryOriginCity || '');
      setPrimaryDestCity(updated.primaryDestCity || '');
      setSelectedOrigins(updated.originCities);
      setSelectedDests(updated.destCities);
      setPrefsOpen(false);
      pushToast('Route alert preferences & primary corridor saved.', 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const quickCities = INDIAN_CITIES.slice(0, 14);
  const quickVehicles = VEHICLE_TYPES.slice(-6);

  return (
    <div className="no-print space-y-2 mb-5">
      {/* Persistent compact Route Alerts Strip */}
      <div className="bg-[#f2f4f7] border border-[#c4c6cf] rounded-lg px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-[#001633] min-w-0">
          <BellRing className="w-4 h-4 text-[#da7912] shrink-0" />
          {prefs?.primaryOriginCity && prefs?.primaryDestCity && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#d5e3ff]/65 border border-[#afc7f3] text-[11px] font-bold text-[#001633] shrink-0">
              <Route className="w-3 h-3 text-[#3e608b]" />
              <span>
                Main Route: {prefs.primaryOriginCity} → {prefs.primaryDestCity}
              </span>
            </span>
          )}
          <span className="font-semibold">
            {lang === 'hi' ? 'लाइव रूट अलर्ट सक्रिय:' : 'Live Route Alerts:'}
          </span>
          <span className="text-[#44474e] truncate">
            {prefs && prefs.originCities.length > 0
              ? `${prefs.originCities.join(', ')} → ${prefs.destCities.join(', ') || 'Any'}`
              : 'All major corridors'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setPrefsOpen(true)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white border border-[#c4c6cf] hover:bg-[#e6e8eb] text-[11px] font-semibold text-[#001633] cursor-pointer shrink-0"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>{lang === 'hi' ? 'रूट अलर्ट सेट करें' : 'Configure Route Alerts'}</span>
        </button>
      </div>

      {/* Live Matched Load Top-Bar Alert Banner */}
      {alert && (
        <div
          role="status"
          className="bg-[#001633] text-white border border-[#3e608b] rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-md"
        >
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded bg-[#da7912] text-white text-[10px] font-bold uppercase tracking-wider">
                {lang === 'hi' ? 'नया रूट मैच लोड' : 'New Route Match'}
              </span>
              <span className="font-mono text-xs font-bold text-[#afc7f3]">{alert.code}</span>
              <span className="text-sm font-bold flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-[#ffb77d]" />
                {alert.originCity} → {alert.destCity}
              </span>
            </div>
            <div className="text-xs text-[#d5e3ff] flex flex-wrap items-center gap-2">
              <span>{alert.material}</span>
              {alert.weightMt > 0 && <span>· {alert.weightMt} MT</span>}
              {alert.budgetPaise > 0 && (
                <span className="font-mono font-semibold text-white">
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
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#da7912] hover:bg-[#b55f06] text-white text-xs font-semibold"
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

      {/* Route Preferences Modal */}
      {prefsOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#001633]/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Configure Route Alert Preferences"
        >
          <div className="bg-white border border-[#e0e3e6] rounded-xl max-w-xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-[#001633]">
                  {lang === 'hi' ? 'रूट और लोड अलर्ट प्राथमिकताएं' : 'Route & Push Alert Preferences'}
                </h3>
                <p className="text-xs text-[#44474e]">
                  Trigger instant top-bar & browser push alerts when factories post matching loads.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPrefsOpen(false)}
                className="p-1.5 rounded hover:bg-[#eceef1] text-[#44474e] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="p-3.5 rounded-lg bg-[#f7f9fc] border border-[#afc7f3] space-y-2.5">
                <div className="flex items-center gap-1.5 font-bold uppercase tracking-[0.06em] text-[#001633]">
                  <Route className="w-3.5 h-3.5 text-[#3e608b]" />
                  <span>Primary Truck Operating Route (Source → Destination)</span>
                </div>
                <p className="text-[11px] text-[#44474e]">
                  Clarifies the main corridor your fleet runs so load suggestions and return-load
                  predictions rank this route first.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <CitySelect
                    id="pref-primary-origin"
                    label="Main Source City (From)"
                    value={primaryOriginCity}
                    onChange={setPrimaryOriginCity}
                    allowCustom
                    compact
                  />
                  <CitySelect
                    id="pref-primary-dest"
                    label="Main Destination City (To)"
                    value={primaryDestCity}
                    onChange={setPrimaryDestCity}
                    allowCustom
                    compact
                  />
                </div>
              </div>

              <div>
                <div className="font-bold uppercase tracking-[0.06em] text-[#44474e] mb-2">
                  Additional Alert Origin Cities
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {quickCities.map((city) => {
                    const active = selectedOrigins.includes(city);
                    return (
                      <button
                        key={city}
                        type="button"
                        onClick={() => toggleItem(selectedOrigins, setSelectedOrigins, city)}
                        className={`px-2.5 py-1 rounded border text-xs font-medium cursor-pointer ${
                          active
                            ? 'bg-[#001633] border-[#001633] text-white'
                            : 'bg-white border-[#c4c6cf] text-[#44474e]'
                        }`}
                      >
                        {city}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="font-bold uppercase tracking-[0.06em] text-[#44474e] mb-2">
                  Preferred Destination Cities
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {quickCities.map((city) => {
                    const active = selectedDests.includes(city);
                    return (
                      <button
                        key={city}
                        type="button"
                        onClick={() => toggleItem(selectedDests, setSelectedDests, city)}
                        className={`px-2.5 py-1 rounded border text-xs font-medium cursor-pointer ${
                          active
                            ? 'bg-[#001633] border-[#001633] text-white'
                            : 'bg-white border-[#c4c6cf] text-[#44474e]'
                        }`}
                      >
                        {city}
                      </button>
                    );
                  })}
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
                        onClick={() => toggleItem(selectedVehicles, setSelectedVehicles, vt)}
                        className={`px-2.5 py-1 rounded border text-xs font-medium cursor-pointer ${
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

              <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-[#001633]">Browser Push Notifications</div>
                  <div className="text-[11px] text-[#44474e]">
                    Receive OS-level alerts even when viewing another tab.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void enableBrowserPush()}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    pushEnabled
                      ? 'bg-[#218653] text-white'
                      : 'bg-white border border-[#c4c6cf] text-[#001633]'
                  }`}
                >
                  {pushEnabled ? 'Push Enabled' : 'Enable Push'}
                </button>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPrefsOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-[#c4c6cf] text-xs font-semibold text-[#44474e] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void savePrefs()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#001633] text-white text-xs font-semibold cursor-pointer"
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
