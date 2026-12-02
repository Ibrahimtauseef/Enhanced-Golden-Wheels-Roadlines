import { useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import {
  FLEET_LOAD_MATCHED_EVENT,
  buildMatchAlertCopy,
  dispatchFleetLoadBrowserNotification,
  markFleetMatchHandled,
} from '../lib/browserNotifications';
import { useRouter } from '../lib/router';
import type { FleetLoadMatchedEventPayload, RoutePreference } from '../types';
import { useToast } from './ToastContext';
import { ROUTE_PREFS_UPDATED_EVENT } from './TransporterRouteAlertBar';

export function TransporterFleetPushService() {
  const { user } = useAuth();
  const { navigate } = useRouter();
  const { pushToast } = useToast();
  const prefsRef = useRef<RoutePreference | null>(null);
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    if (!user || user.role !== 'TRANSPORTER') {
      prefsRef.current = null;
      return;
    }

    let cancelled = false;
    const loadPrefs = async () => {
      try {
        const pref = await api<RoutePreference>('/transporter/route-preferences');
        if (!cancelled) {
          prefsRef.current = pref;
        }
      } catch {
        // ignore initial fetch failure; defaults still allow push when enabled
      }
    };

    void loadPrefs();

    const onPrefsUpdated = (evt: Event) => {
      const custom = evt as CustomEvent<RoutePreference | undefined>;
      if (custom.detail) {
        prefsRef.current = custom.detail;
      } else {
        void loadPrefs();
      }
    };
    window.addEventListener(ROUTE_PREFS_UPDATED_EVENT, onPrefsUpdated);

    const es = new EventSource('/api/events');
    const onMatched = (evt: MessageEvent) => {
      try {
        const payload = JSON.parse(evt.data) as FleetLoadMatchedEventPayload;
        if (!payload || !payload.load || payload.companyId !== user.companyId) return;

        const isNew = markFleetMatchHandled(payload);
        if (!isNew) return;

        window.dispatchEvent(
          new CustomEvent<FleetLoadMatchedEventPayload>(FLEET_LOAD_MATCHED_EVENT, {
            detail: payload,
          })
        );

        const pref = prefsRef.current;
        const { toastMessage, isFleetMatch } = buildMatchAlertCopy(payload);
        const inAppEnabled = pref?.inAppAlertsEnabled !== false;
        if (inAppEnabled) {
          pushToast(toastMessage, isFleetMatch ? 'success' : 'info');
        }

        const fleetPushAllowed = pref ? pref.fleetAvailabilityPushEnabled !== false : true;
        const shouldPush =
          payload.pushEnabled !== false &&
          (!isFleetMatch || payload.matchSource !== 'FLEET_AVAILABILITY' || fleetPushAllowed);

        if (shouldPush) {
          dispatchFleetLoadBrowserNotification(payload, (url) => navigateRef.current(url));
        }
      } catch {
        // ignore malformed SSE payloads
      }
    };

    es.addEventListener('load:matched', onMatched as EventListener);

    return () => {
      cancelled = true;
      window.removeEventListener(ROUTE_PREFS_UPDATED_EVENT, onPrefsUpdated);
      es.removeEventListener('load:matched', onMatched as EventListener);
      es.close();
    };
  }, [user, pushToast]);

  return null;
}
