import { focusManager, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import {
  fetchSkyBalloons,
  HttpError,
  UnauthorizedError,
  type SkyBalloon,
  type SkyBalloonsAnswer,
} from '@/api';
import { useAuth } from '@/auth';

import type { Observer } from '../types';
import { useSkySources } from '../useSkySources';

/** `off`: the server has weather balloons switched off, so they are never asked for. */
export type BalloonsStatus =
  'idle' | 'signed-out' | 'loading' | 'ready' | 'unavailable' | 'off' | 'limited' | 'error';

export type BalloonsState = {
  /**
   * Balloons of the last good answer, kept across screens and through later failures; empty until
   * one arrives and while the server has none.
   */
  balloons: readonly SkyBalloon[];
  /** The credit the last good answer asks to show with its balloons; null until one arrives. */
  attribution: string | null;
  status: BalloonsStatus;
  /** One short note for the screen, or null. */
  note: string | null;
};

// The place is not part of the key: the sky view and the live map share one answer about the same
// phone, and the cache never holds where that phone is.
const BALLOONS_KEY = ['sky', 'balloons'] as const;

// A sonde climbs about 5 m/s and drifts with the wind, so a place a minute old is still close.
const REFRESH_MS = 60_000;
// The answer outlives the last screen that reads it for 5 min: one opening right after the other
// closed shows the balloons at once, and older ones are not shown again.
const KEEP_MS = 5 * 60_000;
// A rate limit is waited out for at least this long, even when Retry-After asks for less.
const MIN_LIMITED_WAIT_MS = 30_000;
// setTimeout reads anything larger as "at once", which a long Retry-After must not become.
const MAX_DELAY_MS = 2_147_483_647;

const SIGNED_OUT_NOTE = 'Sign in to see weather balloons.';
const UNAVAILABLE_NOTE = 'Weather balloons are not available right now.';
const LIMITED_NOTE = 'Too many requests for weather balloons. Trying again shortly.';
const FAILED_NOTE = 'Could not load weather balloons.';

const NO_BALLOONS: readonly SkyBalloon[] = [];
const IDLE = { status: 'idle', note: null } as const;
// A source switched off reads like one with no data, so the sky view says so as it does for the
// satellites; the map shows nothing for it.
const OFF = { status: 'off', note: UNAVAILABLE_NOTE } as const;
// What the screen says while the server has not told whether it has balloons on.
const UNKNOWN_SHOWN = {
  asking: { status: 'loading', note: null },
  failed: { status: 'error', note: FAILED_NOTE },
  refused: { status: 'error', note: SIGNED_OUT_NOTE },
} as const;
const SIGNED_OUT: BalloonsState = {
  balloons: NO_BALLOONS,
  attribution: null,
  status: 'signed-out',
  note: SIGNED_OUT_NOTE,
};

type Attempt = {
  status: 'pending' | 'success' | 'error';
  error: Error | null;
  dataUpdatedAt: number;
  errorUpdatedAt: number;
};

// The place of each screen asking now, the one given last at the end. Both screens observe one
// query, and TanStack runs the query function of whichever of them rendered last, retries included,
// so the place is read from here and never from that screen's own render.
const askingPlaces = new Map<symbol, Observer>();

function latestAskingPlace(): Observer | null {
  let latest: Observer | null = null;
  for (const place of askingPlaces.values()) latest = place;
  return latest;
}

// The one query function of every screen. A retry that falls due after the last screen stopped
// asking sends nothing, and its failure carries no place.
function askForBalloons({ signal }: { signal: AbortSignal }): Promise<SkyBalloonsAnswer> {
  const place = latestAskingPlace();
  if (place === null) return Promise.reject(new Error('No screen is asking for weather balloons'));
  return fetchSkyBalloons(place, signal);
}

const isRateLimit = (error: unknown): error is HttpError =>
  error instanceof HttpError && error.status === 429;

/**
 * When the next request may go, from how the last one ended: at once before the first answer,
 * 60 s after an answer or a failure, after the Retry-After of a rate limit (30 s at least), and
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
  answer: SkyBalloonsAnswer | undefined,
): Pick<BalloonsState, 'status' | 'note'> {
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
 * The live weather balloons near the phone, from the server, in one cache that the sky view and
 * the live map share, kept for 5 min after the last of them lets go. A request goes only while
 * `active`, signed in, with the balloons switched on on the server (useSkySources) and with a
 * `place`, at most one at a time, and only when `nextRequestAt` allows it: a screen that stays
 * open asks again when the answer turns 60 s old, and a place or a switch turned on that arrives
 * while a request is due sends it at once. Switched off, nothing is asked and no place is needed;
 * until the server has said, nothing is asked either. Without a place the hook is idle. The place
 * goes in the request body only, the latest one given read as the request goes, so a moving phone
 * asks about where it is without restarting anything. With the app in the background nothing is
 * asked; coming back asks if a request has fallen due. A failure keeps the balloons of the last
 * good answer.
 */
export function useBalloons(place: Observer | null, active: boolean): BalloonsState {
  const { state: auth } = useAuth();
  const queryClient = useQueryClient();
  const sources = useSkySources(active);
  const signedIn = auth.status === 'signed-in';
  const askingAbout = active && signedIn && sources.balloons === 'on' ? place : null;
  const asking = askingAbout !== null;
  const appRetry = queryClient.getDefaultOptions().queries?.retry;
  const [screen] = useState(() => Symbol('balloons'));

  // Declared before the query, so a place that has just arrived is here when the query's own
  // effect sends the request it made due.
  useEffect(() => {
    if (askingAbout === null) return;
    askingPlaces.set(screen, askingAbout);
    return () => {
      askingPlaces.delete(screen);
    };
  }, [askingAbout, screen]);

  const query = useQuery<SkyBalloonsAnswer>({
    queryKey: BALLOONS_KEY,
    queryFn: askForBalloons,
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
      const cached = queryClient.getQueryState<SkyBalloonsAnswer>(BALLOONS_KEY);
      if (!cached || Date.now() < nextRequestAt(cached) || !focusManager.isFocused()) return;
      void refetch({ cancelRefetch: false });
    }, delay);
    return () => clearTimeout(timer);
  }, [asking, dueAt, queryClient, refetch]);

  const off = sources.balloons === 'off';
  const balloons = data?.available && !off ? data.balloons : NO_BALLOONS;
  const attribution = off ? null : (data?.attribution ?? null);
  const signedOut = auth.status === 'signed-out';
  let shown: Pick<BalloonsState, 'status' | 'note'> = IDLE;
  if (off) shown = OFF;
  else if (asking) shown = shownOf({ status, error }, data);
  else if (active && signedIn && place !== null) {
    shown = UNKNOWN_SHOWN[sources.unknownBecause ?? 'asking'];
  }
  const { status: shownStatus, note } = shown;
  return useMemo(
    () => (signedOut ? SIGNED_OUT : { balloons, attribution, status: shownStatus, note }),
    [signedOut, balloons, attribution, shownStatus, note],
  );
}
