/// <reference types="jest" />
import { useIsFocused } from 'expo-router';
import { act, createElement } from 'react';
import { AccessibilityInfo, Dimensions, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createRoot } from 'test-renderer';

import RootLayout from '@/app/_layout';
import { useAppActive } from '@/features/map/useLiveAircraft';

import { SkyScreen } from '../SkyScreen';
import type { CameraPointing, PlaneMark } from '../types';
import { useAlertTrack } from '../useAlertTrack';
import { useCameraAccess } from '../useCameraAccess';
import { useDeviceAttitude } from '../useDeviceAttitude';
import { useObserver } from '../useObserver';
import { useSatellites } from '../useSatellites';
import { useSkyAircraft } from '../useSkyAircraft';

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
// Only the native camera view is replaced; the permission answers come from the mocked hook below.
jest.mock('expo-camera', () => ({
  PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
  Camera: { getCameraPermissionsAsync: jest.fn(), requestCameraPermissionsAsync: jest.fn() },
  CameraView: (props: object) => jest.requireActual('react').createElement('CameraView', props),
}));
// The options the root layout gives each screen.
const mockOptions: Record<string, Record<string, unknown>> = {};
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ back: jest.fn(), replace: jest.fn(), push: mockPush, canGoBack: () => true }),
  useIsFocused: jest.fn(),
  Stack: Object.assign(({ children }: { children: unknown }) => children, {
    Screen: (props: { name: string; options?: Record<string, unknown> }) => {
      mockOptions[props.name] = props.options ?? {};
      return null;
    },
  }),
}));
// The root layout wraps a push provider, whose native listeners do not exist under jest.
jest.mock(
  '../../push/index.ts',
  () => ({ PushProvider: ({ children }: { children: unknown }) => children }),
  { virtual: true },
);
jest.mock('@/features/map/useLiveAircraft', () => ({ useAppActive: jest.fn() }));
// What the phone, the sensors and the server answer; the screen decides what to show with them.
jest.mock('../useObserver', () => ({ useObserver: jest.fn() }));
jest.mock('../useDeviceAttitude', () => ({ useDeviceAttitude: jest.fn() }));
jest.mock('../useCameraAccess', () => ({ useCameraAccess: jest.fn() }));
jest.mock('../useSkyAircraft', () => ({ useSkyAircraft: jest.fn() }));
jest.mock('../useAlertTrack', () => ({ useAlertTrack: jest.fn() }));
jest.mock('../useSatellites', () => ({ useSatellites: jest.fn() }));
jest.mock('../balloons/useBalloons', () => ({
  useBalloons: () => ({ balloons: [], attribution: null, status: 'idle', note: null }),
}));
jest.mock('../launches/useLaunches', () => ({
  useLaunches: () => ({ launches: [], status: 'idle', note: null }),
}));
jest.mock('../objectTrack', () => ({
  objectTrackOf: () => ({
    now: { azimuth: 45, elevation: 30, rangeM: 8000 },
    ahead: [{ azimuth: 50, elevation: 28 }],
    closest: { t: 1_700_000_358, rangeM: 5000 },
    secondsToClosest: 358,
    passed: false,
  }),
}));

const PLANE: PlaneMark = {
  kind: 'plane',
  id: 'abc123',
  callsign: 'TST101',
  altitudeM: 12300,
  rangeM: 40000,
  azimuth: 0,
  elevation: 10,
  motion: null,
};
const SENSORS = 'Use motion sensors';
// The ISS element set of a CelesTrak GROUP=visual answer.
const ISS = {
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
const ROW = /^sky-identify-(plane|object|body)-/;

const mocks = {
  focused: jest.mocked(useIsFocused),
  foreground: jest.mocked(useAppActive),
  observer: jest.mocked(useObserver),
  attitude: jest.mocked(useDeviceAttitude),
  camera: jest.mocked(useCameraAccess),
  aircraft: jest.mocked(useSkyAircraft),
  track: jest.mocked(useAlertTrack),
  satellites: jest.mocked(useSatellites),
};
const READY = {
  sensors: 'ready',
  pointing: { azimuth: 0, elevation: 0, roll: 0 },
  headingAccuracy: 'good',
  trueNorth: true,
} as const;

let root: ReturnType<typeof createRoot>;
const find = (match: (node: { type: string; props: Record<string, any> }) => boolean) =>
  root.container.queryAll(match);
const byId = (id: string) => find((node) => node.props.testID === id);
const labelled = (label: string) => find((node) => node.props.accessibilityLabel === label);
const texts = (from: unknown = root.container) => {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (typeof node === 'string') out.push(node);
    else for (const child of (node as { children: unknown[] }).children) walk(child);
  };
  walk(from);
  return out;
};
const pointAt = (pointing: CameraPointing) =>
  mocks.attitude.mockReturnValue({ ...READY, pointing });
