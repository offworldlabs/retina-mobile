import { useMemo, useState } from 'react';

import { balloonMarksAt } from './balloons/balloonMarks';
import { useBalloons } from './balloons/useBalloons';
import type { BodyMark, BodySource } from './bodies';
import { celestialMarksAt } from './celestial/celestial';
import { launchMarksAt } from './launches/launchMarks';
import { useLaunches } from './launches/useLaunches';
import { satelliteMarksAt } from './satellites/satelliteMarks';
import { sunAltitudeDeg } from './satellites/sun';
import type { Observer } from './types';
import { useSatellites } from './useSatellites';
import { useNowSeconds } from './useSkyMarks';

export type SkyBodies = {
  marks: readonly BodyMark[];
  notes: readonly { source: string; text: string }[];
};

/** What every body source is given each second: the place, whether the view is on, the moment. */
type SourceInput = {
  observer: Observer | null;
  active: boolean;
  at: Date;
  /** The Sun's altitude for the observer at `at`; null without an observer or while inactive. */
  sunAltDeg: number | null;
};

/** Each source's name, as its notes are keyed, with what it answered. */
type Answers = readonly (readonly [string, BodySource])[];

const NO_MARKS: readonly BodyMark[] = [];

/**
 * The satellites visible now, from the element sets the server keeps, with no note while the
 * server has them switched off, as for every other source.
 */
function useSatelliteSource({ observer, active, at, sunAltDeg }: SourceInput): BodySource {
  // The server's switch is read while the view is on, as the balloons and the launches read it.
  const { elements, note } = useSatellites(active, active);
  const marks = useMemo(() => {
    if (observer === null || sunAltDeg === null) return NO_MARKS;
    const visible = satelliteMarksAt(elements, observer, at, sunAltDeg);
    // By day nothing is visible: the same empty list every second leaves the view as it is.
    return visible.length === 0 ? NO_MARKS : visible;
  }, [elements, observer, at, sunAltDeg]);
  return useMemo(() => ({ marks, note }), [marks, note]);
}

/** The weather balloons above the horizon, from the last positions the server reported. */
function useBalloonSource({ observer, active, at }: SourceInput): BodySource {
  const { balloons, attribution, note } = useBalloons(observer, active);
  const marks = useMemo(() => {
    if (!active || observer === null || attribution === null) return NO_MARKS;
    const visible = balloonMarksAt(balloons, attribution, observer, at);
    return visible.length === 0 ? NO_MARKS : visible;
  }, [active, balloons, attribution, observer, at]);
  return useMemo(() => ({ marks, note }), [marks, note]);
}

/** The rocket launches near enough, and soon or recent enough, to look up for. */
function useLaunchSource({ observer, active, at }: SourceInput): BodySource {
  const { launches, note } = useLaunches(active);
  const marks = useMemo(() => {
    if (!active || observer === null) return NO_MARKS;
    const visible = launchMarksAt(launches, observer, at);
    return visible.length === 0 ? NO_MARKS : visible;
  }, [active, launches, observer, at]);
  return useMemo(() => ({ marks, note }), [marks, note]);
}

/** The Moon, the planets and the bright stars the sky is dark enough to show, worked out here. */
function useCelestialSource({ observer, at, sunAltDeg }: SourceInput): BodySource {
  const marks = useMemo(() => {
    if (observer === null || sunAltDeg === null) return NO_MARKS;
    const visible = celestialMarksAt(observer, at, sunAltDeg);
    // By day nothing is visible: the same empty list every second leaves the view as it is.
    return visible.length === 0 ? NO_MARKS : visible;
  }, [observer, at, sunAltDeg]);
  return useMemo(() => ({ marks, note: null }), [marks]);
}

function mergedOf(answers: Answers): SkyBodies {
  return {
    marks: answers.flatMap(([, source]) => source.marks),
    notes: answers.flatMap(([name, { note }]) =>
      note === null ? [] : [{ source: name, text: note }],
    ),
  };
}

/** Every source's marks and notes together, the same object until some source answers anew. */
function useMerged(answers: Answers): SkyBodies {
  const [held, setHeld] = useState(() => ({ answers, bodies: mergedOf(answers) }));
  if (answers.every(([, source], index) => source === held.answers[index][1])) return held.bodies;
  const next = { answers, bodies: mergedOf(answers) };
  setHeld(next);
  return next.bodies;
}

/**
 * The bodies the sky view labels, from every source, and each source's note. A clock renews the
 * moment every second only while `active`; nothing ticks or propagates otherwise, and there are no
 * marks. The Sun's altitude is worked out once per second and handed to every source. The result
 * keeps its identity while no source's answer changes.
 */
export function useSkyBodies(observer: Observer | null, active: boolean): SkyBodies {
  const nowS = useNowSeconds(active);
  const at = useMemo(() => new Date(nowS * 1000), [nowS]);
  const sunAltDeg = useMemo(
    () => (active && observer !== null ? sunAltitudeDeg(observer, at) : null),
    [active, observer, at],
  );

  const input: SourceInput = { observer, active, at, sunAltDeg };
  // Every body source, one line each, all given the same input. The hooks are called here, in
  // the same order on every render, not from a loop.
  const answers: Answers = [
    ['satellites', useSatelliteSource(input)],
    ['balloons', useBalloonSource(input)],
    ['launches', useLaunchSource(input)],
    ['celestial', useCelestialSource(input)],
  ];
  return useMerged(answers);
}
