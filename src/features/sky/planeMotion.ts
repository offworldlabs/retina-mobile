import { destination, lookAt } from './geometry';
import type { Observer, PlaneMark } from './types';

/** A plane is carried on this long past its position's time; after that it is held where it got to. */
const MAX_DEAD_RECKONING_MS = 15_000;

/** Whether carrying the plane on to `nowMs` would still change where it is seen. */
export function isMoving(plane: PlaneMark, nowMs: number): boolean {
  const { motion } = plane;
  return (
    motion !== null &&
    plane.altitudeM !== null &&
    nowMs - motion.positionAtMs < MAX_DEAD_RECKONING_MS &&
    (motion.speedMs !== 0 || (motion.verticalRateMs ?? 0) !== 0)
  );
}

/**
 * The plane at `nowMs`: its reported position carried on along its track at its ground speed, and
 * up or down at its vertical rate when that is known, for the time since the position was
 * captured, at most MAX_DEAD_RECKONING_MS and never backwards. Its look angles and range come from
 * the observer's place. A plane with no motion or no height is returned as it is.
 */
export function movedPlane(plane: PlaneMark, observer: Observer, nowMs: number): PlaneMark {
  const { motion, altitudeM } = plane;
  if (motion === null || altitudeM === null) return plane;
  const seconds = Math.min(Math.max(nowMs - motion.positionAtMs, 0), MAX_DEAD_RECKONING_MS) / 1000;
  const { lat, lon } = destination(motion, motion.trackDeg, motion.speedMs * seconds);
  const height = altitudeM + (motion.verticalRateMs ?? 0) * seconds;
  return { ...plane, ...lookAt(observer, { lat, lon, altitudeM: height }) };
}
