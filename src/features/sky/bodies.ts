import type { SkyDirection } from './types';

/** What kind of sky object a body mark is. Planes and the alerted object keep their own marks. */
export type BodyCategory = 'satellite' | 'moon' | 'planet' | 'star' | 'balloon' | 'launch';

/** One non-aircraft object in the sky view, already placed for the observer at a moment. */
export interface BodyMark extends SkyDirection {
  kind: 'body';
  category: BodyCategory;
  /** Unique across categories: 'sat-25544', 'moon', 'planet-venus', 'star-sirius', 'balloon-<serial>', 'launch-<id>'. */
  id: string;
  /** First label line, for example 'ISS (ZARYA)', 'Moon', 'Venus', 'Sirius'. */
  name: string;
  /** Second label line, for example 'Satellite, magnitude -3.1' or 'Planet'. */
  caption: string;
  /** Apparent visual magnitude when known (smaller is brighter). */
  magnitude: number | null;
  /** Straight-line distance in metres when known (stars and planets: null). */
  rangeM: number | null;
  /** Full screen reader label of the mark. */
  speech: string;
  /** Rows of the details sheet, in order. */
  details: readonly { label: string; value: string }[];
}

/** What a body source hook returns to the sky view. */
export interface BodySource {
  marks: readonly BodyMark[];
  /** One short note for the sky view (provider down, signed out), or null. */
  note: string | null;
}
