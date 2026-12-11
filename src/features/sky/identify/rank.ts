import type { BodyCategory, BodyMark } from '../bodies';
import { cameraFrameOf } from '../geometry';
import type { ObjectMark, PlaneMark, SkyDirection } from '../types';

/** Anything the sky view places that identify mode can name. */
export type IdentifiableMark = PlaneMark | ObjectMark | BodyMark;

export type IdentifyKindLabel =
  | 'Plane'
  | 'RETINA node detection'
  | 'Satellite'
  | 'Moon'
  | 'Planet'
  | 'Star'
  | 'Weather balloon'
  | 'Rocket launch';

/** One possible answer: the mark, how far it is from the centre of the view, and its kind. */
export type IdentifyCandidate = {
  mark: IdentifiableMark;
  separationDeg: number;
  kindLabel: IdentifyKindLabel;
};

type Kind = PlaneMark['kind'] | ObjectMark['kind'] | BodyCategory;

const KIND_LABELS: Record<Kind, IdentifyKindLabel> = {
  plane: 'Plane',
  object: 'RETINA node detection',
  satellite: 'Satellite',
  moon: 'Moon',
  planet: 'Planet',
  star: 'Star',
  balloon: 'Weather balloon',
  launch: 'Rocket launch',
};

/**
 * How far from the centre of the view a mark may be and still be named. Phone compasses are often
 * 10 deg or more off (Blum, Greencorn and Cooperstock, "Smartphone Sensor Reliability for Augmented
 * Reality Applications", MobiQuitous 2012, measured mean compass errors of around 10 to 30 deg), so
 * a light in the middle of the picture can sit that far from its mark. 10 deg is still under a
 * third of the way from the centre to the top of the 65 deg lens view.
 */
export const IDENTIFY_RADIUS_DEG = 10;

/** How many candidates are listed unless the caller asks for another number. */
export const IDENTIFY_MAX_CANDIDATES = 3;

// Brightness counts only within this range of magnitudes: a brighter light counts as -4 (Venus,
// the Moon, a launch all alike), a fainter one as 4.
const BRIGHTEST_COUNTED = -4;
const FAINTEST_COUNTED = 4;
// The most degrees brightness can make up: what a magnitude 4 light gives away to a magnitude -4
// one, 0.1875 deg per magnitude in between.
const BRIGHTNESS_REACH_DEG = 1.5;

// Magnitudes assumed for marks that carry none. They are judgments, not measurements, and only
// ever reorder candidates less than BRIGHTNESS_REACH_DEG apart.
const ASSUMED_MAGNITUDE: Record<Kind, number> = {
  // Navigation lights and strobes, taken as about as bright as the brightest stars.
  plane: -1,
  // A radar detection has no brightness. It is what the alert sent the user to look for, so it
  // gets the brightest counted value and wins a near-tie, as it has the top label priority.
  object: BRIGHTEST_COUNTED,
  // A satellite with no cited standard magnitude: fainter than the ISS, easy to see in a dark sky.
  satellite: 3,
  // The celestial marks always carry a magnitude; these cover a mark that does not.
  moon: -12.7,
  planet: 0,
  star: 2,
  // A sunlit white balloon a few metres across, tens of kilometres away.
  balloon: -2,
  // Rocket exhaust during the climb.
  launch: BRIGHTEST_COUNTED,
};

const kindOf = (mark: IdentifiableMark): Kind => (mark.kind === 'body' ? mark.category : mark.kind);

/** How much farther a mark ranks for being faint: 0 at magnitude -4, up to 1.5 deg at 4. */
function faintnessAllowanceDeg(mark: IdentifiableMark, kind: Kind): number {
  const own = mark.kind === 'body' ? mark.magnitude : null;
  // An unlit satellite has magnitude Infinity, which counts as the faintest.
  const magnitude = own === null || Number.isNaN(own) ? ASSUMED_MAGNITUDE[kind] : own;
  const counted = Math.min(FAINTEST_COUNTED, Math.max(BRIGHTEST_COUNTED, magnitude));
  return (
    ((counted - BRIGHTEST_COUNTED) / (FAINTEST_COUNTED - BRIGHTEST_COUNTED)) * BRIGHTNESS_REACH_DEG
  );
}

/**
 * The great-circle angle between two sky directions in degrees, [0, 180]: how far `b` lies off a
 * view axis aimed at `a`, from atan2 of its across and along parts. That stays accurate for tiny
 * angles, across the 0/360 azimuth seam and at the zenith, where azimuths mean little.
 */
export function angularSeparationDeg(a: SkyDirection, b: SkyDirection): number {
  const { right, up, depth } = cameraFrameOf(b, {
    azimuth: a.azimuth,
    elevation: a.elevation,
    roll: 0,
  });
  return Math.atan2(Math.hypot(right, up), depth) * (180 / Math.PI);
}

/**
 * The marks within `radiusDeg` of `centre` (IDENTIFY_RADIUS_DEG by default), most likely first, at
 * most `max` of them (IDENTIFY_MAX_CANDIDATES); [] when none is that near. Each ranks by its
 * separation plus its faintness allowance, so distance decides and brightness only swaps two
 * candidates whose separations differ by less than 1.5 deg: a mark under the centre stays above any
 * brighter light more than 1.5 deg away. Equal ranks go to the nearer mark, then the earlier one.
 */
export function identifyCandidates(
  marks: readonly IdentifiableMark[],
  centre: SkyDirection,
  options: { radiusDeg?: number; max?: number } = {},
): IdentifyCandidate[] {
  const { radiusDeg = IDENTIFY_RADIUS_DEG, max = IDENTIFY_MAX_CANDIDATES } = options;
  const near: { candidate: IdentifyCandidate; rank: number; index: number }[] = [];
  marks.forEach((mark, index) => {
    const separationDeg = angularSeparationDeg(centre, mark);
    // A mark without a finite direction gives NaN, which is never near.
    if (!(separationDeg <= radiusDeg)) return;
    const kind = kindOf(mark);
    near.push({
      candidate: { mark, separationDeg, kindLabel: KIND_LABELS[kind] },
      rank: separationDeg + faintnessAllowanceDeg(mark, kind),
      index,
    });
  });
  return near
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.candidate.separationDeg - b.candidate.separationDeg ||
        a.index - b.index,
    )
    .slice(0, Math.max(0, max))
    .map(({ candidate }) => candidate);
}
