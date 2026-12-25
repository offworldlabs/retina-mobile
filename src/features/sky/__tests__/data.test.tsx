/// <reference types="jest" />
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { act, createElement, useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { createRoot } from 'test-renderer';

import type { Observer } from '../types';
import { useAlertTrack, type AlertTrackState } from '../useAlertTrack';
import { useObserver } from '../useObserver';
import { useSkyAircraft, type SkyAircraftState } from '../useSkyAircraft';
import { useSkyBodies, type SkyBodies } from '../useSkyBodies';
import { useSkyMarks, type SkyMarks } from '../useSkyMarks';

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
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  watchPositionAsync: jest.fn(),
}));
const mockAuth = { status: 'signed-in', email: 'ada@example.com' };
jest.mock('@/auth', () => ({ useAuth: () => ({ state: mockAuth }) }));

const PLACE: Observer = { lat: 45.25, lon: 10.5 };
const os = jest.mocked(Location);
const appListeners = new Set<(state: AppStateStatus) => void>();
const stop = jest.fn();
const view = {} as {
  sky: SkyAircraftState;
  marks: SkyMarks;
  bodies: SkyBodies;
  track: AlertTrackState;
  where: ReturnType<typeof useObserver>;
};
let sent: Request[] = [];
let root: ReturnType<typeof createRoot> | null = null;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
const row = (hex: string, callsign: string | null) => ({
  hex,
  callsign,
  altitude_m: 9000,
  range_m: 12000,
  azimuth_deg: 90,
  elevation_deg: 30,
});
const answer = (aircraft: unknown[], available = true) =>
  json({ available, stale: false, age_s: 1, range_km: 150, aircraft });
const permission = (status: 'granted' | 'denied' | 'undetermined', canAskAgain = true) =>
  ({ status, granted: status === 'granted', canAskAgain, expires: 'never' }) as never;

function Sky(props: { observer: Observer | null; active: boolean }) {
  const state = useSkyAircraft(props.observer, props.active);
  useEffect(() => void (view.sky = state));
  return null;
}
function Marks(props: { observer: Observer | null; active: boolean }) {
  const state = useSkyMarks(props.observer, props.active, null);
  useEffect(() => void (view.marks = state));
  return null;
}
function Bodies(props: { observer: Observer | null; active: boolean }) {
  const state = useSkyBodies(props.observer, props.active);
  useEffect(() => void (view.bodies = state));
  return null;
}
function Track(props: { alertId: string | null; active: boolean }) {
  const state = useAlertTrack(props.alertId, props.active);
  useEffect(() => void (view.track = state));
  return null;
}
function Where(props: { active: boolean }) {
  const state = useObserver(props.active);
  useEffect(() => void (view.where = state));
  return null;
}

const show = (element: ReturnType<typeof createElement>) =>
  act(async () => (root ??= createRoot()).render(element));
const pass = (ms = 0) => act(() => jest.advanceTimersByTimeAsync(ms));
async function settle() {
  for (let i = 0; i < 20; i++) await pass();
}
function appState(state: AppStateStatus) {
  Object.defineProperty(AppState, 'currentState', { value: state, configurable: true });
  return act(async () => appListeners.forEach((listener) => listener(state)));
}
// The server: records each request and answers it, after `delayMs` when given.
function serve(reply: (request: Request) => Response, delayMs = 0) {
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    sent.push(input as Request);
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    return reply(input as Request);
  });
}

