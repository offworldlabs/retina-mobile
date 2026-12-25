/// <reference types="jest" />
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement, Fragment, type ReactElement } from 'react';
import { AppState, BackHandler } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createRoot, type TestNode } from 'test-renderer';

import type { SkyLaunch } from '@/api';
import { satelliteGroundPoints } from '@/features/sky/satellites/satelliteMarks';

import { AircraftSheet } from '../AircraftSheet';
import { basemapStyle } from '../basemap';
import { feedBoxOf, parseFrame, toFeatureCollection } from '../feed';
import { LaunchSheet } from '../LaunchSheet';
import { createAircraftIdentity } from '../identity';
import { LiveMap } from '../LiveMap';
import {
  finishMapFocus,
  pendingMapFocus,
  pendingMapNote,
  requestMapFocus,
  requestMapNote,
} from '../link';
import { createLiveFeed, type LiveFeedState } from '../liveFeed';
import { MapNote } from '../MapNote';
import { motionPlan, startGlide, stepGlide, takeFix, type MotionPlan } from '../motion';
import { nearestFeature } from '../pick';
import { SkyButton } from '../SkyButton';
import {
  balloonCollection,
  launchPadCollection,
  launchPadsOnMap,
  satelliteCollection,
} from '../skyLayers';

const mockRouter = { push: jest.fn() };
// The navigator's state, wrapped in the root route the way expo-router reports it, and the
// listeners it tells when that changes.
const mockNav = {
  state: { routes: [{ name: '__root', state: { routes: [{ name: '(tabs)' }] } }] },
  listeners: new Set<(event: { data: { state: object } }) => void>(),
  isReady: () => true,
  getRootState: () => mockNav.state,
  addListener: (_event: 'state', listener: (event: { data: { state: object } }) => void) => {
    mockNav.listeners.add(listener);
    return () => void mockNav.listeners.delete(listener);
  },
  show(...names: string[]) {
    const routes = names.map((name) => ({ name }));
    mockNav.state = { routes: [{ name: '__root', state: { routes } }] };
    mockNav.listeners.forEach((listener) => listener({ data: { state: mockNav.state } }));
  },
};
const mockFocus = { map: true };
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => mockRouter,
  useNavigationContainerRef: () => mockNav,
  useIsFocused: () => mockFocus.map,
}));

// The map's native view stands in as plain views; its camera and layers draw nothing.
jest.mock('@maplibre/maplibre-react-native', () => {
  const { createElement: element } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Group = ({ id, onPress, children }: Record<string, unknown>) =>
    element(View, { testID: id, onPress }, children);
  return {
    Map: Group,
    GeoJSONSource: Group,
    Camera: () => null,
    Layer: () => null,
    Images: () => null,
  };
});

// Every read of the phone's place, counted: the permission, the last known place and a new fix.
const mockPlaceReads = { permission: 0, lastKnown: 0, fix: 0 };
jest.mock('expo-location', () => ({
  getLastKnownPositionAsync: async () => ((mockPlaceReads.lastKnown += 1), null),
}));
jest.mock('@/features/alerts/location', () => ({
  readLocationPermission: async () => ((mockPlaceReads.permission += 1), 'granted'),
  currentPlace: async () => ((mockPlaceReads.fix += 1), { lat: -37.5, lon: -30.0 }),
}));

const mockAuth = { status: 'signed-in' };
jest.mock('@/auth', () => ({
  ...jest.requireActual('@/auth'),
  useAuth: () => ({ state: mockAuth }),
}));

// The app config the native build embeds; jest-expo's stand-in carries no `extra`.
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

// Outside the mock factory, so it outlives a module reset the way the keychain outlives the app.
const mockKeychain = new Map<string, string>();

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: async (key: string) => mockKeychain.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockKeychain.set(key, value),
  deleteItemAsync: async (key: string) => void mockKeychain.delete(key),
}));

// The process running the tests, whose time zone Date and Intl both read: jest gives each test
// file its own copy of process.env. A zone a test moves is put back after it.
const host: typeof process = jest.requireActual('node:vm').runInThisContext('process');
const hostZone = host.env.TZ;

afterEach(() => {
  jest.useRealTimers();
  if (hostZone === undefined) delete host.env.TZ;
  else host.env.TZ = hostZone;
});

