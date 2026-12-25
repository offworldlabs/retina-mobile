/// <reference types="jest" />
import { satrecFor, type SatelliteElements } from '../satellites/elements';
import { isVisibleNow, look } from '../satellites/orbit';
import { visiblePasses } from '../satellites/passes';
import { satelliteMarksAt } from '../satellites/satelliteMarks';
import { sunAltitudeDeg } from '../satellites/sun';

// Expected values come from Skyfield 1.55 (its own SGP4, is_sunlit and DE421 Sun, apparent Sun
// altitude without refraction), not from these functions.
// Made-up observer in the open South Atlantic, not a real place.
const observer = { lat: -37.5, lon: -30.0 };
// The ISS element set of a CelesTrak GROUP=visual answer, typed as the sky satellites route sends it.
const iss: SatelliteElements = {
  OBJECT_NAME: 'ISS (ZARYA)',
  OBJECT_ID: '1998-067A',
  EPOCH: '2026-12-10T20:56:53.891808',
  MEAN_MOTION: 15.49825926,
  ECCENTRICITY: 0.0007214,
  INCLINATION: 51.6304,
  RA_OF_ASC_NODE: 145.6523,
  ARG_OF_PERICENTER: 116.1012,
  MEAN_ANOMALY: 244.072,
  EPHEMERIS_TYPE: 0,
  CLASSIFICATION_TYPE: 'U',
  NORAD_CAT_ID: 25544,
  ELEMENT_SET_NO: 999,
  REV_AT_EPOCH: 59914,
  BSTAR: 0.00014332,
  MEAN_MOTION_DOT: 7.686e-5,
  MEAN_MOTION_DDOT: 0,
};
const VISIBLE = new Date('2026-12-10T21:59:10Z');
const SHADOW = new Date('2026-12-12T03:41:26Z');
const BELOW = new Date('2026-12-11T04:58:00Z');
const DAYLIGHT = new Date('2026-12-11T21:10:49Z');

const within = (actual: number, expected: number, tolerance: number) =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
const ms = (iso: string) => new Date(iso).getTime();

it('matches the Skyfield reference at visible, shadowed, below-horizon and daylight moments', () => {
  // at, azimuth, elevation, range km, sunlit, Sun altitude, visible, sub-point lat, lon
  const rows: [Date, number, number, number, boolean, number, boolean, number, number][] = [
    [VISIBLE, 208.9785, 23.5642, 947.86, true, -8.3192, true, -43.827, -34.9055],
    [SHADOW, 313.9863, 59.9596, 495.382, false, -24.33, false, -36.0321, -31.8543],
    [BELOW, 44.3797, -51.5894, 10486.527, true, -15.5138, false, 45.6171, 43.1269],
    [DAYLIGHT, 213.4035, 35.5554, 703.273, true, -0.2073, false, -41.4812, -33.5342],
  ];
  const satrec = satrecFor(iss);
  expect(satrec).not.toBeNull();
  for (const [at, azimuth, elevation, rangeKm, sunlit, sunAlt, visible, subLat, subLon] of rows) {
    const seen = look(satrec!, observer, at);
    expect(seen).not.toBeNull();
    within(seen!.azimuth, azimuth, 0.1);
    within(seen!.elevation, elevation, 0.1);
    within(seen!.rangeKm, rangeKm, 1);
    expect(seen!.sunlit).toBe(sunlit);
    within(seen!.subLat, subLat, 0.1);
    within(seen!.subLon, subLon, 0.1);
    const sun = sunAltitudeDeg(observer, at);
    within(sun, sunAlt, 0.1);
    expect(isVisibleNow(seen!, sun)).toBe(visible);
  }
});

it('lists the ISS passes Skyfield finds visible in the next 48 hours, each within a minute', async () => {
  const passes = await visiblePasses([iss], observer, { from: new Date('2026-12-10T21:00:00Z') });
  // start, max, end; the second and fourth enter the Earth's shadow before culminating.
  const expected = [
    ['2026-12-10T21:56:19.956Z', '2026-12-10T21:59:10.117Z', '2026-12-10T22:02:01.861Z'],
    ['2026-12-11T02:49:47.503Z', '2026-12-11T02:51:12.865Z', '2026-12-11T02:51:12.865Z'],
    // Peaks at only 10.4864 deg.
    ['2026-12-11T22:47:39.872Z', '2026-12-11T22:48:23.783Z', '2026-12-11T22:49:07.750Z'],
    ['2026-12-12T02:01:50.554Z', '2026-12-12T02:03:36.105Z', '2026-12-12T02:03:36.105Z'],
  ];
  // The two passes in the Earth's shadow throughout (04:26 and 03:38) would make it 6.
  expect(passes).toHaveLength(4);
  passes.forEach((pass, i) => {
    within(pass.start.getTime(), ms(expected[i][0]), 60_000);
    within(pass.max.getTime(), ms(expected[i][1]), 60_000);
    within(pass.end.getTime(), ms(expected[i][2]), 60_000);
  });
});

it('keeps the passes before a satellite stops propagating within the 48 hours', async () => {
  // Invented element set: its drag brings it down inside the window, and SGP4 fails from
  // 2026-12-11T01:42:59Z on.
  const reentering: SatelliteElements = {
    OBJECT_NAME: 'MADE-UP R/B',
    OBJECT_ID: '2026-999B',
    EPOCH: '2026-12-10T20:56:53.891808',
    MEAN_MOTION: 16.2,
    ECCENTRICITY: 0.0007214,
    INCLINATION: 51.6304,
    RA_OF_ASC_NODE: 145.6523,
    ARG_OF_PERICENTER: 116.1012,
    MEAN_ANOMALY: 244.072,
    EPHEMERIS_TYPE: 0,
    CLASSIFICATION_TYPE: 'U',
    NORAD_CAT_ID: 99403,
    ELEMENT_SET_NO: 999,
    REV_AT_EPOCH: 100,
    BSTAR: 0.06,
    MEAN_MOTION_DOT: 0.01,
    MEAN_MOTION_DDOT: 0,
  };
  const passes = await visiblePasses([reentering], observer, {
    from: new Date('2026-12-10T21:00:00Z'),
  });
  // The one pass Skyfield finds from 21:00Z until 01:42Z, just before the failure.
  expect(passes).toHaveLength(1);
  within(passes[0].start.getTime(), ms('2026-12-10T21:55:30.121Z'), 60_000);
  within(passes[0].max.getTime(), ms('2026-12-10T21:56:10.008Z'), 60_000);
  within(passes[0].end.getTime(), ms('2026-12-10T21:56:49.973Z'), 60_000);
});

it("marks the ISS while it is visible and not while it is in Earth's shadow", () => {
  const marks = satelliteMarksAt([iss], observer, VISIBLE);
  expect(marks).toHaveLength(1);
  expect(marks[0].id).toBe('sat-25544');
  expect(marks[0].category).toBe('satellite');
  within(marks[0].azimuth, 208.9785, 0.1);
  within(marks[0].elevation, 23.5642, 0.1);
  expect(satelliteMarksAt([iss], observer, SHADOW)).toEqual([]);
});
