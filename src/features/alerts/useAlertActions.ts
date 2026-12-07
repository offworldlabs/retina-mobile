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

import { currentPlace, useLocationPermission } from './location';
import { alertsViewOf, turnOnChange, type LocationPermission, type ReadyAlertsView } from './model';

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
): ReadyAlertsView | null => {
  const view = alertsViewOf(settings, permission);
  return view.kind === 'ready' ? view : null;
};

const withFields = (fields: Partial<AlertSettings>) => (current: AlertSettings) => ({
  ...current,
  ...fields,
});

/**
 * What the alert controls do. Every write runs one at a time: while a permission prompt, a
 * location fix or a save is pending, `busy` is true and a second call is dropped. The cache ends
 * as the server's answer, or as it was when the save fails.
 */
export function useAlertActions(email: string, settings: AlertSettings) {
  const { queryKey } = alertSettingsQuery(email);
  const queryClient = useQueryClient();
  const { permission, request } = useLocationPermission();
  const { save } = useOptimisticSave<AlertSettings>(queryKey);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  // The answer of a permission request that was not a yes; shown until the next action.
  const [refusal, setRefusal] = useState<LocationPermission | null>(null);
  // "A fixed place" picked while alerts are on and no place is saved: nothing to send yet.
  const [pickedFixed, setPickedFixed] = useState(false);

  const view = readyOf(settings, permission);
  if (!view) return null;

  const latest = (answer: LocationPermission) =>
    readyOf(queryClient.getQueryData<AlertSettings>(queryKey) ?? settings, answer);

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

  const toggle = (on: boolean) =>
    run('switch', async () => {
      setPickedFixed(false);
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
      let change = turnOnChange(now);
      if (now.asksPermission) {
        const answer = await request();
        if (answer !== 'granted') {
          setRefusal(answer);
          return;
        }
        const granted = latest(answer);
        change = granted && turnOnChange(granted);
      }
      if (change) await patch('switch', change, withFields({ enabled: true }));
    });

  const pickLive = () =>
    run('where', async () => {
      setPickedFixed(false);
      const answer = await permissionNow();
      const now = latest(answer);
      if (!now) return;
      if (answer === 'granted') {
        if (now.mode !== 'live')
          await patch('where', { mode: 'live' }, withFields({ mode: 'live' }));
        return;
      }
      setRefusal(answer);
      // With alerts on, live mode would leave them on with no location: nothing changes.
      if (!now.enabled && now.mode !== 'live') {
        await patch('where', { mode: 'live' }, withFields({ mode: 'live' }));
      }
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
        setPickedFixed(true);
      }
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
      const change: AlertSettingsChange = {
        mode: 'fixed',
        fixed_location: { lat: place.lat, lon: place.lon },
      };
      if (await patch('where', change)) setPickedFixed(false);
    });

  const removePlace = () =>
    run('where', () =>
      patch('where', { fixed_location: null }, withFields({ fixed_location: null })),
    );

  const saveRange = async (km: number | null) =>
    (await run('range', () => patch('range', { max_distance_km: km }))) === true;

  const refused = refusal !== null && permission !== 'granted';
  const shownMode = view.enabled && view.mode === 'live' && pickedFixed ? 'fixed' : view.mode;
  const denied = permission === 'denied' || permission === 'blocked';
  const denial =
    refused || (shownMode === 'live' && denied)
      ? { blocked: permission === 'blocked' || refusal === 'blocked' }
      : null;

  return {
    view,
    /** The choice the radios show: the server's mode, or the fixed place picked here and not saved. */
    shownMode,
    busy,
    locating,
    problem,
    /** Set while the phone's location is refused: whether no prompt can show any more. */
    denial,
    toggle,
    pickLive,
    pickFixed,
    saveCurrentPlace,
    removePlace,
    saveRange,
    dismissProblem: () => setProblem(null),
  };
}

export type Alerts = NonNullable<ReturnType<typeof useAlertActions>>;