test('turns a feed frame into one point per aircraft with a position', () => {
  const frame = parseFrame({
    now: 1700000000,
    aircraft: [
      { hex: 'abc123', lat: 10.5, lon: 20.25, flight: 'TST12  ', alt_baro: 35000, track: 90 },
      { hex: 'def456', lat: -5, lon: 179.5, alt_m: 1000 },
      { hex: 'bad789', lat: 95, lon: 20 },
    ],
    viewport: { bbox: [-10, 10, 20, 180], clipped: true },
  });

  expect(frame?.clipped).toBe(true);
  expect(toFeatureCollection((frame?.aircraft ?? []).map((a) => [a.hex, a] as const))).toEqual({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [20.25, 10.5] },
        properties: { id: 'abc123', hex: 'abc123', track: 90, callsign: 'TST12', alt: 35000 },
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [179.5, -5] },
        properties: { id: 'def456', hex: 'def456', track: null, callsign: null, alt: 3281 },
      },
    ],
  });
});

test('binds the feed to the view, across the antimeridian and world-wide', () => {
  expect(feedBoxOf({ south: 50, west: 10, north: 52, east: 14 })).toEqual([50, 10, 52, 14]);
  expect(feedBoxOf({ south: -20, west: 170, north: -10, east: 190 })).toEqual([
    -20, 170, -10, -170,
  ]);
  expect(feedBoxOf({ south: -100, west: -250, north: 100, east: 200 })).toEqual([
    -90, -180, 90, 180,
  ]);
});

class FakeSocket {
  static made: FakeSocket[] = [];
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.made.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {}
}

test('sends the box on open, settles moves, backs off reconnects and stays stopped', () => {
  jest.useFakeTimers();
  const sockets = FakeSocket.made;
  const feed = createLiveFeed({
    apiBaseUrl: 'https://api.example.com',
    onUpdate: () => {},
    WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
    fetchFrame: () => new Promise(() => {}),
    isOffline: () => false,
  });
  feed.setBox([50, 10, 52, 14]);
  feed.start();
  expect(sockets.map((s) => s.url)).toEqual(['wss://api.example.com/ws/aircraft/live']);

  sockets[0].onopen?.();
  expect(sockets[0].sent).toEqual(['{"type":"viewport","bbox":[50,10,52,14]}']);

  feed.setBox([50, 11, 52, 15]);
  jest.advanceTimersByTime(100);
  feed.setBox([50, 12, 52, 16]);
  jest.advanceTimersByTime(299);
  expect(sockets[0].sent).toHaveLength(1);
  jest.advanceTimersByTime(1);
  expect(sockets[0].sent).toEqual([
    '{"type":"viewport","bbox":[50,10,52,14]}',
    '{"type":"viewport","bbox":[50,12,52,16]}',
  ]);

  sockets[0].onclose?.();
  jest.advanceTimersByTime(2999);
  expect(sockets).toHaveLength(1);
  jest.advanceTimersByTime(1);
  expect(sockets).toHaveLength(2);

  // Accepted, then closed before any frame: the backoff goes on growing.
  sockets[1].onopen?.();
  expect(sockets[1].sent).toEqual(['{"type":"viewport","bbox":[50,12,52,16]}']);
  sockets[1].onclose?.();
  jest.advanceTimersByTime(5999);
  expect(sockets).toHaveLength(2);
  jest.advanceTimersByTime(1);
  expect(sockets).toHaveLength(3);

  const lateClose = sockets[2].onclose;
  feed.stop();
  lateClose?.();
  jest.advanceTimersByTime(60_000);
  expect(sockets).toHaveLength(3);
});

test('closes a socket stopped while connecting once it opens late', () => {
  // React Native's Android socket: close() does nothing until the handshake is done.
  class AndroidSocket extends FakeSocket {
    static CONNECTING = 0;
    readyState = 0;
    close() {
      if (this.readyState === 1) this.readyState = 3;
    }
  }
  const statuses: string[] = [];
  const feed = createLiveFeed({
    apiBaseUrl: 'https://api.example.com',
    onUpdate: (state) => statuses.push(state.status),
    WebSocketImpl: AndroidSocket as unknown as typeof WebSocket,
    fetchFrame: () => new Promise(() => {}),
    isOffline: () => false,
  });
  feed.start();
  feed.setBox([50, 10, 52, 14]);
  feed.stop();
  const socket = FakeSocket.made[FakeSocket.made.length - 1] as AndroidSocket;
  socket.readyState = 1;
  socket.onopen?.();
  expect(socket.readyState).toBe(3);
  expect(statuses).toEqual(['connecting', 'paused']);
});