beforeEach(async () => {
  jest.resetAllMocks();
  jest.useFakeTimers();
  sent = [];
  mockAuth.status = 'signed-in';
  mockAuth.email = 'ada@example.com';
  appListeners.clear();
  await appState('active');
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appListeners.add(listener);
    return { remove: () => appListeners.delete(listener) };
  });
  os.watchPositionAsync.mockResolvedValue({ remove: stop });
  os.getCurrentPositionAsync.mockResolvedValue({
    coords: { latitude: PLACE.lat, longitude: PLACE.lon, accuracy: 8 },
    timestamp: Date.now(),
  } as never);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('shows the planes in the server order, sends the place in the body, and asks again 5 s after the answer', async () => {
  serve(() => answer([row('abc123', ' TEST1 '), row('def456', '  ')]), 3_000);
  await show(createElement(Sky, { observer: PLACE, active: true }));
  expect(view.sky.status).toBe('loading');
  await pass(3_100);
  expect(view.sky).toMatchObject({ status: 'ready', note: null, stale: false });
  expect(view.sky.aircraft).toEqual([
    {
      kind: 'plane',
      id: 'abc123',
      callsign: 'TEST1',
      altitudeM: 9000,
      rangeM: 12000,
      azimuth: 90,
      elevation: 30,
      motion: null,
    },
    {
      kind: 'plane',
      id: 'def456',
      callsign: null,
      altitudeM: 9000,
      rangeM: 12000,
      azimuth: 90,
      elevation: 30,
      motion: null,
    },
  ]);
  expect(sent).toHaveLength(1);
  expect(new URL(sent[0].url)).toMatchObject({ pathname: '/api/auth/me/sky/aircraft', search: '' });
  expect(sent[0].url).not.toMatch(/45\.25|10\.5/);
  expect(await sent[0].json()).toEqual({ lat: 45.25, lon: 10.5 });

  await pass(4_800);
  expect(sent).toHaveLength(1);
  await pass(200);
  await settle();
  expect(sent).toHaveLength(2);
});

test('moves the planes along their tracks between refreshes without another request, and holds one with no speed or track', async () => {
  // Over the equator: a plane 0.5 degrees east at 3000 m flying east at 250 m/s, and two with no speed or no track.
  const flying = {
    ...row('abc123', 'FLY1'),
    lat: 0,
    lon: 0.5,
    altitude_m: 3000,
    range_m: 55753.428205,
    elevation_deg: 2.834451648,
    ground_speed_ms: 250,
    track_deg: 90,
    position_age_s: 0,
  };
  const noSpeed = { ...row('def456', 'HELD'), lat: 0, lon: 0.4, track_deg: 90 };
  serve(() =>
    answer([flying, noSpeed, { ...noSpeed, hex: 'ghi789', ground_speed_ms: 250, track_deg: null }]),
  );
  await show(createElement(Marks, { observer: { lat: 0, lon: 0 }, active: true }));
  await settle();
  const plane = (id: string) => view.marks.planes.find((mark) => mark.id === id);
  expect(plane('abc123')?.rangeM).toBeCloseTo(55753.4282, 3);
  await pass(200);
  expect(plane('abc123')?.elevation).toBeCloseTo(2.831464049, 6);
  expect(plane('abc123')?.rangeM).toBeCloseTo(55803.3671, 3);
  await pass(1_800);
  expect(plane('abc123')?.elevation).toBeCloseTo(2.804796422, 6);
  expect(plane('abc123')?.rangeM).toBeCloseTo(56252.8229, 3);
  for (const id of ['def456', 'ghi789']) {
    expect(plane(id)).toMatchObject({ azimuth: 90, elevation: 30, rangeM: 12000 });
  }
  expect(sent).toHaveLength(1);

  await appState('background');
  const held = view.marks.planes;
  await pass(2_000);
  expect(view.marks.planes).toBe(held);
});

test('sends nothing while inactive or in the background, and asks at once on return', async () => {
  serve(() => answer([row('abc123', 'TEST1')]));
  await show(createElement(Sky, { observer: PLACE, active: false }));
  await pass(10_000);
  expect(sent).toHaveLength(0);
  expect(view.sky.status).toBe('idle');

  await show(createElement(Sky, { observer: PLACE, active: true }));
  await settle();
  expect(sent).toHaveLength(1);
  await appState('background');
  await pass(20_000);
  expect(sent).toHaveLength(1);
  expect(view.sky.aircraft).toHaveLength(1);
  await appState('active');
  await settle();
  expect(sent).toHaveLength(2);

  await show(createElement(Sky, { observer: PLACE, active: false }));
  await pass(20_000);
  expect(sent).toHaveLength(2);
  expect(view.sky).toMatchObject({ status: 'idle', aircraft: [] });
});

