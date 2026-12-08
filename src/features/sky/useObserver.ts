import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  currentPlace,
  readLocationPermission,
  requestLocationPermission,
} from '@/features/alerts/location';

import type { Observer } from './types';

export type ObserverStatus = 'locating' | 'ready' | 'denied' | 'blocked' | 'unavailable';

type ObserverState = { status: ObserverStatus; observer: Observer | null };

const LOCATING: ObserverState = { status: 'locating', observer: null };
const WATCH_OPTIONS = {
  accuracy: Location.Accuracy.Balanced,
  // Only Android honours the time interval; the distance interval holds on both systems.
  timeInterval: 30_000,
  distanceInterval: 100,
  // The app must not raise a system dialog of its own while the view is open.
  mayShowUserSettingsDialog: false,
};

// The place is kept when the view goes inactive, so coming back shows it while a new fix is taken.
const keepPlace = (previous: ObserverState) => (previous.observer ? previous : LOCATING);

// A prompt that is already showing is shared, not asked again.
let asking: ReturnType<typeof requestLocationPermission> | null = null;
function askOnce() {
  if (!asking) {
    const pending = requestLocationPermission().finally(() => {
      if (asking === pending) asking = null;
    });
    asking = pending;
  }
  return asking;
}

function stop(subscription: Location.LocationSubscription | null): void {
  try {
    subscription?.remove();
  } catch {
    // Already gone natively.
  }
}

/**
 * The phone's place for the sky view, while `active`: the permission (asked only when still
 * undetermined), one fix, then a foreground watch that keeps the place current. The place lives
 * in this state alone: it is never stored, logged or sent from here. Inactive, nothing runs and
 * nothing is shown; the last place is held until the hook unmounts, for the next time it is active.
 */
export function useObserver(active: boolean): ObserverState & { request: () => Promise<void> } {
  const [state, setState] = useState(LOCATING);
  const askAgain = useRef<() => Promise<void>>(() => Promise.resolve());

  useEffect(() => {
    if (!active) return;
    let open = true;
    // Each run supersedes the one before; a continuation of an older run changes nothing.
    let newest = 0;
    let watch: Location.LocationSubscription | null = null;

    const run = async (ask: boolean) => {
      const mine = ++newest;
      const current = () => open && mine === newest;
      stop(watch);
      watch = null;
      let permission = ask ? await askOnce() : await readLocationPermission();
      if (!current()) return;
      // Opening the view is the one moment this asks, and only for a permission still undecided.
      if (!ask && permission === 'unknown') {
        permission = await askOnce();
        if (!current()) return;
      }
      if (permission !== 'granted') {
        setState({ status: permission === 'unknown' ? 'unavailable' : permission, observer: null });
        return;
      }
      setState(keepPlace);
      const place = await currentPlace();
      if (!current()) return;
      if (!place) {
        setState({ status: 'unavailable', observer: null });
        return;
      }
      setState({ status: 'ready', observer: { lat: place.lat, lon: place.lon } });
      let subscription: Location.LocationSubscription;
      try {
        subscription = await Location.watchPositionAsync(WATCH_OPTIONS, ({ coords }) => {
          if (!current()) return;
          setState({
            status: 'ready',
            observer: { lat: coords.latitude, lon: coords.longitude },
          });
        });
      } catch {
        // Without a watch the one fix stays.
        return;
      }
      if (current()) watch = subscription;
      else stop(subscription);
    };

    askAgain.current = () => run(true);
    void run(false);
    return () => {
      open = false;
      askAgain.current = () => Promise.resolve();
      stop(watch);
      watch = null;
      setState(keepPlace);
    };
  }, [active]);

  const request = useCallback(() => askAgain.current(), []);
  const { status, observer } = active ? state : LOCATING;
  return { status, observer, request };
}
