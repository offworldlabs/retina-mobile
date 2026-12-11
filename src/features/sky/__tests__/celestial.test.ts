/// <reference types="jest" />
import type { BodyMark } from '../bodies';
import { BRIGHT_STARS } from '../celestial/brightStars';
import { celestialMarksAt } from '../celestial/celestial';

// A made-up place, not a real site.
const PLACE = { lat: 46.5, lon: 7.25 };
// Each sun altitude is the sun's geometric altitude (no refraction), as twilight is defined, at that
// instant and place, worked out once with astronomy-engine 2.1.19 (Equator of date with aberration).
const NIGHT = new Date('2026-12-20T00:00:00Z');
const NIGHT_SUN_ALT = -66.06;
const NOON = new Date('2026-12-20T12:00:00Z');
const NOON_SUN_ALT = 19.71;
const DAWN = new Date('2026-12-20T06:50:00Z');
const DAWN_SUN_ALT = -3.92;

const ids = (marks: BodyMark[]) => marks.map((mark) => mark.id);

function markOf(marks: BodyMark[], id: string): BodyMark {
  const mark = marks.find((candidate) => candidate.id === id);
  if (!mark) throw new Error(`${id} is not among ${ids(marks).join(', ')}`);
  return mark;
}

function expectNear(actual: number, expected: number, tolerance: number) {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
}

it('places the Moon and a planet where astronomy-engine puts them', () => {
  // Reference: the calls of astronomy-engine's demo/browser/positions.html (Equator of date with
  // aberration, then Horizon with 'normal' refraction), run once for this instant and place.
  // The Moon is then 123.9 degrees past new (MoonPhase), 77.9% lit.
  const marks = celestialMarksAt(PLACE, NIGHT, NIGHT_SUN_ALT);
  const moon = markOf(marks, 'moon');
  const saturn = markOf(marks, 'planet-saturn');
  expectNear(moon.elevation, 26.44, 0.1);
  expectNear(moon.azimuth, 265.75, 0.1);
  expectNear(saturn.elevation, 2.61, 0.1);
  expectNear(saturn.azimuth, 268.79, 0.1);
  expect(moon.speech).toBe('Moon, waxing gibbous, 78% lit, west, 26 degrees up');
  expect(saturn.speech).toBe('Saturn, planet, magnitude 0.7, west, 3 degrees up');
});

it('precesses a bright star to the equator of date', () => {
  // Reference: DefineStar(Star1, 101.287155 / 15 h, -16.716116 deg, 1000 ly), the IAU catalogue's
  // J2000 position of Sirius, then Equator of date with aberration and Horizon with 'normal'.
  // Left at its J2000 position Sirius would sit 0.33 degrees further round in azimuth.
  const sirius = markOf(celestialMarksAt(PLACE, NIGHT, NIGHT_SUN_ALT), 'star-sirius');
  expectNear(sirius.elevation, 26.58, 0.1);
  expectNear(sirius.azimuth, 173.84, 0.1);
});

it('shows nothing in daylight', () => {
  // Venus, magnitude -4.7, is 13 degrees up at this instant, but so is the sun.
  expect(celestialMarksAt(PLACE, NOON, NOON_SUN_ALT)).toEqual([]);
});

it('leaves out a body below the horizon', () => {
  // At this instant Venus is 32 degrees below the horizon and Jupiter 34 degrees above it.
  const shown = ids(celestialMarksAt(PLACE, NIGHT, NIGHT_SUN_ALT));
  expect(shown).toContain('planet-jupiter');
  expect(shown).not.toContain('planet-venus');
});

it('shows Venus but not a 2nd-magnitude star in civil twilight', () => {
  // Venus is 28 degrees up and Polaris 46 degrees up at this instant.
  const twilight = ids(celestialMarksAt(PLACE, DAWN, DAWN_SUN_ALT));
  expect(twilight).toContain('planet-venus');
  expect(twilight).not.toContain('star-polaris');
  // The same sky with the sun 18 degrees down shows it.
  expect(ids(celestialMarksAt(PLACE, DAWN, -18))).toContain('star-polaris');
});

it('bundles the brightest named stars', () => {
  // Expected values: the IAU Catalog of Star Names rows for Sirius and Vega (J2000 degrees, V).
  expect(BRIGHT_STARS).toHaveLength(138);
  expect(BRIGHT_STARS[0].name).toBe('Sirius');
  expectNear(BRIGHT_STARS[0].vmag, -1.45, 0.1);
  const [vega] = BRIGHT_STARS.filter((star) => star.name === 'Vega');
  expectNear(vega.raDeg, 279.234735, 0.01);
  expectNear(vega.decDeg, 38.783689, 0.01);
  expectNear(vega.vmag, 0.03, 0.1);
});