test('says the aircraft are unavailable, polls every 30 s meanwhile, and drops the note on the next answer', async () => {
  serve(() => answer([], false));
  await show(createElement(Sky, { observer: PLACE, active: true }));
  await settle();
  expect(view.sky).toEqual({
    aircraft: [],
    status: 'unavailable',
    note: 'Aircraft are not available right now.',
    stale: false,
  });
  await pass(5_100);
  expect(sent).toHaveLength(1);
  await pass(24_900);
  await settle();
  expect(sent).toHaveLength(2);

  serve(() => answer([row('abc123', 'TEST1')]));
  await pass(30_000);
  await settle();
  expect(view.sky).toMatchObject({ status: 'ready', note: null });
  expect(view.sky.aircraft).toHaveLength(1);
});

test('waits out a Retry-After of 20 s after a refusal, and says so', async () => {
  serve(() => json({ detail: 'Slow down' }, 429, { 'Retry-After': '20' }));
  await show(createElement(Sky, { observer: PLACE, active: true }));
  await settle();
  expect(view.sky).toMatchObject({
    status: 'limited',
    note: 'Too many requests. Trying again shortly.',
  });
  await pass(19_900);
  expect(sent).toHaveLength(1);
  await pass(200);
  await settle();
  expect(sent).toHaveLength(2);
});

test('stops asking for aircraft when the session has ended, and says to sign in', async () => {
  serve(() => json({ detail: 'Not authenticated' }, 401));
  await show(createElement(Sky, { observer: PLACE, active: true }));
  await settle();
  expect(view.sky).toMatchObject({ status: 'error', note: 'Sign in to see aircraft.' });
  await pass(10 * 60_000);
  expect(sent).toHaveLength(1);
});

test('reads the alerted object path once, and reports an object that is gone without retrying', async () => {
  serve(() => json({ detail: 'Not found' }, 404));
  await show(createElement(Track, { alertId: 'al-1', active: true }));
  await settle();
  expect(view.track).toEqual({
    status: 'gone',
    note: 'That object is no longer in view.',
    path: null,
    objectId: null,
  });
  await pass(10_000);
  expect(sent).toHaveLength(1);

  const path = [{ t: 1_700_000_000, lat: 45.5, lon: 10.75, alt_m: 9000 }];
  serve(() => json({ object_id: 'obj-1', created_at: 1_700_000_000, path }));
  await show(createElement(Track, { alertId: 'al-2', active: true }));
  await settle();
  expect(view.track).toEqual({ status: 'ready', note: null, path, objectId: 'obj-1' });
});

test('waits for the session to be restored before reading the alerted object path', async () => {
  serve(() => json({ object_id: 'obj-1', created_at: 1_700_000_000, path: [] }));
  mockAuth.status = 'loading';
  await show(createElement(Track, { alertId: 'al-1', active: true }));
  await pass(10_000);
  expect(view.track.status).toBe('loading');
  expect(sent).toHaveLength(0);
  mockAuth.status = 'signed-in';
  await show(createElement(Track, { alertId: 'al-1', active: true }));
  await settle();
  expect(view.track).toMatchObject({ status: 'ready', objectId: 'obj-1' });
  expect(sent).toHaveLength(1);
});

