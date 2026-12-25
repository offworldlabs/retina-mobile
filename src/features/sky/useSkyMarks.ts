import { useEffect, useMemo, useState } from 'react';

import { useAppActive } from '@/features/map/useLiveAircraft';

import type { BodyMark } from './bodies';
import { arrowHint, project, type ArrowHint } from './geometry';
import { objectTrackOf } from './objectTrack';
import { isMoving, movedPlane } from './planeMotion';
import type { CameraPointing, ObjectMark, Observer, PathPoint, PlaneMark, Viewport } from './types';
import { useAlertTrack } from './useAlertTrack';
import { useSkyAircraft } from './useSkyAircraft';

export const MAX_PLANES = 12;
/** The most satellites drawn at once, brightest first. */
export const MAX_SATELLITES = 12;
/** The most stars drawn at once, the brightest in view. The Moon and planets are not capped. */
export const MAX_STARS = 20;

const TICK_MS = 1_000;
// Planes are carried on to the current time this often (5 Hz) between the answers; no request.
const MOTION_TICK_MS = 200;

export type SkyMarks = {
  planes: PlaneMark[];
  object: ObjectMark | null;
  closestRangeM: number | null;
  planesNote: string | null;
  objectNote: string | null;
};

const nowMillis = () => Date.now();
const nowSeconds = () => Math.floor(nowMillis() / 1000);

/**
 * The current second, renewed every second while `running`. Nothing ticks otherwise, and the first
 * second after a start is read at once, since the stored one is as old as the pause.
 */
export function useNowSeconds(running: boolean): number {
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

/**
 * The current time in milliseconds, renewed every MOTION_TICK_MS while `active` with the app in
 * the foreground and some plane of `planes` still moving, so nothing ticks, or renders, when
 * nothing would change. It is read again at once for a new set of planes or after a pause, since
 * the stored time is as old as the last tick.
 */
function useMotionClock(planes: PlaneMark[], active: boolean): number {
  const foreground = useAppActive();
  const live = active && foreground;
  const [clock, setClock] = useState(() => ({ planes, live, nowMs: nowMillis() }));
  let current = clock;
  if (clock.planes !== planes || clock.live !== live) {
    current = { planes, live, nowMs: nowMillis() };
    setClock(current);
  }
  const running = live && planes.some((plane) => isMoving(plane, current.nowMs));

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(
      () => setClock((previous) => ({ ...previous, nowMs: nowMillis() })),
      MOTION_TICK_MS,
    );
    return () => clearInterval(timer);
  }, [running]);

  return current.nowMs;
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
 * position now and its path ahead. The planes are carried on along their tracks to the current
 * time 5 times a second, only while `active` and one is still moving, and the path is worked out
 * again once a second, only while `active` and an alert path is known; the result keeps its
 * identity while nothing it is built from changes.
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

  const nowMs = useMotionClock(aircraft.aircraft, active);

  const planes = useMemo(
    () =>
      aircraft.aircraft
        .map((plane) => (observer ? movedPlane(plane, observer, nowMs) : plane))
        .sort((a, b) => a.rangeM - b.rangeM),
    [aircraft.aircraft, observer, nowMs],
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
 * Brighter first: a known magnitude before an unknown one, the smaller magnitude first, and
 * otherwise the higher one first.
 */
function brighterFirst(a: BodyMark, b: BodyMark): number {
  if (a.magnitude !== null && b.magnitude !== null) {
    if (a.magnitude < b.magnitude) return -1;
    if (a.magnitude > b.magnitude) return 1;
  } else if (a.magnitude !== b.magnitude) {
    return a.magnitude === null ? 1 : -1;
  }
  return b.elevation - a.elevation;
}

/**
 * The bodies on screen, brightest first, with at most MAX_SATELLITES of the satellites and
 * MAX_STARS of the stars.
 */
function bodiesToDraw(inView: BodyMark[]): BodyMark[] {
  let satellites = 0;
  let stars = 0;
  return [...inView].sort(brighterFirst).filter((body) => {
    if (body.category === 'satellite') {
      satellites += 1;
      return satellites <= MAX_SATELLITES;
    }
    if (body.category === 'star') {
      stars += 1;
      return stars <= MAX_STARS;
    }
    return true;
  });
}

export type ViewSummary = {
  planesInView: number;
  /** The nearest planes on screen, at most MAX_PLANES. */
  drawn: PlaneMark[];
  satellitesInView: number;
  /** The bodies to draw, brightest first within each category. */
  bodies: BodyMark[];
  objectInView: boolean;
  hint: ArrowHint | null;
};

/**
 * How many planes and satellites are on screen, the nearest planes (`planes` is nearest first) and
 * the brightest bodies of those to draw, whether the object is on screen, and which way to turn
 * when it is not (no hint without an object).
 */
export function summariseView(
  planes: PlaneMark[],
  object: ObjectMark | null,
  bodies: readonly BodyMark[],
  pointing: CameraPointing,
  view: Viewport,
): ViewSummary {
  const inView = planes.filter((plane) => project(plane, pointing, view).inView);
  const bodiesInView = bodies.filter((body) => project(body, pointing, view).inView);
  const objectInView = object !== null && project(object, pointing, view).inView;
  return {
    planesInView: inView.length,
    drawn: inView.slice(0, MAX_PLANES),
    satellitesInView: bodiesInView.filter((body) => body.category === 'satellite').length,
    bodies: bodiesToDraw(bodiesInView),
    objectInView,
    hint: object !== null && !objectInView ? arrowHint(object, pointing) : null,
  };
}