/** The ISS during a visible pass, at night over a made-up point in the open South Atlantic. */
const seeIssPass = () => {
  mocks.satellites.mockReturnValue({ elements: [ISS], status: 'ready', note: null });
  mocks.observer.mockReturnValue({
    status: 'ready',
    observer: { lat: -37.5, lon: -30.0 },
    request: jest.fn(),
  });
  return jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-10T21:59:10Z'));
};
const press = (node: { props: Record<string, any> }) =>
  act(async () => node.props.onClick({ nativeEvent: {} }));
/** Presses the identify toggle, which is there once and off. */
async function turnIdentifyOn() {
  const toggle = labelled('Identify a light');
  expect(toggle.map((node) => node.props.accessibilityState)).toEqual([{ selected: false }]);
  await press(toggle[0]);
}

const initialMetrics = {
  frame: { x: 0, y: 0, width: 400, height: 800 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = (alertId: string | null = null) =>
  act(async () =>
    root.render(
      createElement(SafeAreaProvider, { initialMetrics }, createElement(SkyScreen, { alertId })),
    ),
  );
async function open(alertId: string | null = null) {
  await show(alertId);
  await act(async () =>
    byId('sky-canvas')[0].props.onLayout({
      nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } },
    }),
  );
}

beforeEach(() => {
  mocks.focused.mockReturnValue(true);
  mocks.foreground.mockReturnValue(true);
  mocks.observer.mockReturnValue({
    status: 'ready',
    observer: { lat: 10.25, lon: 20.75 },
    request: jest.fn(),
  });
  pointAt(READY.pointing);
  mocks.camera.mockReturnValue({ state: 'granted', request: jest.fn() });
  mocks.aircraft.mockReturnValue({ aircraft: [], status: 'ready', note: null, stale: false });
  mocks.track.mockReturnValue({
    status: 'ready',
    note: null,
    path: [{ t: 1_700_000_000, lat: 10.3, lon: 20.8, alt_m: 9000 }],
    objectId: 'obj-1',
  });
  mocks.satellites.mockReturnValue({ elements: [], status: 'ready', note: null });
  root = createRoot();
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.clearAllMocks();
});

test('a plane in view is one button on its own point, with its label beside it', async () => {
  mocks.aircraft.mockReturnValue({ aircraft: [PLANE], status: 'ready', note: null, stale: false });
  await open();
  const buttons = labelled('TST101, 12300 m, 40 km, north');
  expect(buttons).toHaveLength(1);
  expect(buttons[0].props.accessibilityRole).toBe('button');
  expect(buttons[0].props.style).toMatchObject({ left: 178, width: 44, height: 44 });
  expect(buttons[0].props.style.top).toBeCloseTo(267.29, 2);
  expect(texts()).toContain('TST101');
  expect(texts()).toContain('Facing N 0 degrees, up 0 degrees');
});

