/**
 * Standard magnitudes by catalogue number: the visual magnitude at 1000 km and full phase (phase
 * angle 0), each with where it comes from. Only rows with a published, citable value; everything
 * else has an unknown brightness. Mike McCants' qsmag file is not used: its licence is unknown.
 *
 * A value published at 1000 km and 50% illuminated (phase angle 90 deg) converts with the phase
 * function below: F(90 deg) = 1 / pi, so full phase is 2.5 log10(pi) = 1.243 magnitudes brighter.
 */
export const STANDARD_MAGNITUDES: Readonly<Record<number, { magnitude: number; source: string }>> =
  {
    // -1.8 - 2.5 * log10(pi) = -1.8 - 1.243 = -3.04
    25544: {
      magnitude: -1.8 - 2.5 * Math.log10(Math.PI),
      source:
        'Heavens-Above, ISS (ZARYA) satellite information, ' +
        'https://www.heavens-above.com/satinfo.aspx?satid=25544, accessed 2026-12-11: ' +
        '"Intrinsic brightness (Magnitude) -1.8 (at 1000km distance, 50% illuminated)"',
    },
  };

/** The standard magnitude of a satellite, or null when no cited value is known for it. */
export function standardMagnitude(noradId: number): number | null {
  const row = STANDARD_MAGNITUDES[noradId];
  return row === undefined ? null : row.magnitude;
}

/**
 * The apparent visual magnitude of a satellite of standard magnitude `standardMag` seen at
 * `rangeKm` and phase angle `phaseAngleDeg`, modelled as a diffuse (Lambertian) sphere:
 * m = standardMag + 5 log10(range / 1000 km) - 2.5 log10(F), with
 * F = (sin p + (pi - p) cos p) / pi, so F = 1 at full phase. F is the Lambertian sphere phase
 * function of Williams and McCue (1966), Eq. 5 with p = 1 in Romero-Colmenares et al., "Diffuse and
 * specular brightness models applied to LEO satellites", https://arxiv.org/abs/2603.21859,
 * rescaled from F0(0) = 2 / (3 pi) to 1. At a phase angle of 180 deg nothing lit faces the
 * observer and the magnitude is Infinity.
 */
export function apparentMagnitude(
  standardMag: number,
  rangeKm: number,
  phaseAngleDeg: number,
): number {
  const p = (phaseAngleDeg * Math.PI) / 180;
  const lit = (Math.sin(p) + (Math.PI - p) * Math.cos(p)) / Math.PI;
  if (!(lit > 0)) return Infinity;
  return standardMag + 5 * Math.log10(rangeKm / 1000) - 2.5 * Math.log10(lit);
}
