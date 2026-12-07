/// <reference types="jest" />
import { act, createElement } from 'react';
import { AccessibilityInfo, Keyboard, ScrollView, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createRoot } from 'test-renderer';

import { alertSettingsQuery, queryClient, QueryProvider, type AlertSettings } from '@/api';
import { clearSession, saveSession } from '@/auth/tokenStore';

import { getDraftPlace, setDraftPlace } from '../draftPlace';
import { boxView, placeOf } from '../mapCentre';
import { PlacePicker } from '../PlacePicker';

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
const mockRouter = { back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => mockRouter,
}));
// A native map that is loaded at once and reports `centre` as [longitude, latitude].
const mockMap = { centre: [20.75, 10.25], props: null as null | Record<string, any> };
jest.mock('@maplibre/maplibre-react-native', () => {
  const { createElement, useEffect, useImperativeHandle } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    Camera: () => null,
    Map: ({ ref, ...props }: Record<string, any>) => {
      mockMap.props = props;
      useImperativeHandle(ref, () => ({ getCenter: async () => mockMap.centre }));
      useEffect(() => props.onDidFinishLoadingMap(), []); // eslint-disable-line react-hooks/exhaustive-deps
      return createElement(View, props);
    },
  };
});

const EMAIL = 'owner@example.com';
const SETTINGS: AlertSettings = {
  enabled: false,
  mode: 'live',
  fixed_location: null,
  max_distance_km: null,
  max_range_km: 20,
  live_location_at: null,
  available: true,
};

let root: ReturnType<typeof createRoot> | null = null;

/** The picker over settings in the cache; the server takes a change the way the real one does. */
async function open(settings: Partial<AlertSettings>) {
  const patches: unknown[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const change = await (input as Request).json();
    patches.push(change);
    return new Response(JSON.stringify({ ...SETTINGS, ...settings, ...change }), {
      headers: { 'Content-Type': 'application/json' },
    });
  });
  await saveSession({ token: 'a'.repeat(43), email: EMAIL });
  queryClient.setQueryData(alertSettingsQuery(EMAIL).queryKey, { ...SETTINGS, ...settings });
  const insets = { top: 0, left: 0, right: 0, bottom: 0 };
  const initialMetrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets };
  root = createRoot();
  const picker = createElement(QueryProvider, null, createElement(PlacePicker, { email: EMAIL }));
  await act(async () => root!.render(createElement(SafeAreaProvider, { initialMetrics }, picker)));
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  return patches;
}

const find = (label: string) =>
  root!.container.queryAll((node) => node.props.accessibilityLabel === label)[0];
const press = (label: string) => act(async () => find(label).props.onClick({ nativeEvent: {} }));
const type = (label: string, text: string) => act(async () => find(label).props.onChangeText(text));

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  queryClient.clear();
  setDraftPlace(null);
  jest.restoreAllMocks();
  jest.clearAllMocks();
  await clearSession();
});

test('wraps a longitude past the antimeridian, clamps the latitude and rounds to 5 decimals', () => {
  expect(placeOf([190.25, 95])).toEqual({ lat: 90, lon: -169.75 });
  expect(placeOf([10.123456, 20.75])).toEqual({ lat: 20.75, lon: 10.12346 });
  expect(placeOf([10.25, Number.NaN])).toBeNull();
});

test('puts the centre of a box across the antimeridian on its shorter side, mid-height on the map', () => {
  // West 170, east -150: the box is 40 degrees wide. The map's middle of 10..60 is 39.2623,
  // not the 35 an average of the edges gives.
  const view = boxView([10, 170, 60, -150]);
  expect(view?.center).toEqual([-170, 39.2623]);
  expect(view?.zoom).toBeCloseTo(2.78, 2);
});

test('a place is sent while alerts are on, and kept on the phone while they are off', async () => {
  let patches = await open({ enabled: true });
  await press('Use this place');
  expect(patches).toEqual([{ mode: 'fixed', fixed_location: { lat: 10.25, lon: 20.75 } }]);
  expect(getDraftPlace()).toBeNull();
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
  await act(async () => root?.unmount());

  patches = await open({ enabled: false });
  await press('Use this place');
  expect(patches).toEqual([]);
  expect(getDraftPlace()).toEqual({ lat: 10.25, lon: 20.75 });
  expect(mockRouter.back).toHaveBeenCalledTimes(2);
});

test('typed coordinates are saved the same way, and one out of range shows its error and saves nothing', async () => {
  const patches = await open({ enabled: true });
  await press('Type coordinates');
  await type('Latitude', '95');
  await type('Longitude', '-170,5');
  await press('Use these coordinates');
  const alerts = root!.container.queryAll((node) => node.props.accessibilityRole === 'alert');
  expect(alerts.map((node) => node.children[0])).toEqual(['Enter a latitude between -90 and 90.']);
  expect(patches).toEqual([]);
  expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(
    'Enter a latitude between -90 and 90.',
  );

  await type('Latitude', '-45.123456');
  await press('Use these coordinates');
  expect(patches).toEqual([{ mode: 'fixed', fixed_location: { lat: -45.12346, lon: -170.5 } }]);
});

test('the map says what it is, and the place under the pin is spoken once the pin stops', async () => {
  await open({ enabled: true });
  expect(find('Map for choosing a place').props.accessibilityHint).toMatch(/type the coordinates/);
  const move = (lon: number, lat: number) =>
    act(async () => mockMap.props!.onRegionDidChange({ nativeEvent: { center: [lon, lat] } }));
  await move(30, 40);
  await move(31.5, 41.5);
  await act(() => new Promise((resolve) => setTimeout(resolve, 900)));
  expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(1);
  expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(
    'Place under the pin: 41.500, 31.500',
  );
});

test('the typed coordinates are scrolled above the keyboard once it is up, and again as the panel shrinks', async () => {
  const shown: (() => void)[] = [];
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: () => void) => {
    if (name === 'keyboardDidShow') shown.push(listener);
    return { remove: jest.fn() };
  }) as never);
  const keyboardUp = jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
  jest.spyOn(ScrollView.prototype, 'getInnerViewRef').mockReturnValue({} as never);
  const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
  // The form begins 300 down the panel's content and is 224 tall.
  jest
    .spyOn(View.prototype, 'measureLayout')
    .mockImplementation(((_to: unknown, done: (...args: number[]) => void) =>
      done(0, 300, 358, 224)) as never);
  await open({ enabled: true });
  await press('Type coordinates');
  await act(async () => find('Latitude').props.onFocus({}));
  const panel = root!.container.queryAll((n) => n.props.keyboardShouldPersistTaps === 'handled')[0];
  const resize = (height: number) =>
    act(async () => panel.props.onLayout({ nativeEvent: { layout: { height } } }));

  await resize(210);
  expect(scrollTo).not.toHaveBeenCalled();
  keyboardUp.mockReturnValue(true);
  await act(async () => shown.forEach((listener) => listener()));
  // 210 shows less than the form's 224 tall: its top, the latitude, goes to the panel's top.
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 300, animated: true });
  // At 260 the form fits with 12 to spare: its bottom meets the fold.
  await resize(260);
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 276, animated: true });
});