test('keeps an aircraft under one id across the renames the server makes', () => {
  jest.useFakeTimers();
  const states: LiveFeedState[] = [];
  const feed = createLiveFeed({
    apiBaseUrl: 'https://api.example.com',
    onUpdate: (state) => states.push(state),
    WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
    fetchFrame: () => new Promise(() => {}),
    isOffline: () => false,
  });
  feed.setBox([50, 10, 52, 14]);
  feed.start();
  const socket = FakeSocket.made[FakeSocket.made.length - 1];
  socket.onopen?.();
  // Each aircraft shown, as [id, hex].
  const send = (aircraft: object[]) => {
    socket.onmessage?.({ data: JSON.stringify({ aircraft }) });
    return states[states.length - 1].collection.features.map((f) => [
      f.properties.id,
      f.properties.hex,
    ]);
  };

  expect(
    send([
      { hex: 'df5341', lat: 51, lon: 12 },
      { hex: '2df10f', lat: 50, lon: 11 },
    ]),
  ).toEqual([
    ['df5341', 'df5341'],
    ['2df10f', '2df10f'],
  ]);
  expect(
    send([
      {
        hex: 'mn811cddc02e',
        ground_truth_hex: 'obj-00014',
        adsb_hex: 'df5341',
        lat: 51.01,
        lon: 12,
      },
      { hex: 'mn9d1f8293d5', adsb_hex: '2df10f', lat: 50.01, lon: 11, multinode: true },
    ]),
  ).toEqual([
    ['df5341', 'mn811cddc02e'],
    ['2df10f', 'mn9d1f8293d5'],
  ]);
  expect(
    send([
      { hex: 'mn811cddc02e', ground_truth_hex: 'fd801a', adsb_hex: 'df5341', lat: 51.02, lon: 12 },
    ]),
  ).toEqual([['df5341', 'mn811cddc02e']]);
  expect(
    send([{ hex: 'mn5c0ffee0001', predecessor_hex: 'mn811cddc02e', lat: 51.03, lon: 12 }]),
  ).toEqual([['df5341', 'mn5c0ffee0001']]);
  expect(states[states.length - 1].aircraft.get('df5341')?.hex).toBe('mn5c0ffee0001');
  expect(states[states.length - 1].idFor?.('mn811cddc02e')).toBe('df5341');

  // The simulator's truth match moves to another aircraft, which turns up 30 km away, and then the
  // solve drops out for a frame: the solve's id never passes to that aircraft.
  const solve = { hex: 'mn6b9fecf3a5', adsb_hex: '4caad5', lat: 50.5, lon: 13 };
  expect(send([{ ...solve, ground_truth_hex: '4876ba' }])).toEqual([['4caad5', 'mn6b9fecf3a5']]);
  const other = { hex: '4876ba', lat: 50.77, lon: 13 };
  expect(send([{ ...solve, ground_truth_hex: 'd9b78b' }, other])).toEqual([
    ['4caad5', 'mn6b9fecf3a5'],
    ['4876ba', '4876ba'],
  ]);
  expect(send([other])).toEqual([['4876ba', '4876ba']]);
  feed.stop();
});

