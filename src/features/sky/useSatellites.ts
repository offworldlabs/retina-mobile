import { focusManager, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

import { fetchSkySatellites, HttpError, UnauthorizedError, type SkySatellitesAnswer } from '@/api';
import { useAuth } from '@/auth';

import type { SatelliteElements } from './satellites/elements';
import { useSkySources } from './useSkySources';

export type SatellitesStatus =
  'idle' | 'signed-out' | 'loading' | 'ready' | 'unavailable' | 'limited' | 'error';

export type SatellitesState = {
  /** Element sets of the last good answer, kept across screens and through later failures; empty until one arrives. */
  elements: readonly SatelliteElements[];
  status: SatellitesStatus;
  /** One short note for the screen, or null. */
  note: string | null;
};

const SATELLITES_KEY = ['sky', 'satellites'] as const;

// Element sets a few hours old still place satellites well, and the server refreshes its own copy,
// so an answer is used for 30 min whatever its `stale` says.
const REFRESH_MS = 30 * 60_000;
// The elements outlive every screen that reads them for a day.
const KEEP_MS = 24 * 60 * 60_000;
// A rate limit is waited out for at least this long, even when Retry-After asks for less.
const MIN_LIMITED_WAIT_MS = 30_000;
// setTimeout reads anything larger as "at once", which a long Retry-After must not become.
const MAX_DELAY_MS = 2_147_483_647;

const SIGNED_OUT_NOTE = 'Sign in to see satellites.';
const UNAVAILABLE_NOTE = 'Satellites are not available right now.';
const LIMITED_NOTE = 'Too many requests for satellites. Trying again shortly.';
const FAILED_NOTE = 'Could not load satellites.';

const NO_ELEMENTS: readonly SatelliteElements[] = [];
const IDLE = { status: 'idle', note: null } as const;
const SIGNED_OUT: SatellitesState = {
  elements: NO_ELEMENTS,
  status: 'signed-out',
  note: SIGNED_OUT_NOTE,
};

type Attempt = {
  status: 'pending' | 'success' | 'error';
  error: Error | null;
  dataUpdatedAt: number;
  errorUpdatedAt: number;
};

const isRateLimit = (error: unknown): error is HttpError =>
  error instanceof HttpError && error.status === 429;

/**
 * When the next request may go, from how the last one ended: at once before the first answer,
 * 30 min after an answer or a failure, after the Retry-After of a rate limit (30 s at least), and
 * never after a refused session, which ends it and so clears the cache with everything in it.
 */
function nextRequestAt({ status, error, dataUpdatedAt, errorUpdatedAt }: Attempt): number {
  if (status === 'pending') return 0;
  if (status === 'success') return dataUpdatedAt + REFRESH_MS;
  if (error instanceof UnauthorizedError) return Number.POSITIVE_INFINITY;
  if (isRateLimit(error)) {
    return errorUpdatedAt + Math.max(error.retryAfterMs ?? 0, MIN_LIMITED_WAIT_MS);
  }
  return errorUpdatedAt + REFRESH_MS;
}

// What the screen says while asking, from the last answer or failure.
function shownOf(
  { status, error }: Pick<Attempt, 'status' | 'error'>,
  answer: SkySatellitesAnswer | undefined,
): Pick<SatellitesState, 'status' | 'note'> {
  if (status === 'pending') return { status: 'loading', note: null };
  if (status === 'error') {
    if (error instanceof UnauthorizedError) return { status: 'error', note: SIGNED_OUT_NOTE };
    if (isRateLimit(error)) return { status: 'limited', note: LIMITED_NOTE };
    return { status: 'error', note: FAILED_NOTE };
  }
  return answer?.available
    ? { status: 'ready', note: null }
    : { status: 'unavailable', note: UNAVAILABLE_NOTE };
}

/**
 * The satellite element sets from the server, in one cache that the sky view, the passes list and
 * the live map share, kept for a day after the last of them lets go. A request goes only while
 * `active` and signed in, at most one at a time, and only when `nextRequestAt` allows it: a screen
 * opening on an answer younger than 30 min asks nothing, and one that stays open asks again when
 * the answer turns 30 min old. With the app in the background nothing is asked; coming back asks
 * if a request has fallen due. A failure keeps the elements of the last good answer.
 *
 * The satellites are asked for whether or not the server has them switched on: switched off, it
 * answers like a server with no copy. While `switchActive` too, the switch is read as well
 * (useSkySources) and the note follows it: none while the server has them off, as for any source
 * that is off, and none until it has said, so a cached answer shows no note that the switch then
 * takes back. The elements always follow the answer. Without `switchActive` the switch is never
 * asked for.
 */
export function useSatellites(active: boolean, switchActive = false): SatellitesState {
  const { state: auth } = useAuth();
  const queryClient = useQueryClient();
  const asking = active && auth.status === 'signed-in';
  const following = active && switchActive;
  const switches = useSkySources(following);
  const appRetry = queryClient.getDefaultOptions().queries?.retry;

  const query = useQuery<SkySatellitesAnswer>({
    queryKey: SATELLITES_KEY,
    queryFn: ({ signal }) => fetchSkySatellites(signal),
    // Every fetch TanStack starts by itself (mount, focus, reconnect, turning on) goes through here.
    enabled: (cached) => asking && Date.now() >= nextRequestAt(cached.state),
    staleTime: REFRESH_MS,
    gcTime: KEEP_MS,
    // A rate limit waits for its own schedule and a refused session is not asked again; any other
    // failure keeps the client's retries.
    retry: (failureCount, error) => {
      if (error instanceof UnauthorizedError || isRateLimit(error)) return false;
      if (typeof appRetry === 'function') return appRetry(failureCount, error);
      if (typeof appRetry === 'number') return failureCount < appRetry;
      return appRetry ?? failureCount < 3;
    },
  });
  const { data, error, status, dataUpdatedAt, errorUpdatedAt, refetch } = query;
  const dueAt = nextRequestAt({ status, error, dataUpdatedAt, errorUpdatedAt });

  // The one request that falls due with time instead of with an event. In the background it waits
  // for the focus refetch, which runs only once a request is due. The cache is read again when the
  // timer fires, as an answer can land before this screen renders it and clears the timer.
  useEffect(() => {
    if (!asking || !Number.isFinite(dueAt)) return;
    const delay = Math.min(Math.max(dueAt - Date.now(), 0), MAX_DELAY_MS);
    const timer = setTimeout(() => {
      const cached = queryClient.getQueryState<SkySatellitesAnswer>(SATELLITES_KEY);
      if (!cached || Date.now() < nextRequestAt(cached) || !focusManager.isFocused()) return;
      void refetch({ cancelRefetch: false });
    }, delay);
    return () => clearTimeout(timer);
  }, [asking, dueAt, queryClient, refetch]);

  const elements: readonly SatelliteElements[] = data?.satellites ?? NO_ELEMENTS;
  const signedOut = auth.status === 'signed-out';
  const { status: shownStatus, note: answerNote } = asking
    ? shownOf({ status, error }, data)
    : IDLE;
  const quiet =
    following && (switches.satellites === 'off' || switches.unknownBecause === 'asking');
  const note = quiet ? null : answerNote;
  return useMemo(
    () => (signedOut ? SIGNED_OUT : { elements, status: shownStatus, note }),
    [signedOut, elements, shownStatus, note],
  );
}
