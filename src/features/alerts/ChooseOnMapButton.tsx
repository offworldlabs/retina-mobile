import { useRouter } from 'expo-router';

import { Button } from '@/components';

/** Opens the map where the fixed place is picked. */
export function ChooseOnMapButton({ disabled }: { disabled: boolean }) {
  const router = useRouter();
  return (
    <Button
      label="Choose on the map"
      variant="secondary"
      disabled={disabled}
      onPress={() => router.push('/account/alerts-place')}
    />
  );
}
