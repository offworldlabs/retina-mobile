import type { Href } from 'expo-router';

import { fetchNetworkAircraft, myNodesQuery, queryClient } from '@/api';
import type { AuthState } from '@/auth';
import { WHOLE_NETWORK } from '@/features/aircraft/search';
import { createAircraftIdentity } from '@/features/map/identity';
import type { MapFocusRequest } from '@/features/map/link';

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

/**
 * Where the map is to look for the object a push is about: its place in the whole-network feed, as
 * a search result is opened on the map. The object is named by a hex the feed listed it under, which
 * the map's identity also knows it by after the server re-keys it. Null when the feed no longer
 * lists it or cannot be read, signed in or not; never rejects.
 */
export async function alertFocusOf(objectId: string): Promise<MapFocusRequest | null> {
  try {
    const rows = await fetchNetworkAircraft(WHOLE_NETWORK);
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
    return {
      hex: found.hex,
      lat: found.lat,
      lon: found.lon,
      callsign: found.flight?.trim() || null,
    };
  } catch {
    // Offline, or the feed refused the account: the map says the object is gone.
    return null;
  }
}
