import { decryptJsonSecret } from './cryptoVault';
import type { GpsProviderConfig, GpsProviderType } from './types';

export interface NormalizedTelemetryReading {
  externalDeviceId?: string;
  regNo?: string;
  lat: number;
  lng: number;
  speedKmph: number;
  headingDeg?: number;
  ignitionOn?: boolean;
  odometerKm?: number;
  locationLabel: string;
  recordedAt: string;
  rawSourceRef?: string;
}

export interface GpsAdapterSyncOutcome {
  ok: boolean;
  status: 'ACTIVE' | 'UNCONFIGURED' | 'AUTH_ERROR' | 'SYNC_ERROR';
  points: NormalizedTelemetryReading[];
  message: string;
}

export interface GpsProviderAdapter {
  readonly type: GpsProviderType;
  pullTelemetry(config: GpsProviderConfig): Promise<GpsAdapterSyncOutcome>;
}

interface DecryptedGpsCreds extends Record<string, unknown> {
  apiToken?: string;
  apiKey?: string;
  username?: string;
  password?: string;
  webhookSecret?: string;
}

function toFiniteNumber(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function extractRecordsArray(raw: unknown): Array<Record<string, unknown>> {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.list)) return extractRecordsArray(obj.list);
    if (Array.isArray(obj.vehicles)) return extractRecordsArray(obj.vehicles);
    if (Array.isArray(obj.items)) return extractRecordsArray(obj.items);
    if (Array.isArray(obj.points)) return extractRecordsArray(obj.points);
    if (obj.data) return extractRecordsArray(obj.data);
    if ('lat' in obj || 'latitude' in obj) return [obj];
  }
  return [];
}

export function normalizeTelemetryPayload(
  rawPayload: unknown,
  fallbackSourceRef?: string
): NormalizedTelemetryReading[] {
  const rows = extractRecordsArray(rawPayload);
  const parsed: NormalizedTelemetryReading[] = [];

  for (const row of rows) {
    const lat =
      toFiniteNumber(row.lat) ??
      toFiniteNumber(row.latitude) ??
      toFiniteNumber((row.location as Record<string, unknown> | undefined)?.lat);
    const lng =
      toFiniteNumber(row.lng) ??
      toFiniteNumber(row.lon) ??
      toFiniteNumber(row.long) ??
      toFiniteNumber(row.longitude) ??
      toFiniteNumber((row.location as Record<string, unknown> | undefined)?.lng);

    if (lat == null || lng == null || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      continue;
    }

    const speedKmph =
      Math.max(
        0,
        Math.round(
          toFiniteNumber(row.speedKmph) ??
            toFiniteNumber(row.speed) ??
            toFiniteNumber(row.velocity) ??
            0
        )
      );

    const headingDeg = toFiniteNumber(row.headingDeg) ?? toFiniteNumber(row.heading) ?? toFiniteNumber(row.bearing);
    const odometerKm = toFiniteNumber(row.odometerKm) ?? toFiniteNumber(row.odometer);
    const ignitionRaw = row.ignitionOn ?? row.ignition ?? row.acc;
    const ignitionOn =
      typeof ignitionRaw === 'boolean'
        ? ignitionRaw
        : typeof ignitionRaw === 'number'
        ? ignitionRaw > 0
        : typeof ignitionRaw === 'string'
        ? ['on', 'true', '1'].includes(ignitionRaw.toLowerCase())
        : undefined;

    const regNoRaw =
      row.regNo ??
      row.vehicleRegNo ??
      row.vehicleNumber ??
      row.truckNumber ??
      row.registrationNumber;
    const externalDeviceIdRaw =
      row.externalDeviceId ?? row.deviceId ?? row.imei ?? row.trackerId ?? row.unitId;
    const labelRaw =
      row.locationLabel ??
      row.address ??
      row.locationName ??
      row.landmark ??
      `${lat.toFixed(4)}, ${lng.toFixed(4)}`;

    const tsRaw =
      row.recordedAt ?? row.timestamp ?? row.lastUpdated ?? row.gpsTime ?? row.at;
    let recordedAt = new Date().toISOString();
    if (typeof tsRaw === 'string' || typeof tsRaw === 'number') {
      const dt = new Date(tsRaw);
      if (!Number.isNaN(dt.getTime())) {
        recordedAt = dt.toISOString();
      }
    }

    parsed.push({
      externalDeviceId: externalDeviceIdRaw ? String(externalDeviceIdRaw).trim() : undefined,
      regNo: regNoRaw ? String(regNoRaw).trim().toUpperCase() : undefined,
      lat,
      lng,
      speedKmph,
      headingDeg,
      ignitionOn,
      odometerKm,
      locationLabel: String(labelRaw).trim().slice(0, 180),
      recordedAt,
      rawSourceRef: fallbackSourceRef,
    });
  }

  return parsed;
}

class WheelsEyeAdapter implements GpsProviderAdapter {
  readonly type: GpsProviderType = 'WHEELSEYE';

