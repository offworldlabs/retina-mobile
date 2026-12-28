/// <reference types="jest" />
import Constants from 'expo-constants';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { act, createElement, useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { createRoot } from 'test-renderer';

import { queryClient } from '@/api';
import * as network from '@/api/network';
import { AuthProvider, useAuth, type Auth } from '@/auth';
import { clearSession, dropSignOut, saveSession } from '@/auth/tokenStore';
import { clearMapNote, finishMapFocus, pendingMapFocus, pendingMapNote } from '@/features/map/link';

import { PushProvider, usePush, type Push } from '..';

// The app config the native build embeds; each test sets the EAS project id it needs.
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

// The OS side of notifications, answered by each test.
jest.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  AndroidImportance: { HIGH: 6 },
  IosAuthorizationStatus: { PROVISIONAL: 3 },
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getDevicePushTokenAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn(),
  getLastNotificationResponse: jest.fn(),
  clearLastNotificationResponse: jest.fn(),
  addNotificationReceivedListener: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(),
  addPushTokenListener: jest.fn(),
  setAutoServerRegistrationEnabledAsync: jest.fn(),
  unregisterForNotificationsAsync: jest.fn(),
  dismissAllNotificationsAsync: jest.fn(),
}));

// The phone's position, answered by each test; asking for more than the last known one is a bug.
jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

const mockRouter = { push: jest.fn(), navigate: jest.fn() };
jest.mock('expo-router', () => ({ usePathname: () => '/', useRouter: () => mockRouter }));

const mockKeychain = new Map<string, string>();
// Reads wait for this, so a test can look at the app before the store answers.
let mockKeychainRead: Promise<void> = Promise.resolve();
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: async (key: string) => {
    await mockKeychainRead;
    return mockKeychain.get(key) ?? null;
  },
  setItemAsync: async (key: string, value: string) => void mockKeychain.set(key, value),
  deleteItemAsync: async (key: string) => void mockKeychain.delete(key),
}));

const PROJECT_ID = '00000000-0000-4000-8000-000000000000';
const session = {
  token: 'k3Y_9-abcdefghijklmnopqrstuvwxyzABCDEFGHIJK',
  email: 'owner@example.com',
};
const nextToken = 'n3XT-abcdefghijklmnopqrstuvwxyzABCDEFGHIJKL';
const roof = { node_id: 'node-7', node_ref: 'roof-1', status: 'active', location_private: false };
const os = jest.mocked(Notifications);
const phone = jest.mocked(Location);
// Set as the module loads, so read before the first test clears the calls.
const handler = os.setNotificationHandler.mock.calls[0]![0]!;

type Listener = (event: unknown) => void;
const listeners = { response: new Set<Listener>(), token: new Set<Listener>() };
const appState = new Set<Listener>();
const emit = (to: Set<Listener>, event: unknown) => to.forEach((listener) => listener(event));
// The listener is the last argument (AppState takes the event name first).
const listenOn = (to: Set<Listener>) =>
  ((...args: unknown[]) => {
    const listener = args[args.length - 1] as Listener;
    to.add(listener);
    return { remove: () => to.delete(listener) };
  }) as never;

interface Sent {
  method: string;
  path: string;
  auth: string | null;
  body: unknown;
}
let sent: Sent[] = [];
let nodes: unknown[] = [];
// The whole-network feed's aircraft, or the status it refuses the caller with.
let aircraft: unknown[] | number = [];
// The account's alert settings (none read as not answered), and the view feed with the boxes asked.
let alertSettings: unknown = null;
let viewFeed: unknown[] = [];
let viewBoxes: string[] = [];
// The object each alert is keyed to now (an alert not listed is gone) and where its path puts it,
// once `lookupGate` opens for alert al-1.
const PREDICTIONS = '/api/auth/me/anomaly-alerts/predictions/';
let predictions: Record<string, string> = {};
let predictedPath: unknown[] = [];
let lookupGate: Promise<void> = Promise.resolve();
// How many of the next requests fail as if the phone's network were down.
let outage = 0;

