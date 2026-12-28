/// <reference types="jest" />
import { act, createElement } from 'react';
import { AccessibilityInfo, TextInput } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createRoot } from 'test-renderer';

import SignInScreen from '@/app/sign-in';
import { AuthProvider } from '@/auth';
import { clearSession, saveSession } from '@/auth/tokenStore';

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
const mockKeychain = new Map<string, string>();
let mockUnlocked = Promise.resolve();
let unlock = () => {};
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: (key: string) => mockUnlocked.then(() => mockKeychain.get(key) ?? null),
  setItemAsync: async (key: string, value: string) => void mockKeychain.set(key, value),
  deleteItemAsync: async (key: string) => void mockKeychain.delete(key),
}));
const mockRouter = { canDismiss: () => true, dismiss: jest.fn(), dismissTo: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  usePathname: () => '/sign-in',
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
}));

const TOKEN = 'k3Y_9-abcdefghijklmnopqrstuvwxyzABCDEFGHIJK';
const ASK = '/api/auth/magic-link';
const CODE = '/api/auth/magic-link/code';
const UNAVAILABLE = "The server isn't available right now. Try again soon.";
const refusal = (reason: string, message: string) => ({ detail: { reason, message } });

let root: ReturnType<typeof createRoot> | null = null;
/** What the server was sent, as [path, body]; each path answers as `answers` says. */
let sent: [string, unknown][];
let answers: Record<string, () => Response | Promise<Response>>;
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
const close = async () => {
  await act(async () => root?.unmount());
  root = null;
};
/** The screen in a new run of the app, opened with `params`. */
async function open(params: Record<string, string> = {}) {
  await close();
  mockParams = params;
  const insets = { top: 0, left: 0, right: 0, bottom: 0 };
  const initialMetrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets };
  const app = createElement(AuthProvider, null, createElement(SignInScreen));
  root = createRoot();
  await act(async () => root!.render(createElement(SafeAreaProvider, { initialMetrics }, app)));
  await settle();
}
const labelled = (label: string) =>
  root!.container.queryAll((node) => node.props.accessibilityLabel === label)[0];
const field = () => labelled('Enter the code');
const texts = () => JSON.stringify(root!.container.toJSON());
/** Makes the text of a field `text`, with the caret left at `caret`. */
const type = (label: string, text: string, caret = text.length) =>
  act(async () => {
    const { onChange, onChangeText } = labelled(label).props;
    onChange?.({ nativeEvent: { text, selection: { start: caret, end: caret } } });
    onChangeText?.(text);
  });
const press = async (label: string) => {
  await act(async () => labelled(label).props.onClick({ nativeEvent: {} }));
  await settle();
};
const ask = async (email = 'owner@example.com') => {
  await type('Email', email);
  await press('Email me a sign-in link');
};
const signIn = async (code: string) => {
  await type('Enter the code', code);
  await act(async () => field().props.onSubmitEditing());
  await settle();
};

beforeEach(() => {
  sent = [];
  answers = {
    [ASK]: () => answer({ status: 'accepted', request: `handle-${sent.length}` }, 202),
    [CODE]: () => answer({ user: { id: 'u1', email: 'owner@example.com' }, session_token: TOKEN }),
  };
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const request = input as Request;
    const path = request.url.replace('http://i.test', '');
    const body = await request.text();
    if (path === ASK || path === CODE) sent.push([path, JSON.parse(body)]);
    return answers[path]?.() ?? answer({}, 500);
  });
});
afterEach(async () => {
  unlock();
  await close();
  jest.restoreAllMocks();
  mockRouter.dismissTo.mockClear();
  await clearSession();
  mockKeychain.clear();
});

test('a code signs in however it is typed, on the account tab, and its request is dropped', async () => {
  await open();
  await ask();
  expect(texts()).toContain(
    'We sent a sign-in link and a code to owner@example.com. Open the link on this phone, or type the code here. Both work once and expire in 15 minutes.',
  );
  for (const [typed, shown] of [
    ['wdjbm', 'WDJB-M'],
    ['WDJB-', 'WDJB'],
    [' wdjb mjht ', 'WDJB-MJHT'],
    ['bcdf ghjk\u2013lmnp qrst', 'BCDF-GHJK-LMNP-QRST'],
  ]) {
    await type('Enter the code', typed);
    expect(field().props.value).toBe(shown);
  }
  await signIn('wdjbmjht');
  expect(sent).toEqual([
    [ASK, { email: 'owner@example.com', client: 'app' }],
    [CODE, { request: 'handle-1', code: 'WDJB-MJHT', client: 'app' }],
  ]);
  expect(mockRouter.dismissTo).toHaveBeenCalledWith('/(tabs)/account');
  expect([...mockKeychain.keys()]).toEqual(['retina.session']);
});

