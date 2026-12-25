/// <reference types="jest" />
import type { SkyBalloon, SkyLaunch } from '@/api';

import { balloonMarksAt } from '../balloons/balloonMarks';
import { launchMarksAt } from '../launches/launchMarks';

// Expected look angles come from an independent WGS84 east-north-up calculation in Python, not
// from these functions. Made-up observer in the open South Atlantic, not a real place.
const observer = { lat: -37.5, lon: -30.0 };
const ATTRIBUTION = 'Radiosonde data from SondeHub, CC BY-SA 2.0';
const NET = Date.parse('2026-12-21T14:32:00Z');
const at = (offsetMs: number) => new Date(NET + offsetMs);
const MIN = 60_000;

const within = (actual: number, expected: number) =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(0.05);

const balloon = (serial: string, lat: number, lon: number, alt_m: number): SkyBalloon => ({
  serial,
  type: 'RS41',
  lat,
  lon,
  alt_m,
  vel_v_ms: 5.0,
  vel_h_ms: 8.0,
  heading_deg: 90,
  time: '2026-12-21T14:31:30Z',
});

// A made-up pad about 130 km north north east of the observer.
const launch = (net_precision: string): SkyLaunch => ({
  id: 'b3c1d2e4-0000-4000-8000-000000000001',
  name: 'Test Rocket | Demo 1',
  net: '2026-12-21T14:32:00Z',
  net_precision,
  window_start: '2026-12-21T14:32:00Z',
  window_end: '2026-12-21T16:32:00Z',
  status: 'Go',
  pad_name: 'Demo Pad',
  pad_lat: -36.4,
  pad_lon: -29.5,
  location_name: 'Made-up Range',
  rocket: 'Test Rocket',
  mission_orbit: 'Low Earth Orbit',
});

it('marks a balloon above the horizon and leaves out one below it', () => {
  const marks = balloonMarksAt(
    [balloon('T1234567', -37.31, -29.76, 20000), balloon('T7654321', -37.5, -27.17, 1500)],
    ATTRIBUTION,
    observer,
    at(0),
  );
  expect(marks.map((mark) => mark.id)).toEqual(['balloon-T1234567']);
  expect(marks[0].caption).toBe('Weather balloon, 20.0 km, rising');
  within(marks[0].azimuth, 45.2915);
  within(marks[0].elevation, 33.5701);
  expect(marks[0].details).toContainEqual({ label: 'Source', value: ATTRIBUTION });
});

it('marks a launch known to the minute with its countdown only inside its window', () => {
  const before = launchMarksAt([launch('Minute')], observer, at(-12.5 * MIN));
  expect(before.map((mark) => [mark.id, mark.caption])).toEqual([
    ['launch-b3c1d2e4-0000-4000-8000-000000000001', 'Launch in 13 min'],
  ]);
  within(before[0].azimuth, 20.1924);
  within(before[0].elevation, 36.7779);
  const after = launchMarksAt([launch('Minute')], observer, at(5 * MIN + 20_000));
  expect(after.map((mark) => mark.caption)).toEqual(['Launched 5 min ago']);
  expect(launchMarksAt([launch('Minute')], observer, at(-31 * MIN))).toEqual([]);
  expect(launchMarksAt([launch('Minute')], observer, at(16 * MIN))).toEqual([]);
});

it('never marks a launch whose time is known only to the day or month', () => {
  for (const precision of ['Day', 'Month']) {
    for (const offset of [-12.5 * MIN, 5 * MIN + 20_000]) {
      expect(launchMarksAt([launch(precision)], observer, at(offset))).toEqual([]);
    }
  }
});