/** The server: records every request and answers the routes the app calls here. */
function serve() {
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    if (outage > 0) {
      outage -= 1;
      throw new TypeError('Network request failed');
    }
    const request = input as Request;
    const path = new URL(request.url).pathname;
    const text = await request.text();
    sent.push({
      method: request.method,
      path,
      auth: request.headers.get('Authorization'),
      body: text ? JSON.parse(text) : null,
    });
    if (path === '/api/v1/aircraft' && typeof aircraft === 'number')
      return new Response(null, { status: aircraft });
    if (path === '/api/radar/data/aircraft-live.json')
      viewBoxes.push(new URL(request.url).searchParams.get('bbox')!);
    if (path.startsWith(PREDICTIONS)) {
      const alertId = path.slice(PREDICTIONS.length);
      if (alertId === 'al-1') await lookupGate;
      const object_id = predictions[alertId];
      return new Response(object_id ? JSON.stringify({ object_id, path: predictedPath }) : null, {
        status: object_id ? 200 : 404,
      });
    }
    const body =
      path === '/api/auth/me'
        ? { id: 'u-1', email: session.email, name: null }
        : path === '/api/auth/me/nodes'
          ? nodes
          : path === '/api/auth/me/anomaly-alerts'
            ? alertSettings
            : path === '/api/radar/data/aircraft-live.json'
              ? { aircraft: viewFeed }
              : path === '/api/v1/aircraft'
                ? { aircraft }
                : path === '/api/auth/magic-link/consume'
                  ? { session_token: nextToken, user: { id: 'u-1', email: session.email } }
                  : null;
    return body === null
      ? new Response(null, { status: 204 })
      : new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
  });
}

const tokenPuts = () =>
  sent.filter((r) => r.method === 'PUT' && r.path === '/api/auth/me/push-token');

function permission(status: 'granted' | 'denied' | 'undetermined', canAskAgain = true) {
  return { status, granted: status === 'granted', canAskAgain, expires: 'never' } as never;
}

function tap(identifier: string, nodeRef: string) {
  return {
    actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
    notification: {
      date: 0,
      request: { identifier, content: { data: { type: 'node_offline', node_ref: nodeRef } } },
    },
  } as never;
}

function alertTap(identifier: string, objectId: string, alertId = 'al-1') {
  return {
    actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
    notification: {
      date: 0,
      request: {
        identifier,
        content: { data: { type: 'anomaly_alert', alert_id: alertId, object_id: objectId } },
      },
    },
  } as never;
}

const predictionPaths = () =>
  sent.map((r) => r.path).filter((path) => path.startsWith(PREDICTIONS));

function setProjectId(id: string | null) {
  const extra = Constants.expoConfig!.extra as Record<string, unknown>;
  if (id) extra.eas = { projectId: id };
  else delete extra.eas;
}

let root: ReturnType<typeof createRoot> | null = null;
// What the screens see, as of the last render.
const view = {} as { push: Push; auth: Auth };
function Probe() {
  const push = usePush();
  const auth = useAuth();
  useEffect(() => {
    view.push = push;
    view.auth = auth;
  });
  return null;
}
const app = () =>
  createElement(AuthProvider, null, createElement(PushProvider, null, createElement(Probe)));

