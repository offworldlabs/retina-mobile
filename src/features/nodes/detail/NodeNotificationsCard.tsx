import { useQuery } from '@tanstack/react-query';

import { nodeNotificationsQuery, setNodeMuted, type NodeNotifications } from '@/api';
import { Button, ThemedText } from '@/components';
import { SwitchRow, useOptimisticSave } from '@/features/notifications';
import { Card } from './Card';

/** Whether this node's offline and back-online pushes are silenced, saved to the server. */
export function NodeNotificationsCard({ email, nodeId }: { email: string; nodeId: string }) {
  const options = nodeNotificationsQuery(email, nodeId);
  const query = useQuery(options);
  const { saving, failed, save } = useOptimisticSave<NodeNotifications>(options.queryKey);
  const { data } = query;
  const loadFailed = query.isError && !data;

  return (
    <Card title="Notifications">
      <SwitchRow
        label="Mute this node"
        value={data?.muted ?? false}
        disabled={!data || saving}
        failed={failed}
        onChange={(muted) =>
          void save(
            () => ({ muted }),
            () => setNodeMuted(nodeId, muted),
          )
        }
      />
      <ThemedText variant="caption" color="secondary">
        {loadFailed ? "Couldn't load." : 'No offline or back online pushes for this node.'}
      </ThemedText>
      {loadFailed ? <Button label="Retry" onPress={() => void query.refetch()} /> : null}
    </Card>
  );
}
