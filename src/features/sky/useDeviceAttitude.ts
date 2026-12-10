import * as Location from 'expo-location';
import { DeviceMotion } from 'expo-sensors';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import {
  emptyYawOffset,
  isHeadingPoor,
  pointingFromMotion,
  smoothPointing,
  updateFrameOffset,
  updateYawOffset,
  upEdgeOf,
  yawOffsetOf,
  type HeadingSample,
  type MotionPlatform,
  type MotionRotation,
} from './attitude';
import type { CameraPointing } from './types';

export type DeviceAttitude = {
  sensors: 'starting' | 'ready' | 'missing';
  pointing: CameraPointing | null;
  headingAccuracy: 'good' | 'poor' | 'unknown';
  /** Whether the pointing is tied to true north, not assumed to be: see useDeviceAttitude. */
  trueNorth: boolean;
};

const INITIAL: DeviceAttitude = {
  sensors: 'starting',
  pointing: null,
  headingAccuracy: 'unknown',
  trueNorth: false,
};
const MISSING: DeviceAttitude = { ...INITIAL, sensors: 'missing' };

/**
 * Asks for 50 Hz, inside the 30 to 60 Hz that keeps a label on a moving plane smooth. Android
 * delivers that fast only when the app declares HIGH_SAMPLING_RATE_SENSORS, otherwise the sensors
 * run at the system's normal rate.
 */
const MOTION_INTERVAL_MS = 20;
const DEFAULT_DT_S = MOTION_INTERVAL_MS / 1000;
/** How often the location permission is read again while the view waits for it. */
const PERMISSION_RETRY_MS = 2000;
/** A pointing that moved less than this, in degrees, is not worth a render. */
const MIN_STEP_DEG = 0.05;

type Removable = { remove(): void };
type MotionEvent = { rotation?: Partial<MotionRotation & { timestamp: number }> };
type MotionSample = { rotation: MotionRotation; stamp: number | null };

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

// Android leaves `rotation` out of its first events, so a sample needs all three angles.
function sampleOf(event: MotionEvent): MotionSample | null {
  const { alpha, beta, gamma, timestamp } = event.rotation ?? {};
  if (!finite(alpha) || !finite(beta) || !finite(gamma)) return null;
  return { rotation: { alpha, beta, gamma }, stamp: finite(timestamp) ? timestamp : null };
}

const apart = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const barelyMoved = (a: CameraPointing, b: CameraPointing) =>
  apart(a.azimuth, b.azimuth) < MIN_STEP_DEG &&
  Math.abs(a.elevation - b.elevation) < MIN_STEP_DEG &&
  apart(a.roll, b.roll) < MIN_STEP_DEG;

function release(subscription: Removable | null) {
  try {
    subscription?.remove();
  } catch {
    // Already gone natively.
  }
}

/**
 * Where the back camera points, from the phone's own sensors, smoothed. DeviceMotion gives the
 * attitude, whose yaw is magnetic, and the location heading ties it to true north through two
 * things learnt in this open period: the declination, from a heading with a true heading, and on
 * iOS the offset of the sensor frame, from the magnetic heading while the phone's top edge is not
 * near vertical. `trueNorth` says both are known. Without it the azimuth is only a best effort,
 * so it is still published, magnetic on Android and in the documented frame on iOS, and a reader
 * that needs true north must check the flag: Android has no true heading until it has a position,
 * and iOS has none unless its heading manager gets location updates, which may never happen.
 * Both subscriptions exist only while `active`, and nothing is stored, logged or sent. It never
 * asks for a permission: the heading starts once the foreground location permission is granted,
 * which another part of the app asks for when the view opens, and until then the permission is
 * read again every 2 s while the pointing runs on what was learnt in this open period, or on
 * nothing. The accuracy is 'unknown' until the heading starts. A heading that cannot start or
 * fails leaves the yaw without north, so the sensors then count as missing.
 */
