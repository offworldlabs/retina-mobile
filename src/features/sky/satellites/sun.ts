import { Body, Equator, Horizon, Observer as AstroObserver } from 'astronomy-engine';

import type { Observer } from '../types';

/**
 * The Sun's altitude for the observer at a moment, in degrees above the horizon: topocentric, of
 * date, with aberration, at height 0 m, without refraction. Twilight limits (-6 deg and the like)
 * are defined on the unrefracted altitude; astronomy-engine's 'normal' refraction still lifts the
 * Sun by about 0.6 deg at -6 deg, which would move the -6 deg limit by minutes.
 */
export function sunAltitudeDeg(observer: Observer, at: Date): number {
  const place = new AstroObserver(observer.lat, observer.lon, 0);
  const sun = Equator(Body.Sun, at, place, true, true);
  return Horizon(at, place, sun.ra, sun.dec).altitude;
}