test('keeps recent positions for the tracked aircraft only, through a rename, afresh for another', () => {
  jest.useFakeTimers();
  const states: LiveFeedState[] = [];
  const feed = createLiveFeed({
    apiBaseUrl: 'https://api.example.com',
    onUpdate: (state) => states.push(state),
    WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
    fetchFrame: () => new Promise(() => {}),
    isOffline: () => false,
  });
  feed.setBox([50, 10, 52, 14]);
  feed.start();
  const socket = FakeSocket.made[FakeSocket.made.length - 1];
  socket.onopen?.();
  const trail = () => states[states.length - 1].trail;
  const send = (aircraft: object[]) => {
    socket.onmessage?.({ data: JSON.stringify({ aircraft }) });
    return trail();
  };
  const other = (ts: number) => ({
    hex: '2df10f',
    lat: 50,
    lon: 11,
    recent_positions: [[49.9, 11, 9000, ts]],
  });

  // Asked for by its solve hex, shown under its transponder's.
  feed.setTracked('mn811cddc02e');
  const solve = {
    hex: 'mn811cddc02e',
    adsb_hex: 'df5341',
    lat: 51.01,
    lon: 12,
    recent_positions: [
      [51.01, 12, 3000, 101],
      [51, 12, 3000, 100],
    ],
  };
  expect(send([other(100), solve])).toEqual([
    [51, 12, 3000, 100],
    [51.01, 12, 3000, 101],
  ]);
  feed.setTracked(states[states.length - 1].idFor?.('mn811cddc02e') ?? null);
  const renamed = {
    hex: 'mn5c0ffee0001',
    predecessor_hex: 'mn811cddc02e',
    lat: 51.03,
    lon: 12,
    recent_positions: [
      [51.02, 12, 3100, 102],
      [51.03, 12, 3200, 103],
    ],
  };
  expect(send([other(102), renamed])).toEqual([
    [51, 12, 3000, 100],
    [51.01, 12, 3000, 101],
    [51.02, 12, 3100, 102],
    [51.03, 12, 3200, 103],
  ]);

  feed.setTracked('2df10f');
  expect(trail()).toEqual([]);
  expect(send([other(104), renamed])).toEqual([[49.9, 11, 9000, 104]]);
  feed.stop();
});

test('applies the newest waiting map focus request, once', () => {
  requestMapFocus({ hex: 'abc123', lat: 10, lon: 20, callsign: 'TST1' });
  requestMapFocus({ hex: 'def456', lat: 11, lon: 21, callsign: null });
  const newest = pendingMapFocus();
  expect(newest).toMatchObject({ hex: 'def456', lat: 11, lon: 21, callsign: null });

  // Finishing the replaced request leaves the newer one waiting.
  finishMapFocus((newest?.seq ?? 0) - 1);
  expect(pendingMapFocus()).toBe(newest);
  finishMapFocus(newest?.seq ?? 0);
  expect(pendingMapFocus()).toBeNull();
});

test('keeps the fresher of two entries for one aircraft, the solve on a tie, both when far apart', () => {
  const hexes = (aircraft: object[]) => {
    const shown = createAircraftIdentity().resolve(parseFrame({ aircraft })?.aircraft ?? [], 0);
    return [...shown.values()].map((a) => a.hex);
  };
  const adsb = { hex: '2df10f', lat: 51, lon: 12 };
  const solve = { hex: 'mn9d1f8293d5', adsb_hex: '2df10f', lat: 51.01, lon: 12.01 };

  expect(
    hexes([
      { ...adsb, seen: 0.5 },
      { ...solve, multinode: true, seen: 2 },
    ]),
  ).toEqual(['2df10f']);
  expect(
    hexes([
      { ...solve, multinode: true, seen: 1 },
      { ...adsb, seen: 1 },
    ]),
  ).toEqual(['mn9d1f8293d5']);
  // 4 km apart: two aircraft, whatever their keys say.
  expect(hexes([solve, { ...solve, hex: 'mn0c4fe2b7a1', lat: 51.046 }])).toEqual([
    'mn9d1f8293d5',
    'mn0c4fe2b7a1',
  ]);
});

test('picks the feature nearest the tap as drawn on screen', () => {
  const at = (lon: number, lat: number) => ({
    geometry: { type: 'Point', coordinates: [lon, lat] },
  });
  // This far north 0.9 degrees east is drawn closer than 0.6 degrees north.
  const east = at(0.9, 70);
  const north = at(0, 70.6);
  expect(nearestFeature([0, 70], [north, east])).toBe(east);
});

