import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { alertSettingsQuery, queryClient, sendLiveLocation } from '@/api';
import { useAuth } from '@/auth';
import { useAppActive } from '@/features/map/useLiveAircraft';

import { reconcileBackgroundAlerts, stopBackgroundAlerts } from './background/controller';
import { liveLocationGate } from './background/sendGate';
import { setDraftPlace } from './draftPlace';
import { currentPlace, useLocationPermission, watchPlace } from './location';
import { alertsViewOf } from './model';
import { createLiveSharer, SHARING_LIMITS, type LiveSharer } from './sharing';

type Halt = 'conflict' | 'signed-out';

/**
 * Sends the phone's location to the server while alerts are on in "my location" mode and the
 * app is open. While it is closed only the background updates the user turned on send it, and
 * this keeps them in step: they stop at sign-out, at an account change, and whenever the app
 * finds alerts off, fixed, or the permission gone. It never asks for a permission: the settings
 * screen does.
 */
export function AlertLocationProvider({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const active = useAppActive();
  useBackgroundAlertsAccount(
    state.status === 'loading' ? undefined : state.status === 'signed-in' ? state.email : null,
    active,
  );
  return (
    <>
      {state.status === 'signed-in' && <LocationSharing key={state.email} email={state.email} />}
      {children}
    </>
  );
}

// Background updates belong to the account that turned them on. `email` is undefined while the
// session is restored, then null when signed out, which is also what a failed keychain read
// gives. Decided on screen only: while the app is off screen nothing is stopped or cleared.
// Never on unmount: the app's screen can go while its process, and the updates, live on.
function useBackgroundAlertsAccount(email: string | null | undefined, active: boolean) {
  const previous = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (email === undefined || !active) return;
    const accountChanged = typeof previous.current === 'string' && previous.current !== email;
    previous.current = email;
    if (email !== null && !accountChanged) return;
    void stopBackgroundAlerts();
    // The send times mirror the server's limits for that account.
    void liveLocationGate.clear();
  }, [email, active]);
}

// Keyed by the account, so everything here, the sharer included, ends with the sign-in.
function LocationSharing({ email }: { email: string }) {
  // The place held for the opt-in lasts as long as this sign-in, however often the settings screen
  // and the place picker come and go inside it, and is gone at sign-out and at an account change.
  useEffect(() => () => setDraftPlace(null), []);

  const active = useAppActive();
  const { permission } = useLocationPermission();
  const { data } = useQuery({ ...alertSettingsQuery(email), enabled: active });
  const view = alertsViewOf(data, permission);
  const sharing = active && view.kind === 'ready' && view.sharing;
  // Null until the settings are read: nothing is stopped on a guess.
  const live =
    view.kind === 'loading' ? null : view.kind === 'ready' && view.enabled && view.mode === 'live';

  useEffect(() => {
    if (active && live !== null) void reconcileBackgroundAlerts({ signedIn: true, live });
  }, [active, live, permission]);

  const haltRef = useRef<((reason: Halt) => void) | null>(null);
  // Made at the first session, and kept for its last sent position. The send limits are the
  // shared gate's, which the background updates go through too.
  const sharerRef = useRef<LiveSharer | null>(null);
  // Counts the sessions started again after a conflict.
  const [restarts, setRestarts] = useState(0);

  useEffect(() => {
    if (!sharing) return;
    const sharer = (sharerRef.current ??= createLiveSharer({
      send: sendLiveLocation,
      now: () => Date.now(),
      onHalt: (reason) => haltRef.current?.(reason),
      gate: liveLocationGate,
    }));
    sharer.reset();

    let over = false;
    let stopWatch: (() => void) | null = null;
    const offerFreshPlace = () => {
      void currentPlace().then((place) => {
        if (!over && place) void sharer.offer({ ...place, observedAtMs: Date.now() });
      });
    };
    // Neither an iPhone nor a still Android phone reports a fix without moving, so a phone that
    // stays put would never send its heartbeat. Twice per heartbeat, because the sharer counts
    // it from the end of the last send, and a tick exactly one heartbeat later falls just short.
    const heartbeat = setInterval(offerFreshPlace, SHARING_LIMITS.HEARTBEAT_MS / 2);
    // The watch may open with a cached fix the sharer refuses as too old, and then a phone that
    // stays put would wait for the first tick.
    offerFreshPlace();
    const end = () => {
      over = true;
      clearInterval(heartbeat);
      stopWatch?.();
      stopWatch = null;
    };

    void watchPlace((fix) => {
      if (!over) void sharer.offer(fix);
    }).then((stop) => {
      // The cleanup can run before the watch has started; then it is stopped the moment it has.
      if (over) stop();
      else stopWatch = stop;
    });

    haltRef.current = (reason) => {
      if (over) return;
      if (reason === 'signed-out') {
        end();
        return;
      }
      // The server says alerts are off or fixed. Read the settings again so the screen shows the
      // truth; a new session starts only if they still say to share. The sharer's own gap between
      // sends keeps a persistent mismatch from becoming a loop.
      void queryClient
        .invalidateQueries({ queryKey: alertSettingsQuery(email).queryKey, exact: true })
        .then(() => {
          if (!over) setRestarts((count) => count + 1);
        });
    };

    return () => {
      end();
      haltRef.current = null;
    };
  }, [sharing, email, restarts]);

  return null;
}
