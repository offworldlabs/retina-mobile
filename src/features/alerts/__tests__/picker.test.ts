/// <reference types="jest" />
import { boxView, placeOf } from '../mapCentre';

test('wraps a longitude past the antimeridian, clamps the latitude and rounds to 5 decimals', () => {
  expect(placeOf([190.25, 95])).toEqual({ lat: 90, lon: -169.75 });
  expect(placeOf([10.123456, 20.75])).toEqual({ lat: 20.75, lon: 10.12346 });
  expect(placeOf([10.25, Number.NaN])).toBeNull();
});

test('puts the centre of a box across the antimeridian on its shorter side, mid-height on the map', () => {
  // West 170, east -150: the box is 40 degrees wide. The map's middle of 10..60 is 39.2623,
  // not the 35 an average of the edges gives.
  const view = boxView([10, 170, 60, -150]);
  expect(view?.center).toEqual([-170, 39.2623]);
  expect(view?.zoom).toBeCloseTo(2.78, 2);
});
