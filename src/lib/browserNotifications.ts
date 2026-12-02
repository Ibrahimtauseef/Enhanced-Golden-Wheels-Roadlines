import { formatINR, type FleetLoadMatchedEventPayload } from '../types';

export type BrowserPushPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export const FLEET_LOAD_MATCHED_EVENT = 'gw:fleet-load-matched';
export const BROWSER_PUSH_STATUS_EVENT = 'gw:browser-push-status-changed';

const seenNotificationKeys = new Set<string>();
const seenLoadPushKeys = new Set<string>();

function rememberKey(set: Set<string>, key: string, max = 200) {
  if (set.has(key)) return false;
  set.add(key);
  if (set.size > max) {
    const oldest = set.values().next().value;
    if (oldest) set.delete(oldest);
  }
  return true;
}

export function getBrowserNotificationPermission(): BrowserPushPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserPushPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const permission = await Notification.requestPermission();
    window.dispatchEvent(new CustomEvent(BROWSER_PUSH_STATUS_EVENT, { detail: permission }));
    return permission;
  } catch {
    const current = getBrowserNotificationPermission();
    window.dispatchEvent(new CustomEvent(BROWSER_PUSH_STATUS_EVENT, { detail: current }));
    return current;
  }
}

export function buildMatchAlertCopy(payload: FleetLoadMatchedEventPayload): {
  title: string;
  body: string;
  toastMessage: string;
  isFleetMatch: boolean;
} {
  const ld = payload.load;
  const vehicles = payload.matchedVehicles ?? [];
  const isFleetMatch = vehicles.length > 0;

  if (isFleetMatch) {
    const sourceCity = payload.registeredSourceCity || vehicles[0].registeredSourceCity || ld.originCity;
    const regs = vehicles
      .slice(0, 2)
      .map((v) => v.regNo)
      .join(', ');
    const more = vehicles.length > 2 ? ` +${vehicles.length - 2}` : '';
    const title = `Fleet Match (${sourceCity}): ${ld.originCity} → ${ld.destCity}`;
    const body = `${regs}${more} ready · ${ld.code} · ${ld.material} (${ld.weightMt} MT · ${formatINR(ld.budgetPaise)})`;
    const toastMessage = `Fleet Match at ${sourceCity} (${regs}${more}): ${ld.material} (${ld.weightMt} MT · ${ld.originCity} → ${ld.destCity})`;
    return { title, body, toastMessage, isFleetMatch: true };
  }

  const title = `Route Match: ${ld.originCity} → ${ld.destCity}`;
  const body = `${ld.code} · ${ld.material} (${ld.weightMt} MT · ${formatINR(ld.budgetPaise)})`;
  const toastMessage = `New load on ${ld.originCity} → ${ld.destCity}: ${ld.material} (${ld.weightMt} MT)`;
  return { title, body, toastMessage, isFleetMatch: false };
}

export function markFleetMatchHandled(payload: FleetLoadMatchedEventPayload): boolean {
  const uniqueKey = payload.notificationId
    ? `notif:${payload.notificationId}`
    : `load:${payload.companyId}:${payload.load.id}`;
  return rememberKey(seenNotificationKeys, uniqueKey);
}

export function dispatchFleetLoadBrowserNotification(
  payload: FleetLoadMatchedEventPayload,
  onNavigate?: (targetUrl: string) => void
): { shown: boolean; deduplicated: boolean; permission: BrowserPushPermission } {
  const permission = getBrowserNotificationPermission();
  if (permission !== 'granted') {
    return { shown: false, deduplicated: false, permission };
  }

  const pushKey = payload.notificationId
    ? `notif:${payload.notificationId}`
    : `load:${payload.companyId}:${payload.load.id}`;

  if (!rememberKey(seenLoadPushKeys, pushKey)) {
    return { shown: false, deduplicated: true, permission };
  }

  const { title, body } = buildMatchAlertCopy(payload);
  const targetUrl = `/loads/${payload.load.id}/negotiate`;

  try {
    const notif = new Notification(title, {
      body,
      tag: `gw-load-${payload.load.id}`,
    });

    notif.onclick = () => {
      try {
        window.focus();
        notif.close();
        if (onNavigate) {
          onNavigate(targetUrl);
        } else if (typeof window !== 'undefined') {
          window.location.hash = '';
        }
      } catch {
        // ignore click navigation errors
      }
    };

    return { shown: true, deduplicated: false, permission };
  } catch {
    return { shown: false, deduplicated: false, permission };
  }
}
