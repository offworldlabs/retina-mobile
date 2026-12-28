/// <reference types="jest" />
import { act, createElement } from 'react';
import { AccessibilityInfo, Alert, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createRoot } from 'test-renderer';

import { queryClient, QueryProvider, type AlertSettings } from '@/api';
import { clearSession, saveSession } from '@/auth/tokenStore';

import { AlertSettingsScreen } from '../AlertSettingsScreen';
import { getDraftPlace, setDraftPlace } from '../draftPlace';
import { currentPlace, openLocationSettings, useLocationPermission } from '../location';
import type { LocationPermission } from '../model';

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
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: jest.fn() }),
}));
jest.mock('@/auth', () => ({
  ...jest.requireActual('@/auth'),
  useAuth: () => ({ state: { status: 'signed-in', email: 'owner@example.com' } }),
}));

// What the phone and the system answer; the screen decides what to do with them.
const mockPhone = {
  permission: 'unknown' as LocationPermission,
  request: jest.fn(),
  notifications: { status: 'granted' },
};
jest.mock('../location', () => ({
  useLocationPermission: jest.fn(() => ({
    permission: mockPhone.permission,
    request: mockPhone.request,
    refresh: jest.fn(),
  })),
  currentPlace: jest.fn(),
  openLocationSettings: jest.fn(),
}));
// The decisions of the app-closed switch are tested with it; here the screen shows what it says.
const mockBackground = {
  on: false,
  busy: false,
  available: true,
  problem: null as 'refused' | 'withdrawn' | 'failed' | null,
  turnOn: jest.fn(),
  turnOff: jest.fn(),
  openSettings: jest.fn(),
};
jest.mock('../background/useBackgroundAlerts', () => ({
  useBackgroundAlerts: () => {
    // Like the real hook, it shows its answer by itself.
    const [, show] = jest.requireActual<typeof import('react')>('react').useState({});
    const turnOn = async () => {
      await mockBackground.turnOn();
      show({});
    };
    return { ...mockBackground, turnOn };
  },
  useBackgroundAlertsOn: () => mockBackground.on,
}));
jest.mock('@/features/push', () => ({
  usePush: () => ({
    available: true,
    permission: mockPhone.notifications,
    request: jest.fn(),
    openSettings: jest.fn(),
  }),
}));

const EMAIL = 'owner@example.com';
const SWITCH = 'Alert me about anomalous objects';
const CLOSED = 'Alert me when the app is closed';
const OFF: AlertSettings = {
  enabled: false,
  mode: 'live',
  fixed_location: null,
  max_distance_km: null,
  max_range_km: 20,
  live_location_at: null,
  available: true,
};
const PLACE = { lat: 10.25, lon: 20.75 };

// A change waits here before the server takes it; a test holds it to look at the screen meanwhile.
let gate: Promise<void> = Promise.resolve();

/** The server: answers the settings as they stand and takes each change as the real one does. */
function serve(initial: Partial<AlertSettings>) {
  let settings: AlertSettings = { ...OFF, ...initial };
  const patches: unknown[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const request = input as Request;
    if (request.method === 'PATCH') {
      const change = await request.json();
      patches.push(change);
      await gate;
      settings = { ...settings, ...change };
      if (change.enabled === true && settings.mode === 'live') {
        settings.live_location_at = 1_700_000_000;
      }
    }
    return new Response(JSON.stringify(settings), {
      headers: { 'Content-Type': 'application/json' },
    });
  });
  return patches;
}

let root: ReturnType<typeof createRoot> | null = null;

async function open(initial: Partial<AlertSettings>, permission: LocationPermission = 'unknown') {
  mockPhone.permission = permission;
  const patches = serve(initial);
  await saveSession({ token: 'a'.repeat(43), email: EMAIL });
  const insets = { top: 0, left: 0, right: 0, bottom: 0 };
  const initialMetrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets };
  root = createRoot();
  const screen = createElement(QueryProvider, null, createElement(AlertSettingsScreen));
  await act(async () => root!.render(createElement(SafeAreaProvider, { initialMetrics }, screen)));
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  return patches;
}

