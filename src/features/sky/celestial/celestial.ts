import {
  type AstroTime,
  Body,
  Equator,
  EquatorFromVector,
  Horizon,
  Illumination,
  MakeTime,
  MoonPhase,
  Observer as AstroObserver,
  RotateVector,
  Rotation_EQJ_EQD,
  Spherical,
  VectorFromSphere,
} from 'astronomy-engine';

import type { BodyCategory, BodyMark } from '../bodies';
import { compassWord, distanceText } from '../format';
import type { Observer, SkyDirection } from '../types';
import { BRIGHT_STARS } from './brightStars';
import { isVisible, magnitudeLimit } from './visibility';

type DetailRow = BodyMark['details'][number];

/** Metres in one astronomical unit (IAU 2012 definition). */
const METRES_PER_AU = 149_597_870_700;

const PLANETS = [
  { body: Body.Mercury, id: 'planet-mercury', name: 'Mercury' },
  { body: Body.Venus, id: 'planet-venus', name: 'Venus' },
  { body: Body.Mars, id: 'planet-mars', name: 'Mars' },
  { body: Body.Jupiter, id: 'planet-jupiter', name: 'Jupiter' },
  { body: Body.Saturn, id: 'planet-saturn', name: 'Saturn' },
] as const;

/** Phase names for eight 45 degree sectors of the Moon's elongation, centred on 0 (new), 45, 90, ... */
const MOON_PHASES = [
  'New Moon',
  'Waxing crescent',
  'First quarter',
  'Waxing gibbous',
  'Full Moon',
  'Waning gibbous',
  'Last quarter',
  'Waning crescent',
];

function moonPhaseName(phaseDeg: number): string {
  return MOON_PHASES[Math.floor((phaseDeg + 22.5) / 45) % 8];
}

/** One decimal with an ASCII minus, and never '-0.0'. */
function magnitudeText(magnitude: number): string {
  const text = magnitude.toFixed(1);
  return text === '-0.0' ? '0.0' : text;
}

/** Where an object at these equator-of-date coordinates appears, refraction included. */
function lookAt(time: AstroTime, place: AstroObserver, raHours: number, decDeg: number) {
  const horizontal = Horizon(time, place, raHours, decDeg, 'normal');
  return { azimuth: horizontal.azimuth, elevation: horizontal.altitude };
}

interface MarkFacts {
  category: BodyCategory;
  id: string;
  name: string;
  look: SkyDirection;
  magnitude: number;
  rangeM: number | null;
  caption: string;
  /** Detail rows that come before Direction and Elevation. */
  rows: DetailRow[];
}

function bodyMark({ category, id, name, look, magnitude, rangeM, caption, rows }: MarkFacts) {
  const direction = compassWord(look.azimuth);
  const degrees = Math.round(look.elevation);
  const spokenCaption = caption.charAt(0).toLowerCase() + caption.slice(1);
  const mark: BodyMark = {
    kind: 'body',
    category,
    id,
    name,
    azimuth: look.azimuth,
    elevation: look.elevation,
    caption,
    magnitude,
    rangeM,
    speech: `${name}, ${spokenCaption}, ${direction}, ${degrees} degrees up`,
    details: [
      ...rows,
      { label: 'Direction', value: direction },
      { label: 'Elevation', value: `${degrees} degrees` },
    ],
  };
  return mark;
}

/** A planet or a star: a point of light with no distance shown. */
function pointMark(
  category: 'planet' | 'star',
  id: string,
  name: string,
  look: SkyDirection,
  magnitude: number,
) {
  const type = category === 'planet' ? 'Planet' : 'Star';
  const text = magnitudeText(magnitude);
  return bodyMark({
    category,
    id,
    name,
    look,
    magnitude,
    rangeM: null,
    caption: `${type}, magnitude ${text}`,
    rows: [
      { label: 'Type', value: type },
      { label: 'Magnitude', value: text },
    ],
  });
}

/**
 * The Moon, the five naked-eye planets and the bundled bright stars that can be seen from this
 * place at this moment: above the horizon and bright enough for a sky lit by the sun at
 * `sunAltDeg`. Order: Moon, Mercury, Venus, Mars, Jupiter, Saturn, then stars brightest first.
 */
export function celestialMarksAt(observer: Observer, at: Date, sunAltDeg: number): BodyMark[] {
  if (magnitudeLimit(sunAltDeg) === null) return [];
  const time = MakeTime(at);
  const place = new AstroObserver(observer.lat, observer.lon, 0);
  const marks: BodyMark[] = [];

  const moon = Equator(Body.Moon, time, place, true, true);
  const moonLook = lookAt(time, place, moon.ra, moon.dec);
  const moonLight = Illumination(Body.Moon, time);
  if (isVisible(moonLook.elevation, moonLight.mag, sunAltDeg)) {
    const phase = moonPhaseName(MoonPhase(time));
    const lit = `${Math.round(moonLight.phase_fraction * 100)}%`;
    const rangeM = moon.dist * METRES_PER_AU;
    marks.push(
      bodyMark({
        category: 'moon',
        id: 'moon',
        name: 'Moon',
        look: moonLook,
        magnitude: moonLight.mag,
        rangeM,
        caption: `${phase}, ${lit} lit`,
        rows: [
          { label: 'Phase', value: phase },
          { label: 'Lit', value: lit },
          { label: 'Magnitude', value: magnitudeText(moonLight.mag) },
          { label: 'Distance', value: distanceText(rangeM) },
        ],
      }),
    );
  }

  for (const planet of PLANETS) {
    const position = Equator(planet.body, time, place, true, true);
    const look = lookAt(time, place, position.ra, position.dec);
    const { mag } = Illumination(planet.body, time);
    if (isVisible(look.elevation, mag, sunAltDeg)) {
      marks.push(pointMark('planet', planet.id, planet.name, look, mag));
    }
  }

  // The catalogue gives J2000 positions; precession and nutation carry them to today's equator.
  const toEquatorOfDate = Rotation_EQJ_EQD(time);
  for (const star of BRIGHT_STARS) {
    const j2000 = VectorFromSphere(new Spherical(star.decDeg, star.raDeg, 1), time);
    const ofDate = EquatorFromVector(RotateVector(toEquatorOfDate, j2000));
    const look = lookAt(time, place, ofDate.ra, ofDate.dec);
    if (isVisible(look.elevation, star.vmag, sunAltDeg)) {
      marks.push(pointMark('star', `star-${star.id}`, star.name, look, star.vmag));
    }
  }
  return marks;
}
