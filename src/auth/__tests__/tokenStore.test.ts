/// <reference types="jest" />
import { act, createElement } from 'react';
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