const labelled = (label: string) =>
  root!.container.queryAll((node) => node.props.accessibilityLabel === label)[0];
const texts = () => {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (typeof node === 'string') out.push(node);
    else for (const child of (node as { children: unknown[] }).children) walk(child);
  };
  walk(root!.container);
  return out;
};
const press = (label: string) =>
  act(async () => labelled(label)?.props.onClick({ nativeEvent: {} }));
const flip = (value: boolean, label = SWITCH) =>
  act(async () => labelled(label).props.onChange({ nativeEvent: { value } }));
// Answers the dialog that is up by one of its buttons, or by Android's back button.
let dialog: jest.SpiedFunction<typeof Alert.alert>;
const answer = (label: string) =>
  act(async () => {
    const [, , buttons, options] = dialog.mock.lastCall!;
    if (label !== 'back') buttons!.find(({ text }) => text === label)!.onPress!();
    else if (options?.cancelable) options.onDismiss!();
  });
const close = async () => {
  await act(async () => root?.unmount());
  root = null;
  queryClient.clear();
};

beforeEach(() => {
  dialog = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  // A refused flip makes the switch reset its native twin, which a test render does not have.
  const report = console.error;
  jest.spyOn(console, 'error').mockImplementation((message, ...rest) => {
    if (!String(message).startsWith('dispatchCommand was called')) report(message, ...rest);
  });
});

afterEach(async () => {
  await close();
  jest.restoreAllMocks();
  jest.clearAllMocks();
  gate = Promise.resolve();
  setDraftPlace(null);
  mockPhone.request.mockReset();
  Object.assign(mockBackground, { on: false, busy: false, available: true, problem: null });
  mockBackground.turnOn.mockReset();
  await clearSession();
});

test('alerts are off until the account opts in, and opening the screen asks for no permission', async () => {
  const patches = await open({});
  expect(labelled(SWITCH).props.value).toBe(false);
  expect(mockPhone.request).not.toHaveBeenCalled();
  expect(currentPlace).not.toHaveBeenCalled();
  expect(patches).toEqual([]);
});

test('turning on live alerts says what the location is for, then asks, and a denial leaves alerts off with a way on', async () => {
  mockPhone.request.mockImplementation(async () => (mockPhone.permission = 'denied'));
  const patches = await open({});

  await flip(true);
  const [title, text, buttons] = dialog.mock.lastCall!;
  expect(title).toBe('Location for anomaly alerts');
  expect(text).toBe(
    "RETINA collects location data to alert you to anomalous objects near you, even when the app is closed or not in use. While the app is closed, it does so only if you also turn on 'Alert me when the app is closed'.",
  );
  expect(buttons).toHaveLength(1);
  expect(labelled(SWITCH).props.disabled).toBe(true);
  expect(mockPhone.request).not.toHaveBeenCalled();

  await answer('Continue');
  expect(mockPhone.request).toHaveBeenCalledTimes(1);
  expect(patches).toEqual([]);
  expect(labelled(SWITCH).props.value).toBe(false);
  expect(labelled('Use a fixed place instead')).toBeDefined();
  await press('Open phone settings');
  expect(openLocationSettings).toHaveBeenCalledTimes(1);
});

test('on Android the location is asked for only after Continue, and a no to the dialog changes nothing', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockPhone.request.mockImplementation(async () => (mockPhone.permission = 'granted'));
  const patches = await open({});
  await flip(true);
  await answer('Not now');
  await press('My location');
  await answer('back');
  expect(dialog).toHaveBeenCalledTimes(2);
  expect(mockPhone.request).not.toHaveBeenCalled();
  expect(patches).toEqual([]);
  expect(labelled(SWITCH).props).toMatchObject({ on: false, enabled: true });

  await flip(true);
  await answer('Continue');
  expect(mockPhone.request).toHaveBeenCalledTimes(1);
  expect(patches).toEqual([{ enabled: true, mode: 'live' }]);
});

