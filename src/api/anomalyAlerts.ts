import { queryOptions } from '@tanstack/react-query';

import { isRecord, readForAccount } from './auth';
import { api, type ApiClient } from './client';
import { InvalidResponseError } from './errors';
import { OWNER_QUERY_ROOT } from './owner';
import type { components } from './schema.gen';

type Schemas = components['schemas'];

/** The account's anomaly alerts as they stand, and this server's limits on them. */
export type AlertSettings = Schemas['AnomalyAlertSettings'];

/** The alert settings to change; a field left out stays as it is. */
export type AlertSettingsChange = Schemas['AnomalyAlertChange'];

/** Where the device is: `observedAt` is epoch seconds, `accuracyM` metres. */
export interface LiveFix {
  lat: number;
  lon: number;
  accuracyM: number;
  observedAt: number;
}

const SETTINGS_PATH = '/api/auth/me/anomaly-alerts';
const LOCATION_PATH = '/api/auth/me/anomaly-alerts/location';
const PREDICTION_PATH = '/api/auth/me/anomaly-alerts/predictions/{alert_id}';

function pointOf(data: unknown): Schemas['FixedLocation'] | null {
  if (!isRecord(data) || typeof data.lat !== 'number' || typeof data.lon !== 'number') return null;
  return { lat: data.lat, lon: data.lon };
}

function numberOrNullOf(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === 'number' ? value : undefined;
}

function settingsOf(data: unknown): AlertSettings | null {
  if (
    !isRecord(data) ||
    typeof data.enabled !== 'boolean' ||
    (data.mode !== 'live' && data.mode !== 'fixed') ||
    typeof data.max_range_km !== 'number' ||
    typeof data.available !== 'boolean'
  ) {
    return null;
  }
  const fixed = data.fixed_location === null ? null : pointOf(data.fixed_location);
  const maxDistance = numberOrNullOf(data.max_distance_km);
  const liveAt = numberOrNullOf(data.live_location_at);
  if (
    (data.fixed_location !== null && !fixed) ||
    maxDistance === undefined ||
    liveAt === undefined
  ) {
    return null;
  }
  return {
    enabled: data.enabled,
    mode: data.mode,
    fixed_location: fixed,
    max_distance_km: maxDistance,
    max_range_km: data.max_range_km,
    live_location_at: liveAt,
    available: data.available,
  };
}

function settingsFrom(data: unknown, route: string): AlertSettings {
  const settings = settingsOf(data);
  if (!settings) {
    throw new InvalidResponseError(
      `${route}: expected { enabled, mode, fixed_location, max_distance_km, max_range_km, live_location_at, available }`,
    );
  }
  return settings;
}

/** The signed-in account's anomaly alert settings. */
export async function fetchAlertSettings(
  signal?: AbortSignal,
  client: ApiClient = api,
): Promise<AlertSettings> {
  const data: unknown = await client.get(SETTINGS_PATH, { signal });
  return settingsFrom(data, `GET ${SETTINGS_PATH}`);
}

/** Changes the given settings and returns all of them as they now are. */
export async function updateAlertSettings(
  change: AlertSettingsChange,
  client: ApiClient = api,
): Promise<AlertSettings> {
  const data: unknown = await client.patch(SETTINGS_PATH, { body: change });
  return settingsFrom(data, `PATCH ${SETTINGS_PATH}`);
}

/**
 * Hands the server where this device is, for alerts from its live location. A refusal (409 when
 * alerts are off or fixed, 422 for a fix that is too old or ahead, 429, 503) is thrown as it is.
 */
export async function sendLiveLocation(fix: LiveFix, client: ApiClient = api): Promise<void> {
  await client.put(LOCATION_PATH, {
    body: { lat: fix.lat, lon: fix.lon, accuracy_m: fix.accuracyM, observed_at: fix.observedAt },
  });
}

/** An alert's object as the server has it now. */
export interface AlertObject {
  /** The id the public feed lists the object under now, which can differ from the push's. */
  objectId: string;
  /**
   * Where the object's own predicted path puts it around now (public data, not the account's
   * place), or null when the path has no usable point.
   */
  position: Schemas['FixedLocation'] | null;
}

