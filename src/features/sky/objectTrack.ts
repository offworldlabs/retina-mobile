import { lookAt } from './geometry';
import type { Observer, PathPoint, SkyDirection } from './types';

type Target = { lat: number; lon: number; altitudeM: number };

/**
 * Fills `target` with the place `fraction` of the way from one path point to the next. A path
 * spans tens of kilometres, so latitude, longitude and altitude are each blended straight, the
 * longitude the short way round so a path across the antimeridian does not jump.
 */
function blend(target: Target, a: PathPoint, b: PathPoint, fraction: number): Target {
  if (fraction <= 0 || fraction >= 1) {
    // The ends are taken as they are, so a point is looked at exactly where the server put it.
    const end = fraction <= 0 ? a : b;
    target.lat = end.lat;
    target.lon = end.lon;
    target.altitudeM = end.alt_m;
  } else {
    const dLon = b.lon - a.lon;
    target.lat = a.lat + (b.lat - a.lat) * fraction;
    target.lon = a.lon + (dLon - 360 * Math.round(dLon / 360)) * fraction;
    target.altitudeM = a.alt_m + (b.alt_m - a.alt_m) * fraction;
  }
  return target;
}

/**
 * Where the alerted object is now and where it is heading, seen from the observer, worked out from
 * the predicted path the server sends (ascending in `t`, epoch seconds): its look now (null before
 * the path starts and after it ends), the looks at the path points still to come, the closest
 * approach over the whole path and the seconds until it. `passed` is true once the object is past
 * the end of its predicted path.
 */
export function objectTrackOf(
  path: readonly PathPoint[],
  observer: Observer,
  nowS: number,
): {
  now: (SkyDirection & { rangeM: number }) | null;
  ahead: SkyDirection[];
  closest: { t: number; rangeM: number } | null;
  secondsToClosest: number | null;
  passed: boolean;
} {
  const last = path.length - 1;
  // One target is refilled for every sample, so a long scan allocates only what lookAt does.
  const target: Target = { lat: 0, lon: 0, altitudeM: 0 };

  let now: (SkyDirection & { rangeM: number }) | null = null;
  if (last >= 0 && nowS >= path[0].t && nowS <= path[last].t) {
    // The first segment that reaches nowS, so of two points with the same time the earlier is taken.
    let i = 0;
    while (i < last && path[i + 1].t < nowS) i++;
    const a = path[i];
    const b = path[Math.min(i + 1, last)];
    now = lookAt(observer, blend(target, a, b, b.t > a.t ? (nowS - a.t) / (b.t - a.t) : 0));
  }

  const ahead: SkyDirection[] = [];
  for (const point of path) {
    if (point.t <= nowS) continue;
    const { azimuth, elevation } = lookAt(observer, blend(target, point, point, 0));
    ahead.push({ azimuth, elevation });
  }

  // Each path point, then every whole second up to the next one; only a strictly smaller range
  // replaces the best, so a tie keeps the earlier time.
  let closest: { t: number; rangeM: number } | null = null;
  for (let i = 0; i <= last; i++) {
    const a = path[i];
    const b = path[Math.min(i + 1, last)];
    for (let k = 0; k === 0 || a.t + k < b.t; k++) {
      const fraction = k === 0 ? 0 : k / (b.t - a.t);
      const rangeM = lookAt(observer, blend(target, a, b, fraction)).rangeM;
      if (closest === null || rangeM < closest.rangeM) closest = { t: a.t + k, rangeM };
    }
  }

  return {
    now,
    ahead,
    closest,
    secondsToClosest: closest !== null && closest.t > nowS ? Math.round(closest.t - nowS) : null,
    passed: last >= 0 && nowS > path[last].t,
  };
}
