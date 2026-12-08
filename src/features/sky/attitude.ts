import type { CameraPointing } from './types';

/** The `rotation` of an expo-sensors DeviceMotion event, in radians. */
export type MotionRotation = { alpha: number; beta: number; gamma: number };
export type MotionPlatform = 'ios' | 'android';
/** The object expo-location passes to the `watchHeadingAsync` callback. */
export type HeadingSample = { trueHeading: number; magHeading: number; accuracy: number };
/**
 * The last valid offsets in degrees, newest last, at most eight: declinations when fed by
 * updateYawOffset, frame offsets when fed by updateFrameOffset. A state takes one kind only.
 */
export type YawOffsetState = { declinations: number[] };
/**
 * The screen's up edge as pointingFromMotion reads it, before any yaw offset: its bearing in
 * degrees from north [0, 360), and `level`, how horizontal it is, from 0 upright to 1 flat.
 */
export type UpEdge = { bearing: number; level: number };

export const emptyYawOffset: YawOffsetState = { declinations: [] };
export const SMOOTHING_TIME_CONSTANT_S = 0.12;
// The up edge within 60 degrees of horizontal: steeper than that and its bearing is too sensitive.
export const MIN_UP_EDGE_LEVEL = 0.5;

const DEG = 180 / Math.PI;
const MAX_DECLINATIONS = 8;
const MIN_DT_S = 0.001;
const MAX_DT_S = 0.5;
// cos of about 0.8 degrees: closer to straight up or down than this the horizon has no direction.
const ZENITH_LIMIT = 0.9999;

type Vec3 = [number, number, number];

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

const wrap360 = (degrees: number) => ((degrees % 360) + 360) % 360;
/** Wraps to (-180, 180]. */
const wrap180 = (degrees: number) => {
  const wrapped = wrap360(degrees);
  return wrapped > 180 ? wrapped - 360 : wrapped;
};

// Columns of the device-to-world matrix in east-north-up: the screen's up edge is the second, the
// back camera looks along minus the third.
function axesOf(rotation: MotionRotation, platform: MotionPlatform): { up: Vec3; forward: Vec3 } {
  const alpha = rotation.alpha + (platform === 'ios' ? Math.PI / 2 : 0);
  const [sa, ca] = [Math.sin(alpha), Math.cos(alpha)];
  const [sb, cb] = [Math.sin(rotation.beta), Math.cos(rotation.beta)];
  const [sg, cg] = [Math.sin(rotation.gamma), Math.cos(rotation.gamma)];
  return {
    up: [-sa * cb, ca * cb, sb],
    forward: [-(ca * sg + sa * sb * cg), ca * sb * cg - sa * sg, -cb * cg],
  };
}

/**
 * Where the back camera points, from the DeviceMotion rotation of a phone held in portrait.
 * `yawOffset` is what turns the yaw of the sensors into true north, in degrees: the declination
 * (east positive) learnt by updateYawOffset and, on iOS, the frame offset learnt by
 * updateFrameOffset added to it.
 *
 * The device-to-world rotation is Rz(alpha) Rx(beta) Ry(gamma). On Android the world is
 * east-north-up and (alpha, beta, gamma) = (-azimuth, -pitch, roll) of
 * SensorManager.getOrientation, with the yaw taken from the magnetic field. On iOS the reference
 * frame is taken to be north-west-up, a quarter turn from that, and CMAttitude's yaw, pitch and roll
 * to follow the same order. That yaw frame is not certain: Apple's xMagneticNorthZVertical page
 * puts yaw 0 at the X axis toward magnetic north, which is the quarter turn added here, but a
 * developer forum thread (developer.apple.com/forums/thread/773168) reports yaw 0 with the top
 * edge toward north. A wrong guess would turn every iOS azimuth by 90 degrees, so the iOS frame
 * offset is learnt against the magnetic heading of the location, which absorbs that error. The
 * angles are rebuilt into the whole matrix because the sensors fold beta into [-90, 90] degrees and
 * flip alpha and gamma by 180 degrees once the phone tips back past vertical, so they are not the
 * azimuth or the elevation themselves.
 */
