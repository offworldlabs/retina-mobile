/// <reference types="jest" />
import { Camera } from 'expo-camera';
import * as Location from 'expo-location';
import { DeviceMotion } from 'expo-sensors';
import { act, createElement, Fragment, type ReactElement } from 'react';
import { Dimensions, PanResponder, Platform, Text } from 'react-native';
import { createRoot } from 'test-renderer';

import { CameraBackdrop } from '../CameraBackdrop';
import type { CameraPointing } from '../types';
import { useCameraAccess } from '../useCameraAccess';
import { useDeviceAttitude } from '../useDeviceAttitude';
import { useManualLook } from '../useManualLook';

jest.mock('expo-camera', () => ({
  PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
  Camera: { getCameraPermissionsAsync: jest.fn(), requestCameraPermissionsAsync: jest.fn() },
  CameraView: (props: object) => jest.requireActual('react').createElement('CameraView', props),
}));
jest.mock('expo-sensors', () => ({
  DeviceMotion: {
    isAvailableAsync: jest.fn(),
    setUpdateInterval: jest.fn(),
    addListener: jest.fn(),
  },
}));
jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn(),
  watchHeadingAsync: jest.fn(),
}));

const camera = jest.mocked(Camera);
const permission = (status: 'granted' | 'denied' | 'undetermined', canAskAgain = true) =>
  ({ status, granted: status === 'granted', canAskAgain, expires: 'never' }) as never;

let root: ReturnType<typeof createRoot>;
const show = (element: ReactElement) => act(async () => root.render(element));
const find = (match: (node: { type: string; props: Record<string, any> }) => boolean) =>
  root.container.queryAll(match);

beforeEach(() => {
  jest.resetAllMocks();
  root = createRoot();
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
});

