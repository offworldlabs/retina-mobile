/// <reference types="jest" />
import { objectTrackOf } from '../objectTrack';

// Expected values come from an independent calculation (geodetic to earth-centred, the observer's
// east-north-up from cross products, the path blended by its own code), not from these functions.
const observer = { lat: 50, lon: 10 };
const pt = (t: number, lat: number, lon: number, alt_m: number) => ({ t, lat, lon, alt_m });
// Degrees to 6 decimals; a range, when given, to 3 decimals of a metre.
const look = (azimuth: number, elevation: number, rangeM?: number) => ({
  azimuth: expect.closeTo(azimuth, 6),
  elevation: expect.closeTo(elevation, 6),
  ...(rangeM === undefined ? {} : { rangeM: expect.closeTo(rangeM, 3) }),
});
// Comes in, turns at the middle point and leaves: that point is the closest.
const turn = [
  pt(2000, 50.4, 10.15, 9400),
  pt(2060, 50.1, 10.05, 9000),
  pt(2120, 50.1, 10.35, 8600),
];
const turnLooks = [
  look(13.476225262, 11.393174559),
  look(17.826818321, 37.531445692),
  look(65.937898642, 17.276846505),
];
const empty = { now: null, ahead: [], closest: null, secondsToClosest: null, passed: false };

it('puts the object halfway between two points at the middle of their time and lists the rest', () => {
  const track = objectTrackOf(turn, observer, 2030);
  expect(track.now).toEqual(look(14.383083469, 17.625251285, 30170.215955728));
  expect(track.ahead).toEqual(turnLooks.slice(1));
});

it('has no position before the path or after it, and has passed only after the last point', () => {
  expect(objectTrackOf(turn, observer, 1999)).toMatchObject({ now: null, passed: false });
  expect(objectTrackOf(turn, observer, 1999).ahead).toEqual(turnLooks);
  expect(objectTrackOf(turn, observer, 2000).now).toEqual(
    look(13.476225262, 11.393174559, 46752.284682036),
  );
  expect(objectTrackOf(turn, observer, 2120)).toMatchObject({
    now: look(65.937898642, 17.276846505, 28758.80942448),
    ahead: [],
    passed: false,
  });
  expect(objectTrackOf(turn, observer, 2121)).toMatchObject({ now: null, ahead: [], passed: true });
  expect(objectTrackOf([], observer, 2000)).toEqual(empty);
});

it('finds the closest approach at a path point and rounds the seconds to it', () => {
  const track = objectTrackOf(turn, observer, 2000.4);
  expect(track.closest).toEqual({ t: 2060, rangeM: expect.closeTo(14755.946756817, 3) });
  expect(track.secondsToClosest).toBe(60);
});

it('finds a closest approach between two points at the second the object is overhead', () => {
  const level = [pt(3000, 50, 9.7, 9000), pt(3060, 50, 10.3, 9000)];
  const track = objectTrackOf(level, observer, 3000);
  expect(track.closest).toEqual({ t: 3030, rangeM: expect.closeTo(9000, 0) });
  expect(track.secondsToClosest).toBe(30);
});

it('has no seconds to the closest point once it is behind while the path ahead remains', () => {
  expect(objectTrackOf(turn, observer, 2090)).toMatchObject({
    closest: { t: 2060 },
    secondsToClosest: null,
    ahead: [look(65.937898642, 17.276846505)],
  });
  expect(objectTrackOf(turn, observer, 2060).secondsToClosest).toBeNull();
});

it('blends across the antimeridian the short way and takes the earlier of equal times', () => {
  const across = [pt(0, 10, 179.8, 5000), pt(100, 10, -179.8, 5000)];
  const track = objectTrackOf(across, { lat: 10, lon: 179.9 }, 50);
  expect(track.now).toEqual(look(89.991317589, 24.457190509, 12054.131898195));
  expect(track.closest).toEqual({ t: 25, rangeM: expect.closeTo(5000, 0) });
  const same = [
    pt(0, 50.3, 9.9, 7000),
    pt(100, 50.2, 10.02, 7000),
    pt(100, 50.1, 10.1, 7500),
    pt(200, 50, 10.2, 8000),
  ];
  expect(objectTrackOf(same, observer, 100).now).toEqual(
    look(3.672676067, 17.323680627, 23377.044602056),
  );
});