export function pointingFromMotion(
  rotation: MotionRotation,
  platform: MotionPlatform,
  yawOffset: number,
): CameraPointing {
  const { up, forward } = axesOf(rotation, platform);

  let azimuth: number;
  let roll = 0;
  if (Math.abs(forward[2]) >= ZENITH_LIMIT) {
    // Looking up, the top edge tips back toward the user, so the camera faces away from it.
    azimuth = Math.atan2(up[0], up[1]) + (forward[2] > 0 ? Math.PI : 0);
  } else {
    azimuth = Math.atan2(forward[0], forward[1]);
    // The up edge of a phone with no roll is world up with its view-axis part removed. Its length
    // does not matter to atan2, so it is not normalised.
    const level: Vec3 = [-forward[0] * forward[2], -forward[1] * forward[2], 1 - forward[2] ** 2];
    roll = Math.atan2(dot(forward, cross(level, up)), dot(level, up));
  }

  return {
    azimuth: wrap360(azimuth * DEG + yawOffset),
    elevation: Math.asin(Math.min(1, Math.max(-1, forward[2]))) * DEG,
    roll: wrap180(roll * DEG),
  };
}

/** expo-location's heading accuracy is a level from 3 (high) to 0 (none); 1 and 0 are poor. */
export function isHeadingPoor(accuracy: number): boolean {
  return Number.isNaN(accuracy) || accuracy <= 1;
}

/** A heading sample to learn from at all: not poor, with a magnetic heading that is a number. */
const isGoodHeading = ({ magHeading, accuracy }: HeadingSample) =>
  !isHeadingPoor(accuracy) && Number.isFinite(magHeading);

/**
 * Android reports -1 as the true heading while it has no place or permission, and iOS while its
 * heading manager gets no location updates. A real true heading can be any other negative number
 * on Android, so only -1 is bad.
 */
const hasTrueHeading = ({ trueHeading }: HeadingSample) =>
  trueHeading !== -1 && Number.isFinite(trueHeading);

const append = (state: YawOffsetState, offset: number): YawOffsetState => ({
  declinations: [...state.declinations, offset].slice(-MAX_DECLINATIONS),
});

/**
 * Keeps the declination (true minus magnetic heading, which does not depend on how the phone is
 * held) of a good heading sample. Returns `state` itself when the sample is ignored.
 */
export function updateYawOffset(state: YawOffsetState, sample: HeadingSample): YawOffsetState {
  if (!isGoodHeading(sample) || !hasTrueHeading(sample)) {
    return state;
  }
  return append(state, wrap180(sample.trueHeading - sample.magHeading));
}

/**
 * The up edge of the phone as pointingFromMotion reads it. A location heading is the bearing of
 * the top of the phone, so while that edge is not near vertical it is a second reading of the same
 * direction, magnetic instead of sensor-frame.
 */
export function upEdgeOf(rotation: MotionRotation, platform: MotionPlatform): UpEdge {
  const { up } = axesOf(rotation, platform);
  return { bearing: wrap360(Math.atan2(up[0], up[1]) * DEG), level: Math.hypot(up[0], up[1]) };
}

/**
 * Keeps the offset of the iOS yaw frame: the magnetic heading minus where the motion maths puts
 * the up edge. The yaw frame of iOS is not certain from Apple's docs, and a heading taken while the
 * phone is flat-ish fixes it, so what is learnt is any quarter turn of the assumed frame. It needs
 * no true heading, which iOS may never give. Also ignores the sample while the up edge is too steep
 * to have a bearing. Returns `state` itself when the sample is ignored.
 */
export function updateFrameOffset(
  state: YawOffsetState,
  sample: HeadingSample,
  upEdge: UpEdge,
): YawOffsetState {
  if (!isGoodHeading(sample) || upEdge.level < MIN_UP_EDGE_LEVEL) {
    return state;
  }
  return append(state, wrap180(sample.magHeading - upEdge.bearing));
}

/** The circular mean of the kept offsets in degrees, or null before the first good sample. */
export function yawOffsetOf(state: YawOffsetState): number | null {
  if (state.declinations.length === 0) {
    return null;
  }
  let sin = 0;
  let cos = 0;
  for (const offset of state.declinations) {
    sin += Math.sin(offset / DEG);
    cos += Math.cos(offset / DEG);
  }
  return wrap180(Math.atan2(sin, cos) * DEG);
}

/** Low-pass filter that takes the short way around the circle for azimuth and roll. */
export function smoothPointing(
  previous: CameraPointing | null,
  next: CameraPointing,
  dtSeconds: number,
): CameraPointing {
  if (previous === null) {
    return next;
  }
  const dt = Math.min(Math.max(dtSeconds, MIN_DT_S), MAX_DT_S);
  const k = 1 - Math.exp(-dt / SMOOTHING_TIME_CONSTANT_S);
  return {
    azimuth: wrap360(previous.azimuth + k * wrap180(next.azimuth - previous.azimuth)),
    elevation: previous.elevation + k * (next.elevation - previous.elevation),
    roll: wrap180(previous.roll + k * wrap180(next.roll - previous.roll)),
  };
}