async function settle(until: () => boolean = () => false) {
  for (let i = 0; i < 50 && !until(); i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
}

async function start(signedIn: boolean) {
  if (signedIn) await saveSession(session);
  root = createRoot();
  await act(async () => root!.render(app()));
  await settle(
    () => view.auth.state.status !== 'loading' && view.push.permission.status !== 'checking',
  );
}

/** Signs out a phone that has its push token on the server, whose first logout gets no answer. */
async function signOutUnheard() {
  await start(true);
  await settle(() => tokenPuts().length === 1);
  outage = 1;
  await act(() => view.auth.signOut());
}

beforeEach(() => {
  jest.clearAllMocks();
  sent = [];
  nodes = [roof];
  aircraft = [];
  alertSettings = null;
  viewFeed = [];
  viewBoxes = [];
  predictions = {};
  predictedPath = [];
  lookupGate = Promise.resolve();
  outage = 0;
  [listeners.response, listeners.token, appState].forEach((set) => set.clear());
  os.addNotificationResponseReceivedListener.mockImplementation(listenOn(listeners.response));
  os.addPushTokenListener.mockImplementation(listenOn(listeners.token));
  os.addNotificationReceivedListener.mockImplementation(listenOn(new Set()));
  os.getLastNotificationResponse.mockReturnValue(null);
  os.getPermissionsAsync.mockResolvedValue(permission('granted'));
  os.getDevicePushTokenAsync.mockResolvedValue({ type: 'ios', data: 'device-1' });
  globalThis.expo.modules.ExpoPushTokenManager = {
    getDevicePushTokenAsync: async () => 'native-1',
  };
  os.getExpoPushTokenAsync.mockResolvedValue({ type: 'expo', data: 'ExponentPushToken[first]' });
  jest.spyOn(AppState, 'addEventListener').mockImplementation(listenOn(appState));
  serve();
  setProjectId(PROJECT_ID);
});

afterEach(async () => {
  jest.useRealTimers();
  await act(async () => root?.unmount());
  root = null;
  clearMapNote();
  const waiting = pendingMapFocus();
  if (waiting) finishMapFocus(waiting.seq);
  jest.restoreAllMocks();
  queryClient.clear();
  await clearSession();
  await dropSignOut(session.token);
  mockKeychain.clear();
});

test('asks for notifications only when the owner chooses to, and reports a final no', async () => {
  os.getPermissionsAsync.mockResolvedValue(permission('undetermined'));
  os.requestPermissionsAsync.mockResolvedValue(permission('granted'));
  await start(false);
  expect(view.push.permission).toEqual({ status: 'undetermined' });
  expect(os.requestPermissionsAsync).not.toHaveBeenCalled();

  let answer: unknown;
  await act(async () => {
    answer = await view.push.request();
  });
  expect(answer).toEqual({ status: 'granted' });
  expect(view.push.permission).toEqual({ status: 'granted' });
  expect(os.requestPermissionsAsync).toHaveBeenCalledWith({
    ios: { allowAlert: true, allowSound: true },
  });

  // Turned off for good in the system settings, then back to the app.
  os.getPermissionsAsync.mockResolvedValue(permission('denied', false));
  await act(async () => emit(appState, 'active'));
  await settle(() => view.push.permission.status === 'denied');
  expect(view.push.permission).toEqual({ status: 'denied', canAskAgain: false });
});

test('on Android a permission never asked for reads as not decided until the owner says no', async () => {
  // Android 13 answers the same before the first ask and after a first no.
  jest.replaceProperty(Platform, 'OS', 'android');
  os.setNotificationChannelAsync.mockResolvedValue(null);
  os.getPermissionsAsync.mockResolvedValue(permission('denied'));
  os.requestPermissionsAsync.mockResolvedValue(permission('denied'));
  await start(false);
  expect(view.push.permission).toEqual({ status: 'undetermined' });
  expect(os.setNotificationChannelAsync.mock.calls).toEqual([
    ['node-status', { name: 'Node status', importance: 6 }],
    ['anomaly-alerts', { name: 'Anomaly alerts', importance: 6 }],
  ]);

  let answer: unknown;
  await act(async () => {
    answer = await view.push.request();
  });
  expect(answer).toEqual({ status: 'denied', canAskAgain: true });
  expect(view.push.permission).toEqual({ status: 'denied', canAskAgain: true });

  // Back from the system settings with notifications still off.
  await act(async () => emit(appState, 'active'));
  await settle();
  expect(os.getPermissionsAsync).toHaveBeenCalledTimes(2);
  expect(view.push.permission).toEqual({ status: 'denied', canAskAgain: true });
});

test('on Android a no still reads as a no after a restart, until notifications are allowed', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  os.setNotificationChannelAsync.mockResolvedValue(null);
  os.getPermissionsAsync.mockResolvedValue(permission('denied'));
  os.requestPermissionsAsync.mockResolvedValue(permission('denied'));
  await start(false);
  await act(() => view.push.request());
  // The app starts again and the OS answers first: nothing is offered until the kept no is read.
  const restart = async () => {
    await act(async () => root!.unmount());
    const keychain = Promise.withResolvers<void>();
    mockKeychainRead = keychain.promise;
    root = createRoot();
    await act(async () => root!.render(app()));
    await settle();
    expect(view.push.permission).toEqual({ status: 'checking' });
    keychain.resolve();
    await settle(() => view.push.permission.status !== 'checking');
  };
  await restart();
  expect(view.push.permission).toEqual({ status: 'denied', canAskAgain: true });

  // Allowed in the system settings, later turned off there: Android lets the app ask again.
  os.getPermissionsAsync.mockResolvedValue(permission('granted'));
  await act(async () => emit(appState, 'active'));
  await settle(() => view.push.permission.status === 'granted');
  os.getPermissionsAsync.mockResolvedValue(permission('denied'));
  await restart();
  expect(view.push.permission).toEqual({ status: 'undetermined' });
});

