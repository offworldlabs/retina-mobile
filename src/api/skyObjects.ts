import { isRecord } from './auth';
import { api, type ApiClient } from './client';
import { HttpError, InvalidResponseError } from './errors';
import type { components } from './schema.gen';

const TEXT_KEYS = ['OBJECT_NAME', 'OBJECT_ID', 'EPOCH', 'CLASSIFICATION_TYPE'] as const;
const WHOLE_KEYS = ['EPHEMERIS_TYPE', 'NORAD_CAT_ID', 'ELEMENT_SET_NO', 'REV_AT_EPOCH'] as const;
const REAL_KEYS = [
  'MEAN_MOTION',
  'ECCENTRICITY',
  'INCLINATION',
  'RA_OF_ASC_NODE',
  'ARG_OF_PERICENTER',
  'MEAN_ANOMALY',
  'BSTAR',
  'MEAN_MOTION_DOT',
  'MEAN_MOTION_DDOT',
] as const;

/**
 * One satellite's element set: CelesTrak's OMM keys, typed as its FORMAT=json types them. The
 * text keys are never empty, the whole-number keys are integers and EPOCH is ISO 8601 in UTC
 * without a zone.
 */
export type SkySatelliteElements = { [K in (typeof TEXT_KEYS)[number]]: string } & {
  [K in (typeof WHOLE_KEYS)[number] | (typeof REAL_KEYS)[number]]: number;
};

/** The element sets of the brightest satellites, from the copy of CelesTrak's list the server keeps. */
export interface SkySatellitesAnswer {
  /** False while the server has no usable copy; `satellites` is then empty. */
  available: boolean;
  /** True when the server's copy is older than 4 hours. */
  stale: boolean;
  /** When the server's copy arrived, ISO 8601 UTC ending in Z; null while unavailable. */
  fetched_at: string | null;
  source: 'CelesTrak';
  satellites: SkySatelliteElements[];
}

const SATELLITES_PATH = '/api/auth/me/sky/satellites';

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

// Null for a row missing any key or holding a value of the wrong type; extra keys are left out.
function satelliteOf(entry: unknown): SkySatelliteElements | null {
  if (!isRecord(entry)) return null;
  const row: Record<string, string | number> = {};
  for (const key of TEXT_KEYS) {
    const value = entry[key];
    if (typeof value !== 'string' || value === '') return null;
    row[key] = value;
  }
  for (const key of WHOLE_KEYS) {
    const value = entry[key];
    if (!isFiniteNumber(value) || !Number.isInteger(value)) return null;
    row[key] = value;
  }
  for (const key of REAL_KEYS) {
    const value = entry[key];
    if (!isFiniteNumber(value)) return null;
    row[key] = value;
  }
  return row as SkySatelliteElements;
}

function satellitesAnswerOf(data: unknown): SkySatellitesAnswer | null {
  if (
    !isRecord(data) ||
    typeof data.available !== 'boolean' ||
    typeof data.stale !== 'boolean' ||
    (data.fetched_at !== null && typeof data.fetched_at !== 'string') ||
    data.source !== 'CelesTrak' ||
    !Array.isArray(data.satellites)
  ) {
    return null;
  }
  const satellites: SkySatelliteElements[] = [];
  if (data.available) {
    for (const entry of data.satellites) {
      const row = satelliteOf(entry);
      if (row) satellites.push(row);
    }
  }
  return {
    available: data.available,
    stale: data.stale,
    fetched_at: data.fetched_at,
    source: data.source,
    satellites,
  };
}

/**
 * The satellite element sets the server keeps for the signed-in account. The request carries no
 * place: the phone works out where each satellite is. A row that is not a whole, well-typed
 * element set is dropped; a refusal (401, 429 with its Retry-After) is thrown as it is.
 */
export async function fetchSkySatellites(
  signal?: AbortSignal,
  client: ApiClient = api,
): Promise<SkySatellitesAnswer> {
  const data: unknown = await client.get(SATELLITES_PATH, { signal });
  const answer = satellitesAnswerOf(data);
  if (!answer) {
    throw new InvalidResponseError(
      `GET ${SATELLITES_PATH}: expected { available, stale, fetched_at, source, satellites: [...] }`,
    );
  }
  return answer;
}

