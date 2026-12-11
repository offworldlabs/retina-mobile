/// <reference types="jest" />
import { fetchAlertPath } from '../anomalyAlerts';
import { createApiClient } from '../client';
import { HttpError, InvalidResponseError } from '../errors';
import { fetchSkyAircraft } from '../sky';
import { fetchSkySatellites } from '../skyObjects';

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: {
      extra: {
        appEnv: 'development',
        apiBaseUrl: { ios: 'http://i.test', android: 'http://a.test' },
      },
    },
  },
}));

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function stubbedClient(respond: (request: Request) => Response) {
  const requests: Request[] = [];
  const fetch = async (request: Request) => {
    requests.push(request);
    return respond(request);
  };
  return {
    requests,
    client: createApiClient({ baseUrl: 'http://api.test', fetch, isOffline: () => false }),
  };
}

const plane = { hex: 'abc123', callsign: 'TEST1 ', altitude_m: 9000, range_m: 12000 };

test('posts the position in the body only and drops a row without a finite elevation', async () => {
  // JSON cannot carry NaN, so the unusable elevation arrives as a string.
  const { client, requests } = stubbedClient(() =>
    json({
      available: true,
      stale: false,
      age_s: 2,
      range_km: 150,
      aircraft: [
        { ...plane, azimuth_deg: 90, elevation_deg: 'NaN' },
        { ...plane, hex: 'def456', azimuth_deg: 180, elevation_deg: 30 },
      ],
    }),
  );
  const answer = await fetchSkyAircraft({ lat: 45.25, lon: 10.5 }, undefined, client);
  expect(answer.aircraft.map((row) => row.hex)).toEqual(['def456']);
  expect(requests).toHaveLength(1);
  expect(requests[0].method).toBe('POST');
  expect(requests[0].url).toBe('http://api.test/api/auth/me/sky/aircraft');
  expect(await requests[0].json()).toEqual({ lat: 45.25, lon: 10.5 });
});

test("carries a plane's position, speed, track, climb and age, and null where a row has none", async () => {
  const motion = {
    lat: 45.5,
    lon: 10.25,
    ground_speed_ms: 230.5,
    track_deg: 87.5,
    vertical_rate_ms: -3.25,
    position_age_s: 1.5,
  };
  const { client } = stubbedClient(() =>
    json({
      available: true,
      stale: false,
      age_s: 2,
      range_km: 150,
      aircraft: [
        { ...plane, azimuth_deg: 90, elevation_deg: 30, ...motion },
        { ...plane, hex: 'def456', azimuth_deg: 180, elevation_deg: 30, track_deg: 'north' },
      ],
    }),
  );
  const { aircraft } = await fetchSkyAircraft({ lat: 45.25, lon: 10.5 }, undefined, client);
  expect(aircraft[0]).toMatchObject(motion);
  expect(aircraft[1]).toMatchObject(
    Object.fromEntries(Object.keys(motion).map((key) => [key, null])),
  );
});

test('rejects a sky answer that is not the documented shape', async () => {
  const { client } = stubbedClient(() => json({ available: true, aircraft: [] }));
  await expect(
    fetchSkyAircraft({ lat: 45.25, lon: 10.5 }, undefined, client),
  ).rejects.toBeInstanceOf(InvalidResponseError);
});

test('reads an alert path without its unusable points and lets a 404 through', async () => {
  const point = { t: 1000, lat: 45.5, lon: 10.25, alt_m: 8000, sigma_m: 50 };
  const found = stubbedClient(() =>
    json({
      object_id: 'obj1',
      created_at: 900,
      path: [point, { ...point, lat: 95 }, { ...point, t: 1060, lat: 45.6 }],
    }),
  );
  await expect(fetchAlertPath('alert1', undefined, found.client)).resolves.toEqual({
    objectId: 'obj1',
    createdAt: 900,
    path: [
      { t: 1000, lat: 45.5, lon: 10.25, alt_m: 8000 },
      { t: 1060, lat: 45.6, lon: 10.25, alt_m: 8000 },
    ],
  });

  const gone = stubbedClient(() => json({ detail: 'Not found' }, 404));
  const error = await fetchAlertPath('alert1', undefined, gone.client).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(HttpError);
  expect(error).toMatchObject({ status: 404 });
});

test('asks for satellite elements with a bare GET and drops a row whose mean motion is not a number', async () => {
  const iss = {
    OBJECT_NAME: 'ISS (ZARYA)',
    OBJECT_ID: '1998-067A',
    EPOCH: '2026-12-10T20:56:53.891808',
    MEAN_MOTION: 15.49825926,
    ECCENTRICITY: 0.0007214,
    INCLINATION: 51.6304,
    RA_OF_ASC_NODE: 145.6523,
    ARG_OF_PERICENTER: 116.1012,
    MEAN_ANOMALY: 244.072,
    EPHEMERIS_TYPE: 0,
    CLASSIFICATION_TYPE: 'U',
    NORAD_CAT_ID: 25544,
    ELEMENT_SET_NO: 999,
    REV_AT_EPOCH: 59914,
    BSTAR: 0.00014332,
    MEAN_MOTION_DOT: 7.686e-5,
    MEAN_MOTION_DDOT: 0.0,
  };
  const { client, requests } = stubbedClient(() =>
    json({
      available: true,
      stale: false,
      fetched_at: '2026-12-11T08:00:00Z',
      source: 'CelesTrak',
      satellites: [iss, { ...iss, NORAD_CAT_ID: 25545, MEAN_MOTION: '15.49825926' }],
    }),
  );
  const answer = await fetchSkySatellites(undefined, client);
  expect(answer.satellites).toEqual([iss]);
  expect(requests).toHaveLength(1);
  expect(requests[0].method).toBe('GET');
  expect(requests[0].url).toBe('http://api.test/api/auth/me/sky/satellites');
  expect(await requests[0].text()).toBe('');
});