test('registers the Expo token for the signed-in session, and again when the device token changes', async () => {
  let device = 'device-1';
  os.getExpoPushTokenAsync.mockImplementation(async () => {
    // As on a device: getting the token reports the device token to the listener too.
    emit(listeners.token, { type: 'ios', data: device });
    return { type: 'expo', data: `ExponentPushToken[${device}]` };
  });
  await start(true);
  await settle();
  expect(os.getExpoPushTokenAsync).toHaveBeenCalledWith({
    projectId: PROJECT_ID,
    devicePushToken: { type: 'ios', data: 'device-1' },
  });
  expect(tokenPuts()).toEqual([
    {
      method: 'PUT',
      path: '/api/auth/me/push-token',
      auth: `Bearer ${session.token}`,
      body: { token: 'ExponentPushToken[device-1]', platform: 'ios' },
    },
  ]);

  device = 'device-2';
  await act(async () => emit(listeners.token, { type: 'ios', data: device }));
  await settle();
  expect(tokenPuts().map((r) => r.body)).toEqual([
    { token: 'ExponentPushToken[device-1]', platform: 'ios' },
    { token: 'ExponentPushToken[device-2]', platform: 'ios' },
  ]);
  expect(os.getExpoPushTokenAsync).toHaveBeenCalledTimes(2);
});

test('a build without a project id says push is not set up and never asks for a token', async () => {
  setProjectId(null);
  await start(true);
  await settle();
  expect(view.push.available).toBe(false);
  expect(view.push.permission).toEqual({ status: 'granted' });
  expect(os.getExpoPushTokenAsync).not.toHaveBeenCalled();
  expect(tokenPuts()).toEqual([]);
});

test('signing out clears the notifications shown and logs the old session out', async () => {
  setProjectId(null);
  await start(true);
  await act(() => view.auth.signOut());
  expect(view.auth.state).toEqual({ status: 'signed-out' });
  expect(os.dismissAllNotificationsAsync).toHaveBeenCalledTimes(1);
  expect(sent.filter((r) => r.method !== 'GET').map((r) => [r.method, r.path, r.auth])).toEqual([
    ['POST', '/api/auth/logout', `Bearer ${session.token}`],
  ]);
});