/** One radiosonde balloon in flight, as SondeHub's feed reports it through the server. */
export interface SkyBalloon {
  serial: string;
  type: string | null;
  lat: number;
  lon: number;
  alt_m: number;
  /** Vertical speed in m/s, negative while descending; null when the sonde does not report it. */
  vel_v_ms: number | null;
  vel_h_ms: number | null;
  heading_deg: number | null;
  /** When the sonde sent this position, ISO 8601 UTC ending in Z. */
  time: string;
}

/** The live balloons near a place, from the copy of SondeHub's feed the server keeps. */
export interface SkyBalloonsAnswer {
  /** False while the server has no usable copy; `balloons` is then empty. */
  available: boolean;
  /** True when the server's copy is old. */
  stale: boolean;
  /** When the server's copy arrived, ISO 8601 UTC ending in Z; null while unavailable. */
  fetched_at: string | null;
  /** The credit the data licence asks the app to show with the balloons. */
  attribution: string;
  balloons: SkyBalloon[];
}

/** One upcoming rocket launch, as Launch Library 2 lists it. */
export interface SkyLaunch {
  id: string;
  name: string;
  /** The launch time (No Earlier Than), ISO 8601 UTC ending in Z. */
  net: string;
  /** How exactly `net` is known (LL2's precision name); null when it is not known exactly. */
  net_precision: string | null;
  window_start: string;
  window_end: string;
  /** LL2's status abbreviation. */
  status: string;
  pad_name: string;
  pad_lat: number;
  pad_lon: number;
  location_name: string | null;
  rocket: string | null;
  mission_orbit: string | null;
}

/** The upcoming launches, from the copy of Launch Library 2's list the server keeps. */
export interface SkyLaunchesAnswer {
  /** False while the server has no usable copy; `launches` is then empty. */
  available: boolean;
  /** True when the server's copy is old. */
  stale: boolean;
  /** When the server's copy arrived, ISO 8601 UTC ending in Z; null while unavailable. */
  fetched_at: string | null;
  source: 'Launch Library 2 (The Space Devs)';
  launches: SkyLaunch[];
}

const BALLOONS_PATH = '/api/auth/me/sky/balloons';
const LAUNCHES_PATH = '/api/auth/me/sky/launches';
const LAUNCHES_SOURCE = 'Launch Library 2 (The Space Devs)';

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isTime = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value));
const isTextOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';
const isNumberOrNull = (value: unknown): value is number | null =>
  value === null || isFiniteNumber(value);

// Null for a row that is not a whole, well-typed balloon; extra keys are left out.
function balloonOf(entry: unknown): SkyBalloon | null {
  if (!isRecord(entry)) return null;
  const { serial, type, lat, lon, alt_m, vel_v_ms, vel_h_ms, heading_deg, time } = entry;
  if (
    !isText(serial) ||
    !isTime(time) ||
    !isFiniteNumber(lat) ||
    !isFiniteNumber(lon) ||
    !isFiniteNumber(alt_m) ||
    !isTextOrNull(type) ||
    !isNumberOrNull(vel_v_ms) ||
    !isNumberOrNull(vel_h_ms) ||
    !isNumberOrNull(heading_deg)
  ) {
    return null;
  }
  return { serial, type, lat, lon, alt_m, vel_v_ms, vel_h_ms, heading_deg, time };
}

function balloonsAnswerOf(data: unknown): SkyBalloonsAnswer | null {
  if (
    !isRecord(data) ||
    typeof data.available !== 'boolean' ||
    typeof data.stale !== 'boolean' ||
    (data.fetched_at !== null && typeof data.fetched_at !== 'string') ||
    !isText(data.attribution) ||
    !Array.isArray(data.balloons)
  ) {
    return null;
  }
  const balloons: SkyBalloon[] = [];
  if (data.available) {
    for (const entry of data.balloons) {
      const row = balloonOf(entry);
      if (row) balloons.push(row);
    }
  }
  return {
    available: data.available,
    stale: data.stale,
    fetched_at: data.fetched_at,
    attribution: data.attribution,
    balloons,
  };
}

/**
 * The live balloons near `place`. The place goes in the POST body only, so no URL, access log or
 * proxy log holds it. A row that is not a whole, well-typed balloon is dropped; a refusal (401,
 * 422, 429 with its Retry-After) is thrown as it is.
 */
