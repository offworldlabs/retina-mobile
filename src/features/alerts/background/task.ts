import type { LocationObject } from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { AppState } from 'react-native';

import { sendLiveLocation } from '@/api/anomalyAlerts';
import { createApiClient, setAuthTokenProvider } from '@/api/client';
import { HttpError, UnauthorizedError } from '@/api/errors';
import { currentSession, restoreSession } from '@/auth/tokenStore';
import { apiBaseUrl } from '@/config/env';

import { liveBodyOf, type LiveFix } from '../sharing';
import {
  BACKGROUND_ALERTS_TASK,
  readBackgroundPermission,
  stopBackgroundAlerts,
  stopForWithdrawnPermission,
} from './controller';
import { liveLocationGate } from './sendGate';

// What the background location updates do with a delivery. Imported by the app's entry before
// anything else: Android starts the app without a screen to deliver a location, and an update
// for a task not defined by then unregisters it for good. The direct imports keep the router and
// AuthProvider out of that start; React still loads, through react-query and the location and
// network modules. Nothing here logs: no position may reach a log.

// The server takes a fix until it is 6 hours old. A phone that stays put can hand over one taken
// well before (Doze holds back the job that delivers it), and it is still where the phone is.
const MAX_FIX_AGE_MS = 6 * 3_600_000 - 600_000;

// The app's client refuses a request while the phone last reported no network. Android blocks a
// closed app's network a few seconds after it leaves the screen and lifts the block only while a
// delivery runs, so that report says offline at every delivery but one made just after. Here the
// request finds out itself: with no network it fails at once, and the gate backs off as for any
// failure.
const backgroundApi = createApiClient({ baseUrl: apiBaseUrl, isOffline: () => false });

type Delivery = { locations?: unknown } | null | undefined;

const isFiniteNumber = (value: unknown): value is number => Number.isFinite(value);

function newestFix(data: Delivery): LiveFix | null {
  const locations = data?.locations;
  if (!Array.isArray(locations)) return null;
  let newest: LiveFix | null = null;
  for (const location of locations as (Partial<LocationObject> | null)[]) {
    const lat = location?.coords?.latitude;
    const lon = location?.coords?.longitude;
    const observedAtMs = location?.timestamp;
    if (!isFiniteNumber(lat) || !isFiniteNumber(lon) || !isFiniteNumber(observedAtMs)) continue;
    if (newest && observedAtMs <= newest.observedAtMs) continue;
    newest = { lat, lon, accuracyM: location?.coords?.accuracy ?? null, observedAtMs };
  }
  return newest;
}

// The provider AuthProvider installs: the stored session's token. A start in the background
// mounts no AuthProvider, and on Android leaving the app with Back unmounts it, taking its
// provider along, while the process and these updates live on.
async function storedToken(): Promise<string | null> {
  await restoreSession();
  return currentSession()?.token ?? null;
}

async function deliver(data: Delivery): Promise<void> {
  // While the app is on screen its own watch sends.
  if (AppState.currentState === 'active') return;
  const fix = newestFix(data);
  if (!fix) return;
  const allowed = await readBackgroundPermission();
  if (allowed !== true) {
    if (allowed === false) await stopForWithdrawnPermission();
    return;
  }
  setAuthTokenProvider(storedToken);
  // No session: signed out, or the keychain read failed. Either way nothing is sent, and nothing
  // is stopped or cleared on it here; the app on screen stops the updates once the account is gone.
  if (!(await restoreSession())) return;
  const now = Date.now();
  const body = now - fix.observedAtMs < MAX_FIX_AGE_MS ? liveBodyOf(fix, now) : null;
  if (!body) return;
  const answer = await liveLocationGate.attempt(() => sendLiveLocation(body, backgroundApi));
  if (answer.kind !== 'failed') return;
  const { error } = answer;
  // 409: alerts are off or use a fixed place. 401: the session is over.
  if (error instanceof UnauthorizedError || (error instanceof HttpError && error.status === 409)) {
    await stopBackgroundAlerts();
  }
}

TaskManager.defineTask<Delivery>(BACKGROUND_ALERTS_TASK, async ({ data, error }) => {
  if (error) return;
  try {
    await deliver(data);
  } catch {
    // Kept from TaskManager, which would log the error; the next delivery tries again.
  }
});
