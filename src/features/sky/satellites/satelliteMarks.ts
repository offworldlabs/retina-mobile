import type { BodyMark } from '../bodies';
import { compassWord, distanceText } from '../format';
import type { Observer } from '../types';
import { satrecFor, type SatelliteElements } from './elements';
import { apparentMagnitude, standardMagnitude } from './magnitudes';
import { isVisibleNow, look, VISIBLE_SUN_LIMIT_DEG, type SatelliteLook } from './orbit';
import { sunAltitudeDeg } from './sun';

/** One satellite on the map: the point below it, and whether it can be seen from the observer now. */
export interface SatelliteGroundPoint {
  id: string;
  noradId: number;
  name: string;
  lat: number;
  lon: number;
  visible: boolean;
}

const markId = (elements: SatelliteElements) => `sat-${elements.NORAD_CAT_ID}`;

/** When the element set was measured, as `YYYY-MM-DD HH:MM UTC`; EPOCH without a zone is UTC. */
function epochText(epoch: string): string {
  const at = new Date(epoch.endsWith('Z') ? epoch : `${epoch}Z`);
  if (Number.isNaN(at.getTime())) return epoch;
  const iso = at.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/** A magnitude to one decimal; one that rounds to zero reads 0.0, never -0.0. */
function magnitudeText(magnitude: number): string {
  const text = magnitude.toFixed(1);
  return text === '-0.0' ? '0.0' : text;
}

function markOf(elements: SatelliteElements, seen: SatelliteLook): BodyMark {
  const name = elements.OBJECT_NAME.trim();
  const standard = standardMagnitude(elements.NORAD_CAT_ID);
  const magnitude =
    standard === null ? null : apparentMagnitude(standard, seen.rangeKm, seen.phaseAngleDeg);
  const brightness = magnitude === null ? null : `magnitude ${magnitudeText(magnitude)}`;
  const rangeM = seen.rangeKm * 1000;
  const direction = compassWord(seen.azimuth);
  const elevation = Math.round(seen.elevation);
  return {
    kind: 'body',
    category: 'satellite',
    id: markId(elements),
    name,
    azimuth: seen.azimuth,
    elevation: seen.elevation,
    caption: brightness === null ? 'Satellite' : `Satellite, ${brightness}`,
    magnitude,
    rangeM,
    speech:
      `${name}, satellite, ${direction}, ${elevation} degrees up, ${distanceText(rangeM)} away, ` +
      (brightness ?? 'brightness unknown'),
    details: [
      // An azimuth of 359.6 reads as 0 degrees, as the facing readout does, never as 360.
      { label: 'Direction', value: `${direction}, ${Math.round(seen.azimuth) % 360} degrees` },
      { label: 'Elevation', value: `${elevation} degrees` },
      { label: 'Distance', value: distanceText(rangeM) },
      { label: 'Height', value: `${Math.round(seen.heightKm)} km` },
      { label: 'Brightness', value: brightness ?? 'unknown' },
      { label: 'Catalogue number', value: String(elements.NORAD_CAT_ID) },
      { label: 'International designator', value: elements.OBJECT_ID },
      { label: 'Elements from', value: epochText(elements.EPOCH) },
    ],
  };
}

/** Where a satellite is at `at`, or null when its elements cannot be propagated to then. */
function lookOf(elements: SatelliteElements, observer: Observer, at: Date): SatelliteLook | null {
  const satrec = satrecFor(elements);
  return satrec === null ? null : look(satrec, observer, at);
}

/**
 * Sky marks of the satellites the observer can see at `at`, highest first. Nothing is propagated
 * while the Sun is at or above -6 deg; satellites whose elements fail are left out.
 */
export function satelliteMarksAt(
  elements: readonly SatelliteElements[],
  observer: Observer,
  at: Date,
  sunAltDeg: number = sunAltitudeDeg(observer, at),
): BodyMark[] {
  if (!(sunAltDeg < VISIBLE_SUN_LIMIT_DEG)) return [];
  const marks: BodyMark[] = [];
  for (const row of elements) {
    const seen = lookOf(row, observer, at);
    if (seen !== null && isVisibleNow(seen, sunAltDeg)) marks.push(markOf(row, seen));
  }
  return marks.sort((a, b) => b.elevation - a.elevation);
}

/**
 * The point below every satellite that propagates to `at`, in the order given, each marked visible
 * when the observer can see it then.
 */
export function satelliteGroundPoints(
  elements: readonly SatelliteElements[],
  observer: Observer,
  at: Date,
  sunAltDeg: number = sunAltitudeDeg(observer, at),
): SatelliteGroundPoint[] {
  const points: SatelliteGroundPoint[] = [];
  for (const row of elements) {
    const seen = lookOf(row, observer, at);
    if (seen === null) continue;
    points.push({
      id: markId(row),
      noradId: row.NORAD_CAT_ID,
      name: row.OBJECT_NAME.trim(),
      lat: seen.subLat,
      lon: seen.subLon,
      visible: isVisibleNow(seen, sunAltDeg),
    });
  }
  return points;
}
