import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useState, useSyncExternalStore } from 'react';
import { Alert, AppState, useWindowDimensions, View } from 'react-native';

import { mySessionsQuery, revokeMySession, revokeOtherSessions } from '@/api';
import { Button, ThemedText } from '@/components';
import { useTheme } from '@/theme';

import { Card } from './Card';
import { errorTextOf, revokedOthersMessage, sessionRowsOf, type SessionRow } from './model';

const DASH = '—';

/** Width of the detail labels' column, in points at the default text size. */
const LABEL_COLUMN_WIDTH = 84;

/** The text scale up to which the longest label, "Last active", fits that column on one line. */
const LABEL_COLUMN_MAX_SCALE = 1.5;

/** What the busy state names when every other session is being signed out. */
const OTHERS = 'others';

function subscribeAppState(onChange: () => void): () => void {
  const subscription = AppState.addEventListener('change', onChange);
  return () => subscription.remove();
}

const appIsActive = () => AppState.currentState === 'active';

/** Where the account is signed in, with each other device's session ended on its own or all at once. */
export function SessionsSection({ email }: { email: string }) {
  const { colors, spacing, radius } = useTheme();
  const queryClient = useQueryClient();
  const focused = useIsFocused();
  const foreground = useSyncExternalStore(subscribeAppState, appIsActive);
  // Other devices sign in and out while the tab stays mounted, so the list is read each time it
  // comes into view, and each time the app comes back to the foreground with it in view, however
  // recently it was read. Out of view or in the background nothing observes it, so nothing reads
  // it then (the refetch on focus or on reconnecting, an invalidation, a retry), and a read under
  // way is cancelled. The last list is kept for the next time it shows.
  const sessions = useQuery({
    ...mySessionsQuery(email),
    subscribed: focused && foreground,
    refetchOnMount: 'always',
    gcTime: Infinity,
  });
  const rows = sessionRowsOf(sessions.data ?? []);
  const hasOthers = rows.some((row) => row.canSignOut);

  // A row id while that row is being signed out, OTHERS while every other one is.
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: mySessionsQuery(email).queryKey });

  const signOutRow = async (row: SessionRow) => {
    if (busy || !row.canSignOut) return;
    setBusy(row.id);
    setFailure(null);
    setDone(null);
    try {
      await revokeMySession(row.id);
      setDone(`Signed out ${row.device}.`);
      await refresh();
    } catch (e) {
      setFailure(`Could not sign out ${row.device}. ${errorTextOf(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const signOutOthers = async () => {
    if (busy) return;
    setBusy(OTHERS);
    setFailure(null);
    setDone(null);
    try {
      setDone(revokedOthersMessage(await revokeOtherSessions()));
      await refresh();
    } catch (e) {
      setFailure(`Could not sign out the other sessions. ${errorTextOf(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const confirmSignOutOthers = () =>
    Alert.alert(
      'Sign out everywhere else?',
      'Every other device will need a link or a code from a new email to sign in again.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out', style: 'destructive', onPress: () => void signOutOthers() },
      ],
    );

  let body;
  if (sessions.isPending) {
    body = <ThemedText color="muted">Loading…</ThemedText>;
  } else if (sessions.isError && !sessions.data) {
    body = (
      <View style={{ gap: spacing.lg }}>
        <ThemedText
          variant="caption"
          color="error"
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          {`Could not load your sessions. ${errorTextOf(sessions.error)}`}
        </ThemedText>
        <Button variant="secondary" label="Try again" onPress={() => void sessions.refetch()} />
      </View>
    );
  } else if (rows.length === 0) {
    body = <ThemedText color="muted">No signed-in devices to show.</ThemedText>;
  } else {
    body = (
      <View style={{ gap: spacing.lg }}>
        {rows.map((row) => (
          <View
            key={row.id}
            style={{
              gap: spacing.md,
              padding: spacing.lg,
              borderRadius: radius.md,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.bgSunk,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: spacing.md,
              }}
            >
              <ThemedText variant="heading" style={{ flexShrink: 1 }}>
                {row.device}
              </ThemedText>
              {row.current ? (
                <View
                  style={{
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.xs,
                    borderRadius: radius.sm,
                    backgroundColor: colors.accentWash,
                  }}
                >
                  <ThemedText variant="micro" color="accent">
                    This device
                  </ThemedText>
                </View>
              ) : null}
            </View>
            <Detail label="Network" value={row.network ?? DASH} mono />
            <Detail label="Last active" value={row.lastActive} />
            <Detail label="Signed in" value={row.signedIn} />
            {row.canSignOut ? (
              <Button
                variant="secondary"
                label={busy === row.id ? 'Signing out…' : 'Sign out'}
                accessibilityLabel={`Sign out ${row.device}`}
                disabled={busy !== null}
                onPress={() => void signOutRow(row)}
              />
            ) : null}
          </View>
        ))}
        {!hasOthers ? (
          <ThemedText variant="caption" color="muted">
            No other device is signed in to your account.
          </ThemedText>
        ) : null}
      </View>
    );
  }

  return (
    <Card
      title="Sessions"
      action={
        hasOthers ? (
          <Button
            variant="secondary"
            label={busy === OTHERS ? 'Signing out…' : 'Sign out everywhere else'}
            accessibilityLabel="Sign out everywhere else"
            disabled={busy !== null}
            onPress={confirmSignOutOthers}
          />
        ) : null
      }
    >
      {body}
      {failure ? (
        <ThemedText
          variant="caption"
          color="error"
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          {failure}
        </ThemedText>
      ) : null}
      {done ? (
        <ThemedText variant="caption" color="secondary" accessibilityLiveRegion="polite">
          {done}
        </ThemedText>
      ) : null}
    </Card>
  );
}

function Detail({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  const { spacing } = useTheme();
  const { fontScale } = useWindowDimensions();
  // Past the scale where the longest label fills the column, each label sits over its value
  // with the full width, so no word breaks inside the column.
  const stacked = fontScale > LABEL_COLUMN_MAX_SCALE;
  return (
    <View style={stacked ? { gap: spacing.xs } : { flexDirection: 'row', gap: spacing.md }}>
      <ThemedText
        variant="caption"
        color="muted"
        style={stacked ? undefined : { width: LABEL_COLUMN_WIDTH }}
      >
        {label}
      </ThemedText>
      <ThemedText
        variant={mono ? 'mono' : 'caption'}
        color="secondary"
        style={stacked ? undefined : { flex: 1 }}
        selectable
      >
        {value}
      </ThemedText>
    </View>
  );
}
