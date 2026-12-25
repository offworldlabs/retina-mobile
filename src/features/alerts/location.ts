import * as Location from 'expo-location';
import { useMemo, useSyncExternalStore } from 'react';
import { AppState, Linking } from 'react-native';

import type { LocationPermission } from './model';
import type { LiveFix } from './sharing';

// The phone's location for anomaly alerts: the permission, one fix, and a foreground watch. No
// location is kept or logged here. The updates that run while the app is closed are in
// background/.

/** A fix that takes longer than this is given up on. */
const PLACE_TIMEOUT_MS = 15_000;
const WATCH_OPTIONS = {
  accuracy: Location.Accuracy.Balanced,
  // Only Android honours the time interval; the distance interval holds on both systems.
  timeInterval: 30_000,
  distanceInterval: 50,
  // The app must not raise a system dialog of its own while it runs unattended.
  mayShowUserSettingsDialog: false,
};

const ignore = () => undefined;

/** Where the phone is, as one fix reports it. */
export type Place = { lat: number; lon: number; accuracyM: number | null };

function permissionOf(response: Location.LocationPermissionResponse): LocationPermission {
  if (response.status === Location.PermissionStatus.GRANTED) return 'granted';
  if (response.status === Location.PermissionStatus.UNDETERMINED) return 'unknown';
  return response.canAskAgain ? 'denied' : 'blocked';
}

// A read or request that could not be made answers null, so the caller can keep what it knew.
async function tryRead(): Promise<LocationPermission | null> {
  try {
    return permissionOf(await Location.getForegroundPermissionsAsync());
  } catch {
    return null;
  }
}

async function tryRequest(): Promise<LocationPermission | null> {
  try {
    const current = await tryRead();
    // The system shows its prompt only for a permission still open to ask.
    if (current === null || current === 'granted' || current === 'blocked') return current;
    return permissionOf(await Location.requestForegroundPermissionsAsync());
  } catch {
    return tryRead();
  }
}

/** Whether the app may read the location. Never shows the prompt, never rejects. */
export async function readLocationPermission(): Promise<LocationPermission> {
  return (await tryRead()) ?? 'unknown';
}

/** Asks for the location only when the system will show its prompt. Never rejects. */
export async function requestLocationPermission(): Promise<LocationPermission> {
  return (await tryRequest()) ?? 'unknown';
}

/**
 * One balanced fix of where the phone is, or null when there is none within 15 s or on any
 * failure, a missing permission included. Never asks for the permission.
 */
export function currentPlace(): Promise<Place | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (place: Place | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(place);
    };
    const timer = setTimeout(() => finish(null), PLACE_TIMEOUT_MS);
    Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
      mayShowUserSettingsDialog: false,
    }).then(
      ({ coords }) =>
        finish({ lat: coords.latitude, lon: coords.longitude, accuracyM: coords.accuracy ?? null }),
      () => finish(null),
    );
  });
}

/** Opens the phone's settings for this app. Never rejects. */
export async function openLocationSettings(): Promise<void> {
  try {
    await Linking.openSettings();
  } catch {
    // No settings page to open here; the screen still says what to change.
  }
}

/**
 * Hands every foreground fix to `onFix` until the returned function stops it. The function is
 * safe to call twice, and no fix is passed on after it. Never rejects: when the watch cannot
 * start, the function does nothing.
 */
export async function watchPlace(onFix: (fix: LiveFix) => void): Promise<() => void> {
  let stopped = false;
  try {
    const subscription = await Location.watchPositionAsync(
      WATCH_OPTIONS,
      ({ coords, timestamp }) => {
        if (stopped) return;
        onFix({
          lat: coords.latitude,
          lon: coords.longitude,
          accuracyM: coords.accuracy ?? null,
          observedAtMs: timestamp,
        });
      },
    );
    return () => {
      if (stopped) return;
      stopped = true;
      try {
        subscription.remove();
      } catch {
        // Already gone natively.
      }
    };
  } catch {
    return ignore;
  }
}

// One answer for the whole app, so a request made on the settings screen reaches the root
// provider at once. With no hook mounted nothing watches the system, so nothing is known.
let current: LocationPermission = 'unknown';
let reads = 0;
const listeners = new Set<() => void>();
let appStateSubscription: { remove(): void } | null = null;

function publish(next: LocationPermission) {
  if (next === current) return;
  current = next;
  listeners.forEach((listener) => listener());
}

// The latest read wins: an older one still in flight is dropped when it answers.
async function refresh(): Promise<void> {
  reads += 1;
  const run = reads;
  const next = await tryRead();
  if (run === reads && next !== null) publish(next);
}

// The owner's answer beats a read that started while the prompt was up.
async function request(): Promise<LocationPermission> {
  const next = await tryRequest();
  reads += 1;
  if (next !== null) publish(next);
  return next ?? current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    appStateSubscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') void refresh();
    });
    void refresh();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    appStateSubscription?.remove();
    appStateSubscription = null;
    reads += 1;
    current = 'unknown';
  };
}

/**
 * The location permission, shared by every screen that uses it. Read when first used and each
 * time the app comes back to the foreground; `request` is the only call that can show the prompt.
 */
export function useLocationPermission(): {
  permission: LocationPermission;
  request(): Promise<LocationPermission>;
  refresh(): Promise<void>;
} {
  const permission = useSyncExternalStore(subscribe, () => current);
  return useMemo(() => ({ permission, request, refresh }), [permission]);
}
