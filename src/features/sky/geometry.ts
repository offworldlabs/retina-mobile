import type { CameraPointing, Observer, ScreenPoint, SkyDirection, Viewport } from './types';

// expo-camera does not report the lens field of view, so this is an assumption: about what a
// phone's main camera covers along the long edge of the screen.
export const ASSUMED_LENS_FOV = 65;

// The ellipsoid and the east-north-up rotation of the server's aircraft route
// (backend/services/sky_geometry.py in retina-server), so a plane lands where the server says.
const WGS84_A = 6378137;
const WGS84_E2 = (2 - 1 / 298.257223563) / 298.257223563;
const RADIANS = Math.PI / 180;
const DEGREES = 180 / Math.PI;
// How close to a screen edge a computed crossing may fall and still count as on it.
const EDGE_EPS = 1e-9;

type Vec = [number, number, number];

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** The east-north-up unit vector of a direction. */
const unitOf = (az: number, el: number): Vec => [
  Math.cos(el * RADIANS) * Math.sin(az * RADIANS),
  Math.cos(el * RADIANS) * Math.cos(az * RADIANS),
  Math.sin(el * RADIANS),
];

function ecef(lat: number, lon: number, heightM: number): Vec {
  const sinLat = Math.sin(lat * RADIANS);
  const primeVertical = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  const radial = (primeVertical + heightM) * Math.cos(lat * RADIANS);
  return [
    radial * Math.cos(lon * RADIANS),
    radial * Math.sin(lon * RADIANS),
    (primeVertical * (1 - WGS84_E2) + heightM) * sinLat,
  ];
}

/** Where a target is seen from the observer, at height 0: look angles and the slant distance. */
export function lookAt(
  observer: Observer,
  target: { lat: number; lon: number; altitudeM: number },
): SkyDirection & { rangeM: number } {
  const from = ecef(observer.lat, observer.lon, 0);
  const to = ecef(target.lat, target.lon, target.altitudeM);
  const d: Vec = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const lat = observer.lat * RADIANS;
  const lon = observer.lon * RADIANS;
  const east = dot(d, [-Math.sin(lon), Math.cos(lon), 0]);
  const north = dot(d, [
    -Math.sin(lat) * Math.cos(lon),
    -Math.sin(lat) * Math.sin(lon),
    Math.cos(lat),
  ]);
  const up = dot(d, [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]);
  const raw = Math.atan2(east, north) * DEGREES;
  const wrapped = raw < 0 ? raw + 360 : raw;
  return {
    // A tiny negative angle plus 360 rounds to exactly 360, which is outside [0, 360).
    azimuth: wrapped >= 360 ? 0 : wrapped,
    elevation: Math.atan2(up, Math.hypot(east, north)) * DEGREES,
    rangeM: Math.hypot(east, north, up),
  };
}

/**
 * Where `distanceM` metres from `from` along `bearingDeg` (clockwise from true north) ends up, on
 * the great circle through them on a sphere of the ellipsoid's equatorial radius. Plenty for the
 * few kilometres a plane covers between two position reports.
 */
export function destination(
  from: { lat: number; lon: number },
  bearingDeg: number,
  distanceM: number,
): { lat: number; lon: number } {
  const angle = distanceM / WGS84_A;
  const lat = from.lat * RADIANS;
  const bearing = bearingDeg * RADIANS;
  const sinToLat =
    Math.sin(lat) * Math.cos(angle) + Math.cos(lat) * Math.sin(angle) * Math.cos(bearing);
  const toLat = Math.asin(Math.min(1, Math.max(-1, sinToLat)));
  const toLon =
    from.lon * RADIANS +
    Math.atan2(
      Math.sin(bearing) * Math.sin(angle) * Math.cos(lat),
      Math.cos(angle) - Math.sin(lat) * Math.sin(toLat),
    );
  return { lat: toLat * DEGREES, lon: toLon * DEGREES };
}

/**
 * The portrait screen's view: the lens field of view runs along the long edge, and one focal
 * length serves both axes.
 */
export function viewportOf(
  width: number,
  height: number,
  lensVerticalFov: number = ASSUMED_LENS_FOV,
): Viewport {
  const tanHalfV = Math.tan((lensVerticalFov * RADIANS) / 2);
  return {
    width,
    height,
    hFov: 2 * Math.atan((tanHalfV * width) / height) * DEGREES,
    vFov: lensVerticalFov,
  };
}

/**
 * A direction in the camera's frame, as unit-vector components: `right` and `up` along the screen
 * axes, `depth` along the view axis (negative behind the camera). Roll turns the screen's up edge
 * clockwise as the user looks along the view axis, towards the right.
 */
export function cameraFrameOf(
  direction: SkyDirection,
  pointing: CameraPointing,
): { right: number; up: number; depth: number } {
  const az = pointing.azimuth * RADIANS;
  const el = pointing.elevation * RADIANS;
  const roll = pointing.roll * RADIANS;
  const right0: Vec = [Math.cos(az), -Math.sin(az), 0];
  const up0: Vec = [-Math.sin(el) * Math.sin(az), -Math.sin(el) * Math.cos(az), Math.cos(el)];
  const [c, s] = [Math.cos(roll), Math.sin(roll)];
  const v = unitOf(direction.azimuth, direction.elevation);
  return {
    right: c * dot(v, right0) - s * dot(v, up0),
    up: c * dot(v, up0) + s * dot(v, right0),
    depth: dot(v, unitOf(pointing.azimuth, pointing.elevation)),
  };
}

