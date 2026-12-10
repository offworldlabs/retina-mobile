import { useEffect, useRef, useState } from 'react';

import { fetchAlertPath, HttpError, NetworkError, TimeoutError } from '@/api';

import type { PathPoint } from './types';

export type AlertTrackStatus = 'idle' | 'loading' | 'ready' | 'gone' | 'error';

export type AlertTrackState = {
  status: AlertTrackStatus;
  note: string | null;
  path: PathPoint[] | null;
  objectId: string | null;
};

const IDLE: AlertTrackState = { status: 'idle', note: null, path: null, objectId: null };
const LOADING: AlertTrackState = { ...IDLE, status: 'loading' };

const RETRY_MS = 3_000;
// The wording of OBJECT_GONE_NOTE in src/features/push/routing.ts. That module is not imported
// because it pulls the map and auth code into a hook that needs neither.
const GONE_NOTE = 'That object is no longer in view.';
const FAILED_NOTE = 'Could not load the alerted object.';

// No answer, or a server that failed, may go better next time; a refusal would be refused again.
const worthRetrying = (error: unknown) =>
  error instanceof NetworkError ||
  error instanceof TimeoutError ||
  (error instanceof HttpError && error.status >= 500);

/**
 * The predicted path of the alert `alertId`, read once while the hook stays mounted for it: the
 * answer is held through `active` going off and on, and only a new alert or a failed read reads
 * again. A network failure, timeout or server error is tried once more after 3 s; no other
 * refusal is. Nothing polls.
 */
export function useAlertTrack(alertId: string | null, active: boolean): AlertTrackState {
  // Kept with the alert it answers, so a new alert never shows the last one's path.
  const [read, setRead] = useState<{ alertId: string; state: AlertTrackState } | null>(null);
  const held = useRef(read);

  useEffect(() => {
    held.current = read;
  }, [read]);

  useEffect(() => {
    if (!active || alertId === null) return;
    if (held.current?.alertId === alertId && held.current.state.status !== 'error') return;
    // A failed read shows as loading again while it is read again.
    setRead(null);
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;

    const load = async (again: boolean) => {
      try {
        const { objectId, path } = await fetchAlertPath(alertId, controller.signal);
        if (controller.signal.aborted) return;
        setRead({ alertId, state: { status: 'ready', note: null, path, objectId } });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof HttpError && error.status === 404) {
          setRead({ alertId, state: { ...IDLE, status: 'gone', note: GONE_NOTE } });
          return;
        }
        setRead({ alertId, state: { ...IDLE, status: 'error', note: FAILED_NOTE } });
        if (again || !worthRetrying(error)) return;
        retry = setTimeout(() => {
          setRead(null);
          void load(true);
        }, RETRY_MS);
      }
    };

    void load(false);
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [active, alertId]);

  if (!active || alertId === null) return IDLE;
  return read?.alertId === alertId ? read.state : LOADING;
}
