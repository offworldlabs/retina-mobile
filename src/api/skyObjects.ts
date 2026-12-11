import { isRecord } from './auth';
import { api, type ApiClient } from './client';
import { InvalidResponseError } from './errors';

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
