import type { Href } from 'expo-router';

import {
  fetchAlertObject,
  fetchNetworkAircraft,
  fetchViewAircraft,
  HttpError,
  myNodesQuery,
  NetworkError,
  queryClient,
  TimeoutError,
  type SearchAircraft,
} from '@/api';
import { isOffline, subscribe } from '@/api/network';
import type { AuthState } from '@/auth';
import { WHOLE_NETWORK } from '@/features/aircraft/search';
import { feedBoxOf, type FeedBox } from '@/features/map/feed';
import { createAircraftIdentity } from '@/features/map/identity';
import { lastMapBox, type MapFocusRequest } from '@/features/map/link';

const MY_NODES: Href = '/(tabs)/nodes';

/**
 * Where a tap on a push about `nodeRef` leads: that node's page while it is on the signed-in
 * account, else My nodes (signed out, the node has moved on, or the list could not be read).
 */
export async function nodeHref(nodeRef: string, state: AuthState): Promise<Href> {
  if (state.status !== 'signed-in') return MY_NODES;
  try {
    // The push names the node by its public ref; its page is keyed by node_id.
    const nodes = await queryClient.fetchQuery(myNodesQuery(state.email));
    const node = nodes.find((candidate) => candidate.node_ref === nodeRef);
    if (node) return { pathname: '/nodes/[id]', params: { id: node.node_id } };
  } catch {
    // Offline, or the session ended meanwhile: My nodes says which.
  }
  return MY_NODES;
}

/** What the map says when a push's object is not in the feed. */
export const OBJECT_GONE_NOTE = 'That object is no longer in view.';

type Place = { lat: number; lon: number };

// The object is looked for this far from where its path puts it (or, with no path, from the middle
// of the map's last view).
const LOOK_RADIUS_KM = 100;
const KM_PER_DEGREE = 111;
// The server cuts a box longer than MAP_VIEWPORT_MAX_KM (500 by default) down around its centre
// (services/viewport.py); this stays a little under, whatever the latitude.
const MAX_BOX_KM = 480;
const RADIANS = Math.PI / 180;

/** The middle of a feed box, across the antimeridian too. */
function centreOf([south, west, north, east]: FeedBox): Place {
  const span = east >= west ? east - west : east - west + 360;
  return { lat: (south + north) / 2, lon: ((west + span / 2 + 540) % 360) - 180 };
}

/** The feed's box LOOK_RADIUS_KM each way around `place`, cut to what the server takes whole. */
function boxAround({ lat, lon }: Place): FeedBox | null {
  const halfLat = LOOK_RADIUS_KM / KM_PER_DEGREE;
  const south = Math.max(-90, lat - halfLat);
  const north = Math.min(90, lat + halfLat);
  // The server measures a box's width on its parallel nearest the equator.
  const widest = south <= 0 && north >= 0 ? 0 : Math.min(Math.abs(south), Math.abs(north));
  const halfLon = Math.min(
    halfLat / Math.cos(lat * RADIANS),
    MAX_BOX_KM / 2 / (KM_PER_DEGREE * Math.cos(widest * RADIANS)),
  );
  return feedBoxOf({ south, north, west: lon - halfLon, east: lon + halfLon });
}

/**
 * The place of the first of `objectIds` among `rows`, under any hex the map knows it by, as a
 * search result opens.
 */
function focusIn(
  rows: readonly SearchAircraft[],
  objectIds: readonly string[],
): MapFocusRequest | null {
  const identity = createAircraftIdentity();
  const shown = identity.resolve(
    rows.map((row) => ({
      hex: row.hex,
      lat: row.lat,
      lon: row.lon,
      flight: row.flight,
      seen: row.seen,
      multinode: row.multinode,
      position_source: row.position_source,
      adsb_hex: row.adsb_hex,
      predecessor_hex: row.predecessor_hex,
    })),
    Date.now(),
  );
  for (const objectId of objectIds) {
    const found = shown.get(identity.idFor(objectId));
    if (found) {
      return {
        hex: found.hex,
        lat: found.lat,
        lon: found.lon,
        callsign: found.flight?.trim() || null,
      };
    }
  }
  return null;
}

