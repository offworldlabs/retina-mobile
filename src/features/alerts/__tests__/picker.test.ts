/// <reference types="jest" />
import { act, Children, createElement, type ReactElement, type ReactNode } from 'react';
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

type Part = { top: number; height: number; box: number };

/**
 * The picker with the coordinate fields open over a panel laid out from frames read on an iPhone
 * 17e: the panel's top and height in the window, its scroll offset, and each part of the form in
 * its content, from a field's label down to the button, with the field's box `box` under the
 * part's top. Measuring reads these and scrollTo moves the offset.
 */
async function typing(
  parts: Record<string, Part>,
  panel: { top: number; height: number; offset: number },
) {
  const keyboard: Record<string, ((event: unknown) => void)[]> = {};
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: () => void) => {
    (keyboard[name] ??= []).push(listener);
    return { remove: jest.fn() };
  }) as never);
  jest.spyOn(ScrollView.prototype, 'getInnerViewRef').mockReturnValue({} as never);
  const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation((to) => {
    panel.offset = (to as { y: number }).y;
  });
  // A part is known by the label of the field it starts with. The views share one mock of each
  // measure, the panel's included.
  type Measured = (x: number, y: number, width: number, height: number) => void;
  const partOf = (view: { props: { children: ReactNode } }) =>
    parts[
      (Children.toArray(view.props.children)[0] as ReactElement<{ label: string }>).props.label
    ];
  jest.spyOn(View.prototype, 'measureLayout').mockImplementation(function (
    this: never,
    _to: unknown,
    done: Measured,
  ) {
    done(0, partOf(this).top, 358, partOf(this).height);
  } as never);
  jest.spyOn(View.prototype, 'measureInWindow').mockImplementation(function (
    this: never,
    done: Measured,
  ) {
    const at = (y: number, height: number) => done(0, y, 390, height);
    if ((this as object) instanceof ScrollView) at(panel.top, panel.height);
    else at(panel.top + partOf(this).top - panel.offset, partOf(this).height);
  } as never);
  await open({ enabled: true });
  await press('Type coordinates');
  for (const [label, { box }] of Object.entries(parts)) {
    await act(async () => find(label).props.onLayout?.({ nativeEvent: { layout: { y: box } } }));
  }
  const panelNode = root!.container.queryAll(
    (n) => n.props.keyboardShouldPersistTaps === 'handled',
  )[0];
  return {
    scrollTo,
    focus: (label: string) => act(async () => find(label).props.onFocus({})),
    keyboard: (name: string, screenY: number) =>
      act(async () =>
        keyboard[name]?.forEach((listener) => listener({ endCoordinates: { screenY } })),
      ),
    drag: () => act(async () => panelNode.props.onScrollBeginDrag({})),
    resize: (height: number) => {
      panel.height = height;
      return act(async () => panelNode.props.onLayout({ nativeEvent: { layout: { height } } }));
    },
  };
}

test('the field with focus and the button under it come above the keyboard, the field first when both do not fit', async () => {
  // Largest text: the panel runs from 240 to the keyboard at 543; each box is 88 tall, 80 under
  // its label, and the button, 152 tall, ends 249 under the Longitude box's top.
  const { scrollTo, focus, keyboard } = await typing(
    { Latitude: { top: 400, height: 505, box: 80 }, Longitude: { top: 576, height: 329, box: 80 } },
    { top: 240, height: 303, offset: 0 },
  );
  await focus('Latitude');
  expect(scrollTo).not.toHaveBeenCalled();
  await keyboard('keyboardDidShow', 543);
  // The Latitude box and the button take 441 with the gap, more than the 303: the box goes to the
  // panel's top, 240 to 328.
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 480, animated: true });
  // Focus moves with the keyboard up. The Longitude box and the button fit: the box at 278 to
  // 366, the button 375 to 527, 16 above the keyboard.
  await focus('Longitude');
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 618, animated: true });
  // Back to the Latitude box, now above the panel's top: it comes down to it.
  await focus('Latitude');
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 480, animated: true });
  expect(scrollTo).toHaveBeenCalledTimes(3);
});

test('the button follows the keyboard as its predictions bar shows, but a field dragged away stays away', async () => {
  // Default text: Longitude box 431 to 477, the button 486 to 532; the panel ends at 567, where the
  // keyboard first is.
  const panel = { top: 240, height: 327, offset: 521 };
  const { scrollTo, focus, keyboard, drag, resize } = await typing(
    { Latitude: { top: 600, height: 213, box: 29 }, Longitude: { top: 683, height: 130, box: 29 } },
    panel,
  );
  await focus('Longitude');
  await keyboard('keyboardDidShow', 567);
  expect(scrollTo).not.toHaveBeenCalled();
  // The predictions bar takes the keyboard's top to 543, above the panel's end: the button goes 5 up.
  await keyboard('keyboardDidChangeFrame', 543);
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 526, animated: true });
  // The user drags the field down under the keyboard, to 652; neither the panel nor the keyboard
  // changing size brings it back.
  await drag();
  panel.offset = 300;
  await resize(303);
  await keyboard('keyboardDidChangeFrame', 567);
  await keyboard('keyboardDidShow', 543);
  expect(scrollTo).toHaveBeenCalledTimes(1);
});
