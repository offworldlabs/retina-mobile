import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { NodeDetailScreen } from '@/features/nodes/detail/NodeDetailScreen';
import { StatusBarBackdrop } from '@/features/nodes/StatusBarBackdrop';

export default function NodeRoute() {
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const nodeId = (Array.isArray(id) ? id[0] : id) ?? '';
  // Another node opened over this one is a new page: its releases and hours start over.
  return (
    <View style={{ flex: 1 }}>
      <NodeDetailScreen key={nodeId} nodeId={nodeId} />
      <StatusBarBackdrop />
    </View>
  );
}