test('a refused, throttled or unsent code says why once and stays in the field', async () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
  await open();
  await ask();
  const wrong = 'That code is not right. Check the newest mail and try again.';
  const throttled = 'Too many attempts from this network. Wait a minute, then try again.';
  for (const [respond, code, said] of [
    [() => answer(refusal('wrong_code', wrong), 400), 'WDJB-MJHT', wrong],
    [() => new Response('<html>', { status: 429 }), 'WDJB-MJHT', throttled],
    [() => answer(refusal('throttled', throttled), 429), 'WDJB-MJHT', throttled],
    [() => Promise.reject(new TypeError()), 'WDJB-MJHT', UNAVAILABLE],
    [answers[CODE], 'WDJB-MJH0', 'The code has 8 letters, like WDJB-MJHT.'],
  ] as const) {
    answers[CODE] = respond;
    announce.mockClear();
    await signIn(code);
    expect(announce.mock.calls).toEqual([[said, { queue: true }]]);
    expect(field().props).toMatchObject({ value: code, accessibilityHint: said });
    expect(texts()).toContain(said);
  }
  // The last one was not sent.
  expect(sent.filter(([path]) => path === CODE)).toHaveLength(4);
  expect(mockKeychain.has('retina.sign-in-request')).toBe(true);
});

test('a code that can no longer work gives way to a new mail and its request', async () => {
  for (const reason of ['expired', 'too_many_tries']) {
    await open();
    await ask();
    answers[CODE] = () => answer(refusal(reason, `The server says ${reason}.`), 400);
    await signIn('WDJB-MJHT');
    expect(texts()).toContain(`The server says ${reason}.`);
    expect(field()).toBeUndefined();
    expect(labelled('Sign in')).toBeUndefined();
    expect(mockKeychain.has('retina.sign-in-request')).toBe(false);

    await press('Send a new mail');
    expect(field().props.value).toBe('');
    expect(texts()).toContain('Sent. Use the code in the newest mail.');
    const { request } = JSON.parse(mockKeychain.get('retina.sign-in-request')!);
    await signIn('WDJB-MJHT');
    expect(sent.at(-1)![1]).toMatchObject({ request });
    await press('Use a different email');
  }
  expect(sent.filter(([path]) => path === ASK).map(([, body]) => body)).toEqual([
    { email: 'owner@example.com', client: 'app' },
    { email: 'owner@example.com', client: 'app', request: 'handle-1' },
    { email: 'owner@example.com', client: 'app' },
    { email: 'owner@example.com', client: 'app', request: 'handle-5' },
  ]);
});

test('the step with the code comes back after a restart, until another email is wanted', async () => {
  await open();
  await ask();
  await open({ reason: 'session-ended' });
  expect(labelled('Email')).toBeDefined();
  await open({ email: 'other@example.com' });
  expect(labelled('Email').props.value).toBe('other@example.com');

  await open();
  expect(texts()).toContain('a code to owner@example.com');
  await signIn('WDJB-MJHT');
  expect(sent.at(-1)![1]).toMatchObject({ request: 'handle-1' });

  await clearSession();
  await open();
  await ask();
  await press('Use a different email');
  expect(labelled('Email').props.value).toBe('owner@example.com');
  await open();
  expect(labelled('Email')).toBeDefined();
});

test('the form is there at once, and what is done on it wins over the mail from before', async () => {
  await open();
  await ask();
  const openLocked = async (params?: Record<string, string>) => {
    mockUnlocked = new Promise((resolve) => (unlock = resolve));
    await open(params);
    expect(labelled('Email').props.autoFocus).toBe(true);
  };
  await openLocked();
  await act(async () => unlock());
  expect(texts()).toContain('a code to owner@example.com');

  // A letter typed when the store has answered, but the screen has not drawn that yet.
  await openLocked();
  await act(async () => {
    unlock();
    await new Promise((resolve) => setTimeout(resolve, 0));
    labelled('Email').props.onChangeText('other@example.com');
  });
  expect(labelled('Email').props.value).toBe('other@example.com');

  await openLocked({ email: 'owner@example.com' });
  await press('Email me a sign-in link');
  await act(async () => unlock());
  await signIn('WDJB-MJHT');
  expect(sent.at(-1)![1]).toMatchObject({ request: 'handle-2' });
});

test('deleting back over the dash takes the letter before it', async () => {
  const setSelection = jest.fn();
  Object.assign(TextInput.prototype, { setSelection });
  await open();
  await ask();
  await type('Enter the code', 'WDJB-MJHT');
  await type('Enter the code', 'WDJBMJHT', 4);
  expect(field().props.value).toBe('WDJM-JHT');
  expect(setSelection.mock.calls).toEqual([[3, 3]]);
  // The same letters pasted over the whole code are no deletion.
  await type('Enter the code', 'WDJMJHT');
  expect(field().props.value).toBe('WDJM-JHT');
});

test('a server without codes gets the link alone', async () => {
  answers[ASK] = () => answer({ status: 'accepted' }, 202);
  await open();
  await ask();
  expect(texts()).toContain(
    'We sent a sign-in link to owner@example.com. Open it on this phone. It works once and expires in 15 minutes.',
  );
  expect(field()).toBeUndefined();
  await press('Send the link again');
  expect(texts()).toContain('Sent again.');
  expect(mockKeychain.size).toBe(0);
});

test('signed in as somebody else, the step says that the code switches the phone', async () => {
  await saveSession({ token: 'a'.repeat(43), email: 'first@example.com' });
  await open({ email: 'owner@example.com' });
  await press('Email me a sign-in link');
  expect(texts()).toContain(
    "You're signed in as first@example.com. The code switches this phone to owner@example.com.",
  );
  await signIn('WDJB-MJHT');
  expect(JSON.parse(mockKeychain.get('retina.session')!).email).toBe('owner@example.com');
  expect(mockRouter.dismissTo).toHaveBeenCalledWith('/(tabs)/account');
});
