import { focusManager, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

import {
  fetchSkyLaunches,
  HttpError,
  UnauthorizedError,
  type SkyLaunch,
  type SkyLaunchesAnswer,
} from '@/api';
import { useAuth } from '@/auth';

import { useSkySources } from '../useSkySources';

/** `off`: the server has rocket launches switched off, so they are never asked for or noted. */
export type LaunchesStatus =
  'idle' | 'signed-out' | 'loading' | 'ready' | 'unavailable' | 'off' | 'limited' | 'error';

export type LaunchesState = {
  /**
   * Launches of the last good answer, kept across screens and through later failures; empty until
   * one arrives and while the server has none.
   */
  launches: readonly SkyLaunch[];
  status: LaunchesStatus;
  /** One short note for the screen, or null. */
  note: string | null;
};

const LAUNCHES_KEY = ['sky', 'launches'] as const;

// The server fetches Launch Library 2 at most once every 15 min (its free tier allows 15 requests
// an hour), so asking it more often would only return the same copy.
const REFRESH_MS = 15 * 60_000;
// A copy the server marks stale is over an hour old, and the server starts refreshing it as it
// answers; it also answers that it has none while its first fetch is slow. Either way the new copy
// lands within seconds, so it is asked for this soon instead. While the server cannot refresh, each
// of these asks reads its stored copy again and nothing upstream.
const NEW_COPY_WAIT_MS = 60_000;
// After a failure the server is asked again in 60 s, so a short loss of the network costs no more.
const FAILED_WAIT_MS = 60_000;
// The list outlives every screen that reads it for an hour.
const KEEP_MS = 60 * 60_000;
// A rate limit is waited out for at least this long, even when Retry-After asks for less.
const MIN_LIMITED_WAIT_MS = 30_000;
// setTimeout reads anything larger as "at once", which a long Retry-After must not become.
const MAX_DELAY_MS = 2_147_483_647;

const SIGNED_OUT_NOTE = 'Sign in to see rocket launches.';
const UNAVAILABLE_NOTE = 'Rocket launches are not available right now.';
const LIMITED_NOTE = 'Too many requests for rocket launches. Trying again shortly.';
const FAILED_NOTE = 'Could not load rocket launches.';

const NO_LAUNCHES: readonly SkyLaunch[] = [];
const IDLE = { status: 'idle', note: null } as const;
// A source the server has switched off is not down, so neither the sky view nor the map says
// anything about it.
const OFF = { status: 'off', note: null } as const;
// What the screen says while the server has not told whether it has launches on.
const UNKNOWN_SHOWN = {
  asking: { status: 'loading', note: null },
  failed: { status: 'error', note: FAILED_NOTE },
  refused: { status: 'error', note: SIGNED_OUT_NOTE },
} as const;
const SIGNED_OUT: LaunchesState = {
  launches: NO_LAUNCHES,
  status: 'signed-out',
  note: SIGNED_OUT_NOTE,
};

type Attempt = {
  status: 'pending' | 'success' | 'error';
  data: SkyLaunchesAnswer | undefined;
  error: Error | null;
  dataUpdatedAt: number;
  errorUpdatedAt: number;
};

const isRateLimit = (error: unknown): error is HttpError =>
  error instanceof HttpError && error.status === 429;

/** How long an answer is used before the launches are asked for again. */
const answerLastsMs = (answer: SkyLaunchesAnswer | undefined) =>
  answer && (!answer.available || answer.stale) ? NEW_COPY_WAIT_MS : REFRESH_MS;

/**
 * When the next request may go, from how the last one ended: at once before the first answer,
 * 60 s after a failure, an answer with no launches available or launches the server marked stale,
 * 15 min after any other answer, after the Retry-After of a rate limit (30 s at least), and never
 * after a refused session, which ends it and so clears the cache with everything in it.
 */
function nextRequestAt({ status, data, error, dataUpdatedAt, errorUpdatedAt }: Attempt): number {
  if (status === 'pending') return 0;
  if (status === 'success') return dataUpdatedAt + answerLastsMs(data);
  if (error instanceof UnauthorizedError) return Number.POSITIVE_INFINITY;
  if (isRateLimit(error)) {
    return errorUpdatedAt + Math.max(error.retryAfterMs ?? 0, MIN_LIMITED_WAIT_MS);
  }
  return errorUpdatedAt + FAILED_WAIT_MS;
}

// What the screen says while asking, from the last answer or failure.
function shownOf(
  { status, error }: Pick<Attempt, 'status' | 'error'>,
  answer: SkyLaunchesAnswer | undefined,
): Pick<LaunchesState, 'status' | 'note'> {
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
 * The upcoming rocket launches from the server, in one cache that the sky view and the live map
 * share, kept for an hour after the last of them lets go. A request goes only while `active`,
 * signed in and with the launches switched on on the server (useSkySources), at most one at a
 * time, and only when `nextRequestAt` allows it: a screen opening on an answer younger than 15 min
 * (60 s for a stale or unavailable one) asks nothing, and one that stays open asks again once it is
 * that old. Switched off, nothing is asked and there is no note; until the server has said, nothing
 * is asked either. With the app in the background nothing is asked; coming back asks if a request
 * has fallen due. A failure keeps the launches of the last good answer.
 */
export function useLaunches(active: boolean): LaunchesState {
  const { state: auth } = useAuth();
  const queryClient = useQueryClient();
  const sources = useSkySources(active);
  const signedIn = auth.status === 'signed-in';
  const asking = active && signedIn && sources.launches === 'on';
  const appRetry = queryClient.getDefaultOptions().queries?.retry;

  const query = useQuery<SkyLaunchesAnswer>({
    queryKey: LAUNCHES_KEY,
    queryFn: ({ signal }) => fetchSkyLaunches(signal),
    // Every fetch TanStack starts by itself (mount, focus, reconnect, turning on) goes through here.
    enabled: (cached) => asking && Date.now() >= nextRequestAt(cached.state),
    // Fresh exactly as long as the answer is used, so a screen opening or the app coming back
    // after a stale or unavailable answer has run out asks at once.
    staleTime: (cached) => answerLastsMs(cached.state.data),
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
  const dueAt = nextRequestAt({ status, data, error, dataUpdatedAt, errorUpdatedAt });

  // The one request that falls due with time instead of with an event. In the background it waits
  // for the focus refetch, which runs only once a request is due. The cache is read again when the
  // timer fires, as an answer can land before this screen renders it and clears the timer.
  useEffect(() => {
    if (!asking || !Number.isFinite(dueAt)) return;
    const delay = Math.min(Math.max(dueAt - Date.now(), 0), MAX_DELAY_MS);
    const timer = setTimeout(() => {
      const cached = queryClient.getQueryState<SkyLaunchesAnswer>(LAUNCHES_KEY);
      if (!cached || Date.now() < nextRequestAt(cached) || !focusManager.isFocused()) return;
      void refetch({ cancelRefetch: false });
    }, delay);
    return () => clearTimeout(timer);
  }, [asking, dueAt, queryClient, refetch]);

  const off = sources.launches === 'off';
  const launches = data?.available && !off ? data.launches : NO_LAUNCHES;
  const signedOut = auth.status === 'signed-out';
  let shown: Pick<LaunchesState, 'status' | 'note'> = IDLE;
  if (off) shown = OFF;
  else if (asking) shown = shownOf({ status, error }, data);
  else if (active && signedIn) shown = UNKNOWN_SHOWN[sources.unknownBecause ?? 'asking'];
  const { status: shownStatus, note } = shown;
  return useMemo(
    () => (signedOut ? SIGNED_OUT : { launches, status: shownStatus, note }),
    [signedOut, launches, shownStatus, note],
  );
}
