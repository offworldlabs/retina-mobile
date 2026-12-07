import * as Location from 'expo-location';
import type { Href } from 'expo-router';

import {
  alertSettingsQuery,
  fetchAlertObjectId,
  fetchNetworkAircraft,
  fetchViewAircraft,
  myNodesQuery,
  queryClient,
  type SearchAircraft,
} from '@/api';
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

// An alert only names objects that can come into view of the account's place, so the object is
// looked for this far from it.
const LOOK_RADIUS_KM = 100;
const KM_PER_DEGREE = 111;
// The server cuts a box longer than MAP_VIEWPORT_MAX_KM (500 by default) down around its centre
// (services/viewport.py); this stays a little under, whatever the latitude.
const MAX_BOX_KM = 480;
const RADIANS = Math.PI / 180;

function placeOf(lat: number, lon: number): Place | null {
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

/**
 * The place the account's alerts are for: the fixed place it saved, or where the phone last was
 * while the app may read that, never asking to and never starting a fix. Null when there is none.
 */
async function accountPlaceOf(state: AuthState): Promise<Place | null> {
  if (state.status !== 'signed-in') return null;
  try {
    const query = alertSettingsQuery(state.email);
    const settings =
      queryClient.getQueryData(query.queryKey) ?? (await queryClient.fetchQuery(query));
    if (settings.mode === 'fixed') {
      return (
        settings.fixed_location && placeOf(settings.fixed_location.lat, settings.fixed_location.lon)
      );
    }
    if (!(await Location.getForegroundPermissionsAsync()).granted) return null;
    const last = await Location.getLastKnownPositionAsync();
    return last && placeOf(last.coords.latitude, last.coords.longitude);
  } catch {
    return null;
  }
}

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

/** The object's place among `rows`, under any hex the map knows it by, as a search result opens. */
function focusIn(rows: readonly SearchAircraft[], objectId: string): MapFocusRequest | null {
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
  const found = shown.get(identity.idFor(objectId));
  if (!found) return null;
  return { hex: found.hex, lat: found.lat, lon: found.lon, callsign: found.flight?.trim() || null };
}

async function focusNear(place: Place, objectId: string): Promise<MapFocusRequest | null> {
  try {
    const box = boxAround(place);
    return box && focusIn((await fetchViewAircraft(box)).aircraft, objectId);
  } catch {
    return null;
  }
}

async function focusInNetwork(objectId: string): Promise<MapFocusRequest | null> {
  try {
    return focusIn(await fetchNetworkAircraft(WHOLE_NETWORK), objectId);
  } catch {
    // Offline, or the account has no data API access: the feed refuses it.
    return null;
  }
}

async function focusOf(place: Place, objectId: string): Promise<MapFocusRequest | null> {
  return (await focusNear(place, objectId)) ?? (await focusInNetwork(objectId));
}

/** The id the alert's object has now, which the server may have changed since the push. */
async function currentObjectOf(alertId: string): Promise<string | null> {
  try {
    return await fetchAlertObjectId(alertId);
  } catch {
    // The alert has expired or was turned off, the session ended, or the server is out of reach.
    return null;
  }
}

/**
 * Where the map is to look for the object a push is about, as a search result is opened on it. The
 * public view feed is read around the account's place (its fixed place, or where the phone last
 * was), else around the middle of the map's last view; the whole-network feed, which only accounts
 * with data API access may read, comes after. The object is named by a hex the feed listed it
 * under, which the map's identity also knows it by after the server re-keys it. When neither feed
 * lists the push's id and the account is signed in, the alert is asked for the id its object has
 * now, which is looked for the same two ways, once. Null when none is listed or they cannot be
 * read; never rejects.
 */
export async function alertFocusOf(
  objectId: string,
  alertId: string | undefined,
  state: AuthState,
): Promise<MapFocusRequest | null> {
  const place = (await accountPlaceOf(state)) ?? centreOf(lastMapBox());
  const focus = await focusOf(place, objectId);
  if (focus || !alertId || state.status !== 'signed-in') return focus;
  const current = await currentObjectOf(alertId);
  return current && current !== objectId ? focusOf(place, current) : null;
}