test('an iPhone takes no push after a sign-out without an answer, until the next sign-in', async () => {
  await signOutUnheard();
  await settle(() => os.unregisterForNotificationsAsync.mock.calls.length === 1);
  expect(os.setAutoServerRegistrationEnabledAsync.mock.calls).toEqual([[false]]);
  const [first] = os.setAutoServerRegistrationEnabledAsync.mock.invocationCallOrder;
  expect(os.unregisterForNotificationsAsync.mock.invocationCallOrder[0]).toBeGreaterThan(first!);

  await act(() => view.auth.signInWithLink('link-1'));
  await settle(() => tokenPuts().length === 2);
  expect(os.getExpoPushTokenAsync).toHaveBeenCalledTimes(2);
  expect(tokenPuts()[1]).toMatchObject({
    auth: `Bearer ${nextToken}`,
    body: { token: 'ExponentPushToken[first]', platform: 'ios' },
  });
});

test('an iPhone opened offline takes no push after the sign-out, and the next sign-in gets its push', async () => {
  // iOS gives no device token without a connection, and the library waits on that one request.
  os.getDevicePushTokenAsync.mockReturnValue(new Promise(() => undefined));
  await start(true);
  await settle();
  expect(os.getDevicePushTokenAsync).toHaveBeenCalledTimes(1);
  outage = 1;
  await act(() => view.auth.signOut());
  await settle(() => os.unregisterForNotificationsAsync.mock.calls.length === 1);
  expect(os.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1);

  await act(() => view.auth.signInWithLink('link-1'));
  await settle(() => tokenPuts().length === 1);
  expect(os.getExpoPushTokenAsync.mock.calls).toEqual([
    [{ projectId: PROJECT_ID, devicePushToken: { type: 'ios', data: 'native-1' } }],
  ]);
  expect(tokenPuts()).toMatchObject([{ auth: `Bearer ${nextToken}` }]);
});

test('a sign-in while an iPhone is being unregistered keeps it registered', async () => {
  const turnedOff = Promise.withResolvers<void>();
  os.setAutoServerRegistrationEnabledAsync.mockReturnValueOnce(turnedOff.promise);
  await signOutUnheard();
  await settle(() => os.setAutoServerRegistrationEnabledAsync.mock.calls.length === 1);
  await act(() => view.auth.signInWithLink('link-1'));
  await settle();
  expect(os.getExpoPushTokenAsync).toHaveBeenCalledTimes(1);
  turnedOff.resolve();
  await settle(() => tokenPuts().length === 2);
  expect(os.unregisterForNotificationsAsync).not.toHaveBeenCalled();
  expect(os.getExpoPushTokenAsync).toHaveBeenCalledTimes(2);
  expect(tokenPuts()[1]).toMatchObject({ auth: `Bearer ${nextToken}` });
});

test('an Android phone stays registered after a sign-out without an answer', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  os.setNotificationChannelAsync.mockResolvedValue(null);
  await signOutUnheard();
  await settle();
  expect(os.setAutoServerRegistrationEnabledAsync).not.toHaveBeenCalled();
  expect(os.unregisterForNotificationsAsync).not.toHaveBeenCalled();
});

test('a notification that arrives is shown only while somebody is signed in', async () => {
  const arrives = () => handler.handleNotification({} as never);
  const shown = { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true };
  await start(true);
  expect(await arrives()).toEqual({ ...shown, shouldSetBadge: false });
  await act(() => view.auth.signOut());
  expect(await arrives()).toEqual({
    shouldShowBanner: false,
    shouldShowList: false,
    shouldPlaySound: false,
    shouldSetBadge: false,
  });
});

test('a tap opens the page of a node on the account, and My nodes for any other node', async () => {
  await start(true);
  await act(async () => emit(listeners.response, tap('t-1', 'roof-1')));
  await settle(() => mockRouter.push.mock.calls.length === 1);
  await act(async () => emit(listeners.response, tap('t-2', 'sold-9')));
  await settle(() => mockRouter.push.mock.calls.length === 2);
  expect(mockRouter.push.mock.calls).toEqual([
    [{ pathname: '/nodes/[id]', params: { id: 'node-7' } }],
    ['/(tabs)/nodes'],
  ]);
});