test('never shows one account the alerted object another one read', async () => {
  serve(() => json({ object_id: 'obj-1', created_at: 1_700_000_000, path: [] }));
  await show(createElement(Track, { alertId: 'al-1', active: true }));
  await settle();
  expect(view.track.objectId).toBe('obj-1');
  serve(() => json({ detail: 'Not found' }, 404));
  mockAuth.email = 'grace@example.com';
  await show(createElement(Track, { alertId: 'al-1', active: true }));
  expect(view.track.objectId).toBeNull();
  await settle();
  expect(view.track).toMatchObject({ status: 'gone', objectId: null });
  expect(sent).toHaveLength(2);
});

test('asks for the location once when it is undecided, and again only on request', async () => {
  os.getForegroundPermissionsAsync.mockResolvedValue(permission('undetermined'));
  os.requestForegroundPermissionsAsync.mockResolvedValue(permission('denied'));
  await show(createElement(Where, { active: true }));
  await settle();
  expect(view.where).toMatchObject({ status: 'denied', observer: null });
  await show(createElement(Where, { active: true }));
  expect(os.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);

  // Opened again with the answer on record: nothing is asked until the person taps.
  await show(createElement(Where, { active: false }));
  os.getForegroundPermissionsAsync.mockResolvedValue(permission('denied'));
  await show(createElement(Where, { active: true }));
  await settle();
  expect(os.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);

  os.requestForegroundPermissionsAsync.mockResolvedValue(permission('granted'));
  await act(() => view.where.request());
  await settle();
  expect(os.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(2);
  expect(view.where).toMatchObject({ status: 'ready', observer: { lat: 45.25, lon: 10.5 } });
  expect(os.watchPositionAsync.mock.calls[0][0]).toMatchObject({
    accuracy: 3,
    distanceInterval: 100,
  });
});

test('keeps the alerted object path when the view comes back, without reading it again', async () => {
  const path = [{ t: 1_700_000_000, lat: 45.5, lon: 10.75, alt_m: 9000 }];
  serve(() => json({ object_id: 'obj-1', created_at: 1_700_000_000, path }));
  await show(createElement(Track, { alertId: 'al-1', active: true }));
  await settle();
  serve(() => json({ detail: 'No such alert' }, 404));
  await show(createElement(Track, { alertId: 'al-1', active: false }));
  await show(createElement(Track, { alertId: 'al-1', active: true }));
  await settle();
  expect(view.track).toEqual({ status: 'ready', note: null, path, objectId: 'obj-1' });
  expect(sent).toHaveLength(1);
});

test('asks for the location once when the view blinks while the prompt is still showing', async () => {
  os.getForegroundPermissionsAsync.mockResolvedValue(permission('undetermined'));
  const prompt = Promise.withResolvers<never>();
  os.requestForegroundPermissionsAsync.mockReturnValue(prompt.promise);
  await show(createElement(Where, { active: true }));
  await settle();
  await show(createElement(Where, { active: false }));
  await show(createElement(Where, { active: true }));
  await settle();
  expect(os.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
  await act(async () => prompt.resolve(permission('granted')));
  await settle();
  expect(view.where).toMatchObject({ status: 'ready', observer: PLACE });
});

test('stops watching the place when it is closed, even if the watch had not started yet', async () => {
  os.getForegroundPermissionsAsync.mockResolvedValue(permission('granted'));
  await show(createElement(Where, { active: true }));
  await settle();
  const [, onFix] = os.watchPositionAsync.mock.calls[0];
  await act(async () => onFix({ coords: { latitude: 45.5, longitude: 10.75 } } as never));
  expect(view.where.observer).toEqual({ lat: 45.5, lon: 10.75 });
  await show(createElement(Where, { active: false }));
  expect(stop).toHaveBeenCalledTimes(1);
  expect(view.where).toMatchObject({ status: 'locating', observer: null });

  const late = Promise.withResolvers<{ remove: () => void }>();
  const lateStop = jest.fn();
  os.watchPositionAsync.mockReturnValue(late.promise);
  await show(createElement(Where, { active: true }));
  await settle();
  await show(createElement(Where, { active: false }));
  await act(async () => late.resolve({ remove: lateStop }));
  expect(lateStop).toHaveBeenCalledTimes(1);
});

test('places the ISS where Skyfield puts it during a visible pass, from the element sets the server sends', async () => {
  // Skyfield 1.55 sees it at azimuth 208.9785, elevation 23.5642 from this made-up point in the
  // open South Atlantic, with the Sun at -8.3 deg.
  jest.setSystemTime(new Date('2026-12-10T21:59:10Z'));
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
  const fetchedAt = '2026-12-10T21:00:00Z';
  serve(() =>
    json({
      available: true,
      stale: false,
      fetched_at: fetchedAt,
      source: 'CelesTrak',
      satellites: [iss],
    }),
  );
  const observer = { lat: -37.5, lon: -30.0 };
  await show(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(Bodies, { observer, active: true }),
    ),
  );
  await settle();
  const satellites = view.bodies.marks.filter((mark) => mark.category === 'satellite');
  expect(satellites.map((mark) => mark.id)).toEqual(['sat-25544']);
  expect(Math.abs(satellites[0].azimuth - 208.9785)).toBeLessThanOrEqual(0.1);
  expect(Math.abs(satellites[0].elevation - 23.5642)).toBeLessThanOrEqual(0.1);
});

test('places the Moon where JPL DE421 puts it on a dark night, alongside the satellites', async () => {
  // DE421 sees it at altitude 26.44, azimuth 265.75 from this made-up place, the Sun far below.
  jest.setSystemTime(new Date('2026-12-20T00:00:00Z'));
  serve(() =>
    json({ available: true, stale: false, fetched_at: null, source: 'CelesTrak', satellites: [] }),
  );
  await show(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(Bodies, { observer: { lat: 46.5, lon: 7.25 }, active: true }),
    ),
  );
  await settle();
  const [moon] = view.bodies.marks.filter((mark) => mark.id === 'moon');
  expect(moon).toMatchObject({ kind: 'body', category: 'moon', name: 'Moon' });
  expect(Math.abs(moon.elevation - 26.44)).toBeLessThanOrEqual(0.1);
  expect(Math.abs(moon.azimuth - 265.75)).toBeLessThanOrEqual(0.1);
});

