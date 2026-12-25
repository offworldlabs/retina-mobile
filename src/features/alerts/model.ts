import type { AlertSettings, AlertSettingsChange } from '@/api/anomalyAlerts';

import type { DraftPlace } from './draftPlace';

// What the anomaly alert settings screen shows, decided here from the server's settings and the
// phone's location permission, so the screen holds no rules of its own.

/**
 * Whether the app may read the phone's location. `unknown`: never asked. `denied`: refused, but
 * the system will ask again. `blocked`: refused and the system will not ask again, so only the
 * phone's settings can change it.
 */
export type LocationPermission = 'unknown' | 'granted' | 'denied' | 'blocked';

type AlertMode = AlertSettings['mode'];

export interface ReadyAlertsView {
  kind: 'ready';
  /** Only ever the server's field: alerts are off until the user opts in. */
  enabled: boolean;
  mode: AlertMode;
  /** The fixed place: the saved one, whatever the mode, or while alerts are off the one held here. */
  place: { lat: number; lon: number } | null;
  /** `place` is held on this phone only: the server keeps a place only for alerts that are on. */
  placeHeld: boolean;
  /** The distance limit in km; null is the server's maximum. */
  rangeKm: number | null;
  maxRangeKm: number;
  /** When the server last had the phone's location, in epoch milliseconds. */
  lastSentAt: number | null;
  permission: LocationPermission;
  /** The phone is sending its location: alerts on, live mode, location allowed. */
  sharing: boolean;
  /** Turning on, or picking live, would show the system's permission prompt. */
  asksPermission: boolean;
  /** Why alerts cannot be turned on yet; null when they can. */
  turnOnBlock: 'permission-blocked' | 'no-place' | null;
}

export type AlertsView = { kind: 'loading' } | { kind: 'unavailable' } | ReadyAlertsView;

export function alertsViewOf(
  settings: AlertSettings | undefined,
  permission: LocationPermission,
  draft: DraftPlace | null = null,
): AlertsView {
  if (!settings) return { kind: 'loading' };
  if (settings.available === false) return { kind: 'unavailable' };
  const { enabled, mode } = settings;
  // The server drops a place sent while alerts are off, so one chosen then waits on the phone.
  const held = !enabled && !settings.fixed_location ? draft : null;
  const place = settings.fixed_location ?? held;
  const live = mode === 'live';
  return {
    kind: 'ready',
    enabled,
    mode,
    place,
    placeHeld: held !== null,
    rangeKm: settings.max_distance_km,
    maxRangeKm: settings.max_range_km,
    lastSentAt: settings.live_location_at === null ? null : settings.live_location_at * 1000,
    permission,
    sharing: enabled && live && permission === 'granted',
    asksPermission: live && (permission === 'unknown' || permission === 'denied'),
    turnOnBlock:
      live && permission === 'blocked' ? 'permission-blocked' : !live && !place ? 'no-place' : null,
  };
}

/**
 * The one change that turns alerts on in the current mode, or null while something blocks it. A
 * fixed place goes with it: the server keeps a place only together with turning alerts on.
 */
export function turnOnChange(view: ReadyAlertsView): AlertSettingsChange | null {
  if (view.turnOnBlock !== null) return null;
  const { mode, place } = view;
  return mode === 'fixed' && place
    ? { enabled: true, mode, fixed_location: { lat: place.lat, lon: place.lon } }
    : { enabled: true, mode };
}

const RANGE_NOT_POSITIVE = 'Enter a distance above 0 km.';
// Plain digits with one decimal mark, a point or a comma: no signs, exponents or hex.
const DECIMAL = /^(\d+[.,]?\d*|[.,]\d+)$/;

/**
 * The distance limit typed in the field: null for an empty field (the server's maximum), else
 * the km rounded to 2 decimals, or why it cannot be used. Checked after rounding, so a value
 * that is sent is one the server accepts.
 */