// A tap made while the OS still says there is no connection (as the app is just back from the
// background) waits this long at most for it before asking.
const ONLINE_WAIT_MS = 3000;
// A lookup that found nothing because a request got no answer is made once more after this long.
const RETRY_AFTER_MS = 1500;

/** Resolves when the OS no longer says the device is offline, or after `waitMs`. */
function whenOnline(waitMs: number): Promise<void> {
  if (!isOffline()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const unsubscribe = subscribe((offline) => {
      if (!offline) done();
    });
    const timer = setTimeout(done, waitMs);
  });
}

/** Whether the server was never heard from (as against it answering no, or answering badly). */
function unanswered(error: unknown): boolean {
  return (
    error instanceof NetworkError ||
    error instanceof TimeoutError ||
    (error instanceof HttpError && error.status >= 500)
  );
}

/**
 * One pass over the lookups: the focus, the alert if its prediction was read, and whether a
 * request of it got no answer.
 */
async function lookUp(
  objectId: string,
  alertId: string | undefined,
  state: AuthState,
): Promise<{ focus: MapFocusRequest | null; readAlert: string | undefined; unreached: boolean }> {
  let unreached = false;
  const ask = async <T>(read: () => Promise<T>): Promise<T | null> => {
    try {
      return await read();
    } catch (error) {
      // A refusal (the alert expired or was turned off, the session ended, no data API access) is an
      // answer; only the lack of one is worth asking again.
      unreached ||= unanswered(error);
      return null;
    }
  };
  const current =
    alertId && state.status === 'signed-in' ? await ask(() => fetchAlertObject(alertId)) : null;
  const objectIds =
    current && current.objectId !== objectId ? [objectId, current.objectId] : [objectId];
  const place = current?.position ?? centreOf(lastMapBox());
  const near = await ask(async () => {
    const box = boxAround(place);
    return box && focusIn((await fetchViewAircraft(box)).aircraft, objectIds);
  });
  const focus =
    near ?? (await ask(async () => focusIn(await fetchNetworkAircraft(WHOLE_NETWORK), objectIds)));
  // Only an alert whose prediction was read has a path to look along in the sky.
  const readAlert = current && alertId ? alertId : undefined;
  return {
    focus: focus && readAlert ? { ...focus, alertId: readAlert } : focus,
    readAlert,
    unreached,
  };
}

/**
 * What a tap's lookup came to: the object's place, or that it is gone from the feeds. A gone
 * object carries the alert's id when the alert's prediction was read, and none when it could not
 * be.
 */
export type AlertLookup =
  { kind: 'found'; focus: MapFocusRequest } | { kind: 'gone'; alertId?: string };

/**
 * Where the map is to look for the object a push is about, as a search result is opened on it. A
 * signed-in account's alert is asked for the object it has now and where its path puts it, and the
 * public view feed is read around that place; without an answer it is read around the middle of
 * the map's last view. The account's own place is never used: it would be in the URL. The push's id
 * and the alert's current one are both looked for, under any hex the map knows the object by. The
 * whole-network feed, which only accounts with data API access may read, comes after. Gone when
 * none lists the object or they cannot be read; never rejects.
 *
 * A tap that finds nothing while a request got no answer (the network is not ready right after the
 * app returns from the background) waits a moment and looks once more; that second pass is final,
 * and its read of the alert's prediction alone decides whether a gone object carries the alert.
 * When every request was answered the answer is immediate.
 */
export async function alertFocusOf(
  objectId: string,
  alertId: string | undefined,
  state: AuthState,
): Promise<AlertLookup> {
  await whenOnline(ONLINE_WAIT_MS);
  let pass = await lookUp(objectId, alertId, state);
  if (!pass.focus && pass.unreached) {
    await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
    pass = await lookUp(objectId, alertId, state);
  }
  if (pass.focus) return { kind: 'found', focus: pass.focus };
  return { kind: 'gone', ...(pass.readAlert === undefined ? {} : { alertId: pass.readAlert }) };
}