const ATTRIBUTION = 'Radiosonde data from SondeHub, CC BY-SA 2.0';
const SOURCE = 'Launch Library 2 (The Space Devs)';
// A made-up launch from a made-up pad 130 km from the made-up place the tests below look up from.
const LAUNCH = {
  id: 'b3c1d2e4-0000-4000-8000-000000000001',
  name: 'Test Rocket | Demo 1',
  net: '2026-12-21T14:32:00Z',
  net_precision: 'Minute',
  window_start: '2026-12-21T14:32:00Z',
  window_end: '2026-12-21T16:32:00Z',
  status: 'Go',
  pad_name: 'Demo Pad',
  pad_lat: -36.4,
  pad_lon: -29.5,
  location_name: 'Made-up Range',
  rocket: 'Test Rocket',
  mission_orbit: 'Low Earth Orbit',
};
// The server with every sky source on, no satellites, and the given answers for the balloons and
// the launches.
const serveFeeds = (balloons: Response, launches: Response) =>
  serve((request) => {
    const path = new URL(request.url).pathname;
    if (path === '/api/auth/me/sky/sources') {
      return json({ satellites: true, balloons: true, launches: true });
    }
    if (path === '/api/auth/me/sky/balloons') return balloons;
    if (path === '/api/auth/me/sky/launches') return launches;
    return json({
      available: true,
      stale: false,
      fetched_at: null,
      source: 'CelesTrak',
      satellites: [],
    });
  });

