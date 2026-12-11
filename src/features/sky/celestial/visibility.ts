/**
 * When a Moon, planet or star is worth showing: above the horizon and bright enough for how dark
 * the sky is. The sky's darkness comes from the sun's geometric altitude in degrees, not corrected
 * for refraction, which is how the twilight limits are defined.
 */

/** Sun altitude at and above which it is day: the sun's upper limb is on or over the horizon. */
export const DAYLIGHT_SUN_ALT_DEG = -0.833;
/** Sun altitude where civil twilight ends and nautical twilight begins. */
export const CIVIL_TWILIGHT_END_SUN_ALT_DEG = -6;
/** Sun altitude where nautical twilight ends; below it the sky is dark. */
export const NAUTICAL_TWILIGHT_END_SUN_ALT_DEG = -12;

/** Faintest magnitude shown in civil twilight: only the Moon, Venus, Jupiter and the like. */
export const CIVIL_TWILIGHT_MAGNITUDE_LIMIT = -1.0;
/** Faintest magnitude shown in nautical twilight. */
export const NAUTICAL_TWILIGHT_MAGNITUDE_LIMIT = 1.5;
/** Faintest magnitude shown in a dark sky: the bundled star list's own cutoff. */
export const DARK_SKY_MAGNITUDE_LIMIT = 3.0;

/** The faintest magnitude worth showing at this sun altitude, or null in daylight (show nothing). */
export function magnitudeLimit(sunAltDeg: number): number | null {
  if (sunAltDeg >= DAYLIGHT_SUN_ALT_DEG) return null;
  if (sunAltDeg >= CIVIL_TWILIGHT_END_SUN_ALT_DEG) return CIVIL_TWILIGHT_MAGNITUDE_LIMIT;
  if (sunAltDeg >= NAUTICAL_TWILIGHT_END_SUN_ALT_DEG) return NAUTICAL_TWILIGHT_MAGNITUDE_LIMIT;
  return DARK_SKY_MAGNITUDE_LIMIT;
}

/** True when an object at this elevation and magnitude can be seen with the sun at this altitude. */
export function isVisible(elevationDeg: number, magnitude: number, sunAltDeg: number): boolean {
  const limit = magnitudeLimit(sunAltDeg);
  return limit !== null && elevationDeg > 0 && magnitude <= limit;
}
