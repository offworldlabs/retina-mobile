import { PermissionStatus } from 'expo';
import Constants from 'expo-constants';
import {
  AndroidImportance,
  dismissAllNotificationsAsync,
  IosAuthorizationStatus,
  setNotificationChannelAsync,
  type Notification,
  type NotificationPermissionsStatus,
} from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import type { PushPermission } from './types';

/** The Android channel the server names in every node push. */
export const CHANNEL_ID = 'node-status';
/** The Android channel the server names in every anomalous-object push. */
export const ALERT_CHANNEL_ID = 'anomaly-alerts';

// The longest object or alert id taken from a push's data, which anything could have put there.
const MAX_ID_LENGTH = 64;

export const CHECKING: PushPermission = { status: 'checking' };
const UNDETERMINED: PushPermission = { status: 'undetermined' };
const GRANTED: PushPermission = { status: 'granted' };

/**
 * The EAS project id this build carries, or null. Expo push tokens are issued per project, so a
 * build without one cannot get a token and push isn't set up in it.
 */
export function easProjectId(): string | null {
  const id: unknown = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  return typeof id === 'string' && id.trim() !== '' ? id.trim() : null;
}

/**
 * What the app makes of the OS answer. `refused` is true once the owner has said no to the
 * prompt on this device (see loadRefused), and then a no reads as it is.
 */
export function permissionOf(
  settings: NotificationPermissionsStatus,
  refused: boolean,
): PushPermission {
  // Provisional delivery is a yes on iOS: the notifications arrive, quietly, in the list.
  if (
    settings.status === PermissionStatus.GRANTED ||
    settings.ios?.status === IosAuthorizationStatus.PROVISIONAL
  ) {
    return GRANTED;
  }
  if (settings.status === PermissionStatus.UNDETERMINED) return UNDETERMINED;
  // Android 13 says denied before it has ever asked, and still lets the app ask after one no,
  // so a no that can be asked again is only the owner's once they gave it here.
  if (Platform.OS === 'android' && settings.canAskAgain && !refused) return UNDETERMINED;
  return { status: 'denied', canAskAgain: settings.canAskAgain };
}

export function samePermission(a: PushPermission, b: PushPermission): boolean {
  if (a.status === 'denied' && b.status === 'denied') return a.canAskAgain === b.canAskAgain;
  return a.status === b.status;
}

const REFUSED_KEY = 'retina.push.refused';
const REFUSED = 'true';

let refusalCalls: Promise<unknown> = Promise.resolve();

// One SecureStore call at a time, in the order made, as tokenStore does: the native side does not
// promise to keep two in order, and a no written after a later yes would come back next start.
function serial<T>(operation: () => Promise<T>): Promise<T> {
  const result = refusalCalls.then(operation);
  refusalCalls = result.catch(() => undefined);
  return result;
}

/**
 * Whether the owner said no to the prompt on this device, in an earlier run too. Only Android keeps
 * it, as only there a no reads the same as never asked. A store that cannot be read counts as no
 * refusal, so the prompt is offered again. Never rejects.
 */
export function loadRefused(): Promise<boolean> {
  if (Platform.OS !== 'android') return Promise.resolve(false);
  return serial(() => SecureStore.getItemAsync(REFUSED_KEY)).then(
    (stored) => stored === REFUSED,
    () => false,
  );
}

/**
 * Keeps the owner's no for the next runs, or forgets it after a yes. Android only, as loadRefused;
 * kept on sign out, as the answer belongs to the device. A failed write is dropped. Never rejects.
 */
export function saveRefused(refused: boolean): Promise<void> {
  if (Platform.OS !== 'android') return Promise.resolve();
  return serial(() =>
    refused
      ? SecureStore.setItemAsync(REFUSED_KEY, REFUSED)
      : SecureStore.deleteItemAsync(REFUSED_KEY),
  ).catch(() => undefined);
}

let channel: Promise<void> | null = null;

/**
 * Creates the node status and anomaly alert channels, once per run, on Android. Android 13 shows no
 * permission prompt and hands out no token before a channel exists. Never rejects; a failure is
 * tried again next time.
 */
export function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return Promise.resolve();
  channel ??= Promise.all([
    setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Node status',
      importance: AndroidImportance.HIGH,
    }),
    setNotificationChannelAsync(ALERT_CHANNEL_ID, {
      name: 'Anomaly alerts',
      importance: AndroidImportance.HIGH,
    }),
  ]).then(
    () => undefined,
    () => {
      channel = null;
    },
  );
  return channel;
}

/** Takes the notifications already shown off the phone. Never rejects; a failure leaves them. */
export async function clearShown(): Promise<void> {
  try {
    await dismissAllNotificationsAsync();
  } catch {
    // Not in this build, or the OS refused.
  }
}

/** The node a push from the server is about, or null for any other notification. */
export function nodeRefOf(notification: Notification): string | null {
  const data = notification.request.content.data;
  const ref = data?.node_ref;
  const ours = data?.type === 'node_offline' || data?.type === 'node_online';
  return ours && typeof ref === 'string' && ref !== '' ? ref : null;
}

export type AlertTarget = { objectId: string; alertId: string | undefined };

/**
 * The anomalous object a push from the server is about, by the id the public feed listed it under
 * when the push was sent, and the alert that says which id it has now; null for any other data.
 */
export function alertTargetOf(
  data: Record<string, unknown> | null | undefined,
): AlertTarget | null {
  const id = data?.object_id;
  const alert = data?.alert_id;
  const ours = data?.type === 'anomaly_alert';
  if (!ours || typeof id !== 'string' || id === '' || id.length > MAX_ID_LENGTH) return null;
  const alertId =
    typeof alert === 'string' && alert !== '' && alert.length <= MAX_ID_LENGTH ? alert : undefined;
  return { objectId: id, alertId };
}
