import type { SatRec } from 'satellite.js';

import type { Observer } from '../types';
import { satrecFor, type SatelliteElements } from './elements';
import { apparentMagnitude, standardMagnitude } from './magnitudes';
import { elevationDeg, look, VISIBLE_SUN_LIMIT_DEG, type SatelliteLook } from './orbit';
import { sunAltitudeDeg } from './sun';

/**
 * One visible pass: "the continuous interval where elevation >= 10 deg AND sunlit AND observer sun
 * altitude < -6 deg". `max` is the moment of the highest elevation within it, which is `end` when
 * the satellite enters the Earth's shadow before it culminates.
 */
export interface SatellitePass {
  noradId: number;
  name: string;
  start: Date;
  max: Date;
  end: Date;
  /** Degrees clockwise from true north at `start` and `end`. */
  startAzimuth: number;
  /** Degrees above the horizon at `max`. */
  maxElevation: number;
  endAzimuth: number;
  /** Brightest apparent magnitude during the pass, or null when its brightness is unknown. */
  magnitude: number | null;
}

/** Lowest elevation, in degrees, at which a satellite counts as passing. */
export const PASS_MIN_ELEVATION_DEG = 10;

/** How far ahead of `from` passes are searched, in hours. */
export const PASS_HOURS = 48;

/**
 * The window is [from, from + hours]. The search runs in slices of at most `sliceBudgetMs` with the
 * event loop free between them; once `signal` aborts, it stops before the next slice.
 */