  async pullTelemetry(config: GpsProviderConfig): Promise<GpsAdapterSyncOutcome> {
    const decrypted = decryptJsonSecret<DecryptedGpsCreds>(config.encryptedCredentials);
    const apiUrl = (config.apiBaseUrl || process.env.WHEELSEYE_API_URL || '').trim();
    const token = (
      decrypted?.apiToken ||
      decrypted?.apiKey ||
      process.env.WHEELSEYE_API_TOKEN ||
      ''
    ).trim();

    if (!apiUrl || !token) {
      return {
        ok: false,
        status: 'UNCONFIGURED',
        points: [],
        message:
          'WheelsEye GPS API URL or access token is not configured. Save valid credentials or ingest telemetry via webhook push.',
      };
    }

    const headerName = (config.authHeaderName || 'Authorization').trim();
    const scheme = config.authScheme || 'Bearer';
    const headerVal =
      scheme === 'RawHeader'
        ? token
        : scheme === 'ApiKey'
        ? token
        : token.startsWith('Bearer ')
        ? token
        : `Bearer ${token}`;

    try {
      const resp = await fetch(apiUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          [headerName]: headerVal,
        },
        signal: AbortSignal.timeout(8000),
      });

      if (resp.status === 401 || resp.status === 403) {
        return {
          ok: false,
          status: 'AUTH_ERROR',
          points: [],
          message: `WheelsEye rejected credentials (${resp.status}). Verify API token and permissions.`,
        };
      }

      if (!resp.ok) {
        return {
          ok: false,
          status: 'SYNC_ERROR',
          points: [],
          message: `WheelsEye endpoint returned HTTP ${resp.status}.`,
        };
      }

      const json = (await resp.json()) as unknown;
      const points = normalizeTelemetryPayload(json, `wheelseye:${config.id}`);
      if (points.length === 0) {
        return {
          ok: false,
          status: 'SYNC_ERROR',
          points: [],
          message: 'WheelsEye responded without any recognizable GPS coordinate records.',
        };
      }

      return {
        ok: true,
        status: 'ACTIVE',
        points,
        message: `Synced ${points.length} live GPS point(s) from WheelsEye.`,
      };
    } catch (err) {
      return {
        ok: false,
        status: 'SYNC_ERROR',
        points: [],
        message:
          err instanceof Error
            ? `WheelsEye connection failed: ${err.message}`
            : 'WheelsEye connection failed.',
      };
    }
  }
}

class GenericRestGpsAdapter implements GpsProviderAdapter {
  readonly type: GpsProviderType = 'GENERIC_REST';

  async pullTelemetry(config: GpsProviderConfig): Promise<GpsAdapterSyncOutcome> {
    const decrypted = decryptJsonSecret<DecryptedGpsCreds>(config.encryptedCredentials);
    const apiUrl = (config.apiBaseUrl || '').trim();
    const token = (decrypted?.apiToken || decrypted?.apiKey || '').trim();

    if (!apiUrl) {
      return {
        ok: false,
        status: 'UNCONFIGURED',
        points: [],
        message: 'REST telematics endpoint URL is not configured.',
      };
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) {
      const headerName = (config.authHeaderName || 'Authorization').trim();
      const scheme = config.authScheme || 'Bearer';
      headers[headerName] =
        scheme === 'Bearer' && !token.startsWith('Bearer ') ? `Bearer ${token}` : token;
    }

    try {
      const resp = await fetch(apiUrl, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (resp.status === 401 || resp.status === 403) {
        return {
          ok: false,
          status: 'AUTH_ERROR',
          points: [],
          message: `Telematics provider rejected authentication (${resp.status}).`,
        };
      }
      if (!resp.ok) {
        return {
          ok: false,
          status: 'SYNC_ERROR',
          points: [],
          message: `Telematics REST endpoint returned HTTP ${resp.status}.`,
        };
      }
      const json = (await resp.json()) as unknown;
      const points = normalizeTelemetryPayload(json, `rest:${config.id}`);
      if (points.length === 0) {
        return {
          ok: false,
          status: 'SYNC_ERROR',
          points: [],
          message: 'Telematics feed returned 0 valid coordinate points.',
        };
      }
      return {
        ok: true,
        status: 'ACTIVE',
        points,
        message: `Synced ${points.length} coordinate point(s) from REST adapter.`,
      };
    } catch (err) {
      return {
        ok: false,
        status: 'SYNC_ERROR',
        points: [],
        message:
          err instanceof Error
            ? `Telematics REST sync failed: ${err.message}`
            : 'Telematics REST sync failed.',
      };
    }
  }
}

class WebhookPushAdapter implements GpsProviderAdapter {
  readonly type: GpsProviderType = 'WEBHOOK_PUSH';
  async pullTelemetry(config: GpsProviderConfig): Promise<GpsAdapterSyncOutcome> {
    return {
      ok: true,
      status: config.status === 'DISABLED' ? 'SYNC_ERROR' : 'ACTIVE',
      points: [],
      message: `Webhook push listener active at /api/service-connect/gps/webhook/${config.id}.`,
    };
  }
}

const ADAPTERS: Record<GpsProviderType, GpsProviderAdapter> = {
  WHEELSEYE: new WheelsEyeAdapter(),
  GENERIC_REST: new GenericRestGpsAdapter(),
  WEBHOOK_PUSH: new WebhookPushAdapter(),
  DRIVER_APP: new WebhookPushAdapter(),
};

export function getGpsAdapter(type: GpsProviderType): GpsProviderAdapter {
  return ADAPTERS[type] ?? ADAPTERS.GENERIC_REST;
}
