import type { SkyBalloon } from '@/api';

import type { BodyMark } from '../bodies';
import { compassWord, distanceText } from '../format';
import { lookAt } from '../geometry';
import type { Observer, SkyDirection } from '../types';

import { balloonClimb, balloonClimbText, balloonHeightText, reportAgeText } from './balloonText';

function markOf(
  balloon: SkyBalloon,
  seen: SkyDirection & { rangeM: number },
  attribution: string,
  at: Date,
): BodyMark {
  const height = balloonHeightText(balloon.alt_m);
  const climb = balloonClimb(balloon.vel_v_ms);
  const climbText = balloonClimbText(balloon.vel_v_ms);
  const direction = compassWord(seen.azimuth);
  const elevation = Math.round(seen.elevation);
  const type = balloon.type?.trim();
  const details = [
    // An azimuth of 359.6 reads as 0 degrees, as the facing readout does, never as 360.
    { label: 'Direction', value: `${direction}, ${Math.round(seen.azimuth) % 360} degrees` },
    { label: 'Elevation', value: `${elevation} degrees` },
    { label: 'Distance', value: distanceText(seen.rangeM) },
    { label: 'Height', value: height },
    { label: 'Climb', value: climbText },
  ];
  if (type) details.push({ label: 'Type', value: type });
  details.push(
    { label: 'Last report', value: reportAgeText(balloon.time, at) },
    { label: 'Source', value: attribution },
  );
  return {
    kind: 'body',
    category: 'balloon',
    id: `balloon-${balloon.serial}`,
    name: balloon.serial,
    azimuth: seen.azimuth,
    elevation: seen.elevation,
    caption: climb === null ? `Weather balloon, ${height}` : `Weather balloon, ${height}, ${climb}`,
    magnitude: null,
    rangeM: seen.rangeM,
    speech:
      `${balloon.serial}, weather balloon, ${direction}, ${elevation} degrees up, ` +
      `${distanceText(seen.rangeM)} away, ${height} high, ` +
      (climb === null ? 'climb unknown' : climbText),
    details,
  };
}

/**
 * Sky marks of the balloons above the observer's horizon at `at`, highest first. Each sits where
 * its last reported position is seen from the observer; `attribution` is the credit the data
 * licence asks for, shown verbatim in every balloon's details.
 */
export function balloonMarksAt(
  balloons: readonly SkyBalloon[],
  attribution: string,
  observer: Observer,
  at: Date,
): BodyMark[] {
  const marks: BodyMark[] = [];
  for (const balloon of balloons) {
    const seen = lookAt(observer, { lat: balloon.lat, lon: balloon.lon, altitudeM: balloon.alt_m });
    if (seen.elevation > 0) marks.push(markOf(balloon, seen, attribution, at));
  }
  return marks.sort((a, b) => b.elevation - a.elevation);
}
