/** Whether a weather balloon is going up, coming down, or holding its height. */
export type BalloonClimb = 'rising' | 'falling' | 'level';

// A radiosonde climbs at about 5 m/s and falls faster than that once its balloon bursts, while the
// vertical speed from its GPS jitters well under 1 m/s around zero. Beyond +-1 m/s is a real climb
// or fall; anything inside it reads as level.
const CLIMB_LIMIT_MS = 1.0;
const MINUTE_MS = 60_000;

/** A speed to one decimal, halves rounded up. */
const tenths = (value: number) => (Math.round(value * 10) / 10).toFixed(1);

/** A balloon's height above sea level in km to one decimal: 20000 -> '20.0 km', 850 -> '0.9 km'. */
export function balloonHeightText(altM: number): string {
  // Whole hundreds of metres first: 850 / 1000 is just below 0.85 in binary and would round down.
  return `${(Math.round(altM / 100) / 10).toFixed(1)} km`;
}

/** Rising or falling beyond the GPS noise, otherwise level; null when the speed is not reported. */
export function balloonClimb(velVMs: number | null): BalloonClimb | null {
  if (velVMs === null || !Number.isFinite(velVMs)) return null;
  if (velVMs > CLIMB_LIMIT_MS) return 'rising';
  if (velVMs < -CLIMB_LIMIT_MS) return 'falling';
  return 'level';
}

/** 'rising at 5.1 m/s', 'falling at 12.0 m/s', 'level', or 'unknown' when not reported. */
export function balloonClimbText(velVMs: number | null): string {
  const climb = balloonClimb(velVMs);
  if (velVMs === null || climb === null) return 'unknown';
  return climb === 'level' ? 'level' : `${climb} at ${tenths(Math.abs(velVMs))} m/s`;
}

/** How long ago a balloon sent its position: 'just now', '7 min ago', or 'unknown'. */
export function reportAgeText(time: string, at: Date): string {
  const minutes = Math.floor((at.getTime() - Date.parse(time)) / MINUTE_MS);
  if (Number.isNaN(minutes)) return 'unknown';
  // A report stamped a little ahead of the phone's clock is as fresh as one sent this moment.
  return minutes < 1 ? 'just now' : `${minutes} min ago`;
}
