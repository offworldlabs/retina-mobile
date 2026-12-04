import { useState } from 'react';

import { Button, ThemedText } from '@/components';
import { Card } from '@/features/nodes/detail/Card';
import { usePush } from '@/features/push';

/** Set once the owner says "Not now"; lasts until the app restarts, so a tab switch keeps it hidden. */
let dismissedThisRun = false;

/**
 * Asks an owner to allow notifications, once they have nodes worth hearing about. Shows while
 * the question is still open, and after a refusal it points to the system settings instead.
 */
export function PushPromptCard({ hasNodes }: { hasNodes: boolean }) {
  const { permission, request, openSettings } = usePush();
  const [dismissed, setDismissed] = useState(dismissedThisRun);
  const [refused, setRefused] = useState(false);
  const [asking, setAsking] = useState(false);

  const open = permission.status === 'undetermined' || (refused && permission.status === 'denied');
  if (!hasNodes || dismissed || !open) return null;

  const turnOn = async () => {
    setAsking(true);
    try {
      const answer = await request();
      if (answer.status === 'denied') setRefused(true);
    } finally {
      setAsking(false);
    }
  };
  const notNow = () => {
    dismissedThisRun = true;
    setDismissed(true);
  };

  return (
    <Card title="Get notified about your nodes">
      {refused ? (
        <>
          <ThemedText>
            Notifications are off for RETINA. You can turn them on in Settings.
          </ThemedText>
          <Button label="Open settings" onPress={openSettings} />
        </>
      ) : (
        <>
          <ThemedText>Know when a node goes offline or comes back.</ThemedText>
          <Button label="Turn on" disabled={asking} onPress={turnOn} />
        </>
      )}
      <Button label="Not now" variant="secondary" onPress={notNow} />
    </Card>
  );
}