describe('camera access', () => {
  let access: ReturnType<typeof useCameraAccess>;
  const Probe = ({ active }: { active: boolean }) => {
    access = useCameraAccess(active);
    return null;
  };

  test('asks once when the permission is still open, and reports granted when the user allows', async () => {
    camera.getCameraPermissionsAsync.mockResolvedValue(permission('undetermined'));
    camera.requestCameraPermissionsAsync.mockResolvedValue(permission('granted'));
    await show(createElement(Probe, { active: true }));
    expect(access.state).toBe('granted');
    expect(camera.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
    await show(createElement(Probe, { active: false }));
    expect(access.state).toBe('checking');
    // Closing the only user ends the open period, so a reopen reads again and may ask again.
    await show(createElement(Probe, { active: true }));
    expect(camera.requestCameraPermissionsAsync).toHaveBeenCalledTimes(2);
  });

  test('a refusal that can be asked again reports denied, and request asks again', async () => {
    camera.getCameraPermissionsAsync.mockResolvedValue(permission('denied'));
    await show(createElement(Probe, { active: true }));
    expect(access.state).toBe('denied');
    expect(camera.requestCameraPermissionsAsync).not.toHaveBeenCalled();
    camera.requestCameraPermissionsAsync.mockResolvedValue(permission('granted'));
    await act(async () => access.request());
    expect(access.state).toBe('granted');
  });

  test('two users at once ask once between them, and an answer given through one reaches the other', async () => {
    camera.getCameraPermissionsAsync.mockResolvedValue(permission('undetermined'));
    camera.requestCameraPermissionsAsync.mockResolvedValue(permission('denied'));
    const both = createElement(
      Fragment,
      null,
      createElement(CameraBackdrop, { active: true }),
      createElement(Probe, { active: true }),
    );
    await show(both);
    expect(camera.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(access.state).toBe('denied');
    // The backdrop shows the camera only once it reads granted.
    camera.requestCameraPermissionsAsync.mockResolvedValue(permission('granted'));
    await act(async () => access.request());
    expect(access.state).toBe('granted');
    expect(find((n) => n.type === 'CameraView')).toHaveLength(1);
  });

  test('a refusal that cannot be asked again reports blocked', async () => {
    camera.getCameraPermissionsAsync.mockResolvedValue(permission('denied', false));
    await show(createElement(Probe, { active: true }));
    expect(access.state).toBe('blocked');
  });

  test('a permission call that throws reports unavailable', async () => {
    camera.getCameraPermissionsAsync.mockRejectedValue(new Error('no camera'));
    await show(createElement(Probe, { active: true }));
    expect(access.state).toBe('unavailable');
  });
});

describe('camera backdrop', () => {
  const backdrop = (active: boolean) =>
    createElement(CameraBackdrop, { active }, createElement(Text, { testID: 'label' }, 'Mark'));

  test('draws a dark sky with its children while the camera is not allowed', async () => {
    camera.getCameraPermissionsAsync.mockResolvedValue(permission('denied', false));
    await show(backdrop(true));
    expect(find((n) => n.props.testID === 'sky-backdrop')).toHaveLength(1);
    expect(find((n) => n.props.testID === 'label')).toHaveLength(1);
    expect(find((n) => n.type === 'CameraView')).toHaveLength(0);
  });

  test('shows the back camera only while active, and falls back to the sky when it cannot start', async () => {
    camera.getCameraPermissionsAsync.mockResolvedValue(permission('granted'));
    await show(backdrop(true));
    const [view] = find((n) => n.type === 'CameraView');
    expect(view.props.facing).toBe('back');
    expect(find((n) => n.props.testID === 'sky-backdrop')).toHaveLength(0);

    await act(async () => view.props.onMountError({ message: 'no camera' }));
    expect(find((n) => n.type === 'CameraView')).toHaveLength(0);
    expect(find((n) => n.props.testID === 'sky-backdrop')).toHaveLength(1);

    await show(backdrop(false));
    expect(find((n) => n.type === 'CameraView')).toHaveLength(0);
  });
});

describe('manual look', () => {
  let look: ReturnType<typeof useManualLook>;
  const Probe = ({ initial }: { initial?: CameraPointing }) => {
    look = useManualLook(initial);
    return null;
  };
  const gesture = (dx: number, dy: number) => ({ dx, dy }) as never;

  // Drives the drag through the responder's own callbacks, with a screen 800 points high.
  async function drag(dx: number, dy: number) {
    jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ width: 400, height: 800, scale: 1, fontScale: 1 });
    const create = jest.spyOn(PanResponder, 'create');
    await show(createElement(Probe));
    const config = create.mock.calls[0][0];
    await act(async () => {
      config.onPanResponderGrant?.({} as never, gesture(0, 0));
      config.onPanResponderMove?.({} as never, gesture(dx, dy));
    });
    return config;
  }

  test('a drag to the right turns the view to the left, and a tap is left to what lies under it', async () => {
    const config = await drag(100, 0);
    expect(look.pointing).toEqual({ azimuth: 352.5, elevation: 20, roll: 0 });
    expect(config.onStartShouldSetPanResponder?.({} as never, gesture(0, 0))).toBe(false);
    expect(config.onMoveShouldSetPanResponder?.({} as never, gesture(6, 8))).toBe(true);
    expect(config.onMoveShouldSetPanResponder?.({} as never, gesture(3, 4))).toBe(false);
  });

  test('a drag down looks up and stops at straight up', async () => {
    await drag(0, 100);
    expect(look.pointing.elevation).toBe(27.5);
    await drag(0, 2000);
    expect(look.pointing.elevation).toBe(90);
  });

  test('lookAt wraps the azimuth, clamps the elevation and keeps roll at 0', async () => {
    await show(createElement(Probe));
    await act(async () => look.lookAt({ azimuth: -90, elevation: 120 }));
    expect(look.pointing).toEqual({ azimuth: 270, elevation: 90, roll: 0 });
  });
});