test('with location allowed, turning on live alerts sends one change and shows the server answer', async () => {
  const patches = await open({}, 'granted');
  await flip(true);
  expect(dialog).not.toHaveBeenCalled();
  expect(mockPhone.request).not.toHaveBeenCalled();
  expect(patches).toEqual([{ enabled: true, mode: 'live' }]);
  expect(labelled(SWITCH).props.value).toBe(true);
  // Only the server's answer says when the phone last sent its location.
  expect(texts().some((text) => text.startsWith('Last sent '))).toBe(true);
});

test('a fixed place without a place cannot be turned on, and with alerts on it is saved with its mode', async () => {
  await open({ mode: 'fixed' }, 'granted');
  expect(texts()).toContain('No place set');
  expect(labelled(SWITCH).props.disabled).toBe(true);
  await close();

  const patches = await open({ enabled: true, fixed_location: PLACE }, 'granted');
  await press('A fixed place');
  expect(patches).toEqual([{ mode: 'fixed', fixed_location: PLACE }]);
});

test('when the server has alerts switched off, the screen offers nothing and never reads the location', async () => {
  await open({ available: false }, 'granted');
  expect(texts()).toContain('Anomaly alerts are not switched on for this server.');
  expect(labelled(SWITCH)).toBeUndefined();
  expect(labelled('Alert distance (km)')).toBeUndefined();
  expect(root!.container.queryAll((node) => node.props.accessibilityRole === 'radio')).toEqual([]);
  expect(useLocationPermission).not.toHaveBeenCalled();
  expect(mockPhone.request).not.toHaveBeenCalled();
});

test('a place chosen while alerts are off is held on the phone and sent with the one change that turns them on', async () => {
  jest.mocked(currentPlace).mockResolvedValue({ ...PLACE, accuracyM: 10 });
  let patches = await open({ mode: 'fixed' }, 'granted');
  await press('Use my current location');
  expect(patches).toEqual([]);
  expect(texts()).toContain('10.250, 20.750');
  expect(texts()).toContain('This place stays on your phone until you turn alerts on.');
  expect(labelled(SWITCH).props.disabled).toBe(false);

  await close();
  patches = await open({ mode: 'fixed' }, 'granted');
  expect(texts()).toContain('10.250, 20.750');

  await flip(true);
  expect(patches).toEqual([{ enabled: true, mode: 'fixed', fixed_location: PLACE }]);
  expect(labelled(SWITCH).props.value).toBe(true);
  expect(getDraftPlace()).toBeNull();
});

test('with live alerts on and no place saved, the fixed place is chosen only once a place goes with it', async () => {
  jest.mocked(currentPlace).mockResolvedValue({ ...PLACE, accuracyM: 10 });
  const patches = await open({ enabled: true }, 'granted');
  await press('A fixed place');
  expect(patches).toEqual([]);
  expect(labelled('My location').props.accessibilityState.selected).toBe(true);
  expect(texts()).toContain('Your location is shared while the app is open.');

  await press('Use my current location');
  expect(patches).toEqual([{ mode: 'fixed', fixed_location: PLACE }]);
  expect(labelled('A fixed place').props.accessibilityState.selected).toBe(true);
});

test('with the app-closed switch on, the location is said to be shared while closed too', async () => {
  mockBackground.on = true;
  await open({ enabled: true }, 'granted');
  expect(texts()).toContain(
    'Your location is shared while the app is open, and also while it is closed.',
  );
  expect(texts()).not.toContain('Your location is shared while the app is open.');
});

