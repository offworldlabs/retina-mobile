/// <reference types="jest" />
import { movedPlane } from '../planeMotion';
import type { PlaneMark } from '../types';

// Expected values come from an independent calculation: the step along the track by rotating the
// start vector about the earth's centre, the look angles by geodetic to earth-centred differences.
const OBSERVER = { lat: 50, lon: 10 };
const START = 1_000_000;
const PLANE: PlaneMark = {
  kind: 'plane',
  id: 'abc123',
  callsign: null,
  altitudeM: 8000,
  rangeM: 31949.8512,
  azimuth: 43.859806994,
  elevation: 14.361917392,
  motion: {
    lat: 50.2,
    lon: 10.3,
    speedMs: 250,
    trackDeg: 60,
    verticalRateMs: 10,
    positionAtMs: START,
  },
};
const at = (seconds: number, plane = PLANE) => movedPlane(plane, OBSERVER, START + seconds * 1000);
function expectLook(plane: PlaneMark, azimuth: number, elevation: number, rangeM: number) {
  expect(plane.azimuth).toBeCloseTo(azimuth, 6);
  expect(plane.elevation).toBeCloseTo(elevation, 6);
  expect(plane.rangeM).toBeCloseTo(rangeM, 3);
}

it('carries a plane 2500 m along its track and 100 m up in 10 s', () => {
  expectLook(at(10), 45.044571097, 13.502922612, 34317.119);
});

it('holds a plane where it is 15 s after its position', () => {
  expectLook(at(15), 45.574743535, 13.114081607, 35507.9642);
  expect(at(30)).toEqual(at(15));
});

it('never moves a plane back before its position time', () => {
  expectLook(at(-5), 43.859806994, 14.361917392, 31949.8512);
});

it('leaves a plane without a motion or a height where the server put it', () => {
  const still = { ...PLANE, motion: null };
  expect(at(10, still)).toBe(still);
  const unknownHeight = { ...PLANE, altitudeM: null };
  expect(at(10, unknownHeight)).toBe(unknownHeight);
});
