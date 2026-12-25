import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import {
  alertSettingsQuery,
  updateAlertSettings,
  type AlertSettings,
  type AlertSettingsChange,
} from '@/api';
import { errorTextOf } from '@/features/account/model';
import { useOptimisticSave } from '@/features/notifications';

import { getDraftPlace, setDraftPlace, useDraftPlace, type DraftPlace } from './draftPlace';
import { currentPlace, useLocationPermission } from './location';
import {
  alertsViewOf,
  LOCATION_DISCLOSURE,
  turnOnChange,
  type LocationPermission,
  type ReadyAlertsView,
} from './model';
import { useAskFirst } from './useAskFirst';

/** Where a failed write is told: under the switch, in the Where from card, or at the distance. */
export type Area = 'switch' | 'where' | 'range';

export type Problem = { area: Area; text: string };

const LOCATION_FAILED = "Couldn't get your location. Try again.";

// The system shows its prompt only for a permission it will still ask about.
const askable = (permission: LocationPermission) =>
  permission === 'unknown' || permission === 'denied';

const readyOf = (
  settings: AlertSettings,
  permission: LocationPermission,
  draft: DraftPlace | null,
): ReadyAlertsView | null => {
  const view = alertsViewOf(settings, permission, draft);
  return view.kind === 'ready' ? view : null;
};

const withFields = (fields: Partial<AlertSettings>) => (current: AlertSettings) => ({
  ...current,
  ...fields,
});

/**
 * What the alert controls do. Every write runs one at a time: while a permission prompt or the
 * dialog before it, a location fix or a save is pending, `busy` is true and a second call is
 * dropped. The cache ends as the server's answer, or as it was when the save fails. Turning alerts
 * on and going live show only with the server's answer: the location watch starts from the same
 * cache entry.
 */
