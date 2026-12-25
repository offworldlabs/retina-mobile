import type { SkyLaunch } from '@/api';

import type { BodyMark } from '../bodies';
import { compassWord, distanceText } from '../format';
import { lookAt } from '../geometry';
import type { Observer, SkyDirection } from '../types';

import {
  countdownText,
  hasExactTime,
  HIDDEN_STATUSES,
  launchStatusText,
  launchTimeText,
} from './launchTime';

/** How far a pad may be from the observer, great circle, for its launches to be shown at all. */
export const PAD_RANGE_KM = 1000;

// A launch is marked where a rocket would be once it is 100 km straight above its pad: about where
// a climbing rocket first shows above a distant horizon.
const LOOK_HEIGHT_M = 100_000;
// The sky view marks a launch from 30 min before its NET until 15 min after it.
const SHOWN_BEFORE_MS = 30 * 60_000;
const SHOWN_AFTER_MS = 15 * 60_000;

// Same earth radius and haversine form as the live map's node distances (src/features/map/nodes.ts).
const EARTH_RADIUS_KM = 6371;
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

/** Great-circle distance in km from the observer to a launch's pad. */
export function padDistanceKm(
  observer: Observer,
  launch: Pick<SkyLaunch, 'pad_lat' | 'pad_lon'>,
): number {
  const dLat = toRadians(launch.pad_lat - observer.lat);
  const dLon = toRadians(launch.pad_lon - observer.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(observer.lat)) *
      Math.cos(toRadians(launch.pad_lat)) *
      Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** True while `at` lies in [NET - 30 min, NET + 15 min]; never for a NET that does not parse. */
function inShownWindow(net: string, at: Date): boolean {
  const sinceMs = at.getTime() - Date.parse(net);
  return sinceMs >= -SHOWN_BEFORE_MS && sinceMs <= SHOWN_AFTER_MS;
}

function padText(launch: SkyLaunch): string {
  const where = launch.location_name?.trim();
  return where ? `${launch.pad_name}, ${where}` : launch.pad_name;
}

function markOf(
  launch: SkyLaunch,
  seen: SkyDirection & { rangeM: number },
  padKm: number,
  at: Date,
): BodyMark {
  const caption = countdownText(launch.net, at);
  const status = launchStatusText(launch.status);
  const padDistance = distanceText(padKm * 1000);
  const direction = compassWord(seen.azimuth);
  const elevation = Math.round(seen.elevation);
  const rocket = launch.rocket?.trim();
  const orbit = launch.mission_orbit?.trim();
  const details = [
    { label: 'Launch time', value: launchTimeText(launch) },
    { label: 'Status', value: status },
  ];
  if (rocket) details.push({ label: 'Rocket', value: rocket });
  details.push(
    { label: 'Pad', value: padText(launch) },
    { label: 'Distance to the pad', value: padDistance },
  );
  if (orbit) details.push({ label: 'Orbit', value: orbit });
  details.push(
    // An azimuth of 359.6 reads as 0 degrees, as the facing readout does, never as 360.
    { label: 'Direction', value: `${direction}, ${Math.round(seen.azimuth) % 360} degrees` },
    { label: 'Elevation', value: `${elevation} degrees` },
  );
  return {
    kind: 'body',
    category: 'launch',
    id: `launch-${launch.id}`,
    name: launch.name,
    azimuth: seen.azimuth,
    elevation: seen.elevation,
    caption,
    magnitude: null,
    rangeM: seen.rangeM,
    speech:
      `${launch.name}, rocket launch, ${caption.toLowerCase()}, ${direction}, ` +
      `${elevation} degrees up, pad ${padDistance} away, ${status}`,
    details,
  };
}

/**
 * Sky marks of the launches worth looking up for at `at`, highest first. A launch is marked only
 * when its time is known to the minute or second, its status is not a placeholder or a hold, its
 * pad is within PAD_RANGE_KM, `at` is from 30 min before its NET to 15 min after, and a point
 * 100 km above its pad is above the observer's horizon; the mark sits on that point.
 */
export function launchMarksAt(
  launches: readonly SkyLaunch[],
  observer: Observer,
  at: Date,
): BodyMark[] {
  const marks: BodyMark[] = [];
  for (const launch of launches) {
    if (!hasExactTime(launch) || HIDDEN_STATUSES.has(launch.status)) continue;
    const padKm = padDistanceKm(observer, launch);
    if (!(padKm <= PAD_RANGE_KM) || !inShownWindow(launch.net, at)) continue;
    const seen = lookAt(observer, {
      lat: launch.pad_lat,
      lon: launch.pad_lon,
      altitudeM: LOOK_HEIGHT_M,
    });
    if (seen.elevation > 0) marks.push(markOf(launch, seen, padKm, at));
  }
  return marks.sort((a, b) => b.elevation - a.elevation);
}

/** One launch pad near the observer and every launch listed from it. */
export type LaunchPad = {
  key: string;
  name: string;
  locationName: string | null;
  lat: number;
  lon: number;
  distanceKm: number;
  launches: readonly SkyLaunch[];
};

/** A NET as epoch ms for ordering; one that does not parse goes last. */
const netOrder = (launch: SkyLaunch) => {
  const ms = Date.parse(launch.net);
  return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms;
};

/**
 * Every pad within PAD_RANGE_KM of the observer, nearest first, with its launches soonest first.
 * Launches share a pad when they name the same pad at the same coordinates. Nothing is left out
 * by status or time precision: each launch is listed with the words its precision allows.
 */
export function launchPadsNear(launches: readonly SkyLaunch[], observer: Observer): LaunchPad[] {
  const pads = new Map<string, LaunchPad & { launches: SkyLaunch[] }>();
  for (const launch of launches) {
    const distanceKm = padDistanceKm(observer, launch);
    if (!(distanceKm <= PAD_RANGE_KM)) continue;
    const key = `${launch.pad_name}@${launch.pad_lat},${launch.pad_lon}`;
    const pad = pads.get(key);
    if (pad) {
      pad.launches.push(launch);
      pad.locationName ??= launch.location_name;
    } else {
      pads.set(key, {
        key,
        name: launch.pad_name,
        locationName: launch.location_name,
        lat: launch.pad_lat,
        lon: launch.pad_lon,
        distanceKm,
        launches: [launch],
      });
    }
  }
  return [...pads.values()]
    .map((pad) => ({ ...pad, launches: pad.launches.sort((a, b) => netOrder(a) - netOrder(b)) }))
    .sort((a, b) => a.distanceKm - b.distanceKm || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