test('places a weather balloon and a rocket launch from the server among the sky objects', async () => {
  // Made-up place in the open South Atlantic; the balloon is 33 deg up, the pad 130 km away.
  jest.setSystemTime(new Date('2026-12-21T14:19:30Z'));
  const balloon = {
    serial: 'T1234567',
    type: 'RS41',
    lat: -37.31,
    lon: -29.76,
    alt_m: 20000,
    vel_v_ms: 5.0,
    vel_h_ms: 8.0,
    heading_deg: 90,
    time: '2026-12-21T14:19:00Z',
  };
  const available = { available: true, stale: false, fetched_at: '2026-12-21T14:19:10Z' };
  serveFeeds(
    json({ ...available, attribution: ATTRIBUTION, balloons: [balloon] }),
    json({ ...available, source: SOURCE, launches: [LAUNCH] }),
  );
  await show(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(Bodies, { observer: { lat: -37.5, lon: -30.0 }, active: true }),
    ),
  );
  // The balloons and the launches are asked only after the sources answer has come back.
  await settle();
  await pass(1);
  await settle();
  const caption = (id: string) => view.bodies.marks.find((mark) => mark.id === id)?.caption;
  expect(caption('balloon-T1234567')).toBe('Weather balloon, 20.0 km, rising');
  expect(caption('launch-b3c1d2e4-0000-4000-8000-000000000001')).toBe('Launch in 13 min');
});

test('asks again a minute after a stale launches answer, and stops counting down to a launch put on hold since', async () => {
  jest.setSystemTime(new Date('2026-12-21T14:19:30Z'));
  const launchAsks = () => sent.filter((request) => request.url.endsWith('/sky/launches')).length;
  // The first ask after a quiet morning gets the copy fetched at 06:00, marked stale, while the
  // server refreshes it; every later ask gets the refreshed copy, in which the launch is on hold.
  const stale = { stale: true, fetched_at: '2026-12-21T06:00:00Z', launches: [LAUNCH] };
  const onHold = { ...LAUNCH, status: 'Hold' };
  const held = { stale: false, fetched_at: '2026-12-21T14:19:32Z', launches: [onHold] };
  const none = { available: false, stale: false, fetched_at: null, source: 'CelesTrak' };
  serve((request) => {
    const path = new URL(request.url).pathname;
    if (path === '/api/auth/me/sky/sources') {
      return json({ satellites: false, balloons: false, launches: true });
    }
    if (path !== '/api/auth/me/sky/launches') return json({ ...none, satellites: [] });
    return json({ available: true, source: SOURCE, ...(launchAsks() === 1 ? stale : held) });
  });
  await show(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(Bodies, { observer: { lat: -37.5, lon: -30.0 }, active: true }),
    ),
  );
  await settle();
  await pass(1);
  await settle();
  const caption = () => view.bodies.marks.find((mark) => mark.category === 'launch')?.caption;
  expect(caption()).toBe('Launch in 13 min');
  await pass(2 * 60_000);
  await settle();
  expect(launchAsks()).toBe(2);
  expect(caption()).toBeUndefined();
});

const asksFor = (source: string) =>
  sent.filter((request) => request.url.endsWith(`/sky/${source}`)).length;

test('asks again a minute after the server had no satellites or launches to give, and no sooner', async () => {
  const none = { available: false, stale: false, fetched_at: null };
  serve(({ url }) => {
    if (url.endsWith('/sky/launches')) return json({ ...none, source: SOURCE, launches: [] });
    if (url.endsWith('/sky/satellites')) {
      return json({ ...none, source: 'CelesTrak', satellites: [] });
    }
    return json({ satellites: true, balloons: false, launches: true });
  });
  await show(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(Bodies, { observer: { lat: -37.5, lon: -30.0 }, active: true }),
    ),
  );
  await settle();
  await pass(1);
  await settle();
  await pass(59_000);
  expect([asksFor('satellites'), asksFor('launches')]).toEqual([1, 1]);
  await pass(1_000);
  expect([asksFor('satellites'), asksFor('launches')]).toEqual([2, 2]);
});

