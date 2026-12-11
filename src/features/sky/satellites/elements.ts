import { json2satrec, SatRecError, type SatRec } from 'satellite.js';

/**
 * One satellite's orbital elements as the sky satellites route sends them: CelesTrak's OMM keys,
 * typed as in its FORMAT=json. EPOCH is ISO 8601 without a zone and means UTC.
 */
export interface SatelliteElements {
  OBJECT_NAME: string;
  OBJECT_ID: string;
  EPOCH: string;
  MEAN_MOTION: number;
  ECCENTRICITY: number;
  INCLINATION: number;
  RA_OF_ASC_NODE: number;
  ARG_OF_PERICENTER: number;
  MEAN_ANOMALY: number;
  EPHEMERIS_TYPE: number;
  CLASSIFICATION_TYPE: string;
  NORAD_CAT_ID: number;
  ELEMENT_SET_NO: number;
  REV_AT_EPOCH: number;
  BSTAR: number;
  MEAN_MOTION_DOT: number;
  MEAN_MOTION_DDOT: number;
}

// One entry per catalogue number, replaced when its element set's epoch changes, so the refreshes
// every two hours replace entries instead of adding to them.
const built = new Map<number, { epoch: string; satrec: SatRec | null }>();

function build(elements: SatelliteElements): SatRec | null {
  // json2satrec reads only the orbit keys. Its OMM type allows EPHEMERIS_TYPE 0 alone (SGP4, the
  // one theory it implements) and CLASSIFICATION_TYPE 'U' | 'C', so neither is passed to it, and
  // an element set of another ephemeris type is refused here instead of being propagated wrongly.
  const { EPHEMERIS_TYPE, CLASSIFICATION_TYPE, ...orbit } = elements;
  if (EPHEMERIS_TYPE !== 0) return null;
  try {
    const satrec = json2satrec(orbit);
    return satrec.error === SatRecError.None ? satrec : null;
  } catch {
    return null;
  }
}

/**
 * The SGP4 record of an element set, built once per catalogue number and epoch. Null when the
 * elements cannot be propagated: json2satrec throws, or reports an error at the epoch.
 */
export function satrecFor(elements: SatelliteElements): SatRec | null {
  const known = built.get(elements.NORAD_CAT_ID);
  if (known !== undefined && known.epoch === elements.EPOCH) return known.satrec;
  const satrec = build(elements);
  built.set(elements.NORAD_CAT_ID, { epoch: elements.EPOCH, satrec });
  return satrec;
}