test('glides aircraft between frames, at most a frame past the feed, and puts a jump in place', () => {
  const glide = startGlide({ lat: 10, lon: 20, gs: 400, track: 90 }, 0);
  for (const now of [100, 200, 300, 400, 500]) stepGlide(glide, now, 0.1);
  expect(glide.lat).toBeCloseTo(10, 9);
  expect(glide.lon).toBeCloseTo(20.000376423, 9);

  // Seconds without a frame: reckoned one second of travel ahead and no further.
  for (let i = 0; i < 100; i += 1) stepGlide(glide, 5000, 0.1);
  expect(glide.lon).toBeCloseTo(20.00187704, 8);

  const turning = startGlide({ lat: 0, lon: 0, gs: 300, track: 359 }, 0);
  takeFix(turning, { lat: 0.001, lon: 0, gs: 300, track: 1 }, 1000);
  stepGlide(turning, 1000, 0.1);
  expect(turning.track).toBeCloseTo(359.3325, 4);

  const jumping = startGlide({ lat: 50, lon: 10 }, 0);
  // 1.4 km in a second glides; 5.7 km in a second is a glitch, drawn where the fix is.
  takeFix(jumping, { lat: 50, lon: 10.02 }, 1000);
  expect([jumping.lat, jumping.lon]).toEqual([50, 10]);
  takeFix(jumping, { lat: 50.05, lon: 10.02 }, 2000);
  expect([jumping.lat, jumping.lon]).toEqual([50.05, 10.02]);
});

test('steps aircraft less often as there are more or a step costs more, never with reduce motion', () => {
  const plan = (count: number, cost = 0, previous?: MotionPlan) =>
    motionPlan(count, cost, false, previous);
  const still = { smooth: false, intervalMs: 1000 };
  expect([100, 1000].map((n) => plan(n).intervalMs)).toEqual([33, 250]);
  expect(plan(1501)).toEqual(still);

  // Over a quarter of the interval steps down; back up only under a tenth of the faster one.
  const slowed = plan(100, 9);
  expect(slowed).toEqual({ smooth: true, intervalMs: 50 });
  expect(plan(100, 5, slowed)).toEqual(slowed);
  expect(plan(100, 3, slowed)).toEqual({ smooth: true, intervalMs: 33 });
  expect(plan(1000, 70)).toEqual(still);
  expect(plan(1000, 30, still)).toEqual(still);
  expect(plan(1000, 20, still)).toEqual({ smooth: true, intervalMs: 250 });

  expect(motionPlan(10, 0, true)).toEqual(still);
});

type Basemap = typeof import('../basemap');

// A new app run: the module's memory is gone, the keychain is not.
function startApp(): Basemap {
  let basemap: Basemap | undefined;
  jest.isolateModules(() => {
    basemap = jest.requireActual<Basemap>('../basemap');
  });
  return basemap!;
}

test('keeps the basemap picked across restarts until cleared, and reads an unknown one as none', async () => {
  await startApp().saveBasemapChoice('osm');
  await expect(startApp().loadBasemapChoice()).resolves.toBe('osm');

  await startApp().saveBasemapChoice(null);
  expect(mockKeychain.has('retina.map.basemap')).toBe(false);
  await expect(startApp().loadBasemapChoice()).resolves.toBeNull();

  mockKeychain.set('retina.map.basemap', 'satellite');
  await expect(startApp().loadBasemapChoice()).resolves.toBeNull();
});

test('puts the CARTO key on CARTO tiles only', () => {
  const tilesOf = (style: ReturnType<typeof basemapStyle>) =>
    (style.sources.basemap as { tiles: string[] }).tiles;

  expect(tilesOf(basemapStyle('voyager', ' k&y ', 'light'))).toEqual([
    'https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png?key=k%26y',
    'https://b.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png?key=k%26y',
    'https://c.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png?key=k%26y',
    'https://d.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png?key=k%26y',
  ]);
  expect(tilesOf(basemapStyle('osm', 'k&y', 'dark'))).toEqual([
    'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  ]);
  expect(tilesOf(basemapStyle('dark', '  ', 'dark'))).toEqual([
    'https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png',
    'https://b.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png',
    'https://c.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png',
    'https://d.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png',
  ]);
});

test('Back closes the card open on the map, and is left alone with none open or under another screen', async () => {
  jest.useFakeTimers();
  const handlers: Parameters<typeof BackHandler.addEventListener>[1][] = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    handlers.push(handler);
    return { remove: () => void handlers.splice(handlers.indexOf(handler), 1) };
  });
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 404 }));
  const root = createRoot();
  const client = new QueryClient();
  const frame = { x: 0, y: 0, width: 390, height: 844 };
  const initialMetrics = { frame, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
  const show = () => {
    const map = createElement(QueryClientProvider, { client }, createElement(LiveMap));
    return act(async () => root.render(createElement(SafeAreaProvider, { initialMetrics }, map)));
  };
  const cards = () =>
    root.container.queryAll((node) => node.props.accessibilityLabel === 'Node details').length;
  const openCard = () => {
    const [nodes] = root.container.queryAll((node) => node.props.testID === 'nodes');
    const features = [
      { geometry: { type: 'Point', coordinates: [20.25, 10.5] }, properties: { ref: 'nde-1' } },
    ];
    const nativeEvent = { lngLat: [20.25, 10.5], features };
    return act(async () => nodes.props.onPress({ stopPropagation: () => {}, nativeEvent }));
  };
  // Whether the map takes the press; what it does not take goes to the navigator, then the system.
  const back = () => act(async () => handlers.some((handler) => handler({} as never)));

  await show();
  expect(await back()).toBe(false);
  await openCard();
  expect(cards()).toBe(1);
  expect(await back()).toBe(true);
  expect(cards()).toBe(0);
  expect(await back()).toBe(false);

  await openCard();
  mockFocus.map = false;
  await show();
  expect(await back()).toBe(false);
  expect(cards()).toBe(1);

  mockFocus.map = true;
  await act(async () => root.unmount());
  jest.restoreAllMocks();
});