test('the tap that started the app opens once the session is known, once, and is cleared', async () => {
  const coldStart = tap('cold-1', 'roof-1');
  os.getLastNotificationResponse.mockReturnValue(coldStart);
  await saveSession(session);
  root = createRoot();
  // Rendered without waiting: the session is still being restored.
  act(() => root!.render(app()));
  expect(view.auth.state).toEqual({ status: 'loading' });
  expect(os.getLastNotificationResponse).not.toHaveBeenCalled();
  // iOS hands the same tap to the listener too.
  emit(listeners.response, coldStart);
  expect(mockRouter.push).not.toHaveBeenCalled();

  await settle();
  expect(mockRouter.push.mock.calls).toEqual([
    [{ pathname: '/nodes/[id]', params: { id: 'node-7' } }],
  ]);
  expect(os.clearLastNotificationResponse).toHaveBeenCalled();
});

test('a tap on an alert opens the map on the object by any hex it is known by, else with a note', async () => {
  aircraft = [
    { hex: 'abc123', lat: 10.25, lon: 20.5, flight: 'TST42 ' },
    { hex: 'mn0123456789', lat: 11.5, lon: 21.5, adsb_hex: 'def456' },
  ];
  await start(true);
  const tapOn = async (id: string, objectId: string) => {
    mockRouter.navigate.mockClear();
    await act(async () => emit(listeners.response, alertTap(id, objectId)));
    await settle(() => mockRouter.navigate.mock.calls.length === 1);
    expect(mockRouter.navigate.mock.calls).toEqual([['/']]);
  };

  await tapOn('a-1', 'ffffff');
  expect(pendingMapNote()).toMatchObject({ text: 'That object is no longer in view.' });
  expect(pendingMapFocus()).toBeNull();

  await tapOn('a-2', 'abc123');
  expect(pendingMapFocus()).toMatchObject({
    hex: 'abc123',
    lat: 10.25,
    lon: 20.5,
    callsign: 'TST42',
  });
  // The alert's prediction could not be read here, so the card has no sky view to offer.
  expect(pendingMapFocus()).not.toHaveProperty('alertId');
  expect(pendingMapNote()).toBeNull();

  await tapOn('a-3', 'def456');
  expect(pendingMapFocus()).toMatchObject({ hex: 'mn0123456789', callsign: null });
  expect(mockRouter.push).not.toHaveBeenCalled();

  // An object id past 64 characters is not taken from a push at all.
  mockRouter.navigate.mockClear();
  await act(async () => emit(listeners.response, alertTap('a-4', 'f'.repeat(65))));
  await settle();
  expect(mockRouter.navigate).not.toHaveBeenCalled();
});

test('the alert tap that started a signed-out app opens the map with a note when the feed refuses', async () => {
  aircraft = 401;
  os.getLastNotificationResponse.mockReturnValue(alertTap('cold-2', 'abc123'));
  await start(false);
  await settle(() => mockRouter.navigate.mock.calls.length === 1);
  expect(mockRouter.navigate.mock.calls).toEqual([['/']]);
  expect(pendingMapFocus()).toBeNull();
  expect(pendingMapNote()).toMatchObject({ text: 'That object is no longer in view.' });
  expect(os.clearLastNotificationResponse).toHaveBeenCalled();
});

