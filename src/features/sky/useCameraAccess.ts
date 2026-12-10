import { Camera, PermissionStatus, type PermissionResponse } from 'expo-camera';
import { useEffect, useSyncExternalStore } from 'react';

export type CameraAccessState = 'checking' | 'granted' | 'denied' | 'blocked' | 'unavailable';

/** One stretch of time in which at least one user of the camera access is active. */
type OpenPeriod = { users: number; asked: boolean; reading: boolean };

// The state is one answer for the whole app, so the screen and the backdrop that both use the hook
// never ask twice or disagree. It lives only here, in memory.
let state: CameraAccessState = 'checking';
let period: OpenPeriod | null = null;
let asking: Promise<PermissionResponse> | null = null;
const listeners = new Set<() => void>();

function stateOf(response: PermissionResponse): CameraAccessState {
  if (response.granted) return 'granted';
  return response.canAskAgain ? 'denied' : 'blocked';
}

function publish(next: CameraAccessState) {
  if (state === next) return;
  state = next;
  listeners.forEach((listener) => listener());
}

// An answer that arrives after its period ended is dropped.
const settle = (mine: OpenPeriod, next: CameraAccessState) => {
  if (period === mine) publish(next);
};

// A prompt that is already showing is shared, not asked again.
function ask(mine: OpenPeriod): Promise<PermissionResponse> {
  mine.asked = true;
  if (!asking) {
    const pending = Camera.requestCameraPermissionsAsync().finally(() => {
      if (asking === pending) asking = null;
    });
    asking = pending;
  }
  return asking;
}

async function read(mine: OpenPeriod) {
  if (mine.reading) return;
  mine.reading = true;
  try {
    let response = await Camera.getCameraPermissionsAsync();
    if (period !== mine) return;
    if (response.status === PermissionStatus.UNDETERMINED && !mine.asked) {
      response = await ask(mine);
    }
    settle(mine, stateOf(response));
  } catch {
    settle(mine, 'unavailable');
  } finally {
    mine.reading = false;
  }
}

function join() {
  period ??= { users: 0, asked: false, reading: false };
  const mine = period;
  mine.users += 1;
  void read(mine);
  return () => {
    mine.users -= 1;
    if (mine.users > 0) return;
    // The last user left: forget the answer and that it was asked, so a new open starts afresh.
    period = null;
    publish('checking');
  };
}

async function request() {
  const mine = period;
  if (!mine) return;
  try {
    settle(mine, stateOf(await ask(mine)));
  } catch {
    settle(mine, 'unavailable');
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => state;

/**
 * Whether the sky view may show the back camera. While `active` it reads the permission and asks
 * once when the system has never been asked; this is the only place the app asks for the camera.
 * The answer is one for the whole app: however many components use the hook, the permission is
 * read and asked once between them while at least one is active, and closing the last one starts
 * over. Nothing is kept or logged.
 */
export function useCameraAccess(active: boolean): {
  state: CameraAccessState;
  request: () => Promise<void>;
} {
  const current = useSyncExternalStore(subscribe, snapshot);

  useEffect(() => {
    if (!active) return;
    return join();
  }, [active]);

  return { state: current, request };
}