test('puts each satellite at the point below it, marked visible when it can be seen from the place', () => {
  // CelesTrak's ISS element set; the expected point is Skyfield 1.55's sub-point for this moment.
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
    MEAN_MOTION_DDOT: 0,
  };
  // A made-up point in the open ocean.
  const place = { lat: -37.5, lon: -30.0 };
  const at = new Date('2026-12-10T21:59:10Z');
  const { features } = satelliteCollection(satelliteGroundPoints([iss], place, at), true);
  expect(features).toHaveLength(1);
  const [{ geometry, properties }] = features;
  expect(properties).toEqual({ id: 'sat-25544', name: 'ISS (ZARYA)', visible: true });
  expect(Math.abs(geometry.coordinates[0] - -34.9055)).toBeLessThan(0.1);
  expect(Math.abs(geometry.coordinates[1] - -43.827)).toBeLessThan(0.1);
});

/** A made-up launch from a made-up pad. */
const launchFrom = (
  id: string,
  pad: string,
  at: [number, number],
  net: string,
  precision: string,
) =>
  ({
    id,
    name: `Made-up flight ${id}`,
    net,
    net_precision: precision,
    window_start: net,
    window_end: net,
    status: 'Go',
    pad_name: pad,
    pad_lat: at[0],
    pad_lon: at[1],
    location_name: 'Made-up Spaceport',
    rocket: null,
    mission_orbit: null,
  }) satisfies SkyLaunch;

test('marks each weather balloon where it reported and only the launch pads within 1000 km', () => {
  // Made-up balloons and pads around a made-up point in the open ocean: pad A is about 130 km
  // away, pad B about 1900 km.
  const place = { lat: -37.5, lon: -30.0 };
  const sonde = { type: 'RS41', alt_m: 20000, vel_v_ms: 5.1, vel_h_ms: null, heading_deg: null };
  const balloons = [
    { ...sonde, serial: 'Z1234567', lat: -37.1, lon: -30.4, time: '2026-12-21T12:00:00Z' },
    { ...sonde, serial: 'Z7654321', lat: -38.2, lon: -29.6, time: '2026-12-21T12:01:00Z' },
  ];
  expect(balloonCollection(balloons).features).toEqual([
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [-30.4, -37.1] },
      properties: { id: 'balloon-Z1234567', serial: 'Z1234567' },
    },
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [-29.6, -38.2] },
      properties: { id: 'balloon-Z7654321', serial: 'Z7654321' },
    },
  ]);

  const launches = [
    launchFrom('a-1', 'Made-up Pad A', [-36.4, -29.5], '2026-12-22T10:00:00Z', 'Minute'),
    launchFrom('b-1', 'Made-up Pad B', [-20.0, -30.0], '2026-12-22T11:00:00Z', 'Minute'),
    launchFrom('a-2', 'Made-up Pad A', [-36.4, -29.5], '2026-12-23T00:00:00Z', 'Day'),
  ];
  expect(launchPadCollection(launchPadsOnMap(launches, place)).features).toEqual([
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [-29.5, -36.4] },
      properties: { key: 'Made-up Pad A@-36.4,-29.5', name: 'Made-up Pad A', count: 2 },
    },
  ]);
});

