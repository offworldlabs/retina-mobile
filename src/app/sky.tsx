import { useLocalSearchParams } from 'expo-router';

import { SkyScreen } from '@/features/sky';

export default function SkyRoute() {
  const params = useLocalSearchParams<{ alertId?: string | string[] }>();
  const first = Array.isArray(params.alertId) ? params.alertId[0] : params.alertId;
  const alertId = first === '' ? undefined : first;
  return <SkyScreen alertId={alertId ?? null} />;
}