test('the alerted object shows an arrow while it is out of view and a button once it is in view', async () => {
  pointAt({ azimuth: 225, elevation: 0, roll: 0 });
  await open('a1');
  expect(byId('sky-arrow')[0].props.accessibilityLabel).toBe('Turn right and up');
  expect(byId('sky-object')).toHaveLength(0);

  pointAt({ azimuth: 45, elevation: 30, roll: 0 });
  await show('a1');
  const object = byId('sky-object');
  expect(object).toHaveLength(1);
  expect(object[0].props.accessibilityRole).toBe('button');
  expect(object[0].props.accessibilityLabel).toBe(
    'Alerted object, closest approach in 5 min 58 s, north east',
  );
  expect(byId('sky-arrow')).toHaveLength(0);
});

test('leaving the screen or backgrounding the app turns every hook off', async () => {
  const lastActive = () =>
    [
      mocks.observer,
      mocks.attitude,
      mocks.camera,
      mocks.aircraft,
      mocks.track,
      mocks.satellites,
    ].map((hook) => hook.mock.calls[hook.mock.calls.length - 1].slice(-1)[0]);
  await open('a1');
  expect(lastActive()).toEqual([true, true, true, true, true, true]);

  mocks.focused.mockReturnValue(false);
  await show('a1');
  expect(lastActive()).toEqual([false, false, false, false, false, false]);

  mocks.focused.mockReturnValue(true);
  await show('a1');
  expect(lastActive()).toEqual([true, true, true, true, true, true]);

  mocks.foreground.mockReturnValue(false);
  await show('a1');
  expect(lastActive()).toEqual([false, false, false, false, false, false]);
});

test('a camera that is not allowed shows a dark sky and a way to allow it, with the planes still there', async () => {
  mocks.camera.mockReturnValue({ state: 'denied', request: jest.fn() });
  mocks.aircraft.mockReturnValue({ aircraft: [PLANE], status: 'ready', note: null, stale: false });
  await open();
  expect(texts()).toContain('Camera is off. Showing a dark sky.');
  expect(byId('sky-backdrop')).toHaveLength(1);
  expect(labelled('Allow camera')[0].props.accessibilityRole).toBe('button');
  expect(labelled('TST101, 12300 m, 40 km, north')).toHaveLength(1);
});

test('without motion sensors the switch is off-limits and dragging looks around instead', async () => {
  await open();
  expect(byId('sky-canvas')[0].props.onResponderMove).toBeUndefined();

  mocks.attitude.mockReturnValue({
    sensors: 'missing',
    pointing: null,
    headingAccuracy: 'unknown',
    trueNorth: false,
  });
  await show();
  expect(labelled(SENSORS).some((node) => node.props.disabled === true)).toBe(true);
  expect(byId('sky-canvas')[0].props.onResponderMove).toEqual(expect.any(Function));
});

test('a plane is labelled with its callsign over its distance and altitude, or only its distance', async () => {
  const aircraft = [PLANE, { ...PLANE, id: 'def456', callsign: null, altitudeM: null }];
  mocks.aircraft.mockReturnValue({ aircraft, status: 'ready', note: null, stale: false });
  await open();
  expect(texts()).toEqual(expect.arrayContaining(['TST101', '40 km, 12300 m', 'DEF456', '40 km']));
});

test('planes ahead are drawn and counted when twelve nearer planes are behind the user', async () => {
  const at = (n: number, azimuth: number): PlaneMark => ({
    ...PLANE,
    id: `p${n}`,
    rangeM: 10_000 + n * 1000,
    azimuth,
  });
  const aircraft = Array.from({ length: 20 }, (_, n) => at(n, n < 12 ? 180 : 0));
  mocks.aircraft.mockReturnValue({ aircraft, status: 'ready', note: null, stale: false });
  await open();
  expect(find((node) => /^sky-plane-/.test(String(node.props.testID)))).toHaveLength(8);
  expect(texts()).toContain('8 aircraft in view');
});

test('the alerted object is drawn after a plane that overlaps it, so it takes the tap', async () => {
  const aircraft = [{ ...PLANE, azimuth: 45, elevation: 30 }];
  mocks.aircraft.mockReturnValue({ aircraft, status: 'ready', note: null, stale: false });
  pointAt({ azimuth: 45, elevation: 30, roll: 0 });
  await open('a1');
  const markers = find((node) => /^sky-(object|plane-)/.test(String(node.props.testID)));
  expect(markers.map((node) => node.props.testID)).toEqual(['sky-plane-abc123', 'sky-object']);
});

