/// <reference types="jest" />
import { useQuery } from '@tanstack/react-query';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { act, createElement, useEffect, type ReactNode } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { createRoot } from 'test-renderer';

import { alertSettingsQuery, queryClient, QueryProvider, type AlertSettings } from '@/api';
import { clearSession, saveSession } from '@/auth/tokenStore';

import { AlertLocationProvider } from '..';
import '../background/task';
import { liveLocationGate } from '../background/sendGate';
import { useBackgroundAlerts, type BackgroundAlerts } from '../background/useBackgroundAlerts';
import { getDraftPlace, setDraftPlace } from '../draftPlace';
import { useLocationPermission } from '../location';
import { alertsViewOf } from '../model';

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
// The send times wait on `hold`, so a test can keep the first sender inside the gate.
const mockStore = { values: new Map<string, string>(), hold: null as Promise<void> | null };
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: async (key: string) => {
    if (key === 'retina.alerts.sends') await mockStore.hold;
    return mockStore.values.get(key) ?? null;
  },
  setItemAsync: async (key: string, value: string) => void mockStore.values.set(key, value),
  deleteItemAsync: async (key: string) => void mockStore.values.delete(key),
}));
const mockAuth = { email: 'owner@example.com' as string | null };
jest.mock('@/auth', () => ({
  useAuth: () => ({
    state: mockAuth.email
      ? { status: 'signed-in', email: mockAuth.email }
      : { status: 'signed-out' },
  }),
}));
jest.mock('expo-location', () => ({
  Accuracy: { Low: 2, Balanced: 3 },
  ActivityType: { Other: 1 },
  PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getBackgroundPermissionsAsync: jest.fn(),
  requestBackgroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  watchPositionAsync: jest.fn(),
  hasStartedLocationUpdatesAsync: jest.fn(),
  startLocationUpdatesAsync: jest.fn(),
  stopLocationUpdatesAsync: jest.fn(),
}));
jest.mock('expo-task-manager', () => ({ defineTask: jest.fn() }));
// Taken before any reset: the task is defined once, when its module loads.
const [[, runTask]] = jest.mocked(TaskManager.defineTask).mock.calls;

const session = {
  token: 'k3Y_9-abcdefghijklmnopqrstuvwxyzABCDEFGHIJK',
  email: 'owner@example.com',
};
const live: AlertSettings = {
  enabled: true,
  mode: 'live',
  fixed_location: null,
  max_distance_km: null,
  max_range_km: 20,
  live_location_at: null,
  available: true,
};
const os = jest.mocked(Location);
const key = alertSettingsQuery(session.email).queryKey;
const stop = jest.fn();
const appListeners = new Set<(state: AppStateStatus) => void>();
let reads = 0;
let puts: { path: string; body: unknown }[] = [];
let putAnswers: (() => Response)[] = [];
let root: ReturnType<typeof createRoot> | null = null;
const LOCATION = '/api/auth/me/anomaly-alerts/location';
const T0 = 1_800_000_000_000;

const permission = (status: 'granted' | 'denied', canAskAgain = true) =>
  ({ status, granted: status === 'granted', canAskAgain, expires: 'never' }) as never;
// iOS: Always is granted; While Using reads "undetermined" after a restart.
const background = (scope: 'always' | 'whenInUse') =>
  ({
    status: scope === 'always' ? 'granted' : 'undetermined',
    granted: scope === 'always',
    canAskAgain: true,
    expires: 'never',
    ios: { scope, accuracy: 'full' },
  }) as never;
const fixAt = (latitude: number, timestamp: number) =>
  ({ coords: { latitude, longitude: 20.75, accuracy: 12 }, timestamp }) as never;
const deliver = (...locations: unknown[]) =>
  act(async () => {
    await runTask({
      data: { locations },
      error: null,
      executionInfo: { eventId: '1', taskName: '' },
    });
  });