export function parseRangeKm(
  text: string,
  maxRangeKm: number,
): { ok: true; value: number | null } | { ok: false; message: string } {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, value: null };
  const value = DECIMAL.test(trimmed)
    ? Math.round(Number(trimmed.replace(',', '.')) * 100) / 100
    : NaN;
  if (!(Number.isFinite(value) && value > 0)) return { ok: false, message: RANGE_NOT_POSITIVE };
  if (value > maxRangeKm) return { ok: false, message: `Enter ${maxRangeKm} km or less.` };
  return { ok: true, value };
}

// A coordinate that rounds to zero is shown without a sign.
const coordinateText = (value: number): string => value.toFixed(3).replace(/^-(0\.0+)$/, '$1');

/** A place as plain text for the screen and VoiceOver: "lat, lon" to 3 decimals, minus signs kept. */
export function placeText(place: { lat: number; lon: number }): string {
  return `${coordinateText(place.lat)}, ${coordinateText(place.lon)}`;
}

/** The one line the Account tab shows for alerts. */
export function summaryOf(view: AlertsView): string {
  if (view.kind === 'loading') return '';
  if (view.kind === 'unavailable') return 'Not available on this server';
  if (!view.enabled) return 'Off';
  return view.mode === 'live' ? 'On, my location' : 'On, fixed place';
}

/** What the server does with the location, worded as it does it. */
export const LOCATION_USE_TEXT: Record<AlertMode, string> = {
  live:
    'Your location is used to check for anomalous objects near you. It is sent while the app ' +
    "is open and, when 'Alert me when the app is closed' is on, also while it is closed. It is " +
    'deleted after 6 hours without an update, when you turn alerts off, when you sign out and ' +
    'when you delete your account. If your phone is offline when you sign out, the 6 hours ' +
    'apply.',
  fixed:
    'Your fixed place is used to check for anomalous objects near it. It is kept until you ' +
    'change it, turn alerts off or delete your account.',
};

/** The store's prominent disclosure, shown before the system asks for the location for alerts. */
export const LOCATION_DISCLOSURE = {
  title: 'Location for anomaly alerts',
  text:
    'RETINA collects location data to alert you to anomalous objects near you, even when the app ' +
    'is closed or not in use. While the app is closed, it does so only if you also turn on ' +
    "'Alert me when the app is closed'.",
} as const;

/** The line under the switch for alerts while the app is closed. */
export const BACKGROUND_USE_TEXT = {
  android: 'Also sends your location while the app is closed.',
  ios:
    'Also sends your location while the app is closed. iOS decides when to wake the app, so if ' +
    'you swipe it away, alerts may stop until you open it again.',
} as const;

export const BACKGROUND_ASK_TITLE = 'Location while the app is closed';

/**
 * The Android dialog before the background permission. It repeats the disclosure, because the
 * location may have been allowed before without one, for the sky view. The step depends on the
 * version: 11 and above open a settings page, 10 asks in a dialog, and below that the location
 * permission already covers it.
 */
export function backgroundAskAndroid(version: number | string): string {
  const api = Number(version);
  const step =
    api >= 30
      ? "Android will open its settings: choose 'Allow all the time'."
      : api === 29
        ? "Android will ask: choose 'Allow all the time'."
        : null;
  return [
    'RETINA collects location data to alert you to anomalous objects near you, even when the ' +
      'app is closed or not in use.',
    'Android allows only a few updates an hour, and on some phones swiping the app away stops ' +
      'them until you open the app again.',
    step,
  ]
    .filter(Boolean)
    .join(' ');
}

/** Why the switch is off though the user did not turn it off, and what to do. */
export const BACKGROUND_NOTES = {
  refused:
    "Location access while the app is closed wasn't allowed, so the switch stays off. You can " +
    "allow it in your phone's settings.",
  withdrawn: 'Location access while the app is closed is no longer allowed, so the switch is off.',
  failed: "Couldn't turn this on. Try again.",
} as const;