export async function fetchSkyBalloons(
  place: { lat: number; lon: number },
  signal?: AbortSignal,
  client: ApiClient = api,
): Promise<SkyBalloonsAnswer> {
  // The server reads the body by hand, so the schema does not type it.
  const init = { body: { lat: place.lat, lon: place.lon }, signal } as { signal?: AbortSignal };
  const data: unknown = await client.post(BALLOONS_PATH, init);
  const answer = balloonsAnswerOf(data);
  if (!answer) {
    throw new InvalidResponseError(
      `POST ${BALLOONS_PATH}: expected { available, stale, fetched_at, attribution, balloons: [...] }`,
    );
  }
  return answer;
}

// Null for a row that is not a whole, well-typed launch; extra keys are left out. A net_precision
// that is not a string reads as null, which keeps the row but marks its time as not exact.
function launchOf(entry: unknown): SkyLaunch | null {
  if (!isRecord(entry)) return null;
  const { id, name, net, window_start, window_end, status, pad_name, pad_lat, pad_lon } = entry;
  const { location_name, rocket, mission_orbit } = entry;
  if (
    !isText(id) ||
    !isText(name) ||
    !isText(status) ||
    !isText(pad_name) ||
    !isTime(net) ||
    !isTime(window_start) ||
    !isTime(window_end) ||
    !isFiniteNumber(pad_lat) ||
    !isFiniteNumber(pad_lon) ||
    !isTextOrNull(location_name) ||
    !isTextOrNull(rocket) ||
    !isTextOrNull(mission_orbit)
  ) {
    return null;
  }
  return {
    id,
    name,
    net,
    net_precision: typeof entry.net_precision === 'string' ? entry.net_precision : null,
    window_start,
    window_end,
    status,
    pad_name,
    pad_lat,
    pad_lon,
    location_name,
    rocket,
    mission_orbit,
  };
}

function launchesAnswerOf(data: unknown): SkyLaunchesAnswer | null {
  if (
    !isRecord(data) ||
    typeof data.available !== 'boolean' ||
    typeof data.stale !== 'boolean' ||
    (data.fetched_at !== null && typeof data.fetched_at !== 'string') ||
    data.source !== LAUNCHES_SOURCE ||
    !Array.isArray(data.launches)
  ) {
    return null;
  }
  const launches: SkyLaunch[] = [];
  if (data.available) {
    for (const entry of data.launches) {
      const row = launchOf(entry);
      if (row) launches.push(row);
    }
  }
  return {
    available: data.available,
    stale: data.stale,
    fetched_at: data.fetched_at,
    source: LAUNCHES_SOURCE,
    launches,
  };
}

/**
 * The upcoming launches the server keeps for the signed-in account. The request carries no place.
 * A row that is not a whole, well-typed launch is dropped; a refusal (401, 429 with its
 * Retry-After) is thrown as it is.
 */
export async function fetchSkyLaunches(
  signal?: AbortSignal,
  client: ApiClient = api,
): Promise<SkyLaunchesAnswer> {
  const data: unknown = await client.get(LAUNCHES_PATH, { signal });
  const answer = launchesAnswerOf(data);
  if (!answer) {
    throw new InvalidResponseError(
      `GET ${LAUNCHES_PATH}: expected { available, stale, fetched_at, source, launches: [...] }`,
    );
  }
  return answer;
}

/** Which sky sources the server has switched on: true for each one it fetches and answers. */
export type SkySources = components['schemas']['SkySources'];

const SOURCES_PATH = '/api/auth/me/sky/sources';
// A server from before it could tell which sources are on is asked for none of them.
const NONE_ON: SkySources = { satellites: false, balloons: false, launches: false };

/**
 * Which sky sources the server has switched on, with a bare GET: no body and no place. A server
 * without the route (404) reads as every source off; any other refusal (401, 429 with its
 * Retry-After) is thrown as it is.
 */
export async function fetchSkySources(
  signal?: AbortSignal,
  client: ApiClient = api,
): Promise<SkySources> {
  const data: unknown = await client.get(SOURCES_PATH, { signal }).catch((error: unknown) => {
    if (error instanceof HttpError && error.status === 404) return NONE_ON;
    throw error;
  });
  if (
    !isRecord(data) ||
    typeof data.satellites !== 'boolean' ||
    typeof data.balloons !== 'boolean' ||
    typeof data.launches !== 'boolean'
  ) {
    throw new InvalidResponseError(
      `GET ${SOURCES_PATH}: expected { satellites, balloons, launches }`,
    );
  }
  return { satellites: data.satellites, balloons: data.balloons, launches: data.launches };
}