function useClock() {
  const clock = { now: T0 };
  jest.spyOn(Date, 'now').mockImplementation(() => clock.now);
  return clock;
}

function appState(state: AppStateStatus) {
  Object.defineProperty(AppState, 'currentState', { value: state, configurable: true });
  return act(async () => appListeners.forEach((listener) => listener(state)));
}

async function settle(until: () => boolean = () => false) {
  for (let i = 0; i < 50 && !until(); i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
}

const provider = (children: ReactNode = null) =>
  createElement(QueryProvider, null, createElement(AlertLocationProvider, null, children));

// What the alert settings screen sees, as of the last render.
const screen = {} as { alerts?: BackgroundAlerts };
function Screen() {
  const { data } = useQuery(alertSettingsQuery(session.email));
  const alerts = useBackgroundAlerts(alertsViewOf(data, useLocationPermission().permission));
  useEffect(() => {
    screen.alerts = alerts;
  });
  return null;
}

async function start() {
  root = createRoot();
  await act(async () => root!.render(provider()));
}

beforeEach(async () => {
  jest.resetAllMocks();
  mockAuth.email = session.email;
  [reads, puts, putAnswers] = [0, [], []];
  mockStore.values.clear();
  appListeners.clear();
  await appState('active');
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appListeners.add(listener);
    return { remove: () => appListeners.delete(listener) };
  });
  os.getForegroundPermissionsAsync.mockResolvedValue(permission('granted'));
  os.watchPositionAsync.mockResolvedValue({ remove: stop });
  os.getCurrentPositionAsync.mockRejectedValue(new Error('no fix'));
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const request = input as Request;
    const { pathname } = new URL(request.url);
    if (request.method === 'PUT') {
      puts.push({ path: pathname, body: await request.json() });
      return putAnswers.shift()?.() ?? new Response(null, { status: 204 });
    }
    reads += 1;
    return new Response(JSON.stringify(live), { headers: { 'Content-Type': 'application/json' } });
  });
  await saveSession(session);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  jest.restoreAllMocks();
  queryClient.clear();
  await clearSession();
  await liveLocationGate.clear();
});

