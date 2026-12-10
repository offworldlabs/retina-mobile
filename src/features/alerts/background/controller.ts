import * as Location from 'expo-location';

import { readLocationPermission } from '../location';

// Starts, stops and checks the location updates that keep anomaly alerts going while the app is
// closed. The registered updates are the only record that the user turned them on: they last
// across restarts and reboots until stopped here, and across app updates while expo-location's
// task consumer keeps its version. One that changes it drops the registration when the tasks
// are restored; nothing starts it again, and the switch shows off until the user turns it on.

/** The name the background location updates are registered and defined under. */
export const BACKGROUND_ALERTS_TASK = 'retina-alert-location';

/** How the background updates run: battery first, never continuous GPS. */
export const BACKGROUND_UPDATES: Location.LocationTaskOptions = {
  // About a kilometre on iOS and Android's balanced power: Wi-Fi and cell towers, not the GPS.
  accuracy: Location.Accuracy.Low,
  // A few per cent of an alert's range of tens of km, and about the move at which the iOS
  // significant-change service, which these updates start as well, wakes the app anyway.
  distanceInterval: 500,
  // Android only. A background app gets a few positions an hour whatever it asks, so this only
  // spaces them while the app is on screen. The default for this accuracy is 5 seconds.
  timeInterval: 300_000,
  pausesUpdatesAutomatically: true,
  showsBackgroundLocationIndicator: false,
  activityType: Location.ActivityType.Other,
};

/** What the account allows, as the app knows it: signed in, and alerts on in live mode. */
export type AlertsContext = { signedIn: boolean; live: boolean };

/** Why the background updates were not started. */
export type StartRefusal =
  'signed-out' | 'not-live' | 'location-refused' | 'background-refused' | 'failed';

export type StartResult = { ok: true } | { ok: false; reason: StartRefusal };

/** The answer to asking for the background permission. `needs-settings`: only Settings can now. */
export type BackgroundPermissionAnswer = 'granted' | 'denied' | 'needs-settings';

/**
 * What the switch shows. `on`: the updates are registered and the background permission is held.
 * `known`: read at least once. `withdrawn`: they were stopped because the permission went away,
 * and the screen has not told it yet.
 */
export type BackgroundAlertsSnapshot = { on: boolean; known: boolean; withdrawn: boolean };

let snapshot: BackgroundAlertsSnapshot = { on: false, known: false, withdrawn: false };
const listeners = new Set<() => void>();
let queue: Promise<unknown> = Promise.resolve();
const ignore = () => undefined;

function publish(change: Partial<BackgroundAlertsSnapshot>) {
  const next = { ...snapshot, ...change };
  if (
    next.on === snapshot.on &&
    next.known === snapshot.known &&
    next.withdrawn === snapshot.withdrawn
  ) {
    return;
  }
  snapshot = next;
  listeners.forEach((listener) => listener());
}

/** Calls `listener` whenever the snapshot changes; returns the unsubscribe. */
export function subscribeBackgroundAlerts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const backgroundAlertsSnapshot = (): BackgroundAlertsSnapshot => snapshot;

/** Marks the note about a withdrawn permission as told. */
export function dismissWithdrawn(): void {
  publish({ withdrawn: false });
}

// Registering, stopping and checking run one at a time, so a check cannot stop updates that a
// start made after it looked.
function serial<T>(operation: () => Promise<T>): Promise<T> {
  const result = queue.then(operation);
  queue = result.catch(ignore);
  return result;
}

// iOS reads While Using as "undetermined" again after a restart, so only the scope tells Always.
function holdsBackground(response: Location.LocationPermissionResponse): boolean {
  return response.ios
    ? response.ios.scope === 'always'
    : response.status === Location.PermissionStatus.GRANTED;
}

/**
 * Whether the app may use the location while it is closed: allowed while in use, and Always on
 * iOS or all the time on Android; null when the system could not be asked, which says nothing
 * about the permission. Never shows a prompt, never rejects.
 */
