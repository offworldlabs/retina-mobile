import type { SatelliteGroundPoint } from '@/features/sky/satellites/satelliteMarks';

import type { PointCollection } from './feed';

// The map's sources for objects above the aircraft, each built from positions worked out on the
// phone.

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
