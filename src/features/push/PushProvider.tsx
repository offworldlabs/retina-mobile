import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState, Linking } from 'react-native';

import { OWNER_QUERY_ROOT, queryClient } from '@/api';
import { useAuth } from '@/auth';
import { subscribeSignOuts } from '@/auth/signOuts';
import { restoreSession } from '@/auth/tokenStore';
import { clearMapNote, requestMapFocus, requestMapNote } from '@/features/map/link';

import {
  alertTargetOf,
  CHECKING,
  clearShown,
  easProjectId,
  ensureChannel,
  loadRefused,
  nodeRefOf,
  permissionOf,
  samePermission,
  saveRefused,
  type AlertTarget,
} from './notifications';
import { createTokenRegistrar, type TokenRegistrar } from './registration';
import { alertFocusOf, nodeHref, OBJECT_GONE_NOTE } from './routing';
import type { Push, PushPermission } from './types';

// Shown in the foreground too: a node going offline or an anomalous object nearby is news while
// the app is open. Android shows no heads-up banner for a notification that plays no sound. Nothing
// is shown while nobody is signed in, as every notification is for an account; one that arrives
// while the app starts waits for the stored session.
try {
  Notifications.setNotificationHandler({
    handleNotification: async () => {
      const signedIn = (await restoreSession()) !== null;
      return {
        shouldShowBanner: signedIn,
        shouldShowList: signedIn,
        shouldPlaySound: signedIn,
        shouldSetBadge: false,
      };
    },
  });
} catch {
  // Runs while the app's root loads, so it must not stop the app: without it, a foreground
  // notification still shows, the library's default way.
}

const ignore = () => undefined;

/** What a tap leads to: a node's page, or the map on an anomalous object. */
type Target = { nodeRef: string } | AlertTarget;

function openSettings() {
  try {
    void Linking.openSettings().catch(ignore);
  } catch {
    // No settings page to open here; the screen still says what to change.
  }
}

const INERT: Push = {
  available: false,
  permission: CHECKING,
  request: () => Promise.resolve(CHECKING),
  openSettings: ignore,
};

const PushContext = createContext<Push>(INERT);