export async function readBackgroundPermission(): Promise<boolean | null> {
  try {
    const foreground = await Location.getForegroundPermissionsAsync();
    if (foreground.status !== Location.PermissionStatus.GRANTED) return false;
    return holdsBackground(await Location.getBackgroundPermissionsAsync());
  } catch {
    return null;
  }
}

/**
 * Asks for the location while the app is closed, once it is allowed while in use: the iOS Always
 * prompt, or on Android 11 and later the system's settings page, so the screen explains first.
 * Never rejects.
 */
export async function requestBackgroundPermission(): Promise<BackgroundPermissionAnswer> {
  if ((await readLocationPermission()) !== 'granted') return 'denied';
  let response: Location.LocationPermissionResponse;
  try {
    response = await Location.getBackgroundPermissionsAsync();
    if (!holdsBackground(response)) response = await Location.requestBackgroundPermissionsAsync();
  } catch {
    return (await readBackgroundPermission()) === true ? 'granted' : 'denied';
  }
  if (holdsBackground(response)) return 'granted';
  // iOS shows its Always prompt once per install, and Android stops opening its page after
  // refusals: from then on only the settings can grant it.
  return response.ios || !response.canAskAgain ? 'needs-settings' : 'denied';
}

async function registered(): Promise<boolean> {
  try {
    return (await Location.hasStartedLocationUpdatesAsync(BACKGROUND_ALERTS_TASK)) === true;
  } catch {
    return false;
  }
}

async function stopNow(): Promise<void> {
  try {
    if (await registered()) await Location.stopLocationUpdatesAsync(BACKGROUND_ALERTS_TASK);
  } catch {
    // Still registered: the next reconcile tries again.
  }
  publish({ on: false, known: true });
}

async function refusalOf({ signedIn, live }: AlertsContext): Promise<StartRefusal | null> {
  if (!signedIn) return 'signed-out';
  if (!live) return 'not-live';
  if ((await readLocationPermission()) !== 'granted') return 'location-refused';
  // iOS starts the updates with While Using alone, so Always is checked here.
  if ((await readBackgroundPermission()) !== true) return 'background-refused';
  return null;
}

/**
 * Registers the background updates when everything they need holds: signed in, alerts on in live
 * mode, the location allowed while in use and in the background. Never asks for a permission,
 * never rejects.
 */
export function startBackgroundAlerts(context: AlertsContext): Promise<StartResult> {
  return serial(async (): Promise<StartResult> => {
    const refusal = await refusalOf(context);
    if (refusal) return { ok: false, reason: refusal };
    try {
      await Location.startLocationUpdatesAsync(BACKGROUND_ALERTS_TASK, BACKGROUND_UPDATES);
    } catch {
      return { ok: false, reason: 'failed' };
    }
    publish({ on: true, known: true, withdrawn: false });
    return { ok: true };
  });
}

/** Stops the background updates when they run. Never rejects. */
export function stopBackgroundAlerts(): Promise<void> {
  return serial(stopNow);
}

/** Stops the background updates because the permission went away, which the screen then tells. */
export function stopForWithdrawnPermission(): Promise<void> {
  return serial(async () => {
    await stopNow();
    publish({ withdrawn: true });
  });
}

/**
 * Makes the registration match what the account and the phone allow now: updates left running
 * while signed out, with alerts off or fixed, or without the permission are stopped, and one
 * stopped for the permission alone is told once through `withdrawn`. Never starts anything,
 * never rejects.
 */
export function reconcileBackgroundAlerts(context: AlertsContext): Promise<void> {
  return serial(async () => {
    const wanted = context.signedIn && context.live;
    const held = (await registered()) ? (wanted ? await readBackgroundPermission() : false) : null;
    // Not registered, or a permission that could not be read: nothing to stop.
    if (held !== false) {
      publish({ on: held === true, known: true });
      return;
    }
    await stopNow();
    if (wanted) publish({ withdrawn: true });
  });
}

/** Reads whether the background updates run, for the switch. Changes nothing, never rejects. */
export function refreshBackgroundAlerts(): Promise<boolean> {
  return serial(async () => {
    const on = (await registered()) && (await readBackgroundPermission()) === true;
    publish({ on, known: true });
    return on;
  });
}