export function useDeviceAttitude(active: boolean): DeviceAttitude {
  const [attitude, setAttitude] = useState<DeviceAttitude>(INITIAL);

  useEffect(() => {
    if (!active) return;
    const platform: MotionPlatform = Platform.OS === 'ios' ? 'ios' : 'android';
    // Starts finish after this open period may have ended: nothing below acts once `stopped`.
    let stopped = false;
    let motion: Removable | null = null;
    let heading: Removable | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // What this open period has seen. It exists only in this closure, so a new start begins empty.
    let latest: MotionRotation | null = null;
    let lastStamp: number | null = null;
    let declination = emptyYawOffset;
    let frame = emptyYawOffset;
    let smoothed: CameraPointing | null = null;
    // The last pointing handed to React; null until the first usable sample.
    let shown: CameraPointing | null = null;

    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(retry);
      release(motion);
      release(heading);
      motion = null;
      heading = null;
      latest = lastStamp = smoothed = shown = null;
      declination = frame = emptyYawOffset;
    };
    const fail = () => {
      if (stopped) return;
      stop();
      setAttitude(MISSING);
    };

    // The frame offset is null until known: Android's yaw is magnetic north for certain, iOS's
    // frame is learnt. What is not known yet counts as 0 in the maths and as not true north.
    const frameOffset = () => (platform === 'ios' ? yawOffsetOf(frame) : 0);
    const yawOffset = () => (frameOffset() ?? 0) + (yawOffsetOf(declination) ?? 0);

    const onMotion = (event: MotionEvent) => {
      const sample = sampleOf(event);
      if (stopped || sample === null) return;
      const { rotation, stamp } = sample;
      const elapsed = stamp !== null && lastStamp !== null ? stamp - lastStamp : 0;
      const dt = elapsed > 0 ? elapsed : DEFAULT_DT_S;
      latest = rotation;
      lastStamp = stamp;
      smoothed = smoothPointing(smoothed, pointingFromMotion(rotation, platform, yawOffset()), dt);
      if (shown !== null && barelyMoved(shown, smoothed)) return;
      const pointing = smoothed;
      shown = pointing;
      setAttitude((current) => ({ ...current, sensors: 'ready', pointing }));
    };

    const onHeading = (sample: HeadingSample) => {
      if (stopped) return;
      declination = updateYawOffset(declination, sample);
      if (platform === 'ios' && latest !== null) {
        frame = updateFrameOffset(frame, sample, upEdgeOf(latest, 'ios'));
      }
      const headingAccuracy = isHeadingPoor(sample.accuracy) ? 'poor' : 'good';
      const trueNorth = yawOffsetOf(declination) !== null && frameOffset() !== null;
      setAttitude((current) =>
        current.headingAccuracy === headingAccuracy && current.trueNorth === trueNorth
          ? current
          : { ...current, headingAccuracy, trueNorth },
      );
    };

    const startHeading = async () => {
      let granted = false;
      try {
        granted = (await Location.getForegroundPermissionsAsync()).granted;
      } catch {
        // A read that fails is tried again, like a permission that is not granted yet.
      }
      if (stopped) return;
      if (!granted) {
        retry = setTimeout(() => void startHeading(), PERMISSION_RETRY_MS);
        return;
      }
      try {
        const subscription = await Location.watchHeadingAsync(onHeading, fail);
        if (stopped) release(subscription);
        else heading = subscription;
      } catch {
        fail();
      }
    };

    void (async () => {
      let available = false;
      try {
        available = await DeviceMotion.isAvailableAsync();
      } catch {
        // A sensor check that throws counts as no sensors.
      }
      if (stopped) return;
      if (!available) return fail();
      try {
        DeviceMotion.setUpdateInterval(MOTION_INTERVAL_MS);
        motion = DeviceMotion.addListener(onMotion);
      } catch {
        return fail();
      }
      // The motion listener does not wait for the heading.
      void startHeading();
    })();

    return () => {
      stop();
      setAttitude(INITIAL);
    };
  }, [active]);

  return active ? attitude : INITIAL;
}