export function useAlertActions(email: string, settings: AlertSettings) {
  const { queryKey } = alertSettingsQuery(email);
  const queryClient = useQueryClient();
  const { permission, request } = useLocationPermission();
  const askFirst = useAskFirst();
  const { save } = useOptimisticSave<AlertSettings>(queryKey);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  // The answer of a permission request that was not a yes; shown until the next action.
  const [refusal, setRefusal] = useState<LocationPermission | null>(null);
  // "A fixed place" asked for while alerts are on and no place is saved: the way to set one is
  // shown, and the server stays live until a place is sent with the change of mode.
  const [offerPlace, setOfferPlace] = useState(false);
  const draft = useDraftPlace();

  const view = readyOf(settings, permission, draft);
  if (!view) return null;

  const latest = (answer: LocationPermission) =>
    readyOf(queryClient.getQueryData<AlertSettings>(queryKey) ?? settings, answer, getDraftPlace());

  const run = async <T>(area: Area, task: () => Promise<T>): Promise<T | undefined> => {
    if (pending.current) return undefined;
    pending.current = true;
    setBusy(true);
    setProblem(null);
    if (area !== 'range') setRefusal(null);
    try {
      return await task();
    } finally {
      pending.current = false;
      setBusy(false);
      setLocating(false);
    }
  };

  // Whether the server took the change; why not is told in `problem`.
  const patch = async (
    area: Area,
    change: AlertSettingsChange,
    optimistic: (current: AlertSettings) => AlertSettings = (current) => current,
  ) => {
    let done = false;
    await save(optimistic, async () => {
      try {
        const answer = await updateAlertSettings(change);
        done = true;
        return answer;
      } catch (error) {
        setProblem({ area, text: errorTextOf(error) });
        throw error;
      }
    });
    return done;
  };

  const permissionNow = async () => (askable(permission) ? request() : permission);

  // Live alerts say what the location is for before the system asks for it. Gives the settings
  // read after the dialog, as they may have changed under it, or null when there is nothing to do.
  const disclosed = async () => {
    const { title, text } = LOCATION_DISCLOSURE;
    return !askable(permission) || (await askFirst(title, text)) ? latest(permission) : null;
  };

  const toggle = (on: boolean) =>
    run('switch', async () => {
      setOfferPlace(false);
      if (!on) {
        await patch('switch', { enabled: false }, withFields({ enabled: false }));
        return;
      }
      const now = latest(permission);
      if (!now || now.turnOnBlock === 'no-place') return;
      if (now.turnOnBlock === 'permission-blocked') {
        setRefusal('blocked');
        return;
      }
      const agreed = now.asksPermission ? await disclosed() : now;
      if (!agreed) return;
      let change = turnOnChange(agreed);
      if (agreed.asksPermission) {
        const answer = await request();
        if (answer !== 'granted') {
          setRefusal(answer);
          return;
        }
        const granted = latest(answer);
        change = granted && turnOnChange(granted);
      }
      if (change && (await patch('switch', change))) setDraftPlace(null);
    });

  const pickLive = () =>
    run('where', async () => {
      if (!(await disclosed())) return;
      setOfferPlace(false);
      const answer = await permissionNow();
      const now = latest(answer);
      if (!now) return;
      const granted = answer === 'granted';
      if (!granted) setRefusal(answer);
      // With alerts on, live mode would leave them on with no location: nothing changes.
      if (!granted && now.enabled) return;
      if (now.mode === 'live' || (await patch('where', { mode: 'live' }))) setDraftPlace(null);
    });

  const pickFixed = () =>
    run('where', async () => {
      const now = latest(permission);
      if (!now || now.mode === 'fixed') return;
      if (!now.enabled) {
        await patch('where', { mode: 'fixed' }, withFields({ mode: 'fixed' }));
      } else if (now.place) {
        await patch(
          'where',
          { mode: 'fixed', fixed_location: now.place },
          withFields({ mode: 'fixed' }),
        );
      } else {
        setOfferPlace(true);
      }
    });

  const allowLocation = () =>
    run('where', async () => {
      const now = await disclosed();
      // Alerts turned off or fixed meanwhile need no location.
      if (!now?.enabled || !now.asksPermission) return;
      const answer = await request();
      if (answer !== 'granted') setRefusal(answer);
    });

  const saveCurrentPlace = () =>
    run('where', async () => {
      const answer = await permissionNow();
      if (answer !== 'granted') {
        setRefusal(answer);
        return;
      }
      setLocating(true);
      const place = await currentPlace();
      setLocating(false);
      if (!place) {
        setProblem({ area: 'where', text: LOCATION_FAILED });
        return;
      }
      const fixed = { lat: place.lat, lon: place.lon };
      const now = latest(answer);
      if (!now) return;
      // The server drops a place sent while alerts are off, so it waits for the change that
      // turns them on.
      if (!now.enabled) setDraftPlace(fixed);
      else if (await patch('where', { mode: 'fixed', fixed_location: fixed })) setOfferPlace(false);
    });

  const removePlace = () => {
    if (view.placeHeld) setDraftPlace(null);
    else
      void run('where', () =>
        patch('where', { fixed_location: null }, withFields({ fixed_location: null })),
      );
  };

  const saveRange = async (km: number | null) =>
    (await run('range', () => patch('range', { max_distance_km: km }))) === true;

  const refused = refusal !== null && permission !== 'granted';
  const denied = permission === 'denied' || permission === 'blocked';
  const denial =
    refused || (view.mode === 'live' && denied)
      ? { blocked: permission === 'blocked' || refusal === 'blocked' }
      : null;

  return {
    view,
    busy,
    locating,
    problem,
    /** Set while the phone's location is refused: whether no prompt can show any more. */
    denial,
    /** Alerts are on and live, no place is saved and a fixed place was asked for: how to set one shows. */
    offering: offerPlace && view.enabled && view.mode === 'live' && !view.place,
    toggle,
    pickLive,
    pickFixed,
    allowLocation,
    saveCurrentPlace,
    removePlace,
    saveRange,
    dismissProblem: () => setProblem(null),
  };
}

export type Alerts = NonNullable<ReturnType<typeof useAlertActions>>;
