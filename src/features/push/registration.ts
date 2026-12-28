import { requireNativeModule } from 'expo';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { registerPushToken } from '@/api';
import { currentSession, restoreSession } from '@/auth/tokenStore';

import { ensureChannel } from './notifications';

export interface TokenRegistrar {
  /**
   * Hands the server this device's token for the current session, unless that same token already
   * went through for that same session in this run. Never rejects: a failure is tried again on the
   * next call.
   */
  sync(): void;
  /** The device token the OS reports; a new one means asking for the Expo token again. */
  tokenChanged(deviceToken: string): void;
  /**
   * Stops an iPhone taking push while nobody is signed in, for a sign-out the server has not heard
   * of yet; the next session's token turns push on again. Does nothing on Android, whose own call
   * needs the network too. Never rejects: a failure is tried again on the next call.
   */
  unregister(): void;
  /** No call reaches the server after this. */
  stop(): void;
}

/** Registers the Expo token while `allowed()` says the owner lets this app notify them. */
export function createTokenRegistrar(projectId: string, allowed: () => boolean): TokenRegistrar {
  let expoToken: string | null = null;
  let deviceToken: string | null = null;
  let tokenRun = 0;
  // Keyed by the session token, not the account: signing in again through a link opens a new
  // session and logs the old one out, which drops the old row on the server.
  let registered: { session: string; token: string } | null = null;
  // Whether an unregister() waits for its turn, and whether the phone is unregistered already.
  let leaving = false;
  let unregistered = false;
  // Whether the library may hold a request for the device token that is never answered, and what
  // ends the wait for the one being asked for.
  let unanswered = false;
  let giveUp: (() => void) | null = null;
  let running = false;
  let again = false;
  let stopped = false;

  // iOS answers only once it reaches Apple, and never for a phone unregistered meanwhile. The
  // library hands its one open request to all who ask, so once that one may stay unanswered, the
  // native module is asked instead: it drops the open request and registers the phone again.
  const askDeviceToken = async (): Promise<Notifications.DevicePushToken> => {
    const asked = unanswered
      ? requireNativeModule<{ getDevicePushTokenAsync(): Promise<string> }>('ExpoPushTokenManager')
          .getDevicePushTokenAsync()
          .then((data) => ({ type: 'ios' as const, data }))
      : Notifications.getDevicePushTokenAsync();
    const givenUp = new Promise<never>((_, reject) => {
      giveUp = () => {
        unanswered = true;
        reject(new Error('Signed out'));
      };
    });
    try {
      const token = await Promise.race([asked, givenUp]);
      unanswered = false;
      return token;
    } finally {
      giveUp = null;
    }
  };

  const attempt = async () => {
    const session = currentSession()?.token;
    if (!session || !allowed()) return;
    // Checked after every wait: never register for a session that has ended meanwhile.
    const current = () => !stopped && currentSession()?.token === session;
    await ensureChannel();
    if (!current()) return;
    let token = expoToken;
    if (token === null) {
      const run = tokenRun;
      // Asking registers the phone again, even when no answer comes.
      unregistered = false;
      // Asked for by itself on an iPhone, as only this wait can be given up: the request below turns
      // the automatic registration on when it ends, which must not come after leave() turned it off.
      const device = Platform.OS === 'ios' ? { devicePushToken: await askDeviceToken() } : {};
      if (!current()) return;
      const { data } = await Notifications.getExpoPushTokenAsync({ projectId, ...device });
      // The device token changed meanwhile: this answer may be stale, and the next attempt asks.
      if (run !== tokenRun) return;
      token = expoToken = data;
      if (!current()) return;
    }
    if (registered?.session === session && registered.token === token) return;
    await registerPushToken(token, Platform.OS === 'ios' ? 'ios' : 'android');
    registered = { session, token };
  };

  const leave = async () => {
    // Until the stored session is read, nobody seems to be signed in.
    await restoreSession();
    // Checked before each call: whoever signs in meanwhile keeps the phone registered.
    const vacant = () => !stopped && currentSession() === null;
    if (unregistered || !vacant()) return;
    // The next session asks for its token anew, which undoes both calls below.
    expoToken = null;
    let done = true;
    try {
      // First, as while this is on the library registers the phone again at every start.
      await Notifications.setAutoServerRegistrationEnabledAsync(false);
    } catch {
      done = false;
    }
    if (!vacant()) return;
    unanswered = true;
    await Notifications.unregisterForNotificationsAsync();
    unregistered = done;
  };

  // One attempt at a time; a call meanwhile runs one more after it, with what is current then. The
  // unregistering takes its turn here too, so it never lands between a session's token and its PUT.
  const sync = () => {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    void (async () => {
      do {
        again = false;
        try {
          if (leaving) {
            leaving = false;
            await leave().catch(() => undefined);
          }
          await attempt();
        } catch {
          // Offline, a 5xx or Expo's token service failing: the next foreground tries again.
        }
      } while (again && !stopped);
      running = false;
    })();
  };

  return {
    sync,
    tokenChanged(device) {
      // Every token fetch reports the device token as well, the first one included, so only a
      // different one is a change: asking again on each report would never end.
      const known = deviceToken;
      deviceToken = device;
      if (known === null || known === device) return;
      expoToken = null;
      tokenRun += 1;
      sync();
    },
    unregister() {
      if (Platform.OS !== 'ios') return;
      leaving = true;
      // The wait for a device token nobody needs any more would hold up its turn for as long as the
      // phone is offline. Whoever is signed in still needs it.
      if (currentSession() === null) giveUp?.();
      sync();
    },
    stop() {
      stopped = true;
    },
  };
}