test('shares the phone location while alerts are on in live mode, without asking for permission', async () => {
  await start();
  await settle(() => os.watchPositionAsync.mock.calls.length > 0);
  expect(os.watchPositionAsync).toHaveBeenCalledTimes(1);
  const [options, onFix] = os.watchPositionAsync.mock.calls[0];
  expect(options).toMatchObject({ accuracy: 3, timeInterval: 30_000, distanceInterval: 50 });

  const timestamp = Date.now();
  await act(async () =>
    onFix({ coords: { latitude: 10.25, longitude: 20.75, accuracy: 12 }, timestamp } as never),
  );
  await settle(() => puts.length > 0);
  expect(puts).toEqual([
    {
      path: '/api/auth/me/anomaly-alerts/location',
      body: { lat: 10.25, lon: 20.75, accuracy_m: 12, observed_at: Math.floor(timestamp / 1000) },
    },
  ]);
  expect(os.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});

test('sends the first location from a fresh read when the first watch fix is stale', async () => {
  const coords = { latitude: 10.25, longitude: 20.75, accuracy: 12 };
  os.getCurrentPositionAsync.mockResolvedValue({ coords, timestamp: Date.now() } as never);
  await start();
  await settle(() => os.watchPositionAsync.mock.calls.length > 0);
  const [, onFix] = os.watchPositionAsync.mock.calls[0];
  await act(async () => onFix({ coords, timestamp: Date.now() - 600_000 } as never));
  await settle(() => puts.length > 0);
  expect(puts).toHaveLength(1);

  await act(async () =>
    onFix({ coords: { ...coords, latitude: 10.26 }, timestamp: Date.now() } as never),
  );
  await settle();
  expect(puts).toHaveLength(1);
});

test('stops watching when the app goes to the background and when alerts are switched off', async () => {
  await start();
  await settle(() => os.watchPositionAsync.mock.calls.length === 1);
  expect(stop).not.toHaveBeenCalled();

  await appState('background');
  expect(stop).toHaveBeenCalledTimes(1);
  await appState('active');
  await settle(() => os.watchPositionAsync.mock.calls.length === 2);
  act(() => void queryClient.setQueryData(key, { ...live, enabled: false }));
  await settle(() => stop.mock.calls.length === 2);
  expect(stop).toHaveBeenCalledTimes(2);
});

test('starts no watch while the permission is denied or blocked, and one once it is granted', async () => {
  os.getForegroundPermissionsAsync.mockResolvedValue(permission('denied'));
  await start();
  await settle(() => reads > 0);
  await settle();
  expect(os.watchPositionAsync).not.toHaveBeenCalled();

  os.getForegroundPermissionsAsync.mockResolvedValue(permission('denied', false));
  await appState('active');
  await settle();
  expect(os.watchPositionAsync).not.toHaveBeenCalled();

  os.getForegroundPermissionsAsync.mockResolvedValue(permission('granted'));
  await appState('active');
  await settle(() => os.watchPositionAsync.mock.calls.length > 0);
  expect(os.watchPositionAsync).toHaveBeenCalledTimes(1);
  expect(os.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});

test('the place held for the next opt-in ends at an account change and at sign-out', async () => {
  const signInAs = async (email: string | null) => {
    mockAuth.email = email;
    await act(async () => root!.render(provider()));
  };
  await start();
  setDraftPlace({ lat: 10.25, lon: 20.75 });
  await signInAs('other@example.com');
  expect(getDraftPlace()).toBeNull();

  setDraftPlace({ lat: 10.25, lon: 20.75 });
  await signInAs(null);
  expect(getDraftPlace()).toBeNull();
});

test('the foreground watch and the background updates keep one gap between sends, and the phone keeps only their times', async () => {
  const clock = useClock();
  os.getBackgroundPermissionsAsync.mockResolvedValue(background('always'));
  await start();
  await settle(() => os.watchPositionAsync.mock.calls.length > 0);
  const [, onFix] = os.watchPositionAsync.mock.calls[0];

  // The app leaves the screen as its watch reports and the background updates deliver: the
  // first sender waits on the stored times while the second arrives, and only one sends.
  let release = () => {};
  mockStore.hold = new Promise((resolve) => (release = resolve));
  Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true });
  await act(async () => {
    onFix(fixAt(10.25, clock.now));
    void runTask({ data: { locations: [fixAt(10.26, clock.now)] }, error: null } as never);
  });
  await settle();
  mockStore.hold = null;
  await act(async () => release());
  await settle(() => puts.length > 0);
  await settle();
  expect(puts).toHaveLength(1);

  await appState('background');
  clock.now += 29_000;
  await deliver(fixAt(10.3, clock.now));
  expect(puts).toHaveLength(1);
  clock.now += 1000;
  await deliver(fixAt(10.32, clock.now), fixAt(10.31, clock.now - 60_000));
  expect(puts[1]).toEqual({
    path: LOCATION,
    body: { lat: 10.32, lon: 20.75, accuracy_m: 12, observed_at: 1_800_000_030 },
  });

  await appState('active');
  await settle(() => os.watchPositionAsync.mock.calls.length === 2);
  const [, onFixAgain] = os.watchPositionAsync.mock.calls[1];
  await act(async () => onFixAgain(fixAt(10.4, clock.now)));
  await settle();
  expect(puts).toHaveLength(2);
  expect(JSON.parse(mockStore.values.get('retina.alerts.sends')!)).toEqual({
    version: expect.any(Number),
    exact: [T0, T0 + 30_000],
    hours: [],
    pausedUntil: 0,
  });
});

