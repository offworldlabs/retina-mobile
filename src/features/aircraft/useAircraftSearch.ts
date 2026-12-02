import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';

import {
  fetchNetworkAircraft,
  fetchViewAircraft,
  isRetryable,
  useIsOffline,
  type SearchAircraft,
} from '@/api';
import type { LiveAircraft } from '@/features/map/feed';
import { createAircraftIdentity, type AircraftIdentity } from '@/features/map/identity';
import { useLastMapBox } from '@/features/map/link';
import { useAppActive } from '@/features/map/useLiveAircraft';

import { noteApiRefusal, refusalOf, type SearchAccess } from './access';
import {
  filtersByType,
  isSearching,
  searchEntriesOf,
  searchResultsOf,
  WHOLE_NETWORK,
  type AircraftFilters,
  type NetworkSource,
  type SearchEntry,
  type SearchResult,
} from './search';

export type SearchScope = 'view' | 'network';

export type AircraftSearchState = {
  /** What the results cover: the whole network while an account with API access searches. */
  scope: SearchScope;
  /**
   * The account searches the whole network once there is a text or a filter; none yet, so no
   * source is asked and there are no results.
   */
  networkOnSearch: boolean;
  results: readonly SearchResult[];
  /** Aircraft in the sources before the text and the filters. */
  total: number;
  /** A source of the scope has not answered yet. */
  loading: boolean;
  /** The last failure other than a refusal or a rate limit; null after a success. */
  error: unknown;
  offline: boolean;
  /** The network source is rate limited: seconds until it asks again. */
  retryInS: number | null;
  /** The server cut down the map's view the search reads. */
  clipped: boolean;
};

const VIEW_REFRESH_MS = 5_000;
const NETWORK_REFRESH_MS = 15_000;
const DEFAULT_RETRY_AFTER_MS = 30_000;
// An answer is kept this long after the search stops showing it.
const KEEP_MS = 60_000;
const MAX_RETRIES = 2;

const VIEW_KEY = ['aircraft-search', 'view'] as const;
const NETWORK_KEY = ['aircraft-search', 'network'] as const;

const NO_ENTRIES: readonly SearchEntry[] = [];

/**
 * A wait before the data API is asked again: the server's Retry-After after a 429, or one refresh
 * after a refusal, during which the search covers the view. `now` is the clock as last ticked.
 */
type Pause = { until: number; now: number; rateLimited: boolean };

// Refusals and rate limits are answered by the access state and the pause, never by asking again.
const retryOf = (failureCount: number, error: unknown) =>
  failureCount < MAX_RETRIES && isRetryable(error) && refusalOf(error) === null;

/**
 * A view frame's entries one per aircraft, under the id the map shows it by: identity.ts reads
 * only the keys, the position, the age and the source, so each entry goes in as those and comes
 * back as itself.
 */
function resolveView(
  identity: AircraftIdentity,
  aircraft: readonly SearchAircraft[],
  now: number,
): SearchEntry[] {
  const entryOf = new Map<LiveAircraft, SearchAircraft>();
  const keyed = aircraft.map((entry) => {
    const { hex, lat, lon, seen, multinode, position_source, adsb_hex, predecessor_hex } = entry;
    const key: LiveAircraft = {
      hex,
      lat,
      lon,
      seen,
      multinode,
      position_source,
      adsb_hex,
      predecessor_hex,
    };
    entryOf.set(key, entry);
    return key;
  });
  const entries: SearchEntry[] = [];
  for (const [id, key] of identity.resolve(keyed, now)) {
    const entry = entryOf.get(key);
    if (entry) entries.push([id, entry]);
  }
  return entries;
}

/**
 * Aircraft matching `text` and `filters`, the web map's way. Without API access the map's last view
 * is searched, asked when the screen comes into focus and every 5 s. With it the whole network is
 * searched instead, once there is a text or a filter: the data API's whole feed, asked then and
 * every 15 s while the search lasts, never for a text; with neither, nothing is asked. The data API
 * sends no type, so while the type filter keeps drones or aircraft the map's last view is asked
 * too, then and every 15 s, and its row for an aircraft wins over the data API's: the type is known
 * for the aircraft in the map's view, which is all the web's type filter covers. Otherwise the view
 * is never asked for an account with API access, as it carries every aircraft's trail and weighs
 * many times the data API's answer, nor before the access is known. The text and the filters are
 * applied on the device to what the source last answered, so typing asks nothing and shows no
 * stale answer. Nothing is asked while the calling screen is out of focus or the app is in the
 * background, and a request under way then, or when its source is let go, is cancelled. A refusal
 * turns the account's access off and the search back to the view; a rate limit keeps the last
 * answer and waits as long as the server asked, counting down only while the screen is in focus.
 */
