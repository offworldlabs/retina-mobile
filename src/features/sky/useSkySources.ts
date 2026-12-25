import { focusManager, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

import { fetchSkySources, HttpError, UnauthorizedError, type SkySources } from '@/api';
import { useAuth } from '@/auth';

/** Whether the server has a sky source switched on, as far as the app knows it. */
export type SourceSwitch = 'on' | 'off' | 'unknown';

export type SkySourcesState = {
  satellites: SourceSwitch;
  balloons: SourceSwitch;
  launches: SourceSwitch;
  /**
   * Why every source is unknown while a screen asks: the first ask is still out, an ask failed
   * and no answer has come since, however often it is asked again, or the server refused the
   * session. Null once an answer says which are on, and while no screen asks.
   */
  unknownBecause: 'asking' | 'failed' | 'refused' | null;
  /**
   * Whether the last answer had the satellites off, whichever screen asked for it: known while no
   * screen asks and after a later failure too. False before any answer.
   */
  satellitesLastOff: boolean;
};

type Switches = Omit<SkySourcesState, 'satellitesLastOff'>;

const SOURCES_KEY = ['sky', 'sources'] as const;

// A source is switched on or off on the server by hand, and an open screen learns of it within
// 15 min.
const REFRESH_MS = 15 * 60_000;
// After a failure the server is asked again in 60 s, no later than the weather balloons this
// answer holds back would have asked again for themselves.
const FAILED_WAIT_MS = 60_000;
// The answer outlives the last screen that reads it for an hour.
const KEEP_MS = 60 * 60_000;
// A rate limit is waited out for at least this long, even when Retry-After asks for less.
const MIN_LIMITED_WAIT_MS = 30_000;
// setTimeout reads anything larger as "at once", which a long Retry-After must not become.
const MAX_DELAY_MS = 2_147_483_647;

const UNKNOWN = { satellites: 'unknown', balloons: 'unknown', launches: 'unknown' } as const;
const IDLE: Switches = { ...UNKNOWN, unknownBecause: null };

type Attempt = {
  status: 'pending' | 'success' | 'error';
  error: Error | null;
  dataUpdatedAt: number;
  errorUpdatedAt: number;
};

const isRateLimit = (error: unknown): error is HttpError =>
  error instanceof HttpError && error.status === 429;

const switchOf = (on: boolean): SourceSwitch => (on ? 'on' : 'off');

/**
 * When the next request may go, from how the last one ended: at once before the first answer,
 * 15 min after an answer, 60 s after a failure, after the Retry-After of a rate limit (30 s at
 * least), and never after a refused session, which ends it and so clears the cache.
 */
function nextRequestAt({ status, error, dataUpdatedAt, errorUpdatedAt }: Attempt): number {
  if (status === 'pending') return 0;
  if (status === 'success') return dataUpdatedAt + REFRESH_MS;
  if (error instanceof UnauthorizedError) return Number.POSITIVE_INFINITY;
  if (isRateLimit(error)) {
    return errorUpdatedAt + Math.max(error.retryAfterMs ?? 0, MIN_LIMITED_WAIT_MS);
  }
  return errorUpdatedAt + FAILED_WAIT_MS;
}

// Each source's switch from the last answer; every one unknown until it arrives and after a failed
// ask, which keeps no earlier answer. Asked again before any answer, a failed query is back to
// pending with no error, and only `errorUpdatedAt` still tells it from the first ask.
function switchesOf(
  { status, error, errorUpdatedAt }: Omit<Attempt, 'dataUpdatedAt'>,
  answer: SkySources | undefined,
): Switches {
  if (status === 'success' && answer !== undefined) {
    return {
      satellites: switchOf(answer.satellites),
      balloons: switchOf(answer.balloons),
      launches: switchOf(answer.launches),
      unknownBecause: null,
    };
  }
  if (status === 'pending' && errorUpdatedAt === 0) {
    return { ...UNKNOWN, unknownBecause: 'asking' };
  }
  return { ...UNKNOWN, unknownBecause: error instanceof UnauthorizedError ? 'refused' : 'failed' };
}

/**
 * Which sky sources the server has switched on, in one cache that every caller shares, kept for an
 * hour after the last of them lets go. The request carries no place. It goes only while `active`
 * and signed in, at most one at a time, and only when `nextRequestAt` allows it: a screen that
 * stays open asks again when the answer turns 15 min old. With the app in the background nothing
 * is asked; coming back asks if a request has fallen due.
 */
export function useSkySources(active: boolean): SkySourcesState {
  const { state: auth } = useAuth();
  const queryClient = useQueryClient();
  const asking = active && auth.status === 'signed-in';
  const appRetry = queryClient.getDefaultOptions().queries?.retry;

  const query = useQuery<SkySources>({
    queryKey: SOURCES_KEY,
    queryFn: ({ signal }) => fetchSkySources(signal),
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
      const cached = queryClient.getQueryState<SkySources>(SOURCES_KEY);
      if (!cached || Date.now() < nextRequestAt(cached) || !focusManager.isFocused()) return;
      void refetch({ cancelRefetch: false });
    }, delay);
    return () => clearTimeout(timer);
  }, [asking, dueAt, queryClient, refetch]);

  const { satellites, balloons, launches, unknownBecause } = asking
    ? switchesOf({ status, error, errorUpdatedAt }, data)
    : IDLE;
  const satellitesLastOff = data?.satellites === false;
  return useMemo(
    () => ({ satellites, balloons, launches, unknownBecause, satellitesLastOff }),
    [satellites, balloons, launches, unknownBecause, satellitesLastOff],
  );
}