test('an alert tap looks for the object around where its path puts it, and sends no position of the account or the phone', async () => {
  const place = { lat: 41.6789, lon: -87.1234 };
  alertSettings = {
    enabled: true,
    mode: 'live',
    fixed_location: place,
    max_distance_km: null,
    max_range_km: 20,
    live_location_at: null,
    available: true,
  };
  phone.getForegroundPermissionsAsync.mockResolvedValue({ granted: true } as never);
  phone.getLastKnownPositionAsync.mockResolvedValue({
    coords: { latitude: 12.3456, longitude: -45.6789 },
  } as never);
  aircraft = 403;
  viewFeed = [{ hex: 'abc123', lat: 10.25, lon: 20.5, flight: 'TST42 ' }];
  predictions = { 'al-1': 'abc123' };
  const now = Date.now() / 1000;
  predictedPath = [
    { t: now - 600, lat: 8, lon: 18 },
    { t: now + 5, lat: 10.2, lon: 20.4 },
    { t: now + 600, lat: 12, lon: 22 },
  ];
  await start(true);
  const tapOn = async (id: string, alertId: string) => {
    mockRouter.navigate.mockClear();
    await act(async () => emit(listeners.response, alertTap(id, 'abc123', alertId)));
    await settle(() => mockRouter.navigate.mock.calls.length === 1 && pendingMapFocus() !== null);
  };
  const middleOf = (box: string) => {
    const [south, west, north, east] = box.split(',').map(Number);
    return [(south + north) / 2, (west + east) / 2].map((edge) => Math.round(edge * 10) / 10);
  };

  await tapOn('a-5', 'al-1');
  expect(pendingMapFocus()).toMatchObject({
    hex: 'abc123',
    lat: 10.25,
    lon: 20.5,
    callsign: 'TST42',
  });
  expect(pendingMapNote()).toBeNull();
  expect(sent.some((r) => r.path === '/api/v1/aircraft')).toBe(false);

  // No answer for the alert: the middle of the map's last view, which no map has moved yet.
  finishMapFocus(pendingMapFocus()!.seq);
  await tapOn('a-6', 'al-2');
  expect(pendingMapFocus()).toMatchObject({ hex: 'abc123' });

  expect(viewBoxes.map(middleOf)).toEqual([
    [10.2, 20.4],
    [34.8, -82.4],
  ]);
  expect(sent.some((r) => r.path === '/api/auth/me/anomaly-alerts')).toBe(false);
  expect(phone.getLastKnownPositionAsync).not.toHaveBeenCalled();
  expect(predictionPaths()).toEqual([`${PREDICTIONS}al-1`, `${PREDICTIONS}al-2`]);
});

test('an alert tap follows the alert to the object it was re-keyed to after the push was sent', async () => {
  aircraft = [{ hex: 'mn0123456789', lat: 11.5, lon: 21.5, adsb_hex: 'def456' }];
  predictions = { 'al-1': 'mn0123456789' };
  await start(true);
  await act(async () => emit(listeners.response, alertTap('a-7', 'abc123')));
  await settle(() => mockRouter.navigate.mock.calls.length === 1);
  expect(pendingMapFocus()).toMatchObject({
    hex: 'mn0123456789',
    lat: 11.5,
    lon: 21.5,
    alertId: 'al-1',
  });
  expect(pendingMapNote()).toBeNull();
  expect(mockRouter.navigate.mock.calls).toEqual([['/']]);
  expect(predictionPaths()).toEqual([`${PREDICTIONS}al-1`]);
});

test('an alert tap whose alert is gone opens the map with the note', async () => {
  await start(true);
  await act(async () => emit(listeners.response, alertTap('a-8', 'abc123')));
  await settle(() => mockRouter.navigate.mock.calls.length === 1);
  expect(predictionPaths()).toEqual([`${PREDICTIONS}al-1`]);
  expect(pendingMapFocus()).toBeNull();
  expect(pendingMapNote()).toMatchObject({ text: 'That object is no longer in view.' });
  // The prediction could not be read, so the note has no sky view to offer.
  expect(pendingMapNote()).not.toHaveProperty('alertId');
  expect(mockRouter.navigate.mock.calls).toEqual([['/']]);
});

test('an alert tap whose object has left the feed but whose prediction was read opens the map with the note and the alert', async () => {
  predictions = { 'al-1': 'abc123' };
  await start(true);
  await act(async () => emit(listeners.response, alertTap('a-14', 'abc123')));
  await settle(() => pendingMapNote() !== null);
  expect(pendingMapFocus()).toBeNull();
  expect(pendingMapNote()).toMatchObject({
    text: 'That object is no longer in view.',
    alertId: 'al-1',
  });
});