test('with a screen reader on and the sensors off, look buttons turn the view 15 degrees at a time', async () => {
  const listen = jest.spyOn(AccessibilityInfo, 'addEventListener');
  await open();
  expect(labelled('Look right')).toHaveLength(0);

  const heard = listen.mock.calls.find(([name]) => name === 'screenReaderChanged');
  await act(async () => heard?.[1](true));
  expect(texts()).toContain('Facing N 0 degrees, up 20 degrees');
  await act(async () => labelled('Look right')[0].props.onClick({ nativeEvent: {} }));
  expect(texts()).toContain('Facing N 15 degrees, up 20 degrees');

  await act(async () => labelled(SENSORS)[0].props.onChange({ nativeEvent: { value: true } }));
  expect(labelled('Look right')).toHaveLength(0);
});

test('the sky view asks iOS for a light status bar, and leaves the Android one to its StatusBar', async () => {
  const styleOn = async (os: 'ios' | 'android') => {
    const platform = jest.replaceProperty(Platform, 'OS', os);
    await act(async () => root.render(createElement(RootLayout)));
    platform.restore();
    return mockOptions.sky.statusBarStyle;
  };
  expect([await styleOn('ios'), await styleOn('android')]).toEqual(['light', undefined]);
});

test('a visible satellite is a button that speaks its full description, and Passes opens the passes list', async () => {
  const now = seeIssPass();
  pointAt({ azimuth: 209, elevation: 23.5, roll: 0 });
  await open();

  const satellite = byId('sky-body-sat-25544');
  expect(satellite).toHaveLength(1);
  expect(satellite[0].props.accessibilityRole).toBe('button');
  expect(satellite[0].props.accessibilityLabel).toBe(
    'ISS (ZARYA), satellite, south west, 24 degrees up, 948 km away, magnitude 0.6',
  );
  expect(texts()).toEqual(expect.arrayContaining(['ISS (ZARYA)', 'Satellite, magnitude 0.6']));
  expect(texts()).toContain('0 aircraft and 1 satellite in view');

  await act(async () => labelled('Satellite passes')[0].props.onClick({ nativeEvent: {} }));
  expect(mockPush).toHaveBeenCalledWith('/sky-passes');
  now.mockRestore();
});

test('identify lists the satellite nearest the centre of the view, and its row opens its details', async () => {
  const now = seeIssPass();
  pointAt({ azimuth: 209, elevation: 21.5, roll: 0 });
  await open();
  await turnIdentifyOn();
  expect(labelled('Identify a light')[0].props.accessibilityState).toEqual({ selected: true });

  const label = 'Satellite, ISS (ZARYA), 2 degrees from the centre';
  const rows = find((node) => ROW.test(String(node.props.testID)));
  expect(rows[0].props).toMatchObject({ accessibilityRole: 'button', accessibilityLabel: label });
  expect(texts(rows[0])).toEqual([
    'Satellite',
    'ISS (ZARYA)',
    '2° from centre',
    'Satellite, magnitude 0.6',
  ]);
  expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledWith(label, {
    queue: true,
    priority: 'low',
  });
  // A ring 10 degrees round the axis of a 65 degree lens on an 800 point tall view is
  // 2 x 400 tan 10 / tan 32.5 points across.
  expect(byId('sky-identify-reticle')[0].props.style.width).toBeCloseTo(221.42, 2);

  await press(rows[0]);
  expect(texts(byId('sky-details')[0])).toContain('ISS (ZARYA)');
  now.mockRestore();
});

test('identify says so when nothing is near the centre of the view', async () => {
  // Midday for the default observer: no satellite, planet or star is shown.
  const now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-10T10:00:00Z'));
  pointAt({ azimuth: 90, elevation: 45, roll: 0 });
  await open();
  await turnIdentifyOn();
  expect(texts()).toContain('Nothing near the centre of the view.');
  expect(find((node) => ROW.test(String(node.props.testID)))).toHaveLength(0);
  now.mockRestore();
});

