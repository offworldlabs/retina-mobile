import type { Href } from 'expo-router';

import { myNodesQuery, queryClient } from '@/api';
import type { AuthState } from '@/auth';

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