test('a slow lookup for an older alert tap does not replace what a newer tap opened', async () => {
  aircraft = [
    { hex: 'def456', lat: 10, lon: 20 },
    { hex: 'mn0123456789', lat: 11, lon: 21 },
  ];
  predictions = { 'al-1': 'mn0123456789' };
  let release: () => void = () => undefined;
  lookupGate = new Promise<void>((resolve) => (release = resolve));
  await start(true);
  await act(async () => emit(listeners.response, alertTap('a-9', 'abc123', 'al-1')));
  await act(async () => emit(listeners.response, alertTap('a-10', 'def456', 'al-2')));
  await settle(() => pendingMapFocus() !== null);
  expect(pendingMapFocus()).toMatchObject({ hex: 'def456' });

  release();
  await settle();
  expect(pendingMapFocus()).toMatchObject({ hex: 'def456' });
  expect(mockRouter.navigate.mock.calls).toEqual([['/'], ['/']]);
});

test('an alert tap opens the map at once and focuses the object when the lookup returns', async () => {
  aircraft = [{ hex: 'abc123', lat: 10.25, lon: 20.5 }];
  let release: () => void = () => undefined;
  lookupGate = new Promise<void>((resolve) => (release = resolve));
  await start(true);
  await act(async () => emit(listeners.response, alertTap('a-11', 'abc123')));
  await settle(() => predictionPaths().length === 1);
  expect(mockRouter.navigate.mock.calls).toEqual([['/']]);
  expect(pendingMapFocus()).toBeNull();
  expect(pendingMapNote()).toBeNull();

  release();
  await settle(() => pendingMapFocus() !== null);
  expect(pendingMapFocus()).toMatchObject({ hex: 'abc123', lat: 10.25, lon: 20.5 });
  expect(mockRouter.navigate.mock.calls).toEqual([['/']]);
});

test('an alert tap whose requests got no answer looks once more and focuses the object', async () => {
  aircraft = [{ hex: 'abc123', lat: 10.25, lon: 20.5 }];
  await start(true);
  jest.useFakeTimers();
  // The alert lookup, the view feed and the whole-network feed of the first pass.
  outage = 3;
  await act(async () => emit(listeners.response, alertTap('a-12', 'abc123')));
  for (let i = 0; i < 50 && outage > 0; i++) await act(() => jest.advanceTimersByTimeAsync(0));
  await act(() => jest.advanceTimersByTimeAsync(1000));
  expect(pendingMapFocus()).toBeNull();
  expect(pendingMapNote()).toBeNull();

  await act(() => jest.advanceTimersByTimeAsync(1000));
  expect(pendingMapFocus()).toMatchObject({ hex: 'abc123', lat: 10.25, lon: 20.5 });
  expect(pendingMapNote()).toBeNull();
});

test('an alert tap made while the phone says it is offline asks once the connection is back', async () => {
  aircraft = [{ hex: 'abc123', lat: 10.25, lon: 20.5 }];
  let reachable: (offline: boolean) => void = () => undefined;
  await start(true);
  jest.spyOn(network, 'isOffline').mockReturnValue(true);
  jest.spyOn(network, 'subscribe').mockImplementation((listener) => {
    reachable = listener;
    return () => undefined;
  });
  jest.useFakeTimers();
  await act(async () => emit(listeners.response, alertTap('a-13', 'abc123')));
  await act(() => jest.advanceTimersByTimeAsync(2000));
  expect(predictionPaths()).toEqual([]);

  await act(async () => reachable(false));
  await act(() => jest.advanceTimersByTimeAsync(0));
  expect(pendingMapFocus()).toMatchObject({ hex: 'abc123', lat: 10.25, lon: 20.5 });
});
