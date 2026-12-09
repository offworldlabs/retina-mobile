import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { useAuth } from '@/auth';

import { openLocationSettings } from '../location';
import type { AlertsView } from '../model';
import {
  backgroundAlertsSnapshot,
  dismissWithdrawn,
  refreshBackgroundAlerts,
  requestBackgroundPermission,
  startBackgroundAlerts,
  stopBackgroundAlerts,
  subscribeBackgroundAlerts,
  type StartRefusal,
} from './controller';

/**
 * Why the switch is off though the user did not turn it off: `refused`, the background permission
 * was not given when asked; `withdrawn`, it was taken away in the phone's settings, which stopped
 * the updates (told on one visit of the screen); `failed`, the system would not start them.
 */
export type BackgroundAlertsProblem = 'refused' | 'withdrawn' | 'failed';

/**
 * How turnOn went. `unavailable`: alerts are not on in live mode with the location allowed while
 * in use. `denied`: refused, and the system may ask again. `needs-settings`: refused, and only
 * the phone's settings can allow it now. `busy`: another change was still out.
 */
export type TurnOnResult =
  | { ok: true }
  | { ok: false; reason: 'busy' | 'unavailable' | 'denied' | 'needs-settings' | 'failed' };

export interface BackgroundAlerts {
  /** The location is sent while the app is closed: updates registered, permission held. */
  on: boolean;
  /** A request, a start or a stop is out, or nothing is read yet: the switch takes no tap. */
  busy: boolean;
  /** The switch can be offered: alerts on in live mode, the location allowed while in use. */
  available: boolean;
  problem: BackgroundAlertsProblem | null;
  /** Asks for the background permission, then starts the updates. Never rejects. */
  turnOn(): Promise<TurnOnResult>;
  /** Stops the updates. Never rejects. */
  turnOff(): Promise<void>;
  /** Opens this app's page in the phone's settings, where the background permission is set. */
  openSettings(): Promise<void>;
}

const UNAVAILABLE: readonly StartRefusal[] = ['signed-out', 'not-live', 'location-refused'];

/**
 * The switch for anomaly alerts while the app is closed, for the alert settings screen with its
 * `view`. Read when the screen opens and each time the app comes back, as the permission can
 * change in the phone's settings meanwhile. One change runs at a time.
 */
export function useBackgroundAlerts(view: AlertsView): BackgroundAlerts {
  const { state } = useAuth();
  const signedIn = state.status === 'signed-in';
  const snapshot = useSyncExternalStore(subscribeBackgroundAlerts, backgroundAlertsSnapshot);
  const available = signedIn && view.kind === 'ready' && view.sharing;
  const availableRef = useRef(available);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<'refused' | 'failed' | null>(null);

  useEffect(() => {
    availableRef.current = available;
  }, [available]);

  useEffect(() => {
    void refreshBackgroundAlerts();
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') void refreshBackgroundAlerts();
    });
    return () => {
      subscription.remove();
      dismissWithdrawn();
    };
  }, []);

  const run = async <T>(busyAnswer: T, task: () => Promise<T>): Promise<T> => {
    if (pending.current) return busyAnswer;
    pending.current = true;
    setBusy(true);
    setFailure(null);
    dismissWithdrawn();
    try {
      return await task();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const turnOn = () =>
    run<TurnOnResult>({ ok: false, reason: 'busy' }, async () => {
      if (!availableRef.current) return { ok: false, reason: 'unavailable' };
      const answer = await requestBackgroundPermission();
      if (answer !== 'granted') {
        setFailure('refused');
        return { ok: false, reason: answer };
      }
      // Alerts may have changed while the system asked.
      const started = await startBackgroundAlerts({ signedIn, live: availableRef.current });
      if (started.ok) return started;
      if (UNAVAILABLE.includes(started.reason)) return { ok: false, reason: 'unavailable' };
      if (started.reason === 'background-refused') {
        setFailure('refused');
        return { ok: false, reason: 'needs-settings' };
      }
      setFailure('failed');
      return { ok: false, reason: 'failed' };
    });

  const on = available && snapshot.on;
  return {
    on,
    busy: busy || !snapshot.known,
    available,
    problem: on ? null : (failure ?? (snapshot.withdrawn ? 'withdrawn' : null)),
    turnOn,
    turnOff: () => run(undefined, stopBackgroundAlerts),
    openSettings: openLocationSettings,
  };
}
