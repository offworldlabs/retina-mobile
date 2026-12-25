import {
  unknownMark,
  type ObjectMark,
  type PlaneMark,
  type SkyDirection,
  type SkyMark,
} from './types';

export type CompassAbbr = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

const ABBRS: CompassAbbr[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const WORDS = [
  'north',
  'north east',
  'east',
  'south east',
  'south',
  'south west',
  'west',
  'north west',
];

function wrapDegrees(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

function pointIndex(azimuth: number): number {
  return Math.round(wrapDegrees(azimuth) / 45) % 8;
}

export function compassAbbr(azimuth: number): CompassAbbr {
  return ABBRS[pointIndex(azimuth)];
}

export function compassWord(azimuth: number): string {
  return WORDS[pointIndex(azimuth)];
}

export function readoutText(pointing: SkyDirection): string {
  const azimuth = wrapDegrees(Math.round(pointing.azimuth));
  const elevation = Math.round(pointing.elevation);
  const height = elevation < 0 ? `down ${-elevation}` : `up ${elevation}`;
  return `Facing ${compassAbbr(pointing.azimuth)} ${azimuth} degrees, ${height} degrees`;
}

export function distanceText(rangeM: number): string {
  const km = rangeM / 1000;
  const tenths = Math.round(km * 10) / 10;
  if (tenths >= 10) return `${Math.round(km)} km`;
  return `${Number.isInteger(tenths) ? tenths : tenths.toFixed(1)} km`;
}

function roundedAltitude(altitudeM: number): string {
  return `${Math.round(altitudeM / 100) * 100} m`;
}

export function altitudeText(altitudeM: number | null): string {
  return altitudeM === null ? 'altitude unknown' : roundedAltitude(altitudeM);
}

export function planeName(mark: PlaneMark): string {
  const callsign = mark.callsign?.trim();
  return callsign ? callsign : mark.id.toUpperCase();
}

/** The second line of a plane's pill: how far, and how high when that is known. */
export function planeCaption(mark: PlaneMark): string {
  const distance = distanceText(mark.rangeM);
  return mark.altitudeM === null ? distance : `${distance}, ${roundedAltitude(mark.altitudeM)}`;
}

export function planeLabel(mark: PlaneMark): string {
  return `${planeName(mark)}, ${altitudeText(mark.altitudeM)}, ${distanceText(mark.rangeM)}, ${compassWord(mark.azimuth)}`;
}

export function minutesSeconds(totalSeconds: number): string {
  const total = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(total / 60)} min ${total % 60} s`;
}

export function clock(totalSeconds: number): string {
  const total = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function objectLabel(mark: ObjectMark): string {
  const where = compassWord(mark.azimuth);
  return mark.secondsToClosest === null
    ? `Alerted object, ${where}`
    : `Alerted object, closest approach in ${minutesSeconds(mark.secondsToClosest)}, ${where}`;
}

export function objectCaption(mark: ObjectMark): string | null {
  return mark.secondsToClosest === null ? null : `closest in ${clock(mark.secondsToClosest)}`;
}

/** The line under a mark's name, as its pill shows it; null for an object with no closest time. */
export function markCaption(mark: SkyMark): string | null {
  switch (mark.kind) {
    case 'plane':
      return planeCaption(mark);
    case 'object':
      return objectCaption(mark);
    case 'body':
      return mark.caption;
    default:
      return unknownMark(mark);
  }
}

/** What a screen reader says for a mark. */
export function markLabel(mark: SkyMark): string {
  switch (mark.kind) {
    case 'plane':
      return planeLabel(mark);
    case 'object':
      return objectLabel(mark);
    case 'body':
      return mark.speech;
    default:
      return unknownMark(mark);
  }
}

export function objectSpeech(object: SkyDirection | null, hintText: string | null): string {
  if (object === null) return 'The object position is not available.';
  const elevation = Math.round(object.elevation);
  const height = elevation < 0 ? `${-elevation} degrees down` : `${elevation} degrees up`;
  const spoken = `The object is ${compassWord(object.azimuth)}, ${height}`;
  return hintText === null ? spoken : `${spoken} ${hintText}`;
}

/** How many aircraft, and satellites when there are any, are on screen. */
export function summaryText(aircraft: number, satellites = 0): string {
  if (satellites === 0) return `${aircraft} aircraft in view`;
  const noun = satellites === 1 ? 'satellite' : 'satellites';
  return `${aircraft} aircraft and ${satellites} ${noun} in view`;
}

export function detailRows(
  mark: SkyMark,
  closestRangeM: number | null,
): { label: string; value: string }[] {
  switch (mark.kind) {
    case 'plane':
      return [
        {
          label: 'Altitude',
          value: mark.altitudeM === null ? 'unknown' : roundedAltitude(mark.altitudeM),
        },
        { label: 'Distance', value: distanceText(mark.rangeM) },
        { label: 'Direction', value: compassWord(mark.azimuth) },
      ];
    case 'object':
      return objectRows(mark, closestRangeM);
    case 'body':
      return [...mark.details];
    default:
      return unknownMark(mark);
  }
}

function objectRows(
  mark: ObjectMark,
  closestRangeM: number | null,
): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  if (mark.secondsToClosest !== null) {
    rows.push({ label: 'Time to closest approach', value: minutesSeconds(mark.secondsToClosest) });
  }
  rows.push(
    { label: 'Distance now', value: distanceText(mark.rangeM) },
    { label: 'Direction', value: compassWord(mark.azimuth) },
  );
  if (closestRangeM !== null && mark.path.length > 0) {
    rows.push({ label: 'Closest distance', value: distanceText(closestRangeM) });
  }
  return rows;
}

export function detailTitle(mark: SkyMark): string {
  switch (mark.kind) {
    case 'plane':
      return planeName(mark);
    case 'object':
      return 'Alerted object';
    case 'body':
      return mark.name;
    default:
      return unknownMark(mark);
  }
}
