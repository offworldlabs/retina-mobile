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

/** An aircraft to label, as the sky route reports it. */
export type PlaneMark = {
  kind: 'plane';
  id: string;
  callsign: string | null;
  altitudeM: number | null;
  rangeM: number;
} & SkyDirection;

/** The alerted object to label: where it is now, how far, when it is closest, and its path ahead. */
export type ObjectMark = {
  kind: 'object';
  id: string;
  rangeM: number;
  secondsToClosest: number | null;
  path: SkyDirection[];
} & SkyDirection;

export type SkyMark = PlaneMark | ObjectMark;