// A point of the predicted path with a usable place; its time is epoch seconds when it has one.
function pathPointOf(entry: unknown): { place: Schemas['FixedLocation']; t: number | null } | null {
  const place = pointOf(entry);
  if (!isRecord(entry) || !place || Math.abs(place.lat) > 90 || Math.abs(place.lon) > 180) {
    return null;
  }
  return { place, t: typeof entry.t === 'number' && Number.isFinite(entry.t) ? entry.t : null };
}

/** The path point nearest `nowS` in time, else the first usable one. */
function positionAt(path: unknown, nowS: number): Schemas['FixedLocation'] | null {
  if (!Array.isArray(path)) return null;
  let nearest: Schemas['FixedLocation'] | null = null;
  let gap = Infinity;
  for (const entry of path) {
    const point = pathPointOf(entry);
    if (!point) continue;
    const away = point.t === null ? Infinity : Math.abs(point.t - nowS);
    if (!nearest || away < gap) {
      nearest = point.place;
      gap = away;
    }
  }
  return nearest;
}

/**
 * The object of one of the account's alerts: the id the public feed lists it under now, which can
 * differ from the one its push named (the server re-keys an alert to the object's current id), and
 * where its predicted path has it around now. A 404 (the alert expired, or alerts were turned off)
 * and any other refusal are thrown as they are.
 */
export async function fetchAlertObject(
  alertId: string,
  signal?: AbortSignal,
  client: ApiClient = api,
): Promise<AlertObject> {
  const data: unknown = await client.get(PREDICTION_PATH, {
    params: { path: { alert_id: alertId } },
    signal,
  });
  if (!isRecord(data) || typeof data.object_id !== 'string' || data.object_id === '') {
    throw new InvalidResponseError(`GET ${PREDICTION_PATH}: expected { object_id }`);
  }
  return { objectId: data.object_id, position: positionAt(data.path, Date.now() / 1000) };
}

/** A point of an alert's predicted path; `t` is epoch seconds, `alt_m` metres. */
export interface AlertPathPoint {
  t: number;
  lat: number;
  lon: number;
  alt_m: number;
}

/** An alert object's predicted path, as the server has it now. */
export interface AlertPath {
  objectId: string;
  createdAt: number;
  path: AlertPathPoint[];
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function alertPathPointOf(entry: unknown): AlertPathPoint | null {
  if (!isRecord(entry)) return null;
  const { t, lat, lon, alt_m } = entry;
  if (!isFiniteNumber(t) || !isFiniteNumber(lat) || !isFiniteNumber(lon)) return null;
  if (!isFiniteNumber(alt_m)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { t, lat, lon, alt_m };
}

/**
 * The predicted path of one of the account's alerts, points without a usable place dropped. A
 * 404 (the alert expired, or alerts were turned off) and any other refusal are thrown as they are.
 */
export async function fetchAlertPath(
  alertId: string,
  signal?: AbortSignal,
  client: ApiClient = api,
): Promise<AlertPath> {
  const data: unknown = await client.get(PREDICTION_PATH, {
    params: { path: { alert_id: alertId } },
    signal,
  });
  if (
    !isRecord(data) ||
    typeof data.object_id !== 'string' ||
    data.object_id === '' ||
    !isFiniteNumber(data.created_at) ||
    !Array.isArray(data.path)
  ) {
    throw new InvalidResponseError(
      `GET ${PREDICTION_PATH}: expected { object_id, created_at, path: [...] }`,
    );
  }
  const path: AlertPathPoint[] = [];
  for (const entry of data.path) {
    const point = alertPathPointOf(entry);
    if (point) path.push(point);
  }
  return { objectId: data.object_id, createdAt: data.created_at, path };
}

export const alertSettingsQuery = (email: string) =>
  queryOptions({
    queryKey: [...OWNER_QUERY_ROOT, 'anomaly-alerts', email] as const,
    queryFn: ({ signal }) => readForAccount(email, () => fetchAlertSettings(signal)),
  });
