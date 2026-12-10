import { useNavigationContainerRef, useRouter } from 'expo-router';
import { useCallback } from 'react';

type Container = ReturnType<typeof useNavigationContainerRef>;
type NavState = { routes: readonly { name: string; state?: NavState }[]; index?: number };

// The screen on top: the route each navigator, from the root down, has focused.
const topOf = ({ routes, index = routes.length - 1 }: NavState): string | undefined => {
  const route = routes[index];
  return route?.state ? topOf(route.state) : route?.name;
};

// How long a press keeps every entry shut while the sky view has not appeared. The router only
// queues a push and the screen's first render comes with it, so a busy phone can take a second;
// a push that went nowhere (an unknown route, a navigator not mounted yet) frees the entries after
// this, because nothing else will tell us.
const OPENING_MS = 3000;

// Set from the press that opens the sky view until the view has been closed again. Module state,
// not a component's: the entries are separate components and the map unmounts the sky button while
// the sky view is up. It takes the navigator's state and settles what it says about the view.
let holding: ((state: NavState) => void) | null = null;

/** Shuts the entries until the sky view just asked for has been shown and closed. */
function hold(container: Container) {
  let opened = false;
  const release = () => {
    clearTimeout(timer);
    stopWatching();
    if (holding === settle) holding = null;
  };
  // Closed is the sky screen no longer on top after it was: the back swipe, the screen's own close,
  // a replace and a screen put over it all end that way, and an app that was backgrounded and
  // comes back with the view still up changes nothing.
  const settle = (state: NavState) => {
    if (topOf(state) === 'sky') {
      opened = true;
      clearTimeout(timer);
    } else if (opened) {
      release();
    }
  };
  const timer = setTimeout(release, OPENING_MS);
  const stopWatching = container.addListener('state', ({ data }) => {
    if (data.state) settle(data.state);
  });
  holding = settle;
  return release;
}

/**
 * What the entries to the sky view call, with the alert to look at or none. While a sky view it
 * opened is up, a press from any entry does nothing; once that view is closed the next one opens.
 */
export function useOpenSky(): (alertId?: string) => void {
  const router = useRouter();
  const container = useNavigationContainerRef();
  return useCallback(
    (alertId) => {
      // A root mounted since the press has no listener of ours, so the close is read off its state.
      if (holding && container.isReady()) holding(container.getRootState());
      if (holding) return;
      const release = hold(container);
      try {
        router.push(alertId ? { pathname: '/sky', params: { alertId } } : '/sky');
      } catch {
        // Not navigable right now, as the push notification's tap treats it: nothing opened, so
        // nothing stays held, and the press does not crash.
        release();
      }
    },
    [container, router],
  );
}
