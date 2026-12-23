import { isRecord } from './auth';
import { api, type ApiClient } from './client';
import { InvalidResponseError } from './errors';

/** One aircraft above the horizon, as the server places it for the asked position. */
export interface SkyAircraft {
  hex: string;
  /** As sent; the caller trims it. */
  callsign: string | null;
  altitude_m: number | null;
  range_m: number;
  azimuth_deg: number;
  elevation_deg: number;
  /** Where the plane was `position_age_s` seconds before the answer; each is null when unknown. */
  lat: number | null;
  lon: number | null;
  ground_speed_ms: number | null;
  /** Compass bearing, degrees clockwise from true north. */
  track_deg: number | null;
  vertical_rate_ms: number | null;
  position_age_s: number | null;
}

/** The aircraft around a position, nearest first; empty while the sky engine is unavailable. */
export interface SkyAircraftAnswer {
  available: boolean;
  stale: boolean;
  age_s: number | null;
  range_km: number;
  aircraft: SkyAircraft[];
}

const SKY_PATH = '/api/auth/me/sky/aircraft';

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const numberOrNull = (value: unknown): number | null => (isFiniteNumber(value) ? value : null);

function skyAircraftOf(entry: unknown): SkyAircraft | null {
  if (!isRecord(entry)) return null;
  const { hex, callsign, altitude_m, range_m, azimuth_deg, elevation_deg } = entry;
  const { lat, lon, ground_speed_ms, track_deg, vertical_rate_ms, position_age_s } = entry;
  if (typeof hex !== 'string' || hex === '') return null;
  if (!isFiniteNumber(range_m) || !isFiniteNumber(azimuth_deg) || !isFiniteNumber(elevation_deg)) {
    return null;
  }
  return {
    hex,
    callsign: typeof callsign === 'string' ? callsign : null,
    altitude_m: numberOrNull(altitude_m),
    range_m,
    azimuth_deg,
    elevation_deg,
    lat: numberOrNull(lat),
    lon: numberOrNull(lon),
    ground_speed_ms: numberOrNull(ground_speed_ms),
    track_deg: numberOrNull(track_deg),
    vertical_rate_ms: numberOrNull(vertical_rate_ms),
    position_age_s: numberOrNull(position_age_s),
  };
}

function skyAnswerOf(data: unknown): SkyAircraftAnswer | null {
  if (
    !isRecord(data) ||
    typeof data.available !== 'boolean' ||
    typeof data.stale !== 'boolean' ||
    (data.age_s !== null && typeof data.age_s !== 'number') ||
    !isFiniteNumber(data.range_km) ||
    !Array.isArray(data.aircraft)
  ) {
    return null;
  }
  const aircraft: SkyAircraft[] = [];
  if (data.available) {
    for (const entry of data.aircraft) {
      const row = skyAircraftOf(entry);
      if (row) aircraft.push(row);
    }
  }
  return {
    available: data.available,
    stale: data.stale,
    age_s: isFiniteNumber(data.age_s) ? data.age_s : null,
    range_km: data.range_km,
    aircraft,
  };
}

/**
 * The aircraft above the horizon of `point`. The place goes in the POST body only, so no URL,
 * access log or proxy log holds it; a refusal (401, 422, 429 with its Retry-After) is thrown as it is.
 */
export async function fetchSkyAircraft(
  point: { lat: number; lon: number },
  signal?: AbortSignal,
  client: ApiClient = api,
): Promise<SkyAircraftAnswer> {
  // The server reads the body by hand and declares no response, so the schema types neither.
  const init = { body: { lat: point.lat, lon: point.lon }, signal } as { signal?: AbortSignal };
  const data: unknown = await client.post(SKY_PATH, init);
  const answer = skyAnswerOf(data);
  if (!answer) {
    throw new InvalidResponseError(
      `POST ${SKY_PATH}: expected { available, stale, age_s, range_km, aircraft: [...] }`,
    );
  }
  return answer;
}