export interface PassSearchOptions {
  from: Date;
  hours?: number;
  sliceBudgetMs?: number;
  signal?: AbortSignal;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
// Every edge (a 10 deg crossing, a sunlit change, a dark edge) and every maximum is narrowed to 1 s.
const EDGE_MS = 1000;
// The Sun's altitude has one maximum and one minimum a day; with the minimum narrowed like a
// satellite's maximum, samples 10 min apart find every dark interval, however short.
const SUN_STEP_MS = 10 * 60_000;
// Sunlight inside a pass is sampled every 10 s. It changes twice a revolution, entering and leaving
// the Earth's shadow, so a stretch in or out of sunlight short enough to slip between two samples
// needs a path that only grazes the shadow.
const SUNLIT_STEP_MS = 10_000;
// Bounds the work for an element set whose mean motion makes no sense.
const MIN_ELEVATION_STEP_MS = 10_000;
const SLICE_BUDGET_MS = 8;
const GOLDEN = (Math.sqrt(5) - 1) / 2;

/** One step of the search; the slice driver may pause between any two. */
type Work<T> = Generator<void, T, void>;

/** A value sampled at `t`, in ms since the epoch. */
type Point<T> = { t: number; value: T };

/** A stretch of time where a condition holds, and the samples inside it (`first` to `last`). */
type Span = { start: number; end: number; first: number; last: number };

// Thrown by a satellite's curves where SGP4 fails; its search then ends there (see passesOf).
const UNPROPAGATED = new Error('The satellite cannot be propagated');

/** Samples of `at` from `from` to `to`, both included, `step` apart (the last step may be shorter). */
function* sampled<T>(
  at: (t: number) => T,
  from: number,
  to: number,
  step: number,
): Work<Point<T>[]> {
  const points: Point<T>[] = [];
  for (let t = from; ; t = Math.min(t + step, to)) {
    points.push({ t, value: at(t) });
    yield;
    if (t >= to) return points;
  }
}

/**
 * Narrows the one change of `holds` between `a` and `b` (it holds at exactly one of them) to
 * EDGE_MS; returns the last instant on a's side and the first on b's.
 */
function* narrowed(
  holds: (t: number) => boolean,
  a: number,
  b: number,
  holdsAtA: boolean,
): Work<[number, number]> {
  let lo = a;
  let hi = b;
  while (hi - lo > EDGE_MS) {
    const middle = (lo + hi) / 2;
    if (holds(middle) === holdsAtA) lo = middle;
    else hi = middle;
    yield;
  }
  return [lo, hi];
}

/**
 * The highest point of `curve` from `a` to `b`, where it has a single maximum: golden-section
 * search narrowed to EDGE_MS, then the best of that point and both ends, so a curve still rising at
 * `b` peaks at `b`.
 */
function* highest(
  curve: (t: number) => number,
  a: Point<number>,
  b: Point<number>,
): Work<Point<number>> {
  let lo = a.t;
  let hi = b.t;
  let x1 = hi - GOLDEN * (hi - lo);
  let f1 = curve(x1);
  yield;
  let x2 = lo + GOLDEN * (hi - lo);
  let f2 = curve(x2);
  yield;
  while (hi - lo > EDGE_MS) {
    if (f1 < f2) {
      lo = x1;
      x1 = x2;
      f1 = f2;
      x2 = lo + GOLDEN * (hi - lo);
      f2 = curve(x2);
    } else {
      hi = x2;
      x2 = x1;
      f2 = f1;
      x1 = hi - GOLDEN * (hi - lo);
      f1 = curve(x1);
    }
    yield;
  }
  let best = f1 >= f2 ? { t: x1, value: f1 } : { t: x2, value: f2 };
  if (a.value >= best.value) best = a;
  if (b.value > best.value) best = b;
  return best;
}

/**
 * `points` (samples of `curve` in time order) plus the narrowed maximum of every sampled maximum
 * that is outside, when that narrowed maximum is inside: a hump that rises inside only between two
 * samples is still found. The curve must have a single maximum within any two steps. At either end
 * of the samples, where the curve is cut, the one neighbour decides.
 */
function* withMaxima(
  points: Point<number>[],
  curve: (t: number) => number,
  inside: (value: number) => boolean,
): Work<Point<number>[]> {
  const last = points.length - 1;
  const added: Point<number>[] = [];
  for (let i = 0; last > 0 && i <= last; i += 1) {
    const here = points[i].value;
    const isMaximum =
      (i === 0 || points[i - 1].value < here) && (i === last || points[i + 1].value <= here);
    if (!isMaximum || inside(here)) continue;
    const top = yield* highest(curve, points[Math.max(i - 1, 0)], points[Math.min(i + 1, last)]);
    if (inside(top.value)) added.push(top);
  }
  return added.length === 0 ? points : [...points, ...added].sort((p, q) => p.t - q.t);
}

/**
 * The spans where `inside` holds, from samples `points` of `at` in time order, with at most one
 * change between neighbouring samples: each run of samples inside, its edges narrowed between the
 * samples around them, or at the first or last sample when the run starts or ends there.
 */
function* spansOf<T>(
  points: readonly Point<T>[],
  at: (t: number) => T,
  inside: (value: T) => boolean,
): Work<Span[]> {
  const holds = (t: number) => inside(at(t));
  const spans: Span[] = [];
  let first = -1;
  let start = 0;
  for (let i = 0; i <= points.length; i += 1) {
    const isInside = i < points.length && inside(points[i].value);
    if (isInside && first < 0) {
      first = i;
      start =
        i === 0 ? points[i].t : (yield* narrowed(holds, points[i - 1].t, points[i].t, false))[1];
    } else if (!isInside && first >= 0) {
      const end =
        i === points.length
          ? points[i - 1].t
          : (yield* narrowed(holds, points[i - 1].t, points[i].t, true))[0];
      spans.push({ start, end, first, last: i - 1 });
      first = -1;
    }
  }
  return spans;
}

/** The spans of [from, to] where `inside(curve(t))`, from samples `step` apart and their maxima. */
function* spansAbove(
  curve: (t: number) => number,
  inside: (value: number) => boolean,
  from: number,
  to: number,
  step: number,
): Work<Span[]> {
  const samples = yield* sampled(curve, from, to, step);
  return yield* spansOf(yield* withMaxima(samples, curve, inside), curve, inside);
}

/**
 * How far apart a satellite's elevation is sampled: the time it takes, at its fastest (perigee,
 * (1 + e)^2 / (1 - e^2)^1.5 times its mean motion), to sweep 1/40 of a revolution. Seen from the
 * observer its elevation has one maximum and one minimum per revolution, about half a revolution
 * apart, so some 20 samples lie between neighbouring extrema and any two steps around a sampled
 * maximum hold that maximum alone, as its narrowing needs. ISS: 92.9 min / 40, about 2.3 min.
 */
function elevationStepMs(elements: SatelliteElements): number {
  const e = elements.ECCENTRICITY;
  const fastest = (1 + e) ** 2 / (1 - e * e) ** 1.5;
  return Math.max(DAY_MS / elements.MEAN_MOTION / 40 / fastest, MIN_ELEVATION_STEP_MS);
}

/**
 * The visible passes of one satellite inside the observer's dark spans. Decay is permanent, so the
 * search ends where SGP4 starts failing (re-entry): the passes completed before then are kept, a
 * pass still in progress there is dropped.
 */
function* passesOf(
  elements: SatelliteElements,
  satrec: SatRec,
  observer: Observer,
  dark: readonly Span[],
): Work<SatellitePass[]> {
  const step = elevationStepMs(elements);
  if (!Number.isFinite(step)) return [];
  const propagates = (t: number) => elevationDeg(satrec, observer, new Date(t)) !== null;
  const elevationAt = (t: number): number => {
    const elevation = elevationDeg(satrec, observer, new Date(t));
    if (elevation === null) throw UNPROPAGATED;
    return elevation;
  };
  const lookAt = (t: number): SatelliteLook => {
    const seen = look(satrec, observer, new Date(t));
    if (seen === null) throw UNPROPAGATED;
    return seen;
  };
  const above = (elevation: number) => elevation >= PASS_MIN_ELEVATION_DEG;
  const standard = standardMagnitude(elements.NORAD_CAT_ID);
  /**
   * The passes of [from, to], or null when SGP4 fails inside it. With `cut`, SGP4 fails right after
   * `to`, so a pass still lit at `to` is in progress at the failure and left out.
   */
  function* passesIn(from: number, to: number, cut: boolean): Work<SatellitePass[] | null> {
    const found: SatellitePass[] = [];
    try {
      for (const up of yield* spansAbove(elevationAt, above, from, to, step)) {
        // Each sunlit stretch of a span above 10 deg in the dark is a pass of its own.
        const looks = yield* sampled(lookAt, up.start, up.end, SUNLIT_STEP_MS);
        for (const lit of yield* spansOf(looks, lookAt, (seen) => seen.sunlit)) {
          if (cut && lit.end === to) continue;
          const first = lookAt(lit.start);
          const last = lookAt(lit.end);
          yield;
          const top = yield* highest(
            elevationAt,
            { t: lit.start, value: first.elevation },
            { t: lit.end, value: last.elevation },
          );
          const peak = lookAt(top.t);
          let magnitude: number | null = null;
          if (standard !== null) {
            const inside = looks.slice(lit.first, lit.last + 1).map((point) => point.value);
            for (const seen of [first, peak, last, ...inside]) {
              const value = apparentMagnitude(standard, seen.rangeKm, seen.phaseAngleDeg);
              if (Number.isFinite(value) && (magnitude === null || value < magnitude)) {
                magnitude = value;
              }
            }
          }
          found.push({
            noradId: elements.NORAD_CAT_ID,
            name: elements.OBJECT_NAME.trim(),
            start: new Date(lit.start),
            max: new Date(top.t),
            end: new Date(lit.end),
            startAzimuth: first.azimuth,
            maxElevation: peak.elevation,
            endAzimuth: last.azimuth,
            magnitude,
          });
          yield;
        }
      }
    } catch (error) {
      if (error !== UNPROPAGATED) throw error;
      return null;
    }
    return found;
  }
  const passes: SatellitePass[] = [];
  for (const night of dark) {
    const found = yield* passesIn(night.start, night.end, false);
    if (found !== null) {
      passes.push(...found);
      continue;
    }
    // A dark span's elevation is sampled whole before any of its passes is built, so the span where
    // SGP4 starts failing is searched again up to the last second it propagates. Nothing of the
    // span counts when SGP4 already fails at its start, or propagates again at its end.
    if (propagates(night.start) && !propagates(night.end)) {
      const [lastPropagated] = yield* narrowed(propagates, night.start, night.end, true);
      passes.push(...((yield* passesIn(night.start, lastPropagated, true)) ?? []));
    }
    return passes;
  }
  return passes;
}

function* search(
  elements: readonly SatelliteElements[],
  observer: Observer,
  options: PassSearchOptions,
): Work<SatellitePass[]> {
  const from = options.from.getTime();
  const to = from + (options.hours ?? PASS_HOURS) * HOUR_MS;
  // An invalid date or an empty window has no passes (and its sampling would never end).
  if (!(Number.isFinite(from) && Number.isFinite(to) && to > from)) return [];
  // The observer's dark spans, "observer sun altitude < -6 deg", once for every satellite. The
  // curve is the Sun's depth below the horizon, so its lowest point is the maximum narrowed.
  const dark = yield* spansAbove(
    (t) => -sunAltitudeDeg(observer, new Date(t)),
    (depth) => -depth < VISIBLE_SUN_LIMIT_DEG,
    from,
    to,
    SUN_STEP_MS,
  );
  const passes: SatellitePass[] = [];
  for (const row of elements) {
    const satrec = satrecFor(row);
    yield;
    if (satrec === null) continue;
    passes.push(...(yield* passesOf(row, satrec, observer, dark)));
  }
  return passes.sort((a, b) => a.start.getTime() - b.start.getTime() || a.noradId - b.noradId);
}

const now: () => number =
  typeof performance === 'object' && typeof performance.now === 'function'
    ? () => performance.now()
    : () => Date.now();

function abortError(): Error {
  const error = new Error('The pass search was aborted');
  error.name = 'AbortError';
  return error;
}

/** Runs `work` in slices of at most `budgetMs` (plus one step), freeing the event loop between. */
async function inSlices<T>(work: Work<T>, budgetMs: number, signal?: AbortSignal): Promise<T> {
  for (;;) {
    if (signal?.aborted) throw abortError();
    const sliceEnd = now() + budgetMs;
    do {
      const step = work.next();
      if (step.done) return step.value;
    } while (now() < sliceEnd);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/**
 * The visible passes of `elements` for the observer within the window, sorted by start, then by
 * catalogue number. Satellites that cannot be propagated at all are left out; one that stops
 * propagating part way (re-entry) keeps the passes it completed before then. Rejects with an Error
 * named 'AbortError' when `signal` aborts before the search ends.
 */
export async function visiblePasses(
  elements: readonly SatelliteElements[],
  observer: Observer,
  options: PassSearchOptions,
): Promise<SatellitePass[]> {
  return inSlices(
    search(elements, observer, options),
    options.sliceBudgetMs ?? SLICE_BUDGET_MS,
    options.signal,
  );
}