test('a 429 to either sender holds both for its Retry-After', async () => {
  const clock = useClock();
  os.getBackgroundPermissionsAsync.mockResolvedValue(background('always'));
  putAnswers = [() => new Response(null, { status: 429, headers: { 'Retry-After': '90' } })];
  await start();
  await settle(() => os.watchPositionAsync.mock.calls.length > 0);
  await appState('background');
  await deliver(fixAt(10.25, clock.now));
  clock.now += 45_000;
  await deliver(fixAt(10.3, clock.now));

  clock.now += 44_000;
  await appState('active');
  await settle(() => os.watchPositionAsync.mock.calls.length === 2);
  const [, onFix] = os.watchPositionAsync.mock.calls[1];
  await act(async () => onFix(fixAt(10.35, clock.now)));
  await settle();
  expect(puts).toHaveLength(1);

  clock.now += 1000;
  await act(async () => onFix(fixAt(10.4, clock.now)));
  await settle(() => puts.length > 1);
  expect(puts).toHaveLength(2);
});

test('stops background updates left running with alerts off or fixed, the permission gone or no account, and tells the screen once', async () => {
  os.hasStartedLocationUpdatesAsync.mockResolvedValue(true);
  os.getBackgroundPermissionsAsync.mockResolvedValue(background('always'));
  const render = (withScreen: boolean) =>
    act(async () => root!.render(provider(withScreen && createElement(Screen))));
  const stops = () => os.stopLocationUpdatesAsync.mock.calls.length;
  async function expectStop(change: () => unknown) {
    const before = stops();
    await act(async () => void (await change()));
    await settle(() => stops() > before);
    expect(stops()).toBe(before + 1);
  }

  async function backToLive() {
    act(() => void queryClient.setQueryData(key, live));
    await settle(() => screen.alerts?.on === true);
  }

  root = createRoot();
  await render(true);
  await settle(() => screen.alerts?.on === true);
  await expectStop(() => queryClient.setQueryData(key, { ...live, enabled: false }));
  await backToLive();
  await expectStop(() => queryClient.setQueryData(key, { ...live, mode: 'fixed' }));
  await backToLive();

  os.getBackgroundPermissionsAsync.mockResolvedValue(background('whenInUse'));
  await appState('background');
  await expectStop(() => appState('active'));
  await settle(() => screen.alerts?.problem !== null);
  expect(screen.alerts).toMatchObject({ on: false, problem: 'withdrawn' });
  await render(false);
  await render(true);
  await settle();
  expect(screen.alerts?.problem).toBeNull();

  mockAuth.email = null;
  await expectStop(() => render(false));
});

test("a late answer to the phone's question turns the app-closed switch on, and a late refusal leaves it off", async () => {
  // iOS keeps the app active under its question, and the request is told refused after 1.5 s.
  let registered = false;
  os.hasStartedLocationUpdatesAsync.mockImplementation(async () => registered);
  os.startLocationUpdatesAsync.mockImplementation(async () => void (registered = true));
  os.getBackgroundPermissionsAsync.mockResolvedValue(background('whenInUse'));
  os.requestBackgroundPermissionsAsync.mockResolvedValue(background('whenInUse'));
  const refused = { on: false, busy: false, problem: 'refused' };
  const answerLate = async (scope: 'always' | 'whenInUse') => {
    await act(async () => void (await screen.alerts!.turnOn()));
    expect(screen.alerts).toMatchObject(refused);
    os.getBackgroundPermissionsAsync.mockResolvedValue(background(scope));
    await appState('inactive');
    await appState('active');
    await settle();
  };
  root = createRoot();
  await act(async () => root!.render(provider(createElement(Screen))));
  await settle(() => screen.alerts?.available === true);

  await answerLate('whenInUse');
  expect(screen.alerts).toMatchObject(refused);
  expect(os.startLocationUpdatesAsync).not.toHaveBeenCalled();

  await answerLate('always');
  expect(os.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
  expect(screen.alerts).toMatchObject({ on: true, busy: false, problem: null });
});
