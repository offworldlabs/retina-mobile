/// <reference types="jest" />
import type { BodyCategory, BodyMark } from '../bodies';
import { identifyCandidates, type IdentifiableMark } from '../identify/rank';
import type { ObjectMark, PlaneMark, SkyDirection } from '../types';

// Marks are directions only, so no place on Earth is needed.
function body(
  category: BodyCategory,
  id: string,
  azimuth: number,
  elevation: number,
  magnitude: number | null,
): BodyMark {
  const words = { name: id, caption: '', speech: id, details: [] };
  return { kind: 'body', category, id, azimuth, elevation, magnitude, rangeM: null, ...words };
}

const plane: PlaneMark = {
  kind: 'plane',
  id: 'a1b2c3',
  callsign: 'TEST1',
  altitudeM: 10000,
  rangeM: 30000,
  motion: null,
  azimuth: 0,
  elevation: 40,
};
const detection: ObjectMark = {
  kind: 'object',
  id: 'alert-1',
  rangeM: 5000,
  secondsToClosest: null,
  path: [],
  azimuth: 45,
  elevation: 40,
};

// One mark of each kind on a ring 50 deg from the zenith, 34 deg apart, each with a made-up flare
// brighter than the full Moon (-12.7) 3 deg above it.
const RING: { mark: IdentifiableMark; label: string }[] = [
  { mark: plane, label: 'Plane' },
  { mark: detection, label: 'RETINA node detection' },
  { mark: body('satellite', 'sat-25544', 90, 40, -3.1), label: 'Satellite' },
  { mark: body('moon', 'moon', 135, 40, -12.7), label: 'Moon' },
  { mark: body('planet', 'planet-jupiter', 180, 40, -2.5), label: 'Planet' },
  { mark: body('star', 'star-vega', 225, 40, 0.03), label: 'Star' },
  { mark: body('balloon', 'balloon-T1234567', 270, 40, null), label: 'Weather balloon' },
  { mark: body('launch', 'launch-test', 315, 40, null), label: 'Rocket launch' },
];
const SKY = RING.flatMap(({ mark }) => [
  mark,
  body('satellite', `flare-${mark.azimuth}`, mark.azimuth, 43, -13),
]);

const ranked = (marks: readonly IdentifiableMark[], centre: SkyDirection) =>
  identifyCandidates(marks, centre).map(({ mark, kindLabel, separationDeg }) => [
    mark.id,
    kindLabel,
    Number(separationDeg.toFixed(6)),
  ]);

test('each kind ranks first when pointed at, above a much brighter light 3 deg away', () => {
  expect(RING.map(({ mark }) => ranked(SKY, mark))).toEqual(
    RING.map(({ mark, label }) => [
      [mark.id, label, 0],
      [`flare-${mark.azimuth}`, 'Satellite', 3],
    ]),
  );
});

test('names nothing when no mark is within 10 deg of the centre', () => {
  // The nearest mark, the flare above the plane, is 12 deg below this centre.
  expect(identifyCandidates(SKY, { azimuth: 0, elevation: 55 })).toEqual([]);
});

test('measures across the north seam: azimuth 0.5 is 1 deg from a centre at 359.5', () => {
  const north = { ...plane, azimuth: 0.5, elevation: 0 };
  expect(ranked([north], { azimuth: 359.5, elevation: 0 })).toEqual([['a1b2c3', 'Plane', 1]]);
});