export function PushProvider({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const router = useRouter();
  const [projectId] = useState(easProjectId);
  const [permission, setPermission] = useState<PushPermission>(CHECKING);
  const permissionRef = useRef<PushPermission>(CHECKING);
  const reads = useRef(0);
  const registrar = useRef<TokenRegistrar | null>(null);
  const mounted = useRef(false);
  const stateRef = useRef(state);
  const taps = useRef({ seen: new Set<string>(), waiting: [] as Target[], coldStartRead: false });
  // The newest tap's number, so a slower lookup for an older one does not undo it.
  const newestTap = useRef(0);
  // The owner said no to the prompt on this device, on Android in an earlier run too (see
  // knowRefusal); cleared by a yes.
  const refused = useRef(false);
  const refusalRead = useRef<Promise<void> | null>(null);

  const apply = useCallback((next: PushPermission) => {
    permissionRef.current = next;
    setPermission((previous) => (samePermission(previous, next) ? previous : next));
    if (next.status === 'granted') {
      if (refused.current) void saveRefused(false);
      refused.current = false;
      registrar.current?.sync();
    }
  }, []);

  // Reads the stored no once per mount. Every answer waits for it, so the first one shown already
  // counts a no from an earlier run instead of offering the prompt for a moment. Never rejects.
  const knowRefusal = useCallback(() => {
    refusalRead.current ??= loadRefused().then((stored) => {
      refused.current = stored;
    });
    return refusalRead.current;
  }, []);

  // Resolves once read; never rejects. A failed read leaves the last answer until the next one.
  const readPermission = useCallback(() => {
    reads.current += 1;
    const run = reads.current;
    return Promise.all([Notifications.getPermissionsAsync(), knowRefusal()])
      .then(([settings]) => {
        if (run === reads.current && mounted.current) {
          apply(permissionOf(settings, refused.current));
        }
      })
      .catch(ignore);
  }, [apply, knowRefusal]);

  const request = useCallback(async (): Promise<PushPermission> => {
    try {
      await Promise.all([ensureChannel(), knowRefusal()]);
      const next = permissionOf(
        await Notifications.requestPermissionsAsync({
          ios: { allowAlert: true, allowSound: true },
        }),
        true,
      );
      if (next.status !== 'granted') {
        refused.current = true;
        void saveRefused(true);
      }
      // The owner's answer beats a read that started while the prompt was up.
      reads.current += 1;
      if (mounted.current) apply(next);
      return next;
    } catch {
      await readPermission();
      return permissionRef.current;
    }
  }, [apply, knowRefusal, readPermission]);

  useEffect(() => {
    mounted.current = true;
    void ensureChannel();
    const tokens = projectId
      ? createTokenRegistrar(projectId, () => permissionRef.current.status === 'granted')
      : null;
    registrar.current = tokens;
    void readPermission();
    const subscriptions = [
      // The owner may have changed it in the system settings meanwhile. A failed registration is
      // tried again here too.
      AppState.addEventListener('change', (status) => {
        if (status === 'active') void readPermission();
      }),
      // A node changed status while the app is open: My nodes and the node page catch up.
      Notifications.addNotificationReceivedListener((notification) => {
        if (nodeRefOf(notification)) {
          void queryClient.invalidateQueries({ queryKey: OWNER_QUERY_ROOT });
        }
      }),
      // The notifications already shown are for the account that has just left.
      {
        remove: subscribeSignOuts((event) => {
          if (event === 'signed-out') void clearShown();
          else tokens?.unregister();
        }),
      },
      ...(tokens
        ? [
            Notifications.addPushTokenListener(({ data }) => {
              if (typeof data === 'string') tokens.tokenChanged(data);
            }),
          ]
        : []),
    ];
    return () => {
      mounted.current = false;
      tokens?.stop();
      registrar.current = null;
      subscriptions.forEach((subscription) => subscription.remove());
    };
  }, [projectId, readPermission]);

  // A new state object comes with every change to the session, a new session for the same
  // account included.
  useEffect(() => {
    registrar.current?.sync();
  }, [state]);

  const open = useCallback(
    async (target: Target) => {
      newestTap.current += 1;
      const tap = newestTap.current;
      if ('objectId' in target) {
        // The map opens at once, clear of the last tap's note, and is told on which object, or that
        // it is gone, when the lookup returns. It applies either one that comes after it mounted.
        clearMapNote();
        try {
          router.navigate('/');
        } catch {
          // Not navigable right now; the notification has been handled either way.
        }
        const found = await alertFocusOf(target.objectId, target.alertId, stateRef.current);
        if (!mounted.current || tap !== newestTap.current) return;
        if (found.kind === 'found') requestMapFocus(found.focus);
        else requestMapNote(OBJECT_GONE_NOTE, found.alertId);
        return;
      }
      const href = await nodeHref(target.nodeRef, stateRef.current);
      if (!mounted.current) return;
      try {
        router.push(href);
      } catch {
        // Not navigable right now; the notification has been handled either way.
      }
    },
    [router],
  );

  const accept = useCallback(
    (response: Notifications.NotificationResponse) => {
      const { notification, actionIdentifier } = response;
      const nodeRef = nodeRefOf(notification);
      const target: Target | null = nodeRef
        ? { nodeRef }
        : alertTargetOf(notification.request.content.data);
      const id = notification.request.identifier;
      if (actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER || !target) return;
      // The tap that started the app can come both as the last response and to the listener.
      if (taps.current.seen.has(id)) return;
      taps.current.seen.add(id);
      // Kept natively for the whole process, so a reload of the app would open it again.
      try {
        Notifications.clearLastNotificationResponse();
      } catch {
        // Nothing kept to clear.
      }
      if (stateRef.current.status === 'loading') taps.current.waiting.push(target);
      else void open(target);
    },
    [open],
  );

  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener(accept);
    return () => subscription.remove();
  }, [accept]);

  // Taps wait for the session: which page a node ref leads to depends on the account. A tap on an
  // alert waits with them, so the tap that started the app is read once, whatever it was.
  useEffect(() => {
    stateRef.current = state;
    if (state.status === 'loading') return;
    const pending = taps.current;
    if (!pending.coldStartRead) {
      pending.coldStartRead = true;
      let last: Notifications.NotificationResponse | null = null;
      try {
        last = Notifications.getLastNotificationResponse();
      } catch {
        // No notification module in this build.
      }
      if (last) accept(last);
    }
    pending.waiting.splice(0).forEach((target) => void open(target));
  }, [state, accept, open]);

  const push = useMemo<Push>(
    () => ({ available: projectId !== null, permission, request, openSettings }),
    [projectId, permission, request],
  );
  return <PushContext.Provider value={push}>{children}</PushContext.Provider>;
}

/**
 * Push for this build and device. Outside a PushProvider an inert value that never throws:
 * not available, still checking, and calls that do nothing.
 */
export function usePush(): Push {
  return useContext(PushContext);
}
