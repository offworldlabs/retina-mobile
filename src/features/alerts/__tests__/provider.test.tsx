/// <reference types="jest" />
import * as Location from 'expo-location';
import { act, createElement } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { createRoot } from 'test-renderer';

import { alertSettingsQuery, queryClient, QueryProvider, type AlertSettings } from '@/api';
import { clearSession, saveSession } from '@/auth/tokenStore';

import { AlertLocationProvider } from '..';
import { getDraftPlace, setDraftPlace } from '../draftPlace';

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
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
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
  Accuracy: { Balanced: 3 },
  PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  watchPositionAsync: jest.fn(),
}));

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
let root: ReturnType<typeof createRoot> | null = null;

const permission = (status: 'granted' | 'denied', canAskAgain = true) =>
  ({ status, granted: status === 'granted', canAskAgain, expires: 'never' }) as never;

function appState(state: AppStateStatus) {
  Object.defineProperty(AppState, 'currentState', { value: state, configurable: true });
  return act(async () => appListeners.forEach((listener) => listener(state)));
}

async function settle(until: () => boolean = () => false) {
  for (let i = 0; i < 50 && !until(); i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
}

const provider = () =>
  createElement(QueryProvider, null, createElement(AlertLocationProvider, null));

async function start() {
  root = createRoot();
  await act(async () => root!.render(provider()));
}

beforeEach(async () => {
  jest.resetAllMocks();
  mockAuth.email = session.email;
  [reads, puts] = [0, []];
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
      return new Response(null, { status: 204 });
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
