import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, ScrollView, useWindowDimensions, View } from 'react-native';

import { myAccessQuery, myKeysQuery, revokeMyKey } from '@/api';
import { Button, ThemedText } from '@/components';
import { accessViewOf, errorTextOf, keyRowsOf } from '@/features/account/model';
import { useTheme } from '@/theme';

import { Card } from './Card';
import { CreateKeyPanel } from './CreateKeyPanel';

const statusColor = { Active: 'accent', Revoked: 'error', Paused: 'warning' } as const;

const BEARER_SAMPLE = 'Authorization: Bearer <key>';
const SOCKET_SAMPLE = '?apikey=<key>';

/**
 * The text scale up to which "Authorization:", the longest run of the samples with no space to
 * wrap at, fits one card line on a 320 pt wide screen: its 14 Menlo characters take 219 pt at
 * scale 2 and the line is 254 pt. Past it the samples leave the sentence for lines of their own.
 */
const SAMPLES_INLINE_MAX_SCALE = 2;

export function ApiKeysCard({ email }: { email: string }) {
  const { colors, spacing, radius } = useTheme();
  const { fontScale } = useWindowDimensions();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const access = useQuery(myAccessQuery(email));
  const keys = useQuery({
    ...myKeysQuery(email),
    enabled: !!access.data && access.data.kind !== 'admin',
  });
  const revoke = useMutation({
    mutationFn: ({ id }: { id: string; name: string }) => revokeMyKey(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: myKeysQuery(email).queryKey }),
  });

  if (!access.data || access.data.kind === 'admin') return null;

  const { entitled } = access.data;
  const rows = keyRowsOf(keys.data ?? [], entitled);
  const canCreate = accessViewOf(access.data).canCreateKeys;

  const confirmRevoke = (id: string, name: string) =>
    Alert.alert(`Revoke ${name}?`, 'Anything using it stops working at once.', [
      { text: 'Keep', style: 'cancel' },
      { text: 'Revoke key', style: 'destructive', onPress: () => revoke.mutate({ id, name }) },
    ]);

  let list;
  if (keys.data) {
    list =
      rows.length === 0 ? (
        <ThemedText color="secondary">No keys yet</ThemedText>
      ) : (
        rows.map((row) => (
          <View
            key={row.id}
            style={{
              gap: spacing.sm,
              padding: spacing.lg,
              borderRadius: radius.md,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.bgSunk,
            }}
          >
            <ThemedText variant="heading">{row.name}</ThemedText>
            <ThemedText variant="mono" color="secondary">
              {row.masked}
            </ThemedText>
            <ThemedText variant="caption" color="secondary">
              {`Created ${row.created}`}
            </ThemedText>
            <ThemedText variant="caption" color="secondary">
              {`Last used ${row.lastUsed}`}
            </ThemedText>
            <ThemedText variant="label" color={statusColor[row.status]}>
              {row.status}
            </ThemedText>
            {row.canRevoke && (
              <Button
                variant="secondary"
                label={revoke.isPending && revoke.variables?.id === row.id ? 'Revoking…' : 'Revoke'}
                accessibilityLabel={`Revoke ${row.name}`}
                disabled={revoke.isPending}
                onPress={() => confirmRevoke(row.id, row.name)}
              />
            )}
          </View>
        ))
      );
  } else if (keys.isError) {
    list = (
      <>
        <ThemedText color="error">
          {`Could not load your keys. ${errorTextOf(keys.error)}`}
        </ThemedText>
        <Button
          variant="secondary"
          label="Try again"
          disabled={keys.isFetching}
          onPress={() => void keys.refetch()}
        />
      </>
    );
  } else {
    list = <ThemedText color="secondary">Loading…</ThemedText>;
  }

  return (
    <Card
      title="Keys"
      action={
        canCreate && !creating ? (
          <Button label="Create key" onPress={() => setCreating(true)} />
        ) : undefined
      }
    >
      <View style={{ gap: spacing.lg }}>
        {fontScale > SAMPLES_INLINE_MAX_SCALE ? (
          <View style={{ gap: spacing.md }}>
            <ThemedText color="secondary">
              {'Send a key as the '}
              <ThemedText variant="mono">x-apikey</ThemedText>
              {' header or as:'}
            </ThemedText>
            <CodeLine code={BEARER_SAMPLE} />
            <ThemedText color="secondary">Websockets take:</ThemedText>
            <CodeLine code={SOCKET_SAMPLE} />
            <ThemedText color="secondary">
              A key works only while your access is active. Your keys share your limits: another key
              adds no allowance.
            </ThemedText>
          </View>
        ) : (
          <ThemedText color="secondary">
            {'Send a key as the '}
            <ThemedText variant="mono">x-apikey</ThemedText>
            {' header or as '}
            <ThemedText variant="mono">{BEARER_SAMPLE}</ThemedText>
            {'; websockets take '}
            <ThemedText variant="mono">{SOCKET_SAMPLE}</ThemedText>
            {
              '. A key works only while your access is active. Your keys share your limits: another key adds no allowance.'
            }
          </ThemedText>
        )}
        {creating && <CreateKeyPanel email={email} onClose={() => setCreating(false)} />}
        {list}
        {revoke.isError && (
          <ThemedText color="error">
            {`Could not revoke ${revoke.variables?.name ?? 'the key'}. ${errorTextOf(revoke.error)}`}
          </ThemedText>
        )}
        {!entitled && rows.length > 0 && (
          <ThemedText variant="caption" color="secondary">
            Keys are kept and refused until your access is active again.
          </ThemedText>
        )}
      </View>
    </Card>
  );
}

/**
 * A code sample on one line that scrolls sideways instead of wrapping, like code blocks in native
 * apps. A horizontal scroll view leaves its content's width unbounded, so the text is laid out at
 * its full one-line width and no word in it ever breaks; it stays one text element, read in full.
 */
function CodeLine({ code }: { code: string }) {
  const { colors, spacing, radius } = useTheme();
  return (
    <ScrollView
      horizontal
      style={{ borderRadius: radius.sm, backgroundColor: colors.bgSunk }}
      contentContainerStyle={{ padding: spacing.md }}
    >
      <ThemedText variant="mono">{code}</ThemedText>
    </ScrollView>
  );
}
