/// <reference types="jest" />
import { focusManager, onlineManager } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { AppState } from 'react-native';
import { createRoot } from 'test-renderer';
import {
  createApiClient,
  createMyKey,
  InvalidResponseError,
  queryClient,
  QueryProvider,
  type AccountSession,
  type ApiKey,
} from '@/api';
import RootLayout from '@/app/_layout';
import ApiAccessScreen from '@/app/account/api-access';
import { refreshedSessionOf } from '@/auth/AuthProvider';
import { clearSession, saveSession } from '@/auth/tokenStore';

import { ApiKeysCard } from '../ApiKeysCard';
import { accessViewOf, keyRowsOf, sessionRowsOf } from '../model';
import { SessionsSection } from '../SessionsSection';

let mockFocused = true;
type Options = { title?: string; headerBackTitle?: string };
const mockOptions: Record<string, Options & ((arg: { route: object }) => Options)> = {};
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useIsFocused: () => mockFocused,
  Stack: Object.assign(({ children }: { children: unknown }) => children, {
    Screen: (props: { name?: string; options: (typeof mockOptions)[string] }) => {
      mockOptions[props.name ?? 'own'] = props.options;
      return null;
    },
  }),
}));
jest.mock('@/auth', () => ({
  AuthProvider: ({ children }: { children: unknown }) => children,
  useAuth: () => ({ state: { status: 'loading' } }),
}));
// The root layout may wrap a push provider, whose native listeners do not exist under jest.
// Named by file, since a virtual mock through the `@/` alias still needs the module to exist.
jest.mock(
  '../../push/index.ts',
  () => ({ PushProvider: ({ children }: { children: unknown }) => children }),
  { virtual: true },
);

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

test('lists this device first, names an unlabelled one, and offers sign-out for the others only', () => {
  const session = (id: string, user_agent: string | null, current: boolean): AccountSession => ({
    id,
    created_at: 1_764_000_000,
    last_used_at: 1_764_100_000,
    expires_at: 1_766_000_000,
    user_agent,
    ip: null,
    current,
  });
  const rows = sessionRowsOf([
    session('tablet', '  ', false),
    session('phone', 'Retina on Android', true),
    session('laptop', 'Firefox on Linux', false),
  ]);
  expect(
    rows.map(({ id, device, current, canSignOut }) => [id, device, current, canSignOut]),
  ).toEqual([
    ['phone', 'Retina on Android', true, false],
    ['tablet', 'Unknown device', false, true],
    ['laptop', 'Firefox on Linux', false, true],
  ]);
});

test('marks keys active, revoked or paused, and shows only their prefix', () => {
  const key = (id: string, revoked_at: string | null): ApiKey => ({
    id,
    name: id,
    prefix: '00000000',
    created_at: '2026-11-20T10:00:00Z',
    last_used_at: null,
    revoked_at,
  });
  const keys = [key('live', null), key('old', '2026-11-21T10:00:00Z')];
  const shown = (entitled: boolean) =>
    keyRowsOf(keys, entitled).map(({ status, masked, lastUsed, canRevoke }) => [
      status,
      masked,
      lastUsed,
      canRevoke,
    ]);
  expect(shown(true)).toEqual([
    ['Active', 'rtk_00000000_…', 'Never', true],
    ['Revoked', 'rtk_00000000_…', 'Never', false],
  ]);
  expect(shown(false)).toEqual([
    ['Paused', 'rtk_00000000_…', 'Never', true],
    ['Revoked', 'rtk_00000000_…', 'Never', false],
  ]);
});

test('says why there is no access and how far the best node is from qualifying', () => {
  const view = accessViewOf({
    entitled: false,
    kind: null,
    reason: 'lapsed',
    limits: null,
    contributor: { active_days: 12, window_days: 30, threshold_days: 20, grace_ends_at: null },
    grant_ends_at: null,
  });
  expect(view).toEqual({
    badges: [{ label: 'Not active', tone: 'off' }],
    lines: [
      'Your API access has lapsed.',
      'To qualify, a node you own needs to report data on at least 20 of the last 30 days. ' +
        'Your best node: 12 of 30 days.',
    ],
    canCreateKeys: false,
  });
});

test('keeps a new key out of errors', async () => {
  const fakeKey = 'rtk_00000000_madeUpTextNotAKeyOnlyForThisTestAbcdefghijkl';
  const row = {
    id: 'k1',
    name: 'Weather station',
    prefix: '00000000',
    created_at: '2026-11-26T10:00:00Z',
    last_used_at: null,
    revoked_at: null,
  };
  const answering = (body: string) =>
    createApiClient({
      baseUrl: 'http://api.test',
      fetch: async () =>
        new Response(body, { status: 201, headers: { 'Content-Type': 'application/json' } }),
      isOffline: () => false,
    });

  const missingId = JSON.stringify({ ...row, id: undefined, key: fakeKey });
  const cutOff = JSON.stringify({ key: fakeKey, ...row }).slice(0, -12);
  for (const body of [missingId, cutOff]) {
    const error = await createMyKey('Weather station', answering(body)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InvalidResponseError);
    const { message, cause } = error as Error;
    expect(`${message} ${String(error)}`).not.toContain(fakeKey);
    // How much of the body a JSON parser's message quotes differs by engine, so none is kept.
    expect(cause).toBeUndefined();
  }

  await expect(
    createMyKey('Weather station', answering(JSON.stringify({ ...row, key: fakeKey }))),
  ).resolves.toEqual({ ...row, key: fakeKey });
});

