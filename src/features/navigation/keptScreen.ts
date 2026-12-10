import { useNavigationContainerRef } from 'expo-router';
import { CommonActions, type NavigationState } from 'expo-router/react-navigation';
import { useEffect } from 'react';

// Memory only: a cold start begins in a new JS runtime with nothing kept, so it opens as launched.
let kept: { launch: string; state: NavigationState } | undefined;
let newestMount = 0;

// The screens of the mailed one-time links. Each checks its token as it mounts, and once the link
// is spent a second mount would only say it is no longer valid.
const ONE_TIME_LINK = /^auth\/\w+\/\[token\]$/;

type Tree = { index?: number; routes: readonly { name: string; params?: object; state?: Tree }[] };

/** The screen a state shows: the focused route of every navigator, by name and params. */
function shownIn(state: Tree | undefined): unknown[] {
  const route = state?.routes[state.index ?? 0];
  return route ? [route.name, route.params, ...shownIn(route.state)] : [];
}

/** `state` without one-time link screens; the screen under one that was in front shows instead. */
function withoutLinkScreens<T extends Tree>(state: T): T {
  const stays = (route: Tree['routes'][number]) => !ONE_TIME_LINK.test(route.name);
  const shown = state.routes.slice(0, (state.index ?? 0) + 1).filter(stays).length;
  const routes = state.routes
    .filter(stays)
    .map((route) => (route.state ? { ...route, state: withoutLinkScreens(route.state) } : route));
  return { ...state, index: Math.max(shown - 1, 0), routes };
}

/**
 * Keeps the user on the screen they were on when the app mounts again in the same JS runtime.
 * Android recreates the activity for a setting it does not take in place (font size, display
 * size, bold text). React Native keeps the runtime and mounts the app afresh in the new activity,
 * which opens where the old activity was launched (its link, or the map), so the new mount puts
 * back the navigation state the previous one last had. A mount that opens anywhere else was
 * started by a new link or launch: that wins, and the screen is kept from there on.
 */
export function useKeepScreenAcrossRemount(): void {
  const navigation = useNavigationContainerRef();
  useEffect(() => {
    const mount = ++newestMount;
    // The router binds the container before the layouts' effects run. Without it there is no
    // launch to compare, so nothing is left for a later mount to put back.
    if (!navigation.isReady()) {
      kept = undefined;
      return;
    }
    const opened = navigation.getRootState();
    const launch = JSON.stringify(shownIn(opened));
    if (kept?.launch === launch) {
      // Sync: a queued action needs this mount's navigators, whose effects run after this one.
      const restored = withoutLinkScreens(kept.state);
      navigation.dispatchSync({ ...CommonActions.reset(restored), target: opened.key });
    } else {
      kept = { launch, state: opened };
    }
    return navigation.addListener('state', () => {
      // Only the newest mount records, whichever root Android tears down first.
      if (mount === newestMount) kept = { launch, state: navigation.getRootState() };
    });
  }, [navigation]);
}