/** Where a direction falls on screen; behind the camera it is (0, 0) and not in view. */
export function project(
  direction: SkyDirection,
  pointing: CameraPointing,
  view: Viewport,
): ScreenPoint {
  const { right, up, depth } = cameraFrameOf(direction, pointing);
  if (depth <= 0) return { x: 0, y: 0, inView: false };
  const x =
    view.width / 2 + (right / depth / Math.tan((view.hFov * RADIANS) / 2)) * (view.width / 2);
  const y =
    view.height / 2 - (up / depth / Math.tan((view.vFov * RADIANS) / 2)) * (view.height / 2);
  return { x, y, inView: x >= 0 && x <= view.width && y >= 0 && y <= view.height };
}

/**
 * The line where elevation 0 crosses the screen, clipped to it, the smaller x first. Null when the
 * camera looks too steeply up or down for the horizon to be on screen.
 */
export function horizonLine(
  pointing: CameraPointing,
  view: Viewport,
): { from: { x: number; y: number }; to: { x: number; y: number } } | null {
  const el = pointing.elevation * RADIANS;
  const roll = pointing.roll * RADIANS;
  // World up in camera coordinates; the horizon is where a pixel's ray is perpendicular to it.
  const upX = -Math.sin(roll) * Math.cos(el);
  const upY = Math.cos(roll) * Math.cos(el);
  if (Math.hypot(upX, upY) < EDGE_EPS) return null;
  const { width, height } = view;
  // upX * X + upY * Y + sin(el) = 0, with X and Y the tangents of the ray's angles, as a screen
  // line a*x + b*y + c = 0.
  const a = (upX * 2 * Math.tan((view.hFov * RADIANS) / 2)) / width;
  const b = (-upY * 2 * Math.tan((view.vFov * RADIANS) / 2)) / height;
  const c = Math.sin(el) - (a * width) / 2 - (b * height) / 2;
  const ends: { x: number; y: number }[] = [];
  // A division by zero gives NaN or infinity, which no edge test below accepts.
  for (const [x, y] of [
    [0, -c / b],
    [width, -(a * width + c) / b],
    [-c / a, 0],
    [-(b * height + c) / a, height],
  ]) {
    const onScreen =
      x >= -EDGE_EPS && x <= width + EDGE_EPS && y >= -EDGE_EPS && y <= height + EDGE_EPS;
    const point = { x: Math.min(width, Math.max(0, x)), y: Math.min(height, Math.max(0, y)) };
    // A line through a corner meets two edges at the same point.
    if (onScreen && !ends.some((e) => Math.hypot(e.x - point.x, e.y - point.y) < 1e-6))
      ends.push(point);
  }
  if (ends.length < 2) return null;
  const [from, to] = ends.sort((p, q) => (Math.abs(p.x - q.x) < EDGE_EPS ? p.y - q.y : p.x - q.x));
  return { from, to };
}

const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

/** The compass directions at the horizon that are on screen, north first, clockwise. */
export function cardinalMarks(
  pointing: CameraPointing,
  view: Viewport,
): { label: (typeof CARDINALS)[number]; point: ScreenPoint }[] {
  return CARDINALS.map((label, i) => ({
    label,
    point: project({ azimuth: i * 45, elevation: 0 }, pointing, view),
  })).filter((mark) => mark.point.inView);
}

export type ArrowHint = {
  angle: number;
  turn: 'left' | 'right' | 'none';
  tilt: 'up' | 'down' | 'none';
  degrees: number;
  text: string;
};

// A target within this many degrees of the view, in azimuth and in elevation, needs no turn.
const NEAR_VIEW = 15;
// Below this the target is on the view axis and has no direction on screen.
const AXIS_EPS = 1e-9;

/**
 * Which way and how far to turn the phone to bring a target into view: the turn and tilt with a
 * short text, the angle between the view axis and the target, and the arrow's direction on screen
 * in degrees clockwise from the screen's up edge.
 */
export function arrowHint(target: SkyDirection, pointing: CameraPointing): ArrowHint {
  // The shortest way round, in (-180, 180]; a target exactly behind counts as to the right.
  const wrapped = (((target.azimuth - pointing.azimuth) % 360) + 360) % 360;
  const delta = wrapped > 180 ? wrapped - 360 : wrapped;
  const lift = target.elevation - pointing.elevation;
  const turn = delta > NEAR_VIEW ? 'right' : delta < -NEAR_VIEW ? 'left' : 'none';
  const tilt = lift > NEAR_VIEW ? 'up' : lift < -NEAR_VIEW ? 'down' : 'none';
  const { right, up, depth } = cameraFrameOf(target, pointing);
  const onScreen = Math.hypot(right, up);
  const raw =
    onScreen < AXIS_EPS ? { right: 90, left: 270, none: 0 }[turn] : Math.atan2(right, up) * DEGREES;
  const angle = raw < 0 ? raw + 360 : raw;
  const turnText = turn === 'none' ? '' : `Turn ${turn}`;
  const tiltText = tilt === 'none' ? '' : turn === 'none' ? `Look ${tilt}` : ` and ${tilt}`;
  return {
    // A tiny negative angle plus 360 rounds to exactly 360, which is outside [0, 360).
    angle: angle >= 360 ? 0 : angle,
    turn,
    tilt,
    degrees: Math.atan2(onScreen, depth) * DEGREES,
    text: turnText + tiltText || 'Nearly in view',
  };
}
