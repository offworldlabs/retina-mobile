import type { SkyBalloon, SkyLaunch } from '@/api';
import { launchPadsNear, type LaunchPad } from '@/features/sky/launches/launchMarks';
import type { SatelliteGroundPoint } from '@/features/sky/satellites/satelliteMarks';
import type { Observer } from '@/features/sky/types';

import type { PointCollection } from './feed';

// The map's sources for the sky objects: satellites at the point below them, worked out on the
// phone, and the weather balloons and launch pads the server lists near it.

/**
 * What the satellite layer reads from a feature. `id` is 'sat-<catalogue number>'; `visible` is
 * whether the satellite can be seen from the phone's place now, or null when the place is unknown.
 */
export type SatelliteProps = { id: string; name: string; visible: boolean | null };

export type SatelliteCollection = PointCollection<SatelliteProps>;

/**
 * The satellites as one GeoJSON source: a point per satellite at the point below it, [lon, lat].
 * Without `placeKnown` the points' visibility was not worked out for the phone, and reads as unknown.
 */
export function satelliteCollection(
  points: readonly SatelliteGroundPoint[],
  placeKnown: boolean,
): SatelliteCollection {
  return {
    type: 'FeatureCollection',
    features: points.map((point) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [point.lon, point.lat] },
      properties: { id: point.id, name: point.name, visible: placeKnown ? point.visible : null },
    })),
  };
}

/** What the balloon layer reads from a feature. `id` is 'balloon-<serial>', as in the sky view. */
export type BalloonProps = { id: string; serial: string };

export type BalloonCollection = PointCollection<BalloonProps>;

/** The weather balloons as one GeoJSON source: a point per balloon at its last report, [lon, lat]. */
export function balloonCollection(balloons: readonly SkyBalloon[]): BalloonCollection {
  return {
    type: 'FeatureCollection',
    features: balloons.map((balloon) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [balloon.lon, balloon.lat] },
      properties: { id: `balloon-${balloon.serial}`, serial: balloon.serial },
    })),
  };
}

/**
 * The launch pads the map marks: those within PAD_RANGE_KM of the phone's place, nearest first.
 * None without the place, since the distance to a pad is measured from it.
 */
export function launchPadsOnMap(
  launches: readonly SkyLaunch[],
  place: Observer | null,
): LaunchPad[] {
  return place === null ? [] : launchPadsNear(launches, place);
}

/** What the launch pad layer reads from a feature; `count` is the number of launches listed. */
export type LaunchPadProps = { key: string; name: string; count: number };

export type LaunchPadCollection = PointCollection<LaunchPadProps>;

/** The launch pads as one GeoJSON source: a point per pad, [lon, lat]. */
export function launchPadCollection(pads: readonly LaunchPad[]): LaunchPadCollection {
  return {
    type: 'FeatureCollection',
    features: pads.map((pad) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [pad.lon, pad.lat] },
      properties: { key: pad.key, name: pad.name, count: pad.launches.length },
    })),
  };
}
