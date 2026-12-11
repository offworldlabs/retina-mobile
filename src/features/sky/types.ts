import type { BodyMark } from './bodies';

/** Where something is in the sky: azimuth in degrees clockwise from true north [0, 360), elevation in degrees above the horizon [-90, 90]. */
export type SkyDirection = { azimuth: number; elevation: number };

/** Where the back camera points. `roll` is the clockwise turn of the screen's up edge around the view axis in degrees, (-180, 180]; 0 is a phone held upright. */
export type CameraPointing = SkyDirection & { roll: number };

/** The phone's place. Its height is taken as 0 m, as the server does for its aircraft answer. */
export type Observer = { lat: number; lon: number };

/** The camera view on screen, in points. `hFov` and `vFov` are the fields of view across and along the screen, in degrees. */
export type Viewport = { width: number; height: number; hFov: number; vFov: number };

/** A point on screen in points, origin top left, y down. `inView` is false when the direction is behind the camera or off the screen. */
export type ScreenPoint = { x: number; y: number; inView: boolean };

/** One point of a predicted path as the server sends it: epoch seconds, degrees, metres above sea level. */
export type PathPoint = { t: number; lat: number; lon: number; alt_m: number };

/** What carries a plane on from where it was reported: that position, its speed and heading, and when it was. */
export type PlaneMotion = {
  lat: number;
  lon: number;
  /** Metres per second over the ground. */
  speedMs: number;
  /** Degrees clockwise from true north. */
  trackDeg: number;
  /** Metres per second upwards; null when unknown, which holds the height. */
  verticalRateMs: number | null;
  /** Epoch milliseconds the position was captured at, not when the answer reached the phone. */
  positionAtMs: number;
};

/**
 * An aircraft to label, as the sky route reports it. `motion` is null when the plane cannot be
 * carried on (no speed, heading or position), so it stays where the server put it.
 */
export type PlaneMark = {
  kind: 'plane';
  id: string;
  callsign: string | null;
  altitudeM: number | null;
  rangeM: number;
  motion: PlaneMotion | null;
} & SkyDirection;

/** The alerted object to label: where it is now, how far, when it is closest, and its path ahead. */
export type ObjectMark = {
  kind: 'object';
  id: string;
  rangeM: number;
  secondsToClosest: number | null;
  path: SkyDirection[];
} & SkyDirection;

export type SkyMark = PlaneMark | ObjectMark | BodyMark;

/**
 * The `default` of a switch over every kind of mark: a kind added later fails to compile there
 * instead of taking another kind's path.
 */
export function unknownMark(mark: never): never {
  throw new Error(`Unknown sky mark kind: ${String((mark as { kind?: unknown }).kind)}`);
}