describe('device attitude', () => {
  let attitude: ReturnType<typeof useDeviceAttitude>;
  const Probe = ({ active }: { active: boolean }) => {
    attitude = useDeviceAttitude(active);
    return null;
  };
  const motion = jest.mocked(DeviceMotion);
  const place = jest.mocked(Location);
  const removeMotion = jest.fn();
  const removeHeading = jest.fn();
  const INITIAL = {
    sensors: 'starting',
    pointing: null,
    headingAccuracy: 'unknown',
    trueNorth: false,
  };
  const UPRIGHT = { alpha: 0, beta: Math.PI / 2, gamma: 0 };

  const open = (active = true) => show(createElement(Probe, { active }));
  const turn = (rotation: object, timestamp = 1) =>
    act(async () =>
      motion.addListener.mock.calls[0][0]({ rotation: { ...rotation, timestamp } } as never),
    );
  const aim = (trueHeading: number, magHeading: number, accuracy = 3) =>
    act(async () =>
      place.watchHeadingAsync.mock.calls[0][0]({ trueHeading, magHeading, accuracy }),
    );

  // A phone with motion sensors and the location permission granted, unless a test says otherwise.
  beforeEach(() => {
    motion.isAvailableAsync.mockResolvedValue(true);
    motion.addListener.mockReturnValue({ remove: removeMotion } as never);
    place.getForegroundPermissionsAsync.mockResolvedValue({ granted: true } as never);
    place.watchHeadingAsync.mockResolvedValue({ remove: removeHeading });
  });
  afterEach(() => jest.useRealTimers());

  test('subscribes to the motion and the heading only while open, and gives both back when closed', async () => {
    await open(false);
    expect(motion.isAvailableAsync).not.toHaveBeenCalled();
    expect(place.getForegroundPermissionsAsync).not.toHaveBeenCalled();
    await open();
    expect(motion.setUpdateInterval).toHaveBeenCalledWith(20);
    expect(motion.addListener).toHaveBeenCalledTimes(1);
    expect(place.watchHeadingAsync).toHaveBeenCalledTimes(1);
    await turn(UPRIGHT);
    await aim(100, 90);
    expect(attitude.sensors).toBe('ready');
    await open(false);
    expect(removeMotion).toHaveBeenCalledTimes(1);
    expect(removeHeading).toHaveBeenCalledTimes(1);
    expect(attitude).toEqual(INITIAL);
  });

  test('reports missing sensors and subscribes to nothing when the motion sensors are not there', async () => {
    motion.isAvailableAsync.mockResolvedValue(false);
    await open();
    expect(attitude.sensors).toBe('missing');
    motion.isAvailableAsync.mockRejectedValue(new Error('no sensors'));
    await open(false);
    await open();
    expect(attitude.sensors).toBe('missing');
    expect(motion.addListener).not.toHaveBeenCalled();
    expect(place.getForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  test('is starting until a complete motion sample, and follows the heading accuracy', async () => {
    await open();
    expect(attitude).toEqual(INITIAL);
    await turn({ alpha: 0 });
    expect(attitude.sensors).toBe('starting');
    await turn(UPRIGHT);
    expect(attitude.sensors).toBe('ready');
    expect(attitude.headingAccuracy).toBe('unknown');
    await aim(100, 90, 1);
    expect(attitude.headingAccuracy).toBe('poor');
    await aim(100, 90, 3);
    expect(attitude.headingAccuracy).toBe('good');
  });

  test('turns the sensors north into true north by the declination once it is known, and keeps it through a poor heading', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const EAST = { alpha: -Math.PI / 2, beta: Math.PI / 2, gamma: 0 };
    await open();
    // Android gives no true heading before it has a position: the azimuth stays magnetic.
    await aim(-1, 90);
    await turn(EAST, 1);
    expect(attitude.pointing?.azimuth).toBeCloseTo(90);
    expect(attitude.headingAccuracy).toBe('good');
    expect(attitude.trueNorth).toBe(false);
    await aim(98, 90);
    for (const timestamp of [2, 3, 4]) await turn(EAST, timestamp);
    expect(attitude.pointing?.azimuth).toBeCloseTo(98, 1);
    expect(attitude.pointing?.elevation).toBeCloseTo(0);
    expect(attitude.pointing?.roll).toBeCloseTo(0);
    expect(attitude.trueNorth).toBe(true);
    await aim(150, 90, 1);
    await turn(EAST, 5);
    expect(attitude.pointing?.azimuth).toBeCloseTo(98, 1);
    expect(attitude.headingAccuracy).toBe('poor');
    expect(attitude.trueNorth).toBe(true);
  });

  test('starts the heading only once the location permission is granted, reading it every 2 s', async () => {
    jest.useFakeTimers();
    place.getForegroundPermissionsAsync
      .mockResolvedValueOnce({ granted: false } as never)
      .mockResolvedValue({ granted: true } as never);
    await open();
    expect(attitude.sensors).toBe('starting');
    await act(() => jest.advanceTimersByTimeAsync(1999));
    expect(place.watchHeadingAsync).not.toHaveBeenCalled();
    await act(() => jest.advanceTimersByTimeAsync(1));
    expect(place.watchHeadingAsync).toHaveBeenCalledTimes(1);
    // Closing while the permission is still refused ends the reads.
    place.getForegroundPermissionsAsync.mockClear();
    place.getForegroundPermissionsAsync.mockResolvedValue({ granted: false } as never);
    await open(false);
    await open();
    await open(false);
    await act(() => jest.advanceTimersByTimeAsync(2000));
    expect(place.getForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  test('removes a heading that finishes starting after the view closed', async () => {
    let finish: (subscription: { remove: () => void }) => void = () => undefined;
    place.watchHeadingAsync.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await open();
    await open(false);
    await act(async () => finish({ remove: removeHeading }));
    expect(removeHeading).toHaveBeenCalledTimes(1);
  });

  test('reports missing sensors, with the motion released, when the heading cannot start or fails later', async () => {
    place.watchHeadingAsync.mockRejectedValueOnce(new Error('no compass'));
    await open();
    expect(attitude).toMatchObject({ sensors: 'missing', pointing: null });
    expect(removeMotion).toHaveBeenCalledTimes(1);
    await open(false);
    jest.clearAllMocks();
    await open();
    await turn(UPRIGHT);
    expect(attitude.sensors).toBe('ready');
    await act(async () => place.watchHeadingAsync.mock.calls[0][1]?.('compass lost'));
    expect(attitude).toMatchObject({ sensors: 'missing', pointing: null });
    expect(removeMotion).toHaveBeenCalledTimes(1);
  });

  test('on iOS learns the yaw frame from a heading taken with the phone flat, then reads true north', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const FLAT = { alpha: 0, beta: 0, gamma: 0 };
    // Upright, the top edge is too steep to learn the frame from: a true heading alone is not enough.
    await open();
    await turn(UPRIGHT, 1);
    await aim(10, 0);
    expect(attitude.trueNorth).toBe(false);
    await open(false);
    jest.clearAllMocks();
    // Flat, a heading without a true heading still teaches the frame, but not the declination.
    await open();
    await turn(FLAT, 1);
    await aim(-1, 30);
    // Each upright sample covers 0.5 s at most, so a few of them settle the smoothing.
    for (const timestamp of [2, 3, 4, 5]) await turn(UPRIGHT, timestamp);
    expect(attitude.pointing?.azimuth).toBeCloseTo(30, 1);
    expect(attitude.trueNorth).toBe(false);
    await aim(40, 30);
    for (const timestamp of [6, 7, 8, 9]) await turn(UPRIGHT, timestamp);
    expect(attitude.pointing?.azimuth).toBeCloseTo(40, 1);
    expect(attitude.trueNorth).toBe(true);
  });
});
