import { AppState } from 'react-native';

import { HttpError, InvalidResponseError, logout, UnauthorizedError } from '@/api';
import { isOffline, subscribe } from '@/api/network';

import { dropSignOut, keptSignOuts, type SignOut } from './tokenStore';

/** `signed-out`: the person has just signed out here. `unfinished`: a run has ended with a sign-out still kept. */
export type SignOutEvent = 'signed-out' | 'unfinished';

// How long after each failed run of a series the next one goes out, while the phone is online and
// the app in front. After the last, the next trigger starts a new series.
const RETRY_AFTER_MS = [10_000, 30_000, 90_000];

const listeners = new Set<(event: SignOutEvent) => void>();
let watching = false;
let retry: ReturnType<typeof setTimeout> | undefined;
// The run going on or last over, and the one asked for that has not begun.
let last: Promise<void> = Promise.resolve();
let waiting: Promise<void> | null = null;

/** Calls `listener` with each event; returns the unsubscribe. */
export function subscribeSignOuts(listener: (event: SignOutEvent) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function tell(event: SignOutEvent): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // A listener's failure is its own: the sign-outs go on.
    }
  }
}

/** Tells the listeners that the person has signed out here, once the session is forgotten. */
export function tellSignedOut(): void {
  tell('signed-out');
}

// Resolves whether this sign-out is finished. A 401 says that the session is already over; any
// other failure says nothing about it. Past `until` any answer finishes it, as the session has run
// out by the phone's clock. No answer never does: a wrong clock can be what fails the connection.
async function send({ token, until }: SignOut): Promise<boolean> {
  const over = until <= Date.now();
  try {
    await logout(token);
  } catch (error) {
    const answered = error instanceof HttpError || error instanceof InvalidResponseError;
    if (!(over ? answered : error instanceof UnauthorizedError)) return false;
  }
  await dropSignOut(token);
  return true;
}

// Sends every kept sign-out once. `failed` is how many runs of its series have failed before it.
async function run(failed: number): Promise<void> {
  clearTimeout(retry);
  const kept = await keptSignOuts();
  if (kept.length === 0) return;
  if (!isOffline() && (await Promise.all(kept.map(send))).every(Boolean)) return;
  tell('unfinished');
  // Coming back online or to the front sends them anyway.
  if (!watching || isOffline() || AppState.currentState !== 'active') return;
  if (failed < RETRY_AFTER_MS.length) {
    retry = setTimeout(() => void queueRun(failed + 1), RETRY_AFTER_MS[failed]);
  }
}

// One run at a time. The one waiting reads the list when it begins, so it does for all who ask
// until then.
function queueRun(failed: number): Promise<void> {
  waiting ??= last.then(() => {
    waiting = null;
    return run(failed);
  });
  last = waiting;
  return waiting;
}

/**
 * Sends the kept sign-outs to the server, now or right after the run that is out. Resolves once
 * that run is over, with whatever it left still kept; never rejects.
 */
export function sendSignOuts(): Promise<void> {
  return queueRun(0);
}

/**
 * Sends the kept sign-outs now, and again whenever the app comes to the front or the connection
 * returns. Returns the stop.
 */
export function watchSignOuts(): () => void {
  watching = true;
  const appState = AppState.addEventListener('change', (status) => {
    if (status === 'active') void sendSignOuts();
    else clearTimeout(retry);
  });
  const unsubscribe = subscribe((offline) => {
    if (!offline) void sendSignOuts();
  });
  void sendSignOuts();
  return () => {
    watching = false;
    appState.remove();
    unsubscribe();
    clearTimeout(retry);
  };
}
