import { queryOptions } from '@tanstack/react-query';

import { isRecord, readForAccount } from './auth';
import { api, type ApiClient } from './client';
import { InvalidResponseError } from './errors';
import { OWNER_QUERY_ROOT } from './owner';
import type { components } from './schema.gen';

type Schemas = components['schemas'];

export type PushPlatform = Schemas['PushTokenRegistration']['platform'];

/** What the account is told about, and whether any device of it can be pushed to. */
export type NotificationSettings = Schemas['NotificationSettings'];

/** The settings to change; a field left out stays as it is. */
export type NotificationSettingsPatch = Schemas['NotificationChange'];

/** Whether the account has silenced one of its nodes. */
export type NodeNotifications = Schemas['NodeMute'];

const PUSH_TOKEN_PATH = '/api/auth/me/push-token';
const SETTINGS_PATH = '/api/auth/me/notifications';
const NODE_PATH = '/api/auth/me/nodes/{node_id}/notifications';

function settingsOf(data: unknown): NotificationSettings | null {
  if (
    !isRecord(data) ||
    typeof data.node_offline !== 'boolean' ||
    typeof data.node_online !== 'boolean' ||
    typeof data.push_enabled !== 'boolean'
  ) {
    return null;
  }
  return {
    node_offline: data.node_offline,
    node_online: data.node_online,
    push_enabled: data.push_enabled,
  };
}

function nodeNotificationsOf(data: unknown): NodeNotifications | null {
  return isRecord(data) && typeof data.muted === 'boolean' ? { muted: data.muted } : null;
}

function settingsFrom(data: unknown, route: string): NotificationSettings {
  const settings = settingsOf(data);
  if (!settings) {
    throw new InvalidResponseError(
      `${route}: expected { node_offline, node_online, push_enabled } as booleans`,
    );
  }
  return settings;
}

function nodeNotificationsFrom(data: unknown, route: string): NodeNotifications {
  const notifications = nodeNotificationsOf(data);
  if (!notifications) throw new InvalidResponseError(`${route}: expected { muted } as a boolean`);
  return notifications;
}

/** Hands the server this device's push token for the current session. */
export async function registerPushToken(
  token: string,
  platform: PushPlatform,
  client: ApiClient = api,
): Promise<void> {
  await client.put(PUSH_TOKEN_PATH, { body: { token, platform } });
}

/**
 * Removes `sessionToken`'s push token on the server. The header is set here, as logout does,
 * so this works once the app has forgotten the session. Nothing to remove is not an error.
 */
export async function unregisterPushToken(
  sessionToken: string,
  client: ApiClient = api,
): Promise<void> {
  await client.delete(PUSH_TOKEN_PATH, {
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
}

/** The signed-in account's notification settings. */
export async function fetchNotificationSettings(
  signal?: AbortSignal,
  client: ApiClient = api,
): Promise<NotificationSettings> {
  const data: unknown = await client.get(SETTINGS_PATH, { signal });
  return settingsFrom(data, `GET ${SETTINGS_PATH}`);
}

/** Changes the given settings and returns all of them as they now are. */
export async function updateNotificationSettings(
  patch: NotificationSettingsPatch,
  client: ApiClient = api,
): Promise<NotificationSettings> {
  const data: unknown = await client.patch(SETTINGS_PATH, { body: patch });
  return settingsFrom(data, `PATCH ${SETTINGS_PATH}`);
}

/** Whether one of the account's nodes is muted. A 404 once it is not on the account. */
export async function fetchNodeNotifications(
  nodeId: string,
  signal?: AbortSignal,
  client: ApiClient = api,
): Promise<NodeNotifications> {
  const data: unknown = await client.get(NODE_PATH, {
    params: { path: { node_id: nodeId } },
    signal,
  });
  return nodeNotificationsFrom(data, `GET ${NODE_PATH}`);
}

/** Mutes or unmutes one of the account's nodes. */
export async function setNodeMuted(
  nodeId: string,
  muted: boolean,
  client: ApiClient = api,
): Promise<NodeNotifications> {
  const data: unknown = await client.put(NODE_PATH, {
    params: { path: { node_id: nodeId } },
    body: { muted },
  });
  return nodeNotificationsFrom(data, `PUT ${NODE_PATH}`);
}

export const notificationSettingsQuery = (email: string) =>
  queryOptions({
    queryKey: [...OWNER_QUERY_ROOT, 'notifications', email] as const,
    queryFn: ({ signal }) => readForAccount(email, () => fetchNotificationSettings(signal)),
  });

export const nodeNotificationsQuery = (email: string, nodeId: string) =>
  queryOptions({
    queryKey: [...OWNER_QUERY_ROOT, 'node', email, nodeId, 'notifications'] as const,
    queryFn: ({ signal }) => readForAccount(email, () => fetchNodeNotifications(nodeId, signal)),
  });
