/// <reference types="jest" />
import { act, createElement } from 'react';
import type { AppStateStatus } from 'react-native';
import { createRoot } from 'test-renderer';

import { queryClient } from '@/api';
import { AuthProvider, useAuth, type Auth, type AuthState } from '../AuthProvider';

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

// The app opened on a node's claim link.
const mockRouter = { push: jest.fn() };
jest.mock('expo-router', () => ({
  usePathname: () => '/auth/claim/abc',
  useRouter: () => mockRouter,
}));

// Outside the mock factory, so it outlives a module reset the way the keychain outlives the app.
const mockKeychain = new Map<string, string>();

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: async (key: string) => mockKeychain.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockKeychain.set(key, value),
  deleteItemAsync: async (key: string) => void mockKeychain.delete(key),
}));

type TokenStore = typeof import('../tokenStore');

// A new app run: the store's memory is gone, the keychain is not.
function startApp(): TokenStore {
  let store: TokenStore | undefined;
  jest.isolateModules(() => {
    store = jest.requireActual<TokenStore>('../tokenStore');
  });
  return store!;
}

const session = {
  token: 'k3Y_9-abcdefghijklmnopqrstuvwxyzABCDEFGHIJK',
  email: 'owner@example.com',
};

test('keeps the session across restarts until cleared, and drops a malformed one', async () => {
  await startApp().saveSession(session);

  const store = startApp();
  expect(store.currentSession()).toBeNull();
  await expect(store.restoreSession()).resolves.toEqual(session);
  const cleared = store.clearSession();
  expect(store.currentSession()).toBeNull();
  await cleared;
  expect(mockKeychain.has('retina.session')).toBe(false);

  mockKeychain.set('retina.session', JSON.stringify({ token: 'short', email: session.email }));
  await expect(startApp().restoreSession()).resolves.toBeNull();
  expect(mockKeychain.has('retina.session')).toBe(false);
});