test('at the largest text size the controls scroll in bands clear of each other, and identify opens between them', async () => {
  // A 390 x 844 point iPhone at the largest accessibility size, with the stacks as tall as they
  // measured there: 574 points from the top edge and 629 from the bottom one.
  const window = jest
    .spyOn(Dimensions, 'get')
    .mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 3.571 });
  const frame = { x: 0, y: 0, width: 390, height: 844 };
  const insets = { top: 47, left: 0, right: 0, bottom: 34 };
  // Midday for the default observer, looking where nothing is near the centre.
  const now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-10T10:00:00Z'));
  pointAt({ azimuth: 90, elevation: 45, roll: 0 });
  const screen = createElement(SkyScreen, { alertId: null });
  await act(async () =>
    root.render(createElement(SafeAreaProvider, { initialMetrics: { frame, insets } }, screen)),
  );
  const closest = (label: string, match: (node: { type: string; props: any }) => boolean) => {
    let node: typeof root.container | null = labelled(label)[0];
    while (node !== null && !match(node)) node = node.parent;
    return node?.props;
  };
  const layout = (props: Record<string, any> | undefined, height: number) =>
    act(async () => props?.onLayout({ nativeEvent: { layout: { ...frame, height } } }));
  const stack = (label: string) => closest(label, (node) => node.props.onLayout !== undefined);
  await layout(stack('Close sky view'), 574);
  await layout(stack('Identify a light'), 629);
  await layout(byId('sky-canvas')[0].props, 844);

  // The sky keeps a third, 281.33 points; the bands share the rest: 47 to 281.33 and 562.67 to 810.
  const band = (label: string) => closest(label, (node) => node.type === 'RCTScrollView')?.style;
  const edges = { position: 'absolute', left: 0, right: 0 };
  expect(band('Close sky view')).toEqual({ ...edges, top: 47, maxHeight: expect.closeTo(234.33) });
  for (const label of ['Satellite passes', 'Identify a light', SENSORS]) {
    expect(band(label)).toEqual({ ...edges, bottom: 34, maxHeight: expect.closeTo(247.33) });
  }

  await turnIdentifyOn();
  const panel = byId('sky-identify');
  expect(texts(panel[0])).toEqual(['Nothing near the centre of the view.']);
  // A gap below the top band and above the bottom one leaves the panel 265.33 points.
  expect(panel[0].parent?.props.style).toMatchObject({
    top: expect.closeTo(289.33),
    bottom: expect.closeTo(289.33),
  });
  window.mockRestore();
  now.mockRestore();
});

test('the control stacks go back to plain views once they fit again', async () => {
  // At the default text size a 400 x 800 point screen leaves the stacks 714 points. Once they
  // overflow, their bands stay until they fit with a 22 point line to spare.
  const window = jest
    .spyOn(Dimensions, 'get')
    .mockReturnValue({ width: 400, height: 800, scale: 2, fontScale: 1 });
  await open();
  const stack = (label: string) => {
    let node = labelled(label)[0];
    while (node.type !== 'RCTScrollView' && node.props.onLayout === undefined) node = node.parent!;
    return node;
  };
  const kinds = () =>
    ['Close sky view', 'Identify a light'].map(
      (label) => stack(label).props.pointerEvents ?? stack(label).type,
    );
  const need = (label: string, height: number) =>
    act(async () => {
      const { type, props } = stack(label);
      if (type === 'RCTScrollView') props.onContentSizeChange(400, height);
      else props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height } } });
    });
  await need('Close sky view', 300);
  await need('Identify a light', 500);
  expect(kinds()).toEqual(['RCTScrollView', 'RCTScrollView']);
  await need('Identify a light', 400);
  expect(kinds()).toEqual(['RCTScrollView', 'RCTScrollView']);
  await need('Identify a light', 300);
  expect(kinds()).toEqual(['box-none', 'box-none']);
  window.mockRestore();
});