test('writes each launch time on the pad card only as precisely as it is known', async () => {
  // The phone is in India's time zone, half an hour off whole UTC hours.
  host.env.TZ = 'Asia/Kolkata';
  const at: [number, number] = [-36.4, -29.5];
  const pad = {
    key: 'Made-up Pad A@-36.4,-29.5',
    name: 'Made-up Pad A',
    locationName: 'Made-up Spaceport',
    lat: at[0],
    lon: at[1],
    distanceKm: 130,
    launches: [
      {
        ...launchFrom('to-the-minute', 'Made-up Pad A', at, '2026-12-21T14:32:00Z', 'Minute'),
        status: 'Deployed',
      },
      launchFrom('to-the-hour', 'Made-up Pad A', at, '2026-12-26T11:40:00Z', 'Hour'),
      launchFrom('to-the-day', 'Made-up Pad A', at, '2026-12-21T00:00:00Z', 'Day'),
      launchFrom('to-the-half-year', 'Made-up Pad A', at, '2027-01-01T00:00:00Z', 'Year Half 1'),
    ],
  };
  const root = createRoot();
  await act(async () => root.render(createElement(LaunchSheet, { pad, onClose: () => {} })));
  // Each row is one element a screen reader reads as its text, so this is what both show.
  const textOf = (node: TestNode): string =>
    typeof node === 'string' ? node : node.children.map(textOf).join(' ');
  const row = (id: string) =>
    textOf(root.container.queryAll((node) => node.props.testID === `map-launch-${id}`)[0]);

  expect(row('to-the-minute')).toContain('Mon 21 Dec, 20:02');
  expect(row('to-the-minute')).toContain('Payload deployed');
  expect(row('to-the-hour')).toContain('Sat 26 Dec, around 17:10');
  expect(row('to-the-day')).toContain('Mon 21 Dec 2026');
  expect(row('to-the-day')).not.toMatch(/\d{2}:\d{2}/);
  expect(row('to-the-half-year')).toContain('January to June 2027');
  await act(async () => root.unmount());
});

test('reads no place, asks for no balloons or launches and notes neither while the server has them off', async () => {
  jest.useFakeTimers();
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  const asked: string[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = new URL((input as Request).url).pathname;
    asked.push(path);
    const answers: Record<string, object> = {
      '/api/auth/me/sky/sources': { satellites: false, balloons: false, launches: false },
      '/api/auth/me/sky/satellites': {
        available: false,
        stale: false,
        fetched_at: null,
        source: 'CelesTrak',
        satellites: [],
      },
    };
    const body = JSON.stringify(answers[path] ?? {});
    const headers = { 'Content-Type': 'application/json' };
    return new Response(body, { status: path in answers ? 200 : 404, headers });
  });
  const root = createRoot();
  const frame = { x: 0, y: 0, width: 390, height: 844 };
  const metrics = { frame, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
  const map = createElement(
    QueryClientProvider,
    { client: new QueryClient() },
    createElement(LiveMap),
  );
  await act(async () =>
    root.render(createElement(SafeAreaProvider, { initialMetrics: metrics }, map)),
  );
  // Three minutes with the map open.
  for (let i = 0; i < 18; i++) await act(() => jest.advanceTimersByTimeAsync(10_000));
  const notes = root.container.queryAll((node) =>
    ['map-note-balloons', 'map-note-launches'].includes(node.props.testID),
  );
  const skyAsks = asked.filter((path) => path.startsWith('/api/auth/me/sky/')).sort();
  await act(async () => root.unmount());
  jest.restoreAllMocks();

  expect(mockPlaceReads).toEqual({ permission: 0, lastKnown: 0, fix: 0 });
  expect(skyAsks).toEqual(['/api/auth/me/sky/satellites', '/api/auth/me/sky/sources']);
  expect(notes).toEqual([]);
});