test('a session that ends on the claim screen is cleared without a sign-in modal over it', async () => {
  mockKeychain.set('retina.session', JSON.stringify(session));
  queryClient.setQueryData(['owner', 'nodes'], []);
  // The server no longer knows the stored token: the start-up check answers 401.
  const server = jest.spyOn(globalThis, 'fetch').mockImplementation(
    async () =>
      new Response(JSON.stringify({ detail: 'Not authenticated' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
  );
  let state = { status: 'loading' } as AuthState;
  const Probe = () => {
    state = useAuth().state;
    return null;
  };
  const root = createRoot();
  await act(async () => root.render(createElement(AuthProvider, null, createElement(Probe))));
  for (let i = 0; i < 50 && state.status !== 'signed-out'; i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
  await act(async () => root.unmount());
  server.mockRestore();

  expect(mockRouter.push).not.toHaveBeenCalled();
  expect(state).toEqual({ status: 'signed-out' });
  expect(mockKeychain.has('retina.session')).toBe(false);
  expect(queryClient.getQueryData(['owner', 'nodes'])).toBeUndefined();
});

test('keeps a sign-in request across restarts for its 15 minutes, and does without a failing store', async () => {
  const asked = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(asked);
  const request = {
    email: 'owner@example.com',
    request: 'handle',
    expiresAt: asked + 900_000,
  };
  await startApp().keepSignInRequest(request);
  clock.mockReturnValue(asked + 899_999);
  await expect(startApp().restoreSignInRequest()).resolves.toEqual(request);
  clock.mockReturnValue(asked + 900_000);
  await expect(startApp().restoreSignInRequest()).resolves.toBeNull();
  expect(mockKeychain.has('retina.sign-in-request')).toBe(false);
  clock.mockRestore();

  const locked = () => {
    throw new Error('locked');
  };
  const reads = jest.spyOn(mockKeychain, 'get').mockImplementation(locked);
  const writes = jest.spyOn(mockKeychain, 'set').mockImplementation(locked);
  const store = startApp();
  await expect(store.keepSignInRequest(request)).resolves.toBeUndefined();
  await expect(store.restoreSignInRequest()).resolves.toBeNull();
  reads.mockRestore();
  writes.mockRestore();
});

test('a link and a code sign in alike: new session, empty cache, no request, old session out', async () => {
  const token = 'x'.repeat(43);
  const loggedOut: (string | null)[] = [];
  const server = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const { url, headers } = input as Request;
    if (url.endsWith('/logout')) loggedOut.push(headers.get('Authorization'));
    const user = { id: 'u2', email: 'second@example.com' };
    // The start-up check of the first account goes unanswered.
    const known = !url.endsWith('/me');
    return new Response(JSON.stringify({ user, session_token: token }), {
      status: known ? 200 : 503,
    });
  });
  for (const signIn of [
    (auth: Auth) => auth.signInWithLink('link'),
    (auth: Auth) => auth.signInWithCode('handle', 'WDJB-MJHT'),
  ]) {
    const { saveSession } = jest.requireActual<TokenStore>('../tokenStore');
    await saveSession(session);
    mockKeychain.set('retina.sign-in-request', '{}');
    let auth: Auth | undefined;
    const Probe = () => {
      auth = useAuth();
      return null;
    };
    const root = createRoot();
    await act(async () => root.render(createElement(AuthProvider, null, createElement(Probe))));
    queryClient.setQueryData(['owner', 'nodes'], []);
    await act(async () => {
      await expect(signIn(auth!)).resolves.toEqual({ email: 'second@example.com' });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(auth!.state).toEqual({ status: 'signed-in', email: 'second@example.com' });
    expect(JSON.parse(mockKeychain.get('retina.session')!)).toEqual({
      token,
      email: 'second@example.com',
    });
    expect(mockKeychain.has('retina.sign-in-request')).toBe(false);
    expect(queryClient.getQueryData(['owner', 'nodes'])).toBeUndefined();
    expect(loggedOut.splice(0)).toEqual([`Bearer ${session.token}`]);
    await act(async () => root.unmount());
  }
  server.mockRestore();
});

const kept = () => JSON.parse(mockKeychain.get('retina.sign-outs') ?? 'null');

// A new app run with the provider in it, on a phone in front of its user, and the bearers of the
// logouts it sends. `answer` is the status the server gives them, 0 for none at all.
async function openApp(answer: number, isConnected = true) {
  const app = { answer, logouts: [] as (string | null)[], auth: {} as Auth };
  let react!: typeof import('react');
  let renderer!: typeof import('test-renderer');
  let provider!: typeof import('../AuthProvider');
  let appState!: typeof import('react-native').AppState;
  let network!: typeof import('expo-network');
  jest.isolateModules(() => {
    react = jest.requireActual('react');
    renderer = jest.requireActual('test-renderer');
    appState = jest.requireActual('react-native').AppState;
    network = jest.requireActual('expo-network');
    jest.spyOn(network, 'addNetworkStateListener');
    jest.spyOn(network, 'getNetworkStateAsync').mockResolvedValue({ isConnected });
    provider = jest.requireActual('../AuthProvider');
  });
  const listeners = new Set<(status: AppStateStatus) => void>();
  jest.spyOn(appState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.add(listener);
    return { remove: () => void listeners.delete(listener) };
  });
  Object.assign(appState, { currentState: 'active' });
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const { url, headers } = input as Request;
    if (!url.endsWith('/logout')) {
      const user = { id: 'u1', email: 'owner@example.com' };
      const body = url.endsWith('/me') ? user : { user, session_token: 'n'.repeat(43) };
      return new Response(JSON.stringify(body));
    }
    app.logouts.push(headers.get('Authorization'));
    if (app.answer === 0) throw new TypeError('Network request failed');
    return new Response('{}', { status: app.answer });
  });
  const Probe = () => {
    app.auth = provider.useAuth();
    return null;
  };
  const during = (work: () => unknown, ms = 0) =>
    react.act(async () => {
      await work();
      await jest.advanceTimersByTimeAsync(ms);
    });
  const root = renderer.createRoot();
  const { createElement: element } = react;
  await during(() => root.render(element(provider.AuthProvider, null, element(Probe))));
  return Object.assign(app, {
    during,
    wait: (ms: number) => during(() => {}, ms),
    show: (currentState: AppStateStatus) =>
      during(() => {
        Object.assign(appState, { currentState });
        listeners.forEach((listener) => listener(currentState));
      }),
    connect: (connected: boolean) =>
      during(() => {
        const calls = jest.mocked(network.addNetworkStateListener).mock.calls;
        calls.forEach(([listener]) => listener({ isConnected: connected }));
      }),
    close: () => react.act(async () => root.unmount()),
  });
}

describe('a sign-out the server has not had', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  const bearer = 'Bearer k3Y_9-abcdefghijklmnopqrstuvwxyzABCDEFGHIJK';
  const entry = { token: session.token, until: Date.parse('2026-01-31T00:00:00Z') };

  beforeEach(() => {
    jest.useFakeTimers({ now });
    mockKeychain.clear();
    mockKeychain.set('retina.session', JSON.stringify(session));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('is kept over a restart and sent at the start, at the front and once online', async () => {
    const before = await openApp(200, false);
    await before.during(() => before.auth.signOut());
    expect(before.auth.state).toEqual({ status: 'signed-out' });
    expect(before.logouts).toEqual([]);
    expect(mockKeychain.has('retina.session')).toBe(false);
    expect(kept()).toEqual([entry]);
    await before.close();

    const app = await openApp(0);
    expect(app.logouts).toEqual([bearer]);
    await app.show('background');
    await app.show('active');
    expect(app.logouts).toEqual([bearer, bearer]);
    await app.connect(false);
    app.answer = 200;
    await app.connect(true);
    expect(app.logouts).toEqual([bearer, bearer, bearer]);
    expect(kept()).toBeNull();
    await app.show('active');
    expect(app.logouts).toHaveLength(3);
    await app.close();
  });

  test('is dropped on a 401, and after 30 days on any answer but not without one', async () => {
    const ended = await openApp(401);
    await ended.during(() => ended.auth.signOut());
    expect(kept()).toBeNull();
    await ended.show('active');
    expect(ended.logouts).toEqual([bearer]);
    await ended.close();

    const ahead = { ...entry, until: Date.parse('2027-01-01T00:00:00Z') };
    mockKeychain.set('retina.sign-outs', JSON.stringify([{ token: 'short', until: 1 }, ahead]));
    const app = await openApp(503);
    expect(app.logouts).toEqual([bearer]);
    expect(kept()).toEqual([entry]);
    jest.setSystemTime(Date.parse('2026-01-31T00:00:00Z'));
    app.answer = 0;
    await app.show('active');
    expect(app.logouts).toEqual([bearer, bearer]);
    expect(kept()).toEqual([entry]);
    app.answer = 503;
    await app.show('active');
    expect(kept()).toBeNull();
    await app.show('active');
    await app.wait(10_000);
    expect(app.logouts).toEqual([bearer, bearer, bearer]);
    await app.close();
  });

  test('is tried again 10, 30 and 90 s apart while the app is in front', async () => {
    const app = await openApp(503);
    await app.during(() => app.auth.signOut());
    const tries = [app.logouts.length];
    for (const ms of [9_999, 1, 29_999, 1, 89_999, 1, 3_600_000]) {
      await app.wait(ms);
      tries.push(app.logouts.length);
    }
    expect(tries).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
    await app.show('active');
    await app.wait(10_000);
    expect(app.logouts).toHaveLength(6);
    await app.show('background');
    await app.wait(3_600_000);
    expect(app.logouts).toHaveLength(6);
    await app.close();
  });

  test('is kept for a replaced session too, and never touches the new one', async () => {
    const app = await openApp(503);
    await app.during(() => app.auth.signInWithLink('link'));
    expect(app.logouts).toEqual([bearer]);
    expect(kept()).toEqual([entry]);
    app.answer = 401;
    await app.show('active');
    expect(app.logouts).toEqual([bearer, bearer]);
    expect(kept()).toBeNull();
    expect(app.auth.state).toEqual({ status: 'signed-in', email: 'owner@example.com' });
    expect(JSON.parse(mockKeychain.get('retina.session')!).token).toBe('n'.repeat(43));
    await app.close();
  });

  test('keeps its session from coming back at the next start', async () => {
    mockKeychain.set('retina.sign-outs', JSON.stringify([entry]));
    const app = await openApp(503);
    expect(app.auth.state).toEqual({ status: 'signed-out' });
    expect(mockKeychain.has('retina.session')).toBe(false);
    await app.close();
  });

  test('is sent from memory when the store takes no writes', async () => {
    const app = await openApp(200);
    jest.spyOn(mockKeychain, 'set').mockImplementation(() => {
      throw new Error('locked');
    });
    await app.during(() => expect(app.auth.signOut()).resolves.toBeUndefined());
    expect(app.auth.state).toEqual({ status: 'signed-out' });
    expect(mockKeychain.has('retina.session')).toBe(false);
    expect(app.logouts).toEqual([bearer]);
    await app.close();
  });
});
