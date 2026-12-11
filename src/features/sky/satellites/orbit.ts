import {
  ecfToEci,
  ecfToLookAngles,
  eciToEcf,
  eciToGeodetic,
  geodeticToEcf,
  gstime,
  jday,
  propagate,
  SatRecError,
  shadowFraction,
  sunPos,
  type EciVec3,
  type GeodeticLocation,
  type SatRec,
} from 'satellite.js';

import type { Observer, SkyDirection } from '../types';

/**
 * Where a satellite is for the observer at a moment. Direction in the sky view's convention,
 * `rangeKm` the straight-line distance, `phaseAngleDeg` the Sun-satellite-observer angle [0, 180],
 * and the point below it on the WGS84 ellipsoid (`subLon` in (-180, 180]) with its height there.
 */
export interface SatelliteLook extends SkyDirection {
  rangeKm: number;
  /** Whether at least half of the Sun's disc is seen from the satellite. */
  sunlit: boolean;
  phaseAngleDeg: number;
  subLat: number;
  subLon: number;
  heightKm: number;
}

/** The observer's Sun altitude, in degrees, below which a sunlit satellite above the horizon is visible. */
export const VISIBLE_SUN_LIMIT_DEG = -6;

const RADIANS = Math.PI / 180;
const DEGREES = 180 / Math.PI;
const KM_PER_AU = 149597870.7;

type Vec = EciVec3<number>;

/** The satellite's TEME position in km at a moment, or null when SGP4 fails there. */
function positionAt(satrec: SatRec, at: Date): Vec | null {
  const state = propagate(satrec, at);
  if (!state || satrec.error !== SatRecError.None) return null;
  const p = state.position;
  return p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z) ? p : null;
}

/** The observer as satellite.js takes it: geodetic radians, height 0 km. */
function siteOf(observer: Observer): GeodeticLocation {
  return { latitude: observer.lat * RADIANS, longitude: observer.lon * RADIANS, height: 0 };
}

/** The observer's Earth-fixed position in km and local up unit vector (geodetic normal). */
type Frame = { lat: number; lon: number; site: Vec; up: Vec };

// The pass search asks for one observer many times over, so its frame is kept until the observer
// changes. Without it a third of each elevation went on the observer's trigonometry.
let lastFrame: Frame | null = null;

function frameOf(observer: Observer): Frame {
  if (lastFrame === null || lastFrame.lat !== observer.lat || lastFrame.lon !== observer.lon) {
    const lat = observer.lat * RADIANS;
    const lon = observer.lon * RADIANS;
    lastFrame = {
      lat: observer.lat,
      lon: observer.lon,
      site: geodeticToEcf(siteOf(observer)),
      up: { x: Math.cos(lat) * Math.cos(lon), y: Math.cos(lat) * Math.sin(lon), z: Math.sin(lat) },
    };
  }
  return lastFrame;
}

function azimuthDeg(radians: number): number {
  const degrees = (radians * DEGREES) % 360;
  const wrapped = degrees < 0 ? degrees + 360 : degrees;
  // satellite.js returns (0, 2 pi]; due north comes back as 2 pi, which is outside [0, 360).
  return wrapped >= 360 ? 0 : wrapped;
}

/** The angle between two vectors in degrees, [0, 180]; atan2 keeps it exact near 0 and 180. */
function angleDeg(a: Vec, b: Vec): number {
  const cross = Math.hypot(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
  return Math.atan2(cross, a.x * b.x + a.y * b.y + a.z * b.z) * DEGREES;
}

const towards = (to: Vec, from: Vec): Vec => ({
  x: to.x - from.x,
  y: to.y - from.y,
  z: to.z - from.z,
});

/** Where the satellite is for the observer at `at`; null when it cannot be propagated to then. */
export function look(satrec: SatRec, observer: Observer, at: Date): SatelliteLook | null {
  const position = positionAt(satrec, at);
  if (!position) return null;
  const gmst = gstime(at);
  const site = siteOf(observer);
  const seen = ecfToLookAngles(site, eciToEcf(position, gmst));
  const below = eciToGeodetic(position, gmst);
  const sun = sunPos(jday(at)).rsun;
  const sunKm: Vec = { x: sun.x * KM_PER_AU, y: sun.y * KM_PER_AU, z: sun.z * KM_PER_AU };
  const observerEci = ecfToEci(geodeticToEcf(site), gmst);
  const subLon = below.longitude * DEGREES;
  return {
    azimuth: azimuthDeg(seen.azimuth),
    elevation: seen.elevation * DEGREES,
    rangeKm: seen.rangeSat,
    // shadowFraction is the share of the Sun's disc the Earth hides: "lit = shadowFraction <= 0.5".
    sunlit: shadowFraction(sun, position) <= 0.5,
    phaseAngleDeg: angleDeg(towards(sunKm, position), towards(observerEci, position)),
    subLat: below.latitude * DEGREES,
    // eciToGeodetic returns [-pi, pi); -180 is the same meridian as 180.
    subLon: subLon <= -180 ? subLon + 360 : subLon,
    heightKm: below.height,
  };
}

/**
 * The satellite's elevation for the observer at `at`, in degrees, the same as `look` gives, without
 * the Sun and the point below; null when it cannot be propagated to then.
 */
export function elevationDeg(satrec: SatRec, observer: Observer, at: Date): number | null {
  const position = positionAt(satrec, at);
  if (!position) return null;
  const { site, up } = frameOf(observer);
  const p = eciToEcf(position, gstime(at));
  const x = p.x - site.x;
  const y = p.y - site.y;
  const z = p.z - site.z;
  // ecfToLookAngles' elevation: asin of the up component over the range.
  return Math.asin((up.x * x + up.y * y + up.z * z) / Math.sqrt(x * x + y * y + z * z)) * DEGREES;
}

/**
 * Whether the satellite can be seen with the naked eye now: "elevation > 0 deg, satellite sunlit,
 * observer sun altitude < -6 deg".
 */
export function isVisibleNow(look: SatelliteLook, sunAltDeg: number): boolean {
  return look.elevation > 0 && look.sunlit && sunAltDeg < VISIBLE_SUN_LIMIT_DEG;
}