describe('the entries to the sky view', () => {
  let root: ReturnType<typeof createRoot>;
  const show = (element: ReactElement) => act(async () => root.render(element));
  const labelled = (label: string) =>
    root.container.queryAll((node) => node.props.accessibilityLabel === label)[0];
  const press = (label: string) =>
    act(async () => labelled(label)?.props.onClick({ nativeEvent: {} }));
  const sheet = (props: object) =>
    createElement(AircraftSheet, {
      id: 'abc123',
      aircraft: undefined,
      nodesByRef: new Map(),
      onClose: () => {},
      ...props,
    });
  const plane = { hex: 'abc123', lat: 10.5, lon: 20.25, flight: 'TST12' };
  // The map's button and a card from an alert, which it shows together.
  const entries = () =>
    createElement(
      Fragment,
      null,
      createElement(SkyButton),
      sheet({ aircraft: plane, alertId: 'al-1' }),
    );

  beforeEach(() => {
    mockRouter.push.mockClear();
    mockAuth.status = 'signed-in';
    root = createRoot();
  });
  // The sky view comes up over the map and goes again.
  const closeSky = () => {
    mockNav.show('(tabs)', 'sky');
    mockNav.show('(tabs)');
  };
  afterEach(async () => {
    closeSky();
    await act(async () => root.unmount());
  });

  test('a card opened from an alert opens the sky view for it, with the aircraft shown or still sought', async () => {
    await show(sheet({ aircraft: plane, alertId: 'al-1' }));
    await press('Look in the sky');
    closeSky();
    await show(sheet({ finding: { hex: 'abc123', callsign: 'TST12' }, alertId: 'al-1' }));
    await press('Look in the sky');
    const opened = [{ pathname: '/sky', params: { alertId: 'al-1' } }];
    expect(mockRouter.push.mock.calls).toEqual([opened, opened]);
  });

  test('pressing an entry again before the sky view is closed opens no second one', async () => {
    await show(entries());
    await press('Open sky view');
    await press('Open sky view');
    await press('Look in the sky');
    expect(mockRouter.push.mock.calls).toEqual([['/sky']]);
  });

  test('an entry opens the sky view again once it has been closed, shown again or not', async () => {
    await show(entries());
    await press('Open sky view');
    mockNav.show('(tabs)', 'sky');
    // The map takes its button away while the sky view is up; the card stays.
    await show(sheet({ aircraft: plane, alertId: 'al-1' }));
    await press('Look in the sky');
    mockNav.show('(tabs)');
    await show(entries());
    await press('Open sky view');
    expect(mockRouter.push.mock.calls).toEqual([['/sky'], ['/sky']]);
  });

  test('a press that opens nothing does not hold back the next one', async () => {
    jest.useFakeTimers();
    mockRouter.push.mockImplementationOnce(() => {
      throw new Error('no navigator');
    });
    await show(createElement(SkyButton));
    await press('Open sky view');
    await press('Open sky view');
    await press('Open sky view');
    await act(async () => jest.advanceTimersByTime(60_000));
    await press('Open sky view');
    expect(mockRouter.push).toHaveBeenCalledTimes(3);
  });

  test('a note about an alert opens the sky view for it once and goes away, while a plain note has none', async () => {
    await show(createElement(MapNote, { text: 'That object is no longer in view.' }));
    expect(labelled('Look in the sky')).toBeUndefined();

    requestMapNote('That object is no longer in view.', 'al-1');
    await show(
      createElement(MapNote, { text: 'That object is no longer in view.', alertId: 'al-1' }),
    );
    await press('Look in the sky');
    await press('Look in the sky');
    expect(mockRouter.push.mock.calls).toEqual([
      [{ pathname: '/sky', params: { alertId: 'al-1' } }],
    ]);
    expect(pendingMapNote()).toBeNull();
  });

  test('a card opened any other way has no sky view', async () => {
    await show(sheet({ aircraft: plane }));
    expect(labelled('Aircraft details')).toBeDefined();
    expect(labelled('Look in the sky')).toBeUndefined();
  });

  test('the sky button on the map opens the sky view for planes only', async () => {
    await show(createElement(SkyButton));
    await press('Open sky view');
    expect(mockRouter.push.mock.calls).toEqual([['/sky']]);
  });

  test('the sky button is not offered to a signed-out visitor', async () => {
    mockAuth.status = 'signed-out';
    await show(createElement(SkyButton));
    expect(labelled('Open sky view')).toBeUndefined();
  });
});