export function useAircraftSearch(
  text: string,
  filters: AircraftFilters,
  access: SearchAccess,
): AircraftSearchState {
  const queryClient = useQueryClient();
  const focused = useIsFocused();
  const foreground = useAppActive();
  const offline = useIsOffline();
  const box = useLastMapBox();
  const active = focused && foreground;
  const [identity] = useState(createAircraftIdentity);
  const [pause, setPause] = useState<Pause | null>(null);

  const refusedLately = pause !== null && !pause.rateLimited;
  const networkOpen = access.kind === 'entitled' && !refusedLately;
  const viewOpen = !networkOpen && access.kind !== 'checking';
  const searching = isSearching(text, filters);
  const scope: SearchScope = networkOpen && searching ? 'network' : 'view';
  const paused = pause !== null;
  // The view types a whole-network search, and waits out the data API's pauses with it.
  const typing = scope === 'network' && filtersByType(filters);
  const viewRead = viewOpen || typing;
  const viewAsked = viewOpen || (typing && !paused);
  const viewOn = active && viewAsked;
  const networkOn = active && scope === 'network' && !paused;

  useEffect(() => {
    if (!paused || !active) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setPause((held) => (held === null || now >= held.until ? null : { ...held, now }));
    }, 1000);
    return () => clearInterval(timer);
  }, [paused, active]);

  const view = useQuery({
    queryKey: [...VIEW_KEY, box],
    queryFn: async ({ signal }) => {
      const frame = await fetchViewAircraft(box, signal);
      return {
        entries: resolveView(identity, frame.aircraft, Date.now()),
        clipped: frame.clipped,
      };
    },
    enabled: viewOn,
    subscribed: viewRead,
    refetchInterval: viewOn ? (viewOpen ? VIEW_REFRESH_MS : NETWORK_REFRESH_MS) : false,
    staleTime: 0,
    gcTime: KEEP_MS,
    placeholderData: keepPreviousData,
    retry: retryOf,
  });

  const network = useQuery({
    queryKey: NETWORK_KEY,
    queryFn: async ({ signal }) => {
      try {
        return await fetchNetworkAircraft(WHOLE_NETWORK, signal);
      } catch (error) {
        const refusal = noteApiRefusal(error);
        if (refusal) {
          const now = Date.now();
          const rateLimited = refusal.kind === 'rate-limited';
          const waitMs = rateLimited
            ? (refusal.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS)
            : NETWORK_REFRESH_MS;
          setPause({ until: now + waitMs, now, rateLimited });
        }
        throw error;
      }
    },
    enabled: networkOn,
    // Out of the search, the answer is let go like an unmounted one: a search started again within
    // KEEP_MS shows it until the fresh answer lands, a later one waits for the fresh answer.
    subscribed: scope === 'network',
    refetchInterval: networkOn ? NETWORK_REFRESH_MS : false,
    staleTime: 0,
    gcTime: KEEP_MS,
    retry: retryOf,
  });

  // A request under way stops as soon as its source is off.
  useEffect(() => {
    if (!viewOn) return;
    return () => void queryClient.cancelQueries({ queryKey: VIEW_KEY });
  }, [viewOn, queryClient]);
  useEffect(() => {
    if (!networkOn) return;
    return () => void queryClient.cancelQueries({ queryKey: NETWORK_KEY });
  }, [networkOn, queryClient]);

  const viewEntries = viewRead ? (view.data?.entries ?? NO_ENTRIES) : NO_ENTRIES;
  // The data API's rows go under the id the identity knows each hex by: the one the view frame read
  // alongside them gives it, as total and results re-run with every view answer, else the hex.
  const networkSource = useMemo<NetworkSource | undefined>(
    () =>
      scope === 'network' && network.data
        ? { aircraft: network.data, idFor: identity.idFor }
        : undefined,
    [scope, network.data, identity],
  );
  const total = useMemo(
    () => searchEntriesOf(viewEntries, networkSource).length,
    [viewEntries, networkSource],
  );
  const results = useMemo(
    () => searchResultsOf(viewEntries, text, filters, networkSource),
    [viewEntries, text, filters, networkSource],
  );

  const viewWaiting =
    access.kind === 'checking' ||
    (viewAsked && (view.isPlaceholderData || view.status === 'pending'));
  const networkWaiting = scope === 'network' && !paused && network.status === 'pending';
  const failure = [viewRead ? view.error : null, scope === 'network' ? network.error : null].find(
    (error) => error !== null && refusalOf(error) === null,
  );
  const rateLimited = scope === 'network' && pause !== null && pause.rateLimited;
  return {
    scope,
    networkOnSearch: networkOpen && !searching,
    results,
    total,
    loading: !offline && (viewWaiting || networkWaiting),
    error: failure ?? null,
    offline,
    retryInS: rateLimited ? Math.max(1, Math.ceil((pause.until - pause.now) / 1000)) : null,
    clipped: viewRead && view.data?.clipped === true,
  };
}