test('takes the address the account has now, unless a deletion is ending the session', () => {
  const token = 'a'.repeat(43);
  const session = { token, email: 'old@example.com' };
  const read = { token, email: 'new@example.com' };
  expect(refreshedSessionOf(session, read, false)).toEqual({ token, email: 'new@example.com' });
  expect(refreshedSessionOf(session, read, true)).toBeNull();
});

test('reads the sessions each time they come into view, and never out of view or in the background', async () => {
  jest.useFakeTimers();
  const email = 'owner@example.com';
  void saveSession({ token: 'b'.repeat(43), email });
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json([]));
  const root = createRoot();
  const show = async (focused: boolean, appState: string, ms = 1_000) => {
    mockFocused = focused;
    Object.assign(AppState, { currentState: appState });
    act(() =>
      root.render(createElement(QueryProvider, null, createElement(SessionsSection, { email }))),
    );
    await act(() => jest.advanceTimersByTimeAsync(ms));
  };
  const reconnect = () => [false, true].forEach((online) => onlineManager.setOnline(online));
  await show(false, 'active');
  expect(fetch).not.toHaveBeenCalled();
  await show(true, 'active');
  await show(true, 'background');
  expect(fetch).toHaveBeenCalledTimes(1);
  await show(true, 'active');
  expect(fetch).toHaveBeenCalledTimes(2);
  await show(false, 'active');
  await show(true, 'active');
  expect(fetch).toHaveBeenCalledTimes(3);
  // Past the stale time, the query client's own refetch on the app's return and on reconnecting.
  await show(false, 'active', 60_000);
  act(() => [false, true].forEach((focus) => focusManager.setFocused(focus)));
  act(reconnect);
  await show(true, 'background', 60_000);
  act(reconnect);
  await show(true, 'background');
  expect(fetch).toHaveBeenCalledTimes(3);
  act(() => root.unmount());
  queryClient.clear();
  fetch.mockRestore();
  await clearSession();
  jest.useRealTimers();
});

test('shows why a key past the limit is refused, and reads the keys again', async () => {
  const email = 'owner@example.com';
  await saveSession({ token: 'b'.repeat(43), email });
  const refusal =
    'This account already has 20 keys. Revoke one you no longer use to create another.';
  let keyReads = 0;
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const { url, method } = input as Request;
    if (method === 'POST') return Response.json({ detail: refusal }, { status: 409 });
    if (url.endsWith('/access')) return Response.json({ entitled: true, kind: 'contributor' });
    keyReads += 1;
    return Response.json([]);
  });
  const root = createRoot();
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  const find = (label: string) =>
    root.container.queryAll((node) => node.props.accessibilityLabel === label)[0];
  const press = async (label: string) => {
    await act(async () => find(label).props.onClick({ nativeEvent: {} }));
    await settle();
  };
  act(() => root.render(createElement(QueryProvider, null, createElement(ApiKeysCard, { email }))));
  await settle();
  await settle();
  await press('Create key');
  await act(async () => find('Name').props.onChangeText('Weather station'));
  expect(keyReads).toBe(1);
  await press('Create');
  expect(root.container.queryAll((node) => node.children.includes(refusal))).not.toHaveLength(0);
  expect(keyReads).toBe(2);
  act(() => root.unmount());
  queryClient.clear();
  fetch.mockRestore();
  await clearSession();
});

test('names the tab underneath on the API access back button, and never the tab group', () => {
  const root = createRoot();
  act(() => root.render(createElement(RootLayout)));
  act(() => root.render(createElement(ApiAccessScreen)));
  act(() => root.unmount());
  const backTitle = (tab?: string) =>
    mockOptions.own.headerBackTitle ??
    mockOptions['(tabs)']?.({ route: { state: tab && { index: 0, routes: [{ name: tab }] } } })
      .title;
  const tabs = ['account', 'index', 'nodes', undefined, 'settings'];
  expect(tabs.map(backTitle)).toEqual(['Account', 'Map', 'My nodes', 'Map', 'Back']);
  expect([mockOptions['account/alerts'], mockOptions['account/alerts-place']]).toEqual([
    { headerShown: true, title: 'Anomaly alerts' },
    { headerShown: true, title: 'Choose a place' },
  ]);
});