test('asks again a minute after satellites and launches could not be loaded', async () => {
  serve(({ url }) =>
    url.endsWith('/sky/sources')
      ? json({ satellites: true, balloons: false, launches: true })
      : json({ detail: 'Bad gateway' }, 502),
  );
  await show(
    createElement(
      QueryClientProvider,
      { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
      createElement(Bodies, { observer: { lat: -37.5, lon: -30.0 }, active: true }),
    ),
  );
  await settle();
  await pass(1);
  await settle();
  expect(view.bodies.notes.map((note) => note.text)).toEqual([
    'Could not load satellites.',
    'Could not load rocket launches.',
  ]);
  await pass(59_000);
  expect([asksFor('satellites'), asksFor('launches')]).toEqual([1, 1]);
  await pass(1_000);
  expect([asksFor('satellites'), asksFor('launches')]).toEqual([2, 2]);
});

test('keeps the notes while it asks again which sources are on, after it could not learn that', async () => {
  const none = { available: false, stale: false, fetched_at: null, source: 'CelesTrak' };
  const reply = ({ url }: Request) =>
    url.endsWith('/sky/sources') ? json({}, 502) : json({ ...none, satellites: [] });
  serve(reply);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const bodies = createElement(Bodies, { observer: { lat: -37.5, lon: -30.0 }, active: true });
  await show(createElement(QueryClientProvider, { client }, bodies));
  await settle();
  const notes = [
    'Satellites are not available right now.',
    'Could not load weather balloons.',
    'Could not load rocket launches.',
  ];
  expect(view.bodies.notes.map((note) => note.text)).toEqual(notes);
  // The next ask is still out when the notes are read again.
  serve(reply, 5_000);
  await pass(61_000);
  expect(asksFor('sources')).toBe(2);
  expect(view.bodies.notes.map((note) => note.text)).toEqual(notes);
});

test('says when weather balloons and rocket launches are not available, without breaking the view', async () => {
  const down = { available: false, stale: false, fetched_at: null };
  serveFeeds(
    json({ ...down, attribution: ATTRIBUTION, balloons: [] }),
    json({ detail: 'Upstream failed' }, 500),
  );
  // A made-up place in the open South Atlantic.
  await show(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(Bodies, { observer: { lat: -37.5, lon: -30.0 }, active: true }),
    ),
  );
  // The client retries the failed launches request 3 times, 1, 2 and 4 s apart.
  await settle();
  await pass(7_500);
  await settle();
  expect(view.bodies.notes).toContainEqual({
    source: 'balloons',
    text: 'Weather balloons are not available right now.',
  });
  expect(view.bodies.notes).toContainEqual({
    source: 'launches',
    text: 'Could not load rocket launches.',
  });
  const [ask] = sent.filter((request) => request.url.includes('/sky/balloons'));
  expect(ask.method).toBe('POST');
  expect(ask.url).not.toContain('?');
  expect(await ask.json()).toEqual({ lat: -37.5, lon: -30.0 });
});

test('shows no note and no mark for the sky sources the server has switched off', async () => {
  // What the server answers with every sky source switched off.
  const none = { available: false, stale: false, fetched_at: null, source: 'CelesTrak' };
  serve((request) =>
    new URL(request.url).pathname === '/api/auth/me/sky/sources'
      ? json({ satellites: false, balloons: false, launches: false })
      : json({ ...none, satellites: [] }),
  );
  await show(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(Bodies, { observer: { lat: -37.5, lon: -30.0 }, active: true }),
    ),
  );
  await settle();
  expect(view.bodies.notes).toEqual([]);
  const switchedOff = ['satellite', 'balloon', 'launch'];
  expect(view.bodies.marks.filter((mark) => switchedOff.includes(mark.category))).toEqual([]);
  // Nor are the satellites asked for every minute, as they are while a copy is on its way.
  await pass(29 * 60_000);
  expect(asksFor('satellites')).toBe(1);
  await pass(60_000);
  expect(asksFor('satellites')).toBe(2);
});