test('alerts show as on only once the server has taken the change', async () => {
  const patches = await open({}, 'granted');
  gate = new Promise((resolve) => setTimeout(resolve, 100));
  await act(async () => {
    void labelled(SWITCH).props.onChange({ nativeEvent: { value: true } });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(patches).toHaveLength(1);
  expect(labelled(SWITCH).props.value).toBe(false);
  expect(labelled(SWITCH).props.disabled).toBe(true);

  await act(() => gate);
  expect(labelled(SWITCH).props.value).toBe(true);
});

test('with alerts on and the location never asked about, the screen offers to allow it', async () => {
  await open({ enabled: true }, 'unknown');
  await press('Allow location');
  expect(mockPhone.request).not.toHaveBeenCalled();
  await answer('Continue');
  expect(mockPhone.request).toHaveBeenCalledTimes(1);
  expect(labelled('Use a fixed place instead')).toBeDefined();
});

test('on iPhone the app-closed switch starts off, asks at once, and reads on once the permission is given', async () => {
  mockBackground.turnOn.mockImplementation(async () => {
    mockBackground.on = true;
    return { ok: true };
  });
  await open({ enabled: true }, 'granted');
  expect(labelled(CLOSED).props.value).toBe(false);
  expect(texts()).toContain(
    'Also sends your location while the app is closed. iOS decides when to wake the app, so if you swipe it away, alerts may stop until you open it again.',
  );

  await flip(true, CLOSED);
  expect(mockBackground.turnOn).toHaveBeenCalledTimes(1);
  expect(dialog).not.toHaveBeenCalled();
  expect(labelled(CLOSED).props.value).toBe(true);
});

test('on Android a dialog comes before the background permission, and Not now keeps the switch off', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  await open({ enabled: true }, 'granted');
  expect(texts()).toContain('Also sends your location while the app is closed.');
  await flip(true, CLOSED);
  expect(dialog.mock.lastCall![0]).toBe('Location while the app is closed');
  expect(labelled(CLOSED).props).toMatchObject({ on: false, enabled: false });
  await answer('Not now');
  expect(mockBackground.turnOn).not.toHaveBeenCalled();
  expect(labelled(CLOSED).props).toMatchObject({ on: false, enabled: true });

  await flip(true, CLOSED);
  await answer('Continue');
  expect(mockBackground.turnOn).toHaveBeenCalledTimes(1);
});

test('a refused or withdrawn background permission leaves the switch off with a note and the settings', async () => {
  mockBackground.turnOn.mockImplementation(async () => {
    mockBackground.problem = 'refused';
    return { ok: false, reason: 'needs-settings' };
  });
  await open({ enabled: true }, 'granted');
  await flip(true, CLOSED);
  expect(labelled(CLOSED).props.value).toBe(false);
  expect(
    texts().some((text) => text.startsWith("Location access while the app is closed wasn't")),
  ).toBe(true);
  await press('Open settings');
  expect(mockBackground.openSettings).toHaveBeenCalledTimes(1);
  await close();

  mockBackground.problem = 'withdrawn';
  await open({ enabled: true }, 'granted');
  expect(labelled(CLOSED).props.value).toBe(false);
  expect(texts().some((text) => text.includes('is no longer allowed'))).toBe(true);
  expect(labelled('Open settings')).toBeDefined();
});

test('the app-closed switch is absent for a fixed place and with alerts off, and disabled until location is allowed', async () => {
  await open({ enabled: true, mode: 'fixed', fixed_location: PLACE }, 'granted');
  expect(labelled(CLOSED)).toBeUndefined();
  await close();
  await open({}, 'granted');
  expect(labelled(CLOSED)).toBeUndefined();
  await close();

  mockBackground.available = false;
  await open({ enabled: true }, 'denied');
  expect(labelled(CLOSED).props.disabled).toBe(true);
  expect(texts()).toContain('Location has to be allowed first.');
});

test('a problem note is announced on iOS and sits in a live region for Android', async () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  const regions = () =>
    root!.container.queryAll((node) => node.props.accessibilityLiveRegion === 'polite');
  mockBackground.problem = 'withdrawn';
  await open({ enabled: true }, 'granted');
  expect(announce).toHaveBeenLastCalledWith(
    'Location access while the app is closed is no longer allowed, so the switch is off.',
  );
  expect(regions()).toHaveLength(1);
  await close();

  const os = Platform.OS;
  Platform.OS = 'android';
  announce.mockClear();
  await open({ enabled: true }, 'granted');
  Platform.OS = os;
  expect(announce).not.toHaveBeenCalled();
  expect(regions()).toHaveLength(1);
});
