import { useState } from 'react';
import { View } from 'react-native';

import { Button, ThemedText } from '@/components';
import { Card } from '@/features/account/Card';
import { Notice } from '@/features/network';
import { SwitchRow } from '@/features/notifications';
import { usePush } from '@/features/push';
import { useTheme } from '@/theme';

import { Problem } from './Problem';
import type { Alerts } from './useAlertActions';

/** Alerts reach the phone as notifications, so the phone has to allow those. */
function NotificationsLine({ disabled }: { disabled: boolean }) {
  const { permission, request, openSettings } = usePush();
  const { spacing } = useTheme();
  const [asking, setAsking] = useState(false);
  if (permission.status !== 'undetermined' && permission.status !== 'denied') return null;

  const canAsk = permission.status === 'undetermined' || permission.canAskAgain;
  const allow = async () => {
    setAsking(true);
    try {
      await request();
    } finally {
      setAsking(false);
    }
  };
  return (
    <View style={{ gap: spacing.md }}>
      <Notice
        tone="warning"
        text={
          permission.status === 'undetermined'
            ? 'Alerts reach you as notifications. Allow notifications on this phone to get them.'
            : 'Alerts reach you as notifications, and notifications are off for RETINA on this phone.'
        }
      />
      {permission.status === 'denied' ? (
        <Button label="Open settings" onPress={openSettings} />
      ) : null}
      {canAsk ? (
        <Button
          label="Allow notifications"
          variant={permission.status === 'denied' ? 'secondary' : 'primary'}
          disabled={asking || disabled}
          onPress={allow}
        />
      ) : null}
    </View>
  );
}

/** The switch that turns alerts on and off, and what it needs. */
export function AlertSwitchCard({ alerts }: { alerts: Alerts }) {
  const { view, busy, problem, toggle } = alerts;
  const needsPlace = !view.enabled && view.turnOnBlock === 'no-place';
  return (
    <Card title="Alerts">
      <SwitchRow
        label="Alert me about anomalous objects"
        value={view.enabled}
        disabled={busy || needsPlace}
        failed={problem?.area === 'switch'}
        onChange={toggle}
      />
      {problem?.area === 'switch' ? <Problem text={problem.text} /> : null}
      {needsPlace ? (
        <ThemedText variant="caption" color="secondary">
          Set a place under Where from before you turn alerts on.
        </ThemedText>
      ) : null}
      <NotificationsLine disabled={busy} />
    </Card>
  );
}
