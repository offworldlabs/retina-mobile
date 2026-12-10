/// <reference types="jest" />
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { AppState } from 'react-native';

import { isOffline } from '@/api/network';
import { clearSession, saveSession } from '@/auth/tokenStore';

import '../background/task';
import { startBackgroundAlerts } from '../background/controller';
import { liveLocationGate } from '../background/sendGate';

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
jest.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
    getItemAsync: async (key: string) => values.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => void values.set(key, value),
    deleteItemAsync: async (key: string) => void values.delete(key),
  };
});
jest.mock('expo-location', () => ({
  Accuracy: { Low: 2 },
  ActivityType: { Other: 1 },
  PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
  getForegroundPermissionsAsync: jest.fn(),
  getBackgroundPermissionsAsync: jest.fn(),
  hasStartedLocationUpdatesAsync: jest.fn(),
  startLocationUpdatesAsync: jest.fn(),
  stopLocationUpdatesAsync: jest.fn(),
}));
jest.mock('expo-task-manager', () => ({ defineTask: jest.fn() }));
jest.mock('@/api/network', () => ({ isOffline: jest.fn() }));
// Taken before any reset: the task is defined once, when its module loads.
const [[, runTask]] = jest.mocked(TaskManager.defineTask).mock.calls;

const os = jest.mocked(Location);
const T0 = 1_800_000_000_000;
const granted = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };
let now = T0;
let putAnswers: (() => Promise<Response>)[] = [];

const deliver = (timestamp: number) =>
  runTask({
    data: {
      locations: [{ coords: { latitude: 10.25, longitude: 20.75, accuracy: 12 }, timestamp }],
    },
    error: null,
    executionInfo: { eventId: '1', taskName: '' },
  });

beforeEach(async () => {
  jest.resetAllMocks();
  now = T0;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true });
  os.getForegroundPermissionsAsync.mockResolvedValue(granted as never);
  os.getBackgroundPermissionsAsync.mockResolvedValue({
    ...granted,
    ios: { scope: 'always', accuracy: 'full' },
  } as never);
  os.hasStartedLocationUpdatesAsync.mockResolvedValue(true);
  jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(() => putAnswers.shift()?.() ?? Promise.resolve(new Response(null)));
  await saveSession({
    token: 'k3Y_9-abcdefghijklmnopqrstuvwxyzABCDEFGHIJK',
    email: 'owner@example.com',
  });
});

afterEach(async () => {
  jest.restoreAllMocks();
  await liveLocationGate.clear();
  await clearSession();
});

test('a background send answered 409 or 401 stops the updates, and one that never arrives keeps them', async () => {
  putAnswers = [
    async () => new Response(null, { status: 409 }),
    async () => new Response(null, { status: 401 }),
    async () => Promise.reject(new TypeError('Network request failed')),
  ];
  await deliver(now);
  expect(os.stopLocationUpdatesAsync).toHaveBeenCalledTimes(1);

  now += 30_000;
  await deliver(now);
  expect(os.stopLocationUpdatesAsync).toHaveBeenCalledTimes(2);

  now += 30_000;
  await deliver(now);
  expect(globalThis.fetch).toHaveBeenCalledTimes(3);
  expect(os.stopLocationUpdatesAsync).toHaveBeenCalledTimes(2);
});

test('keeps sending after the phone reports no network, as Android does for a closed app between deliveries', async () => {
  await deliver(now);
  jest.mocked(isOffline).mockReturnValue(true);
  now += 30_000;
  await deliver(now);
  expect(globalThis.fetch).toHaveBeenCalledTimes(2);
});

test('starts coarse background updates only with Always on iOS or all the time on Android', async () => {
  os.getBackgroundPermissionsAsync
    .mockResolvedValueOnce({
      ...granted,
      status: 'undetermined',
      granted: false,
      ios: { scope: 'whenInUse', accuracy: 'full' },
    } as never)
    .mockResolvedValueOnce({
      ...granted,
      status: 'denied',
      granted: false,
      android: { accuracy: 'fine' },
    } as never)
    .mockResolvedValueOnce({ ...granted, android: { accuracy: 'fine' } } as never);
  const context = { signedIn: true, live: true };
  const refused = { ok: false, reason: 'background-refused' };
  expect(await startBackgroundAlerts(context)).toEqual(refused);
  expect(await startBackgroundAlerts(context)).toEqual(refused);
  expect(os.startLocationUpdatesAsync).not.toHaveBeenCalled();

  expect(await startBackgroundAlerts(context)).toEqual({ ok: true });
  const [task, options] = os.startLocationUpdatesAsync.mock.calls[0];
  expect(task).toBe('retina-alert-location');
  expect(options).toMatchObject({
    accuracy: 2,
    distanceInterval: 500,
    pausesUpdatesAutomatically: true,
  });
  expect(options).not.toHaveProperty('foregroundService');
});
