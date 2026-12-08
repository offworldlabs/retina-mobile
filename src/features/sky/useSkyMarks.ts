import { useEffect, useMemo, useState } from 'react';

import { arrowHint, project, type ArrowHint } from './geometry';
import { objectTrackOf } from './objectTrack';
import type { CameraPointing, ObjectMark, Observer, PathPoint, PlaneMark, Viewport } from './types';
import { useAlertTrack } from './useAlertTrack';
import { useSkyAircraft } from './useSkyAircraft';

export const MAX_PLANES = 12;

const TICK_MS = 1_000;

export type SkyMarks = {
  planes: PlaneMark[];
  object: ObjectMark | null;
  closestRangeM: number | null;
  planesNote: string | null;
  objectNote: string | null;
};

const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * The current second, renewed every second while `running`. Nothing ticks otherwise, and the first
 * second after a start is read at once, since the stored one is as old as the pause.
 */
function useNowSeconds(running: boolean): number {
  const [clock, setClock] = useState(() => ({ running, nowS: nowSeconds() }));
  let current = clock;
  if (clock.running !== running) {
    current = { running, nowS: nowSeconds() };
    setClock(current);
  }

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setClock({ running: true, nowS: nowSeconds() }), TICK_MS);
    return () => clearInterval(timer);
  }, [running]);

  return current.nowS;
}

type Tracked = { object: ObjectMark | null; closestRangeM: number | null };
const NOTHING: Tracked = { object: null, closestRangeM: null };

function trackedOf(
  path: PathPoint[] | null,
  observer: Observer | null,
  alertId: string | null,
  objectId: string | null,
  nowS: number,
): Tracked {
  if (path === null || observer === null || alertId === null) return NOTHING;
  const { now, ahead, closest, secondsToClosest, passed } = objectTrackOf(path, observer, nowS);
  return {
    object:
      now === null || passed
        ? null
        : {
            kind: 'object',
            id: objectId ?? alertId,
            azimuth: now.azimuth,
            elevation: now.elevation,
            rangeM: now.rangeM,
            secondsToClosest,
            path: ahead,
          },
    closestRangeM: ahead.length > 0 ? (closest?.rangeM ?? null) : null,
  };
}

/**
 * What the sky view labels: every aircraft, nearest first, and, for an alert, the object with its
 * position now and its path ahead. The path is worked out again once a second, only while `active`
 * and an alert path is known; the result keeps its identity while nothing it is built from changes.
 */
export function useSkyMarks(
  observer: Observer | null,
  active: boolean,
  alertId: string | null,
): SkyMarks {
  const aircraft = useSkyAircraft(observer, active);
  const alert = useAlertTrack(alertId, active);
  const path = alert.status === 'ready' ? alert.path : null;
  const nowS = useNowSeconds(active && path !== null);

  const planes = useMemo(
    () => [...aircraft.aircraft].sort((a, b) => a.rangeM - b.rangeM),
    [aircraft.aircraft],
  );
  const tracked = useMemo(
    () => trackedOf(path, observer, alertId, alert.objectId, nowS),
    [path, observer, alertId, alert.objectId, nowS],
  );

  return useMemo(
    () => ({
      planes,
      object: tracked.object,
      closestRangeM: tracked.closestRangeM,
      planesNote: aircraft.note,
      objectNote: alert.note,
    }),
    [planes, tracked, aircraft.note, alert.note],
  );
}

/**
 * How many planes are on screen and the nearest of those to draw (`planes` is nearest first),
 * whether the object is on screen, and which way to turn when it is not (no hint without an
 * object).
 */
export function summariseView(
  planes: PlaneMark[],
  object: ObjectMark | null,
  pointing: CameraPointing,
  view: Viewport,
): { planesInView: number; drawn: PlaneMark[]; objectInView: boolean; hint: ArrowHint | null } {
  const inView = planes.filter((plane) => project(plane, pointing, view).inView);
  const objectInView = object !== null && project(object, pointing, view).inView;
  return {
    planesInView: inView.length,
    drawn: inView.slice(0, MAX_PLANES),
    objectInView,
    hint: object !== null && !objectInView ? arrowHint(object, pointing) : null,
  };
}
